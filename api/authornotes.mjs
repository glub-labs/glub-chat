import WebSocket from "ws";
import { verifyEvent } from "./nostr.mjs";

// One person's recent notes (kind 1), fetched from general relays on demand - for
// `!notes @name` / `!notes npub1...`.
//
// The note cache in store.mjs only holds LOCATION notes (it is keyed by geohash), and
// most people's notes are not that. So this asks a few big relays directly, the way a
// client's person page does: one REQ per relay for `authors: [pk]`, gathered until each
// relay says EOSE or the timeout lands, signatures verified, deduped, newest first.
//
// One-shot sockets rather than a held pool: the command is rare, and a pool kept open
// for it would be the bot holding several idle connections forever to answer a
// question asked a few times a day.
//
// GLUB_NOTES_RELAYS (comma-separated) points this elsewhere - a test runs a local
// relay instead of the real network.
const NOTES_RELAYS = (process.env.GLUB_NOTES_RELAYS || "")
	.split(",")
	.map((s) => s.trim())
	.filter(Boolean);
if (!NOTES_RELAYS.length) NOTES_RELAYS.push("wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net");
const TIMEOUT_MS = 5000;
const NOTE_KIND = 1;

function fromRelay(url, pubkey, limit) {
	return new Promise((resolve) => {
		const out = [];
		let ws;
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			try {
				ws?.close();
			} catch {}
			resolve(out);
		};
		const timer = setTimeout(finish, TIMEOUT_MS);
		const sub = "n" + Math.random().toString(36).slice(2, 10);
		try {
			ws = new WebSocket(url);
		} catch {
			return finish();
		}
		ws.on("error", finish); // an unhandled "error" would take the process down
		ws.on("close", finish);
		ws.on("open", () => {
			try {
				ws.send(JSON.stringify(["REQ", sub, { kinds: [NOTE_KIND], authors: [pubkey], limit }]));
			} catch {
				finish();
			}
		});
		ws.on("message", (data) => {
			let f;
			try {
				f = JSON.parse(data.toString());
			} catch {
				return;
			}
			if (!Array.isArray(f) || f[1] !== sub) return;
			if (f[0] === "EOSE" || f[0] === "CLOSED") return finish();
			if (f[0] !== "EVENT") return;
			const ev = f[2];
			// a relay answering with somebody else's note, or a forged one, is not this
			// person's note
			if (!ev || ev.kind !== NOTE_KIND || ev.pubkey !== pubkey) return;
			if (!verifyEvent(ev)) return;
			out.push(ev);
		});
	});
}

// (pubkey hex, limit) -> newest-first notes, [] when nothing answered. Never throws.
export async function fetchAuthorNotes(pubkey, limit = 100, relays = NOTES_RELAYS) {
	const pk = String(pubkey || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(pk)) return [];
	const lists = await Promise.all(relays.map((u) => fromRelay(u, pk, limit)));
	const byId = new Map();
	for (const list of lists) for (const ev of list) byId.set(ev.id, ev);
	return [...byId.values()].sort((a, b) => b.created_at - a.created_at).slice(0, limit);
}
