// The tag algebra of a NIP-02 contact list, and nothing else.
//
// Split out from contacts.js (which owns the relay sockets) because this half is
// pure: tags in, tags out, no network, no crypto, no imports. That is worth a file
// of its own here, because this is the code that can destroy something a user
// cannot get back.
//
// kind 3 is REPLACEABLE. There is no "add" operation on the wire - publishing a list
// replaces the one before it - so every edit is a read-modify-write of somebody's
// existing list. Get it wrong and a person who imported their nsec, tapped "add
// user" once, and had four hundred follows now has one, on every client they own.
//
// Hence the rule these functions exist to keep: an edit changes exactly the one
// thing it was asked to change. Unknown tags survive. Tag order survives. Relay
// hints and petnames put there by other clients survive. We are editing somebody's
// list, not rewriting it into our own dialect - most of what is in there was not
// put there by us and is none of our business.

export const isPubkey = (x) => /^[0-9a-f]{64}$/.test(String(x || "").toLowerCase());

// The follows in a tag list, in order, de-duplicated. A malformed or non-"p" tag is
// skipped rather than thrown on: this is somebody else's data, and half of nostr's
// tags are things this client has never heard of.
export function followsFrom(tags) {
	const out = [];
	const seen = new Set();
	for (const tag of Array.isArray(tags) ? tags : []) {
		if (!Array.isArray(tag) || tag[0] !== "p") continue;
		const pk = String(tag[1] || "").toLowerCase();
		if (!isPubkey(pk) || seen.has(pk)) continue;
		seen.add(pk);
		out.push({ pubkey: pk, relay: typeof tag[2] === "string" ? tag[2] : "", petname: typeof tag[3] === "string" ? tag[3] : "" });
	}
	return out;
}

export const follows = (tags) => followsFrom(tags).map((f) => f.pubkey);
export const isFollowing = (tags, pubkey) => follows(tags).includes(String(pubkey || "").toLowerCase());

// Add one person, leaving everything else exactly as it was. Appends rather than
// inserts, because a follow list has an order and other clients render it.
export function withFollow(tags, pubkey, { relay = "", petname = "" } = {}) {
	const list = Array.isArray(tags) ? tags.slice() : [];
	const pk = String(pubkey || "").toLowerCase();
	if (!isPubkey(pk) || isFollowing(list, pk)) return list;
	// only carry the optional slots when there is something to put in them: a
	// ["p", pk, "", ""] is uglier than a ["p", pk] and means the same thing
	list.push(relay || petname ? ["p", pk, relay, petname] : ["p", pk]);
	return list;
}

// ...and remove them, touching nothing else. Every "p" tag for that key goes, in
// case the list arrived carrying duplicates.
export function withoutFollow(tags, pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	return (Array.isArray(tags) ? tags : []).filter((tag) => !(Array.isArray(tag) && tag[0] === "p" && String(tag[1] || "").toLowerCase() === pk));
}
