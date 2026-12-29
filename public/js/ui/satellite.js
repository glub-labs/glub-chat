// The world from above, under the grid, once the map is close enough for it to be worth
// looking at (see SAT_DEPTH in map.js).
//
// Two sources, both free to use and neither wanting a key, so there is nothing to sign up
// for or run out of:
//   USGS  the United States, sharp enough to pick out a house. Public domain.
//   EOX   everywhere, from Sentinel-2: ten metres to the pixel, so a neighbourhood and not
//         a house. The 2016 edition, which is the one under CC BY 4.0 (the later ones are
//         non-commercial).
// Fetched by the page straight from them, like the street tiles.

const USGS = {
	url: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
	maxZ: 16,
	gone: [18.2, 19], // where it has been stretched too far to be a picture, and fades out
	credit: "usgs",
};
const EOX = {
	url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg",
	maxZ: 14,
	gone: [16, 16.8],
	credit: "© eox", // in short; index.html has the wording the licence asks for, in the map's menu
};
// where USGS is worth asking: outside this it only ever answers "no such tile"
const IN_US = (lon, lat) => (lon > -180 && lon < -64 && lat > 17 && lat < 72) || (lon > 144 && lon < 147 && lat > 13 && lat < 16);

const TILE = 256;
const CACHE_MAX = 260;
const FADE_MS = 260;

const mercLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

export function createSatellite() {
	const tiles = new Map(); // url -> { img, ok, gone, at }

	function tile(src, z, x, y, ask = true) {
		const url = src.url.replace("{z}", z).replace("{x}", x).replace("{y}", y);
		let t = tiles.get(url);
		if (t) {
			tiles.delete(url); // the least lately used are at the front
			tiles.set(url, t);
			return t;
		}
		if (!ask) return null;
		t = { img: new Image(), ok: false, gone: false, at: 0 };
		t.img.crossOrigin = "anonymous";
		t.img.onload = () => {
			t.ok = true;
			t.at = performance.now();
		};
		t.img.onerror = () => (t.gone = true);
		t.img.src = url;
		tiles.set(url, t);
		if (tiles.size > CACHE_MAX) tiles.delete(tiles.keys().next().value);
		return t;
	}

	// Paints what is loaded. `view`: { wpx, yaw, my (mercator 0..1), cx, cy, W, H, dpr }.
	// Returns whose pictures are on screen, for the credit.
	function draw(ctx, { wpx, yaw, my, cx, cy, W, H, dpr }, alpha) {
		const near = Math.log2(wpx / TILE);
		// finer tiles on a finer screen, or a photograph looks out of focus
		const z = Math.max(0, Math.min(USGS.maxZ, Math.floor(near + (dpr > 1.4 ? 0.9 : 0.35))));
		const n = 2 ** z;
		const size = wpx / n;
		const txC = ((yaw + 180) / 360) * n;
		const tyC = my * n;
		const shown = new Set();
		const strength = (src) => Math.max(0, Math.min(1, (src.gone[1] - near) / (src.gone[1] - src.gone[0])));

		// one source's picture for a tile, from itself or the nearest one above it that is here
		const paint = (src, x, y, dx, dy) => {
			const k = alpha * strength(src);
			if (k <= 0) return true;
			let down = Math.max(0, z - src.maxZ);
			const own = tile(src, z - down, x >> down, y >> down);
			if (own.gone) return false;
			let t = own;
			const fresh = own.ok ? Math.min(1, (performance.now() - own.at) / FADE_MS) : 0;
			const put = (t, d, a) => {
				const parts = 2 ** d;
				const s = TILE / parts;
				ctx.globalAlpha = a;
				ctx.drawImage(t.img, (x % parts) * s, (y % parts) * s, s, s, dx, dy, size + 0.6, size + 0.6);
				shown.add(src);
			};
			if (fresh < 1) {
				for (let up = down + 1; up <= down + 5 && z - up >= 0; up++) {
					t = tile(src, z - up, x >> up, y >> up, false);
					if (t?.ok) {
						put(t, up, k);
						break;
					}
				}
			}
			if (own.ok) put(own, down, k * fresh);
			return true;
		};

		ctx.save();
		ctx.imageSmoothingQuality = "high";
		for (let ty = Math.max(0, Math.floor(tyC - cy / size)); ty <= Math.min(n - 1, Math.floor(tyC + (H - cy) / size)); ty++) {
			for (let tx = Math.floor(txC - cx / size); tx <= Math.floor(txC + (W - cx) / size); tx++) {
				const x = ((tx % n) + n) % n;
				const dx = cx + (tx - txC) * size;
				const dy = cy + (ty - tyC) * size;
				if (IN_US(((x + 0.5) / n) * 360 - 180, mercLat((ty + 0.5) / n)) && paint(USGS, x, ty, dx, dy)) continue;
				paint(EOX, x, ty, dx, dy);
			}
		}
		ctx.restore();
		return [...shown].map((s) => s.credit);
	}

	return { draw };
}
