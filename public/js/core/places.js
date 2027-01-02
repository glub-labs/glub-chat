// Where a channel is, for people: its flag, its place name, and distances in the reader's
// own units.

import { API_BASE } from "./config.js";
import { getAssistEnabled } from "./prefs.js";

// --- channel location readout (beneath the users title) ---------------------

// a geohash's cell size is pure client-side math (see geohashCell); the place
// name needs the assist api and is best-effort. session cache keyed by geohash
// (a geohash -> place never changes).
const geoPlaceCache = new Map();

// 2-letter ISO country code -> flag emoji (regional-indicator letters)
export function flagEmoji(cc) {
	if (!/^[a-z]{2}$/i.test(cc || "")) return "";
	return String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

// "~Oakland, California, United States 🇺🇸". The "~" marks an approximate locale (like
// native); a bare country isn't approximate - a 1-2 char geohash IS the whole country.
// "" for somewhere that is nowhere (open ocean, the poles).
// `short` is only the nearest name, for a row with little room.
export function placeLine(place, { short = false } = {}) {
	if (!place?.country) return "";
	const flag = flagEmoji(place.cc);
	return (place.city || place.region ? "~" : "") + [place.city, place.region, place.country].filter(Boolean).slice(0, short ? 1 : 3).join(", ") + (flag ? " " + flag : "");
}

// A channel's flag, from whatever the geocode cache is ALREADY holding.
//
// Deliberately synchronous and read-only: it decorates the channel picker, which
// rebuilds on every keystroke, so it must never be the thing that starts a
// lookup. A channel nobody has geocoded yet just has no flag, and grows one on a
// later render if visiting it warms the cache (see renderUsersLocation, which is
// the only thing that fills it).
//
// The cache is tri-state - a place, null for "confirmed nowhere" (open ocean),
// or absent - and only the first has a country, so the other two fall through to
// the same blank. The bot prints a 🌐/🌀 for those; a picker whose whole job is
// to be scannable is better off with nothing there.
export function channelFlag(geo) {
	const place = geoPlaceCache.get(String(geo || "").toLowerCase());
	return place ? flagEmoji(place.cc) : "";
}

// distance unit follows the device's region: the handful of miles-first places
// get mi, everyone else km (matching how native picks a single unit per line).
function usesImperial() {
	try {
		const region = (new Intl.Locale(navigator.language).region || "").toUpperCase();
		return ["US", "GB", "MM", "LR"].includes(region);
	} catch {
		return false;
	}
}

// native's coverage style: a "~" prefix, one decimal below 100, whole numbers
// above (~777 mi, ~24.3 mi, ~3.0 mi, ~0.1 mi). building-scale cells (a length-8
// geohash ~ 38m) round to "~0.0" in mi/km, so drop to meters/feet below ~150m -
// a "~40 m" / "~130 ft" reads far better than "~0.0 km".
export function formatDistance(km) {
	const imperial = usesImperial();
	if (km < 0.15) {
		const small = imperial
			? { v: Math.round((km * 3280.84) / 10) * 10, unit: "ft" }
			: { v: Math.round((km * 1000) / 10) * 10, unit: "m" };
		return `~${small.v} ${small.unit}`;
	}
	const val = imperial ? km * 0.621371 : km;
	const n = val < 100 ? val.toFixed(1) : String(Math.round(val));
	return `~${n} ${imperial ? "mi" : "km"}`;
}

// tri-state: a place object (geocoded), null (api answered but it's nowhere -
// open ocean etc. -> "international"), or undefined (api unreachable / pure mode
// -> we simply don't know, show coverage only). only the first two are cached.
export async function fetchGeoPlace(geo) {
	const key = geo.toLowerCase();
	if (geoPlaceCache.has(key)) return geoPlaceCache.get(key);
	// The lookup is our api's (it asks Nominatim, politely and cached for everybody),
	// and asking it tells the server which channel's people you just looked at. With
	// server assist off that is a conversation the reader has opted out of, so there
	// is no request: the label shows the cell's coverage, the same as when the api is
	// unreachable. Names already fetched this session are still used.
	if (!getAssistEnabled()) return undefined;
	try {
		// cache:"default" lets the browser reuse the api's 24h-cacheable response across reloads
		const res = await fetch(`${API_BASE}/api/geocode?geo=${encodeURIComponent(geo)}`);
		if (!res.ok) return undefined;
		const data = await res.json();
		if (!data || !data.ok) return undefined;
		const place = data.place || null; // null = confirmed non-place
		geoPlaceCache.set(key, place);
		return place;
	} catch {
		return undefined; // no api reachable (pure mode) - coverage line stands alone
	}
}
