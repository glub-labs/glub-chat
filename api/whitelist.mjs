// THE INSTANCE'S DEFAULT WHITELIST, and how it forgets.
//
// The list is the default a client picks up when it has no opinion about somebody yet
// (see public/js/nostr/whitelist.js). It is a plain file an admin edits - from the action
// popup, or by hand - and it only ever grew: a key added in March for a good reason was
// still vouched for in November after its owner had rotated away from it or simply
// stopped turning up.
//
// So the file now carries a LAST SEEN stamp per key, and a key nobody has seen in
// MAX_AGE_MS is dropped. "Seen" means this deployment observed a signed chat event from
// that key - the aggregator has already verified it by the time we hear about it, so a
// stamp cannot be forged by anyone who is not holding the secret.
//
// THE SHAPE ON DISK stays backwards compatible in both directions:
//
//   { "keys": ["<hex>", ...], "seen": { "<hex>": <unix seconds> } }
//
// `keys` is exactly what it was, which is what every deployed client reads; `seen` is a
// sibling nothing else has to know about. A file with no `seen` at all - an old one, or
// one an operator wrote by hand - is valid and every key in it gets a full window's grace
// from the moment we first read it.
//
// THE FILE IS THE SOURCE OF TRUTH, NOT THIS PROCESS. An operator can edit it under us,
// and the write path already re-read before every change for exactly that reason. So
// nothing here holds an authoritative copy of the list: touches accumulate in memory as
// PENDING STAMPS, and a flush re-reads, merges the stamps for keys that are still there,
// prunes, and writes. A key an operator deleted by hand stays deleted; one they added by
// hand gets stamped on the next flush.
//
// AND PRUNING NEVER RUNS ON A FAILED READ. An unreadable or malformed file means we do
// not know what the list is, and "we could not read it" must not turn into "so it is
// empty now" - that is one bad parse away from every channel on the instance emptying.
import { readFileSync, writeFileSync, renameSync } from "node:fs";

const HEX64 = /^[0-9a-f]{64}$/;

// Thirty days. Long enough that somebody who goes quiet over a holiday is still vouched
// for when they come back, short enough that the list describes who is actually here.
export const DEFAULT_MAX_AGE_MS = 30 * 24 * 3600_000;

// How often pending stamps are written down. Chat is continuous, so touching the disk per
// event is out of the question - and the cost of losing a few minutes of stamps to a
// restart is nil, because a key that is being seen at all will be seen again.
export const DEFAULT_FLUSH_MS = 5 * 60_000;

// ...and how often the age rule is applied. Daily: the window is thirty days, so the
// difference between pruning now and pruning in an hour cannot matter, and a sweep that
// rewrites the file is worth doing rarely.
export const DEFAULT_PRUNE_MS = 24 * 3600_000;

// How long has() trusts its cached key set before re-reading the file. Short, because
// this is what a gate asks and an admin listing somebody wants it to take effect while
// they are still watching - long enough that a burst of commands costs one read.
export const KNOWN_LEASE_MS = 5_000;

const nowSec = () => Math.floor(Date.now() / 1000);
const clean = (pubkey) => {
	const s = String(pubkey || "").trim().toLowerCase();
	return HEX64.test(s) ? s : "";
};

