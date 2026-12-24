// What the stream's page hears about the stream (map-tour.js): zaps to its host, and what
// is said in its chat. Everything here ends up on a broadcast, so what comes out is
// already fit for one - checked, cleaned and short.
//
// The page in OBS is nobody in particular: no key of the host's, none of their blocks.
// So the host runs it from the chat itself, from wherever they are signed in:
//   !chat off, !chat on    the chat on screen
//   !mute NAME, !unmute NAME
// and whoever is on their public mute list (NIP-51, kind 10000) is left out too.

import { isLocallyCensored, isProfane } from "../censor.js";
import { parseReplyMessage } from "../core/text.js";
import { LIVE_CHAT_KIND, LIVE_KIND, liveState, parseLive } from "../nostr/live.js";
import { parseLiveChat } from "../nostr/livechat.js";
import { verifyEvent } from "../nostr/protocol.js";
import { ZAP_RECEIPT_KIND, parseZapReceipt } from "../nostr/zapReceipts.js";

const MUTE_LIST_KIND = 10000;
const LOOK_BACK_S = 10 * 60; // what came in while the page was reloading
const CHAT_FRESH_S = 90; // ...but nothing said longer ago than this is put up as if it were new
const NAME_MAX = 18;
const TEXT_MAX = 120;
const SENDER_GAP_MS = 5000;
const REPEAT_MS = 5 * 60_000;
const STORE = "glub_stream_host";
// zap.stream signs the streams it carries. Anybody can publish one naming the host, so
// theirs and the host's own come before any other.
const SERVICES = ["cf45a6ba1363ad7ed213a078e710d24115ae721c9b47bd1ebf4458eaefb4c2a5"];

const nowS = () => Math.floor(Date.now() / 1000);
const fit = (s) => !isProfane(s) && !isLocallyCensored(s);
const clip = (s, n) => ([...s].length > n ? [...s].slice(0, n - 1).join("").trimEnd() + "…" : s);

// no control or direction marks, no towers of accents, one line
const plain = (s) =>
	String(s || "")
		.replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]+/g, " ")
		.replace(/(\p{M}{2})\p{M}+/gu, "$1")
		.replace(/\s+/g, " ")
		.trim();

// A chat message as it can be shown, or "": the words, without links, mentions by key or
// the message it answers.
export function chatLine(content) {
	const said = parseReplyMessage(content)?.body ?? content;
	const text = plain(
		String(said || "")
			.replace(/\b(?:https?|wss?|lightning|bitcoin|nostr|web\+\w+):\S+/gi, " ")
			.replace(/@?\b(?:npub|nprofile|note|nevent|naddr|nsec|lnbc|lnurl|cashu[ab])1?[0-9a-z]{20,}\S*/gi, " ")
			.replace(/\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|xyz|app|chat|gg|co|me|tv|live|link|info|shop|online|site|ru|cn|top|vip|pro|dev|ly|to|cc)\b(?:\/\S*)?/gi, " ")
			.replace(/:[a-z0-9_+-]{2,}:/gi, " "),
	);
	return /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text) ? clip(text, TEXT_MAX) : "";
}

