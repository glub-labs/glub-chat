// /history: one person's everything, newest first - chat, the reactions they gave,
// location notes and posts, replies, deletions, side-channel events. Gathered from two
// places and merged: this server's archive (/api/history - the chat it has kept, which
// relays mostly do not, since chat is ephemeral) and the relays themselves (notes,
// reactions and anything else they store). This module fetches from the relays and
// says what an event IS; app.js draws the page and merges the two.

import { verifyEvent } from "./protocol.js";
import { openPool } from "./authorNotes.js";
import { decodeSide } from "./sidechannel.js";

const FETCH_TIMEOUT_MS = 7000;
const GRACE_MS = 1200;
export const HISTORY_PAGE = 200;
// what relays are asked for: notes and posts, comments, reactions, deletions, long
// posts - and chat and named channels, for the relays that do keep some
export const HISTORY_KINDS = [1, 5, 7, 1111, 30023, 20000, 20002, 23333];

const tagOf = (ev, k) => (Array.isArray(ev?.tags) ? ev.tags.find((t) => Array.isArray(t) && t[0] === k)?.[1] : undefined);
const WIRE_REACT_RE = /^\[react:([^:\]\s]{1,16}):(.+)\]$/u;

// One page of a person's events from `relays`, older than `until` (unix seconds; 0 for
// the newest), signature-checked and theirs. -> [event]
export function fetchAuthorPage(pubkey, { relays = [], until = 0, limit = HISTORY_PAGE, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
	return new Promise((resolve) => {
		const pk = String(pubkey || "").toLowerCase();
		if (!/^[0-9a-f]{64}$/.test(pk) || !relays.length) return resolve([]);
		const sub = "glub-hist-" + Math.random().toString(36).slice(2, 8);
		const filter = { authors: [pk], kinds: HISTORY_KINDS, limit };
		if (until > 0) filter.until = until - 1;
		const byId = new Map();
		let opened = 0;
		let eosed = 0;
		let done = false;
		let grace = null;
		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(grace);
			clearTimeout(hard);
			close();
			resolve([...byId.values()]);
		};
		const req = JSON.stringify(["REQ", sub, filter]);
		const close = openPool(relays, {
			onOpen: (ws) => {
				opened++;
				ws.send(req);
			},
			onFrame: ([type, sid, ev]) => {
				if (sid !== sub) return;
				if (type === "EOSE") {
					if (++eosed >= opened) return void finish();
					if (!grace) grace = setTimeout(finish, GRACE_MS);
					return;
				}
				if (type !== "EVENT" || !ev?.id || byId.has(ev.id) || String(ev.pubkey).toLowerCase() !== pk) return;
				try {
					if (verifyEvent(ev)) byId.set(ev.id, ev);
				} catch {}
			},
		});
		const hard = setTimeout(finish, timeoutMs);
	});
}

// What an event is, for a row: { kind, where, text, emoji } - `kind` is one of
// message | reaction | unreact | note | post | reply | delete | article | game | other.
// `where` is "#geohash" or "%channel" or "".
export function describe(ev) {
	const geo = String(tagOf(ev, "g") || "").toLowerCase();
	const where = ev.kind === 23333 ? `%${String(tagOf(ev, "d") || "").toLowerCase()}` : geo ? `#${geo}` : "";
	const text = String(ev.content || "");
	switch (ev.kind) {
		case 20000:
		case 23333: {
			// bitchat 2.0 reacts with a chat message: "[react:<id8>:<emoji>]"
			const m = WIRE_REACT_RE.exec(text.trim());
			if (m) return { kind: "reaction", where, emoji: m[2], text: "" };
			return { kind: "message", where, text };
		}
		case 20002: {
			const side = decodeSide(text);
			if (side?.t === "reaction") return { kind: side.d.on === false ? "unreact" : "reaction", where, emoji: String(side.d.k || ""), text: "" };
			if (side?.t === "edit") return { kind: "message", where, text: String(side.d.b || side.d.body || ""), edited: true };
			return { kind: side ? "game" : "other", where, text: side ? side.t : "" };
		}
		case 7:
			return { kind: "reaction", where, emoji: text === "+" || !text ? "\u{1F44D}" : text === "-" ? "\u{1F44E}" : text, text: "" };
		case 5:
			return { kind: "delete", where, text: text };
		case 1111:
			return { kind: "reply", where, text };
		case 30023:
			return { kind: "article", where, text: String(tagOf(ev, "title") || "") || text.slice(0, 280) };
		case 1: {
			const replying = (ev.tags || []).some((t) => Array.isArray(t) && t[0] === "e");
			return { kind: replying ? "reply" : geo ? "note" : "post", where, text };
		}
		default:
			return { kind: "other", where, text };
	}
}
