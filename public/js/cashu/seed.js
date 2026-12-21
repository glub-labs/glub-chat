// The wallet's recovery phrase, and every secret and blinding factor the wallet ever
// makes, derived from it (NUT-13). Nothing the wallet creates is random: the same 12
// words and the same per-keyset counter always give the same ecash, which is what lets
// a mint re-issue it to a wallet restored on another device (NUT-09, step 2c).
//
// Three derivations, picked by the keyset id's version byte:
//   02  v3      framed HMAC-SHA256 message, rejection-sampled: k -> secret K = k*G,
//               r < BLS Fr order
//   01  v2      HMAC-SHA256: secret = digest (hex), r = digest mod n
//   00  v1      BIP32 m/129372'/0'/{keyset int}'/{counter}'/0 and /1
// Each checked against the spec's test vectors.

import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from "https://esm.sh/@scure/bip39@2.0.1";
import { wordlist } from "https://esm.sh/@scure/bip39@2.0.1/wordlists/english.js";
import { HDKey } from "https://esm.sh/@scure/bip32@2.0.1";
import { hmac } from "https://esm.sh/@noble/hashes@2.0.1/hmac";
import { sha256, fromHex, toHex, bytesToBig, SECP_N, BLS_FR, secretFromKey } from "./crypto.js";

const KDF_TAG = new TextEncoder().encode("Cashu_KDF_HMAC_SHA256");

export function newMnemonic() {
	return generateMnemonic(wordlist, 128); // 12 words
}
export function isMnemonic(words) {
	return validateMnemonic(String(words || "").trim().toLowerCase().replace(/\s+/g, " "), wordlist);
}
export function seedFromMnemonic(words) {
	return mnemonicToSeedSync(String(words).trim().toLowerCase().replace(/\s+/g, " "));
}

function u32be(n) {
	const b = new Uint8Array(4);
	new DataView(b.buffer).setUint32(0, n, false);
	return b;
}
function u64be(n) {
	if (!Number.isSafeInteger(n) || n < 0) throw new Error("counter cannot be encoded exactly");
	const b = new Uint8Array(8);
	new DataView(b.buffer).setBigUint64(0, BigInt(n), false);
	return b;
}
const cat = (...parts) => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
};

// v3: rejection-sample the HMAC under `type` until it lands in [1, order)
function v3Scalar(seed, base, type, order) {
	for (let attempt = 0; attempt < 1 << 16; attempt++) {
		const d = hmac(sha256, seed, cat(base, new Uint8Array([type]), u32be(attempt)));
		const x = bytesToBig(d);
		if (x > 0n && x < order) return { digest: d, value: x };
	}
	throw new Error("v3 derivation failed");
}

// -> { secret, r (bigint), k (hex, v3 only) } for one keyset and counter
export function deriveSecretAndR(seed, keysetId, counter) {
	const v = keysetId.slice(0, 2);
	if (v === "02") {
		const kid = fromHex(keysetId);
		if (kid.length !== 33) throw new Error("keyset id must be 33 bytes");
		const base = cat(KDF_TAG, u32be(kid.length), kid, u64be(counter));
		const k = v3Scalar(seed, base, 0x00, SECP_N);
		const kHex = toHex(k.digest);
		const r = v3Scalar(seed, base, 0x01, BLS_FR);
		return { secret: secretFromKey(kHex), r: r.value, k: kHex };
	}
	if (v === "01") {
		const msg = cat(KDF_TAG, fromHex(keysetId), u64be(counter));
		const secret = toHex(hmac(sha256, seed, cat(msg, new Uint8Array([0]))));
		const r = bytesToBig(hmac(sha256, seed, cat(msg, new Uint8Array([1])))) % SECP_N;
		if (r === 0n) throw new Error("zero blinding factor");
		return { secret, r };
	}
	if (v === "00") {
		const kidInt = Number(BigInt("0x" + keysetId) % BigInt(2 ** 31 - 1));
		const root = HDKey.fromMasterSeed(seed);
		const base = `m/129372'/0'/${kidInt}'/${counter}'`;
		const secret = toHex(root.derive(`${base}/0`).privateKey);
		const r = bytesToBig(root.derive(`${base}/1`).privateKey);
		return { secret, r };
	}
	throw new Error("unsupported keyset version");
}

// NUT-20: the private key that locks mint quote number `index` (BIP32
// m/129373'/20'/0'/0'/{index}), so a restored wallet can still claim a paid quote
export function quoteLockKey(seed, index) {
	const k = HDKey.fromMasterSeed(seed).derive(`m/129373'/20'/0'/0'/${index}`).privateKey;
	return toHex(k);
}
