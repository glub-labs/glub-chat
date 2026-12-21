// WHO OWNS A NAME ON THIS INSTANCE.
//
// A chat line's name is a `n` tag, which is to say a string the sender chose. Nothing
// in nostr stops two keys claiming the same one, and nothing in nostr picks between
// them. NIP-05 is the closest thing to an answer - a domain listing a name against a
// pubkey - but it is an answer from whichever domain the profile happens to name, so
// "6ix@glub.chat" and "6ix@primal.net" are two domains vouching for two different keys
// and both are telling the truth. A reader looking at a chat line is not choosing
// between domains; they are trying to work out whether this is the 6ix they know.
//
// So this module answers a narrower question with a single authority: does THIS
// deployment's own NIP-05 registry list this name, and if so, against which key? A name
// in that registry is spoken for here, and anybody else wearing it is wearing somebody
// else's name - whatever other domain vouches for them, and whether or not the reader
// has ever followed anyone.
//
// That last part is the point. The follow-list rule this sits in front of can only
// protect people you have already added, which is precisely backwards for
// impersonation: the reader who has never met you is the one who cannot tell.
//
// WHAT IS FETCHED. `/.well-known/nostr.json` with no `?name=` is the whole registry -
// which is not a leak and not a shortcut, it is what NIP-05 is: that file already
// serves the entire name -> pubkey map to anybody who asks. Asking for it once beats
// asking per name for two reasons that both matter: the endpoint is rate limited well
// below the number of distinct names a busy global feed shows in a minute, and a
// per-name lookup can only ever answer about names already on screen, so the mark would
// arrive a round trip after the line it belongs to.
//
// FAILURE IS NOT AN ANSWER. Unreachable, malformed, a 502 from a proxy - none of them
// mean a name is free. The last good snapshot stands, and if there has never been one
// nobody is marked. A registry we cannot read must never be the reason a real person is
// crossed out.

const STORAGE_KEY = "glub_nip05_claims";

// How often a running client re-reads the registry. Names are bought and renamed by
// hand, so this is slow-moving data; half an hour is far more often than it changes and
// still one request per client per half hour.
export const REFRESH_MS = 30 * 60_000;

// How long a snapshot may stand in for the registry with no successful read at all.
// A name can lapse or be renamed, and a cache with no expiry would go on crossing out
// the person who legitimately holds it now - so an old enough snapshot is not "stale
// but better than nothing", it is wrong, and it is dropped.
export const MAX_AGE_MS = 7 * 24 * 3600_000;

// The safety cap on what is PERSISTED, not on what a session knows.
//
// The registry is a paid list and small today, but it only grows, and something written
// to localStorage on every client forever needs a ceiling that was decided before it
// was needed rather than after. The session holds whatever the server sent; the cap
// only decides what survives a reload, and the entries that survive are the ones this
// reader has actually seen a name matched against (see `use`). So the half kept is the
// half that does anything, and anything evicted comes back on the next read.
export const MAX_NAMES = 500;

// name -> { pk, seen } for this session. `seen` is the ms timestamp of the last time
// this reader looked this name up and got a hit - the eviction order, and nothing else.
let claims = new Map();
let fetchedAt = 0; // when the map came off the wire (0 = it did not, it came off disk)
let byPubkey = new Map(); // pk -> name, rebuilt with `claims`

// Names are compared as a READER compares them - see normalizeName in app.js, which
// this deliberately mirrors rather than imports (this module is the one thing in the
// chain that must not depend on the app). Registry keys arrive already lowercased by
// the server's sanitizeNip05Name, so the folding here is about the CHAT name, which can
// be anything at all.
export function normalizeClaimName(name) {
	return String(name || "")
		.normalize("NFKC")
		.trim()
		.replace(/\s+/g, " ")
		.toLowerCase();
}

const HEX64 = /^[0-9a-f]{64}$/;

function reindex() {
	byPubkey = new Map();
	for (const [name, rec] of claims) {
		// first name wins if a key somehow holds two: the reverse direction only feeds a
		// tooltip, and picking arbitrarily beats a map that reports one of them at random
		if (!byPubkey.has(rec.pk)) byPubkey.set(rec.pk, name);
	}
}

// The pubkey this instance's registry lists for `name`, or "".
export function claimOwner(name) {
	const key = normalizeClaimName(name);
	if (!key) return "";
	const rec = claims.get(key);
	if (!rec) return "";
	// Touched on the way past rather than by a separate call, so the eviction order can
	// never disagree with what was actually used - a `use()` the caller forgot would
	// quietly make the cap evict the names that matter most.
	rec.seen = Date.now();
	return rec.pk;
}

// The registry name this pubkey holds, or "". The tooltip's half of the question.
export function claimNameOf(pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	return (pk && byPubkey.get(pk)) || "";
}

export function claimCount() {
	return claims.size;
}

// Everything the server sent, as a plain object. Nothing in the app needs this; a test
// does, and it is the only way to check the cap without reaching into module state.
export function claimSnapshot() {
	const out = {};
	for (const [name, rec] of claims) out[name] = rec.pk;
	return out;
}

