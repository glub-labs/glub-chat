// Zaps (NIP-57): a lightning payment to somebody's lightning address that carries a
// signed note saying who paid whom, for what. Their lightning service publishes a
// receipt (kind 9735) once it is paid, which is what other clients count.
//
// This file only gets the INVOICE. Paying it is the wallet's job, exactly like any
// other invoice - so a zap shows its fee and asks before anything moves.
//
// Everything is asked of the address's own server, from the browser; nothing about a
// zap passes through our api.

const TIMEOUT_MS = 12000;
const ZAP_REQUEST_KIND = 9734;
const MAX_RELAYS = 8; // the request rides in a GET url: keep it a sane length

export class ZapError extends Error {
	constructor(code, detail = "") {
		super(detail || code);
		this.code = code;
	}
}

// "name@domain" -> the LUD-16 pay endpoint
export function addressUrl(address) {
	const m = String(address || "").trim().toLowerCase().match(/^([a-z0-9._+-]+)@([a-z0-9.-]+\.[a-z]{2,}|localhost(?::\d+)?)$/);
	if (!m) return "";
	return `https://${m[2]}/.well-known/lnurlp/${encodeURIComponent(m[1])}`;
}

// --- bech32 (BIP-173), just enough to write an lnurl ------------------------------------
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(values) {
	const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
	let chk = 1;
	for (const v of values) {
		const top = chk >> 25;
		chk = ((chk & 0x1ffffff) << 5) ^ v;
		for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= GEN[i];
	}
	return chk;
}
function toWords(bytes) {
	const out = [];
	let acc = 0;
	let bits = 0;
	for (const b of bytes) {
		acc = (acc << 8) | b;
		bits += 8;
		while (bits >= 5) {
			bits -= 5;
			out.push((acc >> bits) & 31);
		}
	}
	if (bits) out.push((acc << (5 - bits)) & 31);
	return out;
}
export function bech32Encode(hrp, bytes) {
	const words = toWords(bytes);
	const expand = [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
	const pm = polymod([...expand, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
	const check = [0, 1, 2, 3, 4, 5].map((i) => (pm >> (5 * (5 - i))) & 31);
	return hrp + "1" + [...words, ...check].map((w) => CHARSET[w]).join("");
}
export const lnurlFor = (url) => bech32Encode("lnurl", new TextEncoder().encode(url));

async function getJson(url) {
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
	try {
		const res = await fetch(url, { signal: ctl.signal, credentials: "omit" });
		let json = null;
		try {
			json = await res.json();
		} catch {}
		if (json && String(json.status || "").toUpperCase() === "ERROR") throw new ZapError("refused", String(json.reason || "").slice(0, 120));
		if (!res.ok || !json) throw new ZapError("unreachable", `http ${res.status}`);
		return json;
	} catch (e) {
		if (e instanceof ZapError) throw e;
		throw new ZapError("unreachable", e?.name === "AbortError" ? "timeout" : "");
	} finally {
		clearTimeout(timer);
	}
}

// msat named by a bolt11 invoice's prefix; null when it names none
export function invoiceMsat(pr) {
	const m = String(pr || "").toLowerCase().match(/^ln(?:bc|tb|bcrt)(\d+)([munp]?)1/);
	if (!m) return null;
	const n = BigInt(m[1]);
	return { "": n * 100_000_000_000n, m: n * 100_000_000n, u: n * 100_000n, n: n * 100n, p: n / 10n }[m[2]];
}

// The invoice for zapping `address` `sats`. `sign` turns an unsigned event into a signed
// one (the caller's key never comes in here). `eventId` makes it a zap of that note;
// without it the zap is of the person. -> { invoice, zap: true|false, min, max }
// zap false: the address takes payments but not zaps - it is paid all the same, there
// is just no public receipt.
// `extraTags` ride on the zap request: glub's /donate puts the nip-05 name asked for
// there, where the receipt carries it back to whoever grants it.
export async function zapInvoice({ address, sats, pubkey, eventId = "", relays = [], comment = "", sign, extraTags = [] }) {
	if (!Number.isSafeInteger(sats) || sats <= 0) throw new ZapError("bad_amount");
	const url = addressUrl(address);
	if (!url) throw new ZapError("bad_address");
	const info = await getJson(url);
	if (info.tag !== "payRequest" || typeof info.callback !== "string" || !/^https:\/\//i.test(info.callback)) throw new ZapError("bad_address");
	const msat = sats * 1000;
	const min = Number(info.minSendable) || 1000;
	const max = Number(info.maxSendable) || Infinity;
	if (msat < min || msat > max) throw new ZapError("out_of_range", `${Math.ceil(min / 1000)}-${Math.floor(max / 1000)}`);
	const cb = new URL(info.callback);
	cb.searchParams.set("amount", String(msat));
	const canZap = !!info.allowsNostr && /^[0-9a-f]{64}$/i.test(String(info.nostrPubkey || "")) && /^[0-9a-f]{64}$/i.test(String(pubkey || ""));
	const lnurl = lnurlFor(url);
	if (canZap) {
		const tags = [
			["relays", ...relays.filter((r) => /^wss:\/\//i.test(r)).slice(0, MAX_RELAYS)],
			["amount", String(msat)],
			["lnurl", lnurl],
			["p", pubkey.toLowerCase()],
		];
		if (/^[0-9a-f]{64}$/i.test(eventId)) tags.push(["e", eventId.toLowerCase()]);
		for (const t of extraTags) if (Array.isArray(t) && t.length >= 2 && !["p", "e", "amount", "relays", "lnurl"].includes(t[0])) tags.push(t.map(String));
		const req = sign({ kind: ZAP_REQUEST_KIND, created_at: Math.floor(Date.now() / 1000), tags, content: String(comment).slice(0, 280) });
		cb.searchParams.set("nostr", JSON.stringify(req));
		cb.searchParams.set("lnurl", lnurl);
	} else if (comment && Number(info.commentAllowed) > 0) {
		cb.searchParams.set("comment", String(comment).slice(0, Number(info.commentAllowed)));
	}
	const res = await getJson(cb.toString());
	const pr = String(res.pr || "");
	// the one check that protects the payer: the invoice must ask for exactly what was
	// asked for. A server that answers 21 sat with a 21,000 sat invoice is refused here.
	if (invoiceMsat(pr) !== BigInt(msat)) throw new ZapError("bad_invoice");
	return { invoice: pr, zap: canZap, min: Math.ceil(min / 1000), max: Number.isFinite(max) ? Math.floor(max / 1000) : null };
}
