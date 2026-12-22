// Translating a line: on this device or on the server, asking before the first download,
// and auto-translating what comes into view.

import { detectForeign, translateOnDevice } from "../localtranslate.js";
import { preferredContentLanguage, t } from "../i18n/index.js";
import { API_BASE } from "../core/config.js";
import { terminal } from "../ui/dom.js";
import { entries } from "../core/state.js";
import { focusedGeo, focusedGuild, liveSource } from "../core/session.js";
import { autoScroll } from "../core/view.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let appendSystem, entryVisible, rerenderEntryEl, scheduleStick;
export function wireTranslate(app) {
	({ appendSystem, entryVisible, rerenderEntryEl, scheduleStick } = app);
}

const translateGate = document.getElementById("translateGate");
export const translateNo = document.getElementById("translateNo");
export const localTranslateToggle = document.getElementById("localTranslateToggle");
const autoTranslateToggle = document.getElementById("autoTranslateToggle");

// --- translation: on this device, always (see localtranslate.js) -------------------
//
// There is no server path. Opus-MT models are downloaded from Hugging Face the first
// time a reader translates something and run in a worker; the text never leaves the
// device. Offered wherever a module worker can run, which is every current browser.
// --- the crash guard -----------------------------------------------------------------
//
// A model run that takes the page down with it (out of memory - iOS is strict about
// it) leaves no error to catch; the next thing that runs is a fresh page. So every
// on-device run is bracketed by a marker in storage: set before, cleared after. A page
// that starts and finds the marker still there knows the last one died translating,
// and switches auto-translate off before it can start again - otherwise one bad model
// load is a crash loop, because auto-translate resumes on every launch.
const STORAGE_TRANSLATE_INFLIGHT_KEY = "glub_translate_inflight";
export let translateCrashed = false;
try {
	const at = Number(localStorage.getItem(STORAGE_TRANSLATE_INFLIGHT_KEY));
	if (at && Date.now() - at < 30 * 60_000) {
		translateCrashed = true;
		localStorage.setItem("glub_autotranslate", "false");
	}
	localStorage.removeItem(STORAGE_TRANSLATE_INFLIGHT_KEY);
} catch {}

async function guardedTranslate(text, target, onProgress) {
	try {
		localStorage.setItem(STORAGE_TRANSLATE_INFLIGHT_KEY, String(Date.now()));
	} catch {}
	try {
		return await translateOnDevice(text, target, onProgress);
	} finally {
		try {
			localStorage.removeItem(STORAGE_TRANSLATE_INFLIGHT_KEY);
		} catch {}
	}
}

// --- where translation runs: this device, or the server ------------------------------
//
// "on-device translation" in settings, ON by default: Opus-MT in a worker (see
// localtranslate.js), and the text never leaves the phone. Off sends the text to the
// assist api's /api/translate, which passes it to DeepL - lighter on the phone (no
// model to download or hold in memory), at the price of the text leaving it.
//
// Neither falls back to the other. Someone who left it on did so to keep their
// messages on their phone, and quietly sending one out the moment the local path could
// not manage it would betray exactly that; someone who switched it off asked not to
// download a model.
const STORAGE_LOCAL_TRANSLATE_KEY = "glub_local_translate";

export function getLocalTranslateEnabled() {
	try {
		return localStorage.getItem(STORAGE_LOCAL_TRANSLATE_KEY) !== "false"; // on unless switched off
	} catch {
		return true;
	}
}

export function setLocalTranslateEnabled(on) {
	try {
		localStorage.setItem(STORAGE_LOCAL_TRANSLATE_KEY, on ? "true" : "false");
	} catch {}
}

// "translate" is offered when something can do it: the device, or the server - which
// needs server assist, since with assist off this client does not talk to our api at
// all. Decided per tap, so flipping either setting takes effect at once.
export function translateAvailable() {
	if (getLocalTranslateEnabled()) return typeof Worker !== "undefined";
	return liveSource === "assist";
}

