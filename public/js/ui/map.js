// A hand-rolled map for browsing geohash channels, in two seamlessly blended
// projections. Pure canvas 2D - no three.js, no leaflet, no webgl, and no map
// library underneath either: the basemap is Carto vector tiles decoded and painted
// by basemap.js into this same context.
//
// Zoomed out it's the wireframe globe: orthographic projection, sphere limb,
// vendored coastlines, day/night terminator, geohash grid at a zoom-derived
// depth. Zoom past the blend band and it cross-fades into a flat web-mercator
// street view - the basemap under the same geohash grid, down to street-level
// precisions the globe could never enumerate. The scales are matched at the crossing, so the grid
// just "flattens" underfoot. Both modes share the overlays: activity glow, live
// pings, "here" counts, hover/tap-to-join.
//
// Two layers sit on the basemap + grid, each on or off on its own (setLayers):
//   live - activity glow, "here" counts, message pings.
//   pins - location notes, clustered by geohash prefix at the current grid depth;
//          tapping one hands its geohash to onNotesPick so the caller can open the
//          notes sheet for it.
// Both off is a plain globe, for picking a place.
//
// createMap({ canvas, onPick, onNotesPick, colors }) -> { open, close, ... }
// colors: () => ({ accent, fg, muted, bg }) so the map follows the theme.

import { COASTLINES } from "./coastlines.js";

const GEOHASH_BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";
const DEG = Math.PI / 180;
const TWO_PI = Math.PI * 2;
const NIGHT_ALPHA = 0.58; // how dark the night hemisphere shade sits over the land
const NIGHT_SHADE = "#03060c"; // near-black blue the night side dims toward
const TWILIGHT_BAND = 0.16; // half-width (in surface-normal dot units) of the soft dawn/dusk falloff
import { createSatellite } from "./satellite.js";
import { decodeTile, paintTile, placeLabels, tileParent, VECTOR_TILE_URL, VECTOR_LAYERS } from "./basemap.js";

const NIGHT_GRID_DIM = 0.78; // how much a deep-night cell's outline/label fades (0 = none, 1 = gone)

// --- note preview cards (notes mode) -----------------------------------------
const PREVIEW_MAX_PINS = 6; // above this many on-screen pins the map's too busy for previews
const PREVIEW_LINES = 3; // note lines a card shows before collapsing the rest into "+N more"
const PREVIEW_MAX_W = 190; // card width ceiling; lines clip to fit
const PREVIEW_PAD = 6;
const PREVIEW_LH = 15; // line height
const PREVIEW_FONT = "10.5px ui-monospace, monospace";

// --- picture pins (notes mode) -------------------------------------------------
const PHOTO_FAR = 42; // a picture pin's side on the whole globe
const PHOTO_NEAR = 60; // ...and on the street map, where there is room to look
const PHOTO_TAIL = 7; // the point under it
// Close up, where cells are places rather than regions, a picture opens out into a card:
// bigger, with what was said, who by and when, and a row of the others left there.
const CARD_FROM = 5; // cells this long are where it starts...
const CARD_OVER = 1.1; // ...and it is full size this many doublings of the zoom later
const CARD_SIDE = 172; // its picture's side, or
const CARD_SHARE = 0.46; // ...this much of the map's width if that is less
const CARD_MIN = 92; // smaller than this it stays a pin
const CARD_LINE = 14;
const CARD_FONT = "11px ui-monospace, monospace";
const CARD_PAD = 7;
const CARD_ROW = 4; // others in the row
const PHOTO_OVERLAP = 5; // two may cover this much of each other before one steps back to a dot

// --- globe -> flat street-map handoff ---------------------------------------
const FLAT_LO = 26; // below this zoom the view is pure globe
const FLAT_HI = 34; // above it, pure flat map; in between the two cross-fade
const SAT_DEPTH = 5; // cells this long or longer lie on a photograph of the place
const SAT_FADE_S = 0.45;
const FLAT_MAX_DEPTH = 12; // flat grid enumerates to full geohash precision (viewport-bounded, so it's cheap)
const MERC_LAT_MAX = 85.0511; // web-mercator's latitude limit
const TILE_SIZE = 256;
const TILE_MAX_Z = 19; // deepest tile level requested; zooming past it stretches tiles rather than 404ing
const TILE_CACHE_MAX = 300;
// Source tiles held decoded. Far fewer than painted ones: each covers every display
// zoom from its own down to TILE_MAX_Z, so a reader zooming through six levels reuses
// one of these the whole way rather than pulling a fresh set at each step.
const VEC_CACHE_MAX = 80;
// --- how hard a place name tries to stay on screen ---------------------------------
// A label may be shifted this far from its anchor to stay inside the frame. Generous
// enough to rescue the edge cases that were blinking, small enough that the name still
// points at the place: at 14px text that is roughly three characters' worth.
const LABEL_NUDGE = 44;
const LABEL_EDGE_PAD = 4; // ...and it stops this far short of the edge, not flush against it
// How much of a name has to be visible to be worth drawing, and the two axes want
// different answers because they fail differently. Clipping a word HORIZONTALLY takes
// whole letters off the end - "WESTMINST" still reads as Westminster. Clipping it
// VERTICALLY takes the top or bottom off every letter at once, which is not a shortened
// word, it is a smear. So sideways is permissive and up-and-down is not; a label is
// only ever a line or two tall, so the nudge can nearly always seat it properly and
// insisting costs almost nothing.
const LABEL_MIN_VISIBLE_X = 0.5;
const LABEL_MIN_VISIBLE_Y = 0.95;
// Tiles beyond the viewport that still contribute candidates, so a name anchored just
// outside can be nudged in rather than not existing.
const LABEL_TILE_MARGIN = 1;
// The basemap is Carto's Dark Matter, drawn from VECTOR tiles - the same cartography
// the dark_all raster carried, from the service Carto now points at, decoded and
// painted here (see basemap.js for why, and for the trade).
//
// The raster path is kept, not deleted: window.GLUB_TILE_URL still takes a {s}/{z}/{x}/{y}
// template and switches the map back to blitting pngs, which is the escape hatch if the
// vector source ever needs replacing in a hurry. "" disables tiles entirely and the flat
// view stays grid-only, which is also the offline behaviour. Unset means vector.
const TILE_URL_DEFAULT = "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png";
// whose data it is. Follows the tile source rather than being welded to it, because
// pointing GLUB_TILE_URL somewhere else and keeping this line would be crediting the
// wrong people - which is worse than crediting nobody.
const TILE_ATTRIBUTION_DEFAULT = "© openstreetmap, © carto";

// --- the key --------------------------------------------------------------------
//
// Carto's raster basemaps stopped being open in 2026. They did not start refusing
// requests - they still answer 200 with a real map - but every tile now carries "API
// KEY REQUIRED" watermarked diagonally across it. Nothing in the code can detect that:
// the status is fine, the bytes are a valid png, and the only thing wrong with the
// image is what it says. So there is no fallback to write; there is only a key.
//
// THE MAP NO LONGER NEEDS ONE: it draws the vector service instead, which is keyless
// (see basemap.js). This is kept for the raster escape hatch - set GLUB_TILE_URL back
// to a png template and the key goes on those requests as before.
//
// A key is free and takes no account (carto.com/basemaps/apikey), and covers 5 million
// tiles a month.
//
// Read from window.GLUB_TILE_KEY, or from a meta tag the static server substitutes it
// into (see sendIndex) so a deployment can set it from the environment without editing
// a file that is served to everyone. Absent, the map still draws - watermarked - which
// is the honest degradation: a map with a notice on it beats no map.
function tileKeyFrom(win, doc) {
	if (win && typeof win.GLUB_TILE_KEY === "string") return win.GLUB_TILE_KEY.trim();
	const meta = doc?.querySelector?.('meta[name="glub-tile-key"]')?.content || "";
	// unsubstituted: the file is being served by something that does not template it,
	// and the placeholder is not a key
	return meta.startsWith("<!--") ? "" : meta.trim();
}

