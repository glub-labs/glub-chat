// On-device translation, in its own thread. See localtranslate.js for the why and the
// routing; this file only loads models and runs them.
//
// transformers.js (Hugging Face's in-browser runtime, ONNX on WebAssembly) comes from
// jsDelivr, and the models from huggingface.co. Both are fetched by the first
// translation a reader agrees to (see translateConsent in app.js), then kept in the
// browser's cache - nothing here is downloaded by a page load.
//
// A worker, not the page: a model run takes the CPU for hundreds of milliseconds at a
// time, and doing that on the main thread would freeze scrolling and typing while it
// thinks.

import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js";

env.allowLocalModels = false; // never ask our own server for model files
env.useBrowserCache = true; // Cache Storage "transformers-cache": one download per model
// One thread. The threaded runtime keeps a heap per worker thread, and on a phone the
// difference is the difference between translating and the OS killing the page.
if (env.backends?.onnx?.wasm) env.backends.onnx.wasm.numThreads = 1;

// ONE model in memory at a time. A loaded model is ~250 MB once the runtime has it,
// and iOS kills a page that holds two of those - "a problem repeatedly occurred",
// over and over, because auto-translate started again on every relaunch. A pivot
// (anything -> english -> your language) now loads, runs and frees each step in
// turn: slower on the first message of a pair, and a page that stays alive.
const MAX_LOADED = 1;
const loaded = new Map(); // model id -> Promise<pipeline>, in least-recent-first order

function load(model, id) {
	if (loaded.has(model)) {
		const p = loaded.get(model);
		loaded.delete(model);
		loaded.set(model, p);
		return p;
	}
	const p = pipeline("translation", model, {
		dtype: "q8", // the *_quantized.onnx files: ~110 MB a pair instead of ~400
		device: "wasm",
		// Lower peak memory while the model loads, which is when iOS kills the tab: no
		// load-time graph optimisation (which builds extra copies of the weights), and no
		// memory arena or pre-planned buffers (which keep their high-water mark for the
		// session's life). Measured: about 15% less at the peak, and translations no
		// slower to notice.
		session_options: { graphOptimizationLevel: "disabled", enableCpuMemArena: false, enableMemPattern: false },
		progress_callback: (e) => {
			if (e && e.status === "progress" && e.file) {
				self.postMessage({ type: "progress", id, model, file: e.file, loaded: e.loaded || 0, total: e.total || 0 });
			}
		},
	});
	loaded.set(model, p);
	p.catch(() => loaded.delete(model)); // a failed load is retried next time, not cached
	while (loaded.size > MAX_LOADED) {
		const [oldest, old] = loaded.entries().next().value;
		loaded.delete(oldest);
		old.then((pipe) => pipe.dispose?.()).catch(() => {});
	}
	return p;
}

// { id, steps: [{ model, prefix }], lines: [string] } -> { type: "done", id, lines }
//
// Line by line, so a multi-line message keeps its shape and no single input runs past
// what the model can take (Marian models read ~512 tokens). Each step's output is the
// next step's input: [mul-en, en-ru] is "anything to english, then to russian".
self.onmessage = async ({ data }) => {
	const { id, steps, lines } = data || {};
	try {
		let cur = lines;
		for (const step of steps) {
			const pipe = await load(step.model, id);
			const todo = cur.map((l, i) => [l, i]).filter(([l]) => l.trim());
			if (todo.length) {
				const out = await pipe(
					todo.map(([l]) => (step.prefix || "") + l),
					{ max_new_tokens: 512 },
				);
				const next = cur.slice();
				todo.forEach(([, i], k) => (next[i] = String(out[k]?.translation_text ?? "")));
				cur = next;
			}
		}
		self.postMessage({ type: "done", id, lines: cur });
	} catch (e) {
		self.postMessage({ type: "error", id, error: String(e?.message || e) });
	}
};
