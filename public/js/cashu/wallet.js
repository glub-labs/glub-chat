// The pocket wallet's state and everything that moves money: claim, send, reclaim,
// restore, and over Lightning, deposit (mint) and pay (melt).
//
// State lives in localStorage under one key and is written SYNCHRONOUSLY on every
// change - a debounced save that a tab close could outrun is not acceptable for money.
// What is in it:
//   mnemonic   the 12 words everything derives from (made on first need)
//   counters   per keyset, the next unused derivation counter
//   proofs     what we hold: { mint, unit, id, amount, secret, C, k? }
//   history    newest first: { dir: "in" | "out", amount, fee, unit, mint, memo, at }
//   pending    operations sent but not settled (claim, send, mint, melt), for recovery
//   sent       tokens we made, and what became of them
//   quotes     deposit invoices, each locked to seed key `lockIndex` (NUT-20)
//
// Counters are reserved and saved BEFORE a swap is sent. A crash or a lost response
// then leaves a gap, never a reuse: reusing a counter would ask the mint to sign the
// same output twice, which it refuses, and the restore can step over a gap.

import { parseToken, keysetGeneration, normalizeMint, encodeToken } from "./token.js";
import { newMnemonic, seedFromMnemonic, deriveSecretAndR, isMnemonic, quoteLockKey } from "./seed.js";
import { v3Verify, secretFromKey, legacyProofDleqVerify } from "./crypto.js";
import {
	fetchKeysets, fetchKeys, resolveKeysetId, inputFee, splitAmount, makeOutputs, signInputs, settle, postSwap,
	postRestore, postCheckState, settleChange, mintRequestSignature, mintQuote, checkMintQuote, postMint, meltQuote, checkMeltQuote, postMelt,
} from "./swap.js";

const KEY = "glub_wallet_v1";
const HISTORY_MAX = 250;
const listeners = new Set();
let state = null;
let seedCache = null; // { words, seed } - the seed is a slow derivation, done once
let wiped = false; // panic wipe happened: nothing may be written again this page load

export class WalletError extends Error {
	constructor(code, detail = "") {
		super(detail || code);
		this.code = code;
	}
}

function blank() {
	return { v: 1, mnemonic: "", backedUp: false, counters: {}, proofs: [], history: [], pending: [], sent: [], quotes: [], lockCounter: 0 };
}

function load() {
	if (state) return state;
	try {
		const raw = JSON.parse(localStorage.getItem(KEY) || "null");
		state = raw && raw.v === 1 ? { ...blank(), ...raw } : blank();
	} catch {
		state = blank();
	}
	return state;
}

function save() {
	if (wiped) return; // a claim still in flight must not write the wallet back after a wipe
	localStorage.setItem(KEY, JSON.stringify(state)); // throws on a full quota: the caller hears it
	for (const fn of listeners) {
		try {
			fn();
		} catch {}
	}
}

function seed() {
	const s = load();
	if (!s.mnemonic) {
		s.mnemonic = newMnemonic();
		save();
	}
	if (!seedCache || seedCache.words !== s.mnemonic) seedCache = { words: s.mnemonic, seed: seedFromMnemonic(s.mnemonic) };
	return seedCache.seed;
}

// --- reading -----------------------------------------------------------------------------

