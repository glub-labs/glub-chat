// The swap (NUT-03): hand the mint some proofs, get fresh signatures on outputs only
// this wallet can unblind. Receiving a token IS a swap - until it is done, whoever sent
// it can still spend it.
//
// Both keyset generations, per element, mixed freely in one request:
//   legacy inputs  bearer secrets, no witness
//   v3 inputs      a BIP340 signature by the proof's key over its input digest, which
//                  commits to the whole transaction (the TLV transcript, NUT-00 0.4)
//   legacy outputs B_ = Y + rG, unblind C = C_ - rK, check the DLEQ when one comes back
//   v3 outputs     B_ = r*Y, unblind C = r^-1*C_, check the pairing (MUST)
//
// Every piece here is checked against the spec's vectors (scratchpad tests).

import {
	sha256, toHex, fromHex, taggedHash, proofY, legacyBlind, legacyUnblind, legacyDleqVerify,
	v3Blind, v3Unblind, v3Verify, schnorrSign,
} from "./crypto.js";
import { keysetGeneration, normalizeMint } from "./token.js";

const TIMEOUT_MS = 20_000;
const enc = new TextEncoder();
const cat = (...parts) => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
};
function minimalBE(n) {
	if (!Number.isSafeInteger(n) || n < 0) throw new Error("bad integer");
	if (n === 0) return new Uint8Array(0);
	let hex = n.toString(16);
	if (hex.length % 2) hex = "0" + hex;
	return fromHex(hex);
}
function u32be(n) {
	const b = new Uint8Array(4);
	new DataView(b.buffer).setUint32(0, n, false);
	return b;
}
const framed = (b) => cat(u32be(b.length), b);

// --- keysets --------------------------------------------------------------------------

// the id a keyset's public data says it should have - compared with what the mint
// claims, so a mint (or anything between us and it) cannot hand us keys under the
// wrong name (NUT-02: wallets SHOULD do this)
export function deriveKeysetId(ks) {
	const entries = Object.entries(ks.keys || {})
		.map(([a, k]) => [Number(a), String(k).toLowerCase()])
		.sort((x, y) => x[0] - y[0]);
	const v = String(ks.id || "").slice(0, 2);
	if (v === "02") {
		const keysBytes = cat(...entries.map(([a, k]) => cat(framed(minimalBE(a)), framed(fromHex(k)))));
		const pre = cat(framed(keysBytes), framed(enc.encode(ks.unit)), framed(minimalBE(ks.input_fee_ppk || 0)));
		return "02" + toHex(sha256(pre));
	}
	if (v === "01") {
		let s = entries.map(([a, k]) => `${a}:${k}`).join(",") + `|unit:${ks.unit}`;
		if (ks.input_fee_ppk) s += `|input_fee_ppk:${ks.input_fee_ppk}`;
		if (ks.final_expiry) s += `|final_expiry:${ks.final_expiry}`;
		return "01" + toHex(sha256(enc.encode(s)));
	}
	if (v === "00") return "00" + toHex(sha256(cat(...entries.map(([, k]) => fromHex(k))))).slice(0, 14);
	return "";
}

async function getJson(url, { method = "GET", body, timeout = TIMEOUT_MS } = {}) {
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(), timeout);
	try {
		const res = await fetch(url, {
			method,
			headers: body ? { "Content-Type": "application/json" } : undefined,
			body: body ? JSON.stringify(body) : undefined,
			signal: ctl.signal,
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
		let json = null;
		try {
			json = await res.json();
		} catch {}
		if (!res.ok) {
			const err = new Error((json && (json.detail || json.error)) || `http ${res.status}`);
			err.code = json && json.code;
			err.status = res.status;
			throw err;
		}
		return json;
	} finally {
		clearTimeout(timer);
	}
}

// every keyset the mint has, active or not, with fees: [{ id, unit, active, input_fee_ppk }]
export async function fetchKeysets(mint) {
	const j = await getJson(`${normalizeMint(mint)}/v1/keysets`);
	return (Array.isArray(j?.keysets) ? j.keysets : []).filter((k) => k && typeof k.id === "string" && keysetGeneration(k.id));
}

// one keyset's keys, checked against its id: { id, unit, input_fee_ppk, keys: { amount: hex } }
export async function fetchKeys(mint, id) {
	const j = await getJson(`${normalizeMint(mint)}/v1/keys/${encodeURIComponent(id)}`);
	const ks = (j?.keysets || []).find((k) => k && k.id === id);
	if (!ks || !ks.keys) throw new Error("mint did not send that keyset");
	if (deriveKeysetId(ks) !== id) throw new Error("keyset keys do not match its id");
	return ks;
}

// a short (8-byte) keyset id from a token, resolved to the one full id it names
export function resolveKeysetId(id, keysets) {
	if (keysets.some((k) => k.id === id)) return id;
	const hits = keysets.filter((k) => k.id.startsWith(id));
	if (hits.length === 1) return hits[0].id;
	throw new Error(hits.length ? "ambiguous keyset id" : "unknown keyset");
}

// NUT-02: the sum of each input's ppk, rounded up
export function inputFee(proofs, keysets) {
	let ppk = 0;
	for (const p of proofs) ppk += keysets.find((k) => k.id === p.id)?.input_fee_ppk || 0;
	return Math.floor((ppk + 999) / 1000);
}

// an amount as the keyset's denominations, largest first, then listed ascending - the
// order NUT-03 asks for so the outputs do not hint at a payment amount
export function splitAmount(amount, keys) {
	const denoms = Object.keys(keys).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).sort((a, b) => b - a);
	const out = [];
	let left = amount;
	for (const d of denoms) {
		while (left >= d) {
			out.push(d);
			left -= d;
		}
	}
	if (left !== 0) throw new Error("amount cannot be made from this keyset");
	return out.sort((a, b) => a - b);
}

