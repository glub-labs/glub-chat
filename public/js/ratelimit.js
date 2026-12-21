import { POW_RATE_BYPASS_BITS } from "./nostr/pow.js";

// inbound anti-spam: the dual token-bucket design native bitchat (iOS) runs on
// public messages, ported constants and all - and re-checked against their
// MessageRateLimiter, which is where the PoW bypass and the early return on a
// rejected sender come from. two buckets gate a message:
//   sender  - per pubkey: burst of 5, refills 1/s. throttles one loud key.
//   content - per NORMALIZED text: burst of 3, refills 0.5/s. catches the real
//             nostr spam shape: identical copypasta sprayed across burner keys
//             (new keys are free, so per-sender limits alone are toothless).
// A message whose SENDER bucket refuses never reaches the content bucket (see
// allow), and mined work at POW_RATE_BYPASS_BITS skips the sender bucket outright.
// purely a view-side filter: nothing is sent, nothing is stored, a legit
// sender who trips it just has that burst collapsed on this client.

const SENDER_CAPACITY = 5;
const SENDER_REFILL_PER_SEC = 1.0;
const CONTENT_CAPACITY = 3;
const CONTENT_REFILL_PER_SEC = 0.5;

// safety bound: a flood of unique keys/contents can't grow the maps forever.
// clearing wholesale on overflow briefly re-admits everyone - acceptable for an
// advisory filter, and simpler than LRU bookkeeping.
const MAX_TRACKED = 2000;

// fold trivial mutations (case, spacing, punctuation, zero-width junk) so they
// share one content bucket. returns "" for content with no letters/digits -
// callers skip the content bucket for those rather than lumping all emoji-only
// messages together.
export function normalizeContent(text) {
	return String(text || "")
		.toLowerCase()
		.normalize("NFKC")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

function makeBucket(capacity, now) {
	return { tokens: capacity, last: now };
}

function drain(bucket, capacity, refillPerSec, now) {
	const elapsed = Math.max(0, now - bucket.last) / 1000;
	bucket.tokens = Math.min(capacity, bucket.tokens + elapsed * refillPerSec);
	bucket.last = now;
	if (bucket.tokens >= 1) {
		bucket.tokens -= 1;
		return true;
	}
	return false;
}

export function createMessageRateLimiter() {
	const senders = new Map(); // senderKey -> bucket
	const contents = new Map(); // normalized content -> bucket
	const stats = { allowed: 0, senderDrops: 0, contentDrops: 0, powBypass: 0 };

	return {
		stats,
		// `powBits` is the VALIDATED NIP-13 difficulty of the event (see
		// validatedDifficulty in nostr/pow.js; 0 for anything unmined, and 0 is the
		// right answer for a guild or side-channel caller that has no event to score).
		//
		// TWO THINGS HAPPEN HERE THAT DID NOT BEFORE, both ported from ios rather than
		// invented, because this limiter is meant to be their limiter:
		//
		// 1. PoW AT OR ABOVE THE BYPASS BAR SKIPS THE SENDER BUCKET. Not "gets a bigger
		//    bucket" - skips it. The bucket exists to throttle one loud key, and a key
		//    that mined every message is not free to be loud: it is paying per message,
		//    which is the thing the bucket was standing in for. The CONTENT bucket still
		//    applies, so this is never a licence to flood one sentence.
		//
		// 2. A REJECTED SENDER NEVER REACHES THE CONTENT BUCKET. This file used to drain
		//    both and claimed in a comment that ios did too; ios guards and returns
		//    ("Rejected senders must not mint attacker-keyed content entries").
		//
		//    MINT is the word that matters, and it is about EXISTENCE rather than about
		//    starving anyone of tokens - a refused drain still accumulates, so draining
		//    on a dropped message barely moves the arithmetic. What it does is create and
		//    spend a bucket keyed by a string the ATTACKER chose, which is then sitting
		//    there empty when the first legitimate person says it. Somebody already
		//    throttled can pre-drain the phrase of their choosing, for free, as often as
		//    they like. Returning here means the only messages that ever key a content
		//    bucket are ones that actually got through.
		allow(senderKey, content, { powBits = 0, now = Date.now() } = {}) {
			if (senders.size > MAX_TRACKED) senders.clear();
			if (contents.size > MAX_TRACKED) contents.clear();

			let senderOk = true;
			if (powBits < POW_RATE_BYPASS_BITS) {
				let sb = senders.get(senderKey);
				if (!sb) senders.set(senderKey, (sb = makeBucket(SENDER_CAPACITY, now)));
				senderOk = drain(sb, SENDER_CAPACITY, SENDER_REFILL_PER_SEC, now);
			} else {
				stats.powBypass++;
			}
			if (!senderOk) {
				stats.senderDrops++;
				return false;
			}

			const key = normalizeContent(content);
			let contentOk = true;
			if (key) {
				let cb = contents.get(key);
				if (!cb) contents.set(key, (cb = makeBucket(CONTENT_CAPACITY, now)));
				contentOk = drain(cb, CONTENT_CAPACITY, CONTENT_REFILL_PER_SEC, now);
			}

			if (contentOk) {
				stats.allowed++;
				return true;
			}
			stats.contentDrops++;
			return false;
		},
	};
}

// presence heartbeats get their own, looser sender-only limiter: a legitimate
// client announces every ~20s, so 1-per-5s with a small burst never touches
// real traffic but bounds how hard one key can churn the roster.
export function createPresenceRateLimiter() {
	const senders = new Map();
	return {
		allow(senderKey, now = Date.now()) {
			if (senders.size > MAX_TRACKED) senders.clear();
			let sb = senders.get(senderKey);
			if (!sb) senders.set(senderKey, (sb = makeBucket(3, now)));
			return drain(sb, 3, 0.2, now);
		},
	};
}
