// Photos and voice notes in guilds and groups: no upload host, the file itself on relays.
//
// The file is written the way native bitchat writes one into a channel - a list of
// fields, cut into "bitchat1c:" pieces (see bitchatFile.js) - and every piece is
// encrypted and left on the DM relays as an event of its own. The chat message carries
// only where they are and the key to them:
//
//   [image] bitchat1s:<key>:<author>:<pieces>
//
// (DMs sent theirs this way too, until they took up bitchat's: see bcMedia.js. The ones
// already sent still open.)
//
// That message is itself sealed, to one person or to a guild, so the file is exactly as
// private as the words around it. Kept apart from the messages so that a photo does not
// push talk out of a guild's history, and so that only files somebody looks at are fetched.
//
// The events are signed by a key made for that one file, and addressed to that same key:
// a relay sees neither who sent it, nor who it is for, nor which messages it belongs to.
// The signing key is worked out from the sender's own and the file's, so the sender can
// withdraw the file later with nothing kept, and nobody else holding the message can.

import { finalizeEvent, getPublicKey, verifyEvent } from "https://esm.sh/nostr-tools@2";
import { hkdf } from "https://esm.sh/@noble/hashes@2.0.1/hkdf";
import { sha256 } from "https://esm.sh/@noble/hashes@2.0.1/sha2";
import { xchacha20poly1305 } from "https://esm.sh/@noble/ciphers@2.1.1/chacha";
import { MAX_FILE_BYTES, createPieces, decode64, encode64, writePieces } from "./bitchatFile.js";
import { fetchMedia, mediaRef } from "./bcMedia.js";
import { openPool } from "./sockets.js";

const KIND = 1059; // what these relays are there to keep
// One relay refuses a wrap over 32 KB, and sealing makes a piece 1.8 times as long.
const PIECE_BYTES = 16 * 1024;
const MAX_PIECES = Math.ceil((MAX_FILE_BYTES + 1024) / PIECE_BYTES);
const COPIES = 2; // relays that must have all of it before the message goes out
const IN_FLIGHT = 3; // pieces sent to one relay ahead of its answers
const QUIET_MS = 20_000; // not one answer for this long: give up
const FETCH_MS = 15_000;

const utf8 = new TextEncoder();
const utf8d = new TextDecoder();
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const REF = /\bbitchat1s:([A-Za-z0-9_-]{43}):([A-Za-z0-9_-]{43}):(\d{1,3})(?![A-Za-z0-9_-])/;

// the file a message carries: { text, key, author, pieces, kind }, or null. Or one of
// bitchat's: { text, kind, media }
export function fileRef(text) {
	const s = String(text || "");
	const m = REF.exec(s);
	if (!m) return mediaRef(s);
	const [key, author, pieces] = [decode64(m[1]), decode64(m[2]), Number(m[3])];
	if (!key || !author || pieces < 1 || pieces > MAX_PIECES) return null;
	return { text: m[0], key, author: hex(author), pieces, kind: /\[voice\]/i.test(s) ? "voice" : "image" };
}

// the same message for places that show words only: "[image]"
export function withoutRef(text) {
	const ref = fileRef(text);
	if (!ref) return String(text || "");
	return ref.media ? `[${ref.kind}]` : String(text).replace(REF, "").trim();
}

const signer = (sk, key) => hkdf(sha256, sk, key, utf8.encode("glub-file-v1"), 32);

function seal(key, text) {
	const nonce = crypto.getRandomValues(new Uint8Array(24));
	const body = xchacha20poly1305(key, nonce).encrypt(utf8.encode(text));
	const out = new Uint8Array(24 + body.length);
	out.set(nonce);
	out.set(body, 24);
	return encode64(out);
}

function unseal(key, content) {
	try {
		const raw = decode64(content);
		return utf8d.decode(xchacha20poly1305(key, raw.slice(0, 24)).decrypt(raw.slice(24)));
	} catch {
		return "";
	}
}

