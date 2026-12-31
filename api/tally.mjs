// What !stats knows: how busy the network has been, and its records.
//
// The history buffer cannot say. It keeps each channel's newest messages and lets the rest
// go, so counting what is left in it understates exactly the busy times. So messages are
// counted as they go past, and only the counts are kept: no text beyond a common word, and
// no keys. "How many people" is a sketch (HyperLogLog), a kilobyte that can say about how
// many different keys went into it and not which.
//
// IT PRUNES ITSELF. Hours older than KEEP_HOURS go, and what is left to remember a busy day
// by is the records: the best RECORDS days of each kind, and nothing else. A few megabytes
// at the very most, however long it runs.
//
// All times are UTC and go by when a message got here, not by what its sender's clock said.

import crypto from "crypto";
import { DatabaseSync } from "node:sqlite";
import { franc } from "franc";
import { isProfane } from "../public/js/censor.js";

const HOUR = 3600;
const DAY = 86_400;
const KEEP_HOURS = 8 * 24; // a week, and the day it is compared with
export const RECORDS = 5; // of each kind; a day holds one place in each, not all five
const SAVE_MS = 20_000; // what a restart can lose
const SAID_KEPT = 100; // words an hour keeps
const EMOJI_KEPT = 60;
const MEMO_MAX = 50_000; // entries in the hour's "already counted" set, and in its words

export const RECORD_KINDS = ["day", "hour", "minute", "people"];

// A guess at a short message is close to random, and franc knows 180 languages to be wrong
// in. Longer text only, and the ones a busy chat might really be in.
const LANG_MIN = 25;
const LANGS = {
	eng: "english", spa: "spanish", por: "portuguese", fra: "french", deu: "german", ita: "italian", nld: "dutch",
	pol: "polish", swe: "swedish", ron: "romanian", tur: "turkish", rus: "russian", ukr: "ukrainian", arb: "arabic",
	pes: "persian", urd: "urdu", hin: "hindi", ben: "bengali", tam: "tamil", ind: "indonesian", vie: "vietnamese",
	tha: "thai", cmn: "chinese", jpn: "japanese", kor: "korean", ell: "greek", heb: "hebrew", swh: "swahili", tgl: "tagalog",
};
const LANG_CODES = Object.keys(LANGS);

const WORD_RE = /^[\p{L}\p{M}]{2,16}$/u;
const EMOJI_RE = /\p{RGI_Emoji}/gv;
const REACTION_RE = /^\[react:[^\]]*\]$/u; // a reaction as bitchat sends one: a chat message in this shape
export const isReaction = (text) => REACTION_RE.test(text);

// --- about how many different keys ---------------------------------------------------

const SLOTS = 1024; // within about 3%
const newSketch = () => new Uint8Array(SLOTS);
function sketchAdd(s, key) {
	const h = crypto.createHash("sha1").update(key).digest();
	const slot = h.readUInt16BE(0) % SLOTS;
	const rank = Math.clz32(h.readUInt32BE(2)) + 1;
	if (rank > s[slot]) s[slot] = rank;
}
function sketchMerge(into, s) {
	for (let i = 0; i < SLOTS; i++) if (s[i] > into[i]) into[i] = s[i];
}
function sketchCount(s) {
	let sum = 0;
	let empty = 0;
	for (const r of s) {
		sum += 2 ** -r;
		if (!r) empty++;
	}
	const est = ((0.7213 / (1 + 1.079 / SLOTS)) * SLOTS * SLOTS) / sum;
	return Math.round(est <= 2.5 * SLOTS && empty ? SLOTS * Math.log(SLOTS / empty) : est);
}

const inc = (m, k, n = 1) => {
	if (m.has(k) || m.size < MEMO_MAX) m.set(k, (m.get(k) || 0) + n);
};
const topOf = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);

