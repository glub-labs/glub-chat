// The side channel: structured, machine-readable messages that are NOT chat.
//
// Reactions, game moves, typing hints, whatever comes next - things one glub
// client says to another that no human is meant to read as a line of text.
//
// --- why a new kind, not a kind-20000 with json in it ------------------------
//
// The obvious idea is to keep using the chat kind and put json in `content`.
// That fails at the first hop: bitchat subscribes to kinds [20000, 20001] and
// renders every 20000 it receives as somebody's message. A json body would show
// up in every native client as a wall of braces, and there is nothing we can put
// in the event to stop that - the sender does not control the reader.
//
// A distinct kind fixes it at the source instead of asking anyone to cooperate:
// native never asks the relay for 20002, so a relay never sends it one. The
// events are not ignored, they are not delivered. That is what makes this
// invisible rather than merely quiet, and it is why the kind is the mechanism
// and everything below is just an envelope.
//
// Ephemeral (the 20000-29999 band) to match chat: relays are not asked to store
// these, and a client that was not listening when one went past has missed it.
// Anything that must survive a reload is the caller's job to persist locally.
//
// --- what this module is and is not ------------------------------------------
//
// It is the envelope and the wire format, and NOTHING about transport. A side
// channel message is the same shape whether it travels as a public 20002, sealed
// inside a guild's own kind, or wrapped in a dm - which is the point, because a
// feature built on it should not have to know which room it is in. app.js owns
// the routing; this file owns what is being routed.

export const SIDE_KIND = 20002;

// Bumped only for a change that an older client could MISREAD, not for new
// types - an unknown `t` is already handled (dropped by the dispatcher), so
// adding one is not a version bump. Readers reject anything they don't know,
// which is what lets v2 be introduced without v1 clients acting on half of it.
export const SIDE_VERSION = 1;

// Bounds. These exist because everything here is attacker-supplied: a peer can
// send any json they like, and the only thing standing between that and our
// state is this file.
const MAX_TYPE_LEN = 32;
const MAX_BODY_BYTES = 8 * 1024; // one envelope; generous for a game board, far short of a payload bomb
const TYPE_RE = /^[a-z][a-z0-9_.:-]*$/; // lowercase, namespaced - "reaction", "game.ttt.move"

// { v, t, d } - version, type, data. Short keys because these can be chatty:
// a reaction is a handful of bytes of meaning and shouldn't carry more overhead
// than that.
export function encodeSide(type, data) {
	const t = String(type || "");
	if (!TYPE_RE.test(t) || t.length > MAX_TYPE_LEN) throw new Error("bad side type");
	const body = JSON.stringify({ v: SIDE_VERSION, t, d: data === undefined ? {} : data });
	if (body.length > MAX_BODY_BYTES) throw new Error("side payload too large");
	return body;
}

// Parse + validate one envelope. Returns { v, t, d } or null - never throws, and
// never returns something half-checked, because every caller is a dispatcher
// that would otherwise hand junk to a feature handler.
//
// Deliberately strict about `d` being a plain object: handlers index into it, and
// an array or a string there means every one of them needs its own guard. One
// check here is worth a dozen scattered ones.
export function decodeSide(raw) {
	const text = typeof raw === "string" ? raw : "";
	if (!text || text.length > MAX_BODY_BYTES) return null;
	let obj;
	try {
		obj = JSON.parse(text);
	} catch {
		return null;
	}
	if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
	if (obj.v !== SIDE_VERSION) return null;
	const t = typeof obj.t === "string" ? obj.t : "";
	if (!TYPE_RE.test(t) || t.length > MAX_TYPE_LEN) return null;
	const d = obj.d;
	if (d === null || typeof d !== "object" || Array.isArray(d)) return null;
	return { v: obj.v, t, d };
}

// A public side-channel event: the geohash in a "g" tag exactly like chat, so it
// rides the same relay routing and the same channel scoping. `tags` lets a
// caller add its own (an "e" tag naming the message a reaction is about, say)
// without this module knowing what they mean.
export function buildSideEvent({ type, data, geohash, pk, tags = [] }) {
	return {
		kind: SIDE_KIND,
		created_at: Math.floor(Date.now() / 1000),
		tags: [["g", String(geohash || "")], ...tags],
		content: encodeSide(type, data),
		pubkey: pk,
	};
}

// --- edits --------------------------------------------------------------------
//
// "The message I sent as <id> now reads <body>." A statement of what the message
// IS, not a diff - for the same reason a reaction is absolute rather than a
// counter: these are ephemeral and unordered, and a patch that arrives twice, out
// of order, or against a version you never saw cannot be applied. A whole body
// converges however many times it arrives.
//
// The target rides in the DATA rather than in an "e" tag, which is the convention
// reactions already set. A tag only exists on the public transport; a guild seals
// its payload and a dm wraps it, and neither carries one. In the body it works the
// same on all three.
//
// NOTHING HERE DECIDES WHETHER AN EDIT IS ALLOWED. This validates a shape. The
// question that matters - is the sender the person who wrote the message being
// edited - can only be answered by the reader, who is the only one holding the
// original, and it is answered in app.js.
export const EDIT_TYPE = "edit";

// generous, and the same order as a long message. An edit that could be longer
// than a message could say things a message cannot.
const MAX_EDIT_LEN = 8000;

export function encodeEditData(eventId, body) {
	return { e: String(eventId || ""), b: String(body || "") };
}

// { e, b } -> { id, body }, or null. Strict about both: an empty body is a
// deletion wearing an edit's clothes, and this is not that feature.
export function decodeEditData(d) {
	const id = d && typeof d.e === "string" ? d.e : "";
	const raw = d && typeof d.b === "string" ? d.b : "";
	if (!/^[0-9a-f]{64}$/.test(id)) return null;
	const body = raw.replace(/\r/g, "").trim();
	if (!body || body.length > MAX_EDIT_LEN) return null;
	return { id, body };
}

// the "e" tag convention for "this is ABOUT that event" (NIP-01's referencing
// tag). Kept here so every feature that targets a message spells it the same way.
export function targetTag(eventId) {
	return ["e", String(eventId || "")];
}

export function targetOf(ev) {
	const tag = Array.isArray(ev && ev.tags) ? ev.tags.find((x) => Array.isArray(x) && x[0] === "e") : null;
	return tag && typeof tag[1] === "string" ? tag[1] : "";
}
