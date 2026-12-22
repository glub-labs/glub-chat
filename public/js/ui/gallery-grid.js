// The gallery panel's grid: its tiles, text sized to fit, and links that have died.

import { t } from "../i18n/index.js";
import { cachedThumb, thumbFor } from "../thumbs.js";
import { renderFormat } from "../format.js";
import { escapeHtml } from "../core/text.js";
import { isGalleryVideo } from "../core/media-links.js";
import { looksLikeArt } from "../core/message-shape.js";
import { gallery, galleryKey } from "../core/gallery-store.js";
import { posterByVideo } from "./media-html.js";

export const galleryGate = document.getElementById("galleryGate");
export const galleryGrid = document.getElementById("galleryGrid");

// --- the gallery panel -----------------------------------------------------------

export function renderGallery() {
	if (!gallery.length) {
		galleryGrid.innerHTML = `<div class="galleryEmpty">${escapeHtml(t("gallery.empty"))}</div>`;
		return;
	}
	// no urls anywhere in here: the content is the label, and a wall of hostnames is
	// exactly the clutter a grid is meant to replace. Text tiles are the same square
	// cell as a picture - a grid whose rows don't line up stops being scannable, and
	// that's the whole reason to have one.
	galleryGrid.innerHTML = gallery
		.map((item) => {
			const key = escapeHtml(galleryKey(item));
			const drop = `<button class="galleryDrop" type="button" data-gallery-del="${key}" aria-label="${escapeHtml(t("gallery.remove"))}">&#10005;</button>`;
			if (item.kind === "text") {
				// measured on the plain copy: the shape decides the layout, and the
				// codes aren't part of the shape
				const art = looksLikeArt(item.text) ? " galleryTextArt" : "";
				// painted from the coded original when we kept one, so a tile looks
				// like the message did. No linkifying - the grid deliberately shows
				// no urls - so escaping is the whole body function.
				const body = item.rich ? renderFormat(item.rich, escapeHtml) : escapeHtml(item.text);
				return (
					`<div class="galleryItem galleryItemText" data-gallery-key="${key}">` +
					`<pre class="galleryText${art}">${body}</pre>` +
					drop +
					`</div>`
				);
			}
			// a known-dead url keeps its mark across a re-render; checkGalleryLinks
			// adds it to the rest as their probes come back
			const gone = galleryAlive.get(item.url) === false ? " galleryGone" : "";
			// A video shows a real still - the post's own poster when one was named, else
			// its first frame (#t=0.1, metadata only, the way the feed draws one) - with a
			// play mark over it so it reads as a clip at a glance. Muted and inert: the
			// tile is a thing to pick, not a player.
			if (isGalleryVideo(item.url)) {
				const poster = posterByVideo.get(item.url);
				const still = poster
					? galleryImgHtml(poster)
					: `<video class="galleryImg" src="${escapeHtml(item.url)}#t=0.1" muted playsinline preload="metadata" tabindex="-1" aria-hidden="true"></video>`;
				return (
					`<div class="galleryItem galleryItemVideo${gone}" data-gallery-key="${key}">` +
					still +
					`<span class="galleryPlay" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg></span>` +
					`<span class="galleryGoneTag">${escapeHtml(t("gallery.gone"))}</span>` +
					drop +
					`</div>`
				);
			}
			return (
				`<div class="galleryItem${gone}" data-gallery-key="${key}">` +
				galleryImgHtml(item.url) +
				`<span class="galleryGoneTag">${escapeHtml(t("gallery.gone"))}</span>` +
				drop +
				`</div>`
			);
		})
		.join("");
	fitGalleryText();
	for (const img of galleryGrid.querySelectorAll("img[data-thumb-url]")) galleryThumbSeen.observe(img);
}

// A tile draws its stored preview (see thumbs.js), never the full picture: straight
// away when this session already has it, otherwise once the tile comes near the
// screen - from the device, or made from one download that is then kept. Only a
// picture that cannot be shrunk here (a host without CORS) loads by its url, as
// every tile used to.
function galleryImgHtml(url) {
	const have = cachedThumb(url);
	if (have) return `<img class="galleryImg" src="${escapeHtml(have)}" alt="">`;
	return `<img class="galleryImg" data-thumb-url="${escapeHtml(url)}" alt="">`;
}
const galleryThumbSeen = new IntersectionObserver(
	(seen) => {
		for (const s of seen) {
			if (!s.isIntersecting) continue;
			const img = s.target;
			galleryThumbSeen.unobserve(img);
			const url = img.getAttribute("data-thumb-url");
			if (!url) continue;
			thumbFor(url).then((thumb) => {
				img.removeAttribute("data-thumb-url");
				img.src = thumb || url;
			});
		}
	},
	{ rootMargin: "300px" },
);

// Shrink an ascii-art tile until its widest line fits the cell.
//
// A thumbnail has to answer "which one is this?" at a glance, and the two kinds of
// saved text answer it differently. A drawing answers with its SHAPE, which a
// top-left crop of something 60 columns wide destroys - so it's scaled down until
// the whole width is in the cell. Writing answers with its first words, which
// scaling to 3px destroys just as thoroughly - so it is left at a readable size and
// simply clipped, like any other overflowing text.
//
// The floor stops one 300-character line from scaling a drawing into a grey smudge;
// past it the tile clips too.
const GALLERY_TEXT_MIN_SCALE = 0.35;

