// THE BOT'S OWN KEYS, REMEMBERED - so a client can tell the bot from somebody wearing
// its name.
//
// The bot is deliberately a burner: it mints a fresh keypair on boot and rotates every
// three quarters of an hour (see bot.mjs). That is good for the bot and terrible for a
// reader, because the one thing that normally identifies a nostr account - its key - is
// by design different every time you look. "glub.bot#8f21" said something yesterday and
// "glub.bot#c003" says something now, and a reader has no way to know that the second
// one is us and a third one is not.
//
// A nip-05 would be the usual answer and it is the wrong one here: nip-05 maps ONE name
// to ONE key, and this key changes on a timer. So instead the deployment keeps a roster
// of the keys it has actually used, serves it, and the client treats anything wearing
// the bot's name from a key not on that roster as an impersonation.
//
// WHY THIS IS PERSISTED. The deploy loop restarts the api on every push. Held only in
// memory, a restart would empty the roster - and the client's rule is destructive (it
// DROPS those events), so an empty roster does not degrade to "unverified", it degrades
// to deleting the real bot's own recent messages, which are still sitting in relay
// backlogs signed by keys this process has never heard of. Written down, a restart
// costs nothing.
//
// WHY IT IS PRUNED. A roster that grows forever is a permanent record of every identity
// the bot has ever worn, which is the exact opposite of what rotating keys is for: an
// observer could read the whole history off one endpoint and link every one of them
// together. Keys age out, and the window is only as long as it needs to be for a client
// to still recognise a message it might plausibly still be holding.

import fs from "node:fs";
import path from "node:path";

const HEX64 = /^[0-9a-f]{64}$/;

// How long a key stays on the roster after the bot stops using it.
//
// The floor is set by what a client can still be holding: relays replay ephemeral
// events for a while, and a reader who leaves a tab open keeps a buffer of what it has
// already received. A window shorter than that turns the bot's own older messages into
// impersonations. A day is comfortably past both, and comfortably short of "forever".
export const DEFAULT_MAX_AGE_MS = 24 * 3600_000;

// ...and a hard ceiling on the count, for the case the window cannot bound it: a crash
// loop that mints a key per restart, or somebody setting the rotation to a minute.
// Oldest go first, which is the same order the age prune uses.
export const DEFAULT_MAX = 96;

export function createBotKeys({ statePath, maxAgeMs = DEFAULT_MAX_AGE_MS, max = DEFAULT_MAX } = {}) {
	const file = statePath ? path.resolve(statePath) : "";
	// pk -> first time we saw it. FIRST, not last: the question the age prune asks is
	// "how long ago could this key have been posting", and re-recording the current key
	// would keep the oldest entry alive for as long as the bot happened not to rotate.
	const keys = new Map();

	function load() {
		if (!file) return;
		try {
			const raw = JSON.parse(fs.readFileSync(file, "utf8"));
			for (const rec of raw.keys || []) {
				const pk = String(rec && rec.pk).trim().toLowerCase();
				const at = Number(rec && rec.at);
				if (HEX64.test(pk) && Number.isFinite(at)) keys.set(pk, at);
			}
		} catch {
			// first run, or a file we cannot read. An empty roster is the safe default in
			// the sense that matters: the client's rule is "no roster means judge nobody",
			// so the failure is that impersonation goes unmarked for a while, not that the
			// real bot gets dropped.
		}
		prune();
	}

	function save() {
		if (!file) return;
		try {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			const tmp = `${file}.tmp`;
			fs.writeFileSync(tmp, JSON.stringify({ keys: [...keys].map(([pk, at]) => ({ pk, at })) }, null, 2));
			fs.renameSync(tmp, file); // atomic: never a half-written roster
		} catch (e) {
			console.error(`[botkeys] could not persist roster: ${e.message}`);
		}
	}

	// Age first, then the count ceiling. Both walk oldest-first, and `keys` is a Map, so
	// insertion order is the order they were first seen.
	function prune(now = Date.now()) {
		let dropped = 0;
		for (const [pk, at] of keys) {
			if (now - at <= maxAgeMs) break; // insertion-ordered: the first fresh one ends it
			keys.delete(pk);
			dropped++;
		}
		while (keys.size > max) {
			keys.delete(keys.keys().next().value);
			dropped++;
		}
		return dropped;
	}

	// Called on every key the bot adopts. Idempotent: re-recording a key it is already
	// holding must not refresh its age (see the note on `keys`).
	function record(pubkey) {
		const pk = String(pubkey || "").trim().toLowerCase();
		if (!HEX64.test(pk)) return false;
		if (keys.has(pk)) return false;
		keys.set(pk, Date.now());
		prune();
		save();
		return true;
	}

	// The roster as the route serves it: newest first, because a client checking a live
	// message is overwhelmingly asking about the newest one or two.
	function list() {
		prune();
		return [...keys].sort((a, z) => z[1] - a[1]).map(([pk]) => pk);
	}

	function has(pubkey) {
		prune();
		return keys.has(String(pubkey || "").trim().toLowerCase());
	}

	function stats() {
		prune();
		let oldest = 0;
		for (const at of keys.values()) if (!oldest || at < oldest) oldest = at;
		return { count: keys.size, maxAgeMs, max, oldestAgeMs: oldest ? Date.now() - oldest : 0 };
	}

	load();
	return { record, list, has, stats, prune };
}
