// The saved gallery: what is kept on this device, and adding to it or taking away.

import { forgetThumb } from "../thumbs.js";
import { stripFormat } from "../format.js";
import { API_BASE } from "./config.js";

// --- the gallery -----------------------------------------------------------------
// A private, local list of things you've kept so they can be re-sent without being
// re-made. Two kinds live in it:
//
//   image  a url. Only the url is stored - the bytes stay on whatever host already
//          serves them, which is what makes this cheap enough for localStorage and
//          why it's a favourites list rather than an album.
//   text   the message itself, verbatim. Ascii art is the case that asked for it,
//          but nothing about it is art-specific: a snippet, a prompt, a command you
//          retype often are all the same thing to a clipboard that survives reloads.
//
// Nothing here leaves the device until you pick something.
const STORAGE_GALLERY_KEY = "glub_gallery_v2";
const STORAGE_GALLERY_KEY_V1 = "glub_gallery_v1"; // urls only, read once and carried over
const GALLERY_MAX = 60;
// Text is stored in full, unlike an image, so it's the one kind that can actually
// fill localStorage. Long enough for the ascii art and the pasted script this is
// for; short enough that sixty of them are still a rounding error against quota.
const GALLERY_TEXT_MAX = 4000;

// storage -> item, or null for anything unrecognized. A bare string is a v1 entry,
// which could only ever be an image url.
function normalizeGalleryItem(raw) {
	if (typeof raw === "string") return /^https?:\/\//i.test(raw) ? { kind: "image", url: raw } : null;
	if (!raw || typeof raw !== "object") return null;
	if (raw.kind === "image") {
		return typeof raw.url === "string" && /^https?:\/\//i.test(raw.url) ? { kind: "image", url: raw.url } : null;
	}
	if (raw.kind === "text") {
		const text = typeof raw.text === "string" ? raw.text.slice(0, GALLERY_TEXT_MAX) : "";
		if (!text.trim()) return null;
		// The "&"-coded original, when the saved message had one. Guarded exactly the
		// way an incoming message's rich tag is (see the glub/rich ingest): honored
		// only if its stripped plaintext still matches the plain text beside it. This
		// is localStorage - hand-editable - and without the check a doctored entry
		// could show one thing in the grid and put another in your composer.
		const rich = typeof raw.rich === "string" && raw.rich.length <= GALLERY_TEXT_MAX && stripFormat(raw.rich) === text
			? raw.rich
			: "";
		return rich ? { kind: "text", text, rich } : { kind: "text", text };
	}
	return null;
}

// identity for dedupe and for the remove button. The kind is part of it so a url
// someone typed as a message can't collide with the same url saved as a picture.
//
// Text keys on the PLAIN text, never the coded original: the same drawing saved
// once from a colored message and once from a native client's plain copy is one
// picture, and keying on the codes would file it twice.
export function galleryKey(item) {
	return item.kind === "image" ? `image:${item.url}` : `text:${item.text}`;
}

function loadGallery() {
	const read = (key) => {
		try {
			const raw = JSON.parse(localStorage.getItem(key) || "null");
			return Array.isArray(raw) ? raw : null;
		} catch {
			return null;
		}
	};
	// v1 is only consulted when v2 has never been written, so a reader who has since
	// removed everything doesn't get their old urls resurrected on the next load.
	const raw = read(STORAGE_GALLERY_KEY) || read(STORAGE_GALLERY_KEY_V1) || [];
	const out = [];
	const seen = new Set();
	for (const entry of raw) {
		const item = normalizeGalleryItem(entry);
		if (!item) continue;
		const key = galleryKey(item);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(item);
		if (out.length >= GALLERY_MAX) break;
	}
	return out;
}

export let gallery = loadGallery();

function saveGallery() {
	try {
		localStorage.setItem(STORAGE_GALLERY_KEY, JSON.stringify(gallery.slice(0, GALLERY_MAX)));
	} catch {} // quota/private-mode: the in-memory list still works for this session
}

// A url from THIS origin is one of ours, from back when the api hosted media on a
// 24h clock - and a gallery whose whole point is that everything in it still works
// cannot hold one. Nothing produces these any more (uploads go to the upload host), so
// this is a compatibility path: it only ever fires for a link somebody scrolled up
// to and saved, and those files are long gone. It stays because the alternative is
// letting a url we know is dead into the grid silently.
export function isEphemeralMedia(url) {
	try {
		const origin = new URL(url, location.href).origin;
		if (API_BASE && origin === new URL(API_BASE, location.href).origin) return true;
		return origin === location.origin; // same-origin api deployment
	} catch {
		return false;
	}
}

// newest first, delivering the "most recently saved is easiest to reach" ordering a
// favourites grid wants. Re-saving something you already have moves it to the front
// rather than duplicating it.
function galleryAdd(item) {
	const key = galleryKey(item);
	gallery = [item, ...gallery.filter((i) => galleryKey(i) !== key)].slice(0, GALLERY_MAX);
	saveGallery();
}

export function galleryAddImage(url) {
	galleryAdd({ kind: "image", url });
}

// Save a message's text, keeping its "&"-coded original when there is one.
//
// BOTH are stored rather than the rich alone. The plain copy is what the grid
// measures against (codes are invisible but not zero-width - counting them would
// shrink an ascii-art tile to fit a width that isn't on screen), what the dedupe
// key is built from, and what a reader on any other client would have seen. The
// rich copy is the extra, so losing it degrades to exactly today's behaviour
// rather than to something broken.
//
// The codes make the raw longer than the plain, so a drawing near the cap can
// have a valid plain copy and a rich one that would be cut mid-code - which would
// fail the guard on the next load anyway. It is dropped here instead, so what
// gets written is what will still be trusted when it is read back.
export function galleryAddText(text, rich = "") {
	const trimmed = String(text || "").slice(0, GALLERY_TEXT_MAX);
	if (!trimmed.trim()) return false;
	const raw = String(rich || "");
	const keepRich = raw && raw.length <= GALLERY_TEXT_MAX && stripFormat(raw) === trimmed;
	galleryAdd(keepRich ? { kind: "text", text: trimmed, rich: raw } : { kind: "text", text: trimmed });
	return true;
}

export function galleryRemove(key) {
	const gone = gallery.find((i) => galleryKey(i) === key);
	gallery = gallery.filter((i) => galleryKey(i) !== key);
	saveGallery();
	if (gone && gone.kind === "image") forgetThumb(gone.url); // its stored preview goes with it
}