// The first translation downloads ~130 MB (more for a reader of a language other than
// english), so it is asked once rather than started by a tap that looked like it would
// be instant. Remembered after a yes; a no simply does not translate.
export const STORAGE_TRANSLATE_OK_KEY = "glub_translate_ok";

// the download question, on its own panel (#translateGate). [EXIT] answers no; the
// second button is "use translation api" (assist on) or "not now" (assist off). A second
// ask while one is showing shares its answer.
let translateAsk = null;
function askTranslateDownload() {
	if (translateAsk) return translateAsk.promise;
	let resolve;
	const promise = new Promise((r) => (resolve = r));
	translateAsk = { promise, resolve };
	// The second button is the OTHER way to translate when the server can do it (assist
	// on): "use translation api" switches on-device off and goes to the server instead.
	// With assist off there is no server to go to, and it is a plain "not now".
	const serverCan = liveSource === "assist";
	translateNo.dataset.answer = serverCan ? "server" : "no";
	translateNo.textContent = t(serverCan ? "translate.first_api" : "translate.first_no");
	translateGate.classList.add("show");
	return promise;
}

// -> true (download), false (no), or "server" (use the api instead)
export function settleTranslateDownload(yes) {
	translateGate.classList.remove("show");
	const ask = translateAsk;
	translateAsk = null;
	ask?.resolve(yes);
}

// true: download and translate here. false: no. "server": the reader chose the api -
// on-device is switched off (as the settings toggle does) and this and every later
// translation goes to the server.
async function translateConsent() {
	try {
		if (localStorage.getItem(STORAGE_TRANSLATE_OK_KEY) === "true") return true;
	} catch {}
	const yes = await askTranslateDownload();
	if (yes === "server") {
		setLocalTranslateEnabled(false);
		if (localTranslateToggle) localTranslateToggle.checked = false;
		return "server";
	}
	if (yes) {
		try {
			localStorage.setItem(STORAGE_TRANSLATE_OK_KEY, "true");
		} catch {}
	}
	return yes;
}

// One translation. Both callers (chat/dm/live, and notes) go through here.
//
// -> { ok, text, detected } | { ok: false, status: "same" | "unsupported" | "failed" |
//    "declined" }
export async function translateText(text, { onProgress, cache = true } = {}) {
	const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
	if (!getLocalTranslateEnabled()) return translateOnServer(text, { cache, norm });
	const consent = await translateConsent();
	if (consent === "server") return translateOnServer(text, { cache, norm });
	if (!consent) return { ok: false, status: "declined" };
	try {
		const out = await guardedTranslate(text, preferredContentLanguage(), onProgress);
		if (out.same) return { ok: false, status: "same" };
		if (out.unsupported) return { ok: false, status: "unsupported" };
		// strip everything but letters/numbers so punctuation or spacing tweaks don't
		// count as a "different" translation
		if (!out.text || norm(out.text) === norm(text)) return { ok: false, status: "same" };
		return { ok: true, text: out.text, detected: out.detected || "" };
	} catch (e) {
		console.warn("[translate] on-device failed:", e);
		return { ok: false, status: "failed" };
	}
}

// the server path (on-device switched off): the assist api, which asks DeepL
async function translateOnServer(text, { cache, norm }) {
	try {
		const res = await fetch(`${API_BASE}/api/translate`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			// target the language the user reads (browser preference / manual
			// override), not the ui locale - translation supports far more
			// languages than we have ui dictionaries for.
			body: JSON.stringify({ text, target: preferredContentLanguage(), cache }),
		});
		const data = await res.json().catch(() => ({}));
		if (res.ok && data.ok && data.text) {
			// strip everything but letters/numbers so punctuation or spacing tweaks
			// don't count as a "different" translation
			if (norm(data.text) === norm(text)) return { ok: false, status: "same" };
			return { ok: true, text: data.text, detected: data.detected || "" };
		}
		// 503 = provider not configured; anything else = a transient failure
		return { ok: false, status: res.status === 503 ? "unavailable" : "failed" };
	} catch {
		return { ok: false, status: "failed" };
	}
}

