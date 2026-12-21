// NIP-CC: geocaching on nostr.
//
// A geocache is a physical container somebody hid, described by an addressable
// event (kind 37516) carrying where it is, how hard it is to reach and a hint. A
// find is a separate event (kind 7516) pointing back at it; a failed search or a
// note is a NIP-22 comment (kind 1111) with a `t` tag saying which.
//
// The part that makes this fit glub better than it fits most clients: a listing
// carries its geohash at EVERY precision from 3 to 9, so proximity search is a
// plain `#g` filter rather than a bounding box the relay would have to
// understand. That is exactly how this app already indexes everything else -
// chat, notes, the map's own grid - so the map can ask for "caches inside the
// cell I am looking at" with one filter and no server assist.
//
// What this module does NOT do is judge. It parses what the spec defines and
// hands it up; whether a cache is worth showing, and what happens when somebody
// taps it, is the map's business.
import { verifyEvent } from "./protocol.js";

export const CACHE_KIND = 37516; // the listing (addressable: 37516:<pubkey>:<d>)
export const FOUND_KIND = 7516; // "I found it"
export const LOG_KIND = 1111; // a NIP-22 comment: dnf, note, maintenance, archived
export const VERIFY_KIND = 7517; // cryptographic proof of a physical visit
export const LIST_KIND = 37517; // a curated collection of listings

// The precisions a listing is tagged at. The spec says 3 to 9: three is a region
// somebody might browse, nine is about two metres - past that the tags say more
// about the container than the hide.
export const GEO_MIN = 3;
export const GEO_MAX = 9;

export const SIZES = ["micro", "small", "regular", "large", "other"];
export const TYPES = ["traditional", "multi", "mystery"];
export const LOG_TYPES = ["dnf", "note", "maintenance", "archived"];

const tagsOf = (ev) => (Array.isArray(ev?.tags) ? ev.tags.filter((t) => Array.isArray(t) && typeof t[0] === "string") : []);
const first = (ev, name) => {
	for (const t of tagsOf(ev)) if (t[0] === name && typeof t[1] === "string") return t[1];
	return "";
};
const all = (ev, name) => tagsOf(ev).filter((t) => t[0] === name && typeof t[1] === "string").map((t) => t[1]);

// 1..5, or 0 for "the listing did not say". Both are required by the spec, but a
// relay serves whatever it was given and a card that renders "NaN/5" is worse
// than one that renders nothing.
function rating(s) {
	const n = Number(String(s || "").trim());
	return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 0;
}

export function isGeohash(s) {
	return /^[0-9a-z]{1,12}$/.test(String(s || "")) && !/[ailo]/.test(String(s || ""));
}

// Every prefix of a geohash from GEO_MIN up to its own length, as `g` tags.
// This is what makes a listing findable: a relay cannot prefix-match, so the
// listing carries the prefixes instead.
export function geohashTags(geohash) {
	const gh = String(geohash || "").toLowerCase();
	if (!isGeohash(gh)) return [];
	const out = [];
	for (let n = GEO_MIN; n <= Math.min(gh.length, GEO_MAX); n++) out.push(["g", gh.slice(0, n)]);
	return out;
}

// "37516:<pubkey>:<d>" - how every log, list and verification refers to a cache.
export function cacheAddress(ev) {
	const d = first(ev, "d");
	const pk = String(ev?.pubkey || "").toLowerCase();
	if (!d || !/^[0-9a-f]{64}$/.test(pk)) return "";
	return `${CACHE_KIND}:${pk}:${d}`;
}