export function onWalletChange(fn) {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

// spendable totals: [{ unit, amount, mints: [{ mint, amount }] }], biggest first
export function balances() {
	const by = new Map();
	for (const p of load().proofs) {
		const u = by.get(p.unit) || { unit: p.unit, amount: 0, mints: new Map() };
		u.amount += p.amount;
		u.mints.set(p.mint, (u.mints.get(p.mint) || 0) + p.amount);
		by.set(p.unit, u);
	}
	return [...by.values()]
		.map((u) => ({ unit: u.unit, amount: u.amount, mints: [...u.mints].map(([mint, amount]) => ({ mint, amount })) }))
		.sort((a, b) => b.amount - a.amount);
}

export function balance(unit = "sat") {
	return balances().find((b) => b.unit === unit)?.amount || 0;
}

export function history() {
	return load().history.slice();
}

export function hasPhrase() {
	return !!load().mnemonic;
}

// the 12 words, made now if they do not exist yet - the backup screen calls this
export function recoveryPhrase() {
	seed();
	return load().mnemonic;
}

export { isMnemonic };

// whether the reader has said they wrote the phrase down - the wallet nags until then
export function isBackedUp() {
	return !!load().backedUp;
}
export function markBackedUp() {
	load().backedUp = true;
	save();
}

// panic wipe: everything, synchronously, before storage is cleared
export function wipeWallet() {
	wiped = true;
	state = blank();
	seedCache = null;
	try {
		localStorage.removeItem(KEY);
	} catch {}
}

// --- claiming -----------------------------------------------------------------------------

// A token's proofs this wallet cannot take on: locked to a condition (a NUT-10 secret,
// or v3 spend info beyond the bare key), or a v3 proof with no key to sign it with.
function spendable(p) {
	const gen = keysetGeneration(p.id);
	if (gen === "legacy") return !p.secret.trim().startsWith("[");
	if (gen === "v3") return !p.conditions && !!p.k && secretFromKey(p.k) === p.secret.toLowerCase();
	return false;
}

// output keyset: an ACTIVE one in the token's unit, cheapest to spend from later, and of
// the newest generation on a tie
function pickOutputKeyset(keysets, unit) {
	const rank = (id) => ({ "02": 0, "01": 1, "00": 2 })[id.slice(0, 2)] ?? 9;
	const live = keysets.filter((k) => k.active && k.unit === unit);
	live.sort((a, b) => (a.input_fee_ppk || 0) - (b.input_fee_ppk || 0) || rank(a.id) - rank(b.id));
	return live[0] || null;
}

// Claim a token into the wallet: swap its proofs at its mint for outputs only we can
// unblind. -> { amount, fee, unit, mint }. Throws WalletError with a code the UI words:
//   bad_token  unreadable, or its proofs do not verify
//   multi_mint more than one mint in one token
//   locked     proofs this wallet cannot spend (conditions, no key)
//   claimed    the mint says it is already spent
//   too_small  the mint's fee would eat all of it
//   mint       the mint refused or could not be reached
//   interrupted  the swap was sent but no clear answer came - it may have gone through
export async function claim(raw) {
	const tok = parseToken(raw);
	if (!tok) throw new WalletError("bad_token");
	if (tok.multiMint) throw new WalletError("multi_mint");
	const mint = normalizeMint(tok.mint);
	if (!tok.proofs.every(spendable)) throw new WalletError("locked");

	let keysets;
	try {
		keysets = await fetchKeysets(mint);
	} catch (e) {
		throw new WalletError("mint", e.message);
	}

	// full keyset ids (a V4 token may carry the 8-byte short form), one unit throughout
	const inputs = [];
	const seen = new Set();
	for (const p of tok.proofs) {
		if (seen.has(p.secret)) continue; // the same proof twice is one proof's worth
		seen.add(p.secret);
		let id;
		try {
			id = resolveKeysetId(p.id, keysets);
		} catch {
			throw new WalletError("bad_token", "unknown keyset");
		}
		const ks = keysets.find((k) => k.id === id);
		if (ks.unit !== tok.unit) throw new WalletError("bad_token", "unit mismatch");
		inputs.push({ ...p, id });
	}

	// verify what can be verified before trusting it with a swap: every v3 signature by
	// the pairing (MUST), and a legacy proof's DLEQ when the sender included one
	const keysCache = new Map();
	const keysFor = async (id) => {
		if (!keysCache.has(id)) keysCache.set(id, await fetchKeys(mint, id));
		return keysCache.get(id);
	};
	try {
		for (const p of inputs) {
			if (keysetGeneration(p.id) === "v3") {
				const K = (await keysFor(p.id)).keys[String(p.amount)];
				if (!K || !v3Verify(p.secret, p.C, K)) throw new WalletError("bad_token", "signature does not verify");
			} else if (p.dleq) {
				const A = (await keysFor(p.id)).keys[String(p.amount)];
				if (!A || !legacyProofDleqVerify(p, A)) throw new WalletError("bad_token", "dleq does not verify");
			}
		}
	} catch (e) {
		if (e instanceof WalletError) throw e;
		throw new WalletError("mint", e.message);
	}

	const total = inputs.reduce((n, p) => n + p.amount, 0);
	const fee = inputFee(inputs, keysets);
	const out = total - fee;
	if (out <= 0) throw new WalletError("too_small");

	const target = pickOutputKeyset(keysets, tok.unit);
	if (!target) throw new WalletError("mint", "no active keyset for that unit");
	let ks;
	let amounts;
	try {
		ks = await keysFor(target.id);
		amounts = splitAmount(out, ks.keys);
	} catch (e) {
		throw new WalletError("mint", e.message);
	}

	// reserve the counters and journal the swap BEFORE it is sent
	const s = load();
	const sd = seed();
	const counter = s.counters[ks.id] || 0;
	s.counters[ks.id] = counter + amounts.length;
	const journal = { mint, unit: tok.unit, keysetId: ks.id, counter, count: amounts.length, amounts, amount: out, memo: tok.memo || "", at: Date.now() };
	s.pending.push(journal);
	save();

	const outputs = makeOutputs(ks, amounts, (id, c) => deriveSecretAndR(sd, id, c), counter);
	let signatures;
	try {
		signatures = await postSwap(mint, signInputs(inputs, outputs), outputs);
	} catch (e) {
		// a definite refusal settles nothing - the journal goes; a lost connection might
		// have settled, so it stays for the restore to look into
		if (e.status && e.status >= 400 && e.status < 500) {
			s.pending = s.pending.filter((j) => j !== journal);
			save();
			if (e.code === 11001 || /already spent/i.test(e.message)) throw new WalletError("claimed");
			throw new WalletError("mint", e.message);
		}
		// no clear answer: it may have gone through. The journal stays, and the wallet
		// asks the mint for it the next time it opens (recoverPending)
		throw new WalletError("interrupted");
	}

	let proofs;
	try {
		proofs = settle(outputs, signatures, ks);
	} catch (e) {
		throw new WalletError("mint", e.message);
	}
	for (const p of proofs) s.proofs.push({ mint, unit: tok.unit, ...p });
	s.history.unshift({ dir: "in", amount: out, fee, unit: tok.unit, mint, memo: tok.memo || "", at: Date.now() });
	if (s.history.length > HISTORY_MAX) s.history.length = HISTORY_MAX;
	s.pending = s.pending.filter((j) => j !== journal);
	save();
	return { amount: out, fee, unit: tok.unit, mint };
}

// --- restore (NUT-09 + NUT-13) ---------------------------------------------------------

const RESTORE_BATCH = 100;
const RESTORE_EMPTY_BATCHES = 3; // NUT-13: stop after three empty batches in a row
const PENDING_GIVE_UP_MS = 24 * 60 * 60 * 1000;

// Rebuild what a keyset's counters [from, from+n) were signed into, as proofs. Each is
// checked (pairing / DLEQ) like any fresh signature. Returns { proofs, last } where
// `last` is the highest counter the mint recognised, or -1.
async function restoreRange(mint, ks, sd, from, n) {
	const outputs = makeOutputs(ks, new Array(n).fill(1), (id, c) => deriveSecretAndR(sd, id, c), from);
	const found = await postRestore(mint, outputs);
	const proofs = [];
	let last = -1;
	for (const f of found) {
		try {
			const [p] = settle([f.output], [f.signature], ks);
			proofs.push(p);
			last = Math.max(last, f.output.counter);
		} catch {} // a signature that does not verify is not ours to keep
	}
	return { proofs, last };
}

// keep the unspent ones that are not already held
async function keepUnspent(mint, unit, proofs) {
	if (!proofs.length) return [];
	const s = load();
	const held = new Set(s.proofs.map((p) => p.secret));
	const fresh = proofs.filter((p) => !held.has(p.secret));
	if (!fresh.length) return [];
	const states = await postCheckState(mint, fresh);
	return fresh.filter((_, i) => states[i] === "UNSPENT").map((p) => ({ mint, unit, ...p }));
}

// A claim whose answer never came back may still have happened at the mint. Ask it to
// re-issue those exact outputs; if it does, the money is ours after all. Run when the
// wallet opens. -> amount recovered
export async function recoverPending() {
	const s = load();
	if (!s.pending.length || !s.mnemonic) return 0;
	const sd = seed();
	let total = 0;
	for (const j of s.pending.slice()) {
		try {
			if (j.kind === "melt") {
				await settleMeltJournal(j);
				continue;
			}
			const ks = await fetchKeys(j.mint, j.keysetId);
			const { proofs } = await restoreRange(j.mint, ks, sd, j.counter, j.count);
			const keep = await keepUnspent(j.mint, j.unit, proofs);
			if (j.kind === "send") {
				// an interrupted SEND: its outputs (the token-to-be and the change) are all
				// still ours - nothing reached anybody - and the inputs it spent are gone
				if (proofs.length) await dropSpent(j.mint, s.proofs.filter((p) => j.inputs?.includes(p.secret)));
				s.proofs.push(...keep);
			} else if (keep.length) {
				const amount = keep.reduce((n, p) => n + p.amount, 0);
				s.proofs.push(...keep);
				s.history.unshift({ dir: "in", amount, fee: 0, unit: j.unit, mint: j.mint, memo: j.memo || "", at: Date.now() });
				total += amount;
			}
			if (keep.length || Date.now() - j.at > PENDING_GIVE_UP_MS || proofs.length) s.pending = s.pending.filter((x) => x !== j);
		} catch {} // unreachable: try again next time
	}
	save();
	return total;
}

// Restore a wallet from its 12 words at one mint. Refused when this wallet already holds
// ecash under different words - restoring would hide it. -> { amount, unit }
export async function restore(words, mintUrl, onProgress = () => {}) {
	const phrase = String(words || "").trim().toLowerCase().replace(/\s+/g, " ");
	if (!isMnemonic(phrase)) throw new WalletError("bad_phrase");
	const s = load();
	if (s.mnemonic && s.mnemonic !== phrase && s.proofs.length) throw new WalletError("other_phrase");
	const mint = normalizeMint(mintUrl);
	if (!/^https?:\/\/[^\s/]+/i.test(mint)) throw new WalletError("bad_mint");
	let keysets;
	try {
		keysets = await fetchKeysets(mint);
	} catch (e) {
		throw new WalletError("mint", e.message);
	}
	if (s.mnemonic !== phrase) {
		s.mnemonic = phrase;
		s.counters = {};
		s.backedUp = true; // they typed it in: they have it
		seedCache = null;
		save();
	}
	const sd = seed();
	let amount = 0;
	let unit = "sat";
	for (const info of keysets) {
		let ks;
		try {
			ks = await fetchKeys(mint, info.id);
		} catch {
			continue; // a keyset whose keys do not check out is skipped, not trusted
		}
		let counter = 0;
		let empty = 0;
		let last = -1;
		const got = [];
		while (empty < RESTORE_EMPTY_BATCHES) {
			onProgress({ keyset: info.id, counter });
			const r = await restoreRange(mint, ks, sd, counter, RESTORE_BATCH);
			if (r.proofs.length) {
				got.push(...r.proofs);
				last = Math.max(last, r.last);
				empty = 0;
			} else empty++;
			counter += RESTORE_BATCH;
		}
		if (last >= 0) s.counters[info.id] = Math.max(s.counters[info.id] || 0, last + 1);
		const keep = await keepUnspent(mint, info.unit, got);
		if (keep.length) {
			s.proofs.push(...keep);
			const a = keep.reduce((n, p) => n + p.amount, 0);
			amount += a;
			unit = info.unit;
		}
	}
	if (amount) s.history.unshift({ dir: "in", amount, fee: 0, unit, mint, memo: "", at: Date.now(), restored: true });
	save();
	return { amount, unit };
}

// the mints this wallet knows of - what the restore form suggests
export function knownMints() {
	const s = load();
	return [...new Set([...s.proofs.map((p) => p.mint), ...s.history.map((h) => h.mint)])];
}

// --- sending -----------------------------------------------------------------------

// held proofs the mint says are spent, taken out of the wallet
async function dropSpent(mint, proofs) {
	if (!proofs.length) return;
	const states = await postCheckState(mint, proofs);
	const gone = new Set(proofs.filter((_, i) => states[i] === "SPENT").map((p) => p.secret));
	const s = load();
	s.proofs = s.proofs.filter((p) => !gone.has(p.secret));
}

// pieces adding up EXACTLY to `amount`, biggest first, or null
function exactSubset(proofs, amount) {
	const pick = [];
	let left = amount;
	for (const p of [...proofs].sort((a, b) => b.amount - a.amount)) {
		if (p.amount <= left) {
			pick.push(p);
			left -= p.amount;
		}
		if (!left) return pick;
	}
	return null;
}

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

// Make a token worth `amount` from what the wallet holds. -> { token, amount, fee, unit,
// mint, sentId }. From one mint, the one holding the most. If held pieces add up exactly,
// no mint is contacted at all (it works offline); otherwise the mint splits some, the
// token's share goes out and the change stays. The sent proofs leave the balance at once
// and are tracked until somebody claims them (refreshSent) or we take them back (reclaim).
//   insufficient  not enough in any one mint
export async function createToken(amount, memo = "", unit = "sat") {
	if (!Number.isSafeInteger(amount) || amount <= 0) throw new WalletError("bad_amount");
	const s = load();
	const byMint = new Map();
	for (const p of s.proofs) if (p.unit === unit) byMint.set(p.mint, (byMint.get(p.mint) || 0) + p.amount);
	const mint = [...byMint].sort((a, b) => b[1] - a[1]).find(([, v]) => v >= amount)?.[0];
	if (!mint) throw new WalletError("insufficient");
	const held = s.proofs.filter((p) => p.mint === mint && p.unit === unit);

	let sendProofs = exactSubset(held, amount);
	let fee = 0;
	if (sendProofs) {
		const out = new Set(sendProofs.map((p) => p.secret));
		s.proofs = s.proofs.filter((p) => !out.has(p.secret));
	} else {
		let keysets;
		let ks;
		try {
			keysets = await fetchKeysets(mint);
			const target = pickOutputKeyset(keysets, unit);
			if (!target) throw new Error("no active keyset for that unit");
			ks = await fetchKeys(mint, target.id);
		} catch (e) {
			throw new WalletError("mint", e.message);
		}
		// inputs: biggest first until they cover the amount and their own fee
		const inputs = [];
		let sum = 0;
		for (const p of [...held].sort((a, b) => b.amount - a.amount)) {
			if (sum >= amount + inputFee(inputs, keysets)) break;
			inputs.push(p);
			sum += p.amount;
		}
		fee = inputFee(inputs, keysets);
		if (sum < amount + fee) throw new WalletError("insufficient");
		let sendAmts;
		let changeAmts;
		try {
			sendAmts = splitAmount(amount, ks.keys);
			changeAmts = splitAmount(sum - fee - amount, ks.keys);
		} catch (e) {
			throw new WalletError("mint", e.message);
		}
		// one ascending list (NUT-03: the order must not hint at the payment), then the
		// token's share picked back out of it by amount
		const all = [...sendAmts, ...changeAmts].sort((a, b) => a - b);
		const sd = seed();
		const counter = s.counters[ks.id] || 0;
		s.counters[ks.id] = counter + all.length;
		const journal = { kind: "send", mint, unit, keysetId: ks.id, counter, count: all.length, amounts: all, amount, inputs: inputs.map((p) => p.secret), at: Date.now() };
		s.pending.push(journal);
		save();
		const outputs = makeOutputs(ks, all, (id, c) => deriveSecretAndR(sd, id, c), counter);
		let signatures;
		try {
			signatures = await postSwap(mint, signInputs(inputs, outputs), outputs);
		} catch (e) {
			if (e.status && e.status >= 400 && e.status < 500) {
				s.pending = s.pending.filter((j) => j !== journal);
				save();
				throw new WalletError("mint", e.message);
			}
			throw new WalletError("interrupted");
		}
		let proofs;
		try {
			proofs = settle(outputs, signatures, ks);
		} catch (e) {
			throw new WalletError("mint", e.message);
		}
		const want = [...sendAmts];
		sendProofs = [];
		const change = [];
		for (const p of proofs) {
			const i = want.indexOf(p.amount);
			if (i >= 0) {
				want.splice(i, 1);
				sendProofs.push(p);
			} else change.push({ mint, unit, ...p });
		}
		const spent = new Set(inputs.map((p) => p.secret));
		s.proofs = s.proofs.filter((p) => !spent.has(p.secret)).concat(change);
		s.pending = s.pending.filter((j) => j !== journal);
	}
	const token = encodeToken({ mint, unit, memo, proofs: sendProofs });
	const sentId = newId();
	s.sent.unshift({ id: sentId, token, amount, unit, mint, memo, at: Date.now(), state: "pending", secrets: sendProofs.map((p) => p.secret) });
	if (s.sent.length > HISTORY_MAX) s.sent.length = HISTORY_MAX;
	s.history.unshift({ dir: "out", amount, fee, unit, mint, memo, at: Date.now(), sentId });
	if (s.history.length > HISTORY_MAX) s.history.length = HISTORY_MAX;
	save();
	return { token, amount, fee, unit, mint, sentId };
}

// sends, newest first: { id, token, amount, unit, mint, memo, at, state }
//   state: pending (nobody has claimed it) | claimed | reclaimed
export function sentList() {
	return load().sent.slice();
}

// a token this wallet sent, if it is one - so its chip offers RECLAIM, never CLAIM
// (claiming your own payment would quietly cancel it)
export function sentFor(raw) {
	const tok = parseToken(raw);
	if (!tok) return null;
	const secrets = new Set(tok.proofs.map((p) => p.secret));
	return load().sent.find((x) => x.secrets?.some((sec) => secrets.has(sec))) || null;
}

// Ask the mints whether pending sends have been claimed. Run when the wallet opens.
export async function refreshSent() {
	const s = load();
	let changed = false;
	for (const x of s.sent.filter((e) => e.state === "pending")) {
		const tok = parseToken(x.token);
		if (!tok) continue;
		try {
			const states = await postCheckState(x.mint, tok.proofs);
			if (states.length && states.every((st) => st === "SPENT")) {
				x.state = "claimed";
				changed = true;
			}
		} catch {}
	}
	if (changed) save();
	return changed;
}

// Take back a send nobody has claimed: claim it into our own wallet.
export async function reclaim(sentId) {
	const s = load();
	const x = s.sent.find((e) => e.id === sentId);
	if (!x || x.state !== "pending") throw new WalletError("not_pending");
	try {
		await claim(x.token);
	} catch (e) {
		if (e.code === "claimed") {
			x.state = "claimed";
			save();
		}
		throw e;
	}
	const y = load().sent.find((e) => e.id === sentId);
	if (y) y.state = "reclaimed";
	const h = load().history[0];
	if (h && h.dir === "in") h.reclaimed = true;
	save();
	return { amount: x.amount, unit: x.unit };
}

// --- Lightning: deposit (NUT-04/20/23) ------------------------------------------------

// Ask `mint` for an invoice worth `amount`. The quote is LOCKED to a key from our seed
// (NUT-20), so nobody who learns its id can take the ecash it mints - and a restored
// wallet can still sign for it. -> the stored quote { mint, quote, amount, request, ... }
export async function requestDeposit(mintUrl, amount, unit = "sat") {
	if (!Number.isSafeInteger(amount) || amount <= 0) throw new WalletError("bad_amount");
	const mint = normalizeMint(mintUrl);
	if (!/^https?:\/\/[^\s/]+/i.test(mint)) throw new WalletError("bad_mint");
	const s = load();
	const sd = seed();
	const lockIndex = s.lockCounter || 0;
	s.lockCounter = lockIndex + 1;
	save(); // the index is spent before it is used, like every counter here
	const pubkey = secretFromKey(quoteLockKey(sd, lockIndex));
	let q;
	try {
		q = await mintQuote(mint, amount, unit, pubkey);
	} catch (e) {
		throw new WalletError("mint", e.message);
	}
	if (!q || typeof q.quote !== "string" || typeof q.request !== "string") throw new WalletError("mint", "no invoice");
	if (q.pubkey && q.pubkey.toLowerCase() !== pubkey) throw new WalletError("mint", "quote not locked to our key");
	const entry = { mint, unit, quote: q.quote, amount, request: q.request, expiry: q.expiry || 0, lockIndex, pubkey, issued: 0, state: "unpaid", at: Date.now() };
	s.quotes.unshift(entry);
	if (s.quotes.length > 50) s.quotes.length = 50;
	save();
	return entry;
}

export function deposits() {
	return load().quotes.slice();
}

// Look at unpaid deposits; mint the ecash for any that have been paid. -> amount minted
export async function checkDeposits() {
	const s = load();
	let total = 0;
	for (const e of s.quotes.filter((x) => x.state === "unpaid")) {
		let q;
		try {
			q = await checkMintQuote(e.mint, e.quote);
		} catch {
			continue;
		}
		const paid = Number.isSafeInteger(q?.amount_paid) ? q.amount_paid : q?.state === "PAID" || q?.state === "ISSUED" ? e.amount : 0;
		const issued = Number.isSafeInteger(q?.amount_issued) ? q.amount_issued : q?.state === "ISSUED" ? e.amount : 0;
		const mintable = paid - issued;
		if (mintable > 0) {
			try {
				total += await mintFromQuote(e, mintable, issued);
			} catch {}
		} else if (issued >= e.amount) {
			e.state = "issued";
			save();
		} else if (e.expiry && e.expiry * 1000 < Date.now() && !paid) {
			e.state = "expired";
			save();
		}
	}
	return total;
}

async function mintFromQuote(e, mintable, issued) {
	const s = load();
	const sd = seed();
	const keysets = await fetchKeysets(e.mint);
	const target = pickOutputKeyset(keysets, e.unit);
	if (!target) throw new WalletError("mint", "no active keyset for that unit");
	const ks = await fetchKeys(e.mint, target.id);
	const amounts = splitAmount(mintable, ks.keys);
	const counter = s.counters[ks.id] || 0;
	s.counters[ks.id] = counter + amounts.length;
	const journal = { kind: "mint", mint: e.mint, unit: e.unit, keysetId: ks.id, counter, count: amounts.length, amounts, amount: mintable, memo: "", at: Date.now() };
	s.pending.push(journal);
	save();
	const outputs = makeOutputs(ks, amounts, (id, c) => deriveSecretAndR(sd, id, c), counter);
	const signature = mintRequestSignature({ amount: mintable, quote: e.quote, pubkey: e.pubkey, issued }, outputs, quoteLockKey(sd, e.lockIndex));
	let sigs;
	try {
		sigs = await postMint(e.mint, e.quote, outputs, signature);
	} catch (err) {
		if (err.status && err.status >= 400 && err.status < 500) {
			s.pending = s.pending.filter((j) => j !== journal);
			save();
		}
		throw new WalletError("mint", err.message);
	}
	const proofs = settle(outputs, sigs, ks);
	for (const p of proofs) s.proofs.push({ mint: e.mint, unit: e.unit, ...p });
	e.issued = issued + mintable;
	if (e.issued >= e.amount) e.state = "issued";
	s.history.unshift({ dir: "in", amount: mintable, fee: 0, unit: e.unit, mint: e.mint, memo: "", at: Date.now(), deposit: true });
	if (s.history.length > HISTORY_MAX) s.history.length = HISTORY_MAX;
	s.pending = s.pending.filter((j) => j !== journal);
	save();
	return mintable;
}

// --- Lightning: pay (NUT-05/08/23) ---------------------------------------------------

// Ask the mint holding the most what paying `invoice` costs. -> { mint, unit, quote,
// amount, feeReserve, request, enough } - nothing is spent yet
export async function quotePayment(invoice, unit = "sat") {
	// bech32 is one case or the other; QR codes carry it upper case, mints expect lower
	const request = String(invoice || "").trim().replace(/^lightning:/i, "").toLowerCase();
	if (!/^ln(bc|tb|bcrt)[0-9a-z]+$/i.test(request)) throw new WalletError("bad_invoice");
	const s = load();
	const byMint = new Map();
	for (const p of s.proofs) if (p.unit === unit) byMint.set(p.mint, (byMint.get(p.mint) || 0) + p.amount);
	const best = [...byMint].sort((a, b) => b[1] - a[1])[0];
	if (!best) throw new WalletError("insufficient");
	let q;
	try {
		q = await meltQuote(best[0], request, unit);
	} catch (e) {
		throw new WalletError("mint", e.message);
	}
	if (!q || typeof q.quote !== "string" || !Number.isSafeInteger(q.amount)) throw new WalletError("mint", "no quote");
	const feeReserve = Number.isSafeInteger(q.fee_reserve) ? q.fee_reserve : 0;
	return { mint: best[0], unit, quote: q.quote, amount: q.amount, feeReserve, request, enough: best[1] >= q.amount + feeReserve };
}

// Pay a quoted invoice. The inputs leave the balance BEFORE anything is sent and ride in
// the journal; they come back if the payment fails, and are gone if it succeeds - so a
// payment can never be counted twice or lost to a dropped connection.
// -> { amount, fee, unit, mint, state: "paid" | "pending" }
export async function pay(pq, { to = "" } = {}) {
	const s = load();
	const held = s.proofs.filter((p) => p.mint === pq.mint && p.unit === pq.unit);
	let keysets;
	let ks;
	try {
		keysets = await fetchKeysets(pq.mint);
		const target = pickOutputKeyset(keysets, pq.unit);
		if (!target) throw new Error("no active keyset for that unit");
		ks = await fetchKeys(pq.mint, target.id);
	} catch (e) {
		throw new WalletError("mint", e.message);
	}
	const need = pq.amount + pq.feeReserve;
	const inputs = [];
	let sum = 0;
	for (const p of [...held].sort((a, b) => b.amount - a.amount)) {
		if (sum >= need + inputFee(inputs, keysets)) break;
		inputs.push(p);
		sum += p.amount;
	}
	if (sum < need + inputFee(inputs, keysets)) throw new WalletError("insufficient");
	// NUT-08 blank outputs carry back whatever the payment did not use: the fee the reserve
	// overestimated AND any overshoot of the pieces picked. Enough of them for the largest
	// possible change (its bit length) - a change with too few blanks is kept by the mint.
	const over = sum - inputFee(inputs, keysets) - pq.amount;
	const blanks = over > 0 ? over.toString(2).length : 0;
	const sd = seed();
	const counter = s.counters[ks.id] || 0;
	s.counters[ks.id] = counter + blanks;
	const spentSet = new Set(inputs.map((p) => p.secret));
	s.proofs = s.proofs.filter((p) => !spentSet.has(p.secret));
	const journal = { kind: "melt", mint: pq.mint, unit: pq.unit, quote: pq.quote, amount: pq.amount, to: String(to).slice(0, 64), keysetId: ks.id, counter, count: blanks, inputsHeld: inputs, at: Date.now() };
	s.pending.push(journal);
	save();
	const outputs = makeOutputs(ks, new Array(blanks).fill(0), (id, c) => deriveSecretAndR(sd, id, c), counter);
	let res;
	try {
		res = await postMelt(pq.mint, pq.quote, signInputs(inputs, outputs, undefined, { melts: [{ amount: need, quote: pq.quote }] }), outputs);
	} catch (e) {
		if (e.status && e.status >= 400 && e.status < 500) {
			// refused outright: nothing was spent, the pieces come back
			returnInputs(journal);
			throw new WalletError("mint", e.message);
		}
		throw new WalletError("interrupted");
	}
	return finishMelt(journal, res, ks, outputs);
}

function returnInputs(journal) {
	const s = load();
	const have = new Set(s.proofs.map((p) => p.secret));
	for (const p of journal.inputsHeld || []) if (!have.has(p.secret)) s.proofs.push(p);
	s.pending = s.pending.filter((j) => j !== journal);
	save();
}

function finishMelt(journal, res, ks, outputs) {
	const s = load();
	const state = String(res?.state || "").toUpperCase();
	if (state === "PAID") {
		let change = [];
		try {
			change = settleChange(outputs, res.change, ks).map((p) => ({ mint: journal.mint, unit: journal.unit, ...p }));
		} catch {}
		s.proofs.push(...change);
		const spent = (journal.inputsHeld || []).reduce((n, p) => n + p.amount, 0);
		const back = change.reduce((n, p) => n + p.amount, 0);
		const fee = Math.max(0, spent - back - journal.amount);
		s.history.unshift({ dir: "out", amount: journal.amount, fee, unit: journal.unit, mint: journal.mint, memo: "", at: Date.now(), lightning: true, to: journal.to || "" });
		if (s.history.length > HISTORY_MAX) s.history.length = HISTORY_MAX;
		s.pending = s.pending.filter((j) => j !== journal);
		save();
		return { amount: journal.amount, fee, unit: journal.unit, mint: journal.mint, state: "paid" };
	}
	if (state === "PENDING") return { amount: journal.amount, fee: 0, unit: journal.unit, mint: journal.mint, state: "pending" };
	// UNPAID after a melt request: the payment failed and the mint released the inputs
	returnInputs(journal);
	throw new WalletError("pay_failed");
}

// a payment we lost track of: ask the mint how it ended
async function settleMeltJournal(j) {
	let q;
	try {
		q = await checkMeltQuote(j.mint, j.quote);
	} catch {
		return; // unreachable: ask again next time
	}
	const state = String(q?.state || "").toUpperCase();
	if (state === "PENDING") return; // still on its way
	if (state !== "PAID") {
		returnInputs(j); // it failed: the mint released the pieces
		return;
	}
	// paid: whatever change there was sits on our blank outputs - ask for it again (NUT-09)
	let change = [];
	if (j.count) {
		const ks = await fetchKeys(j.mint, j.keysetId); // throws: try again next time
		const r = await restoreRange(j.mint, ks, seed(), j.counter, j.count);
		change = await keepUnspent(j.mint, j.unit, r.proofs);
	}
	const s = load();
	s.proofs.push(...change);
	const spent = (j.inputsHeld || []).reduce((n, p) => n + p.amount, 0);
	const back = change.reduce((n, p) => n + p.amount, 0);
	s.history.unshift({ dir: "out", amount: j.amount, fee: Math.max(0, spent - back - j.amount), unit: j.unit, mint: j.mint, memo: "", at: Date.now(), lightning: true, to: j.to || "" });
	if (s.history.length > HISTORY_MAX) s.history.length = HISTORY_MAX;
	s.pending = s.pending.filter((x) => x !== j);
	save();
}

// sats sent toward payments the mint has not settled yet (shown, never in the balance)
export function paymentsInFlight() {
	return load()
		.pending.filter((j) => j.kind === "melt")
		.reduce((n, j) => n + j.amount, 0);
}
