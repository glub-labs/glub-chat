// One connection per relay, shared by everything that asks a relay a question.
//
// Each lookup - a page of posts, a profile, a quoted note, the reactions on a page, its
// zaps - used to open its own sockets to every relay it asked and close them after.
// Opening a feed on a phone dialled three hundred and forty of them, the same relay up to
// twenty-eight times, and most of the wait was handshakes. Here a caller gets something
// that looks like a socket of its own (send, close), and behind it is the one that is
// already open.
//
// What the sharing takes care of:
//   - a relay allows so many subscriptions at once; past MAX_SUBS they wait their turn
//   - a connection nobody is using is kept a little while, for the next question
//   - a relay that will not connect is left alone for a time, not dialled for every lookup
//   - one that has gone silent, or slept through the phone being locked, is replaced
//
// The chat pool (relayPool.js), DMs and a place's notes keep sockets of their own: those
// are standing subscriptions with rules of their own about which relays and for how long.

const IDLE_MS = 30_000;
const CONNECT_MS = 7000;
const SILENT_MS = 9000; // asked something, and not one word back
const MAX_SUBS = 12; // most relays allow 20; some that say so allow fewer
const COOL_MS = [20_000, 60_000, 5 * 60_000]; // after a failed dial, then another...
const AWAY_MS = 15_000;

const links = new Map(); // address -> Link
const cooling = new Map(); // address -> { fails, until }

const address = (url) => {
	try {
		return new URL(url).href;
	} catch {
		return "";
	}
};

// WHICH RELAY HANDED OVER AN EVENT, by the event object itself: every copy is parsed
// fresh, so each knows its own relay, and nothing between here and a note has to carry it.
const heardFrom = new WeakMap();
export const relayOf = (ev) => heardFrom.get(ev) || "";

class Link {
	constructor(key) {
		this.key = key;
		this.users = new Set();
		this.subs = new Map(); // subscription id -> the user whose it is
		this.waiting = []; // { id, text, user } past MAX_SUBS
		this.sent = new Map(); // published event id -> user, for the relay's OK
		this.heard = 0;
		this.open = false;
		this.over = false;
		this.idle = 0;
		this.silence = 0;
		this.dialling = setTimeout(() => this.end(true), CONNECT_MS);
		try {
			this.ws = new WebSocket(key);
		} catch {
			setTimeout(() => this.end(true), 0);
			return;
		}
		this.ws.addEventListener("open", () => {
			if (this.over) return;
			clearTimeout(this.dialling);
			this.open = true;
			for (const u of [...this.users]) u.ready();
		});
		this.ws.addEventListener("error", () => this.end(!this.heard));
		this.ws.addEventListener("close", () => this.end(!this.heard));
		this.ws.addEventListener("message", (m) => this.hear(m.data));
	}

	hear(data) {
		if (this.over) return;
		if (!this.heard) cooling.delete(this.key);
		this.heard = Date.now();
		let frame;
		try {
			frame = JSON.parse(data);
		} catch {
			return;
		}
		if (!Array.isArray(frame)) return;
		const [type, id] = frame;
		if (type === "EVENT" && frame[2] && typeof frame[2] === "object") heardFrom.set(frame[2], this.key);
		const user = type === "OK" ? this.sent.get(id) : this.subs.get(id);
		if (type === "OK") this.sent.delete(id);
		if (type === "CLOSED") this.free(id);
		user?.frame(frame);
	}

	ask(id, text, user) {
		if (!this.subs.has(id) && this.subs.size >= MAX_SUBS) return void this.waiting.push({ id, text, user });
		this.subs.set(id, user);
		this.write(text);
		const at = Date.now();
		if (!this.silence) {
			this.silence = setTimeout(() => {
				this.silence = 0;
				if (this.heard < at) this.end(true);
			}, SILENT_MS);
		}
	}

	free(id) {
		if (!this.subs.delete(id)) return;
		while (this.waiting.length && this.subs.size < MAX_SUBS) {
			const next = this.waiting.shift();
			this.ask(next.id, next.text, next.user);
		}
	}

	drop(id) {
		this.waiting = this.waiting.filter((w) => w.id !== id);
		if (!this.subs.has(id)) return;
		this.write(JSON.stringify(["CLOSE", id]));
		this.free(id);
	}

	write(text) {
		try {
			if (this.ws.readyState === 1) this.ws.send(text);
		} catch {}
	}

	join(user) {
		clearTimeout(this.idle);
		this.users.add(user);
		// never inside the caller's own call: it has not been handed its close() yet
		if (this.open) setTimeout(() => user.ready(), 0);
	}

	leave(user) {
		if (!this.users.delete(user) || this.over) return;
		this.waiting = this.waiting.filter((w) => w.user !== user);
		for (const [id, u] of [...this.subs]) if (u === user) this.drop(id);
		for (const [id, u] of [...this.sent]) if (u === user) this.sent.delete(id);
		if (!this.users.size) this.idle = setTimeout(() => this.end(false), IDLE_MS);
	}

	end(failed) {
		if (this.over) return;
		this.over = true;
		if (links.get(this.key) === this) links.delete(this.key);
		clearTimeout(this.dialling);
		clearTimeout(this.silence);
		clearTimeout(this.idle);
		if (failed) {
			const fails = (cooling.get(this.key)?.fails || 0) + 1;
			cooling.set(this.key, { fails, until: Date.now() + COOL_MS[Math.min(fails, COOL_MS.length) - 1] });
		}
		try {
			this.ws?.close();
		} catch {}
		for (const u of [...this.users]) u.lost();
	}
}