// A listing, or null if it is not one. Null covers a wrong kind, a missing `d`
// (there is then nothing to log against), and a listing with no usable geohash
// (there is then nowhere to put it on a map).
export function parseCache(ev) {
	if (!ev || ev.kind !== CACHE_KIND) return null;
	const d = first(ev, "d");
	if (!d) return null;
	// the LONGEST tag is the hide; the shorter ones are the search index. A
	// listing that only carries coarse tags is still placeable, just vaguely.
	const geohash = all(ev, "g")
		.map((g) => String(g).toLowerCase())
		.filter(isGeohash)
		.sort((a, b) => b.length - a.length)[0] || "";
	if (!geohash) return null;
	const size = String(first(ev, "S") || "").toLowerCase();
	const type = String(first(ev, "t") || "").toLowerCase();
	return {
		id: ev.id,
		address: cacheAddress(ev),
		pubkey: String(ev.pubkey || "").toLowerCase(),
		d,
		name: String(first(ev, "name") || "").trim(),
		geohash,
		difficulty: rating(first(ev, "D")),
		terrain: rating(first(ev, "T")),
		size: SIZES.includes(size) ? size : "",
		// the spec's default, stated rather than assumed by every reader
		type: TYPES.includes(type) ? type : "traditional",
		modifiers: all(ev, "n").map((s) => String(s).toLowerCase()),
		hint: String(first(ev, "hint") || "").trim(),
		mission: String(first(ev, "mission") || "").trim(),
		images: all(ev, "image").filter((u) => /^https?:\/\//i.test(u)),
		relays: all(ev, "r").filter((u) => /^wss?:\/\//i.test(u)),
		verification: first(ev, "verification"),
		ftf: first(ev, "F"),
		content: String(ev.content || ""),
		createdAt: ev.created_at || 0,
	};
}

// --- writing ------------------------------------------------------------------

// A listing. `d` is generated the way the spec's own examples do - a slug of the
// name plus the minute it was made - so two caches with the same name from the
// same key do not replace one another.
export function buildCache({ name, geohash, difficulty, terrain, size, type, hint, content, images = [], pubkey, createdAt } = {}) {
	const gh = String(geohash || "").toLowerCase();
	const nm = String(name || "").trim();
	if (!nm || !isGeohash(gh) || gh.length < GEO_MIN) return null;
	const slug = nm.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "cache";
	const tags = [
		["d", `${slug}-${Date.now()}`],
		["name", nm],
		...geohashTags(gh),
		["D", String(rating(difficulty) || 1)],
		["T", String(rating(terrain) || 1)],
		["S", SIZES.includes(size) ? size : "other"],
		["t", TYPES.includes(type) ? type : "traditional"],
	];
	if (String(hint || "").trim()) tags.push(["hint", String(hint).trim()]);
	for (const u of images) if (/^https?:\/\//i.test(u)) tags.push(["image", u]);
	return {
		kind: CACHE_KIND,
		created_at: createdAt || Math.floor(Date.now() / 1000),
		tags,
		content: String(content || ""),
		pubkey,
	};
}

// "I found it". One `a` tag pointing at the listing, and that is the whole event.
export function buildFoundLog({ address, content, images = [], pubkey, createdAt } = {}) {
	if (!isAddress(address)) return null;
	const tags = [["a", address]];
	for (const u of images) if (/^https?:\/\//i.test(u)) tags.push(["image", u]);
	return {
		kind: FOUND_KIND,
		created_at: createdAt || Math.floor(Date.now() / 1000),
		tags,
		content: String(content || ""),
		pubkey,
	};
}

// Everything that is not a find: dnf, note, maintenance, archived. A NIP-22
// comment, which means the root tags (A/K/P) and the parent tags (a/k/p) are the
// same thing here - the listing is both - and both sets have to be there for a
// NIP-22 reader to thread it.
export function buildLog({ address, ownerPubkey, type, content, images = [], pubkey, createdAt } = {}) {
	if (!isAddress(address)) return null;
	const owner = String(ownerPubkey || addressParts(address).pubkey || "").toLowerCase();
	const kindStr = String(CACHE_KIND);
	const tags = [
		["A", address],
		["K", kindStr],
		["P", owner],
		["a", address],
		["k", kindStr],
		["p", owner],
	];
	if (LOG_TYPES.includes(type)) tags.push(["t", type]);
	for (const u of images) if (/^https?:\/\//i.test(u)) tags.push(["image", u]);
	return {
		kind: LOG_KIND,
		created_at: createdAt || Math.floor(Date.now() / 1000),
		tags,
		content: String(content || ""),
		pubkey,
	};
}

export function isAddress(s) {
	return new RegExp(`^${CACHE_KIND}:[0-9a-f]{64}:.+$`).test(String(s || ""));
}

export function addressParts(s) {
	const m = String(s || "").match(new RegExp(`^${CACHE_KIND}:([0-9a-f]{64}):(.+)$`));
	return m ? { pubkey: m[1], d: m[2] } : { pubkey: "", d: "" };
}

// Every log written against one cache: the finds (7516) and the comments (1111)
// that are dnfs, notes, maintenance and archive marks.
//
// One filter does both, because both point at the listing the same way - an `a`
// tag carrying its address - and a reader wants them interleaved anyway: "found
// it", "could not find it", "the lid is cracked" is one story about one container
// in the order it happened.
export function fetchCacheLogs(address, { relays = [], timeoutMs = 5000 } = {}) {
	return new Promise((resolve) => {
		if (!isAddress(address) || !relays.length) return resolve([]);
		const sub = "glub-cg-" + Math.random().toString(36).slice(2, 8);
		const byId = new Map();
		const sockets = [];
		let done = false;
		let opened = 0;
		let eosed = 0;

		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			for (const ws of sockets) {
				try {
					ws.close();
				} catch {}
			}
			resolve([...byId.values()].sort((a, b) => b.createdAt - a.createdAt));
		};

		for (const url of relays.slice(0, 6)) {
			let ws;
			try {
				ws = new WebSocket(url);
			} catch {
				continue;
			}
			sockets.push(ws);
			ws.addEventListener("open", () => {
				opened++;
				ws.send(JSON.stringify(["REQ", sub, { kinds: [FOUND_KIND, LOG_KIND], "#a": [address], limit: 200 }]));
			});
			ws.addEventListener("error", () => {});
			ws.addEventListener("message", (msg) => {
				let frame;
				try {
					frame = JSON.parse(typeof msg.data === "string" ? msg.data : msg.data.toString());
				} catch {
					return;
				}
				if (!Array.isArray(frame) || frame[1] !== sub) return;
				if (frame[0] === "EOSE") {
					// every relay that answered has finished answering
					if (++eosed >= opened) finish();
					return;
				}
				if (frame[0] !== "EVENT") return;
				const ev = frame[2];
				if (!ev?.id || byId.has(ev.id)) return;
				if (ev.kind !== FOUND_KIND && ev.kind !== LOG_KIND) return;
				// the filter is the relay's promise; the `a` tag is the proof
				if (!(ev.tags || []).some((t) => Array.isArray(t) && t[0] === "a" && t[1] === address)) return;
				let ok = false;
				try {
					ok = verifyEvent(ev);
				} catch {
					ok = false;
				}
				if (!ok) return;
				const type = ev.kind === FOUND_KIND ? "found" : (first(ev, "t") || "note").toLowerCase();
				byId.set(ev.id, {
					id: ev.id,
					pubkey: String(ev.pubkey || "").toLowerCase(),
					createdAt: ev.created_at || 0,
					content: String(ev.content || ""),
					type: type === "found" || LOG_TYPES.includes(type) ? type : "note",
				});
			});
		}
		const timer = setTimeout(finish, timeoutMs);
	});
}

// --- reading off relays --------------------------------------------------------

// Sweep the listings inside a geohash cell, plus the logs against them.
//
// One socket set, two subscriptions, and the caller gets whole caches with their
// find count already attached - because a cache nobody has found and a cache
// twenty people have found are different things to look at on a map, and asking
// for that separately per pin would be a query per cache.
//
// ADDRESSABLE means newest-wins per address, not per id: an owner who fixes a
// typo publishes a second event with the same `d`, and both are on the relay.
export function createCacheClient({ getRelays, onChange } = {}) {
	const sockets = new Map(); // url -> WebSocket
	let gen = 0;
	let prefix = "";
	const caches = new Map(); // address -> parsed listing
	const finds = new Map(); // address -> Set of finder pubkeys
	let emitTimer = null;

	const emit = () => {
		clearTimeout(emitTimer);
		// relays answer in bursts; one repaint per burst rather than per event
		emitTimer = setTimeout(() => {
			const out = [...caches.values()].map((c) => ({ ...c, finds: (finds.get(c.address) || new Set()).size }));
			onChange?.(out);
		}, 120);
	};

	function ingest(ev) {
		let ok = false;
		try {
			ok = verifyEvent(ev);
		} catch {
			ok = false;
		}
		if (!ok) return; // relays are untrusted transport

		if (ev.kind === CACHE_KIND) {
			const c = parseCache(ev);
			if (!c) return;
			const held = caches.get(c.address);
			if (held && held.createdAt >= c.createdAt) return; // an older copy of the same listing
			caches.set(c.address, c);
			emit();
			return;
		}
		if (ev.kind === FOUND_KIND) {
			const addr = (ev.tags || []).find((t) => Array.isArray(t) && t[0] === "a" && isAddress(t[1]));
			if (!addr) return;
			// one find per person per cache, however many times they log it
			const set = finds.get(addr[1]) || new Set();
			set.add(String(ev.pubkey || "").toLowerCase());
			finds.set(addr[1], set);
			emit();
		}
	}

	function close() {
		gen++;
		clearTimeout(emitTimer);
		for (const ws of sockets.values()) {
			try {
				ws.close();
			} catch {}
		}
		sockets.clear();
	}

	// Point the sweep at a cell. Everything already collected is KEPT: panning
	// away and back would otherwise blank the map and re-ask for what it just had.
	//
	// A cell of THREE characters or more is asked for by `#g`, which is what the
	// spec's multi-precision tagging is for. Anything coarser - and the globe opens
	// at one character - has no such filter to use: three is the shortest tag a
	// listing carries. So a wide view asks for recent listings ANYWHERE instead.
	//
	// That is not a fallback, it is the discovery view: somebody opening the map
	// wants to see where caches are before deciding where to zoom, and a query that
	// only works once you have already found the right region is a query that only
	// helps people who did not need it. Without this the globe was silent - not
	// empty, silent: it sent no request at all.
	function open(cell) {
		const gh = String(cell || "").toLowerCase();
		const wide = gh.length < GEO_MIN;
		const key = wide ? "*" : gh;
		if ((!wide && !isGeohash(gh)) || key === prefix) return;
		prefix = key;
		close();
		const mine = ++gen;
		const relays = (getRelays?.(gh) || []).slice(0, 6);
		const subCaches = "glub-cc-" + Math.random().toString(36).slice(2, 8);
		const subLogs = "glub-cl-" + Math.random().toString(36).slice(2, 8);
		const filter = wide
			? { kinds: [CACHE_KIND], limit: 300 }
			: { kinds: [CACHE_KIND], "#g": [gh], limit: 200 };
		for (const url of relays) {
			let ws;
			try {
				ws = new WebSocket(url);
			} catch {
				continue;
			}
			sockets.set(url, ws);
			ws.addEventListener("open", () => {
				if (gen !== mine) return;
				ws.send(JSON.stringify(["REQ", subCaches, filter]));
				ws.send(JSON.stringify(["REQ", subLogs, { kinds: [FOUND_KIND], limit: 300 }]));
			});
			ws.addEventListener("error", () => {});
			ws.addEventListener("message", (msg) => {
				if (gen !== mine) return;
				let frame;
				try {
					frame = JSON.parse(typeof msg.data === "string" ? msg.data : msg.data.toString());
				} catch {
					return;
				}
				if (!Array.isArray(frame) || frame[0] !== "EVENT") return;
				if (frame[1] !== subCaches && frame[1] !== subLogs) return;
				ingest(frame[2]);
			});
		}
	}

	return { open, close, ingest, snapshot: () => [...caches.values()] };
}
