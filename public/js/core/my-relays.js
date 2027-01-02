// The relays somebody added themselves, on top of the ones picked by distance.
//
// On top, not instead: who is in a channel is decided by everybody using the relays
// nearest it, so a list that REPLACED those would be a way to sit in an empty room. What
// they add is read from and written to everywhere, whatever channel is open.
//
// They belong to "direct relays". Through the server api the client reads from the api,
// so there the list waits, kept, and counts for nothing.

import { isRelayBlocked, relayKey } from "../nostr/relayblock.js";
import { getAssistEnabled } from "./prefs.js";

const KEY = "glub_my_relays";
export const MY_RELAYS_MAX = 10; // each one is a connection held open all the time

// "relay.example.com", "wss://relay.example.com/", "https://..." -> one url, or "".
// Plain ws:// is for a relay on this very computer: a secure page may not open any other.
export function relayUrl(raw) {
	const s = String(raw || "").trim();
	if (!s || /\s/.test(s) || s.length > 200) return "";
	const typed = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s)?.[1].toLowerCase();
	if (typed && !["ws", "wss", "http", "https"].includes(typed)) return "";
	let u;
	try {
		u = new URL(typed ? s.replace(/^http/i, "ws") : `wss://${s}`);
	} catch {
		return "";
	}
	const here = /^(?:localhost|127\.0\.0\.1)$/.test(u.hostname);
	if (u.username || u.password || u.hash || !(here || /^[a-z0-9.-]+\.[a-z0-9-]{2,}$/i.test(u.hostname))) return "";
	if (!here) u.protocol = "wss:";
	return u.href.replace(/\/+$/, "");
}

let list = null;
export function savedRelays() {
	if (list) return list;
	list = [];
	try {
		const raw = JSON.parse(localStorage.getItem(KEY) || "[]");
		for (const r of Array.isArray(raw) ? raw : []) {
			const url = relayUrl(r);
			if (url && !list.some((x) => relayKey(x) === relayKey(url)) && list.length < MY_RELAYS_MAX) list.push(url);
		}
	} catch {}
	return list;
}

function save(next) {
	list = next;
	try {
		if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
		else localStorage.removeItem(KEY);
	} catch {}
}

export const isMyRelay = (url) => savedRelays().length > 0 && !getAssistEnabled() && savedRelays().some((u) => relayKey(u) === relayKey(url));
// the ones in use right now
export const myRelays = () => (getAssistEnabled() ? [] : savedRelays().filter((u) => !isRelayBlocked(u)));

// -> "" when added, or why not: "bad" | "have" | "full"
export function addMyRelay(raw) {
	const url = relayUrl(raw);
	if (!url) return "bad";
	const all = savedRelays();
	if (all.some((u) => relayKey(u) === relayKey(url))) return "have";
	if (all.length >= MY_RELAYS_MAX) return "full";
	save([...all, url]);
	return "";
}

export const removeMyRelay = (url) => save(savedRelays().filter((u) => u !== url));