// Append the key without assuming the template has no query of its own - a custom
// GLUB_TILE_URL may well carry one, and "?" twice in a url is not a url.
export function withTileKey(url, key) {
	if (!key || /[?&]key=/.test(url)) return url;
	return url + (url.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(key);
}

// --- geohash math (self-contained; map owns its own encode/decode) -----------

// bit split for a given length: longitude gets ceil(5L/2) bits, latitude the rest.
function bitsFor(len) {
	const total = len * 5;
	return { lon: Math.ceil(total / 2), lat: Math.floor(total / 2) };
}

// encode a lat/lon to a geohash of the given length
function encodeGeohash(lat, lon, len) {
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

// cell bounds { latLo, latHi, lonLo, lonHi } for a geohash string
function geohashBounds(gh) {
	let latLo = -90, latHi = 90, lonLo = -180, lonHi = 180, even = true;
	for (const c of gh) {
		const idx = GEOHASH_BASE32.indexOf(c);
		for (let b = 4; b >= 0; b--) {
			const v = (idx >> b) & 1;
			if (even) { const m = (lonLo + lonHi) / 2; v ? (lonLo = m) : (lonHi = m); }
			else { const m = (latLo + latHi) / 2; v ? (latLo = m) : (latHi = m); }
			even = !even;
		}
	}
	return { latLo, latHi, lonLo, lonHi };
}

export function createMap({ canvas, photos, about, onPick, onNotesPick, onCachePick, onCenter, onSelect, colors }) {
	const ctx = canvas.getContext("2d");
	let W = 0, H = 0, cx = 0, cy = 0, dpr = 1;

	// view state: center lon/lat (yaw/pitch) + zoom (1 = globe fits the frame).
	// zoom is one continuous axis across both projections: the globe carries it to
	// the blend band, the flat map onward (its cap comes from tile depth, see
	// maxZoom). ZOOM_MAX is gone on purpose.
	const HOME = { pitch: 18, zoom: 1 }; // the whole globe, as it first appears
	let yaw = -20, pitch = HOME.pitch, zoom = HOME.zoom;
	const ZOOM_MIN = 1;
	let activity = new Map(); // full-geohash -> intensity 0..1
	let counts = new Map(); // full-geohash -> distinct talkers "here" (last few min)
	let pings = []; // { lon, lat, born } expanding ripples where a message just landed
	const PING_MS = 1700; // a ping's ripple lives this long, then it's pruned
	let raf = null, running = false;
	let idleFps = 0; // 0 = every frame
	let lastInteract = 0;
	let hoverGeo = null; // cell under the pointer (for the label/pick affordance)
	// THE CROSSHAIR. The selection is always the cell under the middle of the view,
	// not whatever a finger happened to land on: you aim by moving the world, which a
	// thumb can do precisely where a tap on a 40px cell cannot. Reported through
	// onSelect whenever it changes; the bar under the map acts on it.
	let selGeo = null;
	// WHERE YOU ARE, as a full-precision geohash, when location services has a fresh
	// fix - null otherwise. Every cell that contains it is a local cell and wears the
	// channel colour, which says "you are here" at every level at once.
	let localGh = null;
	const isLocal = (gh) => !!localGh && localGh.startsWith(gh);
	// what the view is doing on its own: null, a tween (an eased move to a point, for a
	// tap or a double tap) or a fling (a released drag carrying on and slowing down)
	let motion = null;
	let lastFrameAt = 0;
	let moveSamples = []; // [{ t, dx, dy }] the drag's last moments, for the release velocity
	let lastTap = null; // { t, x, y } for telling a double tap from a single
	let tapTimer = null; // a single tap on the selected cell waits this long for a second
	let stoppedMotion = false; // this touch caught the view mid-motion: a tap that only stops it
	// what sits on the basemap+grid: the live layer (activity/counts/pings), and one
	// kind of pin - "notes", "caches" or null for none
	let liveOn = true;
	let pinKind = null;
	let optNight = true; // day/night terminator + cell dimming
	let optTiles = true; // street raster tiles under the flat grid
	let optSat = true; // a photograph of the ground, close up
	let optSpin = true; // gentle idle auto-spin of the globe
	let spotGeo = null; // the cell outlined at the end of a trip (see travelTo)
	let holdSpin = false; // ...held off all the same: the app is in a channel, beside the map
	// The crosshair, and with it the standing highlight on the cell under it. Off, the
	// selection works exactly the same - the bar under the map still names the cell in
	// the middle and acts on it - it is just not drawn. A cell you tap or hover still
	// lights up, so pointing at one still answers.
	let optCrosshair = true;
	let tapGeo = null; // the cell last tapped, lit while the crosshair is off
	// every cell's label, once cells are big enough to carry one. Off, only the cells
	// that matter keep theirs - local, hovered, tapped - so the grid reads as a grid
	// (?view=map turns it off by default: see app.js)
	let optLabels = true;
	let spinDegPerSec = 4.8; // the idle spin: about what 0.08deg a frame was at 60fps
	let noteData = []; // [{ id, gh, lon, lat }] - notes with precomputed cell centers
	// ...and geocaches, which pin the same way and are drawn by the same code. Two
	// arrays rather than one tagged list: the overlay shows one KIND of thing at a
	// time, and a mode that has to filter its own source on every frame is a mode
	// that will eventually show the wrong pins.
	let cacheData = [];
	let noteClusters = []; // last frame's rendered pins (reused for tap hit-tests)
	// cos(latitude) captured as the view crosses into the flat blend: it pins the
	// mercator world size so one degree of longitude spans the same pixels in both
	// projections at the handoff - that scale match IS the seamlessness. cleared
	// once the view is fully back on the globe.
	let flatCosLat = null;
	const tiles = new Map(); // "z/x/y" -> { img, ok }
	// "vector" (the default), "raster" (GLUB_TILE_URL set to a template), or "off"
	// (GLUB_TILE_URL set to ""). Read live so a page can switch without a reload.
	const rasterTemplate = () => (typeof window !== "undefined" && typeof window.GLUB_TILE_URL === "string" ? window.GLUB_TILE_URL : null);
	const tileMode = () => {
		const t = rasterTemplate();
		if (t === null) return "vector";
		return t ? "raster" : "off";
	};
	const tilesOn = () => tileMode() !== "off";
	const tileUrl = () => rasterTemplate() ?? TILE_URL_DEFAULT;
	const tileKey = () => (typeof window !== "undefined" ? tileKeyFrom(window, document) : "");
	const tileCredit = () =>
		typeof window !== "undefined" && typeof window.GLUB_TILE_ATTRIBUTION === "string"
			? window.GLUB_TILE_ATTRIBUTION
			: TILE_ATTRIBUTION_DEFAULT;

	function resize() {
		dpr = Math.min(window.devicePixelRatio || 1, 2);
		const r = canvas.getBoundingClientRect();
		W = Math.max(1, Math.round(r.width));
		H = Math.max(1, Math.round(r.height));
		canvas.width = W * dpr;
		canvas.height = H * dpr;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		cx = W / 2;
		cy = H / 2;
	}

	// base globe radius so it fits with margin; zoom scales it up
	function radius() {
		return Math.min(W, H) * 0.42 * zoom;
	}

	// project a lon/lat (deg) to screen. returns { x, y, front } - front=false
	// means it's on the far hemisphere (caller skips or clips it).
	const sinP = () => Math.sin(pitch * DEG);
	const cosP = () => Math.cos(pitch * DEG);
	function project(lon, lat, R, sp, cp) {
		const l = (lon - yaw) * DEG;
		const p = lat * DEG;
		const cl = Math.cos(p);
		const x = cl * Math.sin(l);
		const y = Math.sin(p);
		const z = cl * Math.cos(l);
		// pitch rotation about the screen x-axis
		const yr = y * cp - z * sp;
		const zr = y * sp + z * cp;
		return { x: cx + R * x, y: cy - R * yr, front: zr > 0 };
	}

	// on-screen size (px) of a depth-L cell near the view center - drives which
	// depth to draw and whether a cell is big enough to label.
	function cellPx(len, R) {
		const { lon } = bitsFor(len);
		const wDeg = 360 / 2 ** lon;
		return R * wDeg * DEG;
	}

	// pick the geohash depth whose cells read at a comfortable on-screen size;
	// deeper as you zoom in. capped so we never enumerate an absurd grid.
	function depthFor(R) {
		let best = 1;
		for (let len = 1; len <= 8; len++) {
			if (cellPx(len, R) >= 46) best = len;
			else break;
		}
		return best;
	}

	// lat/lon window currently visible, so we only enumerate nearby cells. at low
	// zoom this is the whole globe; zoomed in it's a small patch around center.
	function visibleWindow(R) {
		// half-angle of the visible cap grows as zoom shrinks; ~90deg at zoom 1
		const half = Math.min(90, 80 / zoom + 6);
		const latLo = Math.max(-90, pitch - half);
		const latHi = Math.min(90, pitch + half);
		// longitude span widens near the poles; clamp to full wrap when broad
		const lonHalf = Math.min(180, half / Math.max(0.15, Math.cos(pitch * DEG)));
		return { latLo, latHi, lonLo: yaw - lonHalf, lonHi: yaw + lonHalf, full: lonHalf >= 179 };
	}

	// --- flat (web-mercator) mode ----------------------------------------------

	// blend factor: 0 = pure globe, 1 = pure flat, smoothstepped across the band.
	function flatT() {
		const t = Math.max(0, Math.min(1, (zoom - FLAT_LO) / (FLAT_HI - FLAT_LO)));
		return t * t * (3 - 2 * t);
	}

	// mercator world width in px for the current zoom. derived from the globe's
	// px-per-longitude-degree at the captured latitude, so the two projections
	// agree on scale through the whole blend band.
	function worldPx() {
		if (flatCosLat == null) flatCosLat = Math.cos(pitch * DEG);
		return radius() * flatCosLat * DEG * 360;
	}

	// flat projection: x is linear in longitude (wrapped around the view center so
	// the antimeridian never splits the viewport), y is mercator in latitude.
	function xFromLon(lon, wpx = worldPx()) {
		return cx + wrapLon(lon - yaw) * (wpx / 360);
	}
	function yFromLat(lat, wpx = worldPx()) {
		return cy + (mercY01(lat) - mercY01(pitch)) * wpx;
	}
	function lonFromX(px, wpx = worldPx()) {
		return wrapLon(yaw + ((px - cx) * 360) / wpx);
	}
	function latFromY(py, wpx = worldPx()) {
		return invMercY01(mercY01(pitch) + (py - cy) / wpx);
	}

	// deepest geohash depth whose cells read comfortably at this world size. the
	// flat viewport bounds enumeration by construction, so full precision is fine.
	function flatDepthFor(wpx) {
		let best = 1;
		for (let len = 1; len <= FLAT_MAX_DEPTH; len++) {
			const wDeg = 360 / 2 ** bitsFor(len).lon;
			if ((wpx * wDeg) / 360 >= 46) best = len;
			else break;
		}
		return best;
	}

	// zoom cap: irrelevant on the globe (the blend takes over long before), and in
	// flat mode set where the deepest tiles would be stretched ~2x - street level.
	function maxZoom() {
		if (flatCosLat == null) return 90;
		const maxWorld = TILE_SIZE * 2 ** (TILE_MAX_Z + 1);
		return maxWorld / (Math.min(W, H) * 0.42 * flatCosLat * DEG * 360);
	}

	// mode-aware projection for the shared overlays (pings, on-screen checks):
	// the flat projector once the blend is past halfway, the globe one before.
	function projectPoint(lon, lat) {
		if (flatT() >= 0.5) return { x: xFromLon(lon), y: yFromLat(lat), front: true };
		return project(lon, lat, radius(), sinP(), cosP());
	}

	// --- drawing ---------------------------------------------------------------

	// orchestrator: cross-fades the globe and the flat street map through the
	// blend band, then draws the mode-agnostic overlays (pings) on top.
	function draw() {
		const c = colors();
		ctx.clearRect(0, 0, W, H);
		if (zoom <= FLAT_LO) flatCosLat = null; // fully on the globe again: re-derive the scale match at the next crossing
		const t = flatT();
		if (t < 1) {
			ctx.save();
			if (t > 0) ctx.globalAlpha = 1 - t;
			drawGlobe(c);
			ctx.restore();
		}
		if (t > 0) {
			ctx.save();
			if (t < 1) ctx.globalAlpha = t;
			drawFlat(c);
			ctx.restore();
		}
		// the overlays, full-strength above both projections; pins over ripples, since a
		// pin is something to tap
		drawSpot(c);
		if (liveOn) drawPings(c);
		if (pinKind) drawNotes(c);
		if (optCrosshair) drawCrosshair(c);
	}

	// Bitchat's mark, at bitchat's size: four ticks around a gap and a dot. It breathes
	// while the view is at rest and holds still while anything is moving, so "this is
	// where you are pointing" reads at a glance and settles when you do.
	function drawCrosshair(c) {
		const still = !motion && !drag && pointers.size === 0;
		const a = still ? 0.45 + 0.45 * (0.5 + 0.5 * Math.cos((performance.now() / 1100) * Math.PI)) : 0.9;
		const gap = 5, len = 9;
		ctx.save();
		ctx.strokeStyle = withAlpha(c.accent, a);
		ctx.fillStyle = withAlpha(c.accent, a);
		ctx.lineWidth = 1.6;
		ctx.lineCap = "round";
		ctx.beginPath();
		ctx.moveTo(cx - gap - len, cy); ctx.lineTo(cx - gap, cy);
		ctx.moveTo(cx + gap, cy); ctx.lineTo(cx + gap + len, cy);
		ctx.moveTo(cx, cy - gap - len); ctx.lineTo(cx, cy - gap);
		ctx.moveTo(cx, cy + gap); ctx.lineTo(cx, cy + gap + len);
		ctx.stroke();
		ctx.beginPath();
		ctx.arc(cx, cy, 1.8, 0, TWO_PI);
		ctx.fill();
		ctx.restore();
	}

	// the grid depth both projections are currently showing - the same value the
	// grids themselves derive, shared by note clustering and the view() snapshot.
	function displayDepth() {
		return flatT() >= 0.5 ? flatDepthFor(worldPx()) : depthFor(radius());
	}

	function drawGlobe(c) {
		const R = radius();
		const sp = sinP(), cp = cosP();

		// sphere disc (subtle fill) + limb
		ctx.beginPath();
		ctx.arc(cx, cy, R, 0, TWO_PI);
		ctx.fillStyle = withAlpha(c.accent, 0.04);
		ctx.fill();
		ctx.lineWidth = 1.2;
		ctx.strokeStyle = withAlpha(c.accent, 0.5);
		ctx.stroke();

		// clip everything else to the disc so far-side bleed never shows
		ctx.save();
		ctx.beginPath();
		ctx.arc(cx, cy, R, 0, TWO_PI);
		ctx.clip();

		// subsolar direction in view space, computed once and shared: it darkens the
		// night hemisphere AND fades each night-side geohash cell (see drawCell).
		// null when day/night shading is toggled off - everything downstream guards.
		const sun = optNight ? subsolarPoint() : null;
		const sunVec = sun ? viewVec(sun.lon, sun.lat, sp, cp) : null;

		drawGraticule(R, sp, cp, withAlpha(c.accent, 0.1));
		drawCoastlines(R, sp, cp, withAlpha(c.fg, 0.32));

		// twilight: shade the night hemisphere, with a soft glowing rim along the
		// terminator. drawn before the grid so the land/ocean dim underneath.
		if (sunVec) drawNight(R, sp, cp, sunVec, c);

		const depth = depthFor(R);
		drawGeohashGrid(R, sp, cp, depth, c, sunVec);
		drawParentFrames(R, sp, cp, depth, c, sunVec);

		ctx.restore();
	}

	// --- flat rendering: tiles, veil, grid, attribution --------------------------

	function drawFlat(c) {
		const wpx = worldPx();
		drawTiles(wpx);
		drawSatellite(wpx);
		// UNDER the veil, exactly where they sat when they were baked into the raster -
		// so they are toned by the theme like the rest of the basemap rather than
		// floating over it as chrome.
		drawLabels(wpx);
		// theme veil: sit the street tiles inside the terminal palette instead of
		// letting a foreign basemap glare through. also what the grid draws over.
		ctx.fillStyle = withAlpha(c.bg, 0.22);
		ctx.fillRect(0, 0, W, H);
		// same day/night pass the globe runs: shade the night side and fade its grid
		// cells, so the two projections carry an identical terminator through the blend.
		const sun = optNight ? subsolarPoint() : null;
		if (sun) drawFlatNight(c, wpx, sun);
		drawFlatGrid(c, wpx, sun);
		drawFlatParentFrames(c, wpx, sun);
		drawAttribution(c);
	}

	// The streets give way to a photograph as the cells get small enough to be a place
	// somebody could stand in. It fades rather than cuts, over the streets, which are what
	// is left where a picture has not come or would only be a blur.
	const satellite = createSatellite();
	let satMix = 0; // 0 streets .. 1 photograph
	let satCredit = [];
	let satAt = 0;
	function drawSatellite(wpx) {
		const now = performance.now();
		const dt = Math.min(0.1, (now - satAt) / 1000);
		satAt = now;
		const want = optSat && optTiles && tilesOn() && flatDepthFor(wpx) >= SAT_DEPTH ? 1 : 0;
		satMix = Math.max(0, Math.min(1, satMix + (want ? dt : -dt) / SAT_FADE_S));
		satCredit = satMix > 0 ? satellite.draw(ctx, { wpx, yaw, my: mercY01(pitch), cx, cy, W, H, dpr }, satMix * ctx.globalAlpha) : [];
	}

	// a cell's name, legible on whatever is under it
	function cellText(str, x, y) {
		if (satCredit.length) {
			ctx.save();
			ctx.lineJoin = "round";
			ctx.lineWidth = 3;
			ctx.strokeStyle = `rgba(0,0,0,${0.7 * satMix})`;
			ctx.strokeText(str, x, y);
			ctx.restore();
		}
		ctx.fillText(str, x, y);
	}

	// flat twin of drawParentFrames: once the grid is length 4+, overlay the parent
	// prefix (one char shorter) as heavier rectangles so each cluster of 32 cells
	// carries a thick surrounding border. geohash cells are axis-aligned in mercator,
	// so a parent box is a plain strokeRect on its bounds.
	function drawFlatParentFrames(c, wpx, sun) {
		const depth = flatDepthFor(wpx);
		if (depth < 4) return;
		const pd = depth - 1;
		const { lat: latBits, lon: lonBits } = bitsFor(pd);
		const latStep = 180 / 2 ** latBits;
		const lonStep = 360 / 2 ** lonBits;
		const latHi = Math.min(MERC_LAT_MAX, latFromY(0, wpx));
		const latLo = Math.max(-MERC_LAT_MAX, latFromY(H, wpx));
		const lonHalfSpan = Math.min(180, (W * 360) / (2 * wpx));
		const latStart = Math.floor((latLo + 90) / latStep) * latStep - 90;
		const lonStart = Math.floor((yaw - lonHalfSpan + 180) / lonStep) * lonStep - 180;
		const lonEnd = yaw + lonHalfSpan;
		let drawn = 0;
		for (let lat = latStart; lat <= latHi && lat < 90; lat += latStep) {
			for (let lon = lonStart; lon < lonEnd; lon += lonStep) {
				if (drawn++ > 400) return;
				const clat = lat + latStep / 2;
				const clon = wrapLon(lon + lonStep / 2);
				const gh = encodeGeohash(clat, clon, pd);
				const b = geohashBounds(gh);
				const x0 = xFromLon(b.lonLo, wpx);
				const x1 = x0 + ((b.lonHi - b.lonLo) * wpx) / 360;
				const y0 = yFromLat(b.latHi, wpx);
				const y1 = yFromLat(b.latLo, wpx);
				if (x1 < 0 || x0 > W || y1 < 0 || y0 > H) continue;
				const night = sun ? flatNightFactor(clat, clon, sun) : 0;
				const dim = 1 - NIGHT_GRID_DIM * night * 0.5;
				ctx.lineWidth = 2;
				ctx.strokeStyle = isLocal(gh) ? withAlpha(c.geo, 0.85) : withAlpha(c.accent, 0.5 * dim);
				ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
			}
		}
	}

	// flat-projection twin of drawNight: sample the terminator latitude across the
	// visible width, then flood the night side of that curve with the same shade the
	// globe uses. the per-column termLat = atan(-C/S) stays correct straight through
	// the equinox (S->0 sends day columns' fill off one screen edge, night columns'
	// off the other), so no special-casing beyond guarding the divide.
	function drawFlatNight(c, wpx, sun) {
		const S = Math.sin(sun.lat * DEG);
		const Sd = Math.abs(S) < 1e-6 ? (S < 0 ? -1e-6 : 1e-6) : S;
		const nightUp = S < 0; // subsolar point south -> night pole is north (upper screen)
		const cosSun = Math.cos(sun.lat * DEG);
		const pts = [];
		for (let px = 0; px <= W; px += 6) {
			const lon = lonFromX(px, wpx);
			const C = cosSun * Math.cos((lon - sun.lon) * DEG);
			let termLat = Math.atan(-C / Sd) / DEG;
			termLat = Math.max(-MERC_LAT_MAX, Math.min(MERC_LAT_MAX, termLat));
			const y = Math.max(-1, Math.min(H + 1, yFromLat(termLat, wpx)));
			pts.push([px, y]);
		}
		const edgeY = nightUp ? -1 : H + 1;
		ctx.beginPath();
		ctx.moveTo(pts[0][0], pts[0][1]);
		for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
		ctx.lineTo(W, edgeY);
		ctx.lineTo(0, edgeY);
		ctx.closePath();
		ctx.fillStyle = withAlpha(NIGHT_SHADE, NIGHT_ALPHA * (satCredit.length ? 1 - 0.5 * satMix : 1)); // a photograph is dark enough
		ctx.fill();

		// twilight rim: trace just the terminator so the boundary reads as a lit edge.
		ctx.beginPath();
		ctx.moveTo(pts[0][0], pts[0][1]);
		for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
		ctx.strokeStyle = withAlpha(c.accent, 0.5);
		ctx.lineWidth = 1.4;
		ctx.stroke();
	}

	// projection-independent twin of nightFactor: 0 in full daylight, 1 in deep
	// night, with the same TWILIGHT_BAND ramp. d is the sun-elevation cosine at the
	// point, so it needs no view-space rotation and works for the flat grid.
	function flatNightFactor(lat, lon, sun) {
		const la = lat * DEG, lo = lon * DEG;
		const sla = sun.lat * DEG, slo = sun.lon * DEG;
		const d = Math.sin(la) * Math.sin(sla) + Math.cos(la) * Math.cos(sla) * Math.cos(lo - slo);
		return Math.max(0, Math.min(1, 0.5 - d / (2 * TWILIGHT_BAND)));
	}

	const fill = (tpl, z, xw, y) =>
		tpl.replace("{s}", "abcd"[(xw + y) % 4]).replace("{z}", z).replace("{x}", xw).replace("{y}", y);

	// --- vector source ---------------------------------------------------------------
	//
	// Two caches, because they hold different things and expire for different reasons.
	// `vecData` is the decoded geometry of a SOURCE tile - the expensive part, a network
	// round trip and a parse - and one of them serves every display zoom from its own up
	// to TILE_MAX_Z. `tiles` below holds the painted result per display tile, which is
	// cheap to redo and specific to a zoom because the road widths are.
	const vecData = new Map(); // "z/x/y" (source) -> { decoded } | { pending: Promise } | { failed: true }

	function vectorSource(z, xw, y) {
		const key = `${z}/${xw}/${y}`;
		const hit = vecData.get(key);
		if (hit) return hit;
		if (vecData.size >= VEC_CACHE_MAX) vecData.clear();
		const rec = { pending: null, decoded: null, failed: false };
		vecData.set(key, rec);
		rec.pending = (async () => {
			try {
				// fetch, not Image: the browser undoes the gzip Carto serves these under,
				// so what lands here is the protobuf itself
				const res = await fetch(fill(VECTOR_TILE_URL, z, xw, y), { mode: "cors" });
				if (!res.ok) throw new Error(String(res.status));
				rec.decoded = decodeTile(await res.arrayBuffer(), VECTOR_LAYERS);
			} catch {
				rec.failed = true; // a tile that will not load stays blank, as the png did
			} finally {
				// no repaint call: the frame loop runs continuously while the map is
				// open (see frame()), so a tile that lands between frames is picked up
				// by the next one
				rec.pending = null;
			}
		})();
		return rec;
	}

	// fetch-and-cache one tile; a tile that errors just stays blank (the grid-only
	// view is the graceful offline/blocked fallback, never a broken map).
	function tileFor(z, xw, y) {
		const key = `${z}/${xw}/${y}`;
		let t = tiles.get(key);
		if (t) return t;
		const mode = tileMode();
		if (mode === "off") return null;

		if (mode === "vector") {
			// the source tile this one is drawn from - itself at or below z14, an
			// ancestor past it (see tileParent)
			const src = tileParent(z, xw, y);
			const data = vectorSource(src.z, src.x, src.y);
			if (!data.decoded) return null; // still in flight, or gone; nothing to draw yet
			if (tiles.size >= TILE_CACHE_MAX) tiles.clear();
			const cv = document.createElement("canvas");
			cv.width = TILE_SIZE;
			cv.height = TILE_SIZE;
			try {
				paintTile(cv.getContext("2d"), data.decoded, {
					z,
					size: TILE_SIZE,
					scale: src.scale,
					ox: src.ox,
					oy: src.oy,
				});
				t = { img: cv, ok: true };
			} catch {
				t = { img: cv, ok: false }; // a malformed tile must not take the frame down
			}
			tiles.set(key, t);
			return t;
		}

		const template = tileUrl();
		if (!template) return null;
		if (tiles.size >= TILE_CACHE_MAX) tiles.clear(); // crude but bounded; visible tiles refill fast from the http cache
		t = { img: new Image(), ok: false };
		t.img.crossOrigin = "anonymous";
		t.img.onload = () => { t.ok = true; };
		t.img.onerror = () => {};
		t.img.src = withTileKey(fill(template, z, xw, y), tileKey());
		tiles.set(key, t);
		return t;
	}

	// is a "#rrggbb" colour darker than mid grey? (anything else is taken as light)
	function isDark(hex) {
		const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
		return !!m && 0.3 * parseInt(m[1], 16) + 0.59 * parseInt(m[2], 16) + 0.11 * parseInt(m[3], 16) < 128;
	}
	function drawTiles(wpx) {
		if (!optTiles || !tilesOn()) return;
		const z = Math.max(0, Math.min(TILE_MAX_Z, Math.floor(Math.log2(wpx / TILE_SIZE))));
		const n = 2 ** z;
		const tpx = wpx / n; // on-screen size of one tile
		const txC = ((yaw + 180) / 360) * n; // fractional tile coords of the view center
		const tyC = mercY01(pitch) * n;
		const tx0 = Math.floor(txC - cx / tpx);
		const tx1 = Math.ceil(txC + (W - cx) / tpx);
		const ty0 = Math.max(0, Math.floor(tyC - cy / tpx));
		const ty1 = Math.min(n - 1, Math.ceil(tyC + (H - cy) / tpx));
		for (let ty = ty0; ty <= ty1; ty++) {
			for (let tx = tx0; tx <= tx1; tx++) {
				const xw = ((tx % n) + n) % n; // wrap across the antimeridian
				const t = tileFor(z, xw, ty);
				if (!t || !t.ok) continue;
				// the +0.5 overdraw hides hairline seams between neighboring tiles
				ctx.drawImage(t.img, cx + (tx - txC) * tpx, cy + (ty - tyC) * tpx, tpx + 0.5, tpx + 0.5);
			}
		}
	}

	// Place names, laid out over the tiles that were just blitted.
	//
	// Per frame rather than baked into a tile, which is what makes them reliable: text
	// drawn into a 256px tile goes soft the moment that tile is overzoomed (and past z14
	// every tile is), and a name near a tile edge would be sliced by the boundary or
	// drawn twice by two neighbours. Laying out on the main canvas means one pass that
	// can see the whole viewport, so it can also refuse a name that would land on one
	// already placed.
	//
	// Cheap enough to do every frame: a viewport is a dozen tiles, each offering a
	// handful of candidates at any given zoom, and the work is measureText plus a
	// rectangle overlap per candidate.
	function drawLabels(wpx) {
		if (!optTiles || tileMode() !== "vector") return; // raster tiles carry their own
		const z = Math.max(0, Math.min(TILE_MAX_Z, Math.floor(Math.log2(wpx / TILE_SIZE))));
		const n = 2 ** z;
		const tpx = wpx / n;
		const txC = ((yaw + 180) / 360) * n;
		const tyC = mercY01(pitch) * n;
		// A tile's MARGIN wider than the view on every side. A place anchored just
		// outside the frame still has a name that belongs on screen - either because
		// the nudge below can pull it in, or because half of it is legitimately
		// visible - and gathering only from tiles strictly inside the viewport meant
		// those names did not exist as far as the layout was concerned. That is a
		// third of why labels felt like they had to be coaxed into appearing.
		//
		// Free past z14: several display tiles share one source tile there, the
		// candidates come from the whole source tile regardless, and `seen` collapses
		// the duplicates.
		const tx0 = Math.floor(txC - cx / tpx) - LABEL_TILE_MARGIN;
		const tx1 = Math.ceil(txC + (W - cx) / tpx) + LABEL_TILE_MARGIN;
		const ty0 = Math.max(0, Math.floor(tyC - cy / tpx) - LABEL_TILE_MARGIN);
		const ty1 = Math.min(n - 1, Math.ceil(tyC + (H - cy) / tpx) + LABEL_TILE_MARGIN);

		// One entry per SOURCE tile. Past z14 several display tiles share one, and
		// walking them all would offer the same name once per sub-tile.
		const seen = new Set();
		const cands = [];
		for (let ty = ty0; ty <= ty1; ty++) {
			for (let tx = tx0; tx <= tx1; tx++) {
				const xw = ((tx % n) + n) % n;
				const src = tileParent(z, xw, ty);
				const key = `${src.z}/${src.x}/${src.y}`;
				if (seen.has(key)) continue;
				seen.add(key);
				const data = vecData.get(key);
				if (!data || !data.decoded) continue;
				// where the SOURCE tile's own box lands, backed out of the display tile
				// that referenced it
				const srcSize = tpx * src.scale;
				const srcX = cx + (tx - txC) * tpx - src.ox * tpx;
				const srcY = cy + (ty - tyC) * tpx - src.oy * tpx;
				for (const l of placeLabels(data.decoded, z)) {
					cands.push({
						...l,
						sx: srcX + (l.x / l.extent) * srcSize,
						sy: srcY + (l.y / l.extent) * srcSize,
					});
				}
			}
		}
		if (!cands.length) return;

		// Most important first, so a collision is always resolved in favour of the
		// bigger place - a city keeps its name and the suburb under it loses one.
		cands.sort((a, b) => a.priority - b.priority);

		ctx.save();
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";
		ctx.lineJoin = "round";
		const placed = [];
		const named = new Set(); // the same town can be a point in two adjoining tiles
		for (const l of cands) {
			if (l.sx < -W || l.sx > 2 * W || l.sy < -H || l.sy > 2 * H) continue; // nowhere near
			if (named.has(l.text)) continue;
			ctx.font = `${l.size.toFixed(1)}px ui-monospace, monospace`;
			const w = ctx.measureText(l.text).width + l.track * l.size * l.text.length;
			const h = l.size;
			// a little padding, so two names never sit shoulder to shoulder
			const halfW = w / 2 + 3;
			const halfH = h / 2 + 2;

			// NUDGE, then decide - the same shape the note preview cards use, which
			// clamp themselves into the frame rather than giving up at the edge.
			//
			// Dropping any label that was not wholly inside was the first rule here,
			// and it was too brittle by half: a name whose anchor sat a few pixels
			// outside vanished entirely, so labels blinked in and out along every edge
			// as the map moved. Most of those only ever needed shifting a little way.
			//
			// The shift is capped, because a label is a claim about WHERE something is
			// and one dragged halfway across the screen stops being true. Within the
			// cap it is the same small lie the preview cards already tell.
			const wantX = Math.min(Math.max(l.sx, halfW + LABEL_EDGE_PAD), W - halfW - LABEL_EDGE_PAD);
			const wantY = Math.min(Math.max(l.sy, halfH + LABEL_EDGE_PAD), H - halfH - LABEL_EDGE_PAD);
			const px = l.sx + Math.max(-LABEL_NUDGE, Math.min(LABEL_NUDGE, wantX - l.sx));
			const py = l.sy + Math.max(-LABEL_NUDGE, Math.min(LABEL_NUDGE, wantY - l.sy));
			const box = { x0: px - halfW, x1: px + halfW, y0: py - halfH, y1: py + halfH };

			// ...and once nudging has done what it can, keep the name until it is more
			// than half gone. Half a word is still recognisable - "WESTMINST" reads as
			// Westminster - where a tenth of one is the "CI" that made the strict rule
			// look reasonable in the first place. So the retirement point is where the
			// name stops being legible, not where it stops being whole.
			const visX = Math.min(box.x1, W) - Math.max(box.x0, 0);
			const visY = Math.min(box.y1, H) - Math.max(box.y0, 0);
			if (visX < (box.x1 - box.x0) * LABEL_MIN_VISIBLE_X) continue;
			if (visY < (box.y1 - box.y0) * LABEL_MIN_VISIBLE_Y) continue;
			if (placed.some((q) => box.x0 < q.x1 && box.x1 > q.x0 && box.y0 < q.y1 && box.y1 > q.y0)) continue;
			placed.push(box);
			named.add(l.text);
			// halo first: these sit over roads and water, and unhaloed text on a busy
			// junction is unreadable at any colour
			ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
			ctx.lineWidth = Math.max(2, l.size / 5);
			ctx.strokeText(l.text, px, py);
			ctx.fillStyle = satCredit.length && satMix > 0.4 ? "#e6e9ec" : l.colour; // greys made for a black map
			ctx.fillText(l.text, px, py);
		}
		ctx.restore();
	}

	// The tile terms require attribution; shown whenever the street layer is. Reads the
	// credit rather than spelling carto's out, so an instance that repoints
	// GLUB_TILE_URL can name whoever is actually serving it.
	function drawAttribution(c) {
		const credit = tileCredit();
		if (!optTiles || !tilesOn() || !credit) return;
		ctx.font = "9px ui-monospace, monospace";
		ctx.textAlign = "right";
		ctx.textBaseline = "bottom";
		ctx.fillStyle = withAlpha(satCredit.length ? "#eef0f2" : c.muted, 0.9);
		cellText([credit, ...satCredit].join(", "), W - 6, H - 5); // the imagery's in full: the map's menu
	}

	// the same grid the globe draws, enumerated straight from the flat viewport -
	// which is what finally lifts the old depth-3 ceiling: only visible cells are
	// walked, so street-level precisions cost the same as continental ones.
	function drawFlatGrid(c, wpx, sun) {
		const depth = flatDepthFor(wpx);
		const { lat: latBits, lon: lonBits } = bitsFor(depth);
		const latStep = 180 / 2 ** latBits;
		const lonStep = 360 / 2 ** lonBits;
		const { act, cnt } = gridRollups(depth);

		const label = optLabels && (wpx * lonStep) / 360 >= 58;
		const latHi = Math.min(MERC_LAT_MAX, latFromY(0, wpx));
		const latLo = Math.max(-MERC_LAT_MAX, latFromY(H, wpx));
		const lonHalfSpan = Math.min(180, (W * 360) / (2 * wpx));
		const latStart = Math.floor((latLo + 90) / latStep) * latStep - 90;
		const lonStart = Math.floor((yaw - lonHalfSpan + 180) / lonStep) * lonStep - 180;
		const lonEnd = yaw + lonHalfSpan;
		let drawn = 0;
		for (let lat = latStart; lat <= latHi && lat < 90; lat += latStep) {
			for (let lon = lonStart; lon < lonEnd; lon += lonStep) {
				if (drawn++ > 900) return;
				const clat = lat + latStep / 2;
				const clon = wrapLon(lon + lonStep / 2);
				const gh = encodeGeohash(clat, clon, depth);
				drawFlatCell(gh, c, act.get(gh) || 0, label, cnt.get(gh) || 0, wpx, sun);
			}
		}
	}

	// one grid cell in the flat view: geohash cells are lat/lon-aligned, so in
	// mercator they're plain axis-aligned rectangles. styling mirrors drawCell
	// (activity fill, hover, label + accent count), night dim and all.
	function drawFlatCell(gh, c, intensity, label, count, wpx, sun) {
		const b = geohashBounds(gh);
		const x0 = xFromLon(b.lonLo, wpx);
		const x1 = x0 + ((b.lonHi - b.lonLo) * wpx) / 360; // width, not a second wrap - dodges antimeridian flips
		const y0 = yFromLat(b.latHi, wpx);
		const y1 = yFromLat(b.latLo, wpx);
		if (x1 < 0 || x0 > W || y1 < 0 || y0 > H) return;

		const hovered = gh === hoverGeo || (optCrosshair ? gh === selGeo : gh === tapGeo);
		// night fades only the "structural" cells - active, counted, or hovered cells
		// stay full strength so talkers and the pointer always read (mirrors drawCell).
		const night = sun ? flatNightFactor((b.latLo + b.latHi) / 2, (b.lonLo + b.lonHi) / 2, sun) : 0;
		const local = isLocal(gh);
		const photo = satCredit.length ? satMix : 0; // everything reads less easily on one
		const dim = hovered || local || intensity > 0 || count > 0 ? 1 : 1 - NIGHT_GRID_DIM * night * (1 - photo);
		ctx.beginPath();
		ctx.rect(x0, y0, x1 - x0, y1 - y0);
		// a local cell takes the channel colour over the heat map's accent - fill,
		// outline, label and count alike - so where you are reads at a glance, busy
		// or not. Its heat still shows as how strongly it is filled.
		const tone = local ? c.geo : c.accent;
		if (intensity > 0) {
			ctx.fillStyle = withAlpha(tone, 0.1 + 0.32 * intensity);
			ctx.fill();
		} else if (local) {
			ctx.fillStyle = withAlpha(tone, 0.16);
			ctx.fill();
		} else if (hovered) {
			ctx.fillStyle = withAlpha(tone, 0.14);
			ctx.fill();
		}
		ctx.lineWidth = hovered || local ? 1.6 : intensity > 0 ? 1.2 : 0.8;
		ctx.strokeStyle = withAlpha(tone, (hovered || local ? 0.95 : Math.min(0.9, 0.28 + 0.27 * photo + 0.5 * intensity)) * dim);
		ctx.stroke();

		if (label || hovered || local) {
			const mx = (x0 + x1) / 2;
			// the cell under the crosshair keeps its label, dropped just below the mark
			// so neither covers the other
			const my = labelY(mx, (y0 + y1) / 2);
			// the street tiles are dark whatever the theme is, so a light theme's dark ink
			// disappears on them: its labels go light instead
			const ink = photo > 0.4 || (optTiles && tilesOn() && isDark(c.fg)) ? "#eef0f2" : null;
			ctx.font = `${hovered ? 13 : 11}px ui-monospace, monospace`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillStyle = withAlpha(ink || (local ? c.geo : c.fg), (hovered || local || photo > 0.4 ? 1 : 0.8) * dim);
			if (count > 0) {
				const name = "#" + gh;
				const suffix = "  " + count;
				const nameW = ctx.measureText(name).width;
				const sufW = ctx.measureText(suffix).width;
				const left = mx - (nameW + sufW) / 2;
				ctx.textAlign = "left";
				cellText(name, left, my);
				ctx.fillStyle = withAlpha(ink || tone, hovered || local ? 1 : 0.9);
				cellText(suffix, left + nameW, my);
			} else {
				cellText("#" + gh, mx, my);
			}
		}
	}

	// prefix -> intensity / summed talkers at the given depth, shared by both grids.
	// with the live layer off they come back empty: no heat fill, no "here" counts,
	// just the structural grid.
	function gridRollups(depth) {
		const act = new Map();
		const cnt = new Map();
		if (!liveOn) return { act, cnt };
		for (const [gh, inten] of activity) {
			if (gh.length < depth) continue;
			const key = gh.slice(0, depth);
			act.set(key, Math.max(act.get(key) || 0, inten));
		}
		// a region shows the people across all its child cells
		for (const [gh, n] of counts) {
			if (gh.length < depth) continue;
			const key = gh.slice(0, depth);
			cnt.set(key, (cnt.get(key) || 0) + n);
		}
		return { act, cnt };
	}

	// --- location-note pins ------------------------------------------------------

	// group the notes by geohash prefix at the current grid depth, so pins split
	// apart exactly as the grid subdivides: zoomed out one pin carries a whole
	// region's count, zoomed in it scatters into per-cell pins. each cluster keeps
	// the longest common prefix of its members - that's the channel a tap opens
	// (a lone note opens its exact cell, a mixed cluster the tightest region
	// containing all of them).
	let grouped = { data: null, depth: 0, groups: [] }; // the last grouping: the same until the grid or the notes change
	function noteGroups(depth) {
		const data = pinKind === "caches" ? cacheData : noteData;
		if (grouped.data === data && grouped.depth === depth) return grouped.groups;
		const groups = new Map();
		for (const n of data) {
			const key = n.gh.slice(0, Math.min(depth, n.gh.length));
			let g = groups.get(key);
			if (!g) groups.set(key, (g = { key, gh: n.gh, lon: 0, lat: 0, count: 0, notes: [], shows: [] }));
			else {
				let i = 0;
				while (i < g.gh.length && i < n.gh.length && g.gh[i] === n.gh[i]) i++;
				g.gh = g.gh.slice(0, i);
			}
			g.lon += n.lon;
			g.lat += n.lat;
			g.count++;
			g.notes.push(n);
		}
		// A picture or a video always stands for its pin, however old it is and however
		// many words have been left there since; among pictures, the newest.
		for (const g of groups.values()) {
			for (const n of g.notes) if (n.shows?.length) g.shows.push(n);
			g.shows = g.shows.sort((a, b) => b.createdAt - a.createdAt).flatMap((n) => n.shows.map((m) => ({ ...m, note: n })));
		}
		grouped = { data, depth, groups: [...groups.values()] };
		return grouped.groups;
	}

	function buildNoteClusters() {
		const depth = displayDepth();
		// anchor each pin at the mean of its members' cell centers (members share a
		// display cell, so no antimeridian wraparound inside a group), then keep
		// only the on-screen ones. hx/hy/r are the pin head's hit-test circle.
		const out = [];
		for (const g of noteGroups(depth)) {
			const p = projectPoint(wrapLon(g.lon / g.count), g.lat / g.count);
			const wide = g.shows.length ? 100 * cardT() : 0; // a card reaches further than its point
			if (!p.front || p.x < -40 - wide || p.x > W + 40 + wide || p.y < -24 || p.y > H + 80 + 2 * wide) continue;
			// a note tagged coarser than the depth we're viewing (placed in #9q, but
			// we've zoomed into #9qh) knows its spot only to that cell - its pin sits
			// at the cell center but could really be anywhere inside. mark it so the
			// render grays it: a signal you've zoomed past what the note actually pins.
			const cover = g.shows.length && photos ? photos.cover(g.shows) : null;
			out.push({ key: g.key, gh: g.gh, count: g.count, x: p.x, y: p.y, past: g.gh.length < depth, notes: g.notes, cover, shows: g.shows, hx: 0, hy: 0, r: 0 });
		}
		return out;
	}

	// what a point is on, or null: a line of a preview card (that note), the rest of a
	// card or a pin (all of its notes). `gh` is what a tap opens - the cell a single
	// note was left in, or the tightest region holding everything the pin stands for.
	// The halo around a pin is generous: a finger is wider than a 5px circle.
	function pinHit(px, py) {
		for (const cl of noteClusters) {
			const cd = cl.card;
			if (!cd || px < cd.x || px > cd.x + cd.w || py < cd.y || py > cd.y + cd.h) continue;
			const line = Math.floor((py - cd.y - PREVIEW_PAD) / PREVIEW_LH);
			const note = cd.lines[Math.max(0, Math.min(cd.lines.length - 1, line))].note;
			return { cl, gh: note ? note.gh : cl.gh, note };
		}
		// the dots, then the pictures: of two that touch, the one in front
		let best = null, bestD = Infinity;
		for (const cl of noteClusters) {
			if (cl.box) continue;
			const d = Math.hypot(px - cl.hx, py - cl.hy) - cl.r;
			if (d < bestD) { bestD = d; best = cl; }
		}
		const front = [...photoPins].reverse().find((cl) => px >= cl.box.x && px <= cl.box.x + cl.box.w && py >= cl.box.y && py <= cl.box.y + cl.box.h);
		if (best && bestD <= (front ? 2 : 12)) return { cl: best, gh: best.gh, note: best.count === 1 ? best.notes[0] : null };
		if (!front) return null;
		// one in a card's row opens at that one
		const other = front.row?.find((o) => px >= o.x && px <= o.x + o.s && py >= o.y && py <= o.y + o.s);
		return { cl: front, gh: front.gh, note: (other || front.cover).m.note };
	}

	// the mouse on a pin or a card: the hand says it can be clicked, and the globe
	// holds still under it (see frame)
	function syncHover() {
		const hit = pinKind && mouseAt && !drag ? pinHit(mouseAt.x, mouseAt.y) : null;
		onPin = !!hit;
		if (hit) hoverGeo = null; // the click goes to the note, not to the cell under it
		const cursor = hit ? "pointer" : "";
		if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
	}

	function drawNotes(c) {
		noteClusters = buildNoteClusters();
		placePhotos();
		for (const cl of photoPins) drawPhotoPin(cl, c);
		noteClusters = noteClusters.filter((cl) => !cl.under);
		for (const cl of noteClusters) if (!cl.box) drawPin(cl, c);
		drawNotePreviews(c);
		syncHover(); // every frame: the pins move under a still mouse
	}

	// Which pins are pictures this frame. One that would sit on another steps back to an
	// ordinary pin until there is room: the fuller first, then by name, so the choice holds
	// still while the map is dragged. They grow in and out rather than appear.
	let photoPins = []; // back to front
	const photoSize = new Map(); // pin key -> { k: 0..1, at } how grown it is
	// how far a picture has opened out into a card at this zoom, 0..1
	function cardT() {
		if (flatT() <= 0) return 0;
		const from = Math.log2((46 * 360) / (360 / 2 ** bitsFor(CARD_FROM).lon)); // see flatDepthFor
		const t = Math.max(0, Math.min(1, (Math.log2(worldPx()) - from) / CARD_OVER));
		return t * t * (3 - 2 * t);
	}
	// what was said with a card's picture, in the lines it takes at that width: two at most
	const captions = new Map(); // note id -> { w, lines }
	function captionOf(cl, z) {
		const n = cl.cover.m.note;
		const w = Math.round(z) - 2 * CARD_PAD;
		const had = captions.get(n.id);
		if (had?.w === w && had.n === n) return had.lines;
		const words = noteWords(n);
		const lines = [];
		if (words) {
			ctx.save();
			ctx.font = CARD_FONT;
			let first = "";
			for (const word of words.split(" ")) {
				const more = first ? `${first} ${word}` : word;
				if (ctx.measureText(more).width > w) break;
				first = more;
			}
			if (first) lines.push(first);
			const rest = words.slice(first.length).trim();
			if (rest) lines.push(clipToWidth(rest, w));
			ctx.restore();
		}
		if (captions.size > 300) captions.clear();
		captions.set(n.id, { w, n, lines });
		return lines;
	}

	// a card's whole height under its picture, when that is `z` wide
	const rowSide = (z) => (z - 2 * CARD_PAD - 3 * (CARD_ROW - 1)) / CARD_ROW;
	const footOf = (cl, z) => CARD_PAD + captionOf(cl, z).length * CARD_LINE + CARD_LINE + (cl.others.length ? rowSide(z) + 6 : 0) + 2;

	// The size each picture is making for. Nothing is hidden for the sake of a card: it
	// takes the most room there is without touching the other pins, and where there is
	// not enough it stays a pin until the map is closer still.
	function growPhotos(shown, side) {
		const t = cardT();
		for (const cl of shown) cl.want = side;
		if (t <= 0) return;
		const full = Math.min(CARD_SIDE, W * CARD_SHARE);
		const at = (cl, z, foot) => ({ x: cl.x - z / 2, y: cl.y - PHOTO_TAIL - z - foot, w: z, h: z + foot });
		const dots = noteClusters.filter((cl) => !cl.cover || !shown.includes(cl));
		const boxes = new Map(shown.map((cl) => [cl, at(cl, side, 0)]));
		for (const cl of shown) {
			if (!cl.cover.img) continue; // nothing to look at closer
			cl.others = photos.others(cl.shows, cl.cover.m, CARD_ROW);
			const small = boxes.get(cl);
			for (let z = full; z >= CARD_MIN; z *= 0.86) {
				const box = at(cl, z, footOf(cl, z));
				let clear = true;
				for (const [o, b] of boxes) if (o !== cl && rectsOverlap(b, box)) clear = false;
				// (one that is under the pin already is counted in it, card or no card)
				for (const d of dots) if (clear && d.x > box.x - 10 && d.x < box.x + box.w + 14 && d.y > box.y && d.y - 20 < box.y + box.h && !(d.x > small.x - 4 && d.x < small.x + small.w + 4 && d.y - 14 > small.y - 4 && d.y - 14 < small.y + small.h + 4)) clear = false;
				if (!clear) continue;
				cl.want = side + (z - side) * t;
				boxes.set(cl, box);
				break;
			}
		}
	}

	function placePhotos() {
		const now = performance.now();
		const near = Math.max(0, Math.min(1, (zoom - 1) / (FLAT_HI - 1)));
		const side = PHOTO_FAR + (PHOTO_NEAR - PHOTO_FAR) * Math.sqrt(near);
		const cands = noteClusters.filter((cl) => cl.cover).sort((a, b) => a.past - b.past || b.count - a.count || (a.key < b.key ? -1 : 1));
		const taken = [];
		photoPins = [];
		const fits = new Set();
		for (const cl of cands) {
			const inner = { x: cl.x - side / 2 + PHOTO_OVERLAP, y: cl.y - PHOTO_TAIL - side + PHOTO_OVERLAP, w: side - 2 * PHOTO_OVERLAP, h: side - 2 * PHOTO_OVERLAP };
			cl.others = [];
			if (taken.some((o) => rectsOverlap(o, inner))) continue;
			taken.push({ x: cl.x - side / 2, y: cl.y - PHOTO_TAIL - side, w: side, h: side });
			fits.add(cl);
		}
		growPhotos([...fits], side);
		for (const cl of cands) {
			const room = fits.has(cl);
			const s = photoSize.get(cl.key) || { k: 0, at: now, since: 0 };
			const step = Math.min(0.1, (now - s.at) / 1000) * 6;
			s.k = Math.max(0, Math.min(1, s.k + (room ? step : -step)));
			const to = cl.want || side;
			s.side = s.side ? s.side + (to - s.side) * (1 - Math.exp((-(now - s.at) / 1000) * 11)) : to;
			if (Math.abs(to - s.side) < 0.4) s.side = to;
			s.at = now;
			if (cl.cover.img && !s.since) s.since = now;
			photoSize.set(cl.key, s);
			if (s.k <= 0.15) continue; // still, or again, a dot
			const pic = s.side * (1 - (1 - s.k) ** 3);
			// what is written under it comes in as there gets to be room to read it
			cl.open = Math.max(0, Math.min(1, (pic - 78) / (CARD_MIN - 78)));
			const foot = cl.open ? footOf(cl, pic) * cl.open : 0;
			const top = cl.y - PHOTO_TAIL - pic - foot;
			const over = !drag && mouseAt && mouseAt.x >= cl.x - pic / 2 && mouseAt.x <= cl.x + pic / 2 && mouseAt.y >= top && mouseAt.y <= cl.y - PHOTO_TAIL;
			const z = pic * (over && !cl.open ? 1.12 : 1);
			cl.box = { x: cl.x - z / 2, y: cl.y - PHOTO_TAIL - z - foot, w: z, h: z + foot };
			cl.hx = cl.x;
			cl.hy = cl.box.y + z / 2;
			cl.r = z / 2;
			cl.lit = over;
			cl.shown = s.since ? Math.min(1, (now - s.since) / 260) : 0;
			photoPins.push(cl);
		}
		// A dot that would be drawn on a picture is counted in it instead, and opens with it:
		// the badge says how many are under there, and zooming in lets them out.
		for (const cl of noteClusters) {
			if (cl.box) continue;
			const over = photoPins.find((o) => cl.x > o.box.x - 4 && cl.x < o.box.x + o.box.w + 4 && cl.y - 14 > o.box.y - 4 && cl.y - 14 < o.box.y + o.box.h + 4);
			if (!over) continue;
			cl.under = true;
			over.count += cl.count;
			let i = 0;
			while (i < over.gh.length && over.gh[i] === cl.gh[i]) i++;
			if (i) over.gh = over.gh.slice(0, i); // the smallest place holding both, where there is one
		}
		if (photoSize.size > 600) for (const [k, s] of photoSize) if (now - s.at > 2000) photoSize.delete(k);
		photoPins.sort((a, b) => a.lit - b.lit || a.y - b.y || a.x - b.x);
	}

	function drawPhotoPin(cl, c) {
		const { x, y, w, h } = cl.box;
		const rad = Math.min(w * 0.2, 12);
		const col = cl.past ? c.muted : c.geo || c.accent;
		ctx.save();
		if (cl.past) ctx.globalAlpha *= 0.75 + 0.25 * cl.open;
		// the point: exactly where it was
		ctx.beginPath();
		ctx.moveTo(cl.x - PHOTO_TAIL, y + h - 1);
		ctx.lineTo(cl.x, cl.y);
		ctx.lineTo(cl.x + PHOTO_TAIL, y + h - 1);
		ctx.closePath();
		ctx.fillStyle = col;
		ctx.fill();
		// a dark edge around the ring, so it stands off a map of any colour
		ctx.beginPath();
		roundRect(x - 1, y - 1, w + 2, h + 2, rad + 1);
		ctx.fillStyle = withAlpha(c.bg, 0.85);
		ctx.fill();
		ctx.beginPath();
		roundRect(x, y, w, h, rad);
		ctx.fillStyle = c.bg;
		ctx.fill();
		ctx.save();
		ctx.clip();
		const { m, img, waiting } = cl.cover;
		if (!img || cl.shown < 1) {
			ctx.fillStyle = withAlpha(col, waiting ? 0.12 + 0.07 * Math.sin(performance.now() / 260) : 0.16);
			ctx.fillRect(x, y, w, w);
			if (!m.video) drawPictureMark(cl.x, y + w / 2, w * 0.4, withAlpha(col, 0.85));
		}
		if (img) {
			ctx.globalAlpha *= cl.shown;
			ctx.imageSmoothingQuality = "high";
			ctx.drawImage((cl.open && photos.big(m)) || img, x, y, w, w);
		}
		if (cl.open) drawCardFoot(cl, c, col);
		ctx.restore();
		if (m.video) drawPlayMark(cl.x, y + w / 2, w * 0.17, c, col, !!img);
		ctx.beginPath();
		roundRect(x, y, w, h, rad);
		ctx.lineWidth = cl.lit ? 2.6 : 1.8;
		ctx.strokeStyle = col;
		ctx.stroke();
		if (cl.count > 1 && w > 24) {
			const txt = cl.count > 999 ? "999+" : String(cl.count);
			ctx.font = "bold 10.5px ui-monospace, monospace";
			const bw = Math.max(17, ctx.measureText(txt).width + 9);
			const bx = Math.min(x + w - bw + 7, W - bw - 2), by = y - 7;
			ctx.beginPath();
			roundRect(bx, by, bw, 17, 8.5);
			ctx.fillStyle = c.bg;
			ctx.fill();
			ctx.lineWidth = 1.4;
			ctx.strokeStyle = col;
			ctx.stroke();
			ctx.fillStyle = col;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillText(txt, bx + bw / 2, by + 9);
		}
		ctx.restore();
	}

	// under a card's picture: what was said, who by and when, and the others left there
	function drawCardFoot(cl, c, col) {
		const { x, y, w } = cl.box;
		const n = cl.cover.m.note;
		ctx.globalAlpha = cl.open;
		ctx.textAlign = "left";
		ctx.textBaseline = "middle";
		let ty = y + w + CARD_PAD + CARD_LINE / 2 - 1;
		const line = (str, font, ink) => {
			ctx.font = font;
			ctx.fillStyle = ink;
			ctx.fillText(clipToWidth(str, w - 2 * CARD_PAD), x + CARD_PAD, ty);
			ty += CARD_LINE;
		};
		for (const said of captionOf(cl, w)) line(said, CARD_FONT, c.fg);
		line(about ? about(n) : "", "10px ui-monospace, monospace", c.muted);
		if (!cl.others.length) return;
		const s = rowSide(w);
		const over = !drag && mouseAt;
		cl.row = cl.others.map(({ m, img }, i) => ({ m, img, s, x: x + CARD_PAD + i * (s + 3), y: ty - CARD_LINE / 2 + 5 }));
		for (const o of cl.row) {
			ctx.save();
			ctx.beginPath();
			roundRect(o.x, o.y, s, s, 4);
			ctx.clip();
			ctx.drawImage(o.img, o.x, o.y, s, s);
			ctx.restore();
			if (o.m.video) drawPlayMark(o.x + s / 2, o.y + s / 2, s * 0.17, c, col, true);
			if (!over || over.x < o.x || over.x > o.x + s || over.y < o.y || over.y > o.y + s) continue;
			ctx.beginPath();
			roundRect(o.x, o.y, s, s, 4);
			ctx.lineWidth = 1.6;
			ctx.strokeStyle = col;
			ctx.stroke();
		}
	}

	function roundRect(x, y, w, h, r) {
		if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
		else ctx.rect(x, y, w, h); // an older browser gets square ones
	}

	// "there is a picture here": a frame with a hill and a sun in it
	function drawPictureMark(px, py, s, col) {
		const w = s, h = s * 0.76, l = px - w / 2, t = py - h / 2;
		ctx.strokeStyle = ctx.fillStyle = col;
		ctx.lineWidth = Math.max(1, s * 0.08);
		ctx.lineJoin = "round";
		ctx.beginPath();
		roundRect(l, t, w, h, s * 0.1);
		ctx.moveTo(l + w * 0.12, t + h * 0.84);
		ctx.lineTo(l + w * 0.4, t + h * 0.45);
		ctx.lineTo(l + w * 0.6, t + h * 0.7);
		ctx.lineTo(l + w * 0.72, t + h * 0.56);
		ctx.lineTo(l + w * 0.9, t + h * 0.84);
		ctx.stroke();
		ctx.beginPath();
		ctx.arc(l + w * 0.7, t + h * 0.28, s * 0.07, 0, TWO_PI);
		ctx.fill();
	}

	function drawPlayMark(px, py, s, c, col, over) {
		if (over) {
			ctx.beginPath();
			ctx.arc(px, py, s * 1.45, 0, TWO_PI);
			ctx.fillStyle = "rgba(0,0,0,.5)";
			ctx.fill();
		}
		ctx.beginPath();
		ctx.moveTo(px - s * 0.5, py - s * 0.8);
		ctx.lineTo(px + s * 0.85, py);
		ctx.lineTo(px - s * 0.5, py + s * 0.8);
		ctx.closePath();
		ctx.fillStyle = over ? "#fff" : col;
		ctx.fill();
	}

	// a quick-glance card of the notes at a pin, so you can read what's here
	// without opening each. gated to keep it from becoming noise: only when few
	// pins share the screen, never for past-scope pins (their spot is a guess, so
	// their content shouldn't advertise itself), and skipped wherever a card would
	// land on one already placed, or on somebody else's pin: the pin is the content, the
	// card only a glance at it. purely from the notes already in hand - no fetch.
	function drawNotePreviews(c) {
		const cands = noteClusters.filter((p) => !p.past && !p.cover && p.notes.some(previewable)); // a picture speaks for itself
		if (!cands.length || cands.length > PREVIEW_MAX_PINS) return;
		// bigger clusters win the space when cards would compete for it
		cands.sort((a, b) => b.count - a.count);
		const placed = [];
		for (const p of cands) {
			const taken = placed.concat(noteClusters.filter((o) => o !== p).map(pinBox));
			const card = layoutPreview(p, (r) => !taken.some((o) => rectsOverlap(o, r)));
			if (!card) continue;
			drawPreviewCard(card, c);
			placed.push(card);
			p.card = card; // tapping the card opens the cluster, same as its pin
		}
	}

	// size + place a card for one pin: recent notes first, clipped to width, with a
	// "+N more" tail when the cluster runs deeper. sits to the right of the head,
	// or to its left where the right is not `clear`; null if neither side has room.
	function layoutPreview(p, clear) {
		ctx.font = PREVIEW_FONT;
		const recent = p.notes.filter(previewable).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
		const shown = recent.slice(0, PREVIEW_LINES);
		const lines = shown.map((n) => ({ text: clipToWidth(notePreviewText(n), PREVIEW_MAX_W - 2 * PREVIEW_PAD), muted: false, note: n }));
		const more = p.count - shown.length;
		if (more > 0) lines.push({ text: `+${more} more`, muted: true });
		let w = 0;
		for (const ln of lines) w = Math.max(w, ctx.measureText(ln.text).width);
		const cw = Math.ceil(w) + 2 * PREVIEW_PAD;
		const ch = lines.length * PREVIEW_LH + 2 * PREVIEW_PAD;
		const y = Math.max(4, Math.min(H - 4 - ch, p.hy - ch / 2));
		for (const x of [p.hx + p.r + 8, p.hx - p.r - 8 - cw]) {
			const card = { x, y, w: cw, h: ch, lines };
			if (x >= 4 && x + cw <= W - 4 && clear(card)) return card;
		}
		return null;
	}

	// the space a pin takes up, head and stem
	function pinBox(p) {
		if (p.box) return { x: p.box.x - 3, y: p.box.y - 9, w: p.box.w + 12, h: p.box.h + PHOTO_TAIL + 9 };
		return { x: p.hx - p.r - 2, y: p.hy - p.r - 2, w: 2 * p.r + 4, h: p.y - p.hy + p.r + 4 };
	}

	function drawPreviewCard(card, c) {
		ctx.beginPath();
		ctx.rect(card.x, card.y, card.w, card.h);
		ctx.fillStyle = withAlpha(c.bg, 0.9);
		ctx.fill();
		ctx.lineWidth = 1;
		const m = mouseAt && !drag && mouseAt.x >= card.x && mouseAt.x <= card.x + card.w && mouseAt.y >= card.y && mouseAt.y <= card.y + card.h ? mouseAt : null;
		const lit = m ? Math.max(0, Math.min(card.lines.length - 1, Math.floor((m.y - card.y - PREVIEW_PAD) / PREVIEW_LH))) : -1;
		ctx.strokeStyle = withAlpha(c.accent, m ? 1 : 0.5);
		ctx.stroke();
		ctx.font = PREVIEW_FONT;
		ctx.textAlign = "left";
		ctx.textBaseline = "middle";
		for (let i = 0; i < card.lines.length; i++) {
			const ln = card.lines[i];
			ctx.fillStyle = i === lit ? c.accent : withAlpha(ln.muted ? c.muted : c.fg, 0.92);
			ctx.fillText(ln.text, card.x + PREVIEW_PAD, card.y + PREVIEW_PAD + i * PREVIEW_LH + PREVIEW_LH / 2);
		}
	}

	// one preview line: the note's text without its links, or where the link goes when that
	// is all there is.
	const noteWords = (n) => String(n.content || "").replace(/\[voice\]|https?:\/\/\S+|nostr:\S+/gi, " ").replace(/\s+/g, " ").trim();
	const previewable = (n) => !n.wordless || !!noteWords(n);
	function notePreviewText(n) {
		return noteWords(n) || n.label || "\u2026";
	}

	// truncate to fit maxW at the current ctx.font, with an ellipsis (binary search
	// so it's exact rather than a guessed character budget).
	function clipToWidth(s, maxW) {
		if (ctx.measureText(s).width <= maxW) return s;
		let lo = 0, hi = s.length;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (ctx.measureText(s.slice(0, mid) + "...").width <= maxW) lo = mid;
			else hi = mid - 1;
		}
		return s.slice(0, lo).trimEnd() + "...";
	}

	// one pin: a stem rising from the anchor point to a circular head - count
	// inside for clusters, a solid dot for a single note. pins are content (like
	// counted cells), so they never night-dim.
	function drawPin(cl, c) {
		const multi = cl.count > 1;
		const txt = cl.count > 99 ? "99+" : String(cl.count);
		ctx.font = "10px ui-monospace, monospace";
		const r = multi ? Math.max(8, ctx.measureText(txt).width / 2 + 5) : 5;
		const hy = cl.y - 7 - r; // head center sits above the anchor
		cl.hx = cl.x;
		cl.hy = hy;
		cl.r = r;
		// past-scope pins go muted (gray) and a touch fainter; in-scope ones wear the
		// channel-tag colour (--geo). The preview cards keep their accent borders.
		const col = cl.past ? c.muted : c.geo || c.accent;
		const a = cl.past ? 0.6 : 1;
		// anchor dot + stem
		ctx.beginPath();
		ctx.arc(cl.x, cl.y, 1.6, 0, TWO_PI);
		ctx.fillStyle = withAlpha(col, 0.9 * a);
		ctx.fill();
		ctx.beginPath();
		ctx.moveTo(cl.x, cl.y - 1.5);
		ctx.lineTo(cl.x, hy + r - 1);
		ctx.lineWidth = 1.4;
		ctx.strokeStyle = withAlpha(col, 0.9 * a);
		ctx.stroke();
		// head: theme-dark fill so the count reads over tiles, colored ring
		ctx.beginPath();
		ctx.arc(cl.hx, hy, r, 0, TWO_PI);
		ctx.fillStyle = withAlpha(c.bg, 0.88);
		ctx.fill();
		ctx.lineWidth = 1.4;
		ctx.strokeStyle = withAlpha(col, 0.95 * a);
		ctx.stroke();
		if (multi) {
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillStyle = withAlpha(col, a);
			ctx.fillText(txt, cl.hx, hy + 0.5);
		} else {
			ctx.beginPath();
			ctx.arc(cl.hx, hy, 2, 0, TWO_PI);
			ctx.fillStyle = withAlpha(col, a);
			ctx.fill();
		}
	}

	// --- day/night terminator ----------------------------------------------------

	// subsolar point (lat/lon in degrees) for a given time: where the sun is
	// directly overhead. declination from a standard day-of-year approximation;
	// longitude straight from UTC (noon over Greenwich, drifting west with the
	// clock). the small equation-of-time wobble (<=~4deg) is left out - this is
	// ambient shading, not an almanac.
	function subsolarPoint(now = new Date()) {
		const start = Date.UTC(now.getUTCFullYear(), 0, 0);
		const dayMs = 86400000;
		const dayOfYear = (Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - start) / dayMs;
		const decl = 23.44 * Math.sin(((360 / 365) * (dayOfYear - 81)) * DEG);
		const utcHours = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
		const lon = wrapLon(180 - 15 * utcHours);
		return { lat: decl, lon };
	}

	// rotate a lon/lat (deg) into view space (same frame project() works in): the
	// unit vector whose z>0 means front-facing. returns { x, y, z }.
	function viewVec(lon, lat, sp, cp) {
		const l = (lon - yaw) * DEG;
		const p = lat * DEG;
		const cl = Math.cos(p);
		const x = cl * Math.sin(l);
		const y0 = Math.sin(p);
		const z0 = cl * Math.cos(l);
		return { x, y: y0 * cp - z0 * sp, z: y0 * sp + z0 * cp };
	}

	// fill the visible night lune with a translucent shade. the terminator is the
	// great circle 90deg from the subsolar point; in orthographic projection its
	// front-facing arc is one contiguous curve that meets the disc limb at two
	// points. we stitch that arc to the night stretch of the limb and fill the
	// enclosed region. degenerate cases (sun dead-center / behind) fall back to no
	// shade / full shade.
	function drawNight(R, sp, cp, s, c) {
		if (s.z >= 0.999) return; // sun straight at us -> no visible night
		if (s.z <= -0.999) {
			// sun behind the globe -> the whole visible face is night
			ctx.beginPath();
			ctx.arc(cx, cy, R, 0, TWO_PI);
			ctx.fillStyle = withAlpha(NIGHT_SHADE, NIGHT_ALPHA);
			ctx.fill();
			return;
		}

		// orthonormal basis (u, v) spanning the terminator plane (both perpendicular
		// to s), so p(t) = cos t * u + sin t * v traces the terminator great circle.
		const ref = Math.abs(s.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
		let u = cross(s, ref);
		u = norm(u);
		const v = cross(s, u); // already unit (s, u orthonormal)

		// sample the terminator; keep the contiguous front-facing arc, in order.
		const N = 240;
		const pts = [];
		for (let i = 0; i < N; i++) {
			const t = (i / N) * TWO_PI;
			const ct = Math.cos(t), st = Math.sin(t);
			const P = { x: ct * u.x + st * v.x, y: ct * u.y + st * v.y, z: ct * u.z + st * v.z };
			pts.push({ x: cx + R * P.x, y: cy - R * P.y, front: P.z > 0 });
		}
		// rotate the ring so index 0 is the first back->front transition, making the
		// front run contiguous (no wraparound to special-case).
		let startIdx = -1;
		for (let i = 0; i < N; i++) {
			if (pts[i].front && !pts[(i - 1 + N) % N].front) { startIdx = i; break; }
		}
		if (startIdx < 0) return; // no clean transition (grazing); skip shading this frame
		const arc = [];
		for (let k = 0; k < N; k++) {
			const p = pts[(startIdx + k) % N];
			if (!p.front) break;
			arc.push(p);
		}
		if (arc.length < 2) return;

		// the arc's endpoints sit on the limb; close the region across the night
		// stretch of the limb between them. pick the limb direction whose midpoint
		// is on the night side (view-space dot with s < 0).
		const a0 = Math.atan2(arc[arc.length - 1].y - cy, arc[arc.length - 1].x - cx);
		const a1 = Math.atan2(arc[0].y - cy, arc[0].x - cx);
		const nightAt = (ang) => Math.cos(ang) * s.x - Math.sin(ang) * s.y < 0; // limb point . s
		let mid = a0 + angDelta(a0, a1) / 2;
		let delta = angDelta(a0, a1);
		if (!nightAt(mid)) { delta = delta - Math.sign(delta || 1) * TWO_PI; mid = a0 + delta / 2; }

		ctx.beginPath();
		ctx.moveTo(arc[0].x, arc[0].y);
		for (let i = 1; i < arc.length; i++) ctx.lineTo(arc[i].x, arc[i].y);
		const steps = 48;
		for (let i = 1; i <= steps; i++) {
			const ang = a0 + (delta * i) / steps;
			ctx.lineTo(cx + R * Math.cos(ang), cy + R * Math.sin(ang));
		}
		ctx.closePath();
		ctx.fillStyle = withAlpha(NIGHT_SHADE, NIGHT_ALPHA);
		ctx.fill();

		// twilight rim: trace just the terminator arc with a soft accent glow so the
		// day/night boundary reads as a lit edge, not just a shadow.
		ctx.beginPath();
		ctx.moveTo(arc[0].x, arc[0].y);
		for (let i = 1; i < arc.length; i++) ctx.lineTo(arc[i].x, arc[i].y);
		ctx.strokeStyle = withAlpha(c.accent, 0.5);
		ctx.lineWidth = 1.4;
		ctx.stroke();
	}

	// how deep in night a surface point is: 0 in full daylight, 1 in deep night,
	// with a soft TWILIGHT_BAND-wide ramp across the terminator. `vv` is the point's
	// view-space unit vector; `s` the subsolar one (their dot is the sun elevation).
	function nightFactor(vv, s) {
		const d = vv.x * s.x + vv.y * s.y + vv.z * s.z;
		return Math.max(0, Math.min(1, 0.5 - d / (2 * TWILIGHT_BAND)));
	}

	function drawGraticule(R, sp, cp, style) {
		ctx.strokeStyle = style;
		ctx.lineWidth = 0.6;
		for (let lat = -60; lat <= 60; lat += 30) strokePath(latLine(lat), R, sp, cp);
		for (let lon = -180; lon < 180; lon += 30) strokePath(lonLine(lon), R, sp, cp);
	}

	function latLine(lat) {
		const pts = [];
		for (let lon = -180; lon <= 180; lon += 4) pts.push([lon, lat]);
		return pts;
	}
	function lonLine(lon) {
		const pts = [];
		for (let lat = -90; lat <= 90; lat += 4) pts.push([lon, lat]);
		return pts;
	}

	function drawCoastlines(R, sp, cp, style) {
		ctx.strokeStyle = style;
		ctx.lineWidth = 0.9;
		for (const ring of COASTLINES) {
			ctx.beginPath();
			let pen = false;
			for (let i = 0; i < ring.length; i += 2) {
				const p = project(ring[i], ring[i + 1], R, sp, cp);
				if (!p.front) { pen = false; continue; } // break the stroke across the limb
				if (pen) ctx.lineTo(p.x, p.y);
				else { ctx.moveTo(p.x, p.y); pen = true; }
			}
			ctx.stroke();
		}
	}

	// enumerate + draw the visible geohash cells at `depth`; glow active ones.
	function drawGeohashGrid(R, sp, cp, depth, c, sunVec) {
		const { lat: latBits, lon: lonBits } = bitsFor(depth);
		const latStep = 180 / 2 ** latBits;
		const lonStep = 360 / 2 ** lonBits;
		const win = visibleWindow(R);
		const { act, cnt } = gridRollups(depth);

		const px = cellPx(depth, R);
		const label = optLabels && px >= 58;
		const seen = new Set();
		let drawn = 0;

		const latStart = Math.floor((win.latLo + 90) / latStep) * latStep - 90;
		for (let lat = latStart; lat <= win.latHi && lat < 90; lat += latStep) {
			const lonStart = win.full ? -180 : Math.floor((win.lonLo + 180) / lonStep) * lonStep - 180;
			const lonEnd = win.full ? 180 : win.lonHi;
			for (let lon = lonStart; lon < lonEnd; lon += lonStep) {
				if (drawn > 900) break;
				const clat = lat + latStep / 2;
				const clon = wrapLon(lon + lonStep / 2);
				// cheap front test on the center before doing corner work
				const cprj = project(clon, clat, R, sp, cp);
				if (!cprj.front) continue;
				const gh = encodeGeohash(clat, clon, depth);
				if (seen.has(gh)) continue;
				seen.add(gh);
				drawn++;
				// fade the cell toward night by where its center sits vs the sun
				const nf = sunVec ? nightFactor(viewVec(clon, clat, sp, cp), sunVec) : 0;
				drawCell(gh, R, sp, cp, c, act.get(gh) || 0, label, cprj, cnt.get(gh) || 0, nf);
			}
		}
	}

	// once the fine grid reaches length 4+, frame each parent prefix (one geohash
	// char shorter) with a heavier stroke: the deep grid then reads as clusters -
	// a thick length-(depth-1) border around its 32 thin children. a parent's box
	// is exactly the outer edges of its edge-children, so an outline pass at the
	// coarser depth lands precisely on the right seams.
	function drawParentFrames(R, sp, cp, depth, c, sunVec) {
		if (depth < 4) return;
		const pd = depth - 1;
		const { lat: latBits, lon: lonBits } = bitsFor(pd);
		const latStep = 180 / 2 ** latBits;
		const lonStep = 360 / 2 ** lonBits;
		const win = visibleWindow(R);
		const seen = new Set();
		let drawn = 0;
		const latStart = Math.floor((win.latLo + 90) / latStep) * latStep - 90;
		for (let lat = latStart; lat <= win.latHi && lat < 90; lat += latStep) {
			const lonStart = win.full ? -180 : Math.floor((win.lonLo + 180) / lonStep) * lonStep - 180;
			const lonEnd = win.full ? 180 : win.lonHi;
			for (let lon = lonStart; lon < lonEnd; lon += lonStep) {
				if (drawn > 400) break;
				const clat = lat + latStep / 2;
				const clon = wrapLon(lon + lonStep / 2);
				const cprj = project(clon, clat, R, sp, cp);
				if (!cprj.front) continue;
				const gh = encodeGeohash(clat, clon, pd);
				if (seen.has(gh)) continue;
				seen.add(gh);
				drawn++;
				if (!buildCellPath(gh, R, sp, cp)) continue;
				// frames fade at night too, but only half as hard as the fine cells so
				// the cluster structure still reads through the dark side.
				const nf = sunVec ? nightFactor(viewVec(clon, clat, sp, cp), sunVec) : 0;
				const dim = 1 - NIGHT_GRID_DIM * nf * 0.5;
				ctx.lineWidth = 2;
				ctx.strokeStyle = isLocal(gh) ? withAlpha(c.geo, 0.85) : withAlpha(c.accent, 0.5 * dim);
				ctx.stroke();
			}
		}
	}

	// lay a geohash cell's outline into the current ctx path, subdividing each edge
	// so it curves with the sphere. returns false if the whole cell is on the far
	// side (nothing to draw). shared by the fill/stroke in drawCell and the outline-
	// only parent-frame pass.
	function buildCellPath(gh, R, sp, cp) {
		const b = geohashBounds(gh);
		const path = [];
		const steps = 6;
		const edge = (a, bb) => {
			for (let i = 0; i < steps; i++) {
				const t = i / steps;
				path.push([a[0] + (bb[0] - a[0]) * t, a[1] + (bb[1] - a[1]) * t]);
			}
		};
		edge([b.lonLo, b.latLo], [b.lonHi, b.latLo]);
		edge([b.lonHi, b.latLo], [b.lonHi, b.latHi]);
		edge([b.lonHi, b.latHi], [b.lonLo, b.latHi]);
		edge([b.lonLo, b.latHi], [b.lonLo, b.latLo]);

		let any = false, allFront = true;
		ctx.beginPath();
		for (let i = 0; i < path.length; i++) {
			const p = project(path[i][0], path[i][1], R, sp, cp);
			if (!p.front) { allFront = false; continue; }
			if (any) ctx.lineTo(p.x, p.y);
			else { ctx.moveTo(p.x, p.y); any = true; }
		}
		if (any && allFront) ctx.closePath();
		return any;
	}

	function drawCell(gh, R, sp, cp, c, intensity, label, center, count, night = 0) {
		if (!buildCellPath(gh, R, sp, cp)) return;

		const hovered = gh === hoverGeo || (optCrosshair ? gh === selGeo : gh === tapGeo);
		// night fades only the "structural" cells - an active, counted, or hovered
		// cell keeps full strength so talkers and the pointer always read, day or night.
		const local = isLocal(gh);
		const dim = hovered || local || intensity > 0 || count > 0 ? 1 : 1 - NIGHT_GRID_DIM * night;
		// a local cell takes the channel colour over the heat map's accent - fill,
		// outline, label and count alike - so where you are reads at a glance, busy
		// or not. Its heat still shows as how strongly it is filled.
		const tone = local ? c.geo : c.accent;
		if (intensity > 0) {
			ctx.fillStyle = withAlpha(tone, 0.1 + 0.32 * intensity);
			ctx.fill();
		} else if (local) {
			ctx.fillStyle = withAlpha(tone, 0.16);
			ctx.fill();
		} else if (hovered) {
			ctx.fillStyle = withAlpha(tone, 0.14);
			ctx.fill();
		}
		ctx.lineWidth = hovered || local ? 1.6 : intensity > 0 ? 1.2 : 0.8;
		ctx.strokeStyle = withAlpha(tone, (hovered || local ? 0.95 : 0.28 + 0.5 * intensity) * dim);
		ctx.stroke();

		if ((label || hovered || local) && center.front) {
			const ly = labelY(center.x, center.y); // clear of the crosshair
			ctx.font = `${hovered ? 13 : 11}px ui-monospace, monospace`;
			ctx.textAlign = "center";
			ctx.textBaseline = "middle";
			ctx.fillStyle = withAlpha(local ? c.geo : c.fg, (hovered || local ? 1 : 0.8) * dim);
			// append a live "here" count when this region has recent talkers, in the
			// accent so it reads as a separate signal from the geohash label itself.
			if (count > 0) {
				const name = "#" + gh;
				const suffix = "  " + count;
				const nameW = ctx.measureText(name).width;
				const sufW = ctx.measureText(suffix).width;
				const left = center.x - (nameW + sufW) / 2;
				ctx.textAlign = "left";
				ctx.fillText(name, left, ly);
				ctx.fillStyle = withAlpha(tone, hovered || local ? 1 : 0.9);
				ctx.fillText(suffix, left + nameW, ly);
			} else {
				ctx.fillText("#" + gh, center.x, ly);
			}
		}
	}

	// expanding ripple(s) at each recent ping's cell center, fading over PING_MS.
	// mode-agnostic: drawn after both layers via the blended projector, so a ping
	// lands on the same spot whether that spot is on the sphere or the street map.
	function drawPings(c) {
		if (!pings.length) return;
		const now = performance.now();
		for (const p of pings) {
			const age = (now - p.born) / PING_MS;
			if (age >= 1) continue;
			const prj = projectPoint(p.lon, p.lat);
			if (!prj.front) continue;
			const ease = 1 - (1 - age) * (1 - age); // ease-out
			const rad = 3 + ease * 24;
			ctx.beginPath();
			ctx.arc(prj.x, prj.y, rad, 0, TWO_PI);
			ctx.lineWidth = 1.6 * (1 - age);
			ctx.strokeStyle = withAlpha(c.accent, 0.75 * (1 - age));
			ctx.stroke();
			// a bright core that fades faster, so the origin cell flashes
			if (age < 0.5) {
				ctx.beginPath();
				ctx.arc(prj.x, prj.y, 2.5, 0, TWO_PI);
				ctx.fillStyle = withAlpha(c.accent, 0.9 * (1 - age * 2));
				ctx.fill();
			}
		}
	}

	// the outline round a cell somebody was taken to see (travelTo), breathing slowly
	function drawSpot(c) {
		if (!spotGeo) return;
		const b = geohashBounds(spotGeo);
		const corners = [[b.lonLo, b.latLo], [b.lonHi, b.latLo], [b.lonHi, b.latHi], [b.lonLo, b.latHi]];
		ctx.beginPath();
		corners.forEach(([lon, lat], i) => {
			const [lon2, lat2] = corners[(i + 1) % 4];
			for (let k = 0; k < 6; k++) { // sides curve on the globe
				const p = projectPoint(lon + ((lon2 - lon) * k) / 6, lat + ((lat2 - lat) * k) / 6);
				if (i || k) ctx.lineTo(p.x, p.y);
				else ctx.moveTo(p.x, p.y);
			}
		});
		ctx.closePath();
		ctx.lineWidth = Math.max(2, Math.min(W, H) / 300);
		ctx.strokeStyle = withAlpha(c.accent, 0.75 + 0.25 * Math.sin(performance.now() / 600));
		ctx.stroke();
	}

	function strokePath(pts, R, sp, cp) {
		ctx.beginPath();
		let pen = false;
		for (const [lon, lat] of pts) {
			const p = project(lon, lat, R, sp, cp);
			if (!p.front) { pen = false; continue; }
			if (pen) ctx.lineTo(p.x, p.y);
			else { ctx.moveTo(p.x, p.y); pen = true; }
		}
		ctx.stroke();
	}

	// --- interaction -----------------------------------------------------------

	// screen point -> lon/lat by inverting the orthographic projection, or null if
	// the tap missed the sphere.
	function unproject(px, py) {
		const R = radius();
		const x = (px - cx) / R;
		const yr = -(py - cy) / R;
		const r2 = x * x + yr * yr;
		if (r2 > 1) return null; // outside the disc
		const zr = Math.sqrt(1 - r2);
		const sp = sinP(), cp = cosP();
		// invert pitch (rotate back about x-axis)
		const y = yr * cp + zr * sp;
		const z = -yr * sp + zr * cp;
		const lat = Math.asin(Math.max(-1, Math.min(1, y))) / DEG;
		const lon = yaw + Math.atan2(x, z) / DEG;
		return { lat, lon: wrapLon(lon) };
	}

	function geoAt(px, py) {
		if (flatT() >= 0.5) {
			// flat inversion is exact everywhere in the viewport - no disc to miss
			return encodeGeohash(latFromY(py), lonFromX(px), flatDepthFor(worldPx()));
		}
		const ll = unproject(px, py);
		if (!ll) return null;
		return encodeGeohash(ll.lat, ll.lon, depthFor(radius()));
	}

	let drag = null; // { x, y, moved }
	let mouseAt = null; // where the mouse rests on the canvas; null for touch, or gone
	let onPin = false; // ...and it is on a pin or a card
	let spinning = false; // turning by itself, nobody at the wheel
	const pointers = new Map();
	let pinchBase = 0;
	let pinchAt = null; // the middle of the two fingers, on the canvas

	// --- motion: tweens and flings --------------------------------------------------
	//
	// Bitchat's numbers. A tap eases the view so the tapped cell sits under the
	// crosshair (Material's fast-out-slow-in, 0.45s); a double tap does the same and
	// zooms in 1.9x; a released drag keeps going at the speed it left the finger and
	// slows with exponential friction until it is too slow to matter.
	const TAP_MS = 450;
	const LABEL_DROP = 22; // px below centre for a label that would sit on the crosshair

	// A label is drawn at its cell's centre, which for the selected cell is usually
	// exactly where the crosshair is. Only then is it dropped below the mark - one
	// that is nowhere near it stays where it belongs.
	function labelY(x, y) {
		if (!optCrosshair) return y; // nothing in the middle to keep clear of
		return Math.abs(x - cx) < 40 && Math.abs(y - cy) < 14 ? cy + LABEL_DROP : y;
	}
	const DOUBLE_TAP_MS = 300;
	const FLING_FRICTION = 4.2; // per second
	const FLING_MIN = 35; // px/s - slower than this is not a fling
	const FLING_MAX = 2400; // px/s

	function fastOutSlowIn(t) {
		if (t <= 0) return 0;
		if (t >= 1) return 1;
		// cubic-bezier(0.4, 0, 0.2, 1), solved for x by bisection
		const bx = (s) => 3 * (1 - s) * (1 - s) * s * 0.4 + 3 * (1 - s) * s * s * 0.2 + s * s * s;
		const by = (s) => 3 * (1 - s) * s * s + s * s * s;
		let lo = 0, hi = 1, m = t;
		for (let i = 0; i < 22; i++) {
			const x = bx(m);
			if (Math.abs(x - t) < 1e-5) break;
			if (x < t) lo = m;
			else hi = m;
			m = (lo + hi) / 2;
		}
		return by(m);
	}

	// ease the view to a lat/lon (and optionally a zoom)
	function tweenTo(lat, lon, toZoom = zoom, dur = TAP_MS) {
		motion = {
			type: "tween",
			t0: performance.now(),
			dur,
			yaw0: yaw,
			dYaw: wrapLon(lon - yaw),
			pitch0: pitch,
			pitch1: Math.max(-84.9, Math.min(84.9, lat)),
			zoom0: zoom,
			zoom1: Math.max(ZOOM_MIN, Math.min(maxZoom(), toZoom)),
		};
	}

	// The path is van Wijk & Nuij's "smooth and efficient zooming and panning": the one
	// that keeps the ground moving past at an even rate however far it has to go. Widths
	// are in degrees across the canvas, so they compare with the distance.
	const TRAVEL_RHO = Math.SQRT2;
	const TRAVEL_W = 1 / (0.42 * DEG); // degrees across at zoom 1
	const TRAVEL_MS = 380; // per unit of path length...
	const TRAVEL_MAX_MS = 2800; // ...up to this
	// A steady pace with soft ends. The tap's curve does most of its moving in the
	// middle, which on a long trip is where the ocean is: it went by in a blink.
	function cruise(t) {
		const a = 0.2; // how much of the trip is spent speeding up, and again slowing down
		const v = 1 / (1 - a);
		if (t < a) return (v * t * t) / (2 * a);
		if (t > 1 - a) return 1 - (v * (1 - t) * (1 - t)) / (2 * a);
		return v * (t - a / 2);
	}
	// `flow` carries the idle spin across the join, so a globe that turns by itself never
	// stands still: "out" lets it run on and die away as the trip gets going, "home" has
	// it back at full speed on arrival, with none of the wait a hand on the globe gets.
	function travel(to, pace = 1, flow = "") {
		const now = performance.now();
		lastInteract = now;
		tapGeo = null;
		spotGeo = null;
		const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
		const dYaw = wrapLon(to.yaw - yaw);
		const dPitch = to.pitch - pitch;
		const d = Math.hypot(dYaw * Math.cos(((pitch + to.pitch) / 2) * DEG), dPitch);
		const w0 = TRAVEL_W / zoom;
		const w1 = TRAVEL_W / to.zoom;
		const r2 = TRAVEL_RHO * TRAVEL_RHO;
		let S, at; // the path's length, and s -> { how far along (0..1), width }
		if (d < 1e-6 * w0 || d < 1e-9) {
			S = Math.abs(Math.log(w1 / w0)) / TRAVEL_RHO;
			at = (q) => ({ f: q, w: w0 * Math.pow(w1 / w0, q) });
		} else {
			const b0 = (w1 * w1 - w0 * w0 + r2 * r2 * d * d) / (2 * w0 * r2 * d);
			const b1 = (w1 * w1 - w0 * w0 - r2 * r2 * d * d) / (2 * w1 * r2 * d);
			const r0 = -Math.asinh(b0); // ln(sqrt(b*b + 1) - b), without losing the small end
			const r1 = -Math.asinh(b1);
			S = (r1 - r0) / TRAVEL_RHO;
			at = (q) => {
				const x = r0 + TRAVEL_RHO * S * q;
				return {
					f: (w0 / (r2 * d)) * (Math.cosh(r0) * Math.tanh(x) - Math.sinh(r0)),
					w: (w0 * Math.cosh(r0)) / Math.cosh(x),
				};
			};
		}
		if (!(S > 1e-4)) return; // already there
		motion = {
			type: "travel",
			t0: now,
			dur: still || !running || !Number.isFinite(S) ? 0 : pace * Math.max(TAP_MS, Math.min(TRAVEL_MAX_MS, S * TRAVEL_MS)),
			at,
			from: { yaw, pitch },
			dYaw,
			dPitch,
			to,
			flow: optSpin && (flow === "home" || (flow === "out" && spinning)) ? flow : "",
			drift: 0,
			z0: zoom,
		};
		if (!motion.dur) stepMotion(now, 0);
	}

	// move the view by a screen-space drag of (dx, dy) px - the same response a finger
	// gets, so a fling continues exactly the way the drag was going
	function panBy(dx, dy) {
		if (flatT() > 0) {
			// flat pan: 1:1 ground tracking - the point under the pointer stays there
			const wpx = worldPx();
			yaw = wrapLon(yaw - (dx * 360) / wpx);
			pitch = Math.max(-84.9, Math.min(84.9, invMercY01(mercY01(pitch) - dy / wpx)));
		} else {
			// The ground stays under the finger, as on the flat map this turns into. It used
			// to slow with the root of the zoom while the ground grew with the zoom itself, so
			// close in the globe ran several times faster than the hand. Only the whole globe
			// is different: a ball that size is turned, not dragged, at the speed it always was.
			const far = Math.max(0, Math.min(1, (3 - zoom) / 2));
			const track = 1 / (radius() * DEG);
			const whole = 0.25 / (track * zoom); // that speed, in terms of the ground's at zoom 1
			const k = track * (1 + (whole - 1) * far);
			yaw = wrapLon(yaw - (dx * k) / Math.max(0.2, cosP()) ** (1 - far));
			pitch = Math.max(-89, Math.min(89, pitch + dy * k));
		}
	}

	function stepMotion(now, dt) {
		if (!motion) return;
		if (motion.type === "tween") {
			const m = motion;
			const p = Math.min(1, (now - m.t0) / m.dur);
			const e = fastOutSlowIn(p);
			yaw = wrapLon(m.yaw0 + m.dYaw * e);
			pitch = m.pitch0 + (m.pitch1 - m.pitch0) * e;
			// exponential in zoom, which is how a zoom feels even
			if (m.zoom1 !== m.zoom0) setZoom(m.zoom0 * Math.pow(m.zoom1 / m.zoom0, e));
			if (p >= 1) motion = null;
			return;
		}
		if (motion.type === "travel") {
			const m = motion;
			const p = m.dur ? Math.min(1, (now - m.t0) / m.dur) : 1;
			const { f, w } = p < 1 ? m.at(m.dur > 2 * TAP_MS ? cruise(p) : fastOutSlowIn(p)) : { f: 1, w: TRAVEL_W / m.to.zoom };
			yaw = wrapLon(m.from.yaw + m.dYaw * f);
			pitch = m.from.pitch + m.dPitch * f;
			zoom = Math.max(ZOOM_MIN, TRAVEL_W / w);
			// (slower the closer in, as much as the ground is bigger)
			if (m.flow === "home") yaw = wrapLon(yaw + (m.drift += spinDegPerSec * dt * p * Math.min(1, m.to.zoom / zoom)));
			else if (m.flow === "out") yaw = wrapLon(yaw + ((spinDegPerSec * (now - m.t0)) / 1000) * (1 - p) ** 6 * Math.min(1, m.z0 / zoom));
			// the flat map's scale is matched to a latitude: the one it is passing over
			flatCosLat = zoom > FLAT_LO ? Math.cos(pitch * DEG) : null;
			if (p >= 1) {
				motion = null;
				if (m.flow === "home") lastInteract = -Infinity; // nobody's hand was on it: spin on
			}
			return;
		}
		// fling
		panBy(motion.vx * dt, motion.vy * dt);
		const decay = Math.exp(-FLING_FRICTION * dt);
		motion.vx *= decay;
		motion.vy *= decay;
		if (Math.hypot(motion.vx, motion.vy) < FLING_MIN) motion = null;
	}

	// --- one geohash level in or out ([+] / [-]) -----------------------------------
	//
	// The depth on show is derived from zoom, never set, so a level is a BAND of zoom.
	// These work out the band for a depth and ease to the middle of it, keeping the
	// spot under the crosshair where it is.
	function flatTAt(z) {
		const t = Math.max(0, Math.min(1, (z - FLAT_LO) / (FLAT_HI - FLAT_LO)));
		return t * t * (3 - 2 * t);
	}
	function stepCosLat() {
		return flatCosLat ?? Math.cos(pitch * DEG);
	}
	function depthAtZoom(z) {
		const base = Math.min(W, H) * 0.42 * z;
		if (flatTAt(z) >= 0.5) return flatDepthFor(base * stepCosLat() * DEG * 360);
		return depthFor(base);
	}
	function zoomCap() {
		const maxWorld = TILE_SIZE * 2 ** (TILE_MAX_Z + 1);
		return maxWorld / (Math.min(W, H) * 0.42 * stepCosLat() * DEG * 360);
	}
	// the zoom that shows `depth` comfortably, or null when no zoom shows it
	function zoomForDepth(depth) {
		// not measured yet (a zero-size canvas makes the cap infinite): nothing to step to
		const cap = Math.min(W, H) > 0 ? zoomCap() : NaN;
		if (!Number.isFinite(cap)) return null;
		let lo = null, hi = null;
		for (let z = ZOOM_MIN, i = 0; z <= cap && i < 4000; z *= 1.01, i++) {
			if (depthAtZoom(z) === depth) {
				if (lo === null) lo = z;
				hi = z;
			} else if (lo !== null) break;
		}
		if (lo === null) return null;
		return Math.sqrt(lo * hi); // the middle of the band, in zoom's own (geometric) terms
	}
	function stepDepth(delta) {
		const target = displayDepth() + delta;
		if (target < 1) return false;
		const z = zoomForDepth(target);
		if (z === null) return false;
		// centred on the cell the step lands on - the one at the new length that holds
		// the crosshair - so the mark sits in the middle of a cell, never on a corner
		// (a cell's centre is exactly where four of its children meet)
		const b = geohashBounds(encodeGeohash(pitch, wrapLon(yaw), target));
		tweenTo((b.latLo + b.latHi) / 2, wrapLon((b.lonLo + b.lonHi) / 2), z, TAP_MS);
		return true;
	}
	// whether a step that way would land anywhere - for greying out the buttons
	function canStep(delta) {
		const target = displayDepth() + delta;
		return target >= 1 && zoomForDepth(target) !== null;
	}

	// the cell centre under a screen point, at the depth on show - where a tap aims
	function cellCentreAt(px, py) {
		const gh = geoAt(px, py);
		if (!gh) return null;
		const b = geohashBounds(gh);
		return { gh, lat: (b.latLo + b.latHi) / 2, lon: wrapLon((b.lonLo + b.lonHi) / 2) };
	}

	// what is under the crosshair, reported when it changes
	function syncSelection() {
		const gh = geoAt(cx, cy);
		if (gh === selGeo) return;
		selGeo = gh;
		onSelect?.(gh);
	}

	function onDown(e) {
		canvas.setPointerCapture?.(e.pointerId);
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		lastInteract = performance.now();
		// a touch catches whatever the view was doing - the way a hand stops a globe
		stoppedMotion = motion?.type === "fling";
		motion = null;
		moveSamples = [];
		if (pointers.size === 2) {
			pinchBase = pinchDist();
			pinchAt = pinchMid();
		} else {
			drag = { x: e.clientX, y: e.clientY, moved: false };
		}
	}
	function onMove(e) {
		const r = canvas.getBoundingClientRect();
		if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pointers.size === 2) {
			const d = pinchDist();
			const mid = pinchMid();
			if (pinchBase) {
				panBy(mid.x - pinchAt.x, mid.y - pinchAt.y); // two fingers drag as well as pinch
				zoomAt(zoom * (d / pinchBase), mid.x, mid.y);
			}
			pinchBase = d;
			pinchAt = mid;
			lastInteract = performance.now();
			drag = null; // a pinch is not a drag, and must not fling when it ends
			return;
		}
		if (drag) {
			const dx = e.clientX - drag.x;
			const dy = e.clientY - drag.y;
			if (Math.abs(dx) + Math.abs(dy) > 3) {
				drag.moved = true;
				tapGeo = null; // dragging away from a tapped cell lets it go
			}
			panBy(dx, dy);
			const now = performance.now();
			moveSamples.push({ t: now, dx, dy });
			while (moveSamples.length && now - moveSamples[0].t > 100) moveSamples.shift();
			drag.x = e.clientX;
			drag.y = e.clientY;
			lastInteract = now;
		} else if (e.pointerType === "mouse") {
			// hover highlight - mouse only. on touch it's unusable: a scroll/spin
			// drags the pointer across cells and flickers the selection, so we skip
			// it entirely and let taps pick directly.
			mouseAt = { x: e.clientX - r.left, y: e.clientY - r.top };
			hoverGeo = geoAt(mouseAt.x, mouseAt.y);
			if (pinKind) syncHover();
		}
	}
	function onLeave() {
		mouseAt = null;
		hoverGeo = null;
		syncHover();
	}
	function onUp(e) {
		const wasDrag = drag && drag.moved;
		pointers.delete(e.pointerId);
		if (pointers.size < 2) pinchBase = 0;
		// one finger lifted out of a pinch: the other has hold of the map still
		if (pointers.size === 1 && !drag) {
			const [q] = pointers.values();
			drag = { x: q.x, y: q.y, moved: true };
			moveSamples = [];
			return;
		}
		if (wasDrag && pointers.size === 0) {
			// the release velocity: the last tenth of a second of the drag. A finger that
			// stopped before lifting has no recent samples, and does not fling.
			const now = performance.now();
			const recent = moveSamples.filter((m) => now - m.t <= 80);
			if (recent.length >= 2) {
				const span = Math.max(16, now - recent[0].t) / 1000;
				const vx = recent.reduce((a, m) => a + m.dx, 0) / span;
				const vy = recent.reduce((a, m) => a + m.dy, 0) / span;
				const sp = Math.hypot(vx, vy);
				if (sp >= FLING_MIN) {
					const k = Math.min(1, FLING_MAX / sp);
					motion = { type: "fling", vx: vx * k, vy: vy * k };
				}
			}
		}
		if (drag && !wasDrag && pointers.size === 0) {
			const r = canvas.getBoundingClientRect();
			const px = e.clientX - r.left;
			const py = e.clientY - r.top;
			const now = performance.now();
			// a pin is a THING: tapping one, or its card, opens it. Before the double tap,
			// so a double click on a note opens it and does not zoom the map as well. A tap
			// anywhere else aims, like everywhere else on the map.
			const hit = pinKind && !stoppedMotion ? pinHit(px, py) : null;
			if (hit) {
				clearTimeout(tapTimer);
				tapTimer = null;
				lastTap = null;
				drag = null;
				if (pinKind === "caches") onCachePick?.(hit.cl.notes.map((n) => n.id));
				else onNotesPick?.(hit.gh, hit.note?.id);
				return;
			}
			// DOUBLE TAP: centre there and zoom in. Checked first, so the first tap's
			// pending action (below) is cancelled rather than run.
			if (lastTap && now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(px - lastTap.x, py - lastTap.y) < 30) {
				clearTimeout(tapTimer);
				tapTimer = null;
				lastTap = null;
				const at = cellCentreAt(px, py);
				if (at) tweenTo(at.lat, at.lon, zoom * 1.9, 500);
				drag = null;
				return;
			}
			lastTap = { t: now, x: px, y: py };
			// a tap that caught a spinning globe only stops it
			if (stoppedMotion) {
				drag = null;
				return;
			}
			const at = cellCentreAt(px, py);
			if (at) tapGeo = at.gh;
			if (at && at.gh === selGeo) {
				// the cell already under the crosshair: a second, deliberate tap acts on
				// it - after a beat, in case this is the start of a double tap
				clearTimeout(tapTimer);
				tapTimer = setTimeout(() => {
					tapTimer = null;
					actOnSelection();
				}, DOUBLE_TAP_MS);
			} else if (at) {
				tweenTo(at.lat, at.lon);
			}
		}
		drag = null;
	}

	// what the bar's button does, and what a tap on the selected cell does
	function actOnSelection() {
		const gh = selGeo;
		if (!gh) return;
		if (liveOn || !pinKind) onPick?.(gh);
		else if (pinKind === "caches") onCachePick?.([], gh);
		else onNotesPick?.(gh);
	}
	function pinchDist() {
		const [a, b] = [...pointers.values()];
		return Math.hypot(a.x - b.x, a.y - b.y);
	}
	function pinchMid() {
		const r = canvas.getBoundingClientRect();
		const [a, b] = [...pointers.values()];
		return { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
	}
	// zoom with the spot under (px, py) staying there - all but the whole globe, which
	// grows about its own middle
	function zoomAt(z, px, py) {
		const before = zoom;
		setZoom(z);
		const f = zoom / before;
		const hold = Math.max(0, Math.min(1, (zoom - 1.5) / 2));
		if (f !== 1 && hold) panBy(-(f - 1) * (px - cx) * hold, -(f - 1) * (py - cy) * hold);
	}
	function onWheel(e) {
		e.preventDefault();
		motion = null;
		const r = canvas.getBoundingClientRect();
		zoomAt(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX - r.left, e.clientY - r.top);
		hoverGeo = geoAt(e.clientX - r.left, e.clientY - r.top);
		lastInteract = performance.now();
	}
	function setZoom(z) {
		zoom = Math.max(ZOOM_MIN, Math.min(maxZoom(), z));
	}

	// --- loop ------------------------------------------------------------------

	function frame() {
		if (!running) return;
		const now = performance.now();
		// left alone in a desktop tile, the globe only idles: draw it less often, and go
		// back to every frame the moment it is touched or has somewhere to go
		const idle = idleFps > 0 && !motion && !drag && pointers.size === 0 && now - lastInteract > 2500;
		if (idle && now - lastFrameAt < 1000 / idleFps - 4) {
			raf = requestAnimationFrame(frame);
			return;
		}
		const dt = lastFrameAt ? Math.min(idle ? 1 / 10 : 1 / 30, Math.max(0, (now - lastFrameAt) / 1000)) : 0;
		lastFrameAt = now;
		// the view moving on its own counts as being handled: the idle spin waits until
		// a tap's ease, a fling or a level step has finished and the globe sits still
		if (motion) lastInteract = now;
		stepMotion(now, dt);
		// gentle idle auto-spin when nobody has touched it for a moment (and not deep in),
		// as it always was. A touch, a tween or a fling holds it off; it comes back once
		// the globe has been left alone again.
		spinning = optSpin && !holdSpin && now - lastInteract > 2500 && !motion && !drag && pointers.size === 0 && zoom < 4 && !onPin;
		if (spinning) {
			yaw = wrapLon(yaw + spinDegPerSec * dt); // per second, not per frame: a 120Hz screen spun twice as fast
		}
		// drop expired ripples so the array stays bounded
		if (pings.length) {
			const cutoff = performance.now() - PING_MS;
			if (pings.some((p) => p.born <= cutoff)) pings = pings.filter((p) => p.born > cutoff);
		}
		draw();
		syncSelection();
		reportCenter();
		raf = requestAnimationFrame(frame);
	}

	// Tell the outside world where the globe is pointing - the clock reads it. Only
	// when it has actually moved, and never more than a few times a second: the idle
	// spin nudges yaw every single frame, and waking a timezone lookup 60 times a
	// second to be told it's still the same place is work nobody asked for.
	let lastCLat = NaN;
	let lastCLon = NaN;
	let lastCAt = 0;
	function reportCenter() {
		if (!onCenter) return;
		const nowMs = performance.now();
		if (nowMs - lastCAt < 150) return;
		const lat = pitch;
		const lon = wrapLon(yaw);
		// a quarter degree is far finer than any timezone boundary, so this never
		// misses a change that would alter the answer
		if (Math.abs(lat - lastCLat) < 0.25 && Math.abs(lon - lastCLon) < 0.25) return;
		lastCAt = nowMs;
		lastCLat = lat;
		lastCLon = lon;
		onCenter(lat, lon);
	}

	// --- public ----------------------------------------------------------------

	function open() {
		resize();
		running = true;
		lastInteract = performance.now();
		motion = null;
		lastFrameAt = 0;
		selGeo = null; // re-report on the first frame, so the bar is filled on open
		// force the next reportCenter through: reopening on the same spot is still a
		// moment the clock needs to be told about, and the movement test would swallow it
		lastCLat = NaN;
		lastCLon = NaN;
		lastCAt = 0;
		if (!raf) raf = requestAnimationFrame(frame);
	}
	function close() {
		running = false;
		if (raf) cancelAnimationFrame(raf);
		raf = null;
	}
	function setActivity(map, countMap) {
		activity = map instanceof Map ? map : new Map(Object.entries(map || {}));
		if (countMap !== undefined) counts = countMap instanceof Map ? countMap : new Map(Object.entries(countMap || {}));
	}
	// what sits on top: { live: bool, pins: "notes" | "caches" | null }. the basemap,
	// grid, and view state are untouched.
	function setLayers({ live, pins: kind }) {
		liveOn = !!live;
		pinKind = kind === "notes" || kind === "caches" ? kind : null;
		if (!pinKind) noteClusters = [];
		syncHover();
	}
	// the location notes to pin. centers are precomputed here so
	// clustering stays cheap per frame.
	function setNotes(list) {
		noteData = (Array.isArray(list) ? list : [])
			.map((n) => {
				const gh = String(n.geohash || "").toLowerCase();
				if (!/^[0-9a-z]{1,12}$/.test(gh)) return null;
				const b = geohashBounds(gh);
				return {
					id: n.id,
					gh,
					lon: wrapLon((b.lonLo + b.lonHi) / 2),
					lat: (b.latLo + b.latHi) / 2,
					shows: n.shows || [], // its pictures and videos (features/map-photos.js)
					label: n.label || "",
					wordless: !!n.wordless, // a picture that is not being shown: with no words either, there is nothing to preview
					content: String(n.content || ""),
					createdAt: n.createdAt || 0,
					by: n.by,
				};
			})
			.filter(Boolean);
	}
	// the geocaches to pin. Shaped like a note on purpose: the
	// pin, the cluster and the preview card all read `content`, and for a cache the
	// thing worth previewing is its name.
	function setCaches(list) {
		cacheData = (Array.isArray(list) ? list : [])
			.map((cch) => {
				const gh = String(cch.geohash || "").toLowerCase();
				if (!/^[0-9a-z]{1,12}$/.test(gh)) return null;
				const b = geohashBounds(gh);
				return {
					id: cch.address || cch.id,
					gh,
					lon: wrapLon((b.lonLo + b.lonHi) / 2),
					lat: (b.latLo + b.latHi) / 2,
					content: String(cch.name || ""),
					createdAt: cch.createdAt || 0,
				};
			})
			.filter(Boolean);
	}

	// display toggles: { night, tiles, spin, crosshair } - partial updates fine; unknown keys
	// (e.g. a config blob's layers) are ignored.
	function setOptions(o) {
		if (!o) return;
		if (o.night !== undefined) optNight = !!o.night;
		if (o.tiles !== undefined) optTiles = !!o.tiles;
		if (o.sat !== undefined) optSat = !!o.sat;
		if (o.spin !== undefined) optSpin = !!o.spin;
		if (o.holdSpin !== undefined) holdSpin = !!o.holdSpin;
		if (o.crosshair !== undefined) optCrosshair = !!o.crosshair;
		if (o.labels !== undefined) optLabels = !!o.labels;
		if (o.idleFps !== undefined) idleFps = Number(o.idleFps) || 0;
		if (Number.isFinite(o.spinSpeed)) spinDegPerSec = Math.max(-90, Math.min(90, o.spinSpeed));
	}

	// ripple a ping at a geohash's cell center - called when a message lands there
	// while the map is open. capped so a burst can't pile up unbounded.
	function ping(gh) {
		if (!gh || !/^[0-9a-z]{1,12}$/.test(gh)) return;
		const b = geohashBounds(gh);
		pings.push({ lon: wrapLon((b.lonLo + b.lonHi) / 2), lat: (b.latLo + b.latHi) / 2, born: performance.now() });
		if (pings.length > 60) pings = pings.slice(-60);
	}
	// center the view on `gh` and zoom so its cells frame at ~90px - used to drop
	// you onto your current channel when the map opens. broad channels (depth <=3)
	// frame on the globe; deeper ones land straight in the flat street view, which
	// is what lifted the old depth-3 ceiling.
	function focusGeohash(gh) {
		const to = viewOf(gh);
		if (!to) return;
		({ yaw, pitch, zoom } = to);
		flatCosLat = to.flat ? Math.cos(pitch * DEG) : null;
		lastInteract = performance.now();
		motion = null;
	}
	// the view that puts a cell in the middle, about 90px across
	function viewOf(gh) {
		if (!gh || !/^[0-9a-z]{1,12}$/.test(gh)) return null;
		const b = geohashBounds(gh);
		const lat = Math.max(-84.9, Math.min(84.9, (b.latLo + b.latHi) / 2));
		const minDim = Math.min(W, H) || 1;
		const wDeg = 360 / 2 ** bitsFor(gh.length).lon;
		const flat = gh.length > 3;
		const cos = flat ? Math.cos(lat * DEG) : 1;
		let z = 90 / (minDim * 0.42 * cos * wDeg * DEG); // globe or mercator, the scale where this depth reads at ~90px
		if (flat) z = Math.max(FLAT_HI + 1, Math.min((TILE_SIZE * 2 ** (TILE_MAX_Z + 1)) / (minDim * 0.42 * cos * DEG * 360), z));
		else z = Math.max(ZOOM_MIN, Math.min(90, z));
		return { yaw: wrapLon((b.lonLo + b.lonHi) / 2), pitch: lat, zoom: z, flat };
	}

	// The same places, travelled to: a glide like a tap's for a cell nearby, and for one
	// far off, back out far enough to see both, across, and in again.
	// { x, y, size } lands the cell there instead of in the middle, in parts of the frame,
	// and outlines it until the next trip; pace is how many times longer to take; flow
	// keeps the globe's turning going through the trip (see travel).
	function travelTo(gh, { x, y, size, pace = 1, flow = false } = {}) {
		const to = size ? viewBeside(gh, x * W, y * H, size * Math.min(W, H)) : viewOf(gh);
		if (!to) return;
		travel(to, pace, flow ? "out" : "");
		if (size) spotGeo = gh;
	}
	// ...and back to the whole globe, over wherever it is now
	function travelHome({ pitch: lat = HOME.pitch, zoom: z = HOME.zoom, pace = 1, flow = false } = {}) {
		travel({ yaw, pitch: lat, zoom: z }, pace, flow ? "home" : "");
	}

	// The view that has a cell at (x, y), `px` across: tried on, nudged until it fits, and
	// taken off again before anything is drawn.
	function viewBeside(gh, x, y, px) {
		const to = viewOf(gh);
		if (!to) return null;
		const was = { yaw, pitch, zoom, flatCosLat };
		const lon = to.yaw;
		const lat = to.pitch;
		const base = Math.min(W, H) * 0.42;
		({ yaw, pitch } = to);
		zoom = (to.zoom * px) / 90;
		if (to.flat) zoom = Math.max(FLAT_HI + 1, zoom);
		// a globe big enough that the spot is well inside its edge, and still a globe
		else zoom = Math.min(FLAT_LO - 1, Math.max(zoom, (1.6 * Math.hypot(x - cx, y - cy)) / base));
		for (let i = 0; i < 30; i++) {
			flatCosLat = to.flat ? Math.cos(pitch * DEG) : null;
			const at = projectPoint(lon, lat);
			const dx = x - at.x;
			const dy = y - at.y;
			if (Math.hypot(dx, dy) < 0.5) break;
			if (to.flat) panBy(dx, dy);
			else {
				const deg = 1 / (radius() * DEG);
				yaw = wrapLon(yaw - (dx * deg) / Math.max(0.2, Math.cos(lat * DEG)));
				pitch = Math.max(-84.9, Math.min(84.9, pitch + dy * deg));
			}
		}
		const out = { yaw, pitch, zoom, flat: to.flat };
		({ yaw, pitch, zoom, flatCosLat } = was);
		return out;
	}

	// is a geohash's cell visible on-screen right now: front-facing (near hemisphere)
	// AND inside the canvas rect (so a zoomed-in view over asia doesn't count a
	// front-but-off-frame cell in africa). used to gate the live-chat ticker to
	// messages whose ping the viewer can actually see fire. mode-aware via the
	// blended projector, so the rule holds on the street map too.
	function isOnScreen(gh) {
		if (!gh || !/^[0-9a-z]{1,12}$/.test(gh)) return false;
		const b = geohashBounds(gh);
		const p = projectPoint(wrapLon((b.lonLo + b.lonHi) / 2), (b.latLo + b.latHi) / 2);
		return p.front && p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H;
	}
	// where things are on the canvas, for whatever is drawn over it
	const globe = () => ({ x: cx, y: cy, r: radius() });
	function at(gh) {
		const b = geohashBounds(gh);
		return projectPoint(wrapLon((b.lonLo + b.lonHi) / 2), (b.latLo + b.latHi) / 2);
	}
	function destroy() {
		close();
		ro?.disconnect();
		canvas.removeEventListener("pointerdown", onDown);
		canvas.removeEventListener("pointermove", onMove);
		canvas.removeEventListener("pointerup", onUp);
		canvas.removeEventListener("pointerleave", onLeave);
		canvas.removeEventListener("pointercancel", onUp);
		canvas.removeEventListener("wheel", onWheel);
		window.removeEventListener("resize", resize);
	}

	// Suppress the COMPATIBILITY MOUSE EVENTS a touch generates.
	//
	// A tap here opens something on pointerup - a cache card, a notes sheet - and
	// the browser then synthesises mousedown/mouseup/click at the same screen point,
	// hit-tested fresh at dispatch. Whatever the panel that just opened put under
	// the finger gets a TRUSTED click it never earned.
	//
	// preventDefault on touchend is what turns that off; doing it on pointerdown
	// does NOT, because cancelling the pointer event does not cancel the touch
	// event underneath it. Non-passive by necessity, and safe: `touch-action: none`
	// already says we own drag and pinch, and every tap here is handled on
	// pointerup, so there is no click on this canvas left to lose.
	canvas.addEventListener("touchend", (e) => e.preventDefault(), { passive: false });
	canvas.addEventListener("pointerdown", onDown);
	canvas.addEventListener("pointermove", onMove);
	canvas.addEventListener("pointerup", onUp);
	canvas.addEventListener("pointercancel", onUp);
	canvas.addEventListener("pointerleave", onLeave);
	canvas.addEventListener("wheel", onWheel, { passive: false });
	window.addEventListener("resize", resize);
	// the window resize event is unreliable on ios orientation flips (it can fire
	// with stale layout, or not at all), which left the canvas holding its old
	// landscape pixel size while the css box turned portrait - stretching the
	// globe. observe the canvas box directly so we re-measure exactly when it
	// actually changes size, whatever triggered it.
	const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
		resize();
		if (running) draw(); // sizing a canvas blanks it: repaint now, not next frame, or dragging a tile's edge flickers
	}) : null;
	ro?.observe(canvas);

	// read-only view snapshot: zoom axis, blend factor, which projection + grid
	// depth are live, and the geohash under the view center at that depth (used
	// by the notes fetcher to derive a viewport prefix, and by tests). with pins
	// on it also carries the rendered pins (screen-space), for tests.
	function view() {
		const t = flatT();
		const depth = displayDepth();
		const snap = {
			zoom,
			t,
			mode: t >= 0.5 ? "flat" : "globe",
			depth,
			yaw: wrapLon(yaw),
			pitch,
			gh: encodeGeohash(pitch, wrapLon(yaw), depth),
			sel: selGeo,
			moving: !!motion,
			spinning,
			local: localGh,
			live: liveOn,
			satellite: satMix,
			credit: satCredit,
		};
		if (pinKind) {
			snap.pins = noteClusters.map((p) => ({ gh: p.gh, count: p.count, x: p.hx, y: p.hy, r: p.r, card: p.card || null, photo: p.cover ? { url: p.cover.m.url, id: p.cover.m.note.id, ready: !!p.cover.img, video: p.cover.m.video, shown: !!p.box, box: p.box || null, open: p.open || 0, row: (p.row || []).map((o) => ({ id: o.m.note.id, x: o.x, y: o.y, s: o.s })) } : null }));
		}
		return snap;
	}

	// where you are (a geohash, ideally full precision), or null to stop showing it
	function setLocal(gh) {
		localGh = gh && /^[0-9a-z]{1,12}$/.test(gh) ? gh : null;
	}

	// put the camera somewhere outright - { lon, lat, zoom }, any subset - with no
	// ease: the start of a view, not a move within one. lat is the tilt: the latitude
	// at the middle of the view, so a few degrees north tips the north toward you.
	function setCamera({ lon, lat, zoom: z } = {}) {
		if (Number.isFinite(lon)) yaw = wrapLon(lon);
		if (Number.isFinite(lat)) pitch = Math.max(-80, Math.min(80, lat));
		if (Number.isFinite(z)) zoom = Math.max(ZOOM_MIN, Math.min(maxZoom(), z));
		motion = null;
	}

	return { setCamera, open, close, setActivity, setLayers, setNotes, setCaches, setOptions, ping, isOnScreen, globe, at, focusGeohash, travelTo, travelHome, view, destroy, resize, actOnSelection, selected: () => selGeo, stepDepth, canStep, setLocal };
}

