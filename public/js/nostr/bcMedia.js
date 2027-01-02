// Photos and voice notes in DMs, the way the bitchat app sends them, so either can read
// the other's. The file is encrypted here and only the scrambled bytes are uploaded; the
// message says where they are and carries the key to them:
//
//   [bitchat-media:v1:<base64url of json>]
//   { v: 1, u: url, k: key, h: sha256 of what was uploaded, p: sha256 of the file,
//     m: type, n: name, s: size }
//
// The message is sealed to one person, so the host holds bytes nobody else can open. It
// is given a throwaway key to upload with, never yours. (EncryptedRemoteMedia.swift and
// BlossomMediaService+EncryptedMedia.swift are the other end of this.)

import { generateSecretKey } from "https://esm.sh/nostr-tools@2";
import { decode64, encode64, kindOf } from "./bitchatFile.js";
import { sha256Hex, uploadToBlossom } from "./blossom.js";

// bitchat's own list, less one that turns encrypted files away. Tried in this order.
const SERVERS = ["https://nostr.download", "https://blossom.ditto.pub", "https://blossom.data.haus"];
const KNOWN_HOSTS = new Set([...SERVERS.map((u) => new URL(u).host), "blossom.yakihonne.com", "blossom.primal.net"]);
export const MEDIA_MAX_BYTES = 2 * 1024 * 1024; // bitchat refuses anything over this
const OVERHEAD = 12 + 16; // nonce in front, tag behind
const UPLOAD_MS = 30_000;
const FETCH_MS = 45_000;

const MARKER = /^\s*(\[bitchat-media:v1:([A-Za-z0-9_-]{1,4000})={0,2}\])\s*$/;
const HASH = /^[0-9a-f]{64}$/i;
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "audio/mp4": "m4a", "audio/aac": "aac", "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/wav": "wav" };

// a public https address, by name
function safeUrl(raw) {
	try {
		const u = new URL(raw);
		const named = /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/i.test(u.hostname) && !/\.(?:local|localhost|internal|lan|home|onion)$/i.test(u.hostname);
		return String(raw).length <= 1024 && u.protocol === "https:" && !u.username && !u.password && named ? u : null;
	} catch {
		return null;
	}
}

// the file a message is: { text, kind, media }, or null. `known` is false when it sits on
// a host of the sender's choosing, who would learn your address from you opening it.
export function mediaRef(text) {
	const m = MARKER.exec(String(text || ""));
	if (!m) return null;
	let d;
	try {
		d = JSON.parse(new TextDecoder().decode(decode64(m[2])));
	} catch {
		return null;
	}
	const url = safeUrl(d?.u);
	const key = typeof d?.k === "string" ? decode64(d.k.replace(/=+$/, "")) : null;
	if (d?.v !== 1 || !url || key?.length !== 32 || !HASH.test(d.h) || !HASH.test(d.p)) return null;
	if (!Number.isInteger(d.s) || d.s < 1 || d.s > MEDIA_MAX_BYTES) return null;
	return {
		text: m[1],
		kind: /^audio\//i.test(d.m) ? "voice" : "image",
		media: { url: url.href, host: url.host, known: KNOWN_HOSTS.has(url.host), key, sealed: d.h.toLowerCase(), plain: d.p.toLowerCase(), size: d.s },
	};
}

// -> the text to send. Rejects with the last host's reason when none of them takes it.
export async function sendMedia({ bytes, mime, kind }) {
	const key = crypto.getRandomValues(new Uint8Array(32));
	const nonce = crypto.getRandomValues(new Uint8Array(12));
	const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
	const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, bytes));
	const blob = new Blob([nonce, body], { type: "application/octet-stream" });
	let up = null;
	let failed = null;
	for (const server of SERVERS) {
		try {
			up = await uploadToBlossom(blob, { sk: generateSecretKey() }, server, { timeoutMs: UPLOAD_MS });
			if (safeUrl(up.url)) break;
			up = null;
		} catch (err) {
			failed = err;
		}
	}
	if (!up) throw failed || new Error("no host took it");
	const d = {
		h: up.sha256, k: encode64(key), m: mime, n: `${kind === "voice" ? "voice" : "photo"}.${EXT[mime] || "bin"}`,
		p: await sha256Hex(bytes), s: bytes.length, u: up.url, v: 1,
	};
	return `[bitchat-media:v1:${encode64(new TextEncoder().encode(JSON.stringify(d)))}]`;
}

// what is at the address, and never more than a file of the promised size takes up
async function download(media, signal) {
	const res = await fetch(media.url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
	if (!res.ok || !res.body) return null;
	const out = new Uint8Array(media.size + OVERHEAD);
	const reader = res.body.getReader();
	let at = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (at + value.length > out.length) return void reader.cancel();
		out.set(value, at);
		at += value.length;
	}
	return at === out.length ? out : null;
}

// -> { kind, mime, bytes }, or null. What it is comes from the bytes, not from the message.
export async function fetchMedia({ media }) {
	const stop = new AbortController();
	const timer = setTimeout(() => stop.abort(), FETCH_MS);
	try {
		const raw = await download(media, stop.signal);
		if (!raw || (await sha256Hex(raw)) !== media.sealed) return null;
		const aes = await crypto.subtle.importKey("raw", media.key, "AES-GCM", false, ["decrypt"]);
		const bytes = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.subarray(0, 12) }, aes, raw.subarray(12)));
		if ((await sha256Hex(bytes)) !== media.plain) return null;
		const [kind, mime] = kindOf(bytes) || [];
		return kind ? { kind, mime, bytes } : null;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}
