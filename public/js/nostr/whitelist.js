// WHO GETS HEARD IN A CHANNEL.
//
// The global feed is the open net: everything arrives, nothing is filtered for being
// unknown, and that is the point of it - it is where you go to find people. A focused
// channel is the opposite thing. Conversation there is worth having only if the room is
// not also carrying everything that reacts to it, so a channel shows a whitelist and
// nothing else.
//
// That makes this the same idea as the web-of-trust other nostr clients keep, with the
// difference that the trust is not inferred from a follow graph: you put people on the
// list yourself, from the feed, one at a time.
//
// TWO LISTS, AND THE LOCAL ONE ALWAYS WINS.
//
// The local list is TRI-STATE per key, which is the whole mechanism and the reason this
// is not just a Set:
//
//   allowed      you put them on          -> heard, whatever the server says
//   denied       you took them off        -> not heard, whatever the server says
//   unspecified  you have no opinion      -> the server's default list decides
//
// A two-state local list could not express the middle one, and without it "remove from
// my whitelist" and "I have not considered this person" are the same state - so taking
// somebody off a list you did not put them on would do nothing, because the server would
// put them straight back.
//
// The server's list is a default for people you have not judged, never an override of
// somebody you have. It exists so a new reader's first channel is not empty.
//
// AND YOUR FAVORITES ARE ON IT WITHOUT BEING ON IT. Favoriting somebody is already the
// strongest statement this client lets you make about a person - it is a signed, public
// follow that travels to every other nostr app you use - so needing to then whitelist
// them as a separate act would be asking the same question twice and getting it wrong
// half the time. A favorite is read as a local allow, sitting exactly where one sits:
// under an explicit local verdict (so unwhitelisting a favorite still means something)
// and over the server's default.
//
// WHERE THE LIST APPLIES IS NOT THIS MODULE'S BUSINESS. It answers "is this person on
// your list", and the client decides which views act on the answer - by default a
// focused channel does and the global feed does not, since the feed is where you DECIDE
// and has to keep showing you what you are deciding about. A reader can now turn that
// round per view (see whitelistFilterOn in app.js); block and the text censor remain the
// only things that remove a message no matter what, and they are unchanged.

const LOCAL_KEY = "glub_whitelist";
const SERVER_CACHE_KEY = "glub_whitelist_server";

const HEX64 = /^[0-9a-f]{64}$/;

// The safety cap on the local list. It is a list of people you have personally decided
// about, so it is small by nature - this is the ceiling for the case where something
// goes wrong rather than a limit anybody should meet. Oldest decisions go first.
export const MAX_LOCAL = 2000;

// ...and on what the server may hand us, which is a different kind of number: the local
// cap bounds a person's own choices, this one bounds what a remote answer can spend of
// their storage.
export const MAX_SERVER = 5000;

// How long a server snapshot stands with no successful read. Long, deliberately: unlike
// the bot roster this list changes slowly, and a client that cannot reach the server
// should keep showing the rooms it could show yesterday rather than emptying them.
export const SERVER_MAX_AGE_MS = 30 * 24 * 3600_000;

export const SERVER_REFRESH_MS = 60 * 60_000;

// pk -> { at, allow } for the local list; insertion order is eviction order
let local = new Map();
let server = new Set();
let serverAt = 0;

const clean = (pubkey) => {
	// nearly every caller holds a key that is clean already, and this is asked several
	// times for every message in the buffer
	if (typeof pubkey === "string" && pubkey.length === 64 && (local.has(pubkey) || server.has(pubkey))) return pubkey;
	const s = String(pubkey || "").trim().toLowerCase();
	return HEX64.test(s) ? s : "";
};

// --- reading ----------------------------------------------------------------------

// What the local list says about a key: true, false, or null for "no opinion". Null is
// not a convenience - it is the state the whole two-list rule is built on.
export function localVerdict(pubkey) {
	const pk = clean(pubkey);
	if (!pk) return null;
	const rec = local.get(pk);
	return rec ? !!rec.allow : null;
}

