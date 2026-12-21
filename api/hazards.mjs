// HAZARD ALERTS: earthquakes, storms, floods, eruptions, wildfires and the US weather
// service's time-critical warnings, posted by the bot into the geohash channels near
// them - as an ordinary kind-20000 message, the same for every client.
//
// ON unless GLUB_HAZARDS=0.
//
// --- what it is not ------------------------------------------------------------------
//
// A warning service. It polls public feeds every few minutes, so it is never first and
// is not trying to be. Every message names its source and says how old it is, and the
// time-critical ones say outright to follow local authorities. The aim is to be early
// enough to be relevant to the people talking in a room near something that happened.
//
// --- the sources (checked live when this was written, all free and keyless) -----------
//
//   USGS       earthquake.usgs.gov summary feeds (GeoJSON). Earthquakes, worldwide.
//   GDACS      gdacs.org events API (GeoJSON). Tropical cyclones, floods, volcanoes and
//              wildfires, ORANGE and RED alert levels only - GDACS's own judgement of
//              humanitarian impact is the curation. Its earthquakes are ignored: USGS
//              has them sooner and in more detail, and two sources for one hazard is
//              the same quake announced twice.
//   NWS        api.weather.gov active alerts, US only, and only the time-critical
//              kinds (tornado, extreme wind, flash flood emergency-grade, tsunami,
//              immediate evacuation, fire). NWS asks for a User-Agent naming a contact.
//
// --- who hears about it ---------------------------------------------------------------
//
// Every event has an AREA: a centre and a radius that grows with how big it is (see the
// tables below). A channel is in the area when its cell's centre is within the radius
// plus half the cell's width - and only when the cell is not much bigger than the area
// itself, so a modest quake in the corner of a continent-sized 2-character channel does
// not announce itself to that whole continent.
//
// Delivery is to people, not to geography:
//
//   AT ONCE    every in-area channel somebody has spoken in within the last 45 minutes.
//   LATER      while the event is still relevant (its window, below), the first time
//              anybody speaks in an in-area channel that has not heard about it yet.
//              The same idea as !shout: it reaches rooms in the order people turn up.
//   NEVER      a channel nobody is in. Nothing is posted into an empty room.
//
// ONCE per event per channel, recorded on disk, so a deploy's restart does not repeat
// anything. Time-critical warnings are delivered AT ONCE only, never later, and never
// after the warning itself expires: an hour-old tornado warning is worse than none.
//
// --- the safeguards ------------------------------------------------------------------
//
//   - at most PER_CHANNEL_HOUR alerts into one channel in an hour; anything beyond that
//     is counted and mentioned in that channel's next alert ("+3 more nearby") instead
//     of posted - this is what keeps an aftershock sequence from becoming a flood
//   - at most GLOBAL_PER_10MIN alert messages across all channels in ten minutes
//   - a magnitude revised after the fact is not re-announced; a GDACS event is
//     announced again only if its alert level goes UP (orange -> red)
//   - nothing older than its window is announced, so the first poll after a restart
//     does not dig up yesterday

import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { geohashCell, haversineKm, encodeGeohash } from "../public/js/nostr/geohash.js";

const USGS_URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson";
const GDACS_URL = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH";
const NWS_URL = "https://api.weather.gov/alerts/active";
const USER_AGENT = "glub.chat hazard alerts (https://glub.chat)";

const ACTIVE_WINDOW_SEC = 45 * 60; // "somebody is here" for the at-once delivery
const URGENT_ACTIVE_SEC = 30 * 60; // ...and a little tighter for the time-critical kind
const PER_CHANNEL_HOUR = 3;
const GLOBAL_PER_10MIN = 60;
const MAX_CHANNELS_PER_EVENT = 300;
const DELIVERY_GAP_MS = 400; // between messages, so a big event is not a burst of hundreds

// EARTHQUAKES: M4.5 and up (the USGS feed's own floor), with the area and the window
// growing with magnitude. Below 4.5 a quake is rarely felt far beyond its epicentre;
// M4.5 is felt nearby, M6 regionally, M7+ across a country.
const QUAKE_BANDS = [
	{ min: 7.5, radiusKm: 1500, windowH: 48 },
	{ min: 6.5, radiusKm: 800, windowH: 24 },
	{ min: 5.5, radiusKm: 400, windowH: 8 },
	{ min: 4.5, radiusKm: 150, windowH: 2 },
];

