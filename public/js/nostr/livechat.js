// NIP-53 live chat: kind 1311, "Live Chat Message".
//
// A message is an ordinary signed note with one tag that matters: ["a", <address>] -
// the 30311 address of the stream it was said in. That is the whole binding. There is
// no room to join and no membership; a relay answers `{"#a": [address]}` with whatever
// was said there, and anybody may add to it.
//
// Nothing here touches the dom. app.js owns the pane; this owns what a message IS and
// which sockets they come from.
//
// WHERE THE CHAT IS is the one real problem, and it is why a room opens sockets of its
// own instead of only borrowing the pool's. The pool holds relays chosen by distance
// from a geohash; a stream's chat is published wherever its host's client put it -
// usually the handful named in the stream's own ["relays"] tag. Asking only the pool
// finds some of it on a good day and none of it on most. So a room reads from both:
// the pool's sockets (free - they are already open) and a few dedicated ones to the
// stream's own relays, and dedups the overlap by event id.

import { LIVE_CHAT_KIND, safeRelayUrl } from "./live.js";
import { SIDE_KIND } from "./sidechannel.js";

export const LIVE_CHAT_BACKLOG = 120; // per relay, on opening a room
// what WE send: the composer takes 280, and a reply adds its "> @name: quote" line
export const LIVE_CHAT_MAX_LEN = 1000;
const SHOW_MAX_LEN = 1000;
const MAX_OWN_SOCKETS = 6;
const RETRY_MS = [2000, 5000, 15000]; // then give up on that relay for this room

// One event -> one message, or null. `address` is the room it has to belong to: a
// relay that answers a tag filter with something that does not carry the tag is a
// relay we do not take at its word.
export function parseLiveChat(ev, address) {
	if (!ev || ev.kind !== LIVE_CHAT_KIND) return null;
	if (typeof ev.pubkey !== "string" || !/^[0-9a-f]{64}$/.test(ev.pubkey)) return null;
	const inRoom = (ev.tags || []).some((t) => Array.isArray(t) && t[0] === "a" && t[1] === address);
	if (!inRoom) return null;
	const content = String(ev.content || "").trim().slice(0, SHOW_MAX_LEN);
	if (!content) return null;
	// ["n", name] - the handle a glub (or bitchat-shaped) client puts on its own
	// messages. Most of a stream's room will not carry one, and for them the name
	// comes from their kind-0 profile instead; see app.js.
	const nTag = (ev.tags || []).find((t) => Array.isArray(t) && t[0] === "n" && typeof t[1] === "string");
	return {
		id: ev.id,
		pubkey: ev.pubkey,
		content,
		name: nTag ? nTag[1].trim().slice(0, 64) : "",
		createdAt: Number(ev.created_at) || 0,
		raw: ev,
	};
}

// A glub side-channel event (reactions) addressed to this room. The side channel's
// public transport scopes by a "g" tag; in a stream's room the scope is the same "a"
// tag its chat uses, which is the whole bridge - the envelope inside is unchanged.
export function isLiveSide(ev, address) {
	return !!ev && ev.kind === SIDE_KIND && typeof ev.pubkey === "string" &&
		(ev.tags || []).some((t) => Array.isArray(t) && t[0] === "a" && t[1] === address);
}

export function buildLiveSide({ address, content, nowSec = Math.floor(Date.now() / 1000) }) {
	return { kind: SIDE_KIND, created_at: nowSec, tags: [["a", address]], content };
}

// The unsigned message. `relay` is the hint NIP-53 puts third in the a tag - where a
// reader who only has this event can go to find the stream.
// `tags` are the caller's extras - the name, the client, glub's formatting tag, a
// reply's e/p - appended after the one tag that places the message in the room.
export function buildLiveChat({ address, content, relay = "", tags = [], nowSec = Math.floor(Date.now() / 1000) }) {
	const text = String(content || "").replace(/\r/g, "").trim().slice(0, LIVE_CHAT_MAX_LEN);
	if (!text || !address) return null;
	return {
		kind: LIVE_CHAT_KIND,
		created_at: nowSec,
		tags: [["a", address, relay, "root"], ...tags],
		content: text,
	};
}