function parseNames(json) {
	const names = json && typeof json === "object" ? json.names : null;
	if (!names || typeof names !== "object") return null;
	const next = new Map();
	for (const [rawName, rawPk] of Object.entries(names)) {
		const name = normalizeClaimName(rawName);
		const pk = String(rawPk || "").toLowerCase();
		// A malformed row is dropped rather than kept as a "claim nobody can satisfy":
		// a name mapped to a non-key would cross out every single person using it,
		// including its rightful owner, which is the worst failure this file has.
		if (!name || !HEX64.test(pk)) continue;
		next.set(name, { pk, seen: 0 });
	}
	return next;
}

// --- persistence -----------------------------------------------------------------

export function loadCachedClaims(storage) {
	const store = storage || safeStorage();
	if (!store) return false;
	try {
		const raw = JSON.parse(store.getItem(STORAGE_KEY) || "null");
		if (!raw || typeof raw !== "object" || !raw.names || typeof raw.names !== "object") return false;
		const at = Number(raw.at) || 0;
		if (!at || Date.now() - at > MAX_AGE_MS) {
			// too old to stand for the registry - see MAX_AGE_MS. Cleared rather than
			// left to rot, so a client that never gets a successful read is not carrying
			// a year-old answer around.
			try { store.removeItem(STORAGE_KEY); } catch {}
			return false;
		}
		const next = new Map();
		for (const [name, rec] of Object.entries(raw.names)) {
			const pk = String(rec && rec.pk ? rec.pk : rec || "").toLowerCase();
			if (!HEX64.test(pk)) continue;
			next.set(normalizeClaimName(name), { pk, seen: Number(rec && rec.seen) || 0 });
		}
		if (!next.size) return false;
		claims = next;
		reindex();
		return true;
	} catch {
		return false;
	}
}

function safeStorage() {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null; // private mode / storage disabled: everything still works, per session
	}
}

function persist(storage) {
	const store = storage || safeStorage();
	if (!store) return;
	// Most recently USED first, so the cap keeps the names this reader actually meets.
	// Entries never matched sort at seen = 0 and go first, which is right: a name nobody
	// on this client has ever seen costs a reload to recover and nothing else.
	const rows = [...claims.entries()].sort((a, b) => b[1].seen - a[1].seen).slice(0, MAX_NAMES);
	const names = {};
	for (const [name, rec] of rows) names[name] = { pk: rec.pk, seen: rec.seen };
	try {
		store.setItem(STORAGE_KEY, JSON.stringify({ at: fetchedAt || Date.now(), names }));
	} catch {} // quota: the session is unaffected, it just re-reads next time
}

// Write the touch timestamps back. Called on a timer rather than on every lookup -
// `claimOwner` runs per rendered name, and a JSON round trip per chat row is not a
// thing to do on a phone.
export function flushClaims(storage) {
	if (claims.size) persist(storage);
}

// --- the read ---------------------------------------------------------------------

let inFlight = null;

// Re-read the registry. `base` is the api origin prefix ("" for same-origin), and the
// path is the ROOT-domain well-known rather than anything under /api, because that is
// where NIP-05 lives and where a fork pointed at its own domain would answer for
// itself.
//
// -> { ok, count, reason } - and on anything but ok the previous snapshot stands.
export async function refreshClaims({ base = "", timeoutMs = 6000, storage = null, force = false } = {}) {
	if (inFlight && !force) return inFlight;
	const run = (async () => {
		const ctl = typeof AbortController === "function" ? new AbortController() : null;
		const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
		try {
			const url = new URL(`${base}/.well-known/nostr.json`, typeof location === "undefined" ? "http://localhost/" : location.href).toString();
			const res = await fetch(url, { signal: ctl ? ctl.signal : undefined, credentials: "omit" });
			if (!res.ok) return { ok: false, reason: `http ${res.status}` };
			const next = parseNames(await res.json());
			if (!next) return { ok: false, reason: "no names map" };
			// Carry the touch timestamps across the replacement. They are this reader's
			// history, not the server's, and dropping them would reset the eviction order
			// to "arbitrary" every half hour - which is the same as not having one.
			for (const [name, rec] of next) {
				const old = claims.get(name);
				if (old && old.pk === rec.pk) rec.seen = old.seen;
			}
			claims = next;
			fetchedAt = Date.now();
			reindex();
			persist(storage);
			return { ok: true, count: claims.size };
		} catch (e) {
			return { ok: false, reason: e && e.name === "AbortError" ? "timeout" : "unreachable" };
		} finally {
			if (timer) clearTimeout(timer);
		}
	})();
	inFlight = run;
	try {
		return await run;
	} finally {
		if (inFlight === run) inFlight = null;
	}
}

// tests only
export function clearClaims(storage) {
	claims = new Map();
	byPubkey = new Map();
	fetchedAt = 0;
	const store = storage || safeStorage();
	try { store && store.removeItem(STORAGE_KEY); } catch {}
}
