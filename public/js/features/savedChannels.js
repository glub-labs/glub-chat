// The channels somebody wants to keep an eye on: a bookmark beside the channel's name on its
// users page, and a section of their own in messages, under the conversations. The list is this device's
// and nobody else's.
//
// Quiet on purpose. A public channel never adds to the count of unread messages; its row has
// a dot when something was said since you were last in there.

import { clipText, escapeHtml } from "../core/text.js";
import { fetchGeoPlace, placeLine } from "../core/places.js";
import { isGeohash } from "../nostr/geohash.js";
import { channelLabel } from "../channelkey.js";
import { t } from "../i18n/index.js";
import { icon } from "../ui/icons.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let app = null;
export function wireSavedChannels(fns) {
	app = fns;
}

const STORAGE_KEY = "glub_saved_channels";
const MAX = 100;
const ASK_AGAIN_MS = 60_000;
const AT_ONCE = 4;
const REDRAW_MS = 700;

const button = document.getElementById("usersSave");
const dmList = document.getElementById("dmList");

// [{ geo, at, place, last }]: `at` is when you last had it open, `last` the newest line we
// know of ({ ts, pk, who, text }), kept so the row still says something after a reload
let saved = load();
function load() {
	try {
		const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
		return list.filter((c) => c && typeof c.geo === "string" && c.geo).slice(0, MAX);
	} catch {
		return [];
	}
}
function store() {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
	} catch {
		/* out of room: it lasts until the tab closes */
	}
}
const find = (geo) => saved.find((c) => c.geo === geo);
const nowSec = () => Math.floor(Date.now() / 1000);

// --- the bookmark ---------------------------------------------------------------------------

export function syncSaveButton(geo) {
	const on = !!find(geo);
	button.dataset.geo = geo;
	button.setAttribute("aria-pressed", String(on));
	button.setAttribute("aria-label", t(on ? "saved.drop" : "saved.add"));
	button.title = button.getAttribute("aria-label");
}

button.addEventListener("click", () => {
	const { geo } = button.dataset;
	if (!geo) return;
	if (find(geo)) saved = saved.filter((c) => c.geo !== geo);
	else {
		saved = [{ geo, at: nowSec() }, ...saved].slice(0, MAX);
		learnLines();
		learnPlace(find(geo));
	}
	store();
	syncSaveButton(geo);
});

// --- the rows -------------------------------------------------------------------------------

// newest first as the page opens, and not again while it is open: a row must not move away
// from under a finger because somebody spoke in another channel
export function sortSaved() {
	learnLines();
	saved.sort((a, b) => (b.last?.ts || 0) - (a.last?.ts || 0));
}

function learnLines() {
	if (!saved.length) return;
	const lines = app.lastLines(new Set(saved.map((c) => c.geo)));
	let changed = false;
	for (const c of saved) {
		const line = lines.get(c.geo);
		if (c.last && app.isBlocked(c.last.pk)) delete c.last;
		if (!line || (c.last && c.last.ts > line.ts)) continue;
		if (c.last?.ts === line.ts && c.last.text === line.text) continue;
		c.last = line;
		changed = true;
	}
	if (changed) store();
}

const view = (c) => ({
	place: c.place || "",
	line: c.last ? `${app.isMe(c.last.pk) ? "→" : clipText(c.last.who, 12) + ":"} ${clipText(c.last.text, 40)}` : t("saved.quiet"),
	time: c.last ? app.ago(c.last.ts) : "",
	fresh: !!c.last && c.last.ts > (c.at || 0) && !app.isMe(c.last.pk) && c.geo !== app.here(),
});

export function savedRowsHtml() {
	if (!saved.length) return "";
	learnLines();
	return `<div class="usersBarrier savedHead">${escapeHtml(t("saved.title"))}</div>` + saved.map((c) => {
		const v = view(c);
		return `<div class="dmRow" data-saved="${escapeHtml(c.geo)}">${icon("bookmark")}<span class="dmRowMain">` +
			`<span class="dmRowName groupName savedName"><bdi dir="ltr">${escapeHtml(channelLabel(c.geo))}</bdi><bdi class="savedPlace">${escapeHtml(v.place)}</bdi></span>` +
			`<span class="dmRowPreview">${escapeHtml(v.line)}</span></span>` +
			`<span class="dmRowSide"><button type="button" class="dmRowDelete" data-saved-drop="${escapeHtml(c.geo)}">${escapeHtml(t("groups.remove"))}</button>` +
			`<span class="savedWhen"><span class="savedDot" role="img" aria-label="${escapeHtml(t("saved.fresh"))}"${v.fresh ? "" : " hidden"}></span>` +
			`<span class="dmRowTime">${escapeHtml(v.time)}</span></span></span></div>`;
	}).join("");
}

// the same rows with what is new written into them: a redraw in the middle of a tap loses it
let timer = 0;
function refreshSoon() {
	timer ||= setTimeout(() => {
		timer = 0;
		if (!app.listShown()) return;
		learnLines();
		for (const row of dmList.querySelectorAll("[data-saved]")) {
			const c = find(row.dataset.saved);
			if (!c) continue;
			const v = view(c);
			const put = (sel, text) => {
				const el = row.querySelector(sel);
				if (el.textContent !== text) el.textContent = text;
			};
			put(".savedPlace", v.place);
			put(".dmRowPreview", v.line);
			put(".dmRowTime", v.time);
			row.querySelector(".savedDot").hidden = !v.fresh;
		}
	}, REDRAW_MS);
}

// a line landed in `geo`
export function savedHeard(geo) {
	if (find(geo) && app.listShown()) refreshSoon();
}

// you have `geo` in front of you, or are just leaving it
export function savedSeen(geo) {
	const c = geo && find(geo);
	if (!c) return;
	learnLines();
	c.at = Math.max(nowSec(), c.last?.ts || 0);
	store();
	if (app.listShown()) refreshSoon(); // beside the chat, on a desktop
}
// a phone closes a tab without a word, so going to the background counts as leaving
document.addEventListener("visibilitychange", () => document.hidden && savedSeen(app?.here()));

async function learnPlace(c) {
	if (c.place || !isGeohash(c.geo)) return;
	const place = await fetchGeoPlace(c.geo);
	if (!place || !find(c.geo)) return;
	find(c.geo).place = placeLine(place, { short: true });
	store();
	refreshSoon();
}

// What was said in them while you were elsewhere, asked for as the page opens
const asked = new Map(); // geo -> when
export async function catchUpSaved() {
	const due = saved.filter((c) => Date.now() - (asked.get(c.geo) || 0) > ASK_AGAIN_MS);
	for (let i = 0; i < due.length && app.listShown(); i += AT_ONCE) {
		await Promise.all(due.slice(i, i + AT_ONCE).map(async (c) => {
			asked.set(c.geo, Date.now());
			await Promise.all([app.fetchLines(c.geo), learnPlace(c)]);
		}));
		refreshSoon();
	}
}

// a tap on any of those rows; true when it was one of ours
export function savedTap(e) {
	const el = e.target.closest("[data-saved-drop], [data-saved]");
	if (!el) return false;
	const { savedDrop, saved: geo } = el.dataset;
	if (savedDrop) {
		saved = saved.filter((c) => c.geo !== savedDrop);
		store();
		app.redraw();
	} else app.open(geo);
	return true;
}