// A room: every source of one stream's chat, merged.
//
//   pool      the app's RelayPool (openSub / closeSub / broadcast / sockets)
//   relays    the stream's own relays, from its 30311
//   verify    signature check - injected so this file needs no crypto of its own
//   onMessage (msg, { backlog }) for each new, verified, in-room message - msg.relay
//             is the relay that handed it over, as on a feed line
//   onSide    (ev, relay) for each verified side-channel event addressed to the room
//   onStatus  ({ own, open }) whenever a dedicated socket opens or closes
//
// Returns { publish(ev) -> sockets it went to, sources(), close() }.
export function createLiveRoom({
	address,
	relays = [],
	pool = null,
	verify = () => true,
	onMessage = () => {},
	onSide = () => {},
	onStatus = () => {},
	isRelayBlocked = () => false,
	WebSocketImpl = globalThis.WebSocket,
	backlog = LIVE_CHAT_BACKLOG,
}) {
	const subId = `glub-livechat-${Math.random().toString(36).slice(2, 10)}`;
	// the chat, and the room's side channel. Side events are ephemeral, so relays hold
	// none of them and the second filter only ever carries what is sent while we listen.
	const filter = [
		{ kinds: [LIVE_CHAT_KIND], "#a": [address], limit: backlog },
		{ kinds: [SIDE_KIND], "#a": [address], limit: 0 },
	];
	const seen = new Set();
	const own = new Map(); // url -> { ws, eosed, tries }
	let closed = false;

	// The pool's sockets are shared with the chat feed, so whether a relay has finished
	// replaying is tracked for our own sockets only; an event from the pool counts as
	// backlog while it is older than the moment the room opened. Close enough to decide
	// whether to scroll a reader who has scrolled up, which is all "backlog" is for.
	const openedAt = Math.floor(Date.now() / 1000);

	function take(ev, backlogHint, relay = "") {
		if (closed || !ev || !ev.id || seen.has(ev.id)) return;
		// a relay the reader disconnected is not heard from, in here as in the feed
		if (relay && isRelayBlocked(relay)) return;
		const side = isLiveSide(ev, address);
		const msg = side ? null : parseLiveChat(ev, address);
		if (!side && !msg) return;
		if (!verify(ev)) return;
		seen.add(ev.id);
		// bounded: a busy room for an evening is thousands of ids, and a set that only
		// grows is a leak with a slow fuse
		if (seen.size > 5000) seen.delete(seen.values().next().value);
		if (side) return onSide(ev, relay);
		msg.relay = relay;
		onMessage(msg, { backlog: backlogHint });
	}

	if (pool) pool.openSub(subId, filter, (ev, url) => take(ev, (Number(ev.created_at) || 0) < openedAt, url || ""));

	const status = () => {
		let open = 0;
		for (const r of own.values()) if (r.ws && r.ws.readyState === 1) open++;
		onStatus({ own: own.size, open });
	};

	function dial(url) {
		if (closed) return;
		const rec = own.get(url) || { ws: null, eosed: false, tries: 0 };
		own.set(url, rec);
		let ws;
		try {
			ws = new WebSocketImpl(url);
		} catch {
			return;
		}
		rec.ws = ws;
		rec.eosed = false;
		ws.onopen = () => {
			rec.tries = 0;
			try {
				ws.send(JSON.stringify(["REQ", subId, ...filter]));
			} catch {}
			status();
		};
		ws.onmessage = (m) => {
			let frame;
			try {
				frame = JSON.parse(m.data);
			} catch {
				return;
			}
			if (!Array.isArray(frame) || frame[1] !== subId) return;
			if (frame[0] === "EOSE") rec.eosed = true;
			else if (frame[0] === "EVENT") take(frame[2], !rec.eosed, url);
		};
		ws.onerror = () => {};
		ws.onclose = () => {
			status();
			if (closed || rec.ws !== ws) return;
			const wait = RETRY_MS[rec.tries++];
			if (wait === undefined) return; // this relay is not answering; the others may be
			setTimeout(() => {
				if (!closed && rec.ws === ws) dial(url);
			}, wait);
		};
	}

	// Only relays the pool is NOT already holding: a second socket to the same relay
	// would carry the same events twice and cost a connection for nothing.
	const held = pool && pool.sockets ? new Set([...pool.sockets.keys()].map((u) => safeRelayUrl(u))) : new Set();
	for (const raw of relays) {
		const url = safeRelayUrl(raw);
		if (!url || held.has(url) || own.has(url) || isRelayBlocked(url)) continue;
		if (own.size >= MAX_OWN_SOCKETS) break;
		dial(url);
	}
	status();

	return {
		// Send to the stream's relays first - that is where the room is - and to the
		// pool's sockets too, since those are the relays this client's own readers are
		// on. Returns how many sockets took it; 0 means it went nowhere.
		publish(ev) {
			const payload = JSON.stringify(["EVENT", ev]);
			let sent = 0;
			for (const r of own.values()) {
				if (!r.ws || r.ws.readyState !== 1) continue;
				try {
					r.ws.send(payload);
					sent++;
				} catch {}
			}
			if (pool) sent += pool.broadcast(ev);
			// our own copy goes through the same door as everybody else's, so it is
			// deduped against the relay's echo instead of appearing twice
			take(ev, false);
			return sent;
		},
		// the reader just disconnected a relay: stop listening to it here too, and do
		// not dial it again for this room
		dropBlocked() {
			for (const [url, r] of [...own]) {
				if (!isRelayBlocked(url)) continue;
				own.delete(url);
				// detached first: its close handler reconnects any socket still current
				const ws = r.ws;
				r.ws = null;
				try {
					ws && ws.close();
				} catch {}
			}
			status();
		},
		sources() {
			let open = 0;
			for (const r of own.values()) if (r.ws && r.ws.readyState === 1) open++;
			return { own: own.size, open, pool: pool ? pool.connectedCount : 0 };
		},
		close() {
			if (closed) return;
			closed = true;
			if (pool) pool.closeSub(subId);
			for (const r of own.values()) {
				try {
					r.ws && r.ws.close();
				} catch {}
			}
			own.clear();
		},
	};
}