function fitGalleryText() {
	for (const pre of galleryGrid.querySelectorAll(".galleryTextArt")) {
		// the pre is laid out at max-content width, so offsetWidth is the natural
		// width of its longest line rather than the width of the cell clipping it.
		const room = pre.parentElement.clientWidth - GALLERY_TEXT_PAD * 2;
		const natural = pre.offsetWidth;
		const scale = natural > room && room > 0 ? Math.max(GALLERY_TEXT_MIN_SCALE, room / natural) : 1;
		pre.style.setProperty("--fit", scale.toFixed(3));
	}
}

const GALLERY_TEXT_PAD = 4; // keep in step with .galleryText's padding

// the cells are fluid (auto-fill), so a rotation or a resized window changes how much
// room each tile has and the scales computed for the old width are wrong.
window.addEventListener("resize", () => {
	if (galleryGate.classList.contains("show")) fitGalleryText();
});

// --- is this picture still there? ------------------------------------------------
// A tile whose host has dropped the file keeps rendering perfectly for the one
// person who saved it, because it is coming out of their browser cache - and looks
// dead to everybody else. That is the worst shape a broken link can take: the only
// reader who could fix it is the only one who can't see the problem.
//
// So the probe deliberately defeats the cache. An <img> is used rather than fetch
// because loading an image is not subject to CORS, and "can an <img> tag render
// this" is exactly the question being asked - a fetch would answer a different one
// and be blocked on half the hosts anyway. The cache-busting parameter is what makes
// the answer about the SERVER rather than about this device.
//
// Results are memoized for the session: sixty tiles is sixty requests, worth paying
// once when the grid opens and not again every time it is reopened.
const galleryAlive = new Map(); // url -> true (alive) | false (gone)
// ...and remembered on the device between sessions, rechecked weekly. Every probe is
// the whole picture downloaded again (that is what defeating the cache means), so
// asking at every launch cost the full gallery each time the app opened - the
// opposite of what a thin connection needs.
const STORAGE_GALLERY_ALIVE = "glub_gallery_alive";
const GALLERY_RECHECK_MS = 7 * 24 * 3600_000;
function readGalleryAlive() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_GALLERY_ALIVE) || "{}");
		return raw && typeof raw === "object" ? raw : {};
	} catch {
		return {};
	}
}
function rememberGalleryAlive(url, alive) {
	try {
		const all = readGalleryAlive();
		all[url] = { a: alive ? 1 : 0, at: Date.now() };
		// only what is still in the gallery
		const keep = new Set(gallery.filter((i) => i.kind === "image").map((i) => i.url));
		for (const k of Object.keys(all)) if (!keep.has(k)) delete all[k];
		localStorage.setItem(STORAGE_GALLERY_ALIVE, JSON.stringify(all));
	} catch {}
}
for (const [url, r] of Object.entries(readGalleryAlive())) if (r && r.a && Date.now() - (r.at || 0) < GALLERY_RECHECK_MS) galleryAlive.set(url, true);

function probeGalleryUrl(url) {
	if (galleryAlive.has(url)) return Promise.resolve(galleryAlive.get(url));
	return new Promise((resolve) => {
		// a video is asked for its metadata, not loaded as a picture - which always
		// failed, and marked every saved clip as gone
		const video = isGalleryVideo(url);
		const img = video ? document.createElement("video") : new Image();
		let settled = false;
		const done = (alive) => {
			if (settled) return;
			settled = true;
			galleryAlive.set(url, alive);
			// only a yes is kept between sessions: on a thin connection a probe can
			// simply time out, and that must not brand a good picture dead for a week
			if (alive) rememberGalleryAlive(url, true);
			if (video) img.removeAttribute("src");
			resolve(alive);
		};
		if (video) {
			img.preload = "metadata";
			img.muted = true;
			img.onloadedmetadata = () => done(true);
		} else img.onload = () => done(true);
		img.onerror = () => done(false);
		// a host that never answers is not usable either, but give it a real chance
		setTimeout(() => done(false), 12000);
		try {
			const bust = new URL(url, location.href);
			bust.searchParams.set("_glubcheck", String(Date.now()));
			img.src = bust.href;
		} catch {
			done(false);
		}
	});
}

// Probe every picture in the grid and mark the dead ones in place. Tiles are patched
// individually rather than re-rendering: a rebuild would drop the reader's scroll
// position and re-run the ascii fit pass for every text tile, both for nothing.
export function checkGalleryLinks() {
	for (const item of gallery) {
		if (item.kind !== "image") continue;
		const url = item.url;
		probeGalleryUrl(url).then((alive) => {
			if (alive) return;
			const key = galleryKey(item);
			const tile = galleryGrid.querySelector(`[data-gallery-key="${cssEscape(key)}"]`);
			if (tile) tile.classList.add("galleryGone");
		});
	}
}

// CSS.escape isn't in every engine this runs on, and a gallery key is an arbitrary
// url, so quote it defensively rather than interpolating raw.
export function cssEscape(value) {
	if (window.CSS && typeof CSS.escape === "function") return CSS.escape(value);
	return String(value).replace(/["\\\]\[]/g, "\\$&");
}
