// The pictures on the map's pins: which one stands for a pin, and having it to hand.
//
// Straight from the host it lives on, never through the api, and once: what is kept is a
// thumbnail on this device. Only pins on screen ask, a few at a time.
//
// A stranger's picture is not shown until the picture check has passed it, the same rule
// as everywhere else (see mediaBlurred in app.js). Until then, and for good if it does not
// pass, its pin says there is a picture without showing it. Strangers' videos cannot be
// checked, so theirs always do.

import { extractImageUrls, extractVideoUrls, extractAudioUrls, extractUrls, youtubeId } from "../core/media-links.js";
import { keepThumb, keptThumb } from "../core/geo-notes.js";
import { verdictFor, requestScan, scannerEnabled, onVerdict } from "../imagescan.js";

const EDGE = 150; // px, square: a pin's picture at 2x and a little over
const MAX_LIVE = 260; // decoded thumbnails held at once
const CARD_EDGE = 420; // ...and one looked at close up, as a card
const MAX_LIVE_CARDS = 24;
const AT_ONCE = 3;
const TRIES = 8; // how far down a pin's pictures to look for one that can be shown
const TIMEOUT_MS = 20_000;
const RETRY_MS = 60_000;

// what a post has to show: [{ url, video, key }], and what to call it when it is only a link
export function noteShows(n) {
	const posters = new Map((n.posters || []).map((p) => [p.url, p.image]));
	const out = [];
	const pics = [...new Set(extractImageUrls(n.content).concat((n.media || []).map((m) => m.url)))];
	pics.forEach((url, i) => out.push({ url, video: false, key: `${n.id}:${i}`, pubkey: n.pubkey }));
	const vids = [...new Set([...(n.playable?.video || []), ...extractVideoUrls(n.content)])];
	vids.forEach((url, i) => out.push({ url: posters.get(url) || url, film: !posters.has(url), video: true, key: `${n.id}:v${i}`, pubkey: n.pubkey }));
	for (const link of extractUrls(n.content)) {
		const yt = youtubeId(link);
		if (yt) out.push({ url: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`, video: true, link: true, key: `${n.id}:yt`, pubkey: n.pubkey });
	}
	return out;
}

export function noteLabel(n) {
	if (n.playable?.audio?.length || extractAudioUrls(n.content).length) return "\u266a";
	try {
		return new URL(extractUrls(n.content)[0]).hostname.replace(/^www\./, "");
	} catch {
		return "";
	}
}

export function createMapPhotos({ blurred, revealed }) {
	const live = new Map(); // url -> { img } | { failed, at, n }
	const wanted = new Map(); // url -> { m, at }: asked for by a pin on screen
	const busy = new Set();
	const checking = new Map(); // url -> when the check was asked for

	onVerdict((url) => checking.delete(url));

	// "ready" | "loading" | "held" (there, but not to be shown) | "failed"
	function state(m) {
		if (!revealed.has(m.key) && verdictFor(m.url) !== "safe" && blurred(m.pubkey)) {
			if ((m.video && !m.link) || !scannerEnabled() || verdictFor(m.url)) return "held";
			want(m, true);
			return "loading";
		}
		const have = live.get(m.url);
		if (have?.img) {
			have.at = performance.now();
			return "ready";
		}
		if (have?.failed) {
			if (have.n > 3 || performance.now() - have.at < RETRY_MS * have.n) return "failed";
		}
		want(m, false);
		return have?.failed ? "failed" : "loading";
	}

	// The one that stands for these posts, given newest first: the newest that can be
	// shown. { m, img } - no img while it is on its way, or is not to be shown.
	function cover(shows) {
		let held = null;
		for (let i = 0; i < shows.length && i < TRIES; i++) {
			const m = shows[i];
			const s = state(m);
			if (s === "ready") return { m, img: live.get(m.url).img };
			if (s === "loading") return { m, img: null, waiting: true };
			// a video that would not give up a frame is still a video
			if (s === "held" || (m.video && !m.link)) held ||= { m, img: null };
		}
		return held;
	}

	// a few more of them that are here to be shown, for the row under a card
	function others(shows, not, max) {
		const out = [];
		for (let i = 0; i < shows.length && i < TRIES && out.length < max; i++) {
			const m = shows[i];
			if (m.url !== not.url && !out.some((o) => o.m.url === m.url) && state(m) === "ready") out.push({ m, img: live.get(m.url).img });
		}
		return out;
	}

	// The same picture sharp enough for a card, or null until it is here. Only asked for
	// one that is already showing small, so whether it may be shown has been settled.
	const cards = new Map(); // url -> { img, at } | { busy }
	function big(m) {
		const have = cards.get(m.url);
		if (have) {
			if (have.img) have.at = performance.now();
			return have.img || null;
		}
		if ([...cards.values()].filter((c) => c.busy).length >= AT_ONCE) return null; // asked again next frame
		cards.set(m.url, { busy: true });
		(m.film ? frameOf(m.url, CARD_EDGE) : pictureOf(m.url, CARD_EDGE))
			.catch(() => null)
			.then((img) => {
				cards.set(m.url, { img, at: performance.now() }); // none: the small one does
				const old = [...cards].filter(([, c]) => !c.busy).sort((a, b) => a[1].at - b[1].at);
				for (const [url] of old.slice(0, Math.max(0, old.length - MAX_LIVE_CARDS))) cards.delete(url);
			});
		return null;
	}

	function want(m, check) {
		wanted.set(m.url, { m, check, at: performance.now() });
		pump();
	}

	let timer = null;
	function pump() {
		timer ||= setTimeout(() => {
			timer = null;
			const now = performance.now();
			for (const [url, at] of checking) if (now - at > 45_000) checking.delete(url);
			// the newest asked first: that is what is on screen now
			for (const [url, w] of [...wanted].reverse()) {
				if (now - w.at > 700) {
					wanted.delete(url); // gone from the screen before its turn came
					continue;
				}
				if (w.check) {
					if (checking.size < AT_ONCE && !checking.has(url)) {
						checking.set(url, now);
						requestScan(url);
					}
				} else if (busy.size < AT_ONCE && !busy.has(url)) load(w.m);
			}
		}, 250);
	}

	async function load(m) {
		busy.add(m.url);
		wanted.delete(m.url);
		let img = null;
		try {
			img = await (m.film ? frameOf(m.url) : pictureOf(m.url));
		} catch {}
		busy.delete(m.url);
		live.set(m.url, img ? { img, at: performance.now() } : { failed: true, at: performance.now(), n: (live.get(m.url)?.n || 0) + 1 });
		if (live.size > MAX_LIVE) {
			const old = [...live].filter(([, v]) => v.img).sort((a, b) => a[1].at - b[1].at);
			for (const [url] of old.slice(0, live.size - MAX_LIVE + 20)) live.delete(url);
		}
	}

	return { cover, others, big };
}

// the middle of it, square
function square(src, w, h, most = EDGE) {
	const side = Math.min(w, h);
	if (!side) return null;
	const edge = most === EDGE ? EDGE : Math.min(most, side); // a card is never blown up
	const c = document.createElement("canvas");
	c.width = c.height = edge;
	const g = c.getContext("2d");
	g.imageSmoothingQuality = "high";
	g.drawImage(src, (w - side) / 2, (h - side) / 2, side, side, 0, 0, edge, edge);
	return c;
}

const keep = (url, c) => {
	try {
		c.toBlob((b) => b && keepThumb(url, b), "image/jpeg", 0.8);
	} catch {} // a host that does not let a page read its pictures: shown, but not kept
};

function element(tag, url, cors, ready) {
	return new Promise((resolve, reject) => {
		const el = document.createElement(tag);
		const end = (fn, v) => {
			clearTimeout(timer);
			el.onerror = el[ready] = null;
			fn(v);
		};
		const timer = setTimeout(() => end(reject, new Error("slow")), TIMEOUT_MS);
		if (cors) el.crossOrigin = "anonymous";
		if (tag === "video") {
			el.muted = true;
			el.playsInline = true;
			el.preload = "auto";
		} else el.referrerPolicy = "no-referrer";
		el[ready] = () => end(resolve, el);
		el.onerror = () => end(reject, new Error("failed"));
		el.src = url;
	});
}

const nameOf = (url, edge) => (edge === EDGE ? url : `card:${url}`);
async function stored(url, edge) {
	const blob = await keptThumb(nameOf(url, edge));
	if (!blob) return null;
	const at = URL.createObjectURL(blob);
	try {
		const el = await element("img", at, false, "onload");
		return square(el, el.naturalWidth, el.naturalHeight, edge);
	} catch {
		return null;
	} finally {
		URL.revokeObjectURL(at);
	}
}

async function pictureOf(url, edge = EDGE) {
	const have = await stored(url, edge);
	if (have) return have;
	const el = await element("img", url, true, "onload").catch(() => element("img", url, false, "onload"));
	const c = square(el, el.naturalWidth, el.naturalHeight, edge);
	if (c) keep(nameOf(url, edge), c);
	return c;
}

async function frameOf(url, edge = EDGE) {
	const have = await stored(url, edge);
	if (have) return have;
	const at = url.includes("#") ? url : `${url}#t=0.1`;
	const el = await element("video", at, true, "onloadeddata").catch(() => element("video", at, false, "onloadeddata"));
	const c = square(el, el.videoWidth, el.videoHeight, edge);
	if (c) keep(nameOf(url, edge), c);
	el.removeAttribute("src"); // stop the download there
	el.load();
	return c;
}