// --- helpers -----------------------------------------------------------------

function wrapLon(lon) {
	let x = lon;
	while (x > 180) x -= 360;
	while (x < -180) x += 360;
	return x;
}

// axis-aligned rect overlap, for keeping note preview cards from stacking.
function rectsOverlap(a, b) {
	return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// 3-vector cross product and normalize, for the terminator basis.
function cross(a, b) {
	return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function norm(a) {
	const m = Math.hypot(a.x, a.y, a.z) || 1;
	return { x: a.x / m, y: a.y / m, z: a.z / m };
}

// signed smallest angular delta from a0 to a1, in (-pi, pi].
function angDelta(a0, a1) {
	let d = a1 - a0;
	while (d > Math.PI) d -= TWO_PI;
	while (d <= -Math.PI) d += TWO_PI;
	return d;
}

// web-mercator y in [0,1] (0 = north edge, y-down) for a latitude, and back.
function mercY01(lat) {
	const p = Math.max(-MERC_LAT_MAX, Math.min(MERC_LAT_MAX, lat)) * DEG;
	return 0.5 - Math.log(Math.tan(Math.PI / 4 + p / 2)) / TWO_PI;
}
function invMercY01(y) {
	return (2 * Math.atan(Math.exp((0.5 - y) * TWO_PI)) - Math.PI / 2) / DEG;
}

// apply an alpha to a CSS color that may be #rgb/#rrggbb or rgb()/rgba(). falls
// back to wrapping in a color-mix-free rgba when possible.
function withAlpha(color, a) {
	const s = String(color).trim();
	let r, g, b;
	if (s[0] === "#") {
		let h = s.slice(1);
		if (h.length === 3) h = h.split("").map((c) => c + c).join("");
		const n = parseInt(h, 16);
		r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255;
	} else {
		const m = s.match(/(\d+(?:\.\d+)?)/g);
		if (m && m.length >= 3) { r = +m[0]; g = +m[1]; b = +m[2]; }
		else { r = g = b = 200; }
	}
	return `rgba(${r}, ${g}, ${b}, ${a})`;
}
