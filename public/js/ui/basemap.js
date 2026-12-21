// Carto's Dark Matter, drawn onto a 2d canvas from vector tiles.
//
// WHY THIS EXISTS
//
// Carto's raster basemaps stopped being open in 2026: they still answer 200 with a
// real map, but every tile now carries "API KEY REQUIRED" watermarked across it, and
// the raster endpoint is being retired with no date given. The vector service behind
// the same cartography is still keyless, and is what Carto tells you to move to.
//
// The obvious way to consume it is MapLibre GL, and that is the wrong tool here. This
// map is not a map widget: it is one 2d canvas that draws a globe, cross-fades into a
// flat mercator map, and paints a geohash grid, heat, pins and pings in the same
// coordinate system. Dropping a WebGL map underneath would mean two cameras kept in
// step through every pinch and momentum scroll, and any drift shows up as pins sliding
// off streets. So the tiles are decoded (mvt.js) and painted into an offscreen canvas
// ONCE per tile, and the result is blitted exactly the way the png was. Everything
// downstream of tileFor is unchanged.
//
// WHAT IT COSTS AND WHAT IT BUYS
//
// A vector tile is ~130-185KB against ~10-25KB for the png, so any single view costs
// more. But the source stops at z14 and everything deeper is drawn by overzooming that
// tile, where the raster fetches a fresh set at every step from 15 to 19 - so zooming
// to street level, which is what anyone opening this map does, costs nothing after z14
// and comes out sharp instead of stretched. It also stops being a fixed picture: the
// same geometry can be painted in whatever palette is asked for.
//
// LABELS: place names only - see LABEL_LAYERS below. Street names and POI are not
// drawn, and that is a choice rather than a gap. Street names need text bent along a
// path; POI in a city tile is 2,673 named features that are overwhelmingly restaurants,
// chain shops and bus stops, which would bury the map in a business directory.

import { decodeTile, GEOM_POINT, GEOM_LINE, GEOM_POLYGON } from "./mvt.js";

// Carto's own vector source for the streets cartography, and the zoom it stops at.
// Past this the z14 tile is reused (see tileParent), which is where the format pays
// for itself.
export const VECTOR_TILE_URL = "https://tiles-{s}.basemaps.cartocdn.com/vectortiles/carto.streets/v1/{z}/{x}/{y}.mvt";
export const VECTOR_MAX_Z = 14;

// The layers worth drawing, and the only property keys decoded for each.
//
// `landuse`, `landcover` and `park` are absent on purpose: every one of their colour
// stops in Dark Matter is #0e0e0e, the background - Carto draws them and they are
// invisible. That is 200-odd features a tile parsed to paint nothing.
const WANTED = {
	place: new Set(["name", "name_en", "class", "rank", "capital"]),
	water: new Set(),
	waterway: new Set(["class"]),
	transportation: new Set(["class", "brunnel", "ramp"]),
	boundary: new Set(["admin_level", "maritime"]),
	building: new Set(),
};

