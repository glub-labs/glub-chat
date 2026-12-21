// WHO YOU TRUST, one hop further than you said.
//
// Your follows already count as listed (see nostr/whitelist.js: a favorite reads as a
// local allow). That is a web of trust with a radius of one, and radius one is not much
// of a web - it vouches for exactly the people you have personally clicked on, which is
// the same set the whitelist already had.
//
// So: the people THEY follow count too. Not because their judgement is yours, but
// because the question the filter is answering is "is this a stranger", and somebody two
// of your friends read is not a stranger. It is the cheapest useful signal on nostr and
// it costs nothing to publish - a kind-3 is public by design.
//
// ONE EXTRA HOP, AND NO MORE. Three hops on a social graph is most of the network: the
// average follow list is large enough that two hops already reaches thousands, and a
// third reaches everybody who has ever been followed by anybody. A filter that trusts
// everybody is the same as no filter, arrived at expensively. So this goes to depth two
// and stops, and the stopping is the feature.
//
// THE SECOND HOP IS WEAKER THAN THE FIRST, and stays weaker:
//
//   direct    you chose them. Nothing here can remove them.
//   extended  somebody you chose reads them. Capped, aged, and the first thing dropped
//             when either bound is hit.
//
// It is also why an explicit decision still beats both. isWhitelisted asks for a local
// verdict first and only then for this, so unwhitelisting somebody your friend follows
// works exactly the way unwhitelisting your own follow does.

const HEX64 = /^[0-9a-f]{64}$/;

// How many of YOUR follows get crawled for theirs. A follow list is one relay round trip
// each, so this is the number of requests a reader pays on a cold start - and the tail of
// a long follow list is where the least-read accounts are anyway.
export const MAX_CRAWL = 120;

// ...and the ceiling on the second hop itself. Somebody who follows five thousand people
// should not be able to hand their whole list trust on your machine, so this bounds the
// union rather than any one contributor.
export const MAX_EXTENDED = 4000;

// A single kind-3 can be enormous. Past this we take the head of it, which is the oldest
// part of the list and the part least likely to be a follow-everybody script.
export const MAX_PER_LIST = 500;

// How long a crawled list stands before it is worth asking again. Follow lists move
// slowly and the cost of a stale one is that somebody who was just followed is treated
// as a stranger for a few days.
export const MAX_AGE_MS = 7 * 24 * 3600_000;

const KEY = "glub_wot";

const clean = (pk) => {
	const s = String(pk || "").trim().toLowerCase();
	return HEX64.test(s) ? s : "";
};

let direct = new Set(); // your own follows
let lists = new Map(); // pk -> { at, follows: string[] } for each direct follow crawled
let extended = new Set(); // the union of those lists, minus your own
let owner = ""; // whose graph this is - a rotate must not inherit it

// Rebuild the union. Cheap, and called whenever a list lands, because the alternative is
// an incremental set that drifts out of step with `lists` and cannot be re-derived.
function rebuild() {
	const next = new Set();
	for (const rec of lists.values()) {
		for (const pk of rec.follows) {
			if (direct.has(pk)) continue; // already the stronger answer
			next.add(pk);
			if (next.size >= MAX_EXTENDED) break;
		}
		if (next.size >= MAX_EXTENDED) break;
	}
	extended = next;
}

function prune(now = Date.now()) {
	let dropped = false;
	for (const [pk, rec] of lists) {
		// a list for somebody you have since unfollowed is not evidence of anything
		if (!direct.has(pk) || now - rec.at > MAX_AGE_MS) {
			lists.delete(pk);
			dropped = true;
		}
	}
	return dropped;
}

// Your own follows, from the kind-3 app.js already holds. Called whenever that list
// changes, which is also when a crawled list can stop being relevant.
export function setDirect(pubkeys, { pk = owner } = {}) {
	if (pk && pk !== owner) {
		// a rotate is a new identity, and inheriting the old one's graph would tie the
		// two together in exactly the way rotating exists to prevent
		lists = new Map();
		owner = pk;
	}
	direct = new Set();
	for (const p of pubkeys || []) {
		const c = clean(p);
		if (c) direct.add(c);
	}
	prune();
	rebuild();
	return direct.size;
}

// One of your follows' follow lists.
export function adopt(pubkey, follows, { at = Date.now() } = {}) {
	const pk = clean(pubkey);
	if (!pk || !direct.has(pk)) return false; // only your own follows are crawled
	const list = [];
	for (const f of follows || []) {
		const c = clean(f);
		if (c && c !== pk) list.push(c);
		if (list.length >= MAX_PER_LIST) break;
	}
	lists.set(pk, { at, follows: list });
	rebuild();
	return true;
}

// Which of your follows we have no fresh list for. The caller paces the fetching; this
// only says what is missing, newest-first so a reader's most recent follows are crawled
// before the tail.
export function pending(now = Date.now()) {
	const out = [];
	for (const pk of direct) {
		const rec = lists.get(pk);
		if (!rec || now - rec.at > MAX_AGE_MS) out.push(pk);
		if (out.length >= MAX_CRAWL) break;
	}
	return out;
}

// THE ANSWER, and the only thing outside this file should ask for.
export function isTrusted(pubkey) {
	const pk = clean(pubkey);
	if (!pk) return false;
	return direct.has(pk) || extended.has(pk);
}

// ...and WHY, for anything that has to explain itself. "You follow them" and "two of
// your follows do" are both trust and a reader deserves to know which.
export function trustSource(pubkey) {
	const pk = clean(pubkey);
	if (!pk) return "none";
	if (direct.has(pk)) return "direct";
	return extended.has(pk) ? "extended" : "none";
}

export function wotStats() {
	return { owner, direct: direct.size, crawled: lists.size, extended: extended.size, pending: pending().length };
}

export function loadWot(storage = globalThis.localStorage) {
	try {
		const raw = JSON.parse(storage.getItem(KEY) || "null");
		if (!raw || typeof raw !== "object") return 0;
		// The graph belongs to the KEY, like the contact list it is built from - and a
		// cache for somebody else is DROPPED rather than merely not adopted. Returning
		// early used to leave whatever was already in memory standing, so a load that
		// refused a foreign cache left the previous identity's web answering questions.
		// In the app setDirect clears it first, so this was unreachable; it is still the
		// wrong shape for a function whose whole job is "this cache is not ours".
		if (clean(raw.owner) !== owner) {
			lists = new Map();
			rebuild();
			return 0;
		}
		lists = new Map();
		for (const [pk, rec] of Object.entries(raw.lists || {})) {
			const c = clean(pk);
			const at = Number(rec && rec.at);
			if (!c || !Number.isFinite(at) || !Array.isArray(rec.follows)) continue;
			lists.set(c, { at, follows: rec.follows.map(clean).filter(Boolean).slice(0, MAX_PER_LIST) });
		}
		prune();
		rebuild();
	} catch {
		lists = new Map();
		rebuild();
	}
	return lists.size;
}

export function saveWot(storage = globalThis.localStorage) {
	try {
		storage.setItem(
			KEY,
			JSON.stringify({ owner, lists: Object.fromEntries([...lists].map(([pk, r]) => [pk, { at: r.at, follows: r.follows }])) }),
		);
	} catch {} // quota or private mode: the session still holds it
}

export function clearWot(storage = globalThis.localStorage) {
	direct = new Set();
	lists = new Map();
	extended = new Set();
	owner = "";
	try {
		storage.removeItem(KEY);
	} catch {}
}

// tests, and the one place `owner` can be set without a follow list to go with it
export function setOwner(pk) {
	owner = clean(pk);
}
