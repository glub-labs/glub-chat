// glub.chat/?view=map&stream=true - the globe as a broadcast.
//
// The view the url describes is home, and it looks just as it does without the flag.
// Every so often the globe glides to a place where people are talking, stays a moment
// with a caption (where it is, the time there, how many), and glides back. When it is
// quiet it goes to a city instead: a broadcast has to have something on.
//
// A zap to the stream's host sends up a rocket as soon as the globe is home, and brings
// it home early.
//
// THE MIDDLE OF THE FRAME IS NOT OURS. A stream's logo sits there, so a stop puts its
// cell in the upper right, caption under it, and never in the centre.

import { MAP_ONLY_OPTS } from "../ui/map-settings.js";
import { createMapRoad } from "./map-road.js";
import { createMapSky } from "./map-sky.js";
import { createTicker } from "./map-ticker.js";
import { fetchGeoPlace, flagEmoji } from "../core/places.js";
import { encodeGeohash, geohashCell } from "../nostr/geohash.js";
import { formatAgo, getLocale, t } from "../i18n/index.js";

const SPOT = { x: 0.87, y: 0.27, size: 0.2 }; // where the cell lands, and how big, in parts of the frame
const FIRST_MS = 12_000; // a fresh page has heard nobody yet
const STAY_MS = 14_000;
const PACE = 2; // times slower than a click: it is to be watched, and video hates a rush
const REMEMBER = 20; // places not to go straight back to...
const REST = 3; // ...or just this many, for one with something new said in it
const HERE_S = 5 * 60; // spoken this lately counts as being there
const LATELY_S = 10 * 60; // and any longer ago than this is not worth the trip
// A channel can be a single building. This is going out on a broadcast, so nothing finer
// than a city is gone to at all, and the map shows it one level wider still.
const CELL_MAX = 4;
const TAG_MAX = 5;
const LAT_MAX = 72; // past this a cell cannot be brought down from the top of the frame
const UPDATE_MS = 10 * 60_000;
// a satellite comes by this often, give or take, in place of a trip (see map-sky.js)
const SATELLITE_MS = [30 * 60_000, 60 * 60_000];
const satelliteIn = () => Date.now() + SATELLITE_MS[0] + Math.random() * (SATELLITE_MS[1] - SATELLITE_MS[0]);
// The highway (see map-road.js) is no rare sight but half of what the stream is: about as
// long on the road as at the globe, a trip or so between drives. Meant to stay this often.
const ROAD_EVERY_MS = [60_000, 120_000];
const roadIn = () => Date.now() + ROAD_EVERY_MS[0] + Math.random() * (ROAD_EVERY_MS[1] - ROAD_EVERY_MS[0]);
const ZAP_QUEUE = 12;
const ZAP_CAPTION_MS = 11_000;
const ZAPS_FLOWN = "glub_stream_zaps"; // receipt ids, so a reload does not fly them again
// somewhere to go when nobody has said anything: big cities, and the old road west
const CITIES = [
	["Chicago", "US", 41.88, -87.63], ["Tulsa", "US", 36.15, -95.99], ["Amarillo", "US", 35.2, -101.83], ["Santa Fe", "US", 35.69, -105.94],
	["Flagstaff", "US", 35.2, -111.65], ["Los Angeles", "US", 34.05, -118.24], ["Nashville", "US", 36.16, -86.78], ["Austin", "US", 30.27, -97.74],
	["New York", "US", 40.71, -74.0], ["Mexico City", "MX", 19.43, -99.13], ["Havana", "CU", 23.11, -82.37], ["Rio de Janeiro", "BR", -22.91, -43.2],
	["Buenos Aires", "AR", -34.6, -58.38], ["Lisbon", "PT", 38.72, -9.14], ["London", "GB", 51.51, -0.13], ["Paris", "FR", 48.86, 2.35],
	["Berlin", "DE", 52.52, 13.4], ["Rome", "IT", 41.9, 12.5], ["Istanbul", "TR", 41.01, 28.98], ["Cairo", "EG", 30.04, 31.24],
	["Lagos", "NG", 6.52, 3.38], ["Nairobi", "KE", -1.29, 36.82], ["Cape Town", "ZA", -33.92, 18.42], ["Mumbai", "IN", 19.08, 72.88],
	["Bangkok", "TH", 13.76, 100.5], ["Hong Kong", "HK", 22.32, 114.17], ["Seoul", "KR", 37.57, 126.98], ["Tokyo", "JP", 35.68, 139.69],
	["Sydney", "AU", -33.87, 151.21], ["Honolulu", "US", 21.31, -157.86],
];

