// HOW A CHANNEL IS SPELLED, in one place.
//
// Two transports carry rooms in this client (see nostr/protocol.js):
//
//   #9q5  #minecraft    kind 20000 with a ["g", name] tag. bitchat's channels and
//                       ours. The name may or may not decode as a geohash - a word
//                       channel is a perfectly ordinary one that simply has no
//                       coordinates - and either way it rides 20000.
//   %nymchat            kind 23333 with a ["d", name] tag. nymchat's named channels.
//                       Only clients speaking that kind are in these rooms.
//
// "%" rather than "#" because they are NOT the same network. #minecraft and %minecraft
// can both exist, hold different people, and neither is the other; one sigil for both
// would make a channel name ambiguous in the one place it has to be exact.
//
// THE PREFIX IS PART OF THE KEY everywhere inside the client - focusedGeo, entry.geo,
// mute sets, ping maps, unread counts - which is what keeps the split cheap: every
// comparison and Map in there already works on this string. Only the two ends strip or
// add it: the wire (which sends a bare ["d","nymchat"]) and the screen.
//
// Its own module because BOTH the app and the i18n layer need the rule, and i18n must
// not reach into app.js - a copy of a one-line rule in two files is a rule that will
// eventually be two different rules.

export const NAMED_PREFIX = "%";

export const isNamedChannel = (key) => typeof key === "string" && key.startsWith(NAMED_PREFIX);

// the wire name: "%nymchat" -> "nymchat". Never send the prefix.
export const namedNameOf = (key) => (isNamedChannel(key) ? key.slice(1) : "");

// A channel as it is WRITTEN. `clip` trims the NAME, never the sigil, so both kinds
// clip to the same visible width.
export function channelLabel(key, clip = null) {
	const s = String(key || "");
	if (isNamedChannel(s)) return NAMED_PREFIX + (clip ? clip(s.slice(1)) : s.slice(1));
	return "#" + (clip ? clip(s) : s);
}
