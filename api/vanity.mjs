// Mining a nostr key whose pubkey ends in a chosen hex suffix.
//
// bitchat and glub both show the last four hex characters of a pubkey as the
// discriminator beside a name - "glub.bot#8f3a" - so the tail is the part worth
// choosing. A bot that rotates into #8888, then #cccc, then #4444 is recognisably
// doing something deliberate, which is a weak but real signal against someone
// turning up as glub.bot#a1b2 and being believed.
//
// It is brute force and there is no other way: the only route from a secret key to
// a pubkey is to compute it. Cost is 16^n derivations on average for an n-character
// suffix, and on this hardware that is roughly:
//
//   4 chars   65,536 expected      ~30s     the default, and about the limit
//   5 chars   1,048,576 expected   ~9min    asking for the fallback
//   6 chars   16,777,216 expected  ~2.3h    no
//
// The distribution is exponential, so "average" hides a long tail - a 4-character
// target can easily take twice its mean. Everything here is therefore built around
// giving up gracefully rather than around succeeding.

import crypto from "node:crypto";
import { getPublicKey } from "nostr-tools";

const HEX = "0123456789abcdef";

// The alphabet the RANDOM pick draws from, which is hex minus "6". A repeated
// character means "6" becomes "6666" - and an identity the bot minted for somebody
// unprompted should not be the one that reads as 666. Nothing else is excluded and
// nothing is blocked: "!rotate 6666" still mines it, because that is a person
// choosing it rather than the dice choosing it for them.
const RANDOM_HEX = "012345789abcdef";

// How long to grind before yielding to the event loop. TIME, not a count of keys:
// a fixed chunk size is a different stall on every machine (400 keys is ~20ms on a
// fast box and ~200ms here), and this process is holding relay sockets that should
// not be starved for a fifth of a second at a time.
const SLICE_MS = 15;

export const newKeypair = () => {
	const sk = Uint8Array.from(crypto.randomBytes(32));
	return { sk, pk: getPublicKey(sk) };
};

// A random character repeated: "f" -> "ffff". Repeats rather than random characters
// because a repeated tail is legible as a choice - #7777 reads as mined, #7a3e reads
// as luck. Drawn from RANDOM_HEX, not HEX - see there.
export function randomTarget(len = 4) {
	const n = Math.max(1, Math.min(6, Number(len) || 4));
	return RANDOM_HEX[crypto.randomInt(RANDOM_HEX.length)].repeat(n);
}

// A suffix worth attempting, lower-cased, or "" if it isn't one. Six is the ceiling
// because past that the answer is measured in days, not because it would fail.
export function validSuffix(s) {
	const v = String(s || "").trim().toLowerCase();
	return /^[0-9a-f]{1,6}$/.test(v) ? v : "";
}

// Roughly how long a suffix should take, from a throughput measured once at boot.
// Only used for telling somebody what they just asked for.
export function expectedSeconds(suffix, keysPerSec) {
	const rate = Number(keysPerSec) || 0;
	if (!rate) return 0;
	return Math.pow(16, String(suffix).length) / rate;
}

// Grind until the pubkey ends with `suffix`, or until `timeoutMs` has passed.
// Resolves { sk, pk, attempts, ms } or null - null being an ordinary outcome here,
// not an error.
//
// `signal` lets a caller abandon a run (a second rotation request, a shutdown); an
// abandoned run resolves null like any other failure.
export async function mine(suffix, { timeoutMs = 120_000, signal = null } = {}) {
	const target = validSuffix(suffix);
	if (!target) return null;

	const startedMs = Date.now();
	let attempts = 0;

	for (;;) {
		const sliceEnd = Date.now() + SLICE_MS;
		do {
			attempts++;
			const pair = newKeypair();
			if (pair.pk.endsWith(target)) return { ...pair, attempts, ms: Date.now() - startedMs };
		} while (Date.now() < sliceEnd);

		if (signal?.aborted) return null;
		if (Date.now() - startedMs >= timeoutMs) return null;
		// back to the event loop: relay traffic keeps flowing while we grind
		await new Promise((r) => setImmediate(r));
	}
}

// Keys per second on this machine, measured rather than assumed - the same code
// runs on a VPS core and on a laptop, and the difference is a factor of several.
// Cheap enough (a few hundred derivations) to do at boot.
export function measureRate(samples = 300) {
	const t0 = Date.now();
	for (let i = 0; i < samples; i++) newKeypair();
	const ms = Math.max(1, Date.now() - t0);
	return Math.round((samples / ms) * 1000);
}
