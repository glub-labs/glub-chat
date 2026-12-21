// WHICH KEYS ARE THE BOT'S, so a line wearing its name can be checked against them.
//
// The bot rotates its key roughly every three quarters of an hour, on purpose - it is a
// burner, the same as every other identity on a bitchat channel. That leaves a reader
// with no way to recognise it: the name is a string anybody can type into an `n` tag,
// and the key, which is the thing that normally settles the question, is different every
// time you look.
//
// So the deployment keeps a roster of the keys it has actually used and serves it at
// /api/botkeys, along with the name the bot is answering to RIGHT NOW - which is not
// necessarily the one in its environment, because it can be renamed at runtime. A line
// using that name from a key on the roster is the bot; using that name from a key that
// is not is somebody wearing it.
//
// FAILURE IS NOT AN ANSWER, and it matters more here than it does for the nip-05
// registry next door, because the verdict this feeds is destructive: the client DROPS
// an impersonating line rather than marking it. So every path that does not end in "the
// server told us" ends in "judge nobody":
//
//   never fetched, request failed, malformed body   ->  no roster, nothing is judged
//   the snapshot on disk is older than MAX_AGE_MS   ->  no roster, nothing is judged
//   the roster is present but the name is empty     ->  no roster, nothing is judged
//
// The failure that leaves is that impersonation goes unmarked for a while. The failure
// the other way around is deleting the real bot's messages on the strength of a request
// that timed out, and there is no version of this feature worth that.

const STORAGE_KEY = "glub_bot_roster";

// How often a running client re-reads the roster. Well inside a rotation, so the newest
// key is normally already known by the time a message signed with it arrives - and a
// client that misses one simply does not vouch for it until the next read.
export const REFRESH_MS = 8 * 60_000;

// How long a snapshot may stand with no successful read. The server prunes its own
// roster on a day, so a client holding one much older than that is judging against a
// list the server has already moved on from - and the keys it is missing are exactly
// the recent ones a live message would be signed with.
export const MAX_AGE_MS = 6 * 3600_000;

// A ceiling on what is stored, against a server that answers with something enormous.
// The roster is small by construction (the api caps it too) - this is the guard for the
// case where the thing on the other end is not the api we think it is.
export const MAX_KEYS = 256;

const HEX64 = /^[0-9a-f]{64}$/;

let keys = new Set();
let botName = "";
let fetchedAt = 0; // when this came off the wire; 0 means it came off disk
let stamp = 0; // the timestamp the snapshot carries, wire or disk

// Names are compared the way the rest of the client compares them - lowercased and
// trimmed. Deliberately NOT a confusable fold: this decides whether to delete a
// message, and folding would let a name that merely looks like the bot's take a real
// person's line off the screen. An impersonator using a lookalike name is a different
// problem, and the strike-through half of the mark is where it belongs.
export function normalizeBotName(name) {
	return String(name || "").trim().toLowerCase();
}

// The roster, or null when there is nothing to judge with. Every consumer keys off this
// being null rather than off an empty set, so "no answer" and "an answer with no keys"
// can never be confused.
export function botRoster() {
	if (!botName || !keys.size) return null;
	if (stamp && Date.now() - stamp > MAX_AGE_MS) return null;
	return { name: botName, keys };
}

export function isBotKey(pubkey) {
	const roster = botRoster();
	return !!roster && roster.keys.has(String(pubkey || "").toLowerCase());
}

// Is this line an impersonation of the bot? Three things have to be true, and the first
// is the one that keeps this narrow: we must HAVE a roster.
export function isBotImposter(name, pubkey) {
	const roster = botRoster();
	if (!roster) return false;
	if (normalizeBotName(name) !== roster.name) return false;
	return !roster.keys.has(String(pubkey || "").toLowerCase());
}

// Is this the name the bot is currently answering to? Used only for WORDING - which
// sentence a tooltip shows - never for a verdict, which is isBotImposter's job.
export function isBotName(name) {
	const roster = botRoster();
	return !!roster && normalizeBotName(name) === roster.name;
}

export function botRosterStats() {
	return { name: botName, count: keys.size, fetchedAt, stamp, live: !!botRoster() };
}

function adopt(name, list, at) {
	const clean = normalizeBotName(name);
	const set = new Set();
	for (const pk of Array.isArray(list) ? list : []) {
		const s = String(pk || "").trim().toLowerCase();
		if (HEX64.test(s)) set.add(s);
		if (set.size >= MAX_KEYS) break;
	}
	if (!clean || !set.size) return false;
	botName = clean;
	keys = set;
	stamp = Number(at) || Date.now();
	// ...and into the long-lived record, which is what keeps the bot recognisable in a
	// whitelisted channel when this roster later goes stale or unreadable
	rememberSeen(set);
	return true;
}

export function loadCachedBotKeys(storage = globalThis.localStorage) {
	try {
		const raw = JSON.parse(storage.getItem(STORAGE_KEY) || "null");
		if (!raw || typeof raw !== "object") return false;
		// the age check happens here AND in botRoster: here so a hopeless snapshot is
		// not even adopted, there so one that ages out mid-session stops counting
		// without needing anything to notice.
		if (!Number.isFinite(raw.at) || Date.now() - raw.at > MAX_AGE_MS) return false;
		return adopt(raw.name, raw.keys, raw.at);
	} catch {
		return false;
	}
}

