import WebSocket from "ws";
import { placeOfNote, verifyEvent } from "./nostr.mjs";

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
// the ones that still have a post from half a year ago, which the biggest often do not
const DEEP_RELAYS = NOTES_RELAYS.length ? [] : ["wss://relay.ditto.pub", "wss://relay.nostr.net"];
if (!NOTES_RELAYS.length) NOTES_RELAYS.push("wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net");
const TIMEOUT_MS = 5000;
const NOTE_KIND = 1;

// `until`: only older than this. `keep`: which are worth checking the signature of.
// `out.oldest` is the oldest seen at all, kept or not, for asking for the page before.
function fromRelay(url, pubkey, limit, { until = 0, kinds = [NOTE_KIND], keep = null } = {}) {
	return new Promise((resolve) => {
		const out = [];
		out.oldest = 0;
		out.answered = false; // told us that was all, rather than refusing or going quiet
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
				ws.send(JSON.stringify(["REQ", sub, { kinds, authors: [pubkey], limit, ...(until ? { until } : {}) }]));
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
			if (f[0] === "EOSE") out.answered = true;
			if (f[0] === "EOSE" || f[0] === "CLOSED") return finish();
			if (f[0] !== "EVENT") return;
			const ev = f[2];
			// a relay answering with somebody else's note, or a forged one, is not this
			// person's note
			if (!ev || !kinds.includes(ev.kind) || ev.pubkey !== pubkey) return;
			if (Number.isFinite(ev.created_at) && (!out.oldest || ev.created_at < out.oldest)) out.oldest = ev.created_at;
			if (keep && !keep(ev)) return;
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

// Everybody's map from everybody's history. The live subscription only knows what was
// posted while it was listening, so a person's older places were on their own map and
// nobody else's. Whoever's profile somebody looks up is put in line here, and what they
// have posted with a place on it is read back from the general relays: a few people at a
// time, once a day each. Nothing is written down about who was looked up.
const FILL_GAP_MS = 1500;
const FILL_AT_ONCE = 3;
const FILL_AGAIN_MS = 24 * 60 * 60_000;
const FILL_PAGES = 8;
const FILL_PAGE = 500;
const FILL_QUEUE = 1000;
const FILL_KNOWN = 20_000;
const DELETE_KIND = 5;

// take(ev): what to do with each note (and then each deletion), already verified
export function createNoteFiller({ take, relays = [...NOTES_RELAYS, ...DEEP_RELAYS], gapMs = FILL_GAP_MS }) {
	const known = new Map(); // pubkey -> when, oldest first
	const queue = [];
	let busy = 0;

	async function fill(pk) {
		let answers = 0;
		const got = new Map();
		const keep = (ev) => !got.has(ev.id) && (ev.kind === DELETE_KIND || !!placeOfNote(ev));
		await Promise.all(
			relays.map(async (url) => {
				let until = 0;
				for (let i = 0; i < FILL_PAGES; i++) {
					const page = await fromRelay(url, pk, FILL_PAGE, { until, kinds: [NOTE_KIND, DELETE_KIND], keep });
					for (const ev of page) got.set(ev.id, ev);
					if (page.answered && i === 0) answers++;
					if (!page.oldest || (until && page.oldest > until)) return;
					until = page.oldest - 1;
				}
			}),
		);
		// the notes first: a deletion only removes what is there
		for (const ev of [...got.values()].sort((a, b) => a.kind - b.kind)) take(ev);
		if (!answers) known.delete(pk); // nobody to ask just now is not an answer
	}

	async function next() {
		if (busy >= FILL_AT_ONCE || !queue.length) return;
		busy++;
		try {
			await fill(queue.shift());
		} catch (e) {
			console.error("[notes] could not read somebody's history:", e.message);
		}
		setTimeout(() => {
			busy--;
			next();
		}, gapMs).unref();
	}

	return {
		// `first`: somebody is looking at this very person, not at a list they are in
		want(pubkey, first = false) {
			const pk = String(pubkey || "").toLowerCase();
			if (!/^[0-9a-f]{64}$/.test(pk) || (!first && queue.length >= FILL_QUEUE)) return;
			const waiting = queue.indexOf(pk);
			if (waiting >= 0) {
				if (first) queue.unshift(...queue.splice(waiting, 1));
				return;
			}
			if (Date.now() - (known.get(pk) || 0) < FILL_AGAIN_MS) return;
			known.delete(pk);
			known.set(pk, Date.now());
			if (known.size > FILL_KNOWN) known.delete(known.keys().next().value);
			if (first) queue.unshift(pk);
			else queue.push(pk);
			next();
		},
	};
}
