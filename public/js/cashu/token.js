// Cashu tokens, read: the two serialisations a chat message can carry.
//
//   cashuA...  V3, base64url JSON. Deprecated, still everywhere.
//   cashuB...  V4, base64url CBOR. Single mint, short field names, binary ids and
//              signatures. Used by both the legacy (secp256k1) and the current (BLS)
//              keysets - which one a proof belongs to is in its keyset id's first byte.
//
// parseToken gives back one normalised shape whichever it was, or null for anything
// that is not a token it can read. Nothing here touches the network or holds money:
// this is what the chips and the wallet page read a token WITH.

import { decodeCbor, encodeCbor } from "./cbor.js";

const MAX_TOKEN_CHARS = 200_000; // a pasted wall of text is not a token
const MAX_PROOFS = 1000;

const toHex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");

function base64UrlBytes(s) {
	const clean = s.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
	const padded = clean + "===".slice((clean.length + 3) % 4);
	const bin = atob(padded); // throws on anything that is not base64
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

// "cashu:cashuB..." (the uri form) and stray whitespace are both fine
export function bareToken(raw) {
	const s = String(raw || "").trim().replace(/^cashu:/i, "");
	return /^cashu[AB][A-Za-z0-9_\-+/=]+$/.test(s) ? s : "";
}

// a mint url as the spec wants it compared: trailing slashes stripped
export function normalizeMint(url) {
	return String(url || "").trim().replace(/\/+$/, "");
}

function validAmount(a) {
	return Number.isSafeInteger(a) && a > 0;
}

// -> { version: "A"|"B", mint, unit, memo, amount, proofs: [{ id, amount, secret, C }] }
//    or null. One mint only: a V3 token naming several is read for its first mint and
//    flagged `multiMint`, which the wallet can refuse when it starts claiming.
export function parseToken(raw) {
	const tok = bareToken(raw);
	if (!tok || tok.length > MAX_TOKEN_CHARS) return null;
	try {
		return tok[5] === "A" ? parseV3(tok.slice(6)) : parseV4(tok.slice(6));
	} catch {
		return null;
	}
}

function parseV3(body) {
	const json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(base64UrlBytes(body)));
	const entries = Array.isArray(json?.token) ? json.token : [];
	const first = entries.find((e) => e && typeof e.mint === "string" && Array.isArray(e.proofs));
	if (!first) return null;
	const mint = normalizeMint(first.mint);
	const proofs = [];
	for (const p of first.proofs.slice(0, MAX_PROOFS)) {
		if (!p || typeof p.secret !== "string" || typeof p.C !== "string" || typeof p.id !== "string") return null;
		if (!validAmount(p.amount)) return null;
		const proof = { id: p.id.toLowerCase(), amount: p.amount, secret: p.secret, C: p.C.toLowerCase() };
		if (p.dleq && typeof p.dleq === "object") proof.dleq = p.dleq; // legacy NUT-12, checked on claim when present
		proofs.push(proof);
	}
	return finish({
		version: "A",
		mint,
		unit: typeof json.unit === "string" ? json.unit : "sat",
		memo: typeof json.memo === "string" ? json.memo : "",
		proofs,
		multiMint: entries.filter((e) => e && typeof e.mint === "string").some((e) => normalizeMint(e.mint) !== mint),
	});
}

function parseV4(body) {
	const t = decodeCbor(base64UrlBytes(body));
	if (!t || typeof t.m !== "string" || !Array.isArray(t.t)) return null;
	const proofs = [];
	for (const group of t.t) {
		if (!group || !(group.i instanceof Uint8Array) || !Array.isArray(group.p)) return null;
		const id = toHex(group.i);
		for (const p of group.p) {
			if (proofs.length >= MAX_PROOFS) break;
			if (!p || typeof p.s !== "string" || !(p.c instanceof Uint8Array) || !validAmount(p.a)) return null;
			const proof = { id, amount: p.a, secret: p.s, C: toHex(p.c) };
			// v3 spend info: `k` is the bearer key - the one thing that lets a receiver
			// sign for the proof (NUT-00). Kept; anything else in `si` marks a proof with
			// conditions this wallet does not take yet, which claiming will refuse.
			if (p.si && typeof p.si === "object") {
				if (p.si.k instanceof Uint8Array && p.si.k.length === 32) proof.k = toHex(p.si.k);
				const other = Object.keys(p.si).filter((x) => x !== "k");
				if (other.length) proof.conditions = true;
			}
			proofs.push(proof);
		}
	}
	return finish({
		version: "B",
		mint: normalizeMint(t.m),
		unit: typeof t.u === "string" ? t.u : "sat",
		memo: typeof t.d === "string" ? t.d : "",
		proofs,
		multiMint: false,
	});
}

