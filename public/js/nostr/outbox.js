// The outbox: everything this client signs and sends on the user's behalf - chat
// messages, DMs, guild messages, live room lines, notes and their replies, deletions,
// edits, reactions, cache logs, the profile and the follow list. Each is a signed
// event and the relays it belongs on, so one queue serves all of them.
//
// A send used to be one broadcast on whatever sockets happened to be open at the
// moment. On a patchy connection that is often none, or one that drops a second
// later, and the event never existed anywhere but in memory. Now every event goes in
// here and is re-sent - the identical signed event, so a relay that already has it
// just says so - until CONFIRM_RELAYS relays have answered OK. Kept in localStorage,
// so a reload, a closed sheet or a dead tab does not lose it either.
//
// Retries are BATCHED: everything due goes out together, one socket per relay, so a
// phone that queued fifty messages in a tunnel opens a dozen sockets when it comes out,
// not six hundred.
//
// Confirmed events are dropped, except those sent with `keep` - note reactions and
// deletions, which the notes sheet lays over what relays send back so our own cannot
// vanish just because a busy place's request filled its limit with other people's.

import { openPool } from "./authorNotes.js";

const STORAGE_KEY = "glub_note_outbox_v1"; // the name it was born with; kept so nothing queued is lost
const MAX_ITEMS = 400;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000; // default lifetime: long past any useful retry
const CONFIRM_RELAYS = 2; // two relays holding it is "on the network", not "on one box"
const SETTLE_MS = 5000; // how long one round waits for OKs before closing its sockets
// quick rounds first, then a slow jittered background cadence - never giving up
// inside an item's lifetime, because a phone can be out of signal for an hour
const QUICK_DELAYS_MS = [3000, 8000, 20000];
const SLOW_MIN_MS = 30_000;
const SLOW_MAX_MS = 60_000;
const MAX_RELAYS = 20;

// id -> { ev, relays: [url], okBy: [url], at, done, tag, keep, ttl, tries, nextAt }
const items = new Map();
const listeners = new Set();
let pumpTimer = null;
// Rounds can overlap: a new send goes out at once rather than waiting for a round that
// is still sitting on sockets. An item is in at most one round at a time (`flying`).
const rounds = new Set(); // settle(true) of each round in progress

// one spelling per relay: ws.url adds a trailing slash the caller's list may not have,
// and comparing the two treated a relay that had already said OK as one that had not
const norm = (u) => String(u || "").trim().replace(/\/+$/, "").toLowerCase();

const lifetime = (it) => it.ttl || KEEP_MS;
const expired = (it, now = Date.now()) => it.at + lifetime(it) <= now;

function load() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
		if (!Array.isArray(raw)) return;
		for (const it of raw) {
			if (!it || !it.ev || typeof it.ev.id !== "string" || !Array.isArray(it.relays) || !(it.at > 0)) continue;
			const rec = {
				ev: it.ev,
				relays: it.relays.map(norm).filter(Boolean).slice(0, MAX_RELAYS),
				okBy: Array.isArray(it.okBy) ? it.okBy.map(norm) : [],
				at: it.at,
				done: !!it.done,
				tag: typeof it.tag === "string" ? it.tag : "",
				// items from before `keep` existed were all note reactions and deletions
				keep: it.keep === undefined ? true : !!it.keep,
				ttl: Number(it.ttl) || 0,
				tries: 0,
				nextAt: 0,
			};
			if (expired(rec) || (rec.done && !rec.keep)) continue;
			items.set(it.ev.id, rec);
		}
	} catch {}
}

let saveTimer = null;
let wiped = false; // panic wipe: nothing is sent or written again this page load
function save() {
	if (wiped) return;
	clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		const rows = [...items.values()].map(({ ev, relays, okBy, at, done, tag, keep, ttl }) => ({ ev, relays, okBy, at, done, tag, keep, ttl }));
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
		} catch {
			// out of room: shed what is already confirmed and try once more - what has
			// not gone out yet is the one thing this file must not drop
			try {
				localStorage.setItem(STORAGE_KEY, JSON.stringify(rows.filter((r) => !r.done)));
			} catch {}
		}
	}, 300);
}

