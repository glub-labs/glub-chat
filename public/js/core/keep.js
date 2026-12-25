// What is kept on this device so the next visit starts with something on screen: the last
// page of your own feed, and the profiles of the people in it. A convenience only - the
// relays stay the source of truth, and everything here is asked about again.

import { profileCache, profileFetchedAt } from "./state.js";

const FEED_KEY = "glub_feed_v1:";
const FEED_MAX = 40;
const FEED_CHARS = 250_000;
const FEED_AGE_MS = 3 * 86400_000; // older than this is not "where you left off"
const PROFILES_KEY = "glub_profiles_v1";
const PROFILES_MAX = 300;
const PROFILES_CHARS = 400_000;

let stopped = false; // after a wipe nothing here may be written back

// `events`: the feed's posts as signed; `quotes`: the ones they answer or quote, so the
// cards above them are there too
export function keepFeed(mode, pk, events, quotes = []) {
	if (stopped || !events.length) return;
	const fit = (list, max) => {
		const out = [];
		let size = 0;
		for (const ev of list) {
			const n = JSON.stringify(ev).length;
			if (size + n > max) continue;
			size += n;
			out.push(ev);
		}
		return out;
	};
	try {
		localStorage.setItem(
			FEED_KEY + mode,
			JSON.stringify({ pk, at: Date.now(), events: fit(events.slice(0, FEED_MAX), FEED_CHARS), quotes: fit(quotes, FEED_CHARS / 2) }),
		);
	} catch {}
}

export function keptFeed(mode, pk) {
	try {
		const d = JSON.parse(localStorage.getItem(FEED_KEY + mode) || "null");
		if (d && d.pk === pk && Date.now() - d.at < FEED_AGE_MS && Array.isArray(d.events)) return { events: d.events, quotes: d.quotes || [] };
	} catch {}
	return { events: [], quotes: [] };
}

let saving = 0;
export function keepProfiles() {
	if (saving || stopped) return;
	saving = setTimeout(() => {
		saving = 0;
		if (stopped) return;
		// most recently looked up first, until it is full
		const rows = [...profileCache].filter(([, p]) => p).map(([pk, p]) => [pk, profileFetchedAt.get(pk) || 0, p]);
		rows.sort((a, b) => b[1] - a[1]);
		let size = 0;
		const out = [];
		for (const row of rows.slice(0, PROFILES_MAX)) {
			size += JSON.stringify(row).length;
			if (size > PROFILES_CHARS) break;
			out.push(row);
		}
		try {
			localStorage.setItem(PROFILES_KEY, JSON.stringify(out));
		} catch {}
	}, 4000);
}

export function loadKeptProfiles() {
	try {
		for (const [pk, at, p] of JSON.parse(localStorage.getItem(PROFILES_KEY) || "[]")) {
			if (!/^[0-9a-f]{64}$/.test(pk) || !p || typeof p !== "object" || profileCache.has(pk)) continue;
			profileCache.set(pk, p);
			profileFetchedAt.set(pk, Number(at) || 0);
		}
	} catch {}
}

export function stopKeeping() {
	stopped = true;
	clearTimeout(saving);
}