// Ask every relay in the list. `onOpen(ws)` per relay as it is ready, `onFrame(frame, ws)`
// for what comes back to this caller, `onGone(ws)` once for each that will never answer.
// Returns close(), with a `count` of the relays being asked. Callbacks never run before
// this has returned.
export function openPool(relays, { onOpen, onFrame, onGone } = {}) {
	const keys = [...new Set((relays || []).map(address).filter(Boolean))];
	const now = Date.now();
	const resting = (k) => !links.has(k) && (cooling.get(k)?.until || 0) > now;
	const all = keys.every(resting); // nobody else to ask: try them after all
	const users = keys.map((key) => {
		let closed = false;
		let gone = false;
		let link = null;
		const mine = new Set(); // this caller's subscription ids on it
		const user = {
			url: key,
			get readyState() {
				return closed || gone ? 3 : link?.open ? 1 : 0;
			},
			send(text) {
				if (closed || gone || !link?.open) return;
				const [, type, id] = /^\["([A-Z]+)",(?:"([^"]*)")?/.exec(text) || [];
				if (type === "REQ") {
					mine.add(id);
					link.ask(id, text, user);
				} else if (type === "CLOSE") {
					mine.delete(id);
					link.drop(id);
				} else {
					if (type === "EVENT") link.sent.set(JSON.parse(text)[1]?.id, user);
					link.write(text);
				}
			},
			close() {
				if (closed) return;
				closed = true;
				link?.leave(user);
			},
			ready() {
				if (!closed && !gone) onOpen?.(user);
			},
			frame(f) {
				if (!closed && !gone) onFrame?.(f, user);
			},
			lost() {
				if (closed || gone) return;
				gone = true;
				onGone?.(user);
			},
		};
		if (resting(key) && !all) setTimeout(() => user.lost(), 0);
		else {
			link = links.get(key);
			if (!link) links.set(key, (link = new Link(key)));
			link.join(user);
		}
		return user;
	});
	const close = () => {
		for (const u of users) u.close();
	};
	close.count = users.length;
	return close;
}

// Ask, and wait for the answers: every event the relays hold for these filters, each
// filter its own subscription.
//
// Done when every relay has answered in full, refused, or gone. Short of that, once one
// has answered in full with something to show (or half of them have, with nothing) the
// rest get `graceMs`, and `timeoutMs` is the end whatever happens. An answer counts per
// RELAY ASKED: counting only those connected so far meant the first to connect could end
// the search for the rest, and a feed came up short or empty.
//
//   onEvent(ev, url)  -> true when it is one the caller is keeping
//   patient           finding nothing is only believed once everybody has answered
//   onAnswer()        a relay has answered in full: good moment to draw what there is
// Resolves with { asked, answered }, answered being relays that said anything at all.
export function collect(relays, filters, { onEvent, onAnswer, graceMs = 900, timeoutMs = 6000, patient = false, prefix = "glub-c" } = {}) {
	return new Promise((resolve) => {
		const base = `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
		const texts = filters.map((f, i) => [`${base}-${i}`, JSON.stringify(["REQ", `${base}-${i}`, f])]);
		const left = new Map(); // ws -> subscriptions it has not finished
		const settled = new Set();
		let answered = 0;
		let kept = 0;
		let grace = 0;
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(grace);
			clearTimeout(hard);
			close();
			resolve({ asked: close.count, answered });
		};
		const check = () => {
			if (settled.size >= close.count) return finish();
			if (!grace && answered && (kept || (!patient && answered >= close.count / 2))) grace = setTimeout(finish, graceMs);
		};
		const close = openPool(relays, {
			onOpen(ws) {
				left.set(ws, new Set(texts.map(([id]) => id)));
				for (const [, text] of texts) ws.send(text);
			},
			onFrame(frame, ws) {
				const [type, id, ev] = frame;
				if (done || !left.get(ws)?.has(id)) return;
				if (type === "EVENT") {
					if (ev?.id && onEvent(ev, ws.url)) kept++;
				} else if (type === "EOSE" || type === "CLOSED") {
					if (type === "EOSE") ws.send(JSON.stringify(["CLOSE", id])); // its place is free for another
					left.get(ws).delete(id);
					if (left.get(ws).size) return;
					settled.add(ws);
					if (type === "EOSE") {
						answered++;
						onAnswer?.();
					}
					check();
				}
			},
			onGone(ws) {
				settled.add(ws);
				check();
			},
		});
		const hard = setTimeout(finish, timeoutMs);
		if (!close.count) finish();
	});
}

// Connections that slept through the phone being locked still read as open and carry
// nothing. Let them all go: the next question dials afresh. The same when the network
// comes back, and then every relay deserves another try.
let hiddenAt = 0;
const letGo = () => {
	for (const link of [...links.values()]) link.end(false);
};
if (typeof document !== "undefined") {
	document.addEventListener("visibilitychange", () => {
		if (document.hidden) return void (hiddenAt = Date.now());
		if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) letGo();
		hiddenAt = 0;
	});
	window.addEventListener("online", () => {
		cooling.clear();
		letGo();
	});
}
