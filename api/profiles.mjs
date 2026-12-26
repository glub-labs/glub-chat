import WebSocket from "ws";
import { METADATA_KIND, parseProfile, verifyEvent } from "./nostr.mjs";

// On-demand nostr profile (kind-0) fetcher with caching. The geohash chat relays
// don't carry profile metadata, so this keeps its own small pool of general/
// profile relays and looks a pubkey up when asked. Signature-verified. Served
// stale-while-revalidate: a cached profile answers instantly, but once it ages
// past its freshness window the next lookup refreshes it in the background, so
// profile edits (new name/avatar/banner) surface without ever blocking a request.
// The http layer wraps this so the browser never talks to profile relays (or
// image hosts) directly.
// tests point this at a local relay via GLUB_PROFILE_RELAYS (comma-separated) -
// without it nothing that
// depends on a profile can be exercised without talking to the real network.
const PROFILE_RELAYS = (process.env.GLUB_PROFILE_RELAYS || "")
	.split(",")
	.map((s) => s.trim())
	.filter(Boolean);
if (!PROFILE_RELAYS.length) {
	PROFILE_RELAYS.push("wss://profiles.nostr1.com", "wss://purplepag.es", "wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://relay.nostr.band");
}
const FRESH_MS = 20 * 60_000; // a resolved profile is served without refetch for 20m, then revalidated in the background
const NEG_TTL_MS = 5 * 60_000; // remember "no profile found" for 5m before re-checking
const LOOKUP_TIMEOUT_MS = 4000; // give up on a lookup after this
const GRACE_MS = 500; // once we have a hit, wait briefly for a newer one from another relay
const UNSURE_TTL_MS = 15_000; // nobody answered: that is not "no profile", so ask again soon
const SURE_RELAYS = 2; // this many relays without one is "no profile", whatever the rest are doing
const BATCH_MS = 40; // lookups this close together go out as one request
const BATCH_MAX = 50; // people per request: some relays quietly answer for fewer when asked about more
const MAX_CACHE = 5000;
const RECONNECT_MS = 10_000;

