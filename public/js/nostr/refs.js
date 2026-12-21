// Inline nostr references: the "nostr:npub1..." and "nostr:nevent1..." strings that
// turn up inside note and message text.
//
// These are NIP-27 (references in content) carried as NIP-21 uris wrapping NIP-19
// bech32 entities, and there are only two things one can mean:
//
//   * a PERSON - npub (bare key) or nprofile (key + relay hints). This is a mention.
//     It says nothing about replies; a reply is an "e" tag in the event's metadata,
//     and a note is routinely both at once - an e-tagged reply whose text also
//     mentions the person it is answering.
//   * an EVENT - note (bare id) or nevent (id + relay hints + optional author).
//     This is a quote: the writer is pointing at something somebody wrote.
//
// naddr is a third shape - a pointer to a REPLACEABLE event by (kind, author,
// identifier) rather than by id - which is how long-form articles and app data are
// addressed. It decodes here for completeness and so that a caller can label it, but
// there is nothing generic to preview: resolving one means knowing what kind 30023
// or 31990 is supposed to look like, and guessing wrong renders somebody's article as
// a chat bubble.
//
// Everything in this file is decode-only and offline. Nothing here touches a relay.
import { nip19 } from "https://esm.sh/nostr-tools@2";

// bech32's data charset - deliberately missing "1", "b", "i" and "o", which is what
// makes a bech32 string self-delimiting enough to scan for in prose.
const B32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

// Lowercase only. bech32 permits either case but forbids mixing, and every client in
// the wild emits lowercase; matching uppercase too would mostly find false positives
// in shouted text and hand nip19.decode strings it refuses anyway.
//
// The leading boundary is the important part. Without it this matches the npub sitting
// inside "https://njump.me/npub1..." and would split a perfectly good link in half, so
// a reference has to START somewhere: beginning of string, whitespace, or an opening
// bracket or quote. "nostr:" in front is optional because plenty of clients paste the
// bare entity.
const REF_SOURCE = `(^|[\\s(\\[{"'])((?:nostr:)?(?:npub|nprofile|note|nevent|naddr)1[${B32}]{20,})`;

export function refPattern() {
	return new RegExp(REF_SOURCE, "g");
}

// -> { type: "profile"|"event"|"addr", ... } or null for anything that does not decode.
//
// Never throws. These strings arrive from other people's clients, and a truncated or
// mistyped entity is an ordinary thing to receive, not an error to handle.
export function decodeRef(token) {
	const raw = String(token || "").replace(/^nostr:/i, "").trim();
	let decoded;
	try {
		decoded = nip19.decode(raw);
	} catch {
		return null;
	}
	const { type, data } = decoded;
	const hex = (v) => {
		const s = String(v || "").toLowerCase();
		return /^[0-9a-f]{64}$/.test(s) ? s : "";
	};
	const rel = (v) => (Array.isArray(v) ? v.filter((u) => typeof u === "string" && /^wss?:\/\//i.test(u)).slice(0, 4) : []);

	if (type === "npub") {
		const pubkey = hex(data);
		return pubkey ? { type: "profile", pubkey, relays: [], raw } : null;
	}
	if (type === "nprofile") {
		const pubkey = hex(data?.pubkey);
		return pubkey ? { type: "profile", pubkey, relays: rel(data?.relays), raw } : null;
	}
	if (type === "note") {
		const id = hex(data);
		return id ? { type: "event", id, author: "", relays: [], raw } : null;
	}
	if (type === "nevent") {
		const id = hex(data?.id);
		return id ? { type: "event", id, author: hex(data?.author), relays: rel(data?.relays), raw } : null;
	}
	if (type === "naddr") {
		const pubkey = hex(data?.pubkey);
		return pubkey
			? { type: "addr", pubkey, kind: Number(data?.kind) || 0, identifier: String(data?.identifier || ""), relays: rel(data?.relays), raw }
			: null;
	}
	// nsec lands here and is dropped on the floor rather than decoded. Nobody should
	// ever be rendering one, and a client that helpfully turned a pasted secret key
	// into a labelled chip would be advertising it.
	return null;
}

// Every reference in a string, as [{ start, end, token, ref }] in order, non-overlapping.
//
// `start`/`end` bound the entity itself, NOT the whitespace the pattern had to consume
// to prove it was at a boundary - so a caller splicing the text back together keeps the
// space in front of the mention.
export function findRefs(text, { max = 8 } = {}) {
	const str = String(text || "");
	if (!str) return [];
	const re = refPattern();
	const out = [];
	let m;
	while ((m = re.exec(str))) {
		const token = m[2];
		const start = m.index + m[1].length;
		const ref = decodeRef(token);
		if (ref) out.push({ start, end: start + token.length, token, ref });
		// a run of back-to-back mentions is one match apart, and without this the
		// boundary character the next one needs has already been eaten
		re.lastIndex = start + token.length;
		if (out.length >= max) break;
	}
	return out;
}
