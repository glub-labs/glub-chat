// Every post with a place on it that this device has seen, kept for the map.
//
// The map used to know only what its own sweep of the view had just been handed, so a
// post read on somebody's page (or your own) was nowhere on the globe. Now whatever brings
// a post in - a place's sheet, a page, a feed, a search, a quote - leaves a copy here, and
// here is what the map pins. Kept in IndexedDB: it outgrows localStorage.
//
// Only posts that have been verified come in (see insert in notes.js and noteFromEvent in
// authorNotes.js). Who is blocked, and what has been withdrawn, is the reader's business
// and asked when they are drawn.

import { isTagSpam } from "../nostr/spam.js";

const DB_NAME = "glub-map";
const NOTES = "notes";
const THUMBS = "thumbs";
// Set while the database holds something of this visit's storage. Clearing the site's
// storage (the triple tap) takes it away, and a database without it is emptied, not read.
const STAMP_KEY = "glub_map_v1";
const MAX_NOTES = 3000; // other people's; your own are never dropped to make room
const MAX_THUMBS = 800;
const MAX_CHARS = 16_000; // a longer post is pinned, but not kept for the next visit
const PLACE = /^[0-9b-hjkmnp-z]{1,12}$/;

const held = new Map(); // id -> note
let stopped = false;
let stamped = false;
const listeners = new Set();
const pending = new Map(); // id -> note to write, or null to delete
let saveTimer = null;

export const onGeoNotes = (fn) => listeners.add(fn);
const changed = () => listeners.forEach((fn) => fn());

let dbPromise = null;
function db() {
	dbPromise ||= new Promise((resolve) => {
		try {
			const req = indexedDB.open(DB_NAME, 1);
			req.onupgradeneeded = () => {
				req.result.createObjectStore(NOTES, { keyPath: "id" });
				req.result.createObjectStore(THUMBS, { keyPath: "url" });
			};
			req.onsuccess = () => {
				req.result.onversionchange = () => req.result.close();
				resolve(req.result);
			};
			req.onerror = req.onblocked = () => resolve(null);
		} catch {
			resolve(null); // no IndexedDB here: the map still has this visit's
		}
	}).then(async (d) => {
		if (!d) return null;
		let known = false;
		try {
			known = !!localStorage.getItem(STAMP_KEY);
		} catch {}
		if (!known) await run(d, [NOTES, THUMBS], "readwrite", (t) => (t.objectStore(NOTES).clear(), t.objectStore(THUMBS).clear()));
		return d;
	});
	return dbPromise;
}