export function serverAllows(pubkey) {
	const pk = clean(pubkey);
	return !!pk && serverLive() && server.has(pk);
}

// A server snapshot that is too old is no snapshot. Kept separate from the Set so an
// expired list is not silently half-believed.
function serverLive() {
	if (!server.size) return false;
	return !serverAt || Date.now() - serverAt <= SERVER_MAX_AGE_MS;
}

// Your favorites, asked of whoever owns that list. Injected rather than imported: the
// follow list is a kind-3 held in app.js against your identity, and this module is not
// where that lives. Defaults to "no", so a caller that never wires it up gets the plain
// two-list rule rather than a crash.
let favoriteCheck = null;

export function setFavoriteSource(fn) {
	favoriteCheck = typeof fn === "function" ? fn : null;
}

export function isFavorited(pubkey) {
	const pk = clean(pubkey);
	if (!pk || !favoriteCheck) return false;
	try {
		return !!favoriteCheck(pk);
	} catch {
		return false; // a broken hook must not decide who is heard
	}
}

// THE RULE, in one place: an explicit local verdict first and absolute, then your
// favorites, then the server where you have said nothing at all.
//
// THE SERVER'S LIST SEEDS AGAIN. It was taken out for a while, on the argument that a
// list you did not build is not your list and everyone arriving already agreeing with
// the instance about who is worth hearing was a server's opinion wearing a reader's
// clothes. It is back because the cost of that purity was paid by exactly the wrong
// person: a new reader, whose first channel was either unfiltered noise or - with the
// filter on - empty, and who had no way to know that curating a list was the fix.
//
// What keeps it honest is the tri-state local list, and that is the argument's real
// answer rather than a concession to it. The server only ever speaks for keys you have
// said NOTHING about; one tap on "unwhitelist npub" is an explicit local deny that the
// server can never override. It is a default, not a verdict.
//
// Favorites sit UNDER the explicit verdict rather than over it: taking a favorite off
// your whitelist has to be possible. Following somebody says you want to read them; it
// does not say you want them in every room forever, and a rule that could not be
// overridden would make the button in the popup lie.
export function isWhitelisted(pubkey) {
	const mine = localVerdict(pubkey);
	if (mine !== null) return mine;
	if (isFavorited(pubkey)) return true;
	return serverAllows(pubkey);
}

// Why somebody is or is not heard, for anything that has to explain itself. The verdict
// and its SOURCE are different questions - "you removed them" and "they were never on
// anybody's list" both mean not heard, and a reader deserves to know which. "server"
// matters most of the four: it is the one a reader did not choose.
export function whitelistSource(pubkey) {
	const mine = localVerdict(pubkey);
	if (mine === true) return "local-allow";
	if (mine === false) return "local-deny";
	if (isFavorited(pubkey)) return "favorite";
	if (serverAllows(pubkey)) return "server";
	return "none";
}

export function localCount() {
	return local.size;
}

// How many people you have actually ADMITTED. Not the same as localCount, which counts
// decisions of both kinds - a reader whose only entries are denials has said plenty and
// admitted nobody, and for every question about whether the filter can do anything it is
// this number that matters, not how much they have thought about it.
export function localAllowCount() {
	let n = 0;
	for (const rec of local.values()) if (rec.allow) n++;
	return n;
}

export function serverCount() {
	return serverLive() ? server.size : 0;
}

export function localEntries() {
	return [...local].map(([pk, rec]) => ({ pubkey: pk, allow: !!rec.allow, at: rec.at }));
}

// --- writing --------------------------------------------------------------------

// Set an explicit local opinion. `allow` true or false; both are decisions and both are
// stored, which is what makes taking somebody off the server's list stick.
export function setLocal(pubkey, allow, storage = globalThis.localStorage) {
	const pk = clean(pubkey);
	if (!pk) return false;
	// re-setting moves it to the end, so the cap evicts the decisions you have not
	// touched in the longest time rather than the first ones you ever made
	local.delete(pk);
	local.set(pk, { at: Date.now(), allow: !!allow });
	while (local.size > MAX_LOCAL) local.delete(local.keys().next().value);
	persistLocal(storage);
	return true;
}

