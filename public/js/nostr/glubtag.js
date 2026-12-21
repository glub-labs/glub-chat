// The "glub" tag, and the one rule about it: a reader only understands metadata
// written by its own build.
//
// Deliberately dependency-free so anything can import it, protocol.js included -
// that module pulls nostr-tools from esm.sh, and this has to stay reachable from
// places that cannot.
//
// --- what this replaced, and why ---------------------------------------------------
//
// The rule here used to be structural: an event carrying more than one `glub` tag was
// refused, because glubMeta merges across tags with first-key-wins and splitting the
// pairs was a way to choose which copy of a key won. That caught one trick. It did not
// catch the general problem it was standing in for, which is that the metadata's SHAPE
// changes - a field gains a meaning, a value changes units - and a reader that parses
// a shape it was not written for is not protected by any amount of counting tags.
//
// So the tag now says which build wrote it, and a reader accepts only its own. That
// covers the duplicate-tag trick as a side effect (a forged tag would have to carry the
// right build too, and if it does, it is a message from a client running our code) and
// covers every future shape change without anyone having to think of it in advance.

export const GLUB_TAG = "glub";

// The field, and it is one character on purpose: it rides on every message this client
// sends, and a tag is not a place to spend bytes on prose.
export const GLUB_VERSION_FIELD = "v";

// The `client` tag this app stamps on what it sends. Here rather than in app.js so the
// value the gate compares against and the value we write are one string: two copies of
// it would drift the moment either moved, and the failure would be silent in both
// directions - our own events refused, or somebody else's let through.
export const GLUB_CLIENT_TAG = "glub.chat";

// The `client` tag's value, lowercased, or "".
function clientOf(ev) {
	for (const tag of (ev && ev.tags) || []) {
		if (Array.isArray(tag) && tag[0] === "client" && typeof tag[1] === "string") return tag[1].toLowerCase();
	}
	return "";
}

// Does this event SAY it came from this client, whether or not it carries any of our
// metadata? A `client` tag is a claim, and an event making that claim is asking to be
// read as one of ours - so it is asked which build wrote it, exactly as one carrying a
// glub tag is.
export function claimsGlubClient(ev) {
	return clientOf(ev) === GLUB_CLIENT_TAG;
}

// Does this event carry glub metadata at all?
//
// The distinction the whole rule turns on. Native bitchat, and every other nostr
// client, writes no glub tag - there is nothing of ours in their events to misread, so
// the version gate has nothing to say about them and they pass untouched. Only an
// event claiming to carry OUR metadata is asked which build wrote it.
export function hasGlubTag(ev) {
	for (const tag of (ev && ev.tags) || []) {
		if (Array.isArray(tag) && tag[0] === GLUB_TAG) return true;
	}
	return false;
}

// The build stamped into the tag, or "" if there is none.
//
// Read across every glub tag, first-wins, exactly as glubMeta reads every other field -
// so an event cannot declare one build in a tag a reader looks at and another in a tag
// it does not.
export function glubVersion(ev) {
	for (const tag of (ev && ev.tags) || []) {
		if (!Array.isArray(tag) || tag[0] !== GLUB_TAG) continue;
		for (let i = 1; i + 1 < tag.length; i += 2) {
			if (tag[i] === GLUB_VERSION_FIELD && typeof tag[i + 1] === "string") return tag[i + 1];
		}
	}
	return "";
}

// THE RULE. An event whose glub metadata was written by a different build of this
// client is dropped outright - not rendered stripped, not rendered plain, dropped, as
// though it had never arrived.
//
// TWO WAYS TO BE ASKED. An event is ours to version if it carries glub metadata, or
// if it merely SAYS it is ours - `client: glub.chat` with nothing else on it is still
// a claim to be this client, and an event making that claim without the build to back
// it is exactly the thing the gate is for. Checking only the metadata left a gap you
// could walk through by writing no metadata at all.
//
// Two things still pass without being asked, and both matter:
//
//   neither mark     not our metadata and not claiming to be us, so not ours to
//                    version. This is what keeps native bitchat and every other client
//                    on the network visible, and getting it wrong would empty the room.
//
//   no build known   `current` is the sha the server stamped into the page. A checkout
//                    without git, or a build served by something that does not stamp,
//                    has nothing to compare against - and a gate with no reference
//                    point that defaults to "drop" would hide the entire network
//                    rather than admit it does not know.
export function glubVersionOk(ev, current) {
	if (!hasGlubTag(ev) && !claimsGlubClient(ev)) return true;
	if (!current) return true;
	return glubVersion(ev) === current;
}
