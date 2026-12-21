// NIP-98: proving who is making an HTTP request, with a signature instead of a session.
//
// The bot side of this codebase never needed it. Every patron command reads its pubkey
// off a chat event the aggregator has already verified, so `ev.pubkey` is proof rather
// than a claim, and there is no login anywhere in the API. Giving a patron a settings
// FIELD to rename their nip-05 breaks that, because a form post is not a signed event -
// so the request has to carry its own proof.
//
// The shape is the standard one, already used on the way out of this client for media
// uploads (public/js/nostr/nip96.js): a one-off kind-27235 event naming the exact url
// and method, sent as `Authorization: Nostr <base64(json)>`. No token is stored, on
// either side, and nothing here can be replayed against a different endpoint.
import { verifyEvent } from "./nostr.mjs";
import crypto from "node:crypto";

const AUTH_KIND = 27235;
// NIP-98 suggests 60 seconds. The window is the entire replay defence for a stateless
// verifier, so it is kept tight - a signature made now and used now is the only thing
// that should work - with room for the clock skew any two machines will have.
const MAX_AGE_SEC = 60;
const MAX_FUTURE_SEC = 30;
// ...and inside that window, the one-off is enforced for real: an id that has already
// been spent is refused, so a proof captured in flight cannot be used a second time
// before it expires. Bounded, and swept by the same age rule that bounds the window.
const spent = new Map(); // event id -> expiry (ms)

function sweepSpent(nowMs) {
	if (spent.size < 512) return; // cheap: only walk when it has grown enough to matter
	for (const [id, until] of spent) if (until <= nowMs) spent.delete(id);
}

function tagValue(ev, name) {
	const tags = Array.isArray(ev.tags) ? ev.tags : [];
	const hit = tags.find((t) => Array.isArray(t) && t[0] === name && typeof t[1] === "string");
	return hit ? hit[1] : "";
}

// Where the request actually landed, as the client would have addressed it.
//
// `trust proxy` is set to loopback, so req.protocol and req.hostname already follow
// X-Forwarded-* from our own reverse proxy and nothing else - which is what makes them
// safe to compare against. A deployment behind a proxy that rewrites the path would
// need this to change, and would know it: every request would fail with url-mismatch
// rather than silently accepting anything.
// The url the CLIENT asked for, which is the one it signed - not the one this process
// was reached by.
//
// Those differ the moment a proxy is involved, and there are two here: nginx in front,
// and glub's own static server passing /api through. A hop that rewrites Host (as ours
// did) leaves this rebuilding "http://localhost:3001/api/censor" for a request the
// browser signed as "https://glub.chat/api/censor", and every signature fails.
//
// x-forwarded-host is preferred for that reason. It is only trustworthy because
// express is configured with trust proxy "loopback", so the header counts when it
// arrives from our own proxy and is ignored from anywhere else - without that a caller
// could sign for any host and name it here.
function requestUrl(req) {
	const fwdHost = String(req.get("x-forwarded-host") || "").split(",")[0].trim();
	const host = fwdHost || req.get("host") || req.hostname || "";
	return `${req.protocol}://${host}${req.originalUrl.split("?")[0]}`;
}

// Two urls name the same endpoint. Compared by parts rather than by string: a client
// that signs "https://glub.chat/api/patron/nip05" and one that signs the same url with
// a trailing slash or a :443 on the host are both addressing this handler, and
// refusing one of them would be a bug nobody could debug from the outside.
//
// The parts that are NOT forgiven are the ones that carry the guarantee: host and
// path. A proof signed for another host, or for another endpoint on this one, is
// exactly what this is here to refuse.
function sameEndpoint(a, b) {
	let x, y;
	try {
		x = new URL(a);
		y = new URL(b);
	} catch {
		return false;
	}
	const path = (u) => (u.pathname.endsWith("/") && u.pathname !== "/" ? u.pathname.slice(0, -1) : u.pathname);
	return x.host.toLowerCase() === y.host.toLowerCase() && path(x) === path(y);
}

// Verify the Authorization header on `req`, optionally binding it to the request body.
//
// Returns { ok: true, pubkey } or { ok: false, error }. The error strings are the
// caller's to translate or swallow; they are deliberately specific, because the three
// things that realistically go wrong here - a clock, a proxy, a stale tab - are
// indistinguishable from "denied" without them.
export function verifyNip98(req, { body = null } = {}) {
	const header = req.get("authorization") || "";
	const m = /^Nostr\s+(.+)$/i.exec(header.trim());
	if (!m) return { ok: false, error: "missing authorization" };

	let ev;
	try {
		const json = Buffer.from(m[1], "base64").toString("utf8");
		if (json.length > 8192) return { ok: false, error: "auth too large" };
		ev = JSON.parse(json);
	} catch {
		return { ok: false, error: "malformed authorization" };
	}
	if (!ev || typeof ev !== "object" || ev.kind !== AUTH_KIND) return { ok: false, error: "wrong kind" };

	// the signature FIRST: everything read off the event below is only meaningful once
	// it is known to have been signed by the key it names
	let signed = false;
	try {
		signed = verifyEvent(ev);
	} catch {
		signed = false;
	}
	if (!signed) return { ok: false, error: "bad signature" };

	const nowMs = Date.now();
	const age = Math.floor(nowMs / 1000) - Number(ev.created_at || 0);
	if (!Number.isFinite(age) || age > MAX_AGE_SEC) return { ok: false, error: "expired" };
	if (age < -MAX_FUTURE_SEC) return { ok: false, error: "clock skew" };

	if (!sameEndpoint(tagValue(ev, "u"), requestUrl(req))) return { ok: false, error: "url mismatch" };
	if (String(tagValue(ev, "method") || "").toUpperCase() !== req.method.toUpperCase())
		return { ok: false, error: "method mismatch" };

	// The body, when there is one. Optional in NIP-98, required here: without it the
	// proof says "this key wanted to POST to this url" and says nothing about WHAT -
	// so a captured proof for one rename would authorise any other.
	if (body !== null) {
		const want = crypto.createHash("sha256").update(body).digest("hex");
		if (tagValue(ev, "payload") !== want) return { ok: false, error: "payload mismatch" };
	}

	sweepSpent(nowMs);
	if (spent.has(ev.id)) return { ok: false, error: "already used" };
	spent.set(ev.id, nowMs + (MAX_AGE_SEC + MAX_FUTURE_SEC) * 1000);

	return { ok: true, pubkey: String(ev.pubkey).toLowerCase() };
}
