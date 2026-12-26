// Checking the two claims a nostr profile makes about the outside world.
//
// A kind-0 event is self-signed, so `nip05` and `lud16` are assertions, not facts:
// anyone can put frankie@google.com in their profile and it is a validly signed
// event saying so. Rendering that string as-is is how a client turns a claim into
// an apparent endorsement. So this module goes and asks.
//
// READER SIDE ONLY. Nothing here runs when someone edits their own profile - a
// person is allowed to enter an address before it resolves, and refusing to save
// an unverifiable one would just mean their own client lies to them about what
// they published. The check belongs where the trust decision is made.
//
// The two checks establish DIFFERENT things, and conflating them would be its own
// small lie:
//
//   nip05  - the operator of that domain lists this exact pubkey under that name.
//            It is an endorsement by the domain, so it can be "verified".
//   lud16  - the address resolves to a working lnurl-pay endpoint. That is all.
//            NOTHING in lnurl ties an address to a nostr key, so a live address
//            proves the money would go somewhere, never that it goes to THEM.
//            It gets "live", never "verified", and the ui says so.
//
// Failure is never verification. A timeout, a CORS refusal or a dead host all
// report "unknown", which the ui shows as unchecked rather than as either answer -
// there is a real difference between "this domain denies them" and "we could not
// reach this domain", and a reader deciding whether to trust someone needs it.

const TIMEOUT_MS = 6000;
// A pass is cached longer than a failure: a domain that vouches for a key keeps
// doing so, while a failure is often a blip and shouldn't stick to someone's
// profile for half an hour.
const TTL_OK_MS = 30 * 60_000;
const TTL_FAIL_MS = 5 * 60_000;
const CACHE_MAX = 400;

// The local part per NIP-05. Deliberately strict, and not only for spec reasons:
// this string is about to be interpolated into a url, so anything that could be a
// path, a query or a second host has no business in it.
const LOCAL_RE = /^[a-z0-9\-_.]+$/i;
// A hostname, and only a hostname - no scheme, no port, no path, no userinfo. The
// whole point is that WE choose the url and the profile only fills in two blanks.
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const HEX64 = /^[0-9a-f]{64}$/;

const cache = new Map(); // key -> { at, ttl, result }

function cached(key) {
	const hit = cache.get(key);
	if (!hit) return null;
	if (Date.now() - hit.at > hit.ttl) {
		cache.delete(key);
		return null;
	}
	return hit.result;
}

function remember(key, result) {
	// insertion-ordered, so the oldest key is the first one out
	if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
	cache.set(key, { at: Date.now(), ttl: result.status === "ok" ? TTL_OK_MS : TTL_FAIL_MS, result });
	return result;
}

// Split "name@domain" into parts we are willing to put in a url, or null.
export function splitAddress(raw) {
	const s = String(raw || "").trim();
	// exactly one "@": "a@b@c" is not an address, and picking a side would be a guess
	const at = s.indexOf("@");
	if (at < 1 || at !== s.lastIndexOf("@")) return null;
	const local = s.slice(0, at);
	const domain = s.slice(at + 1).toLowerCase();
	if (!LOCAL_RE.test(local) || !HOST_RE.test(domain)) return null;
	return { local, domain };
}

// Always https, and always a url we built. A profile that tries to smuggle in a
// scheme or a path fails splitAddress above rather than being sanitized here.
async function getJson(url) {
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
	try {
		const res = await fetch(url, { signal: ctl.signal, redirect: "follow", credentials: "omit" });
		if (!res.ok) return { ok: false, reason: `http ${res.status}` };
		return { ok: true, json: await res.json() };
	} catch (e) {
		// a CORS refusal is indistinguishable from a dead host here, and both mean
		// the same thing to a reader: we did not get an answer
		return { ok: false, reason: e?.name === "AbortError" ? "timeout" : "unreachable" };
	} finally {
		clearTimeout(timer);
	}
}

// Does `domain` list `pubkey` under `local`?
//
// -> { status: "ok" | "mismatch" | "absent" | "unknown" | "malformed", domain, local,
//      found } where `found` is the pubkey the domain DID return, when it returned one.
export async function verifyNip05(pubkey, claim) {
	const pk = String(pubkey || "").toLowerCase();
	const parts = splitAddress(claim);
	if (!HEX64.test(pk) || !parts) return { status: "malformed" };

	const key = `nip05:${pk}:${claim}`;
	const hit = cached(key);
	if (hit) return hit;

	const { local, domain } = parts;
	const url = `https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(local)}`;
	const res = await getJson(url);
	if (!res.ok) return remember(key, { status: "unknown", domain, local, reason: res.reason });

	const names = res.json && typeof res.json === "object" ? res.json.names : null;
	if (!names || typeof names !== "object") return remember(key, { status: "unknown", domain, local, reason: "no names map" });

	// NIP-05 local parts are case-insensitive in practice while the map key is
	// whatever the operator typed, so match the name case-insensitively and the
	// pubkey (hex) likewise.
	const wanted = local.toLowerCase();
	let found = "";
	for (const [name, value] of Object.entries(names)) {
		if (String(name).toLowerCase() === wanted) {
			found = String(value || "").toLowerCase();
			break;
		}
	}
	if (!found) return remember(key, { status: "absent", domain, local });
	return remember(key, { status: found === pk ? "ok" : "mismatch", domain, local, found });
}

// Does `lud16` resolve to a working lnurl-pay endpoint?
//
// -> { status: "ok" | "dead" | "unknown" | "malformed", domain, local, min, max,
//      allowsNostr } - min/max in sats, since lnurl speaks millisats.
//
// "ok" means payable, NOT owned. See the header: there is no field in an
// lnurl-pay response that a nostr key could be checked against.
// `again`: ask even if an answer is remembered (for one that was only "not reached")
export async function verifyLightningAddress(claim, { again = false } = {}) {
	const parts = splitAddress(claim);
	if (!parts) return { status: "malformed" };

	const key = `lud16:${claim}`;
	const hit = again ? null : cached(key);
	if (hit) return hit;

	const { local, domain } = parts;
	const url = `https://${domain}/.well-known/lnurlp/${encodeURIComponent(local)}`;
	const res = await getJson(url);
	if (!res.ok) return remember(key, { status: "unknown", domain, local, reason: res.reason });

	const j = res.json;
	// LUD-06: a pay endpoint answers with tag "payRequest" and an https callback.
	// Anything else is a url that exists and cannot take a payment, which is a
	// different thing from an address that is simply down.
	const good =
		j &&
		typeof j === "object" &&
		j.tag === "payRequest" &&
		typeof j.callback === "string" &&
		/^https:\/\//i.test(j.callback);
	if (!good) return remember(key, { status: "dead", domain, local, reason: j?.reason || "not a pay endpoint" });

	const sats = (msat) => (Number.isFinite(Number(msat)) ? Math.floor(Number(msat) / 1000) : null);
	return remember(key, {
		status: "ok",
		domain,
		local,
		min: sats(j.minSendable),
		max: sats(j.maxSendable),
		// LUD-18/NIP-57: present when the endpoint can issue zap receipts
		allowsNostr: !!j.allowsNostr,
		// ...and the key those receipts are signed with: a receipt from any other key is
		// not from this address's service, whatever it claims (see zapReceipts.js)
		nostrPubkey: /^[0-9a-f]{64}$/i.test(String(j.nostrPubkey || "")) ? String(j.nostrPubkey).toLowerCase() : "",
	});
}

// exposed so a test can prove the cache is actually consulted rather than assumed
export function clearVerifyCache() {
	cache.clear();
}