// --- the v3 transaction transcript (NUT-00 0.4) ------------------------------------------

const tlv = (type, value) => cat(new Uint8Array([type]), (() => {
	if (value.length > 0xffff) throw new Error("tlv too long");
	const b = new Uint8Array(2);
	new DataView(b.buffer).setUint16(0, value.length, false);
	return b;
})(), value);

function idBytes(id) {
	return /^(?:[0-9a-f]{2})+$/i.test(id) ? fromHex(id) : enc.encode(id);
}

export function inputContainer(p) {
	return tlv(0x11, cat(tlv(0x01, minimalBE(p.amount)), tlv(0x02, idBytes(p.id)), tlv(0x03, fromHex(proofY(p))), tlv(0x04, fromHex(p.C))));
}
export function outputContainer(o) {
	return tlv(0x21, cat(tlv(0x01, minimalBE(o.amount)), tlv(0x02, idBytes(o.id)), tlv(0x03, sha256(fromHex(o.B_)))));
}

// a paid mint quote as an input: the amount this request issues from it, its id, the
// lock key, and how much it had issued when the mint accepts - present even at zero
export function quoteInputContainer(q) {
	return tlv(0x12, cat(tlv(0x01, minimalBE(q.amount)), tlv(0x02, enc.encode(q.quote)), tlv(0x03, fromHex(q.pubkey)), tlv(0x04, minimalBE(q.issued || 0))));
}
// a melt quote as an output: its amount plus the fee reserve, and its id
export function meltOutputContainer(m) {
	return tlv(0x22, cat(tlv(0x01, minimalBE(m.amount)), tlv(0x02, enc.encode(m.quote))));
}

// The transcript and each input's digest. Containers go in ascending type order -
// proof inputs (0x11), quote inputs (0x12), blinded outputs (0x21), melt quotes (0x22) -
// each list in request order. `inputDigests` covers the proof inputs, then the quotes.
export function transactionDigests(inputs, outputs, { quotes = [], melts = [] } = {}) {
	const ins = [...inputs.map(inputContainer), ...quotes.map(quoteInputContainer)];
	const transcript = cat(...ins, ...outputs.map(outputContainer), ...melts.map(meltOutputContainer));
	const digest = sha256(transcript);
	return {
		transcript: toHex(transcript),
		digest: toHex(digest),
		inputDigests: ins.map((c) => taggedHash("Cashu_TransactionInput", cat(digest, sha256(c)))),
	};
}

// --- building, sending and settling a swap ------------------------------------------------

// Outputs for `amounts` on keyset `ks`, from a deriver (counter -> { secret, r, k? })
// starting at `counter`. Returns the request part and what unblinding needs later.
export function makeOutputs(ks, amounts, derive, counter) {
	const v3 = keysetGeneration(ks.id) === "v3";
	return amounts.map((amount, i) => {
		const d = derive(ks.id, counter + i);
		const B_ = v3 ? v3Blind(d.secret, d.r) : legacyBlind(d.secret, d.r);
		return { amount, id: ks.id, B_, secret: d.secret, r: d.r, k: d.k || "", counter: counter + i };
	});
}

// the inputs as the mint wants them, witnesses on the v3 ones. `melts` puts a melt
// quote in the transaction (a payment), which every input signature commits to.
export function signInputs(inputs, outputs, aux, { melts = [] } = {}) {
	const clean = inputs.map((p) => ({ amount: p.amount, id: p.id, secret: p.secret, C: p.C }));
	if (!inputs.some((p) => keysetGeneration(p.id) === "v3")) return clean;
	const { inputDigests } = transactionDigests(clean, outputs, { melts });
	return clean.map((p, i) => {
		if (keysetGeneration(p.id) !== "v3") return p;
		if (!inputs[i].k) throw new Error("no key for a v3 input");
		return { ...p, witness: JSON.stringify({ signatures: [schnorrSign(inputDigests[i], inputs[i].k, aux)] }) };
	});
}