// GDACS, by hazard and alert level. A cyclone's position is a single point (where it is
// now), so its area is a generous circle around it.
const GDACS_AREA = {
	TC: { Orange: 600, Red: 900, name: "tropical cyclone" },
	FL: { Orange: 250, Red: 400, name: "flood" },
	VO: { Orange: 150, Red: 300, name: "volcano" },
	WF: { Orange: 100, Red: 200, name: "wildfire" },
};
const GDACS_WINDOW_H = 24; // after its last update
const GDACS_LOOKBACK_DAYS = 14;
const GDACS_TIMEOUT_MS = 60_000; // see poll(): it is slow, and polled rarely enough to wait

// NWS: the time-critical kinds. Severe thunderstorm and ordinary flood warnings are left
// out - they are frequent enough that posting them would train people to ignore this.
// A flash flood warning qualifies only at the "considerable" or "catastrophic" damage
// threat the weather service itself attaches.
const NWS_EVENTS = ["Tornado Warning", "Extreme Wind Warning", "Flash Flood Warning", "Tsunami Warning", "Evacuation Immediate", "Fire Warning"];
const NWS_MIN_RADIUS_KM = 10;
const NWS_MAX_ZONES = 8; // zone geometry fetched per alert that has no shape of its own

const POLL = { usgs: 2 * 60_000, gdacs: 10 * 60_000, nws: 2 * 60_000 };

// --- shapes --------------------------------------------------------------------------

// Every ring of a (Multi)Polygon, flattened to [lon, lat] points.
function polygonPoints(geom) {
	if (!geom) return [];
	if (geom.type === "Polygon") return geom.coordinates.flat();
	if (geom.type === "MultiPolygon") return geom.coordinates.flat(2);
	return [];
}

// A shape as a circle: the centre of its points, and the furthest point from it.
function circleOf(points) {
	const pts = points.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
	if (!pts.length) return null;
	const lat = pts.reduce((a, p) => a + p[1], 0) / pts.length;
	const lon = pts.reduce((a, p) => a + p[0], 0) / pts.length;
	let radiusKm = 0;
	for (const p of pts) radiusKm = Math.max(radiusKm, haversineKm({ lat, lon }, { lat: p[1], lon: p[0] }));
	return { lat, lon, radiusKm };
}

// Is this channel in the event's area? See the header for why the cell size matters.
export function channelInArea(geohash, ev) {
	let cell;
	try {
		cell = geohashCell(geohash);
	} catch {
		return false; // a word channel (or junk): no place to be near
	}
	const half = cell.spanKm / 2;
	if (half > Math.max(ev.radiusKm, 25)) return false; // the channel is far bigger than the event
	return haversineKm(cell, ev) <= ev.radiusKm + half;
}

// --- wording -------------------------------------------------------------------------

