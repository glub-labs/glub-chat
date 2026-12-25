// The relay list, from wherever it can be had.
//
// It is bitchat's own list, and has to be: which relays a channel uses is worked out from
// it, so somebody with a different list would be talking where nobody is listening. But it
// lives on one address on GitHub, and when that did not answer there were no relays at
// all: with server assist on nobody noticed, and turning it off left nothing to read from.
//
// So: the copy kept from last time starts at once and is brought up to date behind it.
// Without one, GitHub is asked, then our server's copy, then the one shipped with the app.

import { DEFAULT_RELAY_CSV_URL, fetchRelayList } from "../nostr/relayList.js";
import { relayKey } from "../nostr/relayblock.js";
import { API_BASE } from "./config.js";

const KEY = "glub_relays_v1";
const FEW = 5; // fewer than this is not the list (a login page, half a file)
const HEAD_START_MS = 2500;
const HINT_WAIT_MS = 1000;
// What bitchat's list is copied from, every few weeks: tested every day, so a relay that
// has gone missing here is probably down. Only ever a hint about which to try last.
const TESTED_URL = "https://raw.githubusercontent.com/permissionlesstech/georelays/refs/heads/main/nostr_relays.csv";

const ask = async (url) => {
	const relays = await fetchRelayList(url);
	if (relays.length < FEW) throw new Error("no relays in it");
	return relays;
};

export function keptRelays() {
	try {
		const rows = JSON.parse(localStorage.getItem(KEY) || "[]");
		if (Array.isArray(rows) && rows.length >= FEW) return rows.map(([url, lat, lon, down]) => ({ url, lat, lon, ...(down ? { down: true } : {}) }));
	} catch {}
	return [];
}

// -> the newest list that can be had, or throws what GitHub said
export async function freshRelays() {
	const first = ask(DEFAULT_RELAY_CSV_URL);
	const testing = ask(TESTED_URL).catch(() => null);
	const backup = new Promise((resolve) => {
		const go = () => {
			clearTimeout(timer);
			resolve(ask(`${API_BASE}/api/relays.csv`).catch(() => ask("/data/relays.csv")));
		};
		const timer = setTimeout(go, HEAD_START_MS);
		first.then(() => clearTimeout(timer), go);
	});
	const relays = await Promise.any([first, backup]).catch(() => first);
	const tested = await Promise.race([testing, new Promise((r) => setTimeout(r, HINT_WAIT_MS))]);
	if (tested) {
		const up = new Set(tested.map((r) => relayKey(r.url)));
		// if most of ours are missing from it, it is not saying anything about ours
		const gone = relays.filter((r) => !up.has(relayKey(r.url)));
		if (gone.length < relays.length * 0.6) for (const r of gone) r.down = true;
	}
	try {
		localStorage.setItem(KEY, JSON.stringify(relays.map((r) => [r.url, r.lat, r.lon, r.down ? 1 : 0])));
	} catch {}
	return relays;
}

// likely to answer first; the order is otherwise left as it was
export const likelyFirst = (relays) => [...relays.filter((r) => !r.down), ...relays.filter((r) => r.down)];