// --- neutralising the palette -------------------------------------------------------
//
// The raster this replaces and the vector style that replaces it are NOT the same
// cartography, which is worth knowing before matching either. Sampling dark_all's own
// pixels says it is entirely greyscale - every dominant colour in a tile is R=G=B, the
// water included - while Dark Matter's published palette is frankly blue (roads at
// rgba(65,71,88), water at #2C353C) and a good deal brighter. Drawing Dark Matter's
// colours verbatim gave a basemap that measured ~10/255 lighter than the raster and
// visibly blue against a terminal that has been neutral grey since the day it shipped.
//
// So the geometry, the layer order and the zoom rules stay exactly as Carto publishes
// them - that part IS the cartography - and only the colours are flattened: each one
// becomes a grey of the same relative luminance, scaled to sit where the old raster's
// ink sat. One transform over a published palette, rather than a set of greys invented
// here and defended by taste.
//
// The numbers are measured off dark_all itself, by masking a tile with the vector
// geometry and reading the greys underneath:
//
//   background   9    (tight)
//   water       38    (very tight - q1 and q3 both 38, so this one is certain)
//   road ink    21-31 (spread, because dark_all strokes roads thinner than the mask,
//                      so most sampled pixels are the background beside them and the
//                      ink is the upper quartile)
//   park/landuse    indistinguishable from background - dark_all does not draw them
//                   either, which is why they are absent from WANTED above
//
// INK_GAIN lands Dark Matter's main road colour (luminance ~71) on 26, the middle of
// that road range. Water and the background are set outright rather than scaled,
// because a single gain cannot serve both: the two styles order them oppositely -
// Dark Matter's water is darker than its roads, dark_all's is lighter.
//
// Set INK_GAIN to 1 and drop the two overrides to get Carto's own Dark Matter look.
const INK_GAIN = 0.37;
const MEASURED = { background: "#090909", water: "#262626" };
// Labels are held much closer to their published lightness than the ink is - see
// LABEL_LAYERS. They also sit UNDER the map's theme veil (drawFlat), which knocks ~22%
// off them, exactly as it did when they were baked into the raster.
const LABEL_GAIN = 0.85;

