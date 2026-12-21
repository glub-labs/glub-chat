// The point Y a proof is known to its mint by - what /v1/checkstate is asked about.
//
// Two generations of keysets, told apart by the keyset id's version byte
// (keysetGeneration in token.js):
//
//   legacy (00/01)  secp256k1: Y = hash_to_curve(utf8(secret)), the counter loop of
//                   legacy NUT-00 ("Secp256k1_HashToCurve_Cashu_").
//   v3 (02)         BLS12-381: Y = hash_to_curve_G1(secret bytes), RFC 9380 with the
//                   Cashu DST, over the secret's DECODED 33 bytes (it is a secp256k1
//                   public key in hex).
//
// Both checked against the spec's own test vectors (tests in the scratchpad), and both
// from the same @noble/curves build the rest of the app already loads.

import { secp256k1, schnorr } from "https://esm.sh/@noble/curves@2.0.1/secp256k1";
import { bls12_381 } from "https://esm.sh/@noble/curves@2.0.1/bls12-381";
import { sha256 } from "https://esm.sh/@noble/hashes@2.0.1/sha2";
import { keysetGeneration } from "./token.js";

const LEGACY_DOMAIN = new TextEncoder().encode("Secp256k1_HashToCurve_Cashu_");
const G1_DST = "CASHU_BLS12_381_G1_XMD:SHA-256_SSWU_RO_";

const toHex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
function fromHex(hex) {
	if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) throw new Error("bad hex");
	return Uint8Array.from(hex.match(/../g) || [], (h) => parseInt(h, 16));
}

// legacy NUT-00 hash_to_curve -> compressed secp256k1 point, hex
export function hashToCurveLegacy(msg) {
	const msgHash = sha256(new Uint8Array([...LEGACY_DOMAIN, ...msg]));
	const counter = new Uint8Array(4);
	const dv = new DataView(counter.buffer);
	for (let i = 0; i < 65536; i++) {
		dv.setUint32(0, i, true); // little endian
		const hex = "02" + toHex(sha256(new Uint8Array([...msgHash, ...counter])));
		try {
			secp256k1.Point.fromHex(hex); // throws when x is not on the curve
			return hex;
		} catch {}
	}
	throw new Error("hash_to_curve: no point found");
}

// v3 NUT-00 hash_to_curve_G1 -> compressed BLS12-381 G1 point, hex (96 chars)
export function hashToCurveG1(msg) {
	return toHex(bls12_381.G1.hashToCurve(msg, { DST: G1_DST }).toBytes());
}

// the Y of a proof, by its keyset's generation; "" when it cannot be had
export function proofY(proof) {
	try {
		const gen = keysetGeneration(proof.id);
		if (gen === "legacy") return hashToCurveLegacy(new TextEncoder().encode(proof.secret));
		if (gen === "v3") return hashToCurveG1(fromHex(proof.secret));
	} catch {}
	return "";
}

// --- shared helpers ----------------------------------------------------------------

export { toHex, fromHex };
export const SECP_N = secp256k1.Point.CURVE().n;
export const BLS_FR = bls12_381.fields.Fr.ORDER;
const G = secp256k1.Point.BASE;

export function bytesToBig(u8) {
	return u8.length ? BigInt("0x" + toHex(u8)) : 0n;
}
export function bigToBytes32(n) {
	return fromHex(n.toString(16).padStart(64, "0"));
}
const mod = (a, m) => ((a % m) + m) % m;

// BIP340 tagged hash
export function taggedHash(tag, msg) {
	const t = sha256(new TextEncoder().encode(tag));
	return sha256(new Uint8Array([...t, ...t, ...msg]));
}

// --- legacy keysets (secp256k1 BDHKE, NUT-00 legacy + NUT-12) ------------------------

// B_ = Y + r*G, for a secret string and a blinding factor
export function legacyBlind(secret, r) {
	const Y = secp256k1.Point.fromHex(hashToCurveLegacy(new TextEncoder().encode(secret)));
	return Y.add(G.multiply(r)).toHex(true);
}

// C = C_ - r*K
export function legacyUnblind(C_hex, r, K_hex) {
	const C_ = secp256k1.Point.fromHex(C_hex);
	const K = secp256k1.Point.fromHex(K_hex);
	return C_.subtract(K.multiply(r)).toHex(true);
}

