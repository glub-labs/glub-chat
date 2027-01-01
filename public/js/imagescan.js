// The page's side of the on-device image check (see imagescan.worker.js).
//
// verdictFor(url)  "safe" | "flagged" | "unknown" | "" (not checked yet)
// requestScan(url) ask for a verdict; repeats are free
// onVerdict(fn)    fn(url, verdict) whenever one lands
//
// Verdicts are kept (localStorage, newest few thousand), so a picture is judged once
// per device, not once per page load. The worker is made the first time anything is
// asked of it; if it cannot run here at all, every request answers "unknown" and the
// page keeps today's tap-to-reveal.

import { isOffDisk } from "./core/dm-ephemeral.js";

const STORE_KEY = "glub_imagescan_v1";
const ENABLED_KEY = "glub_imagescan"; // "false" = off on this device (settings, or the crash guard)
const INFLIGHT_KEY = "glub_imagescan_inflight";
const IDLE_MS = 60_000; // nothing to check for this long: the worker goes, and its memory with it
const STORE_MAX = 3000;
const verdicts = new Map(); // url -> verdict
const asked = new Set(); // in flight
const listeners = new Set();
let worker = null;
let broken = false;
let saveTimer = null;
let seq = 0;

// --- the crash guard (the same as translation's, in app.js) -------------------------
//
// Running out of memory takes the page down with no error to catch - iOS is strict
// about it. So while anything is being checked a marker sits in storage, cleared when
// the queue empties. A launch that finds it knows the last page died mid-check and
// switches the check off on this device, before it can start again: picture checks
// run by themselves, so one crash would otherwise be a crash on every launch.
export let scannerCrashed = false;
try {
	const at = Number(localStorage.getItem(INFLIGHT_KEY));
	if (at && Date.now() - at < 30 * 60_000) {
		scannerCrashed = true;
		localStorage.setItem(ENABLED_KEY, "false");
	}
	localStorage.removeItem(INFLIGHT_KEY);
} catch {}

export function scannerEnabled() {
	try {
		return localStorage.getItem(ENABLED_KEY) !== "false";
	} catch {
		return true;
	}
}

export function setScannerEnabled(on) {
	try {
		localStorage.setItem(ENABLED_KEY, on ? "true" : "false");
	} catch {}
	if (!on) stopWorker();
}

function markBusy(busy) {
	try {
		if (busy) localStorage.setItem(INFLIGHT_KEY, String(Date.now()));
		else localStorage.removeItem(INFLIGHT_KEY);
	} catch {}
}

let idleTimer = null;
function stopWorker() {
	clearTimeout(idleTimer);
	try {
		worker?.terminate();
	} catch {}
	worker = null;
	// stopped, not judged: they read "unknown" for now but are asked again next time
	for (const url of [...asked]) settle(url, "unknown", { keep: false });
}

try {
	const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "[]");
	if (Array.isArray(raw)) for (const [u, v] of raw) if (typeof u === "string" && (v === "safe" || v === "flagged")) verdicts.set(u, v);
} catch {}

export function saveVerdicts() {
	clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		// only the two real answers are kept: "unknown" may change (a host adds CORS)
		const keep = [...verdicts].filter(([u, v]) => (v === "safe" || v === "flagged") && !isOffDisk(u) && !u.startsWith("blob:")).slice(-STORE_MAX);
		try {
			localStorage.setItem(STORE_KEY, JSON.stringify(keep));
		} catch {}
	}, 1000);
}

function settle(url, verdict, { keep = true } = {}) {
	asked.delete(url);
	if (!asked.size) {
		markBusy(false);
		clearTimeout(idleTimer);
		idleTimer = setTimeout(stopWorker, IDLE_MS); // give the memory back (it matters on a phone)
	}
	if (keep) {
		verdicts.delete(url); // re-inserted at the end: the store keeps the newest
		verdicts.set(url, verdict);
		saveVerdicts();
	}
	for (const fn of listeners) {
		try {
			fn(url, verdict);
		} catch {}
	}
}

function ensureWorker() {
	if (worker || broken) return worker;
	try {
		worker = new Worker(new URL("./imagescan.worker.js", import.meta.url), { type: "module" });
	} catch {
		broken = true;
		return null;
	}
	worker.onmessage = (e) => {
		const m = e.data || {};
		if (m.type === "verdict") settle(m.url, m.verdict);
		else if (m.type === "status" && m.status === "failed") fail();
	};
	worker.onerror = () => fail();
	return worker;
}

// the scanner cannot run on this device: everything waiting is "unknown" (blurred)
function fail() {
	broken = true;
	try {
		worker?.terminate();
	} catch {}
	worker = null;
	for (const url of [...asked]) settle(url, "unknown");
}

export function verdictFor(url) {
	// a test can decide verdicts without a model (window.GLUB_SCAN_FORCE = { url: verdict })
	const forced = typeof window !== "undefined" && window.GLUB_SCAN_FORCE?.[url];
	if (forced) return forced;
	return verdicts.get(url) || "";
}

// --- held while a stream plays ------------------------------------------------------
// A live stream is the heaviest thing the page does; the model on top of it is what
// stalls a phone (and takes the stream's sound with it). While one plays, checks wait
// here and the worker is ended to give its memory back; they go out when it stops.
let paused = false;
const held = new Set();
export function setScanPaused(on) {
	paused = !!on;
	if (paused) {
		if (!asked.size) stopWorker();
		return;
	}
	const waiting = [...held];
	held.clear();
	for (const url of waiting) requestScan(url);
}

export function requestScan(url) {
	if (!url || !scannerEnabled() || verdictFor(url) || asked.has(url)) return;
	if (paused) {
		held.add(url);
		return;
	}
	clearTimeout(idleTimer);
	asked.add(url);
	markBusy(true);
	const w = ensureWorker();
	if (!w) return settle(url, "unknown");
	w.postMessage({ type: "scan", id: ++seq, url });
}

export function onVerdict(fn) {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

export function scannerBroken() {
	return broken;
}