export function createProfiles() {
	const sockets = new Map(); // url -> WebSocket
	const cache = new Map(); // pubkey -> { profile: {...}|null, sure, at }
	const inflight = new Map(); // pubkey -> Promise
	const batches = new Map(); // subId -> { id, want, asked, answered, timer }
	let subCounter = 0;

	function connect(url) {
		let ws;
		try {
			ws = new WebSocket(url);
		} catch {
			return;
		}
		sockets.set(url, ws);
		ws.on("message", (data) => onMessage(ws, data.toString()));
		ws.on("open", () => {
			for (const batch of batches.values()) ask(batch, ws);
		});
		ws.on("error", () => {}); // required - unhandled "error" would crash the process
		ws.on("close", () => {
			if (sockets.get(url) === ws) sockets.delete(url);
			for (const batch of batches.values()) batch.asked.delete(ws);
			setTimeout(() => connect(url), RECONNECT_MS).unref();
		});
	}

	function start() {
		for (const url of PROFILE_RELAYS) connect(url);
	}

	function onMessage(ws, raw) {
		let frame;
		try {
			frame = JSON.parse(raw);
		} catch {
			return;
		}
		if (!Array.isArray(frame)) return;
		const [type, subId, ev] = frame;
		const batch = batches.get(subId);
		if (!batch) return;

		if (type === "EVENT" && ev && ev.kind === METADATA_KIND) {
			const w = batch.want.get(ev.pubkey);
			if (w && (!w.best || ev.created_at > w.best.created_at) && verifyEvent(ev)) {
				w.best = ev;
				if (!w.graceTimer) w.graceTimer = setTimeout(() => settle(batch, ev.pubkey), GRACE_MS);
			}
		} else if (type === "EOSE" || type === "CLOSED") {
			if (type === "EOSE" && batch.asked.has(ws)) batch.answered.add(ws);
			batch.asked.delete(ws);
			if (!batch.asked.size && batch.answered.size) finish(batch); // everyone asked has said all they have
		}
	}

	function ask(batch, ws) {
		if (ws.readyState !== WebSocket.OPEN) return;
		batch.asked.add(ws);
		const authors = [...batch.want.keys()];
		ws.send(JSON.stringify(["REQ", batch.id, { kinds: [METADATA_KIND], authors, limit: authors.length }]));
	}

	// one person's answer is in, or is not coming
	function settle(batch, pubkey) {
		const w = batch.want.get(pubkey);
		if (!w) return;
		batch.want.delete(pubkey);
		clearTimeout(w.graceTimer);
		const found = w.best ? parseProfile(w.best) : null;
		// don't let a transient empty refetch (relay hiccup, timeout) wipe a good
		// profile we already had - only downgrade to null on the very first lookup.
		const prev = cache.get(pubkey);
		const profile = found || (prev ? prev.profile : null);
		// "Nobody has one" takes a relay or two actually saying so. Silence is not that:
		// kept as an answer, it left people nameless for half an hour after every restart.
		const sure = !!profile || batch.answered.size >= SURE_RELAYS || (batch.answered.size > 0 && !batch.asked.size);
		if (cache.size >= MAX_CACHE) cache.clear();
		cache.set(pubkey, { profile, sure, at: Date.now() });
		inflight.delete(pubkey);
		w.resolve(profile);
		if (!batch.want.size) finish(batch);
	}

	function finish(batch) {
		if (!batches.delete(batch.id)) return;
		clearTimeout(batch.timer);
		const close = JSON.stringify(["CLOSE", batch.id]);
		for (const ws of sockets.values()) if (ws.readyState === WebSocket.OPEN) ws.send(close);
		for (const pubkey of [...batch.want.keys()]) settle(batch, pubkey);
	}

	// everybody asked about in the last moment, in one request to each relay: a busy page
	// asks about hundreds of people at once, and relays refuse that many subscriptions
	let next = new Map(); // pubkey -> { best, resolve, graceTimer }
	let nextTimer = null;
	function send() {
		clearTimeout(nextTimer);
		nextTimer = null;
		const batch = { id: `p${subCounter++}`, want: next, asked: new Set(), answered: new Set(), timer: null };
		next = new Map();
		batches.set(batch.id, batch);
		batch.timer = setTimeout(() => finish(batch), LOOKUP_TIMEOUT_MS);
		for (const ws of sockets.values()) ask(batch, ws); // one still connecting is asked when it opens
	}

	// fire a relay lookup for a pubkey, updating the cache when it resolves. shared
	// across concurrent callers via `inflight`. used both to fill a cold cache
	// (awaited) and to refresh a stale one (fire-and-forget).
	function lookup(pubkey) {
		const promise = new Promise((resolve) => next.set(pubkey, { best: null, resolve, graceTimer: null }));
		inflight.set(pubkey, promise);
		if (next.size >= BATCH_MAX) send();
		else nextTimer ||= setTimeout(send, BATCH_MS);
		return promise;
	}

	// resolve a pubkey's profile (or null). stale-while-revalidate: a cached entry
	// answers instantly, and if it's aged past its freshness window we kick a
	// background refresh so the *next* caller sees any edits. concurrent lookups
	// for the same key share one relay request.
	function get(pubkey, { force = false } = {}) {
		if (!/^[0-9a-f]{64}$/.test(pubkey)) return Promise.resolve(null);

		if (!force) {
			const hit = cache.get(pubkey);
			if (hit && (hit.sure || Date.now() - hit.at < UNSURE_TTL_MS)) {
				const fresh = hit.profile ? FRESH_MS : NEG_TTL_MS;
				if (Date.now() - hit.at >= fresh && !inflight.has(pubkey)) lookup(pubkey); // revalidate in background
				return Promise.resolve(hit.profile);
			}
		}
		if (inflight.has(pubkey)) return inflight.get(pubkey);
		return lookup(pubkey); // force=true skips the cache hit and awaits a fresh relay lookup
	}

	// is a null from get() a real "they have none", or could nobody be reached?
	const isSure = (pubkey) => !!cache.get(pubkey)?.sure;

	return { start, get, isSure };
}
