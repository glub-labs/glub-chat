import { EDIT_TYPE, decodeEditData, decodeSide } from "../public/js/nostr/sidechannel.js";
import { DatabaseSync } from "node:sqlite";

// SQLite-backed event store for the (optional) history API. The chat buffer is
// bounded fairly (see prune(): each channel keeps its newest few however old they
// are, and its last day on top of that, plus caps so neither a flood nor unlimited
// geohashes can grow it without end). We keep only signed kind-20000 chat events that carry a geohash,
// stored verbatim so we can hand them back unchanged for the client to
// re-verify. SQLite (rather than an in-memory array) just so it survives a
// restart.
const MAX_HISTORY = 5000; // hard ceiling on a single history response
// Global (geo-less) history fairness - see history(). No single channel may be more
// than this share of a global page, so a flooded channel cannot BE the global feed.
const GLOBAL_CHANNEL_SHARE = 0.25;
const GLOBAL_OVERFETCH = 4; // rows to read per row returned, so there is something to balance with
const MAX_NOTES = 60_000; // rolling ceiling on cached location notes
const MAX_NOTES_EACH = 1000; // of them by any one author, so nobody can push the rest out
const MAX_NOTES_RESPONSE = 500; // hard ceiling on a single /api/notes response

export function openStore(dbPath) {
	const db = new DatabaseSync(dbPath);
	let hasHistoryStmt = null;

	// WAL, AND THE REASON IS THE EVENT LOOP.
	//
	// node:sqlite is SYNCHRONOUS, so time spent in here is time the http server cannot
	// answer in - exactly like signature verification, except this one also waits on the
	// disk. There were no pragmas at all, which meant the default rollback journal: one
	// fsync'd transaction per inserted event, on the same thread serving every request.
	//
	// Measured on 4000 inserts across 300 channels:
	//
	//   rollback journal   0.964ms each   (1037/sec)
	//   WAL + NORMAL       0.054ms each   (18605/sec)   - 18x
	//
	// At the ~66 events/sec this api stores under load that is 64ms of every second
	// spent writing rather than 4ms, on a fast disk; on a contended vps the fsync is the
	// slow part and the gap is far wider. It is also why readers stopped being served
	// while a flood was being written: in journal mode a write locks the whole file.
	//
	// synchronous=NORMAL is the right companion and not a corner cut. Under WAL it still
	// survives a process crash - which is the failure that actually happens - and risks
	// only the last transactions on a power cut or kernel panic. What is at stake is a
	// few seconds of a chat buffer that is pruned on a timer anyway, and the price of
	// FULL is an fsync per commit, which is the thing being fixed.
	//
	// Both are set before the schema so the very first write already benefits, and both
	// are per-connection except journal_mode, which is persisted in the file header.
	try {
		db.exec("PRAGMA journal_mode = WAL");
		db.exec("PRAGMA synchronous = NORMAL");
	} catch (err) {
		// A filesystem that cannot do WAL (some network mounts) is a reason to run
		// slower, not a reason to refuse to start.
		console.error(`[store] could not enable WAL, continuing on the default journal: ${err.message}`);
	}

	db.exec(`
		CREATE TABLE IF NOT EXISTS events (
			id         TEXT PRIMARY KEY,
			pubkey     TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			geohash    TEXT NOT NULL,
			json       TEXT NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_time ON events (created_at DESC);

		-- location notes (kind 1): persistent, unlike the chat rolling buffer. keyed
		-- by geohash so we can answer prefix queries (all notes nested under a
		-- channel) with a range scan on the geohash index - the thing relays can't
		-- do. expires_at is the NIP-40 expiry (or NULL for never).
		CREATE TABLE IF NOT EXISTS notes (
			id         TEXT PRIMARY KEY,
			pubkey     TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			geohash    TEXT NOT NULL,
			expires_at INTEGER,
			json       TEXT NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_notes_geo ON notes (geohash);
		CREATE INDEX IF NOT EXISTS idx_notes_time ON notes (created_at DESC);

		-- the side channel (kind 20002): reactions and whatever else gets built on
		-- it. Kept ONLY so a client that was not connected when one went past can
		-- still catch up - the events are ephemeral and relays keep nothing, so
		-- without this a reaction is invisible to anyone who arrives afterwards.
		-- Short-lived by design: this is a catch-up buffer, not a record.
		CREATE TABLE IF NOT EXISTS side (
			id         TEXT PRIMARY KEY,
			pubkey     TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			geohash    TEXT NOT NULL,
			json       TEXT NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_side_geo ON side (geohash, created_at DESC);
		CREATE INDEX IF NOT EXISTS idx_side_time ON side (created_at DESC);

		-- edits, kept for as long as the message each one rewrites. The side table lets
		-- go of everything after a day, and a quiet channel's messages are kept far
		-- longer than that: past it, an edited message went back to what it first said.
		-- One row per message and signer, the newest: an edit is the whole new text.
		-- Whether the signer wrote the message is asked when it is read and when it is
		-- pruned, since an edit can get here before its message does.
		CREATE TABLE IF NOT EXISTS edits (
			target     TEXT NOT NULL,
			pubkey     TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			json       TEXT NOT NULL,
			PRIMARY KEY (target, pubkey)
		);

		-- who broadcast with !shout and when. Not content, and not a cache: this is
		-- the ONLY thing standing between the free tier and an unlimited broadcast
		-- channel, because a free shout is gated on counts over a rolling 24 hours
		-- and the api restarts several times a day. Held in memory those counts
		-- would reset on every restart, and the daily cap would quietly become a
		-- per-restart cap - which on the current loop is eight times the intended
		-- volume. So it lives here, where a restart cannot forget it.
		--
		-- No message body is stored. Who and when is all the limit needs, and a
		-- broadcast ledger that also kept everyone's text would be a log of public
		-- speech nobody asked us to keep.
		CREATE TABLE IF NOT EXISTS shouts (
			id     INTEGER PRIMARY KEY AUTOINCREMENT,
			pubkey TEXT NOT NULL,
			tier   TEXT NOT NULL,
			at     INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_shouts_at ON shouts (at DESC);
		CREATE INDEX IF NOT EXISTS idx_shouts_pk ON shouts (pubkey, at DESC);

		-- one person's everything, newest first (/api/history): the three content
		-- tables by author. Without these that question is a full scan of each.
		CREATE INDEX IF NOT EXISTS idx_events_pk ON events (pubkey, created_at DESC);
		CREATE INDEX IF NOT EXISTS idx_notes_pk ON notes (pubkey, created_at DESC);
		CREATE INDEX IF NOT EXISTS idx_side_pk ON side (pubkey, created_at DESC);
	`);

	// The relay a chat event was first read from, added to a table that predates it.
	//
	// SQLite has no "ADD COLUMN IF NOT EXISTS", and this runs on every open against a
	// database that may or may not already have been through it, so the duplicate-column
	// error IS the success case on the second run and there is nothing to do with it.
	// Rows written before this existed keep a NULL and report no relay, which is the
	// truth about them - we did not record one at the time.
	try {
		db.exec(`ALTER TABLE events ADD COLUMN relay TEXT`);
	} catch {}
	// `deep`: past its channel's newest few, and here only because it is from the last day
	// (prune() marks them). The global feed leaves these out: it is made of a little from
	// every channel, and a busy room's whole day would push the quiet ones off it.
	try {
		db.exec(`ALTER TABLE events ADD COLUMN deep INTEGER NOT NULL DEFAULT 0`);
	} catch {}
	db.exec(`CREATE INDEX IF NOT EXISTS idx_shallow_time ON events (created_at DESC) WHERE deep = 0`);
	// a channel's page, and prune()'s ranking without reading a single message's json
	db.exec(`CREATE INDEX IF NOT EXISTS idx_geo_rank ON events (geohash, created_at DESC, id DESC, deep)`);
	db.exec(`DROP INDEX IF EXISTS idx_geo_time`); // the same thing, less

	const insertSideStmt = db.prepare(
		`INSERT OR IGNORE INTO side (id, pubkey, created_at, geohash, json) VALUES (?, ?, ?, ?, ?)`
	);
	const sideByGeoStmt = db.prepare(
		`SELECT json FROM side WHERE geohash = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ?`
	);
	const sideRecentStmt = db.prepare(
		`SELECT json FROM side WHERE created_at >= ? ORDER BY created_at DESC LIMIT ?`
	);
	const pruneSideStmt = db.prepare(`DELETE FROM side WHERE created_at < ?`);
	const keepEditStmt = db.prepare(
		`INSERT INTO edits (target, pubkey, created_at, json) VALUES (?, ?, ?, ?)
		 ON CONFLICT (target, pubkey) DO UPDATE SET created_at = excluded.created_at, json = excluded.json
		 WHERE excluded.created_at > edits.created_at`
	);
	const editOfStmt = db.prepare(`SELECT json FROM edits WHERE target = ? AND pubkey = ?`);
	const pruneEditsStmt = db.prepare(
		`DELETE FROM edits WHERE created_at < ?
		 AND NOT EXISTS (SELECT 1 FROM events WHERE events.id = edits.target AND events.pubkey = edits.pubkey)`
	);
	function keepEdit(ev) {
		const env = decodeSide(ev.content);
		const edit = env && env.t === EDIT_TYPE && decodeEditData(env.d);
		if (edit) keepEditStmt.run(edit.id, ev.pubkey, ev.created_at, JSON.stringify(ev));
	}
	// the ones already here from before there was a table for them
	for (const r of db.prepare(`SELECT json FROM side WHERE json LIKE '%edit%'`).all()) keepEdit(JSON.parse(r.json));

	const insertStmt = db.prepare(
		`INSERT OR IGNORE INTO events (id, pubkey, created_at, geohash, json, relay) VALUES (?, ?, ?, ?, ?, ?)`
	);
	const countStmt = db.prepare(`SELECT COUNT(*) AS n FROM events`);
	const oldestStmt = db.prepare(`SELECT MIN(created_at) AS t FROM events`);
	const channelCountStmt = db.prepare(`SELECT COUNT(DISTINCT geohash) AS n FROM events`);
	// The prune, in steps (see prune()). Every event's place in its own channel, newest
	// first; the (created_at DESC, id) ordering breaks timestamp ties deterministically so
	// the same rows survive each sweep.
	const RANKED = `SELECT id, created_at, deep, ROW_NUMBER() OVER (PARTITION BY geohash ORDER BY created_at DESC, id DESC) AS rn FROM events`;
	const beyondStmt = db.prepare(`SELECT id, created_at, deep, rn FROM (${RANKED}) WHERE rn > ? ORDER BY rn`);
	const deleteEventStmt = db.prepare(`DELETE FROM events WHERE id = ?`);
	const markDeepStmt = db.prepare(`UPDATE events SET deep = 1 WHERE id = ?`);
	// and then only the maxChannels most-recently-active geohashes (ranked by
	// their newest event) are kept, dropping the rest wholesale - geohashes are effectively
	// unlimited, so we retain the freshest and let long-silent channels fall off.
	const pruneChannelsStmt = db.prepare(
		`DELETE FROM events WHERE geohash IN (
			SELECT geohash FROM (
				SELECT geohash, ROW_NUMBER() OVER (ORDER BY MAX(created_at) DESC, geohash DESC) AS rn
				FROM events GROUP BY geohash
			) WHERE rn > ?
		)`
	);

	const insertNoteStmt = db.prepare(
		`INSERT OR IGNORE INTO notes (id, pubkey, created_at, geohash, expires_at, json) VALUES (?, ?, ?, ?, ?, ?)`
	);
	// prefix query via a range scan on the geohash index: every note whose geohash
	// is >= the prefix and < prefix + a byte above all base32 chars ('z' = 0x7a)
	// starts with the prefix. unexpired only. newest first.
	const notesByPrefixStmt = db.prepare(
		`SELECT json FROM notes
		 WHERE geohash >= ? AND geohash < ?
		   AND (expires_at IS NULL OR expires_at > ?)
		 ORDER BY created_at DESC LIMIT ?`
	);
	// one author's cached location notes, newest first (!notes @name) - on idx_notes_pk
	const notesByAuthorStmt = db.prepare(
		`SELECT json FROM notes
		 WHERE pubkey = ? AND (expires_at IS NULL OR expires_at > ?)
		 ORDER BY created_at DESC LIMIT ?`
	);
	// cheap existence probe: lets the aggregator skip verifying a kind-5 deletion
	// whose targets we don't even cache (the overwhelming majority of the firehose).
	const hasNoteStmt = db.prepare(`SELECT 1 FROM notes WHERE id = ? LIMIT 1`);
	// NIP-09: only the author may delete their own note.
	const deleteNoteStmt = db.prepare(`DELETE FROM notes WHERE id = ? AND pubkey = ?`);
	const pruneExpiredStmt = db.prepare(`DELETE FROM notes WHERE expires_at IS NOT NULL AND expires_at <= ?`);
	const pruneNotesCountStmt = db.prepare(
		`DELETE FROM notes WHERE id NOT IN (SELECT id FROM notes ORDER BY created_at DESC LIMIT ?)`
	);
	// a g tag is only a place if it is spelt like one (see placeOfNote): what was let in
	// before that was asked
	const pruneNowhereStmt = db.prepare(`DELETE FROM notes WHERE geohash GLOB '*[^0-9b-hjkmnp-z]*'`);
	const pruneNotesEachStmt = db.prepare(
		`DELETE FROM notes WHERE id IN (
			SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY pubkey ORDER BY created_at DESC) AS nth FROM notes) WHERE nth > ?
		)`
	);
	// what the whole globe is given: pictures first, then words, then the passing hellos
	// of the chat apps (the ones that sign with a throwaway name tag)
	const HAS_MEDIA = ["jpg", "jpeg", "png", "webp", "gif", "avif", "mp4", "mov", "webm"].map((x) => `json LIKE '%.${x}%'`).join(" OR ");
	const worldStmt = (where) =>
		db.prepare(`SELECT pubkey, json FROM notes WHERE (expires_at IS NULL OR expires_at > ?) AND length(json) < 8000 AND (${where}) ORDER BY created_at DESC LIMIT 4000`);
	const worldStmts = [
		{ stmt: worldStmt(HAS_MEDIA), total: 600, each: 200 },
		{ stmt: worldStmt(`NOT (${HAS_MEDIA}) AND json NOT LIKE '%["n",%'`), total: 600, each: 40 },
		{ stmt: worldStmt(`NOT (${HAS_MEDIA}) AND json LIKE '%["n",%'`), total: 300, each: 3 },
	];
	const notesCountStmt = db.prepare(`SELECT COUNT(*) AS n FROM notes`);

	const insertShoutStmt = db.prepare(`INSERT INTO shouts (pubkey, tier, at) VALUES (?, ?, ?)`);
	// One pubkey's own usage, whatever tier they were on at the time. Admin rows are
	// excluded from every count: an admin has no limit, so counting their shouts
	// would only serve to eat somebody else's.
	const shoutMineStmt = db.prepare(`SELECT COUNT(*) AS n FROM shouts WHERE pubkey = ? AND tier != 'admin' AND at >= ?`);
	// ...and the shared free pool, which is the whole anti-abuse measure: a per-pubkey
	// limit alone is no limit at all when anyone can mint a fresh key in a second.
	const shoutFreeStmt = db.prepare(`SELECT COUNT(*) AS n FROM shouts WHERE tier = 'free' AND at >= ?`);
	const pruneShoutsStmt = db.prepare(`DELETE FROM shouts WHERE at < ?`);

	// One row -> one event on the wire. `relay` is NOT part of the signed event and
	// never becomes part of one: it rides alongside as an extra top-level field, which
	// a client either reads or ignores, and which changes nothing about the id or the
	// signature (both are computed from the six canonical fields and nothing else).
	// Absent entirely when we have no source recorded, so a client cannot tell a NULL
	// from an empty string and be tempted to show one.
	let byAuthorStmt = null;
	const rowEvent = (r) => {
		const ev = JSON.parse(r.json);
		if (r.relay) ev.relay = r.relay;
		return ev;
	};

	return {
		db,

		// --- the !shout ledger ---------------------------------------------------
		// `tier` is what the caller was when they shouted - "admin", "patron" or
		// "free" - recorded rather than recomputed, because someone's tier can change
		// between one shout and the next and a limit has to be counted against the
		// rules that applied at the time.
		shoutRecord(pubkey, tier, atSec) {
			insertShoutStmt.run(String(pubkey || "").toLowerCase(), String(tier || "free"), Math.floor(atSec));
		},
		// Both counts in one call, because every decision needs both and two round
		// trips could straddle a second boundary and disagree about the window.
		shoutCounts(pubkey, sinceSec) {
			const since = Math.floor(sinceSec);
			return {
				mine: shoutMineStmt.get(String(pubkey || "").toLowerCase(), since)?.n ?? 0,
				free: shoutFreeStmt.get(since)?.n ?? 0,
			};
		},
		// rows older than the window can never affect a count again
		shoutPrune(beforeSec) {
			return pruneShoutsStmt.run(Math.floor(beforeSec)).changes;
		},

		// returns true if a new row was inserted (false if we'd already seen the id)
		//
		// `relay` is where this copy came from - a relay url, or one of the "api:" markers
		// for an event that was not read from a relay at all (see the aggregator). It is
		// recorded FIRST-WINS for free: INSERT OR IGNORE means the second relay to hand us
		// the same event changes nothing, including this. Optional, and stored as NULL
		// when absent rather than "", so "we never recorded one" and "it came from
		// nowhere" are not the same row.
		insert(ev, geohash, relay = "") {
			const info = insertStmt.run(ev.id, ev.pubkey, ev.created_at, geohash, JSON.stringify(ev), relay || null);
			return info.changes > 0;
		},

		// Fair trim of the chat buffer. Each channel keeps
		//   - its newest perChannelMax, however old: a quiet channel still has its last words
		//   - and whatever else is newer than keepSecs, up to dayMax: a busy one has its day
		// The second kind is held to maxDeep across all channels. Past that they go deepest
		// first, so it is the loudest channels that give theirs up. Then breadth: only the
		// maxChannels most recently active geohashes stay, as geohashes are ~unlimited.
		// Total rows are bounded by perChannelMax * maxChannels + maxDeep.
		// returns how many rows were deleted.
		prune({ perChannelMax, maxChannels, keepSecs = 0, dayMax = 0, maxDeep = 0 }) {
			const per = Math.max(1, perChannelMax | 0);
			const chan = Math.max(1, maxChannels | 0);
			const since = Math.floor(Date.now() / 1000) - keepSecs;
			let trimmed = 0;
			db.exec("BEGIN");
			try {
				let deep = 0;
				for (const r of beyondStmt.all(per)) { // least deep first
					if (r.created_at >= since && r.rn <= dayMax && deep < maxDeep) {
						deep++;
						if (!r.deep) markDeepStmt.run(r.id);
					} else trimmed += deleteEventStmt.run(r.id).changes;
				}
				db.exec("COMMIT");
			} catch (err) {
				db.exec("ROLLBACK");
				throw err;
			}
			return trimmed + pruneChannelsStmt.run(chan).changes;
		},


		// does this channel have anything to show? (the busy page lists only channels that
		// open onto a history - see api/feedmode.mjs)
		hasHistory(geo) {
			hasHistoryStmt ||= db.prepare("SELECT 1 FROM events WHERE geohash = ? LIMIT 1");
			return !!hasHistoryStmt.get(String(geo || ""));
		},
		// Everything this server holds by one key, newest first: chat (and the bitchat
		// reactions that ride in it), location notes, and side-channel events. One page
		// of `limit`, strictly older than `before`; the caller pages by the oldest it got.
		byAuthor({ pubkey, before, limit }) {
			const pk = String(pubkey || "").toLowerCase();
			if (!/^[0-9a-f]{64}$/.test(pk)) return [];
			const lim = Math.min(Math.max(1, limit | 0 || 200), 500);
			const b = before > 0 ? before | 0 : 2 ** 31 - 1;
			byAuthorStmt ||= db.prepare(
				`SELECT json, relay, created_at FROM events WHERE pubkey = ? AND created_at < ? AND json NOT LIKE '%"content":"bitchat1%'
				 UNION ALL SELECT json, NULL, created_at FROM notes WHERE pubkey = ? AND created_at < ?
				 UNION ALL SELECT json, NULL, created_at FROM side WHERE pubkey = ? AND created_at < ?
				 ORDER BY created_at DESC LIMIT ?`,
			);
			return byAuthorStmt.all(pk, b, pk, b, pk, b, lim).map(rowEvent);
		},

		history({ geo, before, limit }) {
			const lim = Math.min(Math.max(1, limit | 0 || 200), MAX_HISTORY);
			const clauses = [];
			const params = [];
			if (geo) {
				clauses.push("geohash = ?");
				params.push(geo);
			} else clauses.push("deep = 0"); // see `deep` above
			// files sent as text (see ingest in aggregator.mjs): none come in any more, and
			// those from before are not handed out while they age away
			clauses.push(`json NOT LIKE '%"content":"bitchat1%'`);
			if (before) {
				clauses.push("created_at < ?");
				params.push(before | 0);
			}
			const where = `WHERE ${clauses.join(" AND ")}`;
			// one channel: nothing to balance, so ask for exactly what was wanted
			if (geo) {
				const rows = db
					.prepare(`SELECT json, relay FROM events ${where} ORDER BY created_at DESC LIMIT ?`)
					.all(...params, lim);
				return rows.map(rowEvent);
			}

			// global: over-fetch so there is something to balance with, then take
			// newest-first while holding any one channel to its share
			const rows = db
				.prepare(`SELECT json, geohash, relay FROM events ${where} ORDER BY created_at DESC LIMIT ?`)
				.all(...params, Math.min(MAX_HISTORY, lim * GLOBAL_OVERFETCH));
			const perChannelMax = Math.max(1, Math.ceil(lim * GLOBAL_CHANNEL_SHARE));
			const taken = new Map(); // geohash -> count
			const out = [];
			const overflow = [];
			for (const r of rows) {
				if (out.length >= lim) break;
				const n = taken.get(r.geohash) || 0;
				if (n >= perChannelMax) {
					overflow.push(r);
					continue;
				}
				taken.set(r.geohash, n + 1);
				out.push(r);
			}
			// still short: the network is quiet, not unfair. Give the page its size.
			for (const r of overflow) {
				if (out.length >= lim) break;
				out.push(r);
			}
			// the fill above appends older rows behind newer ones, so the order the
			// caller is promised has to be restored. Parsed BEFORE sorting rather than
			// inside the comparator, which would re-parse the same json on every
			// comparison.
			const events = out.map(rowEvent);
			events.sort((a, b) => b.created_at - a.created_at);
			return events;
		},

		// --- side channel (kind 20002) --------------------------------------------

		// store one; returns true if newly inserted (idempotent on id).
		insertSide(ev, geohash) {
			const info = insertSideStmt.run(ev.id, ev.pubkey, ev.created_at, String(geohash).toLowerCase(), JSON.stringify(ev));
			if (info.changes > 0) keepEdit(ev);
			return info.changes > 0;
		},

		// the recent side channel traffic for one channel, newest first. Exact
		// geohash rather than a prefix: these are addressed to the channel the
		// message is in, and a reaction from a neighbouring cell is not ours.
		//
		// An EMPTY geohash means every channel, the way history() already treats an
		// absent geo - which is what the global view needs, since it shows the whole
		// network's messages and would otherwise show them all bare.
		sideByGeo(geohash, { sinceSecs = 24 * 60 * 60, limit = 500 } = {}) {
			const lim = Math.min(Math.max(1, limit | 0 || 100), 1000);
			const cutoff = Math.floor(Date.now() / 1000) - sinceSecs;
			const rows = geohash
				? sideByGeoStmt.all(String(geohash).toLowerCase(), cutoff, lim)
				: sideRecentStmt.all(cutoff, lim);
			return rows.map((r) => JSON.parse(r.json));
		},

		// the edits that go with these messages, by the people who wrote them
		editsOf(events) {
			const out = [];
			for (const ev of events) {
				const r = editOfStmt.get(ev.id, ev.pubkey);
				if (r) out.push(JSON.parse(r.json));
			}
			return out;
		},

		// drop anything past the catch-up window; called on the same sweep as the
		// chat prune, since neither is a record worth keeping
		pruneSide(maxAgeSecs = 24 * 60 * 60) {
			const before = Math.floor(Date.now() / 1000) - maxAgeSecs;
			pruneEditsStmt.run(before); // only those whose message has gone, or never came
			return pruneSideStmt.run(before).changes;
		},

		// --- location notes (kind 1) ---------------------------------------------

		// store a note; returns true if newly inserted. expiresAt is unix secs or null.
		insertNote(ev, geohash, expiresAt) {
			const info = insertNoteStmt.run(ev.id, ev.pubkey, ev.created_at, geohash, expiresAt ?? null, JSON.stringify(ev));
			return info.changes > 0;
		},

		// every cached note nested under `prefix` (the prefix cell itself included),
		// unexpired, newest first. This is the prefix match relays can't do.
		notesByPrefix(prefix, limit) {
			const p = String(prefix).toLowerCase();
			const lim = Math.min(Math.max(1, limit | 0 || 100), MAX_NOTES_RESPONSE);
			const now = Math.floor(Date.now() / 1000);
			const rows = notesByPrefixStmt.all(p, p + "\x7f", now, lim);
			return rows.map((r) => JSON.parse(r.json));
		},

		// A share of everybody's, for the globe: newest first, no one author filling it.
		worldNotes() {
			const now = Math.floor(Date.now() / 1000);
			const out = [];
			for (const { stmt, total, each } of worldStmts) {
				const by = new Map();
				let n = 0;
				for (const r of stmt.iterate(now)) {
					const had = by.get(r.pubkey) || 0;
					if (had >= each) continue;
					by.set(r.pubkey, had + 1);
					out.push(JSON.parse(r.json));
					if (++n >= total) break;
				}
			}
			return out;
		},

		// one author's cached location notes, unexpired, newest first.
		notesByAuthor(pubkey, limit) {
			const lim = Math.min(Math.max(1, limit | 0 || 100), MAX_NOTES_RESPONSE);
			const rows = notesByAuthorStmt.all(String(pubkey).toLowerCase(), Math.floor(Date.now() / 1000), lim);
			return rows.map((r) => JSON.parse(r.json));
		},

		// whether we currently cache a note with this id (any author).
		hasNote(id) {
			return !!hasNoteStmt.get(id);
		},

		// NIP-09 delete: drop the note only if it belongs to `pubkey`. Returns count.
		deleteNote(id, pubkey) {
			return deleteNoteStmt.run(id, pubkey).changes;
		},

		// drop expired notes and trim the cache to its most-recent MAX_NOTES.
		pruneNotes() {
			const now = Math.floor(Date.now() / 1000);
			const expired = pruneExpiredStmt.run(now).changes;
			const nowhere = pruneNowhereStmt.run().changes;
			const each = pruneNotesEachStmt.run(MAX_NOTES_EACH).changes;
			const trimmed = pruneNotesCountStmt.run(MAX_NOTES).changes;
			return expired + nowhere + each + trimmed;
		},

		stats() {
			return {
				events: countStmt.get().n,
				channels: channelCountStmt.get().n,
				oldest: oldestStmt.get().t ?? null,
				notes: notesCountStmt.get().n,
			};
		},
	};
}