export function startMapTour({ map, heard, clockAt, colors, listen }) {
	const box = document.createElement("div");
	box.className = "mapTour";
	box.setAttribute("aria-hidden", "true");
	document.querySelector("#mapGate .mapStage").append(box);
	const every = MAP_ONLY_OPTS.every * 1000;
	const sky = createMapSky({
		stage: document.querySelector("#mapGate .mapStage"),
		map,
		colors,
		targets: () => places().map((p) => p.cell),
		clear: () => !["mapAway", "mapRoadOn"].some((c) => document.documentElement.classList.contains(c)),
	});
	const road = createMapRoad({ stage: document.querySelector("#mapGate .mapStage"), map, colors });
	const ticker = createTicker(document.querySelector("#mapGate .mapStage"));
	const seen = []; // { cell, at }, oldest first
	const lately = (cell, n = REMEMBER) => seen.slice(-n).some((s) => s.cell === cell);

	const wait = (ms) => new Promise((r) => setTimeout(r, ms));
	// ...or until there is a zap to see to
	const queue = [];
	let hurry = null;
	const idle = (ms) =>
		new Promise((r) => {
			if (queue.length) return r();
			hurry = r;
			setTimeout(r, ms);
		});
	async function arrived() {
		do await wait(100);
		while (map().view().moving);
	}

	// Every place somebody spoke in the last few minutes. Channels in the same cell are one place,
	// known by the one spoken in last.
	function places() {
		const now = Date.now() / 1000;
		const out = new Map();
		for (const { geo, pubkey, ts } of heard()) {
			if (now - ts > LATELY_S) continue;
			if (geo.length < 2 || geo.length > TAG_MAX) continue; // (one letter is an ocean of a cell: nowhere in particular)
			const cell = geo.slice(0, CELL_MAX);
			if (Math.abs(geohashCell(cell).lat) > LAT_MAX) continue;
			const p = out.get(cell) || { cell, tag: "", last: 0, here: new Set() };
			if (ts > p.last) Object.assign(p, { last: ts, tag: geo });
			if (now - ts < HERE_S) p.here.add(pubkey);
			out.set(cell, p);
		}
		// the newest counts most by far (half as likely every two minutes), a crowd a bit
		for (const p of out.values()) p.weight = 0.5 ** ((now - p.last) / 120) * Math.sqrt(1 + p.here.size);
		return [...out.values()];
	}

	// one of them, the freshest likeliest; a city when none has anything new since last time
	function pick() {
		const fresh = places().filter((p) => !lately(p.cell, REST) && !seen.some((s) => s.cell === p.cell && s.at >= p.last));
		if (fresh.length) {
			let r = Math.random() * fresh.reduce((n, p) => n + p.weight, 0);
			return fresh.find((p) => (r -= p.weight) <= 0) || fresh[0];
		}
		const cities = CITIES.map(([city, cc, lat, lon]) => {
			const tag = encodeGeohash(lat, lon, TAG_MAX);
			return { cell: tag.slice(0, CELL_MAX), tag, here: new Set(), last: 0, place: { city, cc, country: countryName(cc) } };
		}).filter((p) => !lately(p.cell));
		return cities[Math.floor(Math.random() * cities.length)];
	}

	function countryName(cc) {
		try {
			return new Intl.DisplayNames([getLocale() || "en"], { type: "region" }).of(cc);
		} catch {
			return "";
		}
	}

	function write(lines) {
		box.replaceChildren(
			...lines
				.filter(([, text]) => text)
				.map(([cls, text]) => {
					const el = document.createElement("div");
					el.className = cls;
					el.textContent = text;
					return el;
				}),
		);
	}

	function caption(p, place) {
		const { lat, lon } = geohashCell(p.tag);
		const name = place && (place.city || place.region || place.country || "").replace(/^City of /, "");
		const land = place?.country && place.country !== name ? place.country : "";
		const who = p.here.size ? t("channels.users", { count: p.here.size }) : p.last ? formatAgo(p.last) : "";
		write([
			["mapTourName", name || `#${p.tag}`],
			["mapTourLand", [land, flagEmoji(place?.cc)].filter(Boolean).join(" ")],
			["mapTourTime", clockAt(lat, lon)],
			["mapTourTag", [name ? `#${p.tag}` : "", who].filter(Boolean).join(" · ")],
		]);
	}

	// a cell's middle can be open sea when the city is on its shore: ask for the wider one then
	const nameOf = async (p) => p.place || (await fetchGeoPlace(p.tag)) || (p.tag !== p.cell && (await fetchGeoPlace(p.cell))) || null;

	async function trip(p) {
		seen.push({ cell: p.cell, at: Date.now() / 1000 });
		if (seen.length > 200) seen.shift(); // (longer than chat stays new, however short the stops)
		// Looked up on the way and never waited for: the name goes in when it comes, and a
		// lookup that hangs costs this caption its name, not the broadcast its next trip.
		let place = null;
		let there = false;
		nameOf(p)
			.then((found) => {
				place = found;
				if (there) caption(p, place);
			})
			.catch(() => {});
		const root = document.documentElement.classList;
		root.add("mapAway");
		sky.clearStars();
		map().travelTo(p.cell, { ...SPOT, pace: PACE, flow: true });
		map().setOptions({ holdSpin: true });
		await arrived();
		map().ping(p.cell);
		there = true;
		caption(p, place);
		box.classList.add("show");
		await idle(STAY_MS);
		there = false;
		box.classList.remove("show");
		await wait(500);
		map().setOptions({ holdSpin: false });
		map().travelHome({ pitch: MAP_ONLY_OPTS.tilt, zoom: MAP_ONLY_OPTS.zoom, pace: PACE, flow: true });
		await arrived();
		root.remove("mapAway");
	}

	const flown = () => {
		try {
			return JSON.parse(localStorage.getItem(ZAPS_FLOWN)) || [];
		} catch {
			return [];
		}
	};

	// { id, name, sats }
	function onZap(z) {
		if (flown().includes(z.id) || queue.some((q) => q.id === z.id)) return;
		queue.push(z);
		if (queue.length > ZAP_QUEUE) queue.splice(queue.indexOf(queue.reduce((a, b) => (b.sats < a.sats ? b : a))), 1);
		hurry?.();
	}

	// a bigger zap flies longer; with others waiting, everybody gets once round
	async function launch(z) {
		if (z.id) localStorage.setItem(ZAPS_FLOWN, JSON.stringify([...flown(), z.id].slice(-200)));
		write([
			["mapTourName", z.name],
			["mapTourZap", `⚡ ${z.sats.toLocaleString(getLocale() || "en")} sats`],
		]);
		box.classList.add("show");
		setTimeout(() => box.classList.remove("show"), ZAP_CAPTION_MS);
		if (z.sats >= 10_000) sky.shower();
		await sky.launch({ label: z.name, laps: queue.length ? 1 : z.sats >= 10_000 ? 3 : z.sats >= 1000 ? 2 : 1 });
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

	async function demo(show) {
		for (;;) {
			await wait(3000);
			await show();
			await wait(1500);
		}
	}

	(async () => {
		if (MAP_ONLY_OPTS.demo === "zap") {
			const people = [["mika", 21], ["dune", 2100], ["cowpoke", 21000]];
			let n = 0;
			return demo(() => launch({ name: people[n % 3][0], sats: people[n++ % 3][1] }));
		}
		if (MAP_ONLY_OPTS.demo === "chat") {
			const said = [["mika", "this set is so good 🔥"], ["dune", "good morning from the night shift"], ["cowpoke", "been driving since tulsa, this station is keeping me awake. next coffee is on me"], ["wren", "☕"], ["orbit", "who is this playing right now?"]];
			let n = 0;
			demo(async () => ticker.say({ name: said[n % 5][0], text: said[n++ % 5][1] }));
		}
		if (["satellite", "star", "shower"].includes(MAP_ONLY_OPTS.demo)) return demo(sky[MAP_ONLY_OPTS.demo]);
		if (MAP_ONLY_OPTS.demo === "road") return demo(() => road.drive());
		sky.watchStars();
		listen({
			onZap,
			onChat: (msg) => ticker.say(msg),
			onSwitch: (on, name) => (name ? ticker.hush(name) : !on && ticker.hush()),
		});
		let satelliteAt = satelliteIn();
		let roadAt = roadIn();
		await idle(Math.min(FIRST_MS, every));
		for (;;) {
			try {
				// one or the other: the globe stays home while there is something to see over it
				if (queue.length) await launch(queue.shift());
				else if (Date.now() > satelliteAt) {
					await sky.satellite();
					satelliteAt = satelliteIn();
				} else if (Date.now() > roadAt) {
					sky.clearStars();
					await road.drive(() => queue.length > 0); // a zap puts its foot down
					roadAt = roadIn();
				} else await trip(pick());
				if (!queue.length) await refresh();
			} catch (e) {
				console.warn("map tour", e); // a broadcast goes on
			}
			await idle(every);
		}
	})();
}