function changed() {
	save();
	for (const fn of listeners) {
		try {
			fn();
		} catch {}
	}
}

function trim() {
	const now = Date.now();
	for (const [id, it] of items) if (expired(it, now)) items.delete(id);
	// over the cap: the oldest CONFIRMED go first - an unsent one is never the one
	// dropped while a sent one could be instead
	if (items.size <= MAX_ITEMS) return;
	const order = [...items.values()].sort((a, b) => b.done - a.done || a.at - b.at);
	for (const it of order) {
		if (items.size <= MAX_ITEMS) break;
		items.delete(it.ev.id);
	}
}

function needed(it) {
	return Math.min(CONFIRM_RELAYS, it.relays.length || 1);
}

// a relay accepted it - in one of our own rounds, or on any other socket that happened
// to carry it (the notes sheet's, which report their OKs here)
function ack(id, url = "") {
	const it = items.get(id);
	if (!it || it.done) return;
	const u = norm(url) || `?${it.okBy.length}`;
	if (!it.okBy.includes(u)) it.okBy.push(u);
	if (it.okBy.length < needed(it)) return save();
	it.done = true;
	if (!it.keep) items.delete(id);
	changed();
}

function delayFor(tries) {
	return QUICK_DELAYS_MS[tries - 1] ?? SLOW_MIN_MS + Math.random() * (SLOW_MAX_MS - SLOW_MIN_MS);
}

function armPump() {
	clearTimeout(pumpTimer);
	pumpTimer = null;
	let next = Infinity;
	for (const it of items.values()) if (!it.done && !it.flying && it.nextAt < next) next = it.nextAt;
	if (next === Infinity) return;
	pumpTimer = setTimeout(pump, Math.max(0, next - Date.now()));
}

// one round: everything due, grouped by relay, one socket each
function pump() {
	pumpTimer = null;
	if (wiped) return;
	const now = Date.now();
	trim();
	const due = [...items.values()].filter((it) => !it.done && !it.flying && it.nextAt <= now);
	if (!due.length) return armPump();
	const byRelay = new Map(); // url -> [event]
	for (const it of due) {
		for (const u of it.relays) {
			if (it.okBy.includes(u)) continue;
			let list = byRelay.get(u);
			if (!list) byRelay.set(u, (list = []));
			list.push(it.ev);
		}
		// nowhere left to send it, yet not confirmed (a list shorter than it needs):
		// what it has is all it can get
		if (!it.relays.some((u) => !it.okBy.includes(u))) ack(it.ev.id);
	}
	for (const it of due) it.flying = true;
	const closers = [];
	for (const [url, events] of byRelay) {
		try {
			closers.push(
				openPool([url], {
					onOpen: (ws) => {
						for (const ev of events) {
							try {
								ws.send(JSON.stringify(["EVENT", ev]));
							} catch {}
						}
					},
					onFrame: (frame) => {
						// OK true, or turned away as a duplicate: either way it has it
						if (frame[0] === "OK" && (frame[2] || /^duplicate:/i.test(String(frame[3] || "")))) ack(String(frame[1] || ""), url);
					},
				}),
			);
		} catch {}
	}
	// `now` true: the connection just came back - these sockets were opened while it
	// was gone and are worth nothing, so close them and go again at once
	let settled = false;
	const settle = (now = false) => {
		if (settled) return;
		settled = true;
		clearTimeout(timer);
		rounds.delete(settle);
		for (const close of closers) close();
		const t = Date.now();
		for (const it of due) {
			it.flying = false;
			if (it.done || !items.has(it.ev.id)) continue;
			it.tries = (it.tries || 0) + 1;
			it.nextAt = now ? 0 : t + delayFor(it.tries);
		}
		save();
		armPump();
	};
	const timer = setTimeout(settle, SETTLE_MS);
	rounds.add(settle);
}

// everything unsent, now - the connection just came back
function flush() {
	for (const it of items.values()) if (!it.done) it.nextAt = 0;
	// rounds in progress opened their sockets while it was gone: close them and go again
	for (const settle of [...rounds]) settle(true);
	armPump();
}