// --- auto-translate ---------------------------------------------------------------
//
// With "auto-translate" on, other people's messages that are not in your language are
// translated on-device and shown under the message the same way a tapped translation
// is (tap translate to hide one).
//
// A model run is the most expensive thing this page does, so the rules are strict:
//
// - only inside a channel (a geohash or a guild). The global feed is every room at
//   once, scrolling faster than any phone translates, so nothing is translated there.
// - only lines actually ON SCREEN, the same way chat effects only run on visible rows.
//   An IntersectionObserver (no margin) keeps the set; history you haven't scrolled up
//   to is never touched, and a line scrolled away before its turn is skipped (and can
//   be picked up again if you come back to it).
// - newest first, every time: each batch is chosen afresh from what is on screen, so
//   the bottom of the log goes first and the oldest goes last.
// - a small batch (AUTO_TRANSLATE_BATCH), run one at a time; the next batch is only
//   chosen once this one has finished.
//
// Quietly: an auto-translation that fails, or a message it decides is already yours,
// prints nothing - a system line per message would bury the feed.
//
// ON BY DEFAULT, but the model download still needs a yes. Nobody is asked until a
// message on screen actually looks foreign: then the download prompt comes up once,
// and a no switches auto-translate off (and says where to turn it back on), so a
// reader who only ever sees their own language is never asked at all.
// AUTO-TRANSLATE IS SWITCHED OFF FOR EVERYONE for now: running the model on whatever
// scrolls past used too much memory on phones. The code stays (dormant) until it is
// reworked; with this false nothing below ever runs - no rows are watched, no model is
// loaded - whatever a reader had stored, and the settings row is commented out in
// index.html. Tapped translations ("translate" in the message popup) are unaffected.
export const AUTO_TRANSLATE_ENABLED = false;

const STORAGE_AUTOTRANSLATE_KEY = "glub_autotranslate";
const AUTO_TRANSLATE_BATCH = 4;
// how long the screen has to sit still before a batch is chosen: a fling through
// history shouldn't queue the lines it flew past
const AUTO_TRANSLATE_SETTLE_MS = 350;
const lineEntry = new WeakMap(); // rendered row -> its entry
const translateInView = new Set(); // rendered rows on screen right now (auto-translate on only)
let autoTranslating = false;
let autoTranslateTimer = 0;
let autoConsentAsked = false; // the download prompt, at most once a session

const translateObserver =
	AUTO_TRANSLATE_ENABLED && typeof IntersectionObserver === "function"
		? new IntersectionObserver(
				(obs) => {
					for (const o of obs) {
						if (o.isIntersecting) translateInView.add(o.target);
						else translateInView.delete(o.target);
					}
					scheduleAutoTranslate();
				},
				{ root: terminal },
			)
		: null;

function getAutoTranslate() {
	if (!AUTO_TRANSLATE_ENABLED) return false;
	/*
	try {
		return localStorage.getItem(STORAGE_AUTOTRANSLATE_KEY) !== "false"; // on unless switched off
	} catch {
		return false;
	}
	*/
	try {
		return localStorage.getItem(STORAGE_AUTOTRANSLATE_KEY) === "true"; // off unless switched on
	} catch {
		return false;
	}
}

function setAutoTranslate(on) {
	localStorage.setItem(STORAGE_AUTOTRANSLATE_KEY, on ? "true" : "false");
}

function translateConsented() {
	try {
		return localStorage.getItem(STORAGE_TRANSLATE_OK_KEY) === "true";
	} catch {
		return false;
	}
}

function autoTranslateText(entry) {
	return entry.reply ? entry.reply.body : entry.text;
}

function autoTranslateActive() {
	return (
		(!!focusedGeo || !!focusedGuild) &&
		getAutoTranslate() &&
		(translateConsented() || !autoConsentAsked) &&
		translateAvailable()
	);
}

