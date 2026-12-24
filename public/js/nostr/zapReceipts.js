// Zaps somebody RECEIVED (NIP-57 kind 9735 receipts) - what the ⚡ on a note and the
// zap line on a profile card count.
//
// A receipt is published by the recipient's lightning service once an invoice is paid,
// and anybody can publish an event that LOOKS like one - claiming any amount. So a
// receipt is believed only when:
//   - it is signed by the recipient's own service: the key their lightning address
//     names as its nostrPubkey (the caller looks that up - see verify.js)
//   - the zap request inside it is a valid, signed kind 9734 from the sender, naming
//     the same recipient and, for a note, the same note
//   - the amount the sender asked for (when it says) is what the paid invoice is for
// Anything else is dropped without a word: an unverifiable zap is not a zap.

import { verifyEvent } from "./protocol.js";
import { openPool } from "./authorNotes.js";
import { invoiceMsat } from "./zap.js";

export const ZAP_RECEIPT_KIND = 9735;
const FETCH_TIMEOUT_MS = 6000;
const GRACE_MS = 900;
const IDS_PER_FILTER = 100;

const tagOf = (ev, k) => (Array.isArray(ev?.tags) ? ev.tags.find((t) => Array.isArray(t) && t[0] === k)?.[1] : undefined);

// -> { id, recipient, sender, noteId, sats, at, comment } or null
export function parseZapReceipt(ev, providerPubkey) {
	if (!ev || ev.kind !== ZAP_RECEIPT_KIND) return null;
	if (!providerPubkey || String(ev.pubkey).toLowerCase() !== providerPubkey) return null;
	const recipient = String(tagOf(ev, "p") || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(recipient)) return null;
	const msat = invoiceMsat(tagOf(ev, "bolt11"));
	if (msat == null || msat <= 0n) return null;
	let req = null;
	try {
		req = JSON.parse(tagOf(ev, "description") || "null");
	} catch {
		return null;
	}
	if (!req || req.kind !== 9734) return null;
	try {
		if (!verifyEvent(req)) return null;
	} catch {
		return null;
	}
	if (String(tagOf(req, "p") || "").toLowerCase() !== recipient) return null;
	const noteId = String(tagOf(ev, "e") || "").toLowerCase();
	const reqNote = String(tagOf(req, "e") || "").toLowerCase();
	if (reqNote !== noteId) return null;
	const asked = tagOf(req, "amount");
	if (asked !== undefined && String(asked) !== String(msat)) return null;
	return {
		id: ev.id,
		recipient,
		sender: String(req.pubkey).toLowerCase(),
		noteId: /^[0-9a-f]{64}$/.test(noteId) ? noteId : "",
		sats: Number(msat / 1000n),
		at: Number(ev.created_at) || 0,
		comment: String(req.content || "").slice(0, 280),
		anon: tagOf(req, "anon") !== undefined, // signed by a key made for the occasion: nobody to name
	};
}

// Receipts matching `filters` (an array, ORed) from `relays`, signature-checked. -> [event]
export function fetchZapReceipts(filters, { relays = [], timeoutMs = FETCH_TIMEOUT_MS } = {}) {
	return new Promise((resolve) => {
		if (!filters.length || !relays.length) return resolve([]);
		const sub = "glub-zr-" + Math.random().toString(36).slice(2, 8);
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
		const req = JSON.stringify(["REQ", sub, ...filters]);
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
				if (type !== "EVENT" || ev?.kind !== ZAP_RECEIPT_KIND || !ev.id || byId.has(ev.id)) return;
				try {
					if (verifyEvent(ev)) byId.set(ev.id, ev);
				} catch {}
			},
		});
		const hard = setTimeout(finish, timeoutMs);
	});
}

// Receipts as they come in, for as long as the page is open: a socket to each relay that
// is dialled again whenever it drops. `since()` is where to pick up from. The same receipt
// comes from every relay that has it; onReceipt gets each once, signature-checked.
export function watchZapReceipts({ recipient, relays, since, onReceipt }) {
	const seen = new Set();
	const dial = (url, tries = 0) => {
		let ws;
		const again = () => setTimeout(() => dial(url, tries + 1), Math.min(5 * 60_000, 5000 * 2 ** Math.min(tries, 6)));
		try {
			ws = new WebSocket(url);
		} catch {
			return void again();
		}
		ws.onopen = () => {
			tries = 0;
			ws.send(JSON.stringify(["REQ", "glub-zw", { kinds: [ZAP_RECEIPT_KIND], "#p": [recipient], since: since() }]));
		};
		ws.onmessage = (m) => {
			try {
				const [type, , ev] = JSON.parse(m.data);
				if (type !== "EVENT" || ev?.kind !== ZAP_RECEIPT_KIND || seen.has(ev.id) || !verifyEvent(ev)) return;
				seen.add(ev.id);
				if (seen.size > 2000) seen.delete(seen.values().next().value);
				onReceipt(ev);
			} catch {}
		};
		ws.onclose = again;
	};
	for (const url of new Set(relays)) dial(url);
}

// filters for these notes' receipts, chunked the way relays like them
export function noteZapFilters(noteIds) {
	const ids = [...new Set(noteIds.map((x) => String(x).toLowerCase()))].filter((x) => /^[0-9a-f]{64}$/.test(x));
	const out = [];
	for (let i = 0; i < ids.length; i += IDS_PER_FILTER) out.push({ kinds: [ZAP_RECEIPT_KIND], "#e": ids.slice(i, i + IDS_PER_FILTER), limit: 500 });
	return out;
}

// ⚡ amounts the way people say them: 21, 1.2k, 3.4M
export function compactSats(n) {
	try {
		return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);
	} catch {
		return String(n);
	}
}