// the mint's signatures -> our proofs, each one checked before it counts
export function settle(outputs, signatures, ks) {
	if (!Array.isArray(signatures) || signatures.length !== outputs.length) throw new Error("mint returned the wrong number of signatures");
	const v3 = keysetGeneration(ks.id) === "v3";
	return outputs.map((o, i) => {
		const s = signatures[i];
		if (!s || s.id !== o.id || s.amount !== o.amount || typeof s.C_ !== "string") throw new Error("mint returned a mismatched signature");
		const K = ks.keys[String(o.amount)];
		if (!K) throw new Error("no key for that amount");
		let C;
		if (v3) {
			C = v3Unblind(s.C_, o.r);
			if (!v3Verify(o.secret, C, K)) throw new Error("mint signature does not verify");
		} else {
			if (s.dleq && !legacyDleqVerify({ A: K, B_: o.B_, C_: s.C_, e: s.dleq.e, s: s.dleq.s })) throw new Error("mint DLEQ proof does not verify");
			C = legacyUnblind(s.C_, o.r, K);
		}
		const proof = { id: o.id, amount: o.amount, secret: o.secret, C };
		if (o.k) proof.k = o.k; // a v3 proof is spent by signing with k
		return proof;
	});
}

// NUT-08 change: the mint imprints amounts into the LEADING blank outputs and returns a
// signature for each one it used, in order
export function settleChange(blanks, change, ks) {
	if (!Array.isArray(change) || !change.length) return [];
	if (change.length > blanks.length) throw new Error("more change than blank outputs");
	return settle(blanks.slice(0, change.length).map((o, i) => ({ ...o, amount: change[i].amount })), change, ks);
}

// legacy NUT-20: the message a pre-v3 mint request signs
export function legacyMintQuoteMessage(quote, outputs) {
	const q = enc.encode(quote);
	return sha256(cat(enc.encode("Cashu_MintQuoteSig_v1"), framed(q), ...outputs.map((o) => cat(framed(minimalBE(o.amount)), framed(fromHex(o.B_))))));
}

// the signature a mint request carries: over the v3 transcript (the quote as an input)
// when its outputs are v3, over the legacy message when they are not
export function mintRequestSignature(q, outputs, lockKey, aux) {
	const v3 = outputs.some((o) => keysetGeneration(o.id) === "v3");
	if (v3) {
		const { inputDigests } = transactionDigests([], outputs, { quotes: [q] });
		return schnorrSign(inputDigests[0], lockKey, aux);
	}
	return schnorrSign(legacyMintQuoteMessage(q.quote, outputs), lockKey, aux);
}

const PAY_TIMEOUT_MS = 180_000; // a Lightning payment can take a while: NUT-05 says wait

export const mintQuote = (mint, amount, unit, pubkey) => getJson(`${normalizeMint(mint)}/v1/mint/quote/bolt11`, { method: "POST", body: { amount, unit, pubkey } });
export const checkMintQuote = (mint, quote) => getJson(`${normalizeMint(mint)}/v1/mint/quote/bolt11/${encodeURIComponent(quote)}`);
export async function postMint(mint, quote, outputs, signature) {
	const j = await getJson(`${normalizeMint(mint)}/v1/mint/bolt11`, { method: "POST", body: { quote, outputs: outputs.map(({ amount, id, B_ }) => ({ amount, id, B_ })), signature } });
	return j?.signatures;
}
export const meltQuote = (mint, request, unit) => getJson(`${normalizeMint(mint)}/v1/melt/quote/bolt11`, { method: "POST", body: { request, unit } });
export const checkMeltQuote = (mint, quote) => getJson(`${normalizeMint(mint)}/v1/melt/quote/bolt11/${encodeURIComponent(quote)}`);
export const postMelt = (mint, quote, inputs, outputs) =>
	getJson(`${normalizeMint(mint)}/v1/melt/bolt11`, { method: "POST", body: { quote, inputs, outputs: outputs.map(({ id, B_ }) => ({ amount: 0, id, B_ })) }, timeout: PAY_TIMEOUT_MS });

export async function postSwap(mint, inputs, outputs) {
	const body = { inputs, outputs: outputs.map(({ amount, id, B_ }) => ({ amount, id, B_ })) };
	const j = await getJson(`${normalizeMint(mint)}/v1/swap`, { method: "POST", body });
	return j?.signatures;
}

// NUT-09: ask the mint to re-issue signatures it made for these outputs before. Returns
// only the ones it recognised, matched back to our outputs by B_.
export async function postRestore(mint, outputs) {
	const body = { outputs: outputs.map(({ amount, id, B_ }) => ({ amount, id, B_ })) };
	const j = await getJson(`${normalizeMint(mint)}/v1/restore`, { method: "POST", body });
	const outs = Array.isArray(j?.outputs) ? j.outputs : [];
	const sigs = Array.isArray(j?.signatures) ? j.signatures : [];
	const found = [];
	for (let i = 0; i < outs.length && i < sigs.length; i++) {
		const mine = outputs.find((o) => o.B_ === outs[i]?.B_);
		if (mine && sigs[i]) found.push({ output: { ...mine, amount: sigs[i].amount }, signature: sigs[i] });
	}
	return found;
}

// NUT-07 states for proofs: [state] in order
export async function postCheckState(mint, proofs) {
	const Ys = proofs.map((p) => proofY(p));
	const j = await getJson(`${normalizeMint(mint)}/v1/checkstate`, { method: "POST", body: { Ys } });
	const st = Array.isArray(j?.states) ? j.states : [];
	return Ys.map((_, i) => String(st[i]?.state || "").toUpperCase());
}