export function createTally(dbPath, { now = () => Date.now() } = {}) {
	const db = new DatabaseSync(dbPath);
	try {
		db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
	} catch {}
	db.exec(`
		CREATE TABLE IF NOT EXISTS hours (hour INTEGER PRIMARY KEY, msgs INTEGER NOT NULL, people BLOB NOT NULL, extra TEXT NOT NULL);
		CREATE TABLE IF NOT EXISTS rooms (hour INTEGER NOT NULL, geo TEXT NOT NULL, msgs INTEGER NOT NULL, PRIMARY KEY (hour, geo)) WITHOUT ROWID;
		CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL, day INTEGER NOT NULL, value INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, day)) WITHOUT ROWID;
		CREATE TABLE IF NOT EXISTS began (at INTEGER NOT NULL);
	`);
	const sec = () => Math.floor(now() / 1000);
	if (!db.prepare("SELECT at FROM began").get()) db.prepare("INSERT INTO began VALUES (?)").run(sec());
	const began = db.prepare("SELECT at FROM began").get().at;

	const putHour = db.prepare("INSERT OR REPLACE INTO hours VALUES (?, ?, ?, ?)");
	const putRoom = db.prepare("INSERT OR REPLACE INTO rooms VALUES (?, ?, ?)");
	const getHours = db.prepare("SELECT * FROM hours WHERE hour >= ? AND hour < ? ORDER BY hour");
	const getRooms = db.prepare("SELECT geo, SUM(msgs) AS msgs FROM rooms WHERE hour >= ? AND hour < ? GROUP BY geo ORDER BY msgs DESC, geo");
	const getRoom = db.prepare("SELECT hour, msgs FROM rooms WHERE geo = ? AND hour >= ?");
	const putRecord = db.prepare(
		"INSERT INTO records VALUES (?, ?, ?, ?) ON CONFLICT (kind, day) DO UPDATE SET value = excluded.value, at = excluded.at WHERE excluded.value > value",
	);
	const trimRecords = db.prepare(
		"DELETE FROM records WHERE kind = ?1 AND day NOT IN (SELECT day FROM records WHERE kind = ?1 ORDER BY value DESC, day LIMIT ?2)",
	);
	const getRecords = db.prepare("SELECT value, at FROM records WHERE kind = ? ORDER BY value DESC, day LIMIT ?");

	const hourOf = (s) => s - (s % HOUR);
	const dayOf = (s) => s - (s % DAY);

	// the hour being counted, taken up where a restart left it
	let cur = null;
	let minute = { at: 0, n: 0 };
	let dirty = false;
	function openHour(hour) {
		const row = getHours.all(hour, hour + 1)[0];
		const extra = row ? JSON.parse(row.extra) : {};
		cur = {
			hour,
			msgs: row?.msgs || 0,
			people: row ? new Uint8Array(row.people) : newSketch(),
			langs: new Map(extra.langs),
			said: new Map(extra.said),
			emoji: new Map(extra.emoji),
			rooms: new Map(row ? getRooms.all(hour, hour + 1).map((r) => [r.geo, r.msgs]) : []),
			memo: new Set(),
		};
	}

	function record(kind, value, at) {
		if (!value) return;
		putRecord.run(kind, dayOf(at), value, at);
		trimRecords.run(kind, RECORDS);
	}

	function save() {
		if (!cur || !dirty) return;
		dirty = false;
		db.exec("BEGIN");
		try {
			const extra = { langs: [...cur.langs], said: topOf(cur.said, SAID_KEPT), emoji: topOf(cur.emoji, EMOJI_KEPT) };
			putHour.run(cur.hour, cur.msgs, cur.people, JSON.stringify(extra));
			for (const [geo, n] of cur.rooms) putRoom.run(cur.hour, geo, n);
			record("minute", minute.n, minute.at);
			record("hour", cur.msgs, cur.hour);
			const day = dayOf(cur.hour);
			const today = sum(day, day + DAY);
			record("day", today.msgs, day);
			record("people", today.people, day);
			db.exec("COMMIT");
		} catch (e) {
			db.exec("ROLLBACK");
			console.error("[tally] save failed:", e.message);
		}
	}

	function prune() {
		const before = hourOf(sec()) - KEEP_HOURS * HOUR;
		db.prepare("DELETE FROM hours WHERE hour < ?").run(before);
		db.prepare("DELETE FROM rooms WHERE hour < ?").run(before);
	}

	// once per thing per person per hour
	function firstTime(what) {
		if (cur.memo.has(what)) return false;
		if (cur.memo.size < MEMO_MAX) cur.memo.add(what);
		return true;
	}

	// One chat message, handed over once, already verified (see observe in bot.mjs).
	// Commands and reactions are not conversation, and the same key saying the same thing
	// again within the hour is a bot or a stuck finger: neither counts.
	function count(ev, geo) {
		const text = String(ev.content || "").trim();
		if (!text || text.startsWith("!") || isReaction(text)) return;
		const at = sec();
		if (!cur || cur.hour !== hourOf(at)) {
			save();
			prune();
			openHour(hourOf(at));
		}
		const who = String(ev.pubkey).slice(0, 16);
		if (!firstTime(`${who} ${crypto.createHash("sha1").update(text).digest("base64")}`)) return;
		const m = at - (at % 60);
		if (minute.at !== m) {
			if (minute.at) record("minute", minute.n, minute.at);
			minute = { at: m, n: 0 };
		}
		dirty = true;
		minute.n++;
		cur.msgs++;
		sketchAdd(cur.people, String(ev.pubkey));
		inc(cur.rooms, geo);

		const word = text.toLowerCase().replace(/[\s\p{P}\p{S}]+$/u, "");
		if (WORD_RE.test(word) && firstTime(`${who} said ${word}`)) inc(cur.said, word);
		for (const e of new Set(text.match(EMOJI_RE))) if (firstTime(`${who} emoji ${e}`)) inc(cur.emoji, e);
		const prose = text.replace(/\S*(?:https?:|nostr:|[@#])\S*/gu, " ").trim();
		if (prose.length >= LANG_MIN) {
			const lang = franc(prose, { minLength: LANG_MIN, only: LANG_CODES });
			if (LANGS[lang] && firstTime(`${who} lang ${lang}`)) inc(cur.langs, lang);
		}
	}

	// everything from `from` up to `to`, added up
	function sum(from, to) {
		const people = newSketch();
		const out = { msgs: 0, people: 0, hours: [], langs: new Map(), said: new Map(), emoji: new Map() };
		for (const r of getHours.all(from, to)) {
			out.msgs += r.msgs;
			out.hours.push([r.hour, r.msgs]);
			sketchMerge(people, r.people);
			const extra = JSON.parse(r.extra);
			for (const k of ["langs", "said", "emoji"]) for (const [x, n] of extra[k] || []) inc(out[k], x, n);
		}
		out.people = Math.min(sketchCount(people), out.msgs);
		return out;
	}

	const saver = setInterval(save, SAVE_MS);
	saver.unref?.();
	prune();

	const nameable = (g) => !isProfane(g);
	return {
		count,
		save,
		began,
		// the last 24 hours, by the hour: this one so far and the 23 before it
		day() {
			save();
			const end = hourOf(sec()) + HOUR;
			const s = sum(end - DAY, end);
			const rooms = getRooms.all(end - DAY, end);
			const peak = topOf(new Map(s.hours), 1)[0];
			// against the day before, whole hours only: the one under way would drag it down
			const before = began <= end - 2 * DAY ? sum(end - 2 * DAY, end - DAY - HOUR).msgs : 0;
			return {
				msgs: s.msgs,
				change: before ? Math.round((sum(end - DAY, end - HOUR).msgs / before - 1) * 100) : null, // percent; null: not known yet
				people: s.people,
				channels: rooms.length,
				busiest: rooms.find((r) => nameable(r.geo))?.geo || "",
				peak: peak ? { hour: new Date(peak[0] * 1000).getUTCHours(), msgs: peak[1] } : null,
				langs: topOf(s.langs, 3).map(([l]) => LANGS[l] || l),
				// said by a few people at least, or it is only whoever spoke last
				said: topOf(s.said, 20).find(([w, n]) => n >= 3 && nameable(w))?.[0] || "",
				emoji: topOf(s.emoji, 3).map(([e]) => e),
			};
		},
		// seven days, today last, and how the hours of the day compare
		week(geo = "") {
			save();
			const today = dayOf(sec());
			const from = today - 6 * DAY;
			const days = Array.from({ length: 7 }, (_, i) => ({ day: from + i * DAY, msgs: 0 }));
			const byHour = new Array(24).fill(0);
			for (const [hour, msgs] of geo ? getRoom.all(geo, from).map((r) => [r.hour, r.msgs]) : sum(from, today + DAY).hours) {
				days[Math.floor((hour - from) / DAY)].msgs += msgs;
				byHour[(hour % DAY) / HOUR] += msgs;
			}
			const rooms = geo ? getRooms.all(from, today + DAY) : [];
			return { days, byHour, msgs: byHour.reduce((a, b) => a + b, 0), rank: rooms.findIndex((r) => r.geo === geo) + 1, of: rooms.length };
		},
		records(kind, n = RECORDS) {
			save();
			return getRecords.all(kind, n);
		},
		close() {
			clearInterval(saver);
			save();
			db.close();
		},
	};
}
