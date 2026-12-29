// What the map shows, and its menu.

export const mapMenuBtn = document.getElementById("mapMenuBtn");
export const mapMenu = document.getElementById("mapMenu");
const mapLayerCaches = document.getElementById("mapLayerCaches");

// --- map configuration (the title-dropdown menu) -----------------------------
// what you can change (live activity, location notes, satellite close up, the idle
// spin) persists as one blob, so the map reopens the way you left it. The rest of
// mapConfig - day/night shading, the crosshair, the streets - is simply how the map
// is, and only ?view=map's url says otherwise. They had switches once: a "false" saved by one
// is not read back, since there is nothing left to undo it with.
//
// THE LAYERS ARE INDEPENDENT. Either, both, or neither: neither is a plain globe to
// pick a place on, which is a fine thing to want.
const STORAGE_MAP_KEY = "glub_map";
const CHOICES = ["live", "notes", "caches", "sat", "spin"];

// Whether the geocaching overlay is offered at all.
//
// Off while the feature is held back. A SWITCH rather than a deletion: the sweep,
// the pins, the card, the logs and nostr/geocache.js are all still here and all
// still work - flipping this to true is the whole of turning them back on, and
// nothing has to be remembered or rebuilt to do it.
//
// It does two things, and the second is the one that matters. The menu entry goes
// (see renderMapMenu), and a stored caches layer stops being restored: without
// that, anyone whose map was left with it on would reopen into an overlay with no
// menu entry to leave by.
const MAP_CACHES_MODE = false;

export const mapConfig = loadMapConfig();

// glub.chat/?view=map - the globe and nothing else, for a stream (an OBS browser
// source) or a second screen. Full screen at any size, no splash, no [EXIT] or [JOIN]
// to fall back into chat through, and it never joins a channel. &mode=notes opens it on
// location notes, &mode=both on those and live activity, &mode=none on a plain globe;
// &transparent drops the background (index.html sets both classes,
// style.css has the layout).
export const MAP_ONLY = (() => {
	try {
		return new URLSearchParams(location.search).get("view") === "map";
	} catch {
		return false;
	}
})();
// ...and how it looks, each one a url option so a stream can be tuned without a
// release. The defaults are the stream's look: no crosshair, no label on every cell,
// zoomed in past the whole globe onto two-character cells, the north tipped a few
// degrees toward you, turning slowly.
//   crosshair=1  draw the crosshair            (default 0)
//   labels=1     label every cell              (default 0; local/hovered cells keep theirs)
//   zoom=N       1 fits the globe in the frame (default 1.6)
//   tilt=N       degrees north toward you      (default 8; negative tips the south)
//   lon=N        longitude to start over       (default -20)
//   spin=N       degrees a second; 0 holds it  (default 4.8)
//   stream=true  visit the places people are talking, and come back (default off; see
//                features/map-tour.js)
//   every=N      ...seconds at home between visits (default 60)
//   demo=X       ...or one rare sight over and over, to look at it: satellite, star, shower, zap, road;
//                chat puts made-up chat on screen
export const MAP_ONLY_OPTS = (() => {
	let q;
	try {
		q = new URLSearchParams(location.search);
	} catch {
		q = new URLSearchParams();
	}
	const num = (k, d, lo, hi) => {
		const v = Number(q.get(k));
		return q.has(k) && q.get(k) !== "" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
	};
	const flag = (k, d) => (q.has(k) ? !/^(0|false|off|no)$/i.test(q.get(k)) : d);
	return {
		crosshair: flag("crosshair", false),
		labels: flag("labels", false),
		zoom: num("zoom", 1.6, 1, 50),
		tilt: num("tilt", 8, -80, 80),
		lon: num("lon", -20, -180, 180),
		spin: num("spin", 4.8, -90, 90),
		stream: flag("stream", false),
		every: num("every", 60, 5, 3600),
		demo: q.get("demo") || "",
	};
})();
if (MAP_ONLY) {
	// this view's own, not the reader's saved map options - nothing here is written back
	mapConfig.crosshair = MAP_ONLY_OPTS.crosshair;
	mapConfig.spin = MAP_ONLY_OPTS.spin !== 0;
	mapConfig.sat = false; // the stream keeps its streets
	const mode = new URLSearchParams(location.search).get("mode");
	mapConfig.live = mode !== "notes" && mode !== "none";
	mapConfig.notes = mode === "notes" || mode === "both";
}
function loadMapConfig() {
	const cfg = { live: true, notes: true, caches: false, night: true, crosshair: true, tiles: true, sat: true, spin: true };
	try {
		const s = JSON.parse(localStorage.getItem(STORAGE_MAP_KEY) || "{}");
		// (an older blob has a `mode` instead. It is not carried over: whichever way in
		// you last used had set it, so it was never quite a choice.)
		// Notes came to be on from the start in v2. A "false" from before that was the old
		// default being saved along with something else, not somebody's choice.
		if (s.v >= 2 && s.notes === false) cfg.notes = false;
		cfg.caches = MAP_CACHES_MODE && s.caches === true && !cfg.notes;
		for (const k of ["live", "sat", "spin"]) if (s[k] === false) cfg[k] = false;
	} catch {}
	return cfg;
}
// Layers a way in switched on for this visit (see openMap): not your setting, so not
// saved, and off again when the map closes - unless you touch the switch yourself.
export const mapLent = new Set();

export function saveMapConfig() {
	if (MAP_ONLY) return; // ?view=map's look comes from its url, and must not become the reader's
	try {
		const own = { v: 2 };
		for (const k of CHOICES) own[k] = mapConfig[k];
		for (const k of mapLent) own[k] = false;
		localStorage.setItem(STORAGE_MAP_KEY, JSON.stringify(own));
	} catch {}
}

export function renderMapMenu() {
	mapLayerCaches.hidden = !MAP_CACHES_MODE;
	for (const btn of mapMenu.querySelectorAll("[data-map-layer], [data-map-opt]")) {
		const on = !!mapConfig[btn.dataset.mapLayer || btn.dataset.mapOpt];
		btn.querySelector(".mmMark").textContent = on ? "[x]" : "[ ]";
		btn.setAttribute("aria-pressed", String(on));
	}
}

export function toggleMapMenu(show) {
	const on = show !== undefined ? show : mapMenu.hidden;
	if (on) renderMapMenu();
	mapMenu.hidden = !on;
	if (!on) mapMenu.querySelector("details").open = false;
	// drives the caret flip as well as announcing the state to a screen reader
	mapMenuBtn.setAttribute("aria-expanded", on ? "true" : "false");
}
