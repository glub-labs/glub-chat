// Reactions as native bitchat sends them: ordinary text, read back into a reaction.

import { graphemes } from "./reaction-store.js";

// --- bitchat 2.0 reactions in a channel ----------------------------------------------
//
// bitchat 2.0 reacts by posting an ordinary kind-20000 message to the channel:
//   [react:<first 8 hex of the message id>:<emoji>]
// and the same message from the same person again takes it back - a toggle, counted
// by parity (MessageInteractionCodec.aggregateReactions). Glub now speaks exactly that
// in geohash channels, both ways, so the two clients see each other's reactions. Our
// own side-channel reactions are still READ (older glub clients send them) and still
// used where bitchat has no room to send to: guilds, %named channels, live chat, DMs.
export const WIRE_REACT_RE = /^\[react:([^:\]\s]{1,16}):(.+)\]$/u;
export const WIRE_REACT_MAX = 2000; // tracked toggles, bounded
export const WIRE_PENDING_MAX = 500; // reactions waiting for their message to arrive

export function parseWireReaction(content) {
	const m = WIRE_REACT_RE.exec(String(content || "").trim());
	if (!m) return null;
	const emoji = m[2].trim();
	// bitchat caps the emoji at four characters (graphemes) - "YES" is allowed, a
	// sentence is not
	if (!emoji || graphemes(emoji).length > 4) return null;
	return { short: m[1].toLowerCase(), emoji };
}

// key -> { ids: Set of reaction event ids, maxTs, bias }. The state is the PARITY of
// how many toggles a person has sent for one emoji on one message - so it does not
// matter in which order the relays hand them over. `bias` corrects the parity for our
// own sends when we never saw the toggle it undoes (see sendWireReaction).
export const wireToggles = new Map();
export const wirePending = []; // [{ geo, short, emoji, ev }]

export function wireOn(rec) {
	return (rec.ids.size + rec.bias) % 2 === 1;
}

// the short id is a PREFIX of the message's id, compared without case: a channel
// message is a nostr event id (lowercase hex), a DM is bitchat's own message id,
// which is an uppercase UUID
export const wireMatches = (id, short) => String(id || "").toLowerCase().startsWith(short);