function persist(storage) {
	try {
		storage.setItem(STORAGE_KEY, JSON.stringify({ name: botName, keys: [...keys], at: stamp }));
	} catch {} // quota or private mode: the session still holds it
}

// Read the roster. Resolves { ok } - false meaning nothing changed and whatever was
// already believed still stands.
export async function refreshBotKeys({ base = "", storage = globalThis.localStorage, fetcher = globalThis.fetch } = {}) {
	try {
		const res = await fetcher(`${base}/api/botkeys`, { headers: { accept: "application/json" } });
		if (!res.ok) return { ok: false, reason: `http ${res.status}` };
		const body = await res.json();
		if (!body || body.ok !== true) return { ok: false, reason: "bad body" };
		if (!adopt(body.name, body.keys, Date.now())) return { ok: false, reason: "empty" };
		fetchedAt = Date.now();
		persist(storage);
		return { ok: true, name: botName, count: keys.size };
	} catch (e) {
		return { ok: false, reason: e && e.message ? e.message : "failed" };
	}
}

// For tests and for /rotate-style resets: forget everything, which by the rule above
// means judging nobody until a fresh read lands.
export function clearBotKeys(storage = globalThis.localStorage) {
	keys = new Set();
	botName = "";
	fetchedAt = 0;
	stamp = 0;
	seen = new Map();
	try {
		storage.removeItem(STORAGE_KEY);
		storage.removeItem(SEEN_KEY);
	} catch {}
}

// --- EVERY KEY WE HAVE EVER SEEN THE BOT WEAR ------------------------------------
//
// A second, longer-lived record, and it exists because two questions are asked of this
// module with OPPOSITE stakes:
//
//   "is this line an impersonation?"   getting it wrong DELETES a real message
//   "is this the bot, so let it into a whitelisted channel?"   getting it wrong
//                                       SILENCES the bot in every room
//
// The first must fail closed - no live roster, judge nobody - and does, above. The
// second must not, and it used to share that rule: a client whose roster read failed,
// or whose snapshot aged past MAX_AGE_MS, stopped recognising the bot at all, and since
// the bot is deliberately NOT on anybody's whitelist (its key rotates every three
// quarters of an hour, and the whitelist is a static file read at launch) it simply
// vanished from every channel until the next successful fetch.
//
// So keys accumulate here as they are seen, and stay for their own much longer window,
// independent of whether the roster is currently readable. A key this client has once
// been told is the bot's does not stop being the bot's because a later request timed
// out.
//
// IT CANNOT LET AN IMPERSONATOR IN. Nothing reaches this set except keys the
// deployment's own roster served, so "known" means "our api said this was us", not "it
// looked like the bot". The name is never consulted here - that is the impersonation
// vector, and it is the other function's business.
//
// It is still bounded. The server prunes its roster on a day so that it is not a
// permanent record of every identity the bot has worn; a client that hoarded them
// forever would quietly undo that locally. A week is long enough to bridge any outage
// worth bridging and short enough not to become a ledger.
const SEEN_KEY = "glub_bot_keys_seen";
export const SEEN_MAX_AGE_MS = 7 * 24 * 3600_000;
export const SEEN_MAX = 512;

let seen = new Map(); // pk -> when we first saw it on a roster

function pruneSeen(now = Date.now()) {
	for (const [pk, at] of seen) {
		if (now - at <= SEEN_MAX_AGE_MS) break; // insertion-ordered: first fresh one ends it
		seen.delete(pk);
	}
	while (seen.size > SEEN_MAX) seen.delete(seen.keys().next().value);
}

function rememberSeen(list, storage = globalThis.localStorage) {
	let added = 0;
	for (const pk of list) {
		if (seen.has(pk)) continue; // first seen, not last: the age is how long ago it was ours
		seen.set(pk, Date.now());
		added++;
	}
	pruneSeen();
	if (!added) return 0;
	try {
		storage.setItem(SEEN_KEY, JSON.stringify([...seen].map(([pk, at]) => ({ pk, at }))));
	} catch {}
	return added;
}

export function loadSeenBotKeys(storage = globalThis.localStorage) {
	try {
		const raw = JSON.parse(storage.getItem(SEEN_KEY) || "[]");
		if (!Array.isArray(raw)) return 0;
		seen = new Map();
		for (const rec of raw) {
			const pk = String(rec && rec.pk || "").trim().toLowerCase();
			const at = Number(rec && rec.at);
			if (HEX64.test(pk) && Number.isFinite(at)) seen.set(pk, at);
		}
		pruneSeen();
	} catch {
		seen = new Map();
	}
	return seen.size;
}

// The lenient answer, and the ONLY one the whitelist exemption should use. Deliberately
// not gated on the roster being live - that is the whole point of it.
export function isKnownBotKey(pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	if (!HEX64.test(pk)) return false;
	pruneSeen();
	return seen.has(pk);
}

export function seenBotKeyCount() {
	pruneSeen();
	return seen.size;
}
