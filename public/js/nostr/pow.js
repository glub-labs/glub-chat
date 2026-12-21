// NIP-13 proof-of-work: mining manager (worker-side loop lives in
// pow-worker.js) plus the difficulty helpers an inbound filter would need.
//
// mining happens on the UNSIGNED event - the nonce tag changes the event id,
// so it must be settled before signing. usage:
//   const nonceTag = await mineNonceTag(unsigned, 12);
//   if (nonceTag) unsigned.tags.push(nonceTag);
//   sign(unsigned);
//
// everything here fails open: no Worker support, a worker crash, or a timeout
// all resolve to null and the caller sends the event unmined - spam defense
// must never be the reason a message can't go out.

// How many leading zero bits we grind into outbound events.
//
// WHO ACTUALLY FILTERS ON THIS, checked against both clients rather than assumed
// (this comment used to say android filtered by default, and that has been untrue
// since 2025-09-02):
//
//   ios      never drops an unmined event. NostrPoW SCORES inbound work and spends
//            it on the rate limiter: >= 8 validated bits skips the per-sender
//            bucket, everything else keeps the strict one (burst 5, 1/sec). Their
//            own note says "never hard-rejected - the network has clients that do
//            not mine", and there is no setting that changes it.
//   android  really does drop - GeohashMessageHandler returns early when
//            validateDifficulty fails, and that returns false outright on a missing
//            nonce - but only when the user has switched PoW on. It ships off
//            (DEFAULT_POW_ENABLED = false), at difficulty 12 if enabled.
//
// So 12 is not the price of being seen by default anywhere. It is worth paying
// anyway, for two smaller reasons that are true: it clears ios's 8-bit bar, so our
// messages are not competing for a stranger's per-sender bucket in a busy channel,
// and it keeps us visible to the android users who did turn the filter on. At ~0.1s
// off-thread the cost is invisible either way.
export const POW_DIFFICULTY = 12;

// a mining round should never block a send for long. The baseline gives ~1000x
// headroom over the expected work at POW_DIFFICULTY; each extra difficulty bit
// ~doubles that work, so the budget doubles per bit too - otherwise mining to a
// strict filter (16/20), especially on a slow device, would routinely time out and
// fail open (send unmined), defeating the point of raising the filter. Capped so a
// mine can never hang a send indefinitely; past the ceiling it still falls back to
// an unmined send.
const MINE_TIMEOUT_BASE_MS = 5000;
const MINE_TIMEOUT_MAX_MS = 30000;
function mineTimeoutMs(difficulty) {
	const extra = Math.max(0, difficulty - POW_DIFFICULTY);
	return Math.min(MINE_TIMEOUT_MAX_MS, MINE_TIMEOUT_BASE_MS * 2 ** extra);
}

let worker = null;
let nextJobId = 1;
const jobs = new Map(); // jobId -> resolve

function ensureWorker() {
	if (worker) return worker;
	try {
		worker = new Worker("/js/nostr/pow-worker.js");
	} catch {
		return null; // no worker support - callers fall back to unmined sends
	}
	worker.onmessage = (e) => {
		const { jobId, nonceTag } = e.data;
		const resolve = jobs.get(jobId);
		if (resolve) {
			jobs.delete(jobId);
			resolve(nonceTag);
		}
	};
	worker.onerror = () => {
		// fail every in-flight job open, then drop the worker so the next mine
		// attempt gets a fresh one.
		for (const resolve of jobs.values()) resolve(null);
		jobs.clear();
		try {
			worker.terminate();
		} catch {}
		worker = null;
	};
	return worker;
}

// mine a ["nonce", n, difficulty] tag for an unsigned event (pubkey,
// created_at, kind, tags, content). resolves to the tag, or null on any
// failure/timeout (caller should send unmined).
export function mineNonceTag(event, difficulty = POW_DIFFICULTY) {
	if (!difficulty || difficulty <= 0) return Promise.resolve(null);
	const w = ensureWorker();
	if (!w) return Promise.resolve(null);
	const jobId = nextJobId++;
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			if (jobs.delete(jobId)) resolve(null);
		}, mineTimeoutMs(difficulty));
		jobs.set(jobId, (tag) => {
			clearTimeout(timer);
			resolve(tag);
		});
		w.postMessage({ jobId, event: { pubkey: event.pubkey, created_at: event.created_at, kind: event.kind, tags: event.tags, content: event.content }, difficulty });
	});
}

// leading zero bits of a hex event id (NIP-13 difficulty of a received event)
export function idDifficulty(idHex) {
	let bits = 0;
	for (const c of String(idHex || "")) {
		const nibble = parseInt(c, 16);
		if (Number.isNaN(nibble)) break;
		if (nibble === 0) {
			bits += 4;
			continue;
		}
		bits += nibble < 2 ? 3 : nibble < 4 ? 2 : nibble < 8 ? 1 : 0;
		break;
	}
	return bits;
}

// the difficulty an event's nonce tag COMMITS to (3rd element), or 0. android
// treats "committed < required" as spam even when the actual id clears the bar.
// VALIDATED NIP-13 DIFFICULTY: what an inbound event's work is actually WORTH.
//
// A direct port of ios's NostrPoW.validatedDifficulty, and the three rules in it are
// each load-bearing:
//
//   the COMMITMENT is the score        not the delivered bits. A spammer mining a
//                                      cheap target and getting a lucky id would
//                                      otherwise be credited for work nobody did.
//   the id must MEET the commitment    or the claim is void and scores 0, which is
//                                      what stops the tag being a free assertion.
//   no nonce scores 0                  so an unmined event can never clear a bar
//                                      above zero, and never buys the bypass below.
//
// Work BEYOND the commitment earns nothing extra, deliberately: 8 bits committed and
// 20 delivered is worth 8, because the 12 spare were luck.
export function validatedDifficulty(event) {
	const committed = committedDifficulty(event);
	if (committed <= 0 || committed > 256) return 0;
	return idDifficulty(event && event.id) >= committed ? committed : 0;
}

// At or above this many VALIDATED bits, an inbound message skips the per-sender rate
// limit bucket - it paid for itself with work. ios's NostrPoW.rateLimitBypassBits, and
// the same number it mines at, so a native client always clears its own bar. We mine 12
// (POW_DIFFICULTY above), which clears it with room.
//
// The per-CONTENT bucket is never bypassed, at any difficulty. That one exists for
// identical copypasta sprayed from many keys, and mining does nothing to make the same
// sentence posted forty times less of a flood - it just means the flooder paid.
export const POW_RATE_BYPASS_BITS = 8;

export function committedDifficulty(event) {
	const tag = (Array.isArray(event.tags) ? event.tags : []).find((t) => Array.isArray(t) && t[0] === "nonce");
	if (!tag) return 0;
	const n = parseInt(tag[2], 10);
	return Number.isFinite(n) ? n : 0;
}
