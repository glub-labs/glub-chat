// glub.chat/?view=map&stream=true - the globe as a broadcast.
//
// The view the url describes is home, and it looks just as it does without the flag.
// Every so often the globe glides to a place where people are talking, stays a moment
// with a caption (where it is, the time there, how many), and glides back.
//
// THE MIDDLE OF THE FRAME IS NOT OURS. A stream's logo sits there, so a stop puts its
// cell in the upper right, caption under it, and never in the centre.

import { MAP_ONLY_OPTS } from "../ui/map-settings.js";
import { fetchGeoPlace, flagEmoji } from "../core/places.js";
import { geohashCell } from "../nostr/geohash.js";
import { t } from "../i18n/index.js";

const SPOT = { x: 0.87, y: 0.27, size: 0.2 }; // where the cell lands, and how big, in parts of the frame
const FIRST_MS = 20_000; // a fresh page has heard nobody yet
const STAY_MS = 14_000;
const RETRY_MS = 15_000; // nobody talking anywhere: look again
const PACE = 2; // times slower than a click: it is to be watched, and video hates a rush
const REMEMBER = 6; // places not to go straight back to
// A channel can be a single building. This is going out on a broadcast, so it is shown
// no closer than a city: a cell this deep on the map, one level more in the caption.
const CELL_MAX = 4;
const TAG_MAX = 5;
const LAT_MAX = 72; // past this a cell cannot be brought down from the top of the frame
const UPDATE_MS = 10 * 60_000;

export function startMapTour({ map, talkers, activity, clockAt }) {
	const box = document.createElement("div");
	box.className = "mapTour";
	box.setAttribute("aria-hidden", "true");
	document.querySelector("#mapGate .mapStage").append(box);
	const every = MAP_ONLY_OPTS.every * 1000;
	const seen = [];

	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	async function arrived() {
		do await wait(100);
		while (map().view().moving);
	}

	// Somewhere people are talking, busier places likelier. Channels in the same cell are
	// one place, known by the busiest of them.
	function pick() {
		const people = talkers();
		const places = new Map();
		for (const [geo, score] of people.size ? people : activity()) {
			if (geo.length < 2) continue; // a whole ocean of a cell is nowhere in particular
			const cell = geo.slice(0, CELL_MAX);
			if (Math.abs(geohashCell(cell).lat) > LAT_MAX) continue;
			const p = places.get(cell) || { cell, tag: "", best: 0, score: 0, count: 0 };
			p.score += score;
			if (people.size) p.count += score;
			if (score > p.best) Object.assign(p, { best: score, tag: geo.slice(0, TAG_MAX) });
			places.set(cell, p);
		}
		const fresh = [...places.values()].filter((p) => !seen.includes(p.cell));
		if (!fresh.length) {
			seen.splice(0, seen.length - 1); // been everywhere: anywhere but the last one
			return null;
		}
		let r = Math.random() * fresh.reduce((n, p) => n + Math.sqrt(p.score), 0);
		return fresh.find((p) => (r -= Math.sqrt(p.score)) <= 0) || fresh[0];
	}

	function caption(p, place) {
		const line = (cls, text) => {
			const el = document.createElement("div");
			el.className = cls;
			el.textContent = text;
			return el;
		};
		const { lat, lon } = geohashCell(p.tag);
		const name = place && (place.city || place.region || place.country || "").replace(/^City of /, "");
		const land = place?.country && place.country !== name ? place.country : "";
		const users = p.count ? t("channels.users", { count: p.count }) : "";
		box.replaceChildren(
			...[
				["mapTourName", name || `#${p.tag}`],
				["mapTourLand", [land, flagEmoji(place?.cc)].filter(Boolean).join(" ")],
				["mapTourTime", clockAt(lat, lon)],
				["mapTourTag", [name ? `#${p.tag}` : "", users].filter(Boolean).join(" · ")],
			]
				.filter(([, text]) => text)
				.map(([cls, text]) => line(cls, text)),
		);
	}

	async function trip(p) {
		seen.push(p.cell);
		if (seen.length > REMEMBER) seen.shift();
		// a cell's middle can be open sea when the city is on its shore: ask for the wider one then
		const place = (await fetchGeoPlace(p.tag)) || (p.tag !== p.cell && (await fetchGeoPlace(p.cell))) || null;
		const root = document.documentElement.classList;
		root.add("mapAway");
		map().setOptions({ holdSpin: true });
		map().travelTo(p.cell, { ...SPOT, pace: PACE });
		await arrived();
		map().ping(p.cell);
		caption(p, place);
		box.classList.add("show");
		await wait(STAY_MS);
		box.classList.remove("show");
		await wait(500);
		map().travelHome({ pitch: MAP_ONLY_OPTS.tilt, zoom: MAP_ONLY_OPTS.zoom, pace: PACE });
		await arrived();
		root.remove("mapAway");
		map().setOptions({ holdSpin: false });
	}

	// Nobody is there to press refresh: a new release is picked up between trips.
	let checked = Date.now();
	async function refresh() {
		if (Date.now() - checked < UPDATE_MS) return;
		checked = Date.now();
		// the server stamps every file's hash into the page (see server/index.mjs)
		const version = (doc) =>
			(doc.querySelector('script[type="importmap"]')?.textContent || "") + (doc.querySelector('link[href*="/style.css"]')?.getAttribute("href") || "");
		try {
			const res = await fetch("/", { cache: "no-cache", signal: AbortSignal.timeout(15_000) });
			if (!res.ok) return;
			const next = version(new DOMParser().parseFromString(await res.text(), "text/html"));
			// once for each release: a stale copy somewhere in between must not become a loop
			if (!next || next === version(document) || sessionStorage.getItem("glub_stream_v") === next) return;
			sessionStorage.setItem("glub_stream_v", next);
			location.reload();
		} catch {} // the server is restarting, or the line is down: next time
	}

	(async () => {
		await wait(Math.min(FIRST_MS, every));
		for (;;) {
			let went = false;
			try {
				const p = pick();
				if (p) {
					await trip(p);
					went = true;
				}
				await refresh();
			} catch (e) {
				console.warn("map tour", e); // a broadcast goes on
			}
			await wait(went ? every : Math.min(RETRY_MS, every));
		}
	})();
}
