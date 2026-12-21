// THE RELAY BLOCKLIST - relays this deployment will not read from.
//
// Not a spam filter and not a moderation list: it is about the TRANSPORT. Some relays
// accept anything anybody sends them, which makes them the cheapest place for a flood
// to enter the network, and a client reading fifty relays inherits the worst of them.
// Naming one here means we stop asking it for events and stop believing the ones that
// arrive from it anyway.
//
// Shared by the client and the api on purpose, the way censor.js is: the answer to
// "is this relay blocked" has to be the same on both sides of the assist toggle, or
// turning assist on would quietly restore a relay somebody blocked.
//
// TWO PLACES IT BITES, and both are needed:
//
//   the relay set    - a blocked url is dropped before anyone opens a socket to it,
//                      so we never subscribe and never spend a connection slot
//   the event        - anything arriving from a blocked url is refused at ingest,
//                      which covers a socket that was already open when the list
//                      changed, and covers assist mode, where the relay we are being
//                      told about is one the API read from rather than one we hold
//
// What it is NOT is a claim about the events themselves. The same message almost
// certainly also exists on relays we do read, and will arrive from one of those - a
// blocked relay loses its vote, not its traffic.
import { canonicalHost } from "./relayList.js";

// How a url becomes a key. Deliberately the same notion of "the same endpoint" the
// relay list already dedups by - host only, no scheme, no trailing slash, no :443 -
// plus a lowercase, because a hostname's case is not part of its identity and somebody
// typing SoloCo.nl means the relay.
//
// So "soloco.nl", "wss://soloco.nl", "wss://soloco.nl/" and "wss://soloco.nl:443" are
// one entry, which is what anybody typing the command expects and is the only way a
// list written by hand can match urls written by a csv.
export function relayKey(url) {
	return canonicalHost(String(url || "").trim()).toLowerCase();
}

// The markers the api records for an event that came from no relay at all - one
// published straight to it, one its own bot wrote (see api/aggregator.mjs). They travel
// in the same field a relay url does, so without this a blocklist entry of "api:bot"
// would silence the instance's own bot, and "api:publish" would silence every assist
// client. Neither is a relay and neither is blockable.
const isApiMarker = (key) => key.startsWith("api:");

let blocked = new Set();

// THE READER'S OWN LIST, kept apart from the instance's.
//
// Two sets rather than one, and the separation is the point. The instance list is the
// operator's and arrives wholesale from a file; this one belongs to whoever is sitting
// here, and an operator un-blacklisting a relay must not silently un-block it for a
// reader who blocked it themselves. Merging them into one set would make the next
// setBlockedRelays call throw the reader's decision away.
//
// No localStorage in here. This module is imported by the api as well as the browser
// (see withoutBlockedRelays in api/aggregator.mjs), and node has no localStorage -
// so the set lives here and persistence belongs to the caller, exactly as the censor
// list does it.
let localBlocked = new Set();

// Replace the list wholesale. That is the only way it is ever updated - the file is
// the authority and this mirrors it - so a removal takes effect by simply not being
// in the next call, with no separate delete path to get out of step.
export function setBlockedRelays(list) {
	const next = new Set();
	for (const entry of Array.isArray(list) ? list : []) {
		const key = relayKey(entry);
		// An empty key would match every url whose host is empty, which is none of
		// them - but it would also sit in the file looking like a rule. Dropped here so
		// what the list reports is what it actually enforces.
		if (key && !isApiMarker(key)) next.add(key);
	}
	blocked = next;
	return blocked.size;
}

export function isRelayBlocked(url) {
	if (!blocked.size && !localBlocked.size) return false;
	const key = relayKey(url);
	if (!key || isApiMarker(key)) return false;
	return blocked.has(key) || localBlocked.has(key);
}

// --- the reader's own blocks ---------------------------------------------------------
//
// Same key function as everything else here, so "soloco.nl" typed by a reader and
// "wss://soloco.nl/" arriving on an event are one entry. The api markers are refused
// for the reason above: blocking "api:bot" would silence the instance's bot, and it is
// not a relay.

// true when this changed anything, so a caller can skip the reconnect work
export function addLocalRelayBlock(url) {
	const key = relayKey(url);
	if (!key || isApiMarker(key) || localBlocked.has(key)) return false;
	localBlocked.add(key);
	return true;
}

export function removeLocalRelayBlock(url) {
	const key = relayKey(url);
	if (!key) return false;
	return localBlocked.delete(key);
}

// Restore a saved list. Wholesale like the instance one, so loading is the same
// operation as replacing and there is no half-applied state.
export function setLocalBlockedRelays(list) {
	const next = new Set();
	for (const entry of Array.isArray(list) ? list : []) {
		const key = relayKey(entry);
		if (key && !isApiMarker(key)) next.add(key);
	}
	localBlocked = next;
	return localBlocked.size;
}

export function localBlockedRelays() {
	return [...localBlocked].sort();
}

// Asked separately from isRelayBlocked because the two answers lead to different
// buttons: a relay the READER blocked can be unblocked by them, and one the instance
// blocked cannot. A popup that offered "unblock" for the second would be offering an
// action that does nothing.
export function isRelayBlockedLocally(url) {
	if (!localBlocked.size) return false;
	const key = relayKey(url);
	if (!key || isApiMarker(key)) return false;
	return localBlocked.has(key);
}

// What is actually enforced, in a stable order - for an operator asking, and for the
// command that prints it back. Derived from the live set rather than from the file, so
// it cannot disagree with what the filter is doing.
export function blockedRelays() {
	return [...blocked].sort();
}

// Drop the blocked ones out of a relay list before anybody connects to anything.
// Takes the [{ url, lat, lon }] shape fetchRelayList returns and gives back the same,
// so it drops into either consumer's load path as one call.
export function withoutBlockedRelays(relays) {
	if ((!blocked.size && !localBlocked.size) || !Array.isArray(relays)) return relays;
	return relays.filter((r) => !isRelayBlocked(r && r.url));
}
