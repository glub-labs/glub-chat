// Publishing side of nostr profiles: reads and writes your own kind-0 metadata.
// The rest of the app only *reads* other people's profiles (via the server-assist
// API, which keeps its own profile relay pool); this module is what lets you edit
// your own. kind-0 is a replaceable event that lives on general/profile relays -
// not the geohash chat relays - so this owns short-lived sockets to a dedicated
// profile relay set, opened per operation and closed as soon as it resolves,
// exactly like a one-shot version of the DM/notes clients. Independent of assist
// mode: publishing works straight to relays whether or not the api is up.
//
// The profile relays mirror what the api aggregator reads (api/profiles.mjs), so
// what you publish here is what it re-fetches to show your avatar/name in-app,
// plus a couple of high-reach general relays for propagation to other clients.

import { verifyEvent, METADATA_KIND } from "./protocol.js";
import { collect, openPool } from "./sockets.js";

export { openPool }; // contacts.js and app.js have it from here

export const PROFILE_RELAYS = [
	"wss://purplepag.es", // the api reads these three (api/profiles.mjs) - keep them first
	"wss://relay.damus.io",
	"wss://relay.nostr.band",
	"wss://nos.lol", // extra reach so other clients pick the edit up quickly
	"wss://relay.primal.net",
];

// resolved at call time so a page can point profile reads/writes at a local
// relay for testing (window.GLUB_PROFILE_RELAYS); production uses the set above.
// the same list, resolved through the override - so callers outside this module
// (the geocache sweep) can be pointed at a local relay by a test exactly as the
// profile reads can, instead of importing the constant and losing that
export function profileRelayUrls() {
	return defaultRelays();
}

function defaultRelays() {
	if (typeof window !== "undefined" && Array.isArray(window.GLUB_PROFILE_RELAYS) && window.GLUB_PROFILE_RELAYS.length) {
		return window.GLUB_PROFILE_RELAYS;
	}
	return PROFILE_RELAYS;
}

const FETCH_TIMEOUT_MS = 6000; // give up reading the current profile after this
const FETCH_GRACE_MS = 700; // once we have a hit, wait briefly for a newer one
const PUBLISH_TIMEOUT_MS = 7000; // stop waiting for relay OKs after this
const PUBLISH_SETTLE_MS = 1500; // ...but resolve early this long after the first OK

// fetch your newest kind-0 and hand back its parsed content object (the JSON
// directory), plus the created_at of the event it came from (or 0). Signature-verified;
// the highest created_at across relays wins. Never rejects. `reached` is whether the
// answer can be believed: found, or most of the relays said there is none. Saving a
// profile on top of one that could not be read would erase what is in it.
export async function fetchProfileMetadata(pubkey, { relays = defaultRelays() } = {}) {
	if (!/^[0-9a-f]{64}$/.test(pubkey || "")) return { content: {}, updated: 0, reached: false };
	let best = null; // newest verified kind-0 event
	const { asked, answered } = await collect(relays, [{ kinds: [METADATA_KIND], authors: [pubkey], limit: 1 }], {
		prefix: "glub-prof",
		timeoutMs: FETCH_TIMEOUT_MS,
		graceMs: FETCH_GRACE_MS,
		patient: true,
		onEvent(ev) {
			if (ev.kind !== METADATA_KIND || ev.pubkey !== pubkey) return false;
			if (best && ev.created_at <= best.created_at) return true;
			if (!verifyEvent(ev)) return false;
			best = ev;
			return true;
		},
	});
	let content = {};
	try {
		content = best ? JSON.parse(best.content) : {};
	} catch {}
	return { content: content && typeof content === "object" ? content : {}, updated: best?.created_at || 0, reached: !!best || (answered > 0 && answered * 2 >= asked) };
}

// broadcast a signed kind-0 to the profile relays. Resolves { accepted } - the
// number of relays that acknowledged with an OK-true (best-effort; some relays
// stay silent). Resolves early once acknowledgements settle, or on timeout.
// Never rejects; accepted:0 means nothing confirmed (caller decides how loud).
export function publishProfileMetadata(event, { relays = defaultRelays() } = {}) {
	return new Promise((resolve) => {
		let accepted = 0;
		let settleTimer = null;
		let done = false;

		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(settleTimer);
			clearTimeout(hardTimer);
			close();
			resolve({ accepted });
		};

		const payload = JSON.stringify(["EVENT", event]);
		const close = openPool(relays, {
			onOpen: (ws) => ws.send(payload),
			onFrame: (frame) => {
				// ["OK", <id>, <bool>, <msg>] - count only accepts for our event
				if (frame[0] === "OK" && frame[1] === event.id && frame[2] === true) {
					accepted++;
					clearTimeout(settleTimer);
					settleTimer = setTimeout(finish, PUBLISH_SETTLE_MS);
				}
			},
		});

		const hardTimer = setTimeout(finish, PUBLISH_TIMEOUT_MS);
	});
}

// Many people's profiles, asked for together. A feed names forty people at once, and one
// question per person was forty subscriptions on every profile relay: those that come
// within a moment of each other go out as one. Resolves like fetchProfileMetadata, plus
// `reached` - whether any relay answered at all, since silence is not "has no profile".
const BATCH_WAIT_MS = 30;
const BATCH_MAX = 100;
let batch = null; // pubkey -> [resolve]
export function fetchProfileBatched(pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(pk)) return Promise.resolve({ content: {}, updated: 0, reached: true });
	return new Promise((resolve) => {
		if (!batch) {
			batch = new Map();
			const mine = batch;
			setTimeout(() => {
				if (batch === mine) batch = null;
				runBatch(mine);
			}, BATCH_WAIT_MS);
		}
		if (!batch.has(pk)) batch.set(pk, []);
		batch.get(pk).push(resolve);
		if (batch.size >= BATCH_MAX) batch = null; // full: its timer still runs it
	});
}

async function runBatch(asked) {
	const best = new Map();
	const { answered } = await collect(defaultRelays(), [{ kinds: [METADATA_KIND], authors: [...asked.keys()] }], {
		prefix: "glub-profs",
		timeoutMs: FETCH_TIMEOUT_MS,
		graceMs: FETCH_GRACE_MS,
		onEvent(ev) {
			if (ev.kind !== METADATA_KIND || !asked.has(ev.pubkey)) return false;
			if ((best.get(ev.pubkey)?.created_at || 0) >= ev.created_at || !verifyEvent(ev)) return false;
			best.set(ev.pubkey, ev);
			return true;
		},
	});
	for (const [pk, resolves] of asked) {
		const ev = best.get(pk);
		let content = {};
		try {
			content = ev ? JSON.parse(ev.content) : {};
		} catch {}
		const out = { content: content && typeof content === "object" ? content : {}, updated: ev?.created_at || 0, reached: answered > 0 };
		for (const resolve of resolves) resolve(out);
	}
}