function run(d, stores, mode, fn) {
	return new Promise((resolve) => {
		if (!d) return resolve(null);
		try {
			const t = d.transaction(stores, mode);
			const req = fn(t);
			t.oncomplete = () => resolve(req?.result ?? null);
			t.onerror = t.onabort = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
}

function stamp() {
	if (stamped) return;
	try {
		localStorage.setItem(STAMP_KEY, "1");
		stamped = true;
	} catch {}
}

// the most exact place a post names: some apps tag one post at every size of cell
function placeOf(note) {
	let best = String(note.geohash || "").toLowerCase();
	for (const t of note.raw?.tags || []) {
		if (!Array.isArray(t) || String(t[0]).toLowerCase() !== "g") continue;
		const g = String(t[1] || "").trim().toLowerCase();
		if (PLACE.test(g) && g.length > best.length && g.startsWith(best)) best = g;
	}
	return PLACE.test(best) ? best : "";
}

const lapsed = (n) => !!n.expiresAt && n.expiresAt <= Date.now() / 1000;

const gone = new Set(); // withdrawn this visit: a server that has not heard yet may still offer it
// whether there is any use in handing this one over: one kept without its signed event
// (they used to be) is wanted again, for that
export const wantsGeoNote = (id) => !stopped && !held.get(id)?.raw && !gone.has(id);

export function holdGeoNote(note) {
	if (stopped || !note?.id || gone.has(note.id)) return;
	const geohash = placeOf(note);
	if (!geohash || lapsed(note)) return;
	const have = held.get(note.id);
	// a second copy only matters when the first was kept without its signed event
	if (have && (have.raw || !note.raw) && (have.own || !note.mine)) return;
	if (!note.mine && isTagSpam(note.raw || note)) return;
	const { relay, mine, ...rec } = note; // where it came from is not kept
	rec.raw ||= have?.raw; // the signed event is: it is what the popup's json shows
	rec.geohash = geohash;
	rec.own = !!mine || !!have?.own;
	held.set(note.id, rec);
	pending.set(note.id, rec);
	saveSoon();
	changed();
}

// `by`: only if this is who wrote it - anybody can sign a deletion
export function dropGeoNote(id, by = "") {
	const n = held.get(id);
	if (by && n && String(n.pubkey).toLowerCase() !== String(by).toLowerCase()) return;
	if (by && !n) {
		if (!loaded) early.push([id, by]); // it may be among the ones still to be read
		return;
	}
	if (n && !lapsed(n)) gone.add(id);
	held.delete(id);
	pending.set(id, null);
	saveSoon();
	if (n) changed();
}

export function geoNotes() {
	for (const n of held.values()) if (lapsed(n)) dropGeoNote(n.id);
	return [...held.values()];
}

let loading = null;
let loaded = false;
const early = []; // deletions that came before what was kept had been read
export function loadGeoNotes() {
	loading ||= db()
		.then((d) => run(d, [NOTES], "readonly", (t) => t.objectStore(NOTES).getAll()))
		.then((rows) => {
			if (stopped) return;
			for (const n of rows || []) if (n?.id && !held.has(n.id) && !pending.has(n.id) && PLACE.test(n.geohash)) held.set(n.id, n);
			loaded = true;
			for (const [id, by] of early.splice(0)) dropGeoNote(id, by);
			trim();
			changed();
		});
	return loading;
}

// Past the limit the oldest go: words before pictures, and never your own.
function trim() {
	const others = [...held.values()].filter((n) => !n.own);
	if (others.length <= MAX_NOTES) return;
	const worth = (n) => (n.media?.length || n.playable?.video?.length || /\.(jpe?g|png|webp|gif|mp4|mov|webm)\b/i.test(n.content) ? 1 : 0);
	others.sort((a, b) => worth(a) - worth(b) || a.createdAt - b.createdAt);
	for (const n of others.slice(0, others.length - MAX_NOTES)) {
		held.delete(n.id);
		pending.set(n.id, null);
	}
	saveSoon();
}

function saveSoon() {
	saveTimer ||= setTimeout(save, 1200);
}
async function save() {
	clearTimeout(saveTimer);
	saveTimer = null;
	if (stopped || !pending.size) return;
	await loadGeoNotes(); // the limit counts what was kept before, too
	const d = await db();
	if (stopped) return;
	trim();
	const rows = [...pending];
	pending.clear();
	clearTimeout(saveTimer);
	saveTimer = null;
	stamp();
	await run(d, [NOTES], "readwrite", (t) => {
		const s = t.objectStore(NOTES);
		for (const [id, n] of rows) {
			if (!n) s.delete(id);
			else if (String(n.content || "").length <= MAX_CHARS) s.put(n);
		}
	});
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => document.hidden && save());

// --- the little pictures on the pins --------------------------------------------------

export async function keptThumb(url) {
	return (await run(await db(), [THUMBS], "readonly", (t) => t.objectStore(THUMBS).get(url)))?.blob || null;
}

export async function keepThumb(url, blob) {
	const d = await db();
	if (stopped) return;
	stamp();
	await run(d, [THUMBS], "readwrite", (t) => {
		const s = t.objectStore(THUMBS);
		s.put({ url, blob, at: Date.now() });
		const n = s.count();
		n.onsuccess = () => {
			if (n.result <= MAX_THUMBS) return;
			const all = s.getAll();
			all.onsuccess = () => {
				for (const r of all.result.sort((a, b) => a.at - b.at).slice(0, n.result - MAX_THUMBS + 100)) s.delete(r.url);
			};
		};
	});
}

// Everything goes, and nothing held in memory may be written back.
export function wipeGeoNotes() {
	stopped = true;
	clearTimeout(saveTimer);
	held.clear();
	pending.clear();
	dbPromise?.then((d) => d?.close());
	try {
		indexedDB.deleteDatabase(DB_NAME);
	} catch {}
}
