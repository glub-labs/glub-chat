// Patronage by zap (NIP-57). Somebody zaps the operator, and the zap is the receipt.
//
// No mint, no LNbits, no invoices of our own, no ecash sitting on this box. The money
// goes from the donor's wallet to the operator's wallet over lightning and never
// passes through here. What this file does is WATCH: the operator's lightning service
// publishes a signed receipt (kind 9735) to nostr relays for every zap it is paid, and
// a receipt that checks out makes its sender a patron.
//
// What a receipt has to prove before it counts:
//   - it is signed by the operator's lightning service: the key their lightning address
//     names as its nostrPubkey. Anybody can publish an event that LOOKS like a receipt,
//     claiming any amount; only the service that was actually paid can sign one.
//   - it is FOR the operator (its p tag), and the zap request inside it is a valid,
//     signed kind 9734 from the sender naming the same recipient
//   - the paid invoice is for at least the patron amount, and for the amount the
//     sender asked (when they said)
//
// The trust that is left is in the operator's own lightning service, which could sign
// a receipt for a payment that never happened. Since that service holds the
// operator's own money, a forged receipt would only ever cheat the operator.
//
// The name. A zap sent from glub's /donate carries ["nip05", "<name>"] in its zap
// request, and that is the name asked for. A zap from any other client carries none
// and is given one (see patrons.grant), which the patron can change once for free.

import WebSocket from "ws";
import { verifyEvent } from "./nostr.mjs";

export const ZAP_RECEIPT_KIND = 9735;
export const ZAP_REQUEST_KIND = 9734;
const HEX64 = /^[0-9a-f]{64}$/;
const RECONNECT_MS = [2_000, 5_000, 15_000, 60_000];
const PROVIDER_REFRESH_MS = 6 * 3600_000;

const tagOf = (ev, k) => (Array.isArray(ev?.tags) ? ev.tags.find((t) => Array.isArray(t) && t[0] === k)?.[1] : undefined);

// the amount a bolt11 is for, in msat, or null
export function invoiceMsat(pr) {
	const m = String(pr || "").toLowerCase().match(/^ln(?:bc|tb|bcrt)(\d+)([munp]?)1/);
	if (!m) return null;
	const n = BigInt(m[1]);
	return { "": n * 100_000_000_000n, m: n * 100_000_000n, u: n * 100_000n, n: n * 100n, p: n / 10n }[m[2]];
}

// "you@wallet.com" -> the lnurl-pay document it resolves to
export function lnurlpUrl(address) {
	const m = /^([a-z0-9-_.]+)@([a-z0-9-.]+\.[a-z]{2,})$/i.exec(String(address || "").trim());
	return m ? `https://${m[2].toLowerCase()}/.well-known/lnurlp/${m[1].toLowerCase()}` : "";
}

// A receipt that proves a zap of `recipient`, signed by `provider`, or null.
// -> { id, sender, sats, at, name, geo }
export function parseZapReceipt(ev, { provider, recipient, verify = verifyEvent } = {}) {
	if (!ev || ev.kind !== ZAP_RECEIPT_KIND) return null;
	if (!provider || String(ev.pubkey || "").toLowerCase() !== provider) return null;
	try {
		if (!verify(ev)) return null;
	} catch {
		return null;
	}
	if (String(tagOf(ev, "p") || "").toLowerCase() !== recipient) return null;
	const msat = invoiceMsat(tagOf(ev, "bolt11"));
	if (msat == null || msat <= 0n) return null;
	let req = null;
	try {
		req = JSON.parse(tagOf(ev, "description") || "null");
	} catch {
		return null;
	}
	if (!req || req.kind !== ZAP_REQUEST_KIND) return null;
	try {
		if (!verify(req)) return null;
	} catch {
		return null;
	}
	if (String(tagOf(req, "p") || "").toLowerCase() !== recipient) return null;
	const asked = tagOf(req, "amount");
	if (asked !== undefined && String(asked) !== String(msat)) return null;
	// An anonymous zap is signed by a throwaway key nobody keeps. An identity for it
	// would be a name nobody can ever use, taken from somebody who could.
	if (Array.isArray(req.tags) && req.tags.some((t) => Array.isArray(t) && t[0] === "anon")) return null;
	const sender = String(req.pubkey || "").toLowerCase();
	if (!HEX64.test(sender)) return null;
	return {
		id: String(ev.id),
		sender,
		sats: Number(msat / 1000n),
		at: Number(ev.created_at) || 0,
		name: String(tagOf(req, "nip05") || "").slice(0, 64),
		geo: String(tagOf(req, "g") || "").slice(0, 16),
	};
}