export const outbox = {
	// Hold a signed event and keep sending it to `relays` until it is confirmed.
	//   sentNow    the caller just put it on its own open sockets, so the first retry
	//              waits a moment instead of sending the same thing twice at once
	//   tag        names what it is for ("<message>|<emoji>", "profile") so a row can
	//              ask whether its send is still going out - see pendingTag
	//   supersede  a newer send with the same tag replaces an older one still going
	//              out - right for an absolute state (a profile, an on/off reaction),
	//              wrong for bitchat's wire reactions, where each send is a TOGGLE
	//   keep       stay in the queue once confirmed, for overlaying (note reactions)
	//   ttlMs      how long to keep trying; a chat line a day late is no longer chat
	enqueue(ev, relays, { sentNow = false, tag = "", supersede = false, keep = false, ttlMs = 0 } = {}) {
		if (wiped || !ev || !ev.id || items.has(ev.id)) return;
		const list = [...new Set((relays || []).filter((u) => typeof u === "string" && /^wss?:\/\//i.test(u)).map(norm))].slice(0, MAX_RELAYS);
		if (tag && supersede) for (const [id, it] of items) if (it.tag === tag && id !== ev.id) this.cancel(id);
		const now = Date.now();
		items.set(ev.id, { ev, relays: list, okBy: [], at: now, done: false, tag, keep, ttl: ttlMs, tries: sentNow ? 1 : 0, nextAt: sentNow ? now + QUICK_DELAYS_MS[0] : 0 });
		trim();
		changed();
		armPump();
	},
	// stop sending one - a reaction taken back before it ever got out
	cancel(id) {
		if (!items.delete(id)) return;
		changed();
	},
	ack,
	// still trying to get it out
	isPending(id) {
		const it = items.get(id);
		return !!it && !it.done;
	},
	// the tags of everything held - what a repaint needs to find its rows
	tags() {
		return [...new Set([...items.values()].map((it) => it.tag).filter(Boolean))];
	},
	// is the latest send for this tag still on its way?
	pendingTag(tag) {
		if (!tag) return false;
		for (const it of items.values()) if (it.tag === tag && !it.done) return true;
		return false;
	},
	// unconfirmed events this relay has not accepted yet - for a socket that just
	// opened to carry on the spot (its OK comes back through ack)
	pendingFor(url) {
		const u = norm(url);
		const out = [];
		for (const it of items.values()) if (!it.done && it.relays.includes(u) && !it.okBy.includes(u)) out.push(it.ev);
		return out;
	},
	// unconfirmed events, for a feed that wants to show what is still on its way
	pending(kinds = null) {
		const out = [];
		for (const it of items.values()) if (!it.done && (!kinds || kinds.includes(it.ev.kind))) out.push(it.ev);
		return out;
	},
	flush,
	// PANIC WIPE: forget everything, stop every round, and make sure no pending save can
	// write the queue back after storage has been cleared. Called before the clear.
	wipe() {
		wiped = true;
		clearTimeout(saveTimer);
		clearTimeout(pumpTimer);
		for (const settle of [...rounds]) settle();
		items.clear();
		try {
			localStorage.removeItem(STORAGE_KEY);
		} catch {}
	},
	// every event held, sent or not, for laying over what the relays send back -
	// limited to `kinds` when given, so the notes sheet only sees its own
	events(kinds = null) {
		const all = [...items.values()].map((it) => it.ev);
		return kinds ? all.filter((ev) => kinds.includes(ev.kind)) : all;
	},
	onChange(fn) {
		listeners.add(fn);
		return () => listeners.delete(fn);
	},
};

// the names it has been imported by
export const noteOutbox = outbox;
export const reactionOutbox = outbox;

load();
trim();
// carry on with anything a previous page load did not get out, once the page settles
for (const it of items.values()) if (!it.done) it.nextAt = Date.now() + 1500;
armPump();
if (typeof window !== "undefined") {
	window.addEventListener("online", flush);
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") flush();
	});
}
