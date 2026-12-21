// WHERE AN EVENT WAS PUBLISHED, versus where it claims to be from.
//
// Nostr relays do not federate. An event exists on a relay because somebody sent it
// there - so the relay we read a message from is not an accident of routing, it is
// evidence about the publisher. That is what makes this measurable at all.
//
// bitchat publishes a geohash message to the relays NEAREST that geohash (five of
// them - GeoRelayDirectory.closestRelays(toGeohash:count:5), off the same csv we read).
// So a genuine #9q message exists only on relays near #9q. A script blasting every
// geohash on earth through one permissive relay cannot do that: for all but the handful
// of geohashes near its relay, it is publishing somewhere no local client would.
//
// RANK, NOT DISTANCE, and that is not a detail - it is the whole reason this can ship.
// Measured against the live relay list: the fifth-nearest relay to Sydney is 7,535 km
// away, and there are ZERO relays within 2,000 km of Sydney or Cape Town. Any absolute
// "further than N km is suspicious" silently deletes Australia, Africa, most of South
// America and most of Asia, because a user there has no near relay to publish to and
// bitchat itself picks the far ones. Rank asks the question that survives that: not "is
// this far" but "were there closer options it skipped".
//
// NOT APPLICABLE is a real answer and it always passes. A word channel has no
// coordinates; a relay outside the list has no coordinates; before the list loads
// nothing has any. None of those are evidence of anything, and a filter that treats
// "I cannot tell" as "no" is a filter that eats the network while it is warming up.
import { decodeGeohash, haversineKm } from "./geohash.js";
import { relayKey } from "./relayblock.js";

// [{ key, lat, lon }] - the relay list, keyed the way the blocklist keys so a url
// spelled differently in two places is still one relay
let known = [];
// geohash -> [key, ...] nearest first. Sorting 441 relays per event would be silly;
// sorting once per channel and remembering it is not. Bounded because a flood invents
// channels, and a cache a flood can grow without limit is the flood's own memory leak.
const orderCache = new Map();
const ORDER_CACHE_MAX = 300;

export function setRelayGeo(relays) {
	known = (Array.isArray(relays) ? relays : [])
		.filter((r) => r && Number.isFinite(r.lat) && Number.isFinite(r.lon))
		.map((r) => ({ key: relayKey(r.url), lat: r.lat, lon: r.lon }))
		.filter((r) => r.key);
	orderCache.clear(); // the ranks it holds were computed against the old list
	return known.length;
}

export function relayGeoReady() {
	return known.length > 0;
}

function orderFor(geohash) {
	const hit = orderCache.get(geohash);
	if (hit) return hit;
	let center;
	try {
		center = decodeGeohash(geohash);
	} catch {
		return null;
	}
	if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lon)) return null;
	const sorted = known
		.map((r) => ({ key: r.key, km: haversineKm(center, { lat: r.lat, lon: r.lon }) }))
		// ties broken by key, so every client reading the same list computes the same
		// order. Ties are not rare - a third of the list shares one coordinate - and an
		// order that depended on input sequence would have two clients disagreeing about
		// the same relay's rank.
		.sort((a, b) => a.km - b.km || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
	if (orderCache.size >= ORDER_CACHE_MAX) orderCache.delete(orderCache.keys().next().value);
	orderCache.set(geohash, sorted);
	return sorted;
}

// { rank, of, km } for a relay against a geohash, or null for "not applicable".
//
// rank is 1-based: 1 is the nearest relay in the list to that geohash.
export function relayProximity(geohash, url) {
	if (!known.length) return null;
	const key = relayKey(url);
	// the api's own markers ("api:publish", "api:bot") are not relays and have no
	// geography; neither does anything absent from the list
	if (!key || key.startsWith("api:")) return null;
	const order = orderFor(String(geohash || ""));
	if (!order) return null;
	const i = order.findIndex((r) => r.key === key);
	if (i < 0) return null;
	return { rank: i + 1, of: order.length, km: Math.round(order[i].km) };
}

// The nearest `count` relay keys to a geohash, for deciding where to PUBLISH. Same
// order the check above judges by, deliberately: a client that posts somewhere its own
// filter would refuse is a client arguing with itself.
export function nearestRelayKeys(geohash, count) {
	const order = orderFor(String(geohash || ""));
	return order ? order.slice(0, Math.max(1, count | 0)).map((r) => r.key) : [];
}