// NUT-12's hash: sha256 over the concatenated UNCOMPRESSED hex of each point, as text
function hashE(...points) {
	return sha256(new TextEncoder().encode(points.map((p) => p.toHex(false)).join("")));
}

// a mint's DLEQ proof on a blind signature: R1 = s*G - e*A, R2 = s*B_ - e*C_,
// e == hash(R1, R2, A, C_)
export function legacyDleqVerify({ A, B_, C_, e, s }) {
	try {
		const Ap = secp256k1.Point.fromHex(A);
		const Bp = secp256k1.Point.fromHex(B_);
		const Cp = secp256k1.Point.fromHex(C_);
		const ei = BigInt("0x" + e);
		const si = BigInt("0x" + s);
		if (ei <= 0n || ei >= SECP_N || si <= 0n || si >= SECP_N) return false;
		const R1 = G.multiply(si).subtract(Ap.multiply(ei));
		const R2 = Bp.multiply(si).subtract(Cp.multiply(ei));
		return toHex(hashE(R1, R2, Ap, Cp)) === e.toLowerCase();
	} catch {
		return false;
	}
}

// ...and on a proof somebody sent: rebuild B_ and C_ from the secret, C and r, then the same
export function legacyProofDleqVerify(proof, A) {
	try {
		const d = proof.dleq;
		if (!d || !d.r) return false;
		const r = BigInt("0x" + d.r);
		const Y = secp256k1.Point.fromHex(hashToCurveLegacy(new TextEncoder().encode(proof.secret)));
		const B_ = Y.add(G.multiply(r));
		const C_ = secp256k1.Point.fromHex(proof.C).add(secp256k1.Point.fromHex(A).multiply(r));
		return legacyDleqVerify({ A, B_: B_.toHex(true), C_: C_.toHex(true), e: d.e, s: d.s });
	} catch {
		return false;
	}
}

// --- v3 keysets (BLS12-381, NUT-00) ------------------------------------------------

const G1 = bls12_381.G1.Point;
const G2 = bls12_381.G2.Point;
const Fp12 = bls12_381.fields.Fp12;

// a 48-byte G1 point from hex, validated (on curve, in the subgroup, not the identity)
function g1(hex) {
	const P = G1.fromHex(hex);
	P.assertValidity();
	if (P.is0()) throw new Error("identity");
	return P;
}
function g2(hex) {
	const P = G2.fromHex(hex);
	P.assertValidity();
	if (P.is0()) throw new Error("identity");
	return P;
}

// B_ = r*Y, multiplicative blinding over the secret's decoded 33 bytes
export function v3Blind(secretHex, r) {
	return G1.fromHex(hashToCurveG1(fromHex(secretHex))).multiply(r).toHex(true);
}

// C = r^-1 * C_
export function v3Unblind(C_hex, r) {
	return g1(C_hex).multiply(bls12_381.fields.Fr.inv(r)).toHex(true);
}

// the pairing equality every v3 signature must meet: e(C, g2) == e(Y, K)
export function v3Verify(secretHex, C_hex, K_hex) {
	try {
		const C = g1(C_hex);
		const Y = G1.fromHex(hashToCurveG1(fromHex(secretHex)));
		const K = g2(K_hex);
		return Fp12.eql(bls12_381.pairing(C, G2.BASE), bls12_381.pairing(Y, K));
	} catch {
		return false;
	}
}

// a v3 secret is a compressed secp256k1 key; the bearer key k must be its private key
export function secretFromKey(kHex) {
	return G.multiply(BigInt("0x" + kHex)).toHex(true);
}

// BIP340 Schnorr over a 32-byte digest. `aux` defaults to fresh randomness; the test
// vectors fix it to zeros, and any valid signature is accepted either way.
export function schnorrSign(digest, kHex, aux = undefined) {
	return toHex(schnorr.sign(digest, fromHex(kHex), aux));
}
export function schnorrVerify(sigHex, digest, xonlyHex) {
	try {
		return schnorr.verify(fromHex(sigHex), digest, fromHex(xonlyHex));
	} catch {
		return false;
	}
}

export { sha256, mod, G, secp256k1, bls12_381 };