function finish(tok) {
	if (!/^https?:\/\/[^\s/]+/i.test(tok.mint) || !tok.proofs.length) return null;
	// two proofs with the same secret are one proof's worth of value (NUT-00 says a
	// wallet MUST NOT count them twice), so the amount shown never does either
	const seen = new Set();
	let amount = 0;
	for (const p of tok.proofs) {
		if (seen.has(p.secret)) continue;
		seen.add(p.secret);
		amount += p.amount;
	}
	tok.amount = amount;
	return tok;
}

// a keyset id's generation, from its version byte: "v3" (BLS, current), "legacy"
// (secp256k1, ids starting 00 or 01), or "" for one no wallet may use
export function keysetGeneration(id) {
	const v = String(id || "").slice(0, 2);
	if (v === "02") return "v3";
	if (v === "00" || v === "01") return "legacy";
	return "";
}

// "21 sat", "$0.21", "1,000 sat" - an amount in its unit, in the reader's locale
export function formatAmount(amount, unit = "sat", locale = undefined) {
	const u = String(unit || "sat").toLowerCase();
	const fiat = { usd: "USD", eur: "EUR", gbp: "GBP" }[u];
	try {
		if (fiat) return new Intl.NumberFormat(locale, { style: "currency", currency: fiat }).format(amount / 100);
		return `${new Intl.NumberFormat(locale).format(amount)} ${u}`;
	} catch {
		return `${amount} ${u}`;
	}
}

// the mint's host, for a label: "mint.example.com" (a port stays, it is part of the name)
export function mintHost(mint) {
	try {
		return new URL(mint).host;
	} catch {
		return String(mint || "");
	}
}

// A V4 (cashuB) token for proofs from one mint. A v3 proof carries its bearer key in
// `si.k` - the receiver signs with it - and legacy proofs carry nothing extra.
export function encodeToken({ mint, unit = "sat", memo = "", proofs }) {
	const byId = new Map();
	for (const p of proofs) {
		if (!byId.has(p.id)) byId.set(p.id, []);
		const e = { a: p.amount, s: p.secret, c: hexBytes(p.C) };
		if (p.k) e.si = { k: hexBytes(p.k) };
		byId.get(p.id).push(e);
	}
	const t = { m: normalizeMint(mint), u: unit, t: [...byId].map(([id, ps]) => ({ i: hexBytes(id), p: ps })) };
	if (memo) t.d = memo;
	const bin = encodeCbor(t);
	let s = "";
	for (const b of bin) s += String.fromCharCode(b);
	return "cashuB" + btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hexBytes(hex) {
	return Uint8Array.from(String(hex).match(/../g) || [], (h) => parseInt(h, 16));
}

// A bolt11 invoice's amount in sats, read off its prefix (no network, no checksum - it is
// a label, the mint's quote is what counts). "lnbc2500u1..." -> 250000. null when the
// invoice names no amount, or is not one.
export function bolt11Sats(raw) {
	const s = String(raw || "").trim().toLowerCase().replace(/^lightning:/, "");
	const m = s.match(/^ln(?:bc|tb|bcrt)(\d+)([munp]?)1[02-9ac-hj-np-z]{6,}$/);
	if (!m) return null;
	const n = BigInt(m[1]);
	const msat = { "": n * 100_000_000_000n, m: n * 100_000_000n, u: n * 100_000n, n: n * 100n, p: n / 10n }[m[2]];
	return Number(msat / 1000n);
}
