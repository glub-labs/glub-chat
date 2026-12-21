// The pure geometry: geohash in, coordinates out, and the distance between two points.
//
// Its own file because it has no dependencies and two things that cannot share one need
// it. protocol.js imports nostr-tools over https, which a browser resolves and node does
// not - so anything importing these THROUGH protocol.js is browser-only, and the relay
// proximity check has to run wherever a decision about an event is made. Split rather
// than copied: two implementations of a geohash decoder are two implementations that can
// disagree about where a channel is, which is the one thing this must never do.
//
// protocol.js re-exports all three, so every existing caller is unaffected.
const GEOHASH_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

// Is this string a location at all?
//
// Asked rather than discovered by catching decodeGeohash's exception, which is what
// enterRelayMode used to do - and a bare catch around a decode reports every possible
// failure as "this channel is not a place", including a bug in the decoder or a name
// that is not in scope. That is precisely what went wrong: a ReferenceError here was
// shown to readers as "not a location, connecting to the global relay set", on every
// geocodable channel they joined, for as long as it took somebody to notice.
//
// Lives here, beside the alphabet and the decoder it has to agree with. Anywhere else
// and it is a second opinion about what counts as a geohash.
export function isGeohash(s) {
	const str = String(s || "").toLowerCase();
	if (!str) return false; // an empty string decodes to the middle of the planet
	for (const c of str) if (!GEOHASH_BASE32.includes(c)) return false;
	return true;
}

// decodes a geohash string to its center { lat, lon }
export function decodeGeohash(geohash) {
	let evenBit = true;
	let latLo = -90, latHi = 90;
	let lonLo = -180, lonHi = 180;

	for (const c of geohash.toLowerCase()) {
		const idx = GEOHASH_BASE32.indexOf(c);
		if (idx === -1) throw new Error(`invalid geohash character: ${c}`);

		for (let bit = 4; bit >= 0; bit--) {
			const bitValue = (idx >> bit) & 1;
			if (evenBit) {
				const mid = (lonLo + lonHi) / 2;
				if (bitValue === 1) lonLo = mid;
				else lonHi = mid;
			} else {
				const mid = (latLo + latHi) / 2;
				if (bitValue === 1) latLo = mid;
				else latHi = mid;
			}
			evenBit = !evenBit;
		}
	}

	return { lat: (latLo + latHi) / 2, lon: (lonLo + lonHi) / 2 };
}

// encodes a lat/lon to a geohash of the given length
export function encodeGeohash(lat, lon, len) {
	let latLo = -90, latHi = 90, lonLo = -180, lonHi = 180;
	let even = true, bit = 0, ch = 0, out = "";
	while (out.length < len) {
		if (even) {
			const mid = (lonLo + lonHi) / 2;
			if (lon >= mid) { ch = (ch << 1) | 1; lonLo = mid; } else { ch <<= 1; lonHi = mid; }
		} else {
			const mid = (latLo + latHi) / 2;
			if (lat >= mid) { ch = (ch << 1) | 1; latLo = mid; } else { ch <<= 1; latHi = mid; }
		}
		even = !even;
		if (++bit === 5) { out += GEOHASH_BASE32[ch]; bit = 0; ch = 0; }
	}
	return out;
}

// the up-to-8 surrounding cells of a geohash at the same precision (fewer at
// the poles / antimeridian dedupe). native bitchat subscribes location notes
// on the center cell + these, because a note pinned one block over is still
// "here" - a reader standing near a cell edge must see it.
export function geohashNeighbors(geohash) {
	const gh = String(geohash).toLowerCase();
	let latLo = -90, latHi = 90, lonLo = -180, lonHi = 180, even = true;
	for (const c of gh) {
		const idx = GEOHASH_BASE32.indexOf(c);
		if (idx === -1) throw new Error(`invalid geohash character: ${c}`);
		for (let b = 4; b >= 0; b--) {
			const v = (idx >> b) & 1;
			if (even) { const m = (lonLo + lonHi) / 2; v ? (lonLo = m) : (lonHi = m); }
			else { const m = (latLo + latHi) / 2; v ? (latLo = m) : (latHi = m); }
			even = !even;
		}
	}
	const clat = (latLo + latHi) / 2, clon = (lonLo + lonHi) / 2;
	const dLat = latHi - latLo, dLon = lonHi - lonLo;
	const out = new Set();
	for (const dy of [-1, 0, 1]) {
		for (const dx of [-1, 0, 1]) {
			if (!dx && !dy) continue;
			const lat = clat + dy * dLat;
			if (lat <= -90 || lat >= 90) continue; // no cells past the poles
			const lon = ((clon + dx * dLon + 540) % 360) - 180; // wrap the antimeridian
			out.add(encodeGeohash(lat, lon, gh.length));
		}
	}
	out.delete(gh);
	return [...out];
}

// a geohash cell's center + nominal size. each character is 5 bits, split
// longitude-first (lon gets ceil(bits/2)); the cell is 360/2^lonBits degrees
// wide. spanKm is that width at the EQUATOR (not latitude-adjusted) - native
// bitchat quotes this figure for a channel's coverage (a 2-char geohash reads
// ~1250km / ~777mi, a 5-char ~4.9km / ~3.0mi), so we reproduce it. throws on a
// non-geohash string, same as decodeGeohash - callers use that to skip
// word-channels.
export function geohashCell(geohash) {
	const { lat, lon } = decodeGeohash(geohash);
	const lonBits = Math.ceil((geohash.length * 5) / 2);
	const spanKm = (360 / 2 ** lonBits) * 111.32;
	return { lat, lon, spanKm };
}

// great-circle distance in km between two lat/lon points
export function haversineKm(a, b) {
	const R = 6371;
	const dLat = ((b.lat - a.lat) * Math.PI) / 180;
	const dLon = ((b.lon - a.lon) * Math.PI) / 180;
	const lat1 = (a.lat * Math.PI) / 180;
	const lat2 = (b.lat * Math.PI) / 180;

	const sinDLat = Math.sin(dLat / 2);
	const sinDLon = Math.sin(dLon / 2);
	const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;

	return 2 * R * Math.asin(Math.sqrt(h));
}