// Leave a file on the relays. Resolves with the text to send once COPIES of them hold
// every piece - or one does, and no more are going to. Rejects when none does.
export async function sendFile({ bytes, mime, kind }, sk, relays) {
	if (!relays.length) throw new Error("no relay to leave it on");
	const key = crypto.getRandomValues(new Uint8Array(32));
	const fileSk = signer(sk, key);
	const author = getPublicKey(fileSk);
	const now = Math.floor(Date.now() / 1000);
	const events = writePieces({ bytes, mime }, author.slice(0, 16), PIECE_BYTES).map((text) =>
		finalizeEvent({ kind: KIND, created_at: now, tags: [["p", author]], content: seal(key, text) }, fileSk)
	);
	await new Promise((resolve, reject) => {
		const at = new Map(); // socket -> { next, held: Set }
		let gone = 0;
		let full = 0;
		let reason = "";
		let settled = false;
		let quiet = null;
		const end = () => {
			clearTimeout(quiet);
			close();
			if (!settled) full ? resolve() : reject(new Error(reason || "no relay took it"));
			settled = true;
		};
		const wait = () => {
			clearTimeout(quiet);
			quiet = setTimeout(end, QUIET_MS);
		};
		const over = () => gone + full >= relays.length && end();
		const feed = (ws) => {
			const r = at.get(ws);
			while (r.next < events.length && r.next - r.held.size < IN_FLIGHT) ws.send(JSON.stringify(["EVENT", events[r.next++]]));
		};
		const lose = (ws) => {
			const r = at.get(ws);
			if (r?.lost || r?.held.size === events.length) return;
			at.set(ws, { next: Infinity, held: new Set(), lost: true });
			gone++;
			over();
		};
		const close = openPool(relays, {
			onOpen(ws) {
				at.set(ws, { next: 0, held: new Set() });
				feed(ws);
			},
			onGone: lose,
			onFrame([type, id, ok, why], ws) {
				const r = at.get(ws);
				if (type !== "OK" || !r || r.lost || !events.some((e) => e.id === id)) return;
				wait();
				if (!ok && !/^duplicate/.test(String(why))) {
					reason = String(why || "");
					return lose(ws);
				}
				r.held.add(id);
				if (r.held.size < events.length) return feed(ws);
				full++;
				// the message may go; the slower relays go on getting theirs
				if (full >= COPIES && !settled) (settled = true), resolve();
				over();
			},
		});
		wait();
	});
	return `[${kind}] bitchat1s:${encode64(key)}:${encode64(Uint8Array.from(author.match(/../g), (h) => parseInt(h, 16)))}:${events.length}`;
}

// The file behind a ref: { kind, mime, bytes }, or null when no relay has all of it.
export function fetchFile(ref, relays) {
	if (ref.media) return fetchMedia(ref);
	if (!relays.length) return Promise.resolve(null);
	return new Promise((resolve) => {
		const sub = "glub-file-" + Math.random().toString(36).slice(2, 10);
		const pieces = createPieces();
		const seen = new Set();
		const done = new Set();
		let over = false;
		const end = (file) => {
			if (over) return;
			over = true;
			clearTimeout(timer);
			close();
			resolve(file);
		};
		const answered = (ws) => {
			done.add(ws);
			if (done.size >= relays.length) end(null);
		};
		const timer = setTimeout(() => end(null), FETCH_MS);
		const close = openPool(relays, {
			onOpen: (ws) => ws.send(JSON.stringify(["REQ", sub, { kinds: [KIND], authors: [ref.author], "#p": [ref.author], limit: ref.pieces }])),
			onGone: answered,
			onFrame([type, id, ev], ws) {
				if (over || id !== sub) return;
				if (type === "EOSE" || type === "CLOSED") return answered(ws);
				if (type !== "EVENT" || !ev || seen.has(ev.id) || ev.pubkey !== ref.author || typeof ev.content !== "string" || ev.content.length > 64 * 1024) return;
				let ok = false;
				try {
					ok = verifyEvent(ev);
				} catch {}
				if (!ok) return;
				seen.add(ev.id);
				const file = pieces.take(ref.author, "", unseal(ref.key, ev.content), ev.id);
				if (file) end(file);
			},
		});
	});
}

// Take our own file off the relays. Asked for by id, which relays honour, so they are
// looked up first. Best-effort, like every withdrawal.
export function withdrawFile(ref, sk, relays) {
	if (ref.media) return false;
	const fileSk = signer(sk, ref.key);
	if (getPublicKey(fileSk) !== ref.author) return false;
	const sub = "glub-file-" + Math.random().toString(36).slice(2, 10);
	const ids = new Map(); // socket -> ids
	const close = openPool(relays, {
		onOpen: (ws) => ws.send(JSON.stringify(["REQ", sub, { kinds: [KIND], authors: [ref.author], "#p": [ref.author], limit: ref.pieces }])),
		onFrame([type, id, ev], ws) {
			if (id !== sub) return;
			if (type === "EVENT" && ev?.id) ids.set(ws, [...(ids.get(ws) || []), ev.id]);
			if (type !== "EOSE" || !ids.has(ws)) return;
			const tags = ids.get(ws).map((e) => ["e", e]);
			ws.send(JSON.stringify(["EVENT", finalizeEvent({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [...tags, ["k", String(KIND)]], content: "" }, fileSk)]));
		},
	});
	setTimeout(close, FETCH_MS);
	return true;
}
