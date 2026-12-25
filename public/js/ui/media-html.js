// Players for audio and video, a video's still, and keeping either alive when the list
// around it is drawn again.

import { escapeHtml } from "../core/text.js";

export function renderAudioPreviews(entry) {
	if (!entry.audio || !entry.audio.length) return "";
	return entry.audio
		.map((url) => `<div class="voicePreview"><audio controls preload="none" src="${escapeHtml(url)}"></audio></div>`)
		.join("");
}

// one inline <video> per video url in a message.
//
// preload="none" is doing more work here than it does for audio: it means a
// channel full of video links costs nothing until somebody deliberately presses
// play on one, and nothing is fetched from a stranger's host before then.
// playsinline keeps ios playing it in the row rather than seizing the whole
// screen for it.
//
// The blur setting covers this too. It reads as being about images because that
// is what it has always applied to, but it is the reader saying "do not put media
// in front of me until I ask", and a video is media. Censored, the element is not
// even in the document - there is no poster to blur and nothing to reveal by
// tapping through to a half-loaded frame, so it is a placeholder that becomes a
// player. Once revealed the wrapper drops the toggle: leaving it on would make
// pressing play re-censor the thing you just asked to see.
// --- a still for every video -------------------------------------------------------
//
// A video used to sit as an empty black box until it was played: preload="none" asks
// for nothing. Now it gets a picture, cheapest way first:
//   1. a POSTER the post itself supplies - an imeta tag's `image`/`thumb` for that url
//      (noted in posterByVideo as rows are drawn). A plain image, and the video is not
//      touched until play.
//   2. otherwise its own FIRST FRAME, fetched only once the player is on screen: the
//      observer below flips it to preload="metadata", which loads a few hundred KB -
//      enough for one frame and the length. The #t=0.1 on the url is what makes ios
//      Safari actually paint that frame instead of black.
//   3. a host that will not serve part of a file just leaves the box as it was, and
//      play works exactly as before.
export const posterByVideo = new Map(); // video url -> poster image url (from imeta)
const VIDEO_POSTERS_MAX = 500;

export function noteVideoPoster(url, image) {
	if (!url || !image || posterByVideo.has(url)) return;
	if (posterByVideo.size >= VIDEO_POSTERS_MAX) posterByVideo.delete(posterByVideo.keys().next().value);
	posterByVideo.set(url, image);
}

export function videoPlayerHtml(url) {
	const poster = posterByVideo.get(url);
	if (poster) {
		return `<video class="chatVideoPreview" controls preload="none" playsinline poster="${escapeHtml(poster)}" src="${escapeHtml(url)}"></video>`;
	}
	// a url that already carries a fragment is left alone rather than given a second one
	const src = url.includes("#") ? url : `${url}#t=0.1`;
	return `<video class="chatVideoPreview" controls preload="none" playsinline data-lazy-frame src="${escapeHtml(src)}"></video>`;
}

const videoFrameObserver =
	typeof IntersectionObserver === "function"
		? new IntersectionObserver(
				(seen) => {
					for (const it of seen) {
						if (!it.isIntersecting) continue;
						const v = it.target;
						videoFrameObserver.unobserve(v);
						if (!v.isConnected || v.getAttribute("preload") !== "none") continue;
						v.removeAttribute("data-lazy-frame");
						v.setAttribute("preload", "metadata");
						// some engines only act on a changed preload when asked to reload
						if (v.paused && v.readyState === 0) {
							try {
								v.load();
							} catch {}
						}
					}
				},
				{ rootMargin: "200px 0px" },
			)
		: null;

// Every list here rebuilds its rows with innerHTML, in a dozen places, so rather than
// teach each one about the observer, new players are found as they land.
if (videoFrameObserver && typeof MutationObserver === "function") {
	new MutationObserver((records) => {
		for (const r of records) {
			for (const n of r.addedNodes) {
				if (n.nodeType !== 1) continue;
				if (n.matches?.("video[data-lazy-frame]")) videoFrameObserver.observe(n);
				for (const v of n.querySelectorAll?.("video[data-lazy-frame]") || []) videoFrameObserver.observe(v);
			}
		}
	}).observe(document.body, { childList: true, subtree: true });
}