// Watch `relays` for receipts paying `recipient`, and hand each verified one to
// onZap exactly once (`seen` / `remember` are the caller's persistent memory of that).
export function createZapWatch({ address, recipient, relays, since = () => 0, seen, remember, onZap, log = console }) {
	recipient = String(recipient || "").toLowerCase();
	const url = lnurlpUrl(address);
	let provider = "";
	let providerAt = 0;
	const sockets = new Map(); // relay -> { ws, tries, timer }
	let stopped = false;
	const stats = { receipts: 0, granted: 0, rejected: 0 };

	// the key the operator's lightning service signs receipts with. Re-read now and
	// then: moving the lightning address to another wallet changes it, and the new
	// one should be believed without a restart.
	async function refreshProvider() {
		if (Date.now() - providerAt < PROVIDER_REFRESH_MS && provider) return provider;
		const res = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: "follow" });
		if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
		const info = await res.json();
		const key = String(info?.nostrPubkey || "").toLowerCase();
		if (!info?.allowsNostr || !HEX64.test(key)) throw new Error(`${address} does not support zaps (no nostrPubkey)`);
		if (key !== provider) log.log(`[zaps] receipts for ${address} are signed by ${key.slice(0, 12)}…`);
		provider = key;
		providerAt = Date.now();
		return provider;
	}

	// the same receipt arrives from every relay that has it, often at the same moment;
	// the database only remembers it once the first copy is done with
	const inFlight = new Set();

	async function handle(ev) {
		if (!ev?.id || inFlight.has(ev.id) || seen(ev.id)) return;
		inFlight.add(ev.id);
		try {
			await handleOnce(ev);
		} finally {
			inFlight.delete(ev.id);
		}
	}

	async function handleOnce(ev) {
		stats.receipts++;
		try {
			await refreshProvider();
		} catch (e) {
			log.error(`[zaps] ${e.message}`);
			return; // not remembered: it is looked at again once the provider is known
		}
		const zap = parseZapReceipt(ev, { provider, recipient });
		remember(ev.id);
		if (!zap) {
			stats.rejected++;
			return;
		}
		try {
			if (await onZap(zap)) stats.granted++;
		} catch (e) {
			log.error("[zaps] onZap failed:", e.message);
		}
	}

	function connect(relay) {
		if (stopped) return;
		const slot = sockets.get(relay) || { tries: 0 };
		sockets.set(relay, slot);
		let ws;
		try {
			ws = new WebSocket(relay);
		} catch {
			return retry(relay);
		}
		slot.ws = ws;
		ws.on("open", () => {
			slot.tries = 0;
			slot.open = true;
			// since: a little before the last receipt we kept, so a restart catches up
			// on what was paid while it was down without replaying all of history
			ws.send(JSON.stringify(["REQ", "zaps", { kinds: [ZAP_RECEIPT_KIND], "#p": [recipient], since: Math.max(0, since() - 3600) }]));
		});
		ws.on("message", (data) => {
			let f;
			try {
				f = JSON.parse(String(data));
			} catch {
				return;
			}
			if (Array.isArray(f) && f[0] === "EVENT" && f[1] === "zaps") handle(f[2]);
		});
		ws.on("close", () => {
			slot.open = false;
			retry(relay);
		});
		ws.on("error", () => {});
	}

	function retry(relay) {
		if (stopped) return;
		const slot = sockets.get(relay);
		const wait = RECONNECT_MS[Math.min(slot.tries++, RECONNECT_MS.length - 1)];
		clearTimeout(slot.timer);
		slot.timer = setTimeout(() => connect(relay), wait);
		slot.timer.unref?.();
	}

	return {
		start() {
			refreshProvider().catch((e) => log.error(`[zaps] ${e.message}`));
			for (const r of relays) connect(r);
		},
		stop() {
			stopped = true;
			for (const s of sockets.values()) {
				clearTimeout(s.timer);
				try {
					s.ws?.close();
				} catch {}
			}
		},
		handle, // for tests
		stats: () => ({ ...stats, connected: [...sockets.values()].filter((s) => s.open).length, provider: provider ? provider.slice(0, 12) : "", relays: relays.length }),
	};
}
