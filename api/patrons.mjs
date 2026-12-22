// Patronage: a NIP-05 identity under glub's domain, for somebody who zapped the
// operator (zapwatch.mjs decides that) or whom an admin named by hand.
//
// There is no money in here any more. It used to mint invoices against LNbits or a
// cashu mint and hold the proceeds; a zap goes straight from the donor's wallet to
// the operator's, and all this module ever sees is the verified receipt.
//
// This owns its OWN sqlite file, deliberately not the history db. That one is a
// rolling cache with a prune loop pointed at it, and is safe to delete to reclaim
// disk; this one is the only record that someone paid. Mixing the two would put
// paid identities one `rm glub-history.db` away from being gone.
//
// Authentication is a non-problem here and it's worth saying why: every command
// arrives as a nostr event whose signature the aggregator has already verified
// (aggregator.mjs), so `ev.pubkey` is proof of the key, not a claim about it. There
// are no tokens to issue, steal, or expire - a request to rename `pubkey` that
// isn't signed by `pubkey` cannot reach this module at all.

import { DatabaseSync } from "node:sqlite";
import { nip19 } from "nostr-tools";

const NAME_MAX = 32; // long enough for a handle, short enough to read in a profile
// NIP-05 local parts are restricted to this set, so a glub display name ("frankie 🐟")
// cannot be used verbatim - it gets folded down to what the spec permits.
const NAME_OK = /^[a-z0-9\-_.]+$/;
// "_" is NIP-05's root identifier: `_@glub.chat` renders as bare "glub.chat" in
// clients, so handing it to a patron would let them impersonate the domain itself.
// The rest are the names an operator or an official account would want later.
const RESERVED = new Set([
	"_", "admin", "administrator", "api", "bot", "glub", "glubchat", "glub-chat", "glubbot",
	"help", "info", "mod", "moderator", "no-reply", "noreply", "official", "operator",
	"owner", "root", "security", "staff", "support", "system", "webmaster",
]);

const now = () => Math.floor(Date.now() / 1000);

// The only spelling of a pubkey this module writes for itself, and the only one
// NIP-05 permits in a published document.
const HEX64 = /^[0-9a-f]{64}$/;

// "npub1..." -> 64-char hex, or "" for anything that isn't one.
function npubToHex(value) {
	const s = String(value || "").trim().toLowerCase();
	if (!s.startsWith("npub1")) return "";
	try {
		const { type, data } = nip19.decode(s);
		return type === "npub" && typeof data === "string" ? data.toLowerCase() : "";
	} catch {
		return "";
	}
}

// ...and back, so a row stored under the other spelling can be found by the hex
// that arrives on a signed event.
function hexToNpub(hex) {
	try {
		return nip19.npubEncode(hex);
	} catch {
		return "";
	}
}

// Fold a display name down to something NIP-05 permits. Returns "" when nothing
// usable survives (a name that is entirely emoji, say), which callers treat as
// "pick one for them" rather than as an error.
export function sanitizeNip05Name(raw) {
	return String(raw || "")
		.toLowerCase()
		.replace(/[^a-z0-9\-_.]+/g, "") // drop, rather than substitute: "a b" -> "ab", not "a-b"
		.replace(/^[-_.]+|[-_.]+$/g, "") // no leading/trailing punctuation
		.slice(0, NAME_MAX);
}