// --- keeping media alive across a rebuild ------------------------------------------
//
// The lists here redraw by replacing their html, and a feed redraws often: every
// name, reaction, zap count or reply that lands repaints it - measured on a busy
// hashtag feed, every row's pictures were thrown away and rebuilt about every three
// seconds. A new <img> blinks while it decodes, and a new <video> comes up black and
// reloads its first frame (and one that was PLAYING stops). That was the flicker.
//
// So a row that has not changed is not touched (see patchRows), and one that has carries
// its old players over: the media elements are matched by what they are (row, kind, url, and which copy of that url
// in the row), and each one the new row draws again is swapped in for its fresh
// twin - same bytes on screen, same playback position, no reload. A picture whose
// state changed (revealed, hidden again - its class says which) is drawn new, which
// is exactly the case where the old one would be wrong.
const KEEP_MEDIA_SEL = "img.chatImagePreview, video.chatVideoPreview, audio";

function keptMediaKey(el, seen) {
	const row = el.closest("[data-note-id]")?.dataset.noteId || "";
	const src = el.getAttribute("src") || "";
	// a video's url may carry the first-frame hint (#t=0.1) in one copy and not another
	const base = `${row}|${el.tagName}|${el.tagName === "VIDEO" ? src.replace(/#t=[\d.]+$/, "") : src}`;
	const n = seen.get(base) || 0;
	seen.set(base, n + 1);
	return `${base}|${n}`;
}

export function setHtmlKeepingMedia(el, html) {
	const fresh = document.createElement(el.tagName);
	fresh.innerHTML = html;
	carryMedia(el, fresh);
	el.replaceChildren(...fresh.childNodes);
}

function carryMedia(from, to) {
	const kept = new Map();
	const before = new Map();
	for (const el of from.querySelectorAll(KEEP_MEDIA_SEL)) {
		kept.set(keptMediaKey(el, before), { el, cls: el.className, playing: el.tagName !== "IMG" && !el.paused });
	}
	if (!kept.size) return;
	const after = new Map();
	for (const el of [...to.querySelectorAll(KEEP_MEDIA_SEL)]) {
		const key = keptMediaKey(el, after);
		const old = kept.get(key);
		if (!old) continue;
		kept.delete(key);
		if (el.tagName === "IMG" && el.className !== old.cls) continue; // its state changed: draw it new
		el.replaceWith(old.el);
		// taking a playing element out of the page pauses it; it carries on from where it was
		if (old.playing) old.el.play?.().catch(() => {});
	}
}

// --- drawing a list by its rows ------------------------------------------------------
//
// `rows` is [{ key, html }]. A row whose html is what it was last drawn from is left
// alone, node and all; the others are built, and carry their players over as above.
//
// `after`: a row's key. That row and everything above it stay exactly as they are, and
// only what follows is brought up to date - for a list somebody is in the middle of
// scrolling. Returns false when that cannot be done, with nothing changed.
const drawnFrom = new WeakMap(); // element -> { key, html }

export function patchRows(container, rows, { after = "" } = {}) {
	let at = container.firstChild;
	if (after) {
		const from = rows.findIndex((r) => r.key === after);
		while (at && drawnFrom.get(at)?.key !== after) at = at.nextSibling;
		if (from < 0 || !at) return false;
		at = at.nextSibling;
		rows = rows.slice(from + 1);
		// one of these is above the line already: it would be on screen twice
		const below = new Set(rows.map((r) => r.key));
		for (let el = container.firstChild; el && el !== at; el = el.nextSibling) if (below.has(drawnFrom.get(el)?.key)) return false;
	}
	const wanted = new Set(rows.map((r) => r.key));
	const have = new Map();
	for (let el = at; el; ) {
		const next = el.nextSibling;
		const key = drawnFrom.get(el)?.key;
		if (key && wanted.has(key) && !have.has(key)) have.set(key, el);
		else {
			if (el === at) at = next;
			el.remove();
		}
		el = next;
	}
	const build = document.createElement("template");
	for (const { key, html } of rows) {
		const old = have.get(key);
		have.delete(key);
		if (old && drawnFrom.get(old).html === html) {
			if (old === at) at = at.nextSibling;
			else container.insertBefore(old, at);
			continue;
		}
		build.innerHTML = html;
		const made = build.content.firstElementChild;
		if (!made) continue;
		drawnFrom.set(made, { key, html });
		container.insertBefore(made, at);
		if (old) {
			carryMedia(old, made);
			if (old === at) at = at.nextSibling;
			old.remove();
		}
	}
	return true;
}
