// Who you are and where: your key, your chat name, the channel or guild in front of you,
// and whether the api or the relays are feeding this page.

import { getStoredName, loadOrCreateIdentity, setStoredName } from "../nostr/identity.js";

// FIRST LAUNCH: no key in this browser yet means nobody has been here. Somebody new
// follows nobody, so "following" would open both feeds on nothing - they start on
// explore instead (your own feed: the curated list; live streams: every stream). Set
// once, as an ordinary stored choice: switching back sticks, and nobody who was here
// before has theirs changed. The keys are spelled out because their constants are
// declared much further down (see STORAGE_OWN_FEED_KEY, STORAGE_LIVE_RAW).
try {
	if (!/^[0-9a-f]{64}$/.test(localStorage.getItem("glub_sk") || "")) {
		localStorage.setItem("glub_own_feed", "explore");
		localStorage.setItem("glub_live_raw", "true");
	}
} catch {}

export let identity = loadOrCreateIdentity(); // mutable: /rotate and /import replace it

// YOU ARRIVE ALREADY NAMED.
//
// First launch used to open the name gate and ask. It no longer does: a name is minted
// here, written to storage like any other, and the client opens straight into chat.
//
// The gate was asking for a value the app would happily invent - pressing enter on its
// empty field, or closing it, has always handed you an anon name - so the question was
// never really a question. What it cost was the first thing anybody saw being a form,
// and a form is a decision to make before you are allowed in. Now the name is a thing
// you HAVE, visible in the topbar, and changing it is an edit rather than a rite of
// entry.
//
// Minted HERE rather than at the old boot-time branch, and that is not cosmetic. Nothing
// downstream has to carry a nameless case any more: `name` is a non-empty string from
// this line until the tab closes.
//
// NOT via commitName, which would be the obvious reuse and is a trap - it calls
// renderTopbar, which reads pool.connectedCount, and `pool` is a const declared ~15k
// lines below. Calling it here throws on the temporal dead zone and takes first launch
// down with it. The topbar gets its first paint later, after pool exists, exactly as
// before.
export let name = getStoredName();
// read once, so the greeting in bootSequence knows this was somebody's first arrival
// rather than a returning reader
export const nameWasInvented = !name;
if (nameWasInvented) {
	name = randomAnonName();
	setStoredName(name);
}
export let focusedGeo = null;
export let focusedGuild = null; // { name, freq, key } while tuned in, else null

export let apiAvailable = false;
export let apiHealth = null; // last /api/health payload (events count, relay stats)
export let liveSource = "relays"; // "relays" | "assist" - where live events currently come from

export function randomAnonName() {
	return `anon${Math.floor(1000 + Math.random() * 9000)}`;
}

// identity is changed from outside only through this
export function setIdentity(value) {
	identity = value;
}

// name is changed from outside only through this
export function setName(value) {
	name = value;
}

// focusedGeo is changed from outside only through this
export function setFocusedGeo(value) {
	focusedGeo = value;
}

// focusedGuild is changed from outside only through this
export function setFocusedGuild(value) {
	focusedGuild = value;
}

// apiAvailable is changed from outside only through this
export function setApiAvailable(value) {
	apiAvailable = value;
}

// apiHealth is changed from outside only through this
export function setApiHealth(value) {
	apiHealth = value;
}

// liveSource is changed from outside only through this
export function setLiveSource(value) {
	liveSource = value;
}