// rows are watched only while the setting is on, so with it off this costs nothing
export function watchTranslateLine(el, entry) {
	if (entry) lineEntry.set(el, entry);
	if (translateObserver && getAutoTranslate()) translateObserver.observe(el);
}

export function unwatchTranslateLine(el) {
	translateInView.delete(el);
	if (translateObserver) translateObserver.unobserve(el);
}

// switched on: start watching what is already drawn (the observer reports what is on
// screen straight away, which schedules the first batch)
function startAutoTranslate() {
	if (!translateObserver) return;
	for (const e of entries) if (e.el) watchTranslateLine(e.el, e);
}

function stopAutoTranslate() {
	clearTimeout(autoTranslateTimer);
	if (translateObserver) translateObserver.disconnect();
	translateInView.clear();
}

function autoTranslateCandidate(entry) {
	if (!entry || entry.system || entry.mine || entry.action || entry.autoTried || entry.translation) return false;
	if (!entry.el || !translateInView.has(entry.el) || !entryVisible(entry)) return false;
	const text = autoTranslateText(entry);
	return !!text && /\p{L}/u.test(text);
}

function scheduleAutoTranslate() {
	if (autoTranslating) return; // the running batch re-checks when it finishes
	clearTimeout(autoTranslateTimer);
	if (!translateInView.size || !autoTranslateActive()) return;
	autoTranslateTimer = setTimeout(pumpAutoTranslate, AUTO_TRANSLATE_SETTLE_MS);
}

// the on-screen candidates, newest first, at most one batch of them
function pickAutoTranslateBatch() {
	const out = [];
	for (const el of translateInView) {
		const entry = lineEntry.get(el);
		if (autoTranslateCandidate(entry)) out.push(entry);
	}
	out.sort((a, b) => b.ts - a.ts || entries.indexOf(b) - entries.indexOf(a));
	return out.slice(0, AUTO_TRANSLATE_BATCH);
}

async function pumpAutoTranslate() {
	if (autoTranslating) return;
	autoTranslating = true;
	const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
	try {
		let batch;
		while (autoTranslateActive() && (batch = pickAutoTranslateBatch()).length) {
			for (const entry of batch) {
				if (!autoTranslateActive()) break; // switched off, or left the channel
				// scrolled away, gone, or tapped while waiting: leave it for later
				if (!entries.includes(entry) || !autoTranslateCandidate(entry)) continue;
				entry.autoTried = true;
				const text = autoTranslateText(entry);
				try {
					const target = preferredContentLanguage();
					const seen = await detectForeign(text, target);
					if (!seen.foreign) continue;
					if (!translateConsented()) {
						// the first foreign line this reader has met: ask for the download now
						autoConsentAsked = true;
						// (anything but a download: "server" switched on-device off, so the
						// on-device loop has nothing left to do either)
						if ((await translateConsent()) !== true) {
							entry.autoTried = false; // still tappable, and tried again if switched back on
							setAutoTranslate(false);
							if (autoTranslateToggle) autoTranslateToggle.checked = false;
							stopAutoTranslate();
							appendSystem(t("translate.auto_off"));
							return;
						}
					}
					const out = await guardedTranslate(text, target);
					if (!out.text || norm(out.text) === norm(text) || entry.translation) continue;
					entry.translation = { text: out.text, detected: out.detected || seen.lang };
					rerenderEntryEl(entry);
					if (autoScroll) scheduleStick(); // the line grew; stay at the bottom if there
				} catch (e) {
					console.warn("[autotranslate]", e);
				}
			}
		}
	} finally {
		autoTranslating = false;
	}
}

// the system line for a translation that did not happen
export function translateFailNotice(status) {
	if (status === "declined") return; // they said no to the download; nothing to report
	appendSystem(t(status === "same" ? "translate.same" : status === "unsupported" ? "translate.unsupported" : status === "unavailable" ? "translate.unavailable" : "translate.failed"));
}
