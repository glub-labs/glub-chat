// The on-device image check: is this picture safe to show unblurred?
//
// Runs in a worker so a scan never stutters the page. One model - Marqo's NSFW
// classifier, a 384px ViT-tiny exported to ONNX (Apache-2.0, 22.5 MB) - run by
// onnxruntime-web on WebAssembly. Both are fetched the first time a picture needs
// checking and kept in Cache Storage after that. Nothing about the picture leaves the
// device: the bytes are fetched from where the message points, exactly as the <img>
// on screen fetches them, and the verdict stays here.
//
// Messages in:  { type: "scan", id, url }
// Messages out: { type: "verdict", id, url, verdict: "safe" | "flagged" | "unknown", score }
//               { type: "status", status: "loading" | "ready" | "failed", error? }
//
// "unknown" is any picture this cannot judge - a host that does not allow it to be
// read (no CORS), too big, not decodable - and the page keeps those blurred.

const ORT_VERSION = "1.31.1";
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
const MODEL_URL = "https://huggingface.co/KanariKanaru/nsfw-image-detection-384-onnx/resolve/main/model.onnx";
const MODEL_BYTES = 22_450_633;
const CACHE_NAME = "glub-imagescan-v1";
const SIZE = 384;
const FLAG_AT = 0.5; // P(nsfw) at or above this keeps the picture blurred
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const FETCH_MS = 15000;

let sessionPromise = null;
let ort = null;

function post(msg) {
	self.postMessage(msg);
}

async function cachedModel() {
	let cache = null;
	try {
		cache = await caches.open(CACHE_NAME);
		const hit = await cache.match(MODEL_URL);
		if (hit) {
			const buf = await hit.arrayBuffer();
			if (buf.byteLength === MODEL_BYTES) return buf;
		}
	} catch {}
	const res = await fetch(MODEL_URL, { credentials: "omit" });
	if (!res.ok) throw new Error(`model http ${res.status}`);
	const buf = await res.arrayBuffer();
	if (buf.byteLength !== MODEL_BYTES) throw new Error("model size mismatch");
	try {
		await cache?.put(MODEL_URL, new Response(buf.slice(0), { headers: { "content-type": "application/octet-stream" } }));
	} catch {} // no room: it still runs, it just downloads again next time
	return buf;
}

function session() {
	if (sessionPromise) return sessionPromise;
	post({ type: "status", status: "loading" });
	sessionPromise = (async () => {
		ort = await import(`${ORT_BASE}ort.wasm.min.mjs`);
		ort.env.wasm.wasmPaths = ORT_BASE;
		ort.env.wasm.numThreads = 1; // threads need cross-origin isolation, which this page does not have
		const model = await cachedModel();
		const s = await ort.InferenceSession.create(model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
		post({ type: "status", status: "ready" });
		return s;
	})().catch((e) => {
		post({ type: "status", status: "failed", error: String(e?.message || e) });
		throw e;
	});
	return sessionPromise;
}

async function loadBitmap(url) {
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(), FETCH_MS);
	try {
		const res = await fetch(url, { mode: "cors", credentials: "omit", signal: ctl.signal });
		if (!res.ok) return null;
		const len = Number(res.headers.get("content-length") || 0);
		if (len > MAX_IMAGE_BYTES) return null;
		const blob = await res.blob();
		if (blob.size > MAX_IMAGE_BYTES) return null;
		// Decoded straight to the model's size where the browser can: a 12-megapixel
		// photo is ~48 MB as a full bitmap and ~0.6 MB at 384x384, and on a phone that
		// difference is the page staying up. Not every engine takes the resize options;
		// those decode whole and are scaled on the canvas as before.
		try {
			return await createImageBitmap(blob, { resizeWidth: SIZE, resizeHeight: SIZE, resizeQuality: "medium" });
		} catch {
			return await createImageBitmap(blob);
		}
	} catch {
		return null; // no CORS, gone, not an image: cannot judge it
	} finally {
		clearTimeout(timer);
	}
}

// RGB, NCHW, normalised the way the model was trained: (x/255 - 0.5) / 0.5
function pixels(bitmap) {
	const canvas = new OffscreenCanvas(SIZE, SIZE);
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(bitmap, 0, 0, SIZE, SIZE);
	const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data;
	const plane = SIZE * SIZE;
	const out = new Float32Array(3 * plane);
	for (let i = 0; i < plane; i++) {
		out[i] = rgba[i * 4] / 127.5 - 1;
		out[plane + i] = rgba[i * 4 + 1] / 127.5 - 1;
		out[2 * plane + i] = rgba[i * 4 + 2] / 127.5 - 1;
	}
	return out;
}

async function scan(url) {
	const bitmap = await loadBitmap(url);
	if (!bitmap) return { verdict: "unknown", score: null };
	try {
		const s = await session();
		const input = new ort.Tensor("float32", pixels(bitmap), [1, 3, SIZE, SIZE]);
		const out = await s.run({ [s.inputNames[0]]: input });
		const logits = (out.logits || Object.values(out)[0]).data;
		// class order from the model's config: [NSFW, SFW]
		const m = Math.max(logits[0], logits[1]);
		const a = Math.exp(logits[0] - m);
		const b = Math.exp(logits[1] - m);
		const score = a / (a + b);
		return { verdict: score >= FLAG_AT ? "flagged" : "safe", score };
	} finally {
		bitmap.close?.();
	}
}

// one at a time: a phone scanning several pictures at once only makes each slower
let chain = Promise.resolve();
self.onmessage = (e) => {
	const msg = e.data || {};
	if (msg.type !== "scan" || typeof msg.url !== "string") return;
	chain = chain.then(async () => {
		let r;
		try {
			r = await scan(msg.url);
		} catch (err) {
			r = { verdict: "unknown", score: null, error: String(err?.message || err) };
		}
		post({ type: "verdict", id: msg.id, url: msg.url, ...r });
	});
};