// profileName(pubkey) -> Promise<string>; zapKey() -> Promise<the key receipts must be
// signed with>. onZap({ id, name, sats }), onChat({ name, text }), onSwitch(on).
export function watchStreamHost({ host, relays, profileName, zapKey, isBlocked, onZap, onChat, onSwitch }) {
	const kept = (() => {
		try {
			return JSON.parse(localStorage.getItem(STORE)) || {};
		} catch {
			return {};
		}
	})();
	let chatOn = kept.chatOn !== false;
	const muted = new Set(kept.muted || []);
	let commandAt = kept.commandAt || 0;
	let shown = kept.shown || []; // ids, so a reload does not say it all again
	const keep = () => localStorage.setItem(STORE, JSON.stringify({ chatOn, muted: [...muted].slice(-500), commandAt, shown }));

	let muteList = { at: 0, keys: new Set() };
	const streams = new Map(); // address -> parsed, newest
	let room = "";
	const speakers = new Map(); // pubkey -> name, for !mute
	const lastSaid = new Map(); // pubkey -> ms
	const repeats = new Map(); // text -> ms
	const seen = new Set();
	const socks = new Set();

	const filters = () => [
		{ kinds: [ZAP_RECEIPT_KIND], "#p": [host], since: nowS() - LOOK_BACK_S },
		{ kinds: [LIVE_KIND], "#p": [host], limit: 10 },
		{ kinds: [LIVE_KIND], authors: [host], limit: 5 },
		{ kinds: [MUTE_LIST_KIND], authors: [host], limit: 1 },
		...(room ? [{ kinds: [LIVE_CHAT_KIND], "#a": [room], limit: 60 }] : []),
	];
	const ask = (ws) => ws.readyState === 1 && ws.send(JSON.stringify(["REQ", "glub-stream", ...filters()]));

	// a socket to each relay, dialled again whenever it drops: the page is open for weeks
	function dial(url, tries = 0) {
		let ws;
		const again = () => setTimeout(() => dial(url, tries + 1), Math.min(5 * 60_000, 5000 * 2 ** Math.min(tries, 6)));
		try {
			ws = new WebSocket(url);
		} catch {
			return void again();
		}
		socks.add(ws);
		ws.onopen = () => {
			tries = 0;
			ask(ws);
		};
		ws.onmessage = (m) => {
			try {
				const [type, , ev] = JSON.parse(m.data);
				if (type !== "EVENT" || !ev?.id || seen.has(ev.id) || !verifyEvent(ev)) return;
				seen.add(ev.id);
				if (seen.size > 5000) seen.delete(seen.values().next().value);
				take(ev).catch((e) => console.warn("stream host", e));
			} catch {}
		};
		ws.onclose = () => {
			socks.delete(ws);
			again();
		};
	}

	async function take(ev) {
		if (ev.kind === ZAP_RECEIPT_KIND) return zap(ev);
		if (ev.kind === LIVE_KIND) return stream(ev);
		if (ev.kind === LIVE_CHAT_KIND) return chat(ev);
		if (ev.kind === MUTE_LIST_KIND && ev.pubkey === host && ev.created_at > muteList.at) {
			muteList = { at: ev.created_at, keys: new Set(ev.tags.filter((t) => t[0] === "p").map((t) => String(t[1]).toLowerCase())) };
		}
	}

	const unwelcome = (pk) => pk !== host && (isBlocked(pk) || muted.has(pk) || muteList.keys.has(pk));

	// what to call somebody on air
	async function called(pubkey, given = "") {
		const name = plain(given || (await Promise.race([profileName(pubkey), new Promise((r) => setTimeout(r, 4000, ""))])));
		return name && fit(name) && chatLine(name) ? clip(name, NAME_MAX) : "anon";
	}

	async function zap(ev) {
		const z = parseZapReceipt(ev, await zapKey());
		if (!z || z.recipient !== host || z.sats < 1 || z.at < nowS() - LOOK_BACK_S) return;
		onZap({ id: z.id, sats: z.sats, name: z.anon || unwelcome(z.sender) ? "anon" : await called(z.sender) });
	}

	// Each time the stream is started it has a new address, and its chat with it.
	function stream(ev) {
		const s = parseLive(ev);
		if (!s || s.presenter !== host || s.updatedAt < (streams.get(s.address)?.updatedAt || 0)) return;
		streams.set(s.address, s);
		const trust = (x) => x.host === host || SERVICES.includes(x.host);
		const live = [...streams.values()].filter((x) => liveState(x) === "live").sort((a, b) => trust(b) - trust(a) || b.updatedAt - a.updatedAt)[0];
		if (!live || live.address === room) return; // (one that has ended keeps its chat until the next)
		room = live.address;
		for (const ws of socks) ask(ws);
	}

	async function chat(ev) {
		const msg = room && parseLiveChat(ev, room);
		if (!msg || msg.createdAt > nowS() + 300) return;
		if (msg.pubkey === host && /^!(chat|mute|unmute)\b/i.test(msg.content)) return command(msg);
		const name = await called(msg.pubkey, msg.name);
		speakers.set(msg.pubkey, name);
		if (!chatOn || unwelcome(msg.pubkey)) return;
		if (/^[!/]\w/.test(msg.content)) return; // said to a bot, or trying the host's own
		if (msg.createdAt < nowS() - CHAT_FRESH_S || shown.includes(msg.id)) return;
		const text = chatLine(msg.content);
		if (!text || !fit(msg.content) || !fit(text)) return;
		const now = Date.now();
		const same = text.toLowerCase();
		if (now - (repeats.get(same) || 0) < REPEAT_MS && [...same].length > 12) return; // the same thing pasted again
		if (msg.pubkey !== host && now - (lastSaid.get(msg.pubkey) || 0) < SENDER_GAP_MS) return; // one person is not a flood
		repeats.set(same, now);
		lastSaid.set(msg.pubkey, now);
		if (repeats.size > 300) repeats.delete(repeats.keys().next().value);
		shown = [...shown, msg.id].slice(-60);
		keep();
		onChat({ name, text });
	}

	function command(msg) {
		if (msg.createdAt <= commandAt) return; // done already, before a reload
		commandAt = msg.createdAt;
		const [, what, rest] = /^!(\w+)\s*(.*)$/s.exec(msg.content) || [];
		const arg = plain(rest).replace(/^@/, "").toLowerCase();
		if (/^chat$/i.test(what) && (arg === "on" || arg === "off")) {
			chatOn = arg === "on";
			onSwitch(chatOn);
		} else if (arg) {
			for (const [pk, name] of speakers) {
				if (name.toLowerCase() !== arg || pk === host) continue;
				if (/^mute$/i.test(what)) muted.add(pk);
				else muted.delete(pk);
			}
			if (/^mute$/i.test(what)) onSwitch(chatOn, arg);
		}
		keep();
	}

	for (const url of new Set(relays)) dial(url);
}
