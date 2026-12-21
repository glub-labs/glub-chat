// Handing a note's location to whatever maps app the reader actually has.
//
// A note carries a geohash, not an address, and a geohash is a CELL rather than a
// point - so what gets handed over is the cell's centre plus a zoom that frames
// the cell. That distinction decides which notes get the button at all: an
// 8-character cell is about 40m across and a pin on its centre is a doorstep,
// while a 4-character one is 40km across and a pin on its centre is a random
// field with the real place somewhere over the horizon. A destination you cannot
// arrive at is not a destination, so the coarse ones are refused (see
// NAVIGABLE_MIN_CHARS) rather than handed over with a caveat nobody reads.
//
// There is no cross-platform way to do this. `geo:` is the standard URI scheme
// and Android honours it (with the app chooser, so it works for OsmAnd or Organic
// Maps and not only Google's); Apple platforms do not, and want maps.apple.com,
// which iOS hands straight to Maps.app; a desktop browser has no maps app at all,
// so it gets openstreetmap - the same project whose tiles the map view already
// credits, rather than sending anyone to a search engine.
import { geohashCell } from "../nostr/protocol.js";

// what a cell of this precision should be looked at from.
//
// A geohash character is 5 bits, longitude-first, so an n-character cell is
// 360/2^lonBits wide - and a web-mercator zoom level is exactly the log2 of how
// many times 360 degrees has been halved. So the zoom that frames the cell IS the
// longitude bit count, less one so the cell sits inside the view rather than
// exactly filling it. Clamped at 18 (about as far as any of these apps will go
// before it stops meaning anything) and at 3 (the whole-continent end).
function zoomForLength(len) {
	const lonBits = Math.ceil((len * 5) / 2);
	return Math.max(3, Math.min(18, lonBits - 1));
}

// How coarse a cell may be and still be worth navigating to.
//
// Six characters is roughly 1.2km by 0.6km - a few blocks - and it is the rung
// the notes composer itself calls "block, ~0.8 mi". That is the line because it
// is a line the app already draws: every note posted from here carries one of
// four scopes, and the two below this one are "city, ~3.0 mi" and "region,
// ~24.3 mi". Driving to the centre of a 24-mile region is not navigation, it is
// a coin toss, and #9t - two characters, ~780 miles - is not even that.
//
// Raise it to 7 (~150m, a street corner) to allow only the composer's "precise"
// scope through; that is the one other defensible setting, and it is this one
// character.
export const NAVIGABLE_MIN_CHARS = 6;

// Where a geohash says to go, or null if it does not say anywhere useful.
//
// null covers three cases a caller has to skip. No tag at all. A tag that is not
// a geohash - real, because "a", "i", "l" and "o" are not in the geohash
// alphabet, so a `g` tag can look plausible and decode to nothing; geohashCell
// throws on those, which is what the try is for. And a tag that decodes fine but
// names an area too big to drive to.
export function navigationFor(geohash, ua = "") {
	const gh = String(geohash || "").trim().toLowerCase();
	if (!gh || gh.length > 12) return null;
	if (gh.length < NAVIGABLE_MIN_CHARS) return null;
	let cell;
	try {
		cell = geohashCell(gh);
	} catch {
		return null;
	}
	const { lat, lon } = cell;
	if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

	const zoom = zoomForLength(gh.length);
	const at = `${lat.toFixed(6)},${lon.toFixed(6)}`;
	const label = `#${gh}`;
	// iPadOS reports itself as a Macintosh, and macOS opens maps.apple.com in
	// Maps.app too, so one test covers all three. Android is checked first because
	// some Android browsers put "like Mac OS X" in their string.
	const android = /android/i.test(ua);
	const apple = !android && /iphone|ipad|ipod|macintosh|mac os x/i.test(ua);

	if (android) {
		// q with a coordinate and a label drops a PIN you can then ask for
		// directions to; without it the map merely centres somewhere and there is
		// nothing to navigate to.
		return { lat, lon, zoom, scheme: "geo", url: `geo:${at}?z=${zoom}&q=${at}(${encodeURIComponent(label)})` };
	}
	if (apple) {
		// with `ll` present, Apple treats `q` as the pin's label rather than as a
		// search - which is what we want, since the coordinates are the answer
		return { lat, lon, zoom, scheme: "apple", url: `https://maps.apple.com/?ll=${at}&q=${encodeURIComponent(label)}&z=${zoom}` };
	}
	return {
		lat, lon, zoom, scheme: "osm",
		url: `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=${zoom}/${lat.toFixed(6)}/${lon.toFixed(6)}`,
	};
}

// A custom scheme is handed to the OS by navigating to it - window.open on a
// `geo:` url is blocked or opens a dead tab depending on the browser. An https
// url is the opposite case: it must NOT replace the app, so it opens in a tab.
export function openNavigation(url, win = window) {
	const target = String(url || "");
	if (!target) return false;
	if (target.startsWith("geo:")) {
		win.location.href = target;
		return true;
	}
	if (!/^https:\/\//.test(target)) return false; // nothing else is ours to open
	win.open(target, "_blank", "noopener,noreferrer");
	return true;
}