export function createPatrons({
	dbPath,
	renameCooldownSec,
	domain = "",
	// An EXTERNAL nip-05 document to consult too. The patrons table is only one of
	// the ways a pubkey can already have an identity on this domain - an operator's
	// own hand-written entry, or a list that predates this table, is invisible to it.
	//
	// Off unless set, deliberately. When THIS api serves the document it is just a
	// view of the table two lines up, so defaulting to the domain would send the
	// process out through dns and back into itself to re-read what it already knows.
	// Point it at a list this api does NOT serve and the check earns its round trip.
	nip05Url = "",
	// how long that document is cached. Short by design: an identity added by
	// hand should be recognised within the minute, not after a restart.
	publishedTtlMs = 60_000,
}) {
	const db = new DatabaseSync(dbPath);
	db.exec(`
		PRAGMA journal_mode = WAL;

		CREATE TABLE IF NOT EXISTS patrons (
			pubkey     TEXT PRIMARY KEY,
			name       TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			renamed_at INTEGER,
			-- NULL = never expires, which is every row today. The column exists now so
			-- that making patronage renewable later is a policy change rather than a
			-- migration against the one table we can't afford to get wrong.
			expires_at INTEGER
		);
		CREATE UNIQUE INDEX IF NOT EXISTS idx_patrons_name ON patrons (name);

		-- every zap receipt already looked at, granted or not, so a relay replaying
		-- history never grants twice and a restart does not re-read the world
		CREATE TABLE IF NOT EXISTS zap_receipts (
			id         TEXT PRIMARY KEY,
			sender     TEXT,
			sats       INTEGER,
			created_at INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
	`);
	// An older database also has an invoices table from the paid-invoice days. It is
	// left where it is: nothing reads it, and it is the record of who paid back then.

	// How a patron came to be one: "zap", "admin", or NULL for rows from before.
	const patronCols = new Set(db.prepare(`PRAGMA table_info(patrons)`).all().map((c) => c.name));
	if (!patronCols.has("source")) db.exec(`ALTER TABLE patrons ADD COLUMN source TEXT`);

	const q = {
		patron: db.prepare(`SELECT * FROM patrons WHERE lower(pubkey) = ?`),
		byName: db.prepare(`SELECT pubkey FROM patrons WHERE name = ?`),
		allNames: db.prepare(
			`SELECT name, pubkey FROM patrons WHERE expires_at IS NULL OR expires_at > ? ORDER BY name`,
		),
		oneName: db.prepare(
			`SELECT name, pubkey FROM patrons WHERE name = ? AND (expires_at IS NULL OR expires_at > ?)`,
		),
		renamePatron: db.prepare(`UPDATE patrons SET name = ?, renamed_at = ? WHERE lower(pubkey) = ?`),
		rekeyPatron: db.prepare(`UPDATE patrons SET pubkey = ? WHERE pubkey = ?`),
		everyKey: db.prepare(`SELECT pubkey, name FROM patrons`),
		insertSourced: db.prepare(`INSERT INTO patrons (pubkey, name, created_at, source) VALUES (?, ?, ?, ?)`),
		setName: db.prepare(`UPDATE patrons SET name = ? WHERE lower(pubkey) = ?`),
		deletePatron: db.prepare(`DELETE FROM patrons WHERE lower(pubkey) = ?`),
		receiptSeen: db.prepare(`SELECT 1 FROM zap_receipts WHERE id = ?`),
		insertReceipt: db.prepare(`INSERT OR IGNORE INTO zap_receipts (id, sender, sats, created_at) VALUES (?, ?, ?, ?)`),
		getMeta: db.prepare(`SELECT v FROM meta WHERE k = ?`),
		setMeta: db.prepare(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`),
		countPatrons: db.prepare(`SELECT COUNT(*) AS n FROM patrons`),
		countReceipts: db.prepare(`SELECT COUNT(*) AS n FROM zap_receipts`),
	};

	const nameFree = (name, forPubkey) => {
		if (RESERVED.has(name)) return false;
		const row = q.byName.get(name);
		return !row || row.pubkey.toLowerCase() === String(forPubkey || "").toLowerCase();
	};

	// Pick the best available name for someone who just became a patron. A zap from
	// outside glub never chose one, and a chosen one can be taken, so this must always
	// succeed - and the ladder ends somewhere that cannot collide.
	function resolveName(desired, pubkey) {
		const base = sanitizeNip05Name(desired);
		if (base && nameFree(base, pubkey)) return base;
		if (base) {
			// the same #suffix glub already prints beside a name in chat, so the fallback
			// still reads as the person you were just talking to
			const suffixed = `${base.slice(0, NAME_MAX - 5)}-${pubkey.slice(-4)}`;
			if (nameFree(suffixed, pubkey)) return suffixed;
		}
		return `glub-${pubkey.slice(0, 8)}`; // a pubkey prefix collides only with itself
	}

	// --- the two spellings of a pubkey -----------------------------------------
	// Everything this module writes is the lowercase hex off a signed event. A row
	// holding anything else is one somebody added by hand, and it is broken twice
	// over in ways that look nothing alike from the two sides:
	//
	//   - to READERS: /.well-known/nostr.json serves the column verbatim, and NIP-05
	//     says those values are hex. An npub sitting there means every client that
	//     looks the name up reads the wrong shape and reports the identity as
	//     unverified. The operator sees their name in the document and assumes it works.
	//   - to US: patronOf keys on the hex, misses, and tells that same person they
	//     are not a patron - while publishedIdentity, which decodes npubs, says they
	//     are. That disagreement is what made !nip05 and the buying path contradict each other.
	//
	// One cause, so one fix: rewrite the key to hex wherever we find it. Not a
	// per-caller "try both spellings", which would have left the served document -
	// the half that actually matters to anyone else - broken.
	function rekey(row, hex) {
		q.rekeyPatron.run(hex, row.pubkey);
		console.log(`[patrons] ${row.name}: rewrote a hand-added key to hex - it can verify now`);
		return q.patron.get(hex);
	}

	// Rows that predate this, fixed once at open. The lazy path below only ever sees
	// people who talk to the bot; a patron who never types a command is exactly the
	// one who would go on failing to verify with nobody noticing.
	function normalizeKeys() {
		for (const row of q.everyKey.all()) {
			const raw = String(row.pubkey || "");
			if (HEX64.test(raw)) continue;
			const hex = npubToHex(raw) || (HEX64.test(raw.toLowerCase()) ? raw.toLowerCase() : "");
			if (!hex) {
				console.warn(`[patrons] ${row.name} is stored under something that is neither hex nor an npub - leaving it alone`);
				continue;
			}
			// A row already holding this key under a different name is a genuine
			// duplicate, and deleting a row from the one table that records that
			// somebody paid is not a decision to make automatically.
			const clash = q.patron.get(hex);
			if (clash && clash.pubkey !== raw) {
				console.warn(`[patrons] "${row.name}" and "${clash.name}" are one key in two spellings - "${row.name}" will not verify until it is removed by hand`);
				continue;
			}
			rekey(row, hex);
		}
	}
	normalizeKeys();

	// Matched case-insensitively, and against the npub spelling too: a key added by
	// hand after we opened the db has had no chance to go through normalizeKeys, and
	// being strict there costs an operator their own patron status.
	function patronOf(pubkey) {
		const pk = String(pubkey || "").toLowerCase();
		let row = q.patron.get(pk);
		if (!row && HEX64.test(pk)) {
			const npub = hexToNpub(pk);
			const stored = npub ? q.patron.get(npub) : null;
			if (stored) row = rekey(stored, pk);
		}
		if (!row) return null;
		if (row.expires_at && row.expires_at <= now()) return null;
		return row;
	}

	// a burst of lookups becomes one request; this does not exist for throughput
	let publishedCache = { at: 0, byPubkey: new Map() };

	async function publishedIdentity(pubkey) {
		if (!nip05Url) return null;
		const pk = String(pubkey || "").toLowerCase();
		if (Date.now() - publishedCache.at > publishedTtlMs) {
			try {
				const res = await fetch(nip05Url, { signal: AbortSignal.timeout(5000) });
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				const body = await res.json();
				const byPubkey = new Map();
				for (const [n, key] of Object.entries(body?.names || {})) {
					if (typeof key !== "string") continue;
					byPubkey.set(key.toLowerCase(), n);
					// NIP-05 says these are hex, and a conforming document only ever has
					// hex. A hand-edited one is exactly where an npub turns up instead -
					// so index that form too rather than failing to recognise someone the
					// operator has already listed. (Their entry still won't RESOLVE for
					// other clients until it's hex; this only stops us billing them.)
					const hex = npubToHex(key);
					if (hex) byPubkey.set(hex, n);
				}
				publishedCache = { at: Date.now(), byPubkey };
			} catch (e) {
				// Fail open: an unreadable document just means "not listed there"
				console.error(`[patrons] could not read ${nip05Url}: ${e.message}`);
				publishedCache = { at: Date.now(), byPubkey: publishedCache.byPubkey };
				return null;
			}
		}
		const found = publishedCache.byPubkey.get(pk);
		return found ? { name: found } : null;
	}

	// --- granting ----------------------------------------------------------------
	// Make `pubkey` a patron. From a verified zap, or from an admin.
	//
	// Somebody who already is one keeps the identity they have: a second zap is a
	// second thank-you, not a rename. An admin who names a name is the exception -
	// that is a deliberate act by the person who runs the domain, so it may take a
	// reserved name and skips the rename cooldown, but never takes one somebody holds.
	function grant(pubkey, desired = "", { source = "zap", force = false } = {}) {
		const pk = String(pubkey || "").toLowerCase();
		if (!HEX64.test(pk)) return { status: "invalid" };
		const existing = patronOf(pk);
		if (existing && !force) return { status: "already", patron: existing };
		if (existing) {
			const name = sanitizeNip05Name(desired);
			if (!name || name === existing.name) return { status: "already", patron: existing };
			const holder = q.byName.get(name);
			if (holder && holder.pubkey.toLowerCase() !== pk) return { status: "taken", name };
			q.setName.run(name, existing.pubkey.toLowerCase());
			return { status: "renamed", patron: q.patron.get(existing.pubkey.toLowerCase()), previous: existing.name };
		}
		let name;
		if (force && sanitizeNip05Name(desired)) {
			name = sanitizeNip05Name(desired);
			if (q.byName.get(name)) return { status: "taken", name };
		} else {
			name = resolveName(desired, pk);
		}
		q.insertSourced.run(pk, name, now(), source);
		return { status: "granted", patron: q.patron.get(pk) };
	}

	function revoke(pubkey) {
		const patron = patronOf(pubkey);
		if (!patron) return { status: "absent" };
		q.deletePatron.run(patron.pubkey.toLowerCase());
		return { status: "revoked", patron };
	}

	// the zap watcher's memory: which receipts it has looked at, and how far it got
	const receiptSeen = (id) => !!q.receiptSeen.get(String(id));
	function rememberReceipt(id, { sender = "", sats = 0, at = now() } = {}) {
		q.insertReceipt.run(String(id), sender, sats, at);
		const last = Number(q.getMeta.get("zaps_since")?.v || 0);
		if (at > last) q.setMeta.run("zaps_since", String(at));
	}
	// where to start reading receipts. First run: now - money that arrived before
	// patronage-by-zap existed was not offered anything, and should not be surprised.
	function zapsSince() {
		const v = Number(q.getMeta.get("zaps_since")?.v || 0);
		if (v) return v;
		const t = now();
		q.setMeta.run("zaps_since", String(t));
		return t;
	}

	// --- renaming ---	// --- renaming --------------------------------------------------------------
	// Async for the same reason requestInvoice is: "are you a patron" is a question
	// about the published document as much as about this table, and the two must
	// answer it the same way. They did not - !nip05 asked only the table and said
	// "not a patron yet" to someone the buying path had just told
	// they already had an identity.
	async function rename(pubkey, requested) {
		const patron = patronOf(pubkey);
		if (!patron) {
			// Named in the document but absent from the table. Under the usual setup
			// patronOf has already adopted them and we never get here; what is left is
			// a list this process genuinely does not serve, where writing a row would
			// mint a name that nothing resolves. Saying so beats both lying about a
			// rename and pretending they are a stranger.
			const published = await publishedIdentity(pubkey);
			if (published) return { status: "external", name: published.name };
			return { status: "not-patron" };
		}

		const name = sanitizeNip05Name(requested);
		if (!name || !NAME_OK.test(name)) return { status: "invalid" };
		if (name === patron.name) return { status: "unchanged", patron };
		if (!nameFree(name, pubkey)) return { status: "taken" };

		// Rate limited per pubkey rather than per IP: the pubkey is the thing we can
		// actually prove, and it is the thing a name belongs to. The first rename is
		// always free - an auto-claimed name may well have been mangled on the way
		// through sanitizeNip05Name, and charging someone a cooldown to fix that
		// would be punishing them for our own transliteration.
		if (patron.renamed_at && now() - patron.renamed_at < renameCooldownSec) {
			return { status: "cooldown", retryAfter: patron.renamed_at + renameCooldownSec - now(), patron };
		}

		// patron.pubkey, not the argument: patronOf may have just rewritten the row's
		// key, and the two are the same person by definition once it has.
		q.renamePatron.run(name, now(), patron.pubkey.toLowerCase());
		return { status: "ok", patron: q.patron.get(patron.pubkey.toLowerCase()), previous: patron.name };
	}

	// --- what /.well-known/nostr.json serves ------------------------------------
	function names(only = "") {
		const wanted = sanitizeNip05Name(only);
		const rows = wanted ? q.oneName.all(wanted, now()) : q.allNames.all(now());
		const out = Object.create(null);
		for (const r of rows) out[r.name] = r.pubkey;
		return out;
	}

	return {
		publishedIdentity,
		grant,
		revoke,
		receiptSeen,
		rememberReceipt,
		zapsSince,
		rename,
		names,
		patronOf,
		stats() {
			return { patrons: q.countPatrons.get().n, receipts: q.countReceipts.get().n };
		},
		close: () => db.close(),
	};
}
