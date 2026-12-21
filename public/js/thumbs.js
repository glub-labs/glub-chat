// Small stored previews for the gallery grid.
//
// A gallery tile is a few hundred pixels wide, and the picture behind it can be a
// few megabytes. Drawing the grid straight from the saved urls downloads every one of
// those at full size each time the browser's own cache lets go of them - which on a
// thin connection is the whole grid, every time.
//
// So each picture is fetched ONCE, shrunk to a tile-sized webp (a few tens of KB),
// and kept in IndexedDB on this device. After that the grid draws from here and
// costs no network at all. The full picture is still fetched when you actually open
// it - that is the one time you asked to see it.
//
// A host that refuses cross-origin reads (no CORS headers) cannot be shrunk here: the
// browser will not let a page read those bytes. Those tiles keep loading the way they
// always did, and the caller is told so with a null.
//
// An animated GIF is the exception to shrinking: redrawing it on a canvas keeps only
// the first frame. So a moving GIF is kept as the original file instead (it was
// downloaded once anyway), up to GIF_KEEP_BYTES. A bigger one is not kept; its tile
// loads the url like before, and that choice is remembered so it is not downloaded
// again just to find out. A GIF that does not move is shrunk like any picture.

const DB_NAME = "glub-thumbs";
const STORE = "thumbs";
const EDGE = 240; // px: covers a grid cell at 2x on a phone
const QUALITY = 0.72;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024; // past this, not worth decoding for a tile
const GIF_KEEP_BYTES = 4 * 1024 * 1024; // an animated GIF up to this is kept whole
const VERSION = 2; // 2: animated GIFs kept whole (1 kept their first frame only)
const SKIP = "skip"; // stored for a GIF too big to keep: the tile uses the url
const looksGif = (url) => /\.gif(?:[?#]|$)/i.test(url);

let dbPromise = null;
function db() {
	if (dbPromise) return dbPromise;
	dbPromise = new Promise((resolve) => {
		try {
			const req = indexedDB.open(DB_NAME, 1);
			req.onupgradeneeded = () => req.result.createObjectStore(STORE);
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => resolve(null);
			req.onblocked = () => resolve(null);
		} catch {
			resolve(null); // private mode / no IndexedDB: everything falls back to the url
		}
	});
	return dbPromise;
}

function tx(mode, fn) {
	return db().then(
		(d) =>
			new Promise((resolve) => {
				if (!d) return resolve(null);
				try {
					const t = d.transaction(STORE, mode);
					const out = fn(t.objectStore(STORE));
					t.oncomplete = () => resolve(out && "result" in out ? out.result : null);
					t.onerror = t.onabort = () => resolve(null);
				} catch {
					resolve(null);
				}
			}),
	);
}

// url -> object url of its thumbnail, for this session; null = could not be made
const live = new Map();
const pending = new Map();

export function cachedThumb(url) {
	return live.get(url) || null;
}

// The thumbnail's object url: from memory, then from the device, then made from the
// picture (one download). Resolves null when it cannot be had - the caller then uses
// the url itself.
export function thumbFor(url) {
	if (live.has(url)) return Promise.resolve(live.get(url));
	if (pending.has(url)) return pending.get(url);
	const p = (async () => {
		let stored = await tx("readonly", (s) => s.get(url));
		// a GIF stored before VERSION 2 holds a still first frame: make it again
		if (stored && !stored.v && looksGif(url)) stored = null;
		let blob = stored && stored.blob instanceof Blob ? stored.blob : null;
		if (!blob && !(stored && stored.kind === SKIP)) {
			const made = await makeThumb(url);
			if (made === SKIP) await tx("readwrite", (s) => s.put({ kind: SKIP, at: Date.now(), v: VERSION }, url));
			else if (made) {
				blob = made;
				await tx("readwrite", (s) => s.put({ blob, at: Date.now(), v: VERSION }, url));
			}
		}
		const out = blob ? URL.createObjectURL(blob) : null;
		live.set(url, out);
		pending.delete(url);
		return out;
	})().catch(() => {
		pending.delete(url);
		return null;
	});
	pending.set(url, p);
	return p;
}

// Drop a url's thumbnail - when the picture leaves the gallery.
export function forgetThumb(url) {
	const u = live.get(url);
	if (u) URL.revokeObjectURL(u);
	live.delete(url);
	return tx("readwrite", (s) => s.delete(url));
}

// Keep only these urls' thumbnails; anything else stored is from a picture that has
// since been removed.
export function pruneThumbs(keepUrls) {
	const keep = new Set(keepUrls);
	return tx("readwrite", (s) => {
		const req = s.openCursor();
		req.onsuccess = () => {
			const c = req.result;
			if (!c) return;
			if (!keep.has(c.key)) c.delete();
			c.continue();
		};
		return null;
	});
}

async function makeThumb(url) {
	let res;
	const stop = new AbortController();
	try {
		res = await fetch(url, { mode: "cors", credentials: "omit", signal: stop.signal });
	} catch {
		return null; // CORS refused, offline, or a dead host
	}
	if (!res.ok) return null;
	const len = Number(res.headers.get("content-length") || 0);
	if (len > MAX_SOURCE_BYTES) {
		stop.abort();
		return null;
	}
	const src = await res.blob().catch(() => null);
	if (!src || !/^image\//.test(src.type || "image/")) return null;
	if (src.type === "image/gif" || (!src.type && looksGif(url))) {
		if (await isAnimatedGif(src)) return src.size <= GIF_KEEP_BYTES ? src : SKIP;
	}
	let bmp;
	try {
		bmp = await createImageBitmap(src);
	} catch {
		return null; // not something this browser can decode
	}
	// cover a square cell: scale the short side to EDGE, crop nothing here (the tile's
	// object-fit does the cropping), so a tall picture keeps its middle
	const scale = Math.min(1, EDGE / Math.min(bmp.width, bmp.height));
	const w = Math.max(1, Math.round(bmp.width * scale));
	const h = Math.max(1, Math.round(bmp.height * scale));
	let out = null;
	try {
		if (typeof OffscreenCanvas !== "undefined") {
			const c = new OffscreenCanvas(w, h);
			c.getContext("2d").drawImage(bmp, 0, 0, w, h);
			out = await c.convertToBlob({ type: "image/webp", quality: QUALITY });
		} else {
			const c = document.createElement("canvas");
			c.width = w;
			c.height = h;
			c.getContext("2d").drawImage(bmp, 0, 0, w, h);
			out = await new Promise((r) => c.toBlob(r, "image/webp", QUALITY));
		}
	} catch {
		out = null;
	} finally {
		bmp.close?.();
	}
	// a browser without webp encoding hands back png, which can be bigger than the
	// picture itself - then the small original is the better thing to keep
	if (out && out.type !== "image/webp" && out.size > src.size) return src.size < 400_000 ? src : null;
	if (out && out.size > src.size) return src; // already tiny
	return out;
}

// More than one frame = it moves. Each frame of a GIF carries a graphic control block
// (21 F9 04); counting two of them is enough to know.
async function isAnimatedGif(blob) {
	let b;
	try {
		b = new Uint8Array(await blob.arrayBuffer());
	} catch {
		return false;
	}
	let frames = 0;
	for (let i = 0; i < b.length - 3; i++) {
		if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04) {
			if (++frames > 1) return true;
			i += 7;
		}
	}
	return false;
}