export function createWhitelist({
	file,
	maxAgeMs = DEFAULT_MAX_AGE_MS,
	max = 5000,
	// A ceiling on pending stamps between flushes, against a flood of keys that are on
	// the list. It cannot be exceeded in practice - the list itself is capped - but this
	// map is fed straight from the network and gets a bound of its own on principle.
	maxPending = 20000,
	// Keys that are ALWAYS on the list: the instance's admins. A function, because the
	// admin list changes at runtime (a redeemed !auth code, a hand-edited state file).
	// They are written into the file by ensurePinned and are never pruned for being
	// quiet - an operator who goes a month without speaking is still the operator.
	pinned = () => [],
} = {}) {
	const pinnedSet = () => {
		const out = new Set();
		try {
			for (const k of pinned() || []) {
				const pk = clean(k);
				if (pk) out.add(pk);
			}
		} catch {} // a broken source pins nobody rather than breaking the list
		return out;
	};
	// pk -> unix seconds, waiting to be written down
	let pending = new Map();
	// A CACHE, and only ever used to answer "is this key worth stamping". Never written
	// back as the list: the file decides that. Stale by at most one flush, and the cost
	// of being stale is a missed stamp or a pending entry dropped at flush - both
	// harmless, and both self-correcting on the next read.
	let known = new Set();
	let loadedOk = false;

	// Returns { keys, seen, ok }. ok:false means we could not read the file, which is
	// NOT the same as an empty list and is what stops prune from running.
	function read() {
		let raw;
		try {
			raw = JSON.parse(readFileSync(file, "utf8"));
		} catch (e) {
			// A missing file is an empty list and nothing is wrong with that - it is what
			// an instance that has never listed anybody looks like. Anything else (a
			// half-written file, bad json, a permissions problem) is us not knowing.
			//
			// `known` is cleared on the way out, which the ok:false path does NOT do and
			// must not: there, the caller decides (has() empties it, flush() refuses to
			// prune). Here there is nothing to decide - the file says the list is empty,
			// so the cache says so too. Without this line a deleted file left the last
			// set we happened to read alive for the life of the process, and every key
			// on it stayed vouched for forever.
			if (e && e.code === "ENOENT") {
				known = new Set();
				return { keys: [], seen: new Map(), ok: true };
			}
			return { keys: [], seen: new Map(), ok: false };
		}
		const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.keys) ? raw.keys : null;
		if (!list) return { keys: [], seen: new Map(), ok: false };
		const keys = [];
		for (const k of list) {
			const pk = clean(k);
			if (pk && !keys.includes(pk)) keys.push(pk);
			if (keys.length >= max) break;
		}
		const seen = new Map();
		const rawSeen = raw && !Array.isArray(raw) && raw.seen && typeof raw.seen === "object" ? raw.seen : {};
		for (const [k, at] of Object.entries(rawSeen)) {
			const pk = clean(k);
			const ts = Number(at);
			// a stamp for a key that is no longer listed is dropped here rather than
			// carried, so `seen` cannot outgrow `keys`
			if (pk && Number.isFinite(ts) && ts > 0 && keys.includes(pk)) seen.set(pk, ts);
		}
		loadedOk = true;
		known = new Set(keys);
		return { keys, seen, ok: true };
	}

	// Write atomically. A reader of this file is every client on the instance, and a
	// torn read of a half-written file is a list that looks malformed - which on the
	// client side means "keep whatever was cached", but on OUR side, on the next
	// startup, would mean ok:false and a list we refuse to prune until it is fixed.
	function write(keys, seen) {
		const obj = { keys, seen: Object.fromEntries([...seen].filter(([pk]) => keys.includes(pk))) };
		const tmp = `${file}.tmp`;
		writeFileSync(tmp, JSON.stringify(obj, null, "\t") + "\n");
		renameSync(tmp, file);
		known = new Set(keys);
		knownAt = Date.now(); // we just wrote it; no need to read it back
	}

	// IS THIS KEY ON THE LIST? The question a gate asks, and it wants the FILE's answer
	// rather than whatever was cached at the last flush - an admin who lists somebody
	// should not have to wait five minutes for it to take effect.
	//
	// So the cache gets a short lease of its own. A file read per call would be one
	// syscall per bot command, which is survivable but pointless; a lease of a few
	// seconds makes a burst of commands cost one read and still lands an admin's change
	// while they are still looking at the screen.
	//
	// A file we could not read answers NO, for everything. That is the fail-closed
	// direction and it is the right one here: this gates a feature, and the cost of
	// being wrong is that a listed person is told no until the file is readable again -
	// against handing the model to everybody on the network because a parse failed.
	let knownAt = 0;
	function has(pubkey, { now = Date.now(), leaseMs = KNOWN_LEASE_MS } = {}) {
		const pk = clean(pubkey);
		if (!pk) return false;
		// >=, not >: `leaseMs: 0` has to mean "read every time", and with a strict > two
		// calls in the same millisecond share an answer - which is exactly the case a
		// caller passing 0 is trying to avoid.
		if (!knownAt || now - knownAt >= leaseMs) {
			const { ok } = read(); // sets `known`, or leaves it empty on a bad parse
			if (!ok) known = new Set();
			knownAt = now;
		}
		return known.has(pk);
	}

	// Somebody spoke. Recorded only for keys we believe are on the list - the point is to
	// know when a LISTED key was last around, and stamping strangers would turn this into
	// a log of everybody who has ever said anything.
	function touch(pubkey, at = nowSec()) {
		const pk = clean(pubkey);
		if (!pk || !known.has(pk)) return false;
		if (pending.size >= maxPending && !pending.has(pk)) return false;
		pending.set(pk, at);
		return true;
	}

	// Write down what we have seen, and (optionally) apply the age rule.
	//
	// One read-modify-write, so an operator's hand edit between flushes survives: their
	// file is the base, our stamps are merged onto it, and anything they removed stays
	// removed because it is simply not in `keys` to merge onto.
	function flush({ prune = false, now = Date.now() } = {}) {
		const had = pending;
		if (!prune && !had.size) return { ok: true, written: false, stamped: 0, pruned: 0 };
		const { keys, seen, ok } = read();
		if (!ok) {
			// Keep the stamps: the file may be mid-write by an operator's editor, and the
			// next flush will find it readable. Dropping them would lose the only evidence
			// that these keys are active, which is what the prune reads.
			return { ok: false, written: false, stamped: 0, pruned: 0 };
		}
		let stamped = 0;
		for (const [pk, at] of had) {
			if (!keys.includes(pk)) continue; // removed under us: their stamp is moot
			const prev = seen.get(pk) || 0;
			if (at > prev) {
				seen.set(pk, at);
				stamped++;
			}
		}
		pending = new Map();

		// EVERY LISTED KEY GETS A STAMP, and an unstamped one is stamped NOW rather than
		// treated as never seen. That direction is the whole safety of the feature: a key
		// an admin added a minute ago, or an operator wrote in by hand, has no stamp, and
		// reading "no stamp" as "not seen in thirty days" would delete it before its owner
		// ever said a word. Instead it starts its window here.
		let adopted = 0;
		for (const pk of keys) {
			if (!seen.has(pk)) {
				seen.set(pk, nowSec());
				adopted++;
			}
		}

		let pruned = [];
		let next = keys;
		if (prune) {
			const cutoff = Math.floor((now - maxAgeMs) / 1000);
			const pins = pinnedSet();
			pruned = keys.filter((pk) => !pins.has(pk) && (seen.get(pk) || 0) < cutoff);
			if (pruned.length) next = keys.filter((pk) => !pruned.includes(pk));
		}
		if (!stamped && !adopted && !pruned.length) return { ok: true, written: false, stamped: 0, pruned: 0 };
		try {
			write(next, seen);
		} catch (e) {
			return { ok: false, written: false, stamped: 0, pruned: 0, error: e && e.message };
		}
		return { ok: true, written: true, stamped, adopted, pruned: pruned.length, prunedKeys: pruned, count: next.length };
	}

	// Put every pinned key on the list that is not already there. Ahead of the cap: the
	// list being full is a reason to stop vouching for strangers, not for the operator.
	// A file we cannot read is left alone - writing over it would lose whatever is in it.
	function ensurePinned() {
		const pins = pinnedSet();
		if (!pins.size) return { ok: true, added: [] };
		const { keys, seen, ok } = read();
		if (!ok) return { ok: false, added: [] };
		const added = [...pins].filter((pk) => !keys.includes(pk));
		if (!added.length) return { ok: true, added };
		const at = nowSec();
		for (const pk of added) seen.set(pk, at);
		try {
			write([...keys, ...added], seen);
		} catch (e) {
			return { ok: false, added: [], error: e && e.message };
		}
		return { ok: true, added };
	}

	function isPinned(pubkey) {
		const pk = clean(pubkey);
		return !!pk && pinnedSet().has(pk);
	}

	// The list as the write path wants it: keys, and the stamps beside them.
	function snapshot() {
		return read();
	}

	function stats() {
		const { keys, seen, ok } = read();
		let oldest = 0;
		for (const at of seen.values()) if (!oldest || at < oldest) oldest = at;
		return { ok, count: keys.length, stamped: seen.size, pending: pending.size, oldestSeen: oldest, maxAgeMs, file };
	}

	// Timers, started by the server and not by construction - a test builds one of these
	// and drives it by hand.
	let flushTimer = null;
	let pruneTimer = null;
	function start({ flushMs = DEFAULT_FLUSH_MS, pruneMs = DEFAULT_PRUNE_MS } = {}) {
		stop();
		read(); // prime `known` so the first touches land
		flushTimer = setInterval(() => flush(), flushMs);
		pruneTimer = setInterval(() => {
			const r = flush({ prune: true });
			if (r.pruned) console.log(`[whitelist] pruned ${r.pruned} key(s) unseen for ${Math.round(maxAgeMs / 86400000)}d (${r.count} left)`);
		}, pruneMs);
		flushTimer.unref?.();
		pruneTimer.unref?.();
	}
	function stop() {
		if (flushTimer) clearInterval(flushTimer);
		if (pruneTimer) clearInterval(pruneTimer);
		flushTimer = pruneTimer = null;
	}

	read();
	knownAt = Date.now();
	return { touch, has, flush, snapshot, stats, start, stop, write, ensurePinned, isPinned, get loadedOk() { return loadedOk; } };
}