function toGrey(css, gain = INK_GAIN) {
	let r;
	let g;
	let b;
	const hex = /^#([0-9a-f]{6})$/i.exec(css);
	if (hex) {
		const n = parseInt(hex[1], 16);
		[r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
	} else {
		const m = css.match(/[\d.]+/g);
		if (!m) return css;
		[r, g, b] = m.map(Number);
	}
	// Rec.709 luminance, so a colour's weight survives losing its hue - a light blue
	// road stays a light grey road rather than becoming the same grey as a dark one.
	const y = Math.max(0, Math.min(255, Math.round((0.2126 * r + 0.7152 * g + 0.0722 * b) * gain)));
	const h = y.toString(16).padStart(2, "0");
	return `#${h}${h}${h}`;
}

// --- the palette, read out of Carto's dark-matter-gl-style.json --------------------
// Taken from the published style rather than sampled off a screenshot, so this IS the
// basemap Carto now serves - then flattened by toGrey above.
const C = {
	background: "#0e0e0e",
	water: "#2C353C",
	waterway: "rgba(63, 90, 109, 1)",
	building: "rgba(57, 57, 57, 1)",
	boundaryOuter: "#2C353C",
	boundaryInner: "rgba(102, 102, 102, 1)",
	rail: "#1a1a1a",
	path: "#262626",
};

// The road layers, transcribed from dark-matter-gl-style.json in ITS order.
//
// One entry per layer of the original rather than one per road class, because the two
// are not the same thing and the difference is most of how the map reads. A minor road
// is a CASING only from z13 to z15 and gains its fill at z15; a motorway has had a
// casing since z5. Collapsing that into "class -> width" was the first attempt, and it
// drew every side street in London at z12 - where Dark Matter draws none of them -
// which turned a near-black basemap into a pale grey one.
//
// `minzoom` is therefore a hard gate, not a clamp on the width ramp. Below it the
// layer is not drawn at all.
const ROAD_LAYERS = [
	{ cls: ["service"], minzoom: 15, w: [[15, 1], [16, 3], [17, 6], [18, 8]], c: "#1c1c1c" },
	{ cls: ["minor"], minzoom: 13, w: [[11, 0.5], [12, 0.5], [14, 2], [15, 3], [16, 4.3], [17, 10], [18, 14]], c: "rgba(65, 71, 88, 1)" },
	{ cls: ["primary"], ramp: 1, minzoom: 12, w: [[12, 2], [13, 3], [14, 4], [15, 5], [16, 8], [17, 10]], c: "#232323" },
	{ cls: ["trunk"], ramp: 1, minzoom: 12, w: [[12, 2], [13, 3], [14, 4], [15, 5], [16, 8], [17, 10]], c: [[12, "#1a1a1a"], [14, "#232323"]] },
	{ cls: ["motorway"], ramp: 1, minzoom: 12, w: [[12, 2], [13, 3], [14, 4], [15, 5], [16, 8], [17, 10]], c: [[12, "#1a1a1a"], [14, "#232323"]] },
	{ cls: ["secondary", "tertiary"], minzoom: 11, w: [[11, 0.9], [12, 1.5], [13, 3], [14, 5], [15, 6], [16, 8], [17, 12], [18, 16]], c: "rgba(65, 71, 88, 1)" },
	{ cls: ["primary"], ramp: 0, minzoom: 7, w: [[6, 0.5], [7, 0.8], [8, 1], [11, 3], [13, 4], [14, 6], [15, 8], [16, 10], [17, 14], [18, 18]], c: [[7, "#1a1a1a"], [12, "#232323"]] },
	{ cls: ["trunk"], ramp: 0, minzoom: 5, w: [[6, 0.5], [7, 0.8], [8, 1], [11, 3], [13, 4], [14, 6], [15, 8], [16, 10], [17, 14], [18, 18]], c: [[5, "#1a1a1a"], [12, "#232323"]] },
	{ cls: ["motorway"], ramp: 0, minzoom: 5, w: [[6, 0.5], [7, 0.7], [8, 0.8], [11, 3], [12, 4], [13, 5], [14, 7], [15, 9], [16, 11], [17, 13], [18, 22]], c: [[5, "#1a1a1a"], [12, "#232323"]] },
	{ cls: ["path", "track"], minzoom: 15, w: [[15, 0.5], [16, 1], [18, 3]], c: "#262626", dash: [2, 2] },
	{ cls: ["service"], minzoom: 15, w: [[15, 2], [16, 2], [17, 4], [18, 6]], c: "#0b0b0b" },
	{ cls: ["minor"], minzoom: 15, w: [[15, 3], [16, 4], [17, 8], [18, 12]], c: "rgba(65, 71, 88, 1)" },
	{ cls: ["primary"], ramp: 1, minzoom: 12, w: [[12, 1], [13, 1.5], [14, 2], [15, 3], [16, 6], [17, 8]], c: "#0b0b0b" },
	{ cls: ["trunk"], ramp: 1, minzoom: 12, w: [[12, 1], [13, 1.5], [14, 2], [15, 3], [16, 6], [17, 8]], c: "#0b0b0b" },
	{ cls: ["motorway"], ramp: 1, minzoom: 12, w: [[12, 1], [13, 1.5], [14, 2], [15, 3], [16, 6], [17, 8]], c: "rgba(65, 71, 88, 1)" },
	{ cls: ["secondary", "tertiary"], minzoom: 13, w: [[11, 2], [13, 2], [14, 3], [15, 4], [16, 6], [17, 10], [18, 14]], c: "rgba(65, 71, 88, 1)" },
	{ cls: ["primary"], ramp: 0, minzoom: 10, w: [[10, 0.3], [13, 2], [14, 4], [15, 6], [16, 8], [17, 12], [18, 16]], c: "rgba(83, 86, 102, 1)" },
	{ cls: ["trunk"], ramp: 0, minzoom: 10, w: [[11, 1], [13, 2], [14, 4], [15, 6], [16, 8], [17, 12], [18, 16]], c: "rgba(65, 71, 88, 1)" },
	{ cls: ["motorway"], ramp: 0, minzoom: 10, w: [[10, 1], [12, 2], [13, 3], [14, 5], [15, 7], [16, 9], [17, 11], [18, 20]], c: "rgba(73, 73, 73, 1)" },
	{ cls: ["rail"], minzoom: 13, w: [[13, 0.5], [14, 1], [15, 1], [16, 3], [21, 7]], c: "#1a1a1a" },
	{ cls: ["rail"], minzoom: 15, w: [[15, 0.5], [16, 1], [20, 5]], c: "#111", dash: [5, 5] },
];
for (const L of ROAD_LAYERS) {
	L.match = new Set(L.cls);
	// flattened once at load rather than per tile: these are constants, and toGrey on
	// every stroke of every tile would be work repeated tens of thousands of times
	L.c = typeof L.c === "string" ? toGrey(L.c) : L.c.map(([z, col]) => [z, toGrey(col)]);
}
for (const k of Object.keys(C)) C[k] = MEASURED[k] || toGrey(C[k]);
// the waterway line follows the water body it feeds, a touch brighter
C.waterway = MEASURED.water;

// A style's width ramp, read at a fractional zoom the way the gl spec interpolates a
// `stops` array: linear between the two it falls between, flat outside the ends.
function widthAt(stops, z) {
	if (z <= stops[0][0]) return stops[0][1];
	const last = stops[stops.length - 1];
	if (z >= last[0]) return last[1];
	for (let i = 1; i < stops.length; i++) {
		const [z1, w1] = stops[i];
		if (z > z1) continue;
		const [z0, w0] = stops[i - 1];
		return w0 + ((w1 - w0) * (z - z0)) / (z1 - z0);
	}
	return last[1];
}

// A colour that may itself be a zoom ramp. Held to the nearest stop rather than
// interpolated: these ramps step between near-identical greys (#1a1a1a to #232323) at
// a single zoom, so blending them buys nothing a reader could see.
function colourAt(c, z) {
	if (typeof c === "string") return c;
	let out = c[0][1];
	for (const [stopZ, col] of c) if (z >= stopZ) out = col;
	return out;
}

// Which tile actually holds the data for z/x/y, and where inside it this one sits.
// At or below the source's maxzoom that is the tile itself; past it, the z14 ancestor
// and the sub-square to crop out of it.
export function tileParent(z, x, y, maxZ = VECTOR_MAX_Z) {
	if (z <= maxZ) return { z, x, y, scale: 1, ox: 0, oy: 0 };
	const dz = z - maxZ;
	const n = 2 ** dz;
	return { z: maxZ, x: x >> dz, y: y >> dz, scale: n, ox: x % n, oy: y % n };
}

// --- place labels ------------------------------------------------------------------
//
// The one part of a vector style that is genuinely hard is text, and almost all of that
// difficulty is in the two kinds we do not draw: street names, which have to be bent
// along a line, and POI names, which need an icon atlas. A PLACE name is a point with a
// string on it. Canvas has had fillText since the beginning.
//
// So this is not a general label engine. It is: pick the classes that belong at this
// zoom, sort them by importance, and drop any that would collide with something already
// placed. Laid out per FRAME on the main canvas rather than baked into a tile, for two
// reasons that both matter - text baked into a 256px tile is blurry the moment that
// tile is overzoomed, and a name near a tile edge would be sliced in half by the
// boundary or drawn twice from two tiles.
//
// Transcribed from Dark Matter's own symbol layers, with ONE deliberate change: the
// local classes (suburb, village, neighbourhood, hamlet) keep going past the maxzoom
// the style gives them. Carto can retire a suburb label at z16 because street and POI
// names take over; we draw neither, so honouring that would leave a street-level view
// with no names on it at all - which is the thing this exists to fix.
const LABEL_LAYERS = [
	{ cls: ["continent"], min: 0, max: 2, size: [[0, 14]], upper: true, track: 0.1, c: "rgba(135, 164, 179, 1)" },
	{ cls: ["country"], rankMax: 2, min: 2, max: 7, size: [[3, 11], [4, 12], [5, 13], [6, 14]], upper: true, c: "rgba(158, 182, 189, 1)" },
	{ cls: ["country"], rankMin: 3, min: 3, max: 10, size: [[3, 10], [5, 11], [6, 12], [7, 13], [8, 14]], upper: true, c: "rgba(157, 157, 157, 1)" },
	{ cls: ["state"], rankMax: 4, min: 5, max: 10, size: [[5, 12], [7, 14]], upper: true, c: "rgba(203, 230, 230, 1)" },
	{ cls: ["city"], rankMax: 5, min: 8, max: 15, size: [[8, 14], [10, 16], [13, 19], [14, 22]], upper: true, c: "rgba(211, 228, 236, 1)" },
	{ cls: ["city"], rankMin: 6, min: 8, max: 15, size: [[8, 12], [9, 13], [10, 14], [13, 17], [14, 20]], upper: true, c: "rgba(168, 176, 180, 1)" },
	{ cls: ["town"], min: 8, max: 14, size: [[8, 10], [9, 10], [10, 11], [13, 14], [14, 15]], c: "rgba(204, 208, 228, 1)" },
	{ cls: ["village"], min: 10, max: 22, size: [[10, 9], [12, 10], [13, 11], [14, 12], [16, 13]], c: "rgba(154, 153, 153, 1)" },
	{ cls: ["suburb"], min: 12, max: 22, size: [[12, 9], [13, 10], [14, 11], [15, 12], [16, 13]], upper: true, c: "#666666" },
	// `quarter` has no layer of its own in Dark Matter, so these names - South Bank,
	// Barbican, Temple, Bankside - were being dropped entirely. They sit between suburb
	// and neighbourhood in the data (ranks in the thirties against the teens and the
	// forties) and read as districts people actually use, so they get a tier there.
	{ cls: ["quarter"], min: 13, max: 22, size: [[13, 9], [14, 10], [16, 12]], upper: true, c: "#666666" },
	{ cls: ["neighbourhood", "hamlet"], min: 13, max: 22, size: [[13, 8], [14, 10], [16, 11]], upper: true, c: "rgba(182, 180, 180, 1)" },
];
for (const L of LABEL_LAYERS) {
	L.match = new Set(L.cls);
	// Labels keep more of their brightness than the ink does. The map's job is to be
	// read, and a name crushed to the same grey as the road under it is a name nobody
	// can read - so they get their own gain rather than INK_GAIN.
	L.c = toGrey(L.c, LABEL_GAIN);
}

// The candidates a decoded tile offers at this zoom, in TILE coordinates. The caller
// projects, measures and resolves collisions - it is the one that knows where the tile
// landed on screen and what has already been placed.
export function placeLabels(decoded, z) {
	const layer = decoded.place;
	if (!layer) return [];
	const out = [];
	for (const f of layer.features) {
		if (f.type !== GEOM_POINT || !f.rings.length) continue;
		const p = f.props;
		const name = p.name_en || p.name;
		if (typeof name !== "string" || !name) continue;
		const rank = Number.isFinite(p.rank) ? p.rank : 99;
		for (const L of LABEL_LAYERS) {
			if (!L.match.has(p.class)) continue;
			if (z < L.min || z > L.max) continue;
			if (L.rankMax !== undefined && rank > L.rankMax) continue;
			if (L.rankMin !== undefined && rank < L.rankMin) continue;
			out.push({
				text: L.upper ? name.toUpperCase() : name,
				size: widthAt(L.size, z),
				colour: L.c,
				track: L.track || 0,
				x: f.rings[0][0],
				y: f.rings[0][1],
				extent: layer.extent,
				// what survives a collision. A capital outranks its own rank, and the
				// class order in the table is already most-important-first, so the index
				// carries the rest.
				priority: LABEL_LAYERS.indexOf(L) * 100 + rank - (p.capital > 0 ? 50 : 0),
			});
			break; // the first matching layer wins, as it does in a gl style
		}
	}
	return out;
}

// --- painting ----------------------------------------------------------------------

function tracePath(ctx, rings, k, tx, ty) {
	for (const ring of rings) {
		if (ring.length < 4) continue;
		ctx.moveTo(ring[0] * k + tx, ring[1] * k + ty);
		for (let i = 2; i < ring.length; i += 2) ctx.lineTo(ring[i] * k + tx, ring[i + 1] * k + ty);
	}
}

// Paint one basemap tile into `ctx`, a `size` x `size` context.
//
// `z` is the DISPLAY zoom, which is what the width ramps are read at - so an
// overzoomed z14 tile drawn at z17 gets z17's road widths rather than z14's hairlines,
// and looks like the map it is standing in for.
export function paintTile(ctx, decoded, { z, size, scale = 1, ox = 0, oy = 0, colors = C }) {
	ctx.save();
	ctx.fillStyle = colors.background;
	ctx.fillRect(0, 0, size, size);

	const extent = decoded.water?.extent || decoded.transportation?.extent || 4096;
	// tile units -> device pixels, with the overzoom crop folded into the same
	// transform rather than done as a second pass
	const k = (size * scale) / extent;
	const tx = -ox * size;
	const ty = -oy * size;

	ctx.lineCap = "round";
	ctx.lineJoin = "round";

	// water first, under everything
	const water = decoded.water;
	if (water) {
		ctx.beginPath();
		for (const f of water.features) if (f.type === GEOM_POLYGON) tracePath(ctx, f.rings, k, tx, ty);
		ctx.fillStyle = colors.water;
		ctx.fill("evenodd"); // holes in a multipolygon are reversed rings, which evenodd honours
	}

	const waterway = decoded.waterway;
	if (waterway && z >= 9) {
		ctx.beginPath();
		for (const f of waterway.features) if (f.type === GEOM_LINE) tracePath(ctx, f.rings, k, tx, ty);
		ctx.strokeStyle = colors.waterway;
		ctx.lineWidth = Math.max(0.5, widthAt([[9, 0.4], [14, 1], [18, 3]], z));
		ctx.stroke();
	}

	// buildings, and only where the original shows them
	const building = decoded.building;
	if (building && z >= 15) {
		ctx.beginPath();
		for (const f of building.features) if (f.type === GEOM_POLYGON) tracePath(ctx, f.rings, k, tx, ty);
		ctx.fillStyle = colors.building;
		ctx.fill("evenodd");
	}

	// Roads: the layer list above, in order, each one batched into a single path.
	//
	// One stroke per LAYER rather than per feature - a street-level tile is 3400 roads,
	// and 3400 strokes is the difference between a tile that paints in a millisecond and
	// one you can watch happen. It is also what makes the casings work: every road in a
	// layer gets its casing before any of them gets its fill, so a junction is not
	// overpainted by the next road's casing.
	const roads = decoded.transportation;
	if (roads) {
		const lines = roads.features.filter((f) => f.type === GEOM_LINE && f.props.brunnel !== "tunnel");
		for (const L of ROAD_LAYERS) {
			if (z < L.minzoom) continue; // a gate, not a clamp - see the table
			const w = widthAt(L.w, z);
			if (w <= 0) continue;
			let any = false;
			ctx.beginPath();
			for (const f of lines) {
				if (!L.match.has(f.props.class)) continue;
				// `ramp` is absent on most roads; the style's two filters are "==1" and
				// "!=1", so an undefined value belongs to the noramp layer
				if (L.ramp !== undefined && (f.props.ramp === 1 ? 1 : 0) !== L.ramp) continue;
				tracePath(ctx, f.rings, k, tx, ty);
				any = true;
			}
			if (!any) continue;
			ctx.strokeStyle = colourAt(L.c, z);
			ctx.lineWidth = w;
			if (L.dash) ctx.setLineDash(L.dash.map((d) => d * Math.max(1, w)));
			ctx.stroke();
			if (L.dash) ctx.setLineDash([]);
		}
	}

	// country lines last, over the top, the way the original stacks them
	const boundary = decoded.boundary;
	if (boundary) {
		ctx.beginPath();
		for (const f of boundary.features) {
			if (f.type !== GEOM_LINE) continue;
			if (Number(f.props.admin_level) > 2) continue; // states and counties are near-invisible in this style
			if (Number(f.props.maritime) === 1) continue;
			tracePath(ctx, f.rings, k, tx, ty);
		}
		ctx.strokeStyle = colors.boundaryOuter;
		ctx.lineWidth = widthAt([[3, 3], [6, 5]], z);
		ctx.stroke();
		ctx.strokeStyle = colors.boundaryInner;
		ctx.lineWidth = widthAt([[3, 1], [6, 1.5]], z);
		ctx.stroke();
	}

	ctx.restore();
}

export { decodeTile, WANTED as VECTOR_LAYERS, C as DARK_MATTER };