function ago(ms, nowMs) {
	const m = Math.max(0, Math.round((nowMs - ms) / 60_000));
	if (m < 1) return "just now";
	if (m < 60) return `${m} min ago`;
	const h = Math.round(m / 60);
	return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

// "16:00 UTC-08:00" from an ISO time with an offset - the issuing office's own clock,
// which is the one people in the warned area are on
function clockOf(iso) {
	const m = /T(\d\d:\d\d).*?(Z|[+-]\d\d:\d\d)$/.exec(String(iso || ""));
	if (!m) return "";
	return m[2] === "Z" ? `${m[1]} UTC` : `${m[1]} UTC${m[2]}`;
}

const clip = (s, n) => {
	const t = String(s || "").replace(/\s+/g, " ").trim();
	return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

// --- parsing each source into events --------------------------------------------------
//
// An event: { key, kind, lat, lon, radiusKm, at (ms it happened or was issued),
//             until (ms after which nobody new hears of it), urgent, text(nowMs) }

export function quakesFrom(geojson, nowMs) {
	const out = [];
	for (const f of geojson?.features || []) {
		const p = f?.properties || {};
		const [lon, lat, depth] = f?.geometry?.coordinates || [];
		const mag = Number(p.mag);
		if (!Number.isFinite(mag) || !Number.isFinite(lat) || !Number.isFinite(lon) || p.type !== "earthquake") continue;
		const band = QUAKE_BANDS.find((b) => mag >= b.min);
		if (!band) continue;
		const at = Number(p.time);
		const until = at + band.windowH * 3600_000;
		if (!Number.isFinite(at) || until < nowMs) continue;
		const url = typeof p.url === "string" && /^https:\/\//.test(p.url) ? p.url : "";
		out.push({
			key: `usgs:${f.id}`,
			kind: "earthquake",
			title: `M${mag.toFixed(1)} quake`,
			where: clip(p.place, 30),
			lat,
			lon,
			radiusKm: band.radiusKm,
			at,
			until,
			urgent: false,
			text: (n) =>
				[
					`⚠️ M${mag.toFixed(1)} earthquake`,
					clip(p.place, 70),
					[ago(at, n), Number.isFinite(depth) ? `depth ${Math.round(depth)} km` : ""].filter(Boolean).join(" - "),
					p.tsunami ? "offshore - see tsunami.gov for any warning" : "",
					url,
				]
					.filter(Boolean)
					.join("\n"),
		});
	}
	return out;
}

export function gdacsFrom(geojson, nowMs) {
	const out = [];
	for (const f of geojson?.features || []) {
		const p = f?.properties || {};
		const area = GDACS_AREA[p.eventtype];
		const level = p.alertlevel;
		if (!area || (level !== "Orange" && level !== "Red")) continue;
		if (String(p.iscurrent).toLowerCase() !== "true") continue;
		const [lon, lat] = f?.geometry?.coordinates || [];
		if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
		const updated = Date.parse(`${String(p.datemodified || "").replace(/Z?$/, "")}Z`);
		const at = Number.isFinite(updated) ? updated : nowMs;
		const until = at + GDACS_WINDOW_H * 3600_000;
		if (until < nowMs) continue;
		const report = typeof p.url?.report === "string" && /^https:\/\//.test(p.url.report) ? p.url.report : "";
		const where = clip(p.country || (p.affectedcountries || []).map((c) => c.countryname).join(", "), 60);
		out.push({
			// the level is part of the key: orange -> red is news, red -> red is not
			key: `gdacs:${p.eventtype}:${p.eventid}:${level}`,
			kind: area.name,
			// "Tropical Cyclone FUNG-WONG-25" -> "cyclone FUNG-WONG-25": the list line is short
			title: `${level.toLowerCase()}: ${clip(String(p.name || area.name).replace(/^tropical cyclone /i, "cyclone "), 24)}`,
			where: clip(p.country || area.name, 30),
			lat,
			lon,
			radiusKm: area[level],
			at,
			until,
			urgent: false,
			text: (n) =>
				[
					`⚠️ ${level.toLowerCase()} alert: ${clip(p.name || area.name, 60)}`,
					[clip(p.severitydata?.severitytext, 70), where].filter(Boolean).join(" - "),
					`updated ${ago(at, n)}`,
					report,
				]
					.filter(Boolean)
					.join("\n"),
		});
	}
	return out;
}

// NWS alerts need a shape; ones without a polygon of their own name zones, whose
// geometry is fetched (and cached) by the caller and passed in as `zoneShapes`.
export function nwsFrom(geojson, nowMs, zoneShapes = new Map()) {
	const out = [];
	for (const f of geojson?.features || []) {
		const p = f?.properties || {};
		if (!NWS_EVENTS.includes(p.event) || p.status !== "Actual" || p.messageType === "Cancel") continue;
		if (p.event === "Flash Flood Warning") {
			const threat = String((p.parameters?.flashFloodDamageThreat || [])[0] || "").toLowerCase();
			if (threat !== "considerable" && threat !== "catastrophic") continue;
		}
		const expires = Date.parse(p.ends || p.expires || "");
		if (!Number.isFinite(expires) || expires < nowMs) continue;
		const at = Date.parse(p.sent || p.effective || "") || nowMs;
		let pts = polygonPoints(f.geometry);
		if (!pts.length) for (const z of (p.affectedZones || []).slice(0, NWS_MAX_ZONES)) pts = pts.concat(zoneShapes.get(z) || []);
		const circle = circleOf(pts);
		if (!circle) continue;
		const until = clockOf(p.ends || p.expires);
		out.push({
			key: `nws:${p.id}`,
			kind: p.event.toLowerCase(),
			title: p.event.toLowerCase(),
			where: clip(p.areaDesc, 30),
			lat: circle.lat,
			lon: circle.lon,
			radiusKm: Math.max(circle.radiusKm, NWS_MIN_RADIUS_KM),
			at,
			until: expires,
			urgent: true,
			zones: pts.length ? [] : (p.affectedZones || []).slice(0, NWS_MAX_ZONES),
			text: (n) =>
				[
					`⚠️ ${p.event.toUpperCase()}`,
					until ? `until ${until}` : "",
					clip(p.areaDesc, 90),
					`issued ${ago(at, n)} by ${clip(p.senderName || "NWS", 40)}`,
					"info only - follow local authorities",
				]
					.filter(Boolean)
					.join("\n"),
		});
	}
	return out;
}

// --- the service ----------------------------------------------------------------------

// The biggest channel an event would be posted into: the shortest geohash around its
// centre that still passes channelInArea's size rule. One you can join and expect
// the alert in, which a coarser one is not.
export function broadestChannel(ev) {
	for (let len = 1; len <= 7; len++) {
		const g = encodeGeohash(ev.lat, ev.lon, len);
		if (channelInArea(g, ev)) return g;
	}
	return encodeGeohash(ev.lat, ev.lon, 7);
}

export function createHazards({
	announce, // (content, geohash) -> posts as the bot
	statePath = "",
	fetcher = globalThis.fetch,
	urls = {},
	log = console.log,
	nowMs = () => Date.now(),
	gapMs = DELIVERY_GAP_MS,
} = {}) {
	const src = { usgs: urls.usgs || USGS_URL, gdacs: urls.gdacs || GDACS_URL, nws: urls.nws || NWS_URL };
	const lastHeard = new Map(); // geohash -> ms somebody last spoke there
	const events = new Map(); // key -> event (only while inside its window)
	let delivered = new Map(); // key -> { until, channels: Set }
	const perChannel = new Map(); // geohash -> { times: [ms], held: n }
	let globalTimes = [];
	const queue = []; // [event, geohash] waiting their turn
	let pumping = false;
	const zoneCache = new Map(); // zone url -> [[lon, lat]...]
	const stats = { polls: { usgs: 0, gdacs: 0, nws: 0 }, errors: { usgs: 0, gdacs: 0, nws: 0 }, sent: 0, held: 0, events: 0 };
	// Each source's last word, for !hazards. A source that is failing and a source that
	// is merely quiet both contribute nothing to the list, and without this they looked
	// the same: "nothing from gdacs" could mean no cyclones or a blocked request.
	//   okAt     when its last successful poll landed (0 = never)
	//   count    how many qualifying events that poll turned up (before the window and
	//            the area rules decide which are worth announcing)
	//   error    the last failure's message, cleared by the next success
	const health = { usgs: { okAt: 0, count: 0, error: "", errorAt: 0 }, gdacs: { okAt: 0, count: 0, error: "", errorAt: 0 }, nws: { okAt: 0, count: 0, error: "", errorAt: 0 } };

	// --- what was already said, across restarts
	try {
		const raw = JSON.parse(readFileSync(statePath, "utf8"));
		for (const [k, v] of Object.entries(raw.delivered || {})) {
			if (v && Number(v.until) > nowMs()) delivered.set(k, { until: Number(v.until), channels: new Set(v.channels || []) });
		}
	} catch {}
	let dirty = false;
	let saveTimer = null;
	function save() {
		if (!statePath) return;
		const obj = { delivered: {} };
		for (const [k, v] of delivered) obj.delivered[k] = { until: v.until, channels: [...v.channels] };
		try {
			writeFileSync(`${statePath}.tmp`, JSON.stringify(obj));
			renameSync(`${statePath}.tmp`, statePath);
			dirty = false;
		} catch (e) {
			log(`[hazards] could not save state: ${e.message}`);
		}
	}
	function changed() {
		dirty = true;
		if (saveTimer) return;
		saveTimer = setTimeout(() => {
			saveTimer = null;
			if (dirty) save();
		}, 3000);
		saveTimer.unref?.();
	}

	function prune() {
		const n = nowMs();
		for (const [k, e] of events) if (e.until < n) events.delete(k);
		for (const [k, d] of delivered) if (d.until < n) delivered.delete(k), changed();
	}

	// --- the per-channel and global caps
	function allowed(geo) {
		const n = nowMs();
		globalTimes = globalTimes.filter((t) => n - t < 10 * 60_000);
		if (globalTimes.length >= GLOBAL_PER_10MIN) return "global";
		const pc = perChannel.get(geo) || { times: [], held: 0 };
		pc.times = pc.times.filter((t) => n - t < 3600_000);
		perChannel.set(geo, pc);
		if (pc.times.length >= PER_CHANNEL_HOUR) return "channel";
		return "";
	}

	// Mark it as handled for this channel either way - a held alert is not retried, it
	// is counted and mentioned in the channel's next one.
	function deliver(ev, geo) {
		const d = delivered.get(ev.key) || { until: ev.until, channels: new Set() };
		if (d.channels.has(geo)) return;
		d.channels.add(geo);
		delivered.set(ev.key, d);
		changed();
		queue.push([ev, geo]);
		pump();
	}

	async function pump() {
		if (pumping) return;
		pumping = true;
		try {
			while (queue.length) {
				const [ev, geo] = queue.shift();
				const n = nowMs();
				if (ev.until < n) continue; // ran out of time while queued
				const why = allowed(geo);
				const pc = perChannel.get(geo);
				if (why) {
					if (why === "channel") pc.held++;
					stats.held++;
					log(`[hazards] held ${ev.key} for #${geo} (${why} cap)`);
					continue;
				}
				let text = ev.text(n);
				if (pc.held) {
					text += `\n(+${pc.held} more nearby alert${pc.held === 1 ? "" : "s"} in the last hour)`;
					pc.held = 0;
				}
				pc.times.push(n);
				globalTimes.push(n);
				stats.sent++;
				announce(text, geo);
				log(`[hazards] ${ev.key} -> #${geo}`);
				if (queue.length && gapMs) await new Promise((r) => setTimeout(r, gapMs));
			}
		} finally {
			pumping = false;
		}
	}

	// The channels to tell right now about a newly seen event.
	function activeChannelsIn(ev) {
		const n = nowMs();
		const window = (ev.urgent ? URGENT_ACTIVE_SEC : ACTIVE_WINDOW_SEC) * 1000;
		const out = [];
		for (const [geo, t] of lastHeard) {
			if (n - t > window) continue;
			if (channelInArea(geo, ev)) out.push(geo);
			if (out.length >= MAX_CHANNELS_PER_EVENT) break;
		}
		return out;
	}

	function admit(list) {
		let fresh = 0;
		for (const ev of list) {
			if (events.has(ev.key)) {
				events.get(ev.key).until = ev.until; // a warning extended, a storm updated
				continue;
			}
			events.set(ev.key, ev);
			fresh++;
			for (const geo of activeChannelsIn(ev)) deliver(ev, geo);
		}
		stats.events = events.size;
		return fresh;
	}

	// --- polling
	async function getJson(url, headers = {}, timeoutMs = 20_000) {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), timeoutMs);
		try {
			const res = await fetcher(url, { headers: { "user-agent": USER_AGENT, accept: "application/geo+json, application/json", ...headers }, signal: ctl.signal });
			if (!res.ok) throw new Error(`http ${res.status}`);
			// GDACS answers 204 with no body when nothing matches, which is most days
			if (res.status === 204) return { features: [] };
			const body = await res.text();
			// A web page where data should be is how a BLOCKED request usually looks - a
			// bot-check or "access denied" page served with a 200 - so it is named as that
			// rather than surfacing as a JSON parser's complaint about a "<".
			if (/^\s*</.test(body)) throw new Error(`sent a web page, not data (http ${res.status}) - blocked?`);
			return body.trim() ? JSON.parse(body) : { features: [] };
		} finally {
			clearTimeout(timer);
		}
	}

	async function poll(name) {
		stats.polls[name]++;
		try {
			const n = nowMs();
			let list = [];
			if (name === "usgs") list = quakesFrom(await getJson(src.usgs), n);
			else if (name === "gdacs") {
				const from = new Date(n - GDACS_LOOKBACK_DAYS * 86400_000).toISOString().slice(0, 10);
				const q = `?eventlist=${Object.keys(GDACS_AREA).join(";")}&alertlevel=Orange;Red&fromdate=${from}`;
				// GDACS IS SLOW AND FLAKY: measured at 6 to 35 seconds an answer, and the odd
				// stray 400 for a request that succeeds a moment later. Under the 20s every
				// other source gets, it failed most polls and got through only when it was
				// quick. It is polled every ten minutes, so it can afford a minute - and one
				// retry for a timeout, a 400 or a server error.
				const url = src.gdacs + (src.gdacs.includes("?") ? "" : q);
				let body;
				try {
					body = await getJson(url, {}, GDACS_TIMEOUT_MS);
				} catch (e) {
					if (!/timed out|aborted|http (400|5\d\d)/i.test(`${e?.name} ${e?.message}`)) throw e;
					body = await getJson(url, {}, GDACS_TIMEOUT_MS);
				}
				list = gdacsFrom(body, n);
			} else {
				const q = `?status=actual&message_type=alert,update&event=${NWS_EVENTS.map(encodeURIComponent).join(",")}`;
				const body = await getJson(src.nws + (src.nws.includes("?") ? "" : q));
				// zone shapes for alerts that came without a polygon of their own
				for (const f of body?.features || []) {
					if (f?.geometry || !NWS_EVENTS.includes(f?.properties?.event)) continue;
					for (const z of (f.properties.affectedZones || []).slice(0, NWS_MAX_ZONES)) {
						if (zoneCache.has(z) || !/^https:\/\/api\.weather\.gov\/zones\//.test(z)) continue;
						try {
							zoneCache.set(z, polygonPoints((await getJson(z)).geometry));
						} catch {
							zoneCache.set(z, []);
						}
						if (zoneCache.size > 2000) zoneCache.delete(zoneCache.keys().next().value);
					}
				}
				list = nwsFrom(body, n, zoneCache);
			}
			prune();
			health[name] = { okAt: n, count: list.length, error: "", errorAt: 0 };
			const fresh = admit(list);
			if (fresh) log(`[hazards] ${name}: ${fresh} new event(s), ${events.size} live`);
		} catch (e) {
			stats.errors[name]++;
			health[name] = { ...health[name], error: String(e?.name === "AbortError" ? "timed out" : e?.message || e).replace(/\s+/g, " ").trim().slice(0, 80), errorAt: nowMs() };
			if (stats.errors[name] <= 3 || stats.errors[name] % 30 === 0) log(`[hazards] ${name} poll failed: ${e.message}`);
		}
	}

	const timers = [];
	function start({ intervals = POLL, firstDelayMs = 15_000 } = {}) {
		for (const name of Object.keys(intervals)) {
			const t0 = setTimeout(() => poll(name), firstDelayMs);
			const t = setInterval(() => poll(name), intervals[name]);
			t0.unref?.();
			t.unref?.();
			timers.push(t0, t);
		}
		log(`[hazards] watching usgs, gdacs and nws (one message per event per active channel nearby)`);
	}

	return {
		start,
		poll,
		// Somebody spoke in `geo`: remember it, and tell them about anything nearby
		// they have not heard about. The LATER half of delivery - never for urgent ones.
		noteActivity(geo) {
			if (!geo) return;
			lastHeard.set(geo, nowMs());
			if (lastHeard.size > 20000) lastHeard.delete(lastHeard.keys().next().value);
			for (const ev of events.values()) {
				if (ev.urgent || ev.until < nowMs()) continue;
				if (delivered.get(ev.key)?.channels.has(geo)) continue;
				if (channelInArea(geo, ev)) deliver(ev, geo);
			}
		},
		stats: () => ({ ...stats, events: events.size, channelsHeard: lastHeard.size, health }),
		// [{ name, ok, count, error, okAgoMs }] - each source's state, for !hazards
		sources() {
			const n = nowMs();
			return Object.entries(health).map(([name, h]) => ({
				name,
				ok: !!h.okAt && !h.error,
				polled: !!h.okAt || !!h.errorAt,
				count: h.count,
				error: h.error,
				okAgoMs: h.okAt ? n - h.okAt : null,
			}));
		},
		// what is being watched right now, for !hazards: time-critical warnings first,
		// then the biggest areas, then the newest
		pending() {
			const n = nowMs();
			return [...events.values()]
				.filter((e) => e.until > n)
				.sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.radiusKm - a.radiusKm || b.at - a.at)
				.map((e) => ({
					title: e.title || e.kind,
					where: e.where || "",
					// newest first: a Set keeps insertion order, which is delivery order
					channels: [...(delivered.get(e.key)?.channels || [])].reverse(),
					geohash: broadestChannel(e),
					radiusKm: Math.round(e.radiusKm),
					urgent: e.urgent,
					leftMs: e.until - n,
					told: delivered.get(e.key)?.channels.size || 0,
				}));
		},
		stop() {
			for (const t of timers) clearTimeout(t), clearInterval(t);
			if (dirty) save();
		},
	};
}
