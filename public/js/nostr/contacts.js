// NIP-02 contact lists: who you have added, in the format every other nostr client
// already speaks.
//
// A kind-3 event is one person's whole follow list. Each ["p", <pubkey>, <relay>,
// <petname>] tag is one person followed; the event is REPLACEABLE, so relays keep
// only your newest one and publishing a new list throws the old one away. That is
// the entire storage model - there is no "add" operation on the wire, only "here is
// my list now".
//
// Which makes the read-modify-write below the most important thing in this file, and
// the one bit that can destroy something real. Somebody imports an nsec from another
// client, taps "add user" once, and if this published a list containing only that one
// person it would wipe hundreds of follows off every client they own. So:
//
//   - never build a list from nothing. Fetch the newest one first, and if the fetch
//     failed rather than came back empty, REFUSE to publish (see reachedRelays).
//   - carry the whole event forward, not the bits we understand. Unknown tags stay,
//     tag order stays, and `content` - which older clients use for a relay-list JSON
//     blob and NIP-02 still tolerates - is passed through untouched. We are editing
//     somebody's list, not rewriting it into our own dialect.
//
// The relay set is the profile one (kind 3 lives with kind 0, not on the geohash chat
// relays), and the socket pool is profileEdit's. The read-modify-write itself - the
// part that must not drop anything - is in follows.js, which is pure and separately
// tested.

import { verifyEvent } from "./protocol.js";
import { openPool, PROFILE_RELAYS } from "./profileEdit.js";
import { isPubkey } from "./follows.js";

// the list algebra lives in follows.js and is re-exported here so callers have one
// import for "contact lists" rather than having to know which half they want
export * from "./follows.js";

export const CONTACTS_KIND = 3;

const FETCH_TIMEOUT_MS = 6000;
const FETCH_GRACE_MS = 700; // once we have a hit, wait briefly for a newer one
const PUBLISH_TIMEOUT_MS = 7000;
const PUBLISH_SETTLE_MS = 1500;

function defaultRelays() {
	if (typeof window !== "undefined" && Array.isArray(window.GLUB_PROFILE_RELAYS) && window.GLUB_PROFILE_RELAYS.length) {
		return window.GLUB_PROFILE_RELAYS;
	}
	return PROFILE_RELAYS;
}

// The subset of the profile relays that the geohash CHAT pool never dials.
//
// This exists because of a measured interference, not a theory. PROFILE_RELAYS
// overlaps the general relays chat uses - damus, nos.lol, primal are on both lists -
// and a browser serializes pending websocket handshakes PER HOST. So a background
// read of the follow list, opening its own socket to nos.lol while that host is slow
// or unreachable, puts the chat pool's handshake to nos.lol in a queue behind it.
// The symptom was chat's, not ours: the first message addressed to a channel from
// the global feed stopped being delivered at all.
//
// purplepag.es and relay.nostr.band are index relays - they carry kind 0 and kind 3
// and no geohash chat - so reading from these two costs the chat pool nothing.
//
// Only the BACKGROUND read uses this. A read you asked for, and every write, uses
// the full set: you are waiting on those deliberately, reach matters more than
// politeness, and they are rare.
export const QUIET_CONTACT_RELAYS = ["wss://purplepag.es", "wss://relay.nostr.band"];

export function backgroundRelays() {
	const configured = defaultRelays();
	if (configured !== PROFILE_RELAYS) return configured; // a test/override pointed us somewhere
	return QUIET_CONTACT_RELAYS;
}

// Somebody's newest contact list.
//
// Resolves { tags, content, updated, reachedRelays }. The last one is the difference
// between "this person follows nobody" and "we could not ask", which are the same
// empty list and must never be treated the same way by a writer: publishing an edit
// on top of a list we failed to fetch is how you delete somebody's follows.
export function fetchContactList(pubkey, { relays = defaultRelays() } = {}) {
	return new Promise((resolve) => {
		const pk = String(pubkey || "").toLowerCase();
		if (!isPubkey(pk)) return resolve({ tags: [], content: "", updated: 0, reachedRelays: 0 });

		const subId = "glub-cont-" + Math.random().toString(36).slice(2, 8);
		let best = null;
		let reached = 0; // relays that answered us at all (EVENT or EOSE)
		let graceTimer = null;
		let done = false;

		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(graceTimer);
			clearTimeout(hardTimer);
			close();
			resolve({
				tags: Array.isArray(best?.tags) ? best.tags : [],
				content: typeof best?.content === "string" ? best.content : "",
				updated: best?.created_at || 0,
				reachedRelays: reached,
			});
		};

		const req = JSON.stringify(["REQ", subId, { kinds: [CONTACTS_KIND], authors: [pk], limit: 1 }]);
		const close = openPool(relays, {
			onOpen: (ws) => ws.send(req),
			onFrame: (frame) => {
				const [type, sid, ev] = frame;
				if (sid !== subId) return;
				if (type === "EVENT" && ev && ev.kind === CONTACTS_KIND && String(ev.pubkey || "").toLowerCase() === pk) {
					reached++;
					if ((!best || ev.created_at > best.created_at) && verifyEvent(ev)) {
						best = ev;
						if (!graceTimer) graceTimer = setTimeout(finish, FETCH_GRACE_MS);
					}
				} else if (type === "EOSE") {
					// an EOSE with no event is a real answer: this person has no list.
					// It is what separates "empty" from "unreachable".
					reached++;
					if (!graceTimer) graceTimer = setTimeout(finish, best ? FETCH_GRACE_MS : 0);
				}
			},
		});

		const hardTimer = setTimeout(finish, FETCH_TIMEOUT_MS);
	});
}

// Broadcast a signed kind-3. Resolves { accepted } - relays that answered OK-true.
export function publishContactList(event, { relays = defaultRelays() } = {}) {
	return new Promise((resolve) => {
		let accepted = 0;
		let settleTimer = null;
		let done = false;

		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(settleTimer);
			clearTimeout(hardTimer);
			close();
			resolve({ accepted });
		};

		const payload = JSON.stringify(["EVENT", event]);
		const close = openPool(relays, {
			onOpen: (ws) => ws.send(payload),
			onFrame: (frame) => {
				if (frame[0] === "OK" && frame[1] === event.id && frame[2] === true) {
					accepted++;
					clearTimeout(settleTimer);
					settleTimer = setTimeout(finish, PUBLISH_SETTLE_MS);
				}
			},
		});

		const hardTimer = setTimeout(finish, PUBLISH_TIMEOUT_MS);
	});
}