// Forget a local opinion entirely, handing the key back to the server's default. This
// is NOT the same as denying them, and the difference is visible the moment the server
// list has them on it.
export function clearLocal(pubkey, storage = globalThis.localStorage) {
	const pk = clean(pubkey);
	if (!pk || !local.has(pk)) return false;
	local.delete(pk);
	persistLocal(storage);
	return true;
}

// The toggle the action popup drives: whatever the answer is now, make it the other
// one, and make it EXPLICIT either way.
//
// Turning somebody off writes a local deny rather than clearing the entry, because the
// state being toggled away from may have come from the server or from your favorites -
// and clearing would let either put them straight back, which from the reader's side is
// a button that does nothing.
export function toggleWhitelist(pubkey, storage = globalThis.localStorage) {
	const on = isWhitelisted(pubkey);
	setLocal(pubkey, !on, storage);
	return !on;
}

function persistLocal(storage) {
	try {
		storage.setItem(LOCAL_KEY, JSON.stringify(localEntries()));
	} catch {} // quota or private mode: the session still holds it
}

export function loadLocalWhitelist(storage = globalThis.localStorage) {
	try {
		const raw = JSON.parse(storage.getItem(LOCAL_KEY) || "[]");
		if (!Array.isArray(raw)) return 0;
		local = new Map();
		for (const rec of raw) {
			const pk = clean(rec && rec.pubkey);
			if (!pk) continue;
			local.set(pk, { at: Number(rec.at) || Date.now(), allow: !!rec.allow });
		}
	} catch {
		local = new Map();
	}
	return local.size;
}

// --- the server's default list ----------------------------------------------------

function adoptServer(list, at) {
	const next = new Set();
	for (const pk of Array.isArray(list) ? list : []) {
		const s = clean(pk);
		if (s) next.add(s);
		if (next.size >= MAX_SERVER) break;
	}
	server = next;
	serverAt = Number(at) || Date.now();
	return server.size;
}

export function loadCachedServerWhitelist(storage = globalThis.localStorage) {
	try {
		const raw = JSON.parse(storage.getItem(SERVER_CACHE_KEY) || "null");
		if (!raw || !Number.isFinite(raw.at)) return 0;
		if (Date.now() - raw.at > SERVER_MAX_AGE_MS) return 0;
		return adoptServer(raw.keys, raw.at);
	} catch {
		return 0;
	}
}

// Read the deployment's default list. A static file rather than an api call, exactly
// like the censor additions it is modelled on: it is written server-side by the admin
// command and picked up by whoever loads next, which means it works with server assist
// switched off - the same way the censor list and the nip-05 registry already do.
//
// A failed read leaves whatever was cached standing. It cannot empty the list: a
// network blip is not evidence that the deployment has stopped vouching for anybody,
// and treating it as such would empty a reader's channels.
export async function refreshServerWhitelist({ storage = globalThis.localStorage, fetcher = globalThis.fetch } = {}) {
	try {
		const res = await fetcher("/data/whitelist.json", { cache: "no-store" });
		if (!res.ok) return { ok: false, reason: `http ${res.status}` };
		const body = await res.json();
		const list = Array.isArray(body) ? body : body && Array.isArray(body.keys) ? body.keys : null;
		if (!list) return { ok: false, reason: "bad body" };
		const n = adoptServer(list, Date.now());
		try {
			storage.setItem(SERVER_CACHE_KEY, JSON.stringify({ keys: [...server], at: serverAt }));
		} catch {}
		return { ok: true, count: n };
	} catch (e) {
		return { ok: false, reason: e && e.message ? e.message : "failed" };
	}
}

export function whitelistStats() {
	return { local: local.size, server: serverCount(), serverAt };
}

// tests, and a future /whitelist reset
export function clearAllWhitelists(storage = globalThis.localStorage) {
	local = new Map();
	server = new Set();
	serverAt = 0;
	try {
		storage.removeItem(LOCAL_KEY);
		storage.removeItem(SERVER_CACHE_KEY);
	} catch {}
}
