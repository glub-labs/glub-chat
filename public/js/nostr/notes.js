// Location notes: bitchat's persistent per-geohash bulletin board, as a self-
// contained relay client. Notes are stored (non-ephemeral) nostr kind-1 events
// tagged to a geohash, so unlike the live chat firehose they accrue on relays
// and can be fetched on demand. This module owns its own sockets to the geo-
// nearest relays for one channel at a time - independent of the main chat pool
// and of assist mode, exactly like the DM client - and exposes open/post/remove.
//
// A channel shows the notes of its whole neighborhood: everything nested under
// it at any depth (#9q surfaces notes posted in #9qh5, #9q5cc, ...) PLUS the 8
// surrounding cells at the same precision - native bitchat's semantics, because
// a note pinned one block over is still "here" for a reader near a cell edge.
// Since `#g` filters can't prefix-match, notes are gathered in additive passes:
//   0. the persistent local cache: every note this client has ever verified,
//      any channel, seeds the sheet instantly (and keeps it usable offline);
//   1. a deliberate `#g` request for the channel + its 8 neighbors (native's
//      exact filter shape), over the geo-nearest relays AND a few high-traffic
//      anchor relays - other nostr clients post geo-tagged notes to the big
//      relays without ever touching the geo directory, so a purely geo-nearest
//      reader misses them (measured, not hypothetical);
//   2. a firehose scan of recent kind-1 events - drop anything without a `g`
//      tag, keep whatever's tagged in the neighborhood. Steps 1+2 run over our
//      own relay sockets and stand alone with no server dependency;
//   3. (only with server assist on) a backfill from the API's long-lived note
//      cache. Purely additive - ingest() dedups across all passes.
// Everything shown is capped at the newest MAX_NOTES.
//
// Relay selection: the nearest-N DISTINCT relay hosts (the directory CSV spells
// some relays two ways; treating those as two slots silently narrowed coverage),
// with the rest of the sorted list kept as spares - a relay that won't connect
// is swapped for the next-nearest instead of being retried forever.
//
// createNotesClient({ getIdentity, getRelays, onChange, assist })
//   getIdentity() -> { sk, pk }   (glub's single global identity; notes are not
//                                   per-geohash-derived the way native bitchat is)
//   getRelays(geohash) -> [wssUrl] nearest-first
//   getOwnRelays() -> [wssUrl] the reader's own, used as well
//   onChange({ state, notes, geohash }) fires on every state/notes change

import {
	verifyEvent,
	NOTE_KIND,
	DELETE_KIND,
	REACTION_KIND,
	buildNoteEvent,
	signEvent,
	makeDeleteEvent,
	makeNoteReaction,
	noteExpiration,
	getName,
	getClient,
	geohashNeighbors,
	glubMeta,
	replyTarget,
	eventRelayHints,
	noteMedia,
	notePlayable,
	isUrgentNote,
	videoPosters,
	normalizeReaction,
	reactionTarget,
} from "./protocol.js";
import { hasFormat, stripFormat } from "../format.js";
import { mineNonceTag, validatedDifficulty } from "./pow.js";
import { noteOutbox } from "./outbox.js";
import { dropGeoNote, geoNotes, holdGeoNote, loadGeoNotes } from "../core/geo-notes.js";

// NIP-13 proof of work on every note we post. bitchat 2.0 badges a note "PoW N" and
// lifts it in its Top sort once it carries a valid commitment of 8 bits or more, so
// ours aim past that bar: 12 bits is a few thousand hashes, well under a second on a
// phone. A note never waits on it for long - the miner gives up after a few seconds
// and the note goes out unmined rather than not at all.
export const NOTE_POW_BITS = 12;

export async function sealNote(fields) {
	const unsigned = buildNoteEvent(fields);
	// a reply from somebody's notes page can answer a post that was never pinned to
	// a place; it gets no place either, rather than an empty g tag
	if (!fields.geohash) unsigned.tags = unsigned.tags.filter((t) => t[0] !== "g");
	try {
		const tag = await mineNonceTag(unsigned, NOTE_POW_BITS);
		if (tag) unsigned.tags.push(tag);
	} catch {}
	return signEvent(unsigned, fields.sk);
}

const RICH_MAX = 8000; // ignore a glub/rich tag longer than this (matches chat's HARD_MAX_MSG_LEN)
const MAX_NOTES = 100; // hard cap on notes we hold/show; we cut off past this
const CELLS_LIMIT = 200; // the neighborhood #g request's limit (native parity)
const SIDE_LIMIT = 500; // reactions + deletions for the neighborhood, one #g request
const PENDING_DELETES_MAX = 2000; // deletions that arrived before what they delete
const SAMPLE_LIMIT = 300; // recent kind-1 events the broad filter samples per relay
const SAMPLE_LOOKBACK_SECS = 365 * 24 * 60 * 60; // don't sample notes older than ~a year
const GEO_RELAYS = 10; // distinct-host geo-nearest relays held open for a channel
const PRUNE_INTERVAL_MS = 60_000; // NIP-40 notes can lapse while the sheet is open
const ASSIST_REFETCH_MS = 20_000; // re-pull the assist cache while the sheet is open
const MAX_BACKOFF_MS = 30_000;

// high-traffic relays most nostr clients (Amethyst, Wherostr, ...) publish to by
// default. geo-tagged notes from those clients live ONLY here - never on the geo
// directory relays - so notes coverage needs both worlds. same set native
// bitchat uses as its defaults.
const ANCHOR_RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net"];

// "host", "host:443", "host/" are one endpoint - dedupe key for relay slots.
const relayHost = (url) =>
	String(url)
		.replace(/^wss?:\/\//, "")
		.replace(/\/+$/, "")
		.replace(/:443$/, "");

// --- persistent note cache ---------------------------------------------------
// every verified note we ever ingest, any channel, flat by id in localStorage.
// opening a sheet seeds instantly from here (then live results merge in), and
// with zero reachable relays the sheet still shows what this client has seen.
// shared by all client instances (the channel sheet and the map's pin sweeper
// feed one another). capped to the newest CACHE_MAX, expired notes pruned.
const CACHE_KEY = "glub_notes_v1";
const CACHE_MAX = 400;
const CACHE_SAVE_DELAY_MS = 800;
let cachePending = new Map(); // id -> record awaiting the debounced save
let cacheSaveTimer = null;

function cacheLoad() {
	try {
		const o = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
		return o && typeof o === "object" ? o : {};
	} catch {
		return {};
	}
}

function cacheFlush() {
	cacheSaveTimer = null;
	if (!cachePending.size) return;
	try {
		const cur = cacheLoad();
		for (const [id, rec] of cachePending) {
			if (rec === null) delete cur[id]; // tombstone (our own NIP-09 delete)
			else cur[id] = rec;
		}
		cachePending = new Map();
		const now = Math.floor(Date.now() / 1000);
		const list = Object.values(cur)
			.filter((r) => r && r.id && (!r.expiresAt || r.expiresAt > now))
			.sort((a, b) => b.createdAt - a.createdAt)
			.slice(0, CACHE_MAX);
		const out = {};
		for (const r of list) out[r.id] = r;
		localStorage.setItem(CACHE_KEY, JSON.stringify(out));
	} catch {} // quota/private-mode failures just mean no persistence
}

function cachePut(rec) {
	cachePending.set(rec.id, rec);
	if (!cacheSaveTimer) cacheSaveTimer = setTimeout(cacheFlush, CACHE_SAVE_DELAY_MS);
}

// every post this device has kept from a place's sheet or the map's sweep
export const cachedNotes = () => Object.values(cacheLoad()).filter((r) => r?.id && !tombs.has(r.id));

function cacheDelete(id) {
	dropGeoNote(id);
	cachePending.set(id, null);
	if (!cacheSaveTimer) cacheSaveTimer = setTimeout(cacheFlush, CACHE_SAVE_DELAY_MS);
}

// --- tombstones ------------------------------------------------------------------
// Notes you've deleted, remembered for good rather than for the life of the sheet.
// Dropping one from `notes` and from the cache isn't enough to keep it gone: the
// note may genuinely still be out there, because relays honor NIP-09 at their own
// discretion, so the very next fetch re-ingests it. The per-sheet `seen` set can't
// carry that weight either - open() clears it on every reopen, which is precisely
// when a deleted note came back.
//
// So this is deliberately the outermost layer: whatever the relays, the api cache,
// or a page reload decide to hand back, a note you deleted does not reappear on
// YOUR screen. What it can't do is delete it from anyone else's - that's the kind-5's
// job, and whether it lands is up to each relay.
const TOMB_KEY = "glub_note_tombs_v1";
const MAX_TOMBS = 500;

function loadTombs() {
	try {
		const raw = JSON.parse(localStorage.getItem(TOMB_KEY) || "[]");
		if (!Array.isArray(raw)) return [];
		return raw.filter((id) => typeof id === "string" && /^[0-9a-f]{64}$/.test(id));
	} catch {
		return []; // malformed - better to show a deleted note than to lose the sheet
	}
}

const tombs = new Set(loadTombs());

function tombstone(id) {
	tombs.add(id);
	// oldest go first: a note deleted long ago has almost certainly aged off the
	// relays too, where a recent one is exactly what's still being replayed.
	if (tombs.size > MAX_TOMBS) {
		const keep = [...tombs].slice(-MAX_TOMBS);
		tombs.clear();
		for (const k of keep) tombs.add(k);
	}
	try {
		localStorage.setItem(TOMB_KEY, JSON.stringify([...tombs]));
	} catch {} // quota/private-mode: the in-memory set still holds for this session
}

// `assist` (optional) routes reads/writes through the server-assist API instead
// of relays when active: { isActive(), fetchNotes(geohash) -> [event], publish(event) }.
// The API keeps a persistent cache and answers a geohash PREFIX query, so in
// assist mode a channel gets every note nested under it (any depth) - the thing
// relays can't filter. When assist is off we fall back to the direct-relay path.
// Forget a note for good, from outside any open sheet.
//
// The client's own remove() can only act on a note in the sheet it currently
// holds, which is the right rule for the channel view and the wrong one for a
// view of somebody's whole back catalogue. Both need the SAME two side effects
// though, or a withdrawn note walks straight back in from the cache on the next
// open - so they are here rather than duplicated at the call site.
// Has this note been withdrawn by us? Any view that ingests notes has to ask,
// not just the sheet that owns the tombstone list: relays honour NIP-09 at their
// own discretion, so the very next fetch hands a deleted note straight back.
export function isForgotten(id) {
	return tombs.has(id);
}

export function forgetNote(id) {
	if (!id) return;
	cacheDelete(id); // the cache must not resurrect it next open
	tombstone(id); // ...and neither may a relay, the api, or a reload
}

// `onExpired(id)`: a note this client held, or was handed, has passed its NIP-40 expiry.
// The sheet uses it to retire replies to it - a reply to a note that is gone answers
// nothing (see goneNotes in app.js).
export function createNotesClient({ getIdentity, getRelays, getOwnRelays = () => [], onChange, assist, onExpired, isHidden = () => false } = {}) {
	const sockets = new Map(); // url -> WebSocket
	let gen = 0; // bumped on open/close; stale sockets & timers no-op
	let geohash = null; // the channel we're showing notes for (lowercased)
	let cells = []; // channel + its 8 neighbors; a note counts if its g-tag starts with any
	let relaySpares = []; // sorted distinct relays beyond the initial picks (failover pool)
	let relayPicks = []; // the relays this sheet reads from - where our reactions are sent
	let notes = []; // reverse-chron [{ id, pubkey, content, createdAt, name, geohash, expiresAt, mine }]
	const seen = new Set(); // note ids, for dedupe only - cleared per sheet by open().
	// (deletions are NOT tracked here; they need to outlive the sheet - see `tombs`)
	let keepId = ""; // the note this sheet was opened for: never cut off for being old
	let state = "idle"; // idle | loading | ready | empty | no_relays
	// two subscriptions per socket: an exact #g filter so the channel's OWN notes
	// + neighbors are always guaranteed, and a broad recent-kind-1 sample we
	// filter client-side for depth-agnostic nested notes (relays can't prefix-match #g).
	let subExact = null;
	let subBroad = null;
	// bitchat 2.0's place feed: reactions (kind 7) and deletions (kind 5) carry the
	// place's g tag, so one more #g request for the same cells brings both
	let subSide = null;
	// reaction event id -> { target, pubkey, emoji, geohash }
	const reactions = new Map();
	// target id -> Set of pubkeys whose deletion of it arrived before it did. Relays
	// backfill newest first, so a kind-5 routinely lands before the note it removes;
	// remembered (per author - nobody else may delete it) so the note is refused on
	// arrival instead of flashing up and vanishing.
	const pendingDeletes = new Map();
	let pruneTimer = null;
	let assistTimer = null; // periodic re-fetch while assist mode is serving notes
	let eosed = false;

	const nowSecs = () => Math.floor(Date.now() / 1000);
	const emit = () => onChange?.({ state, notes: notes.slice(), geohash });
	// Reactions and deletions arrive in hundreds during a backfill, and each one
	// repainting the whole sheet would be hundreds of repaints. Coalesced.
	let emitTimer = null;
	const emitSoon = () => {
		if (emitTimer) return;
		emitTimer = setTimeout(() => {
			emitTimer = null;
			emit();
		}, 120);
	};

	function setState(s) {
		if (state === s) return;
		state = s;
	}

	function prune() {
		const now = nowSecs();
		const before = notes.length;
		notes = notes.filter((n) => {
			if (!n.expiresAt || n.expiresAt > now) return true;
			onExpired?.(n.id);
			return false;
		});
		if (notes.length !== before) emit();
	}

	// insert if new + unexpired; keep reverse-chron and capped. returns true if added.
	// The single chokepoint every source funnels through - relay ingest, the cache
	// seed, and our own posts - so the tombstone check belongs here and nowhere else.
	function insert(note) {
		if (seen.has(note.id) || tombs.has(note.id)) return false;
		if (note.expiresAt && note.expiresAt <= nowSecs()) {
			onExpired?.(note.id); // handed us already dead: still worth knowing it is gone
			return false;
		}
		seen.add(note.id);
		holdGeoNote(note); // the map keeps it, whether or not this sheet has room
		notes.push(note);
		notes.sort((a, b) => b.createdAt - a.createdAt);
		if (notes.length > MAX_NOTES) notes = notes.filter((n, i) => i < MAX_NOTES || n.id === keepId);
		return true;
	}

	// a note belongs to this sheet if its g-tag starts with the channel (nested
	// under it, any depth) or with any of the 8 neighbor cells - the neighborhood.
	function inNeighborhood(tag) {
		return cells.some((c) => tag.startsWith(c));
	}

	// `source` is the relay url this copy arrived on, kept on the in-memory note for
	// developer mode's "view json" and read nowhere else. "" from the assist backfill:
	// the api tells us the note, not which relay it read it from.
	function ingest(ev, source = "") {
		if (ev.kind === REACTION_KIND) return ingestReaction(ev);
		if (ev.kind === DELETE_KIND) return ingestDeletion(ev);
		if (ev.kind !== NOTE_KIND) return;
		if (seen.has(ev.id)) {
			// Already on the sheet - usually seeded from the cache, which keeps no raw
			// event. The relay's copy is the one that has it, so this is where a cached
			// note gets its "view json" back. Dropping it as a plain duplicate meant a
			// note that had ever been cached never showed the button again. Verified
			// first: the json box shows what we hold, and it should be the real thing.
			const have = notes.find((n) => n.id === ev.id);
			if (have && !have.raw) {
				let ok = false;
				try {
					ok = verifyEvent(ev);
				} catch {}
				if (ok) {
					have.raw = ev;
					if (!have.relay) have.relay = source;
					// A note cached before this client read imeta has no `media` (or
					// `urgent`) on its record, and the cache copy is all the sheet would
					// ever draw - so a bitchat photo note seen once before the update
					// stayed a blank row forever. The relay's copy is the authority:
					// read both off it, and write the record back so the cache is fixed.
					const media = noteMedia(ev);
					const urgent = isUrgentNote(ev);
					const pow = validatedDifficulty(ev);
					if (JSON.stringify(media) !== JSON.stringify(have.media || []) || urgent !== !!have.urgent || pow !== (have.pow || 0)) {
						have.media = media;
						have.urgent = urgent;
						have.pow = pow;
						const { mine, raw, relay, ...rec } = have;
						cachePut(rec);
						emit();
					}
				}
			}
			return;
		}
		const gTag = (ev.tags || []).find(
			(t) => Array.isArray(t) && String(t[0]).toLowerCase() === "g" && inNeighborhood(String(t[1]).toLowerCase()),
		);
		if (!gTag) return;
		if (pendingDeletes.get(ev.id)?.has(String(ev.pubkey).toLowerCase())) return; // its author already withdrew it
		// relays are untrusted transport - verify the signature ourselves
		let ok = false;
		try {
			ok = verifyEvent(ev);
		} catch {
			ok = false;
		}
		if (!ok) return;
		const mine = ev.pubkey.toLowerCase() === getIdentity().pk.toLowerCase();
		const content = ev.content || "";
		// glub/rich: the sender's "&"-coded raw text. Honor it only when its stripped
		// plaintext matches the visible content (and within the cap), so a tampered or
		// oversized tag can never render something other than what native shows.
		const richRaw = glubMeta(ev).rich || null;
		const rich = richRaw && richRaw.length <= RICH_MAX && stripFormat(richRaw) === content ? richRaw : null;
		const rec = {
			id: ev.id,
			pubkey: ev.pubkey,
			content,
			rich, // raw "&"-coded text, or null - renders formatted in noteRowHtml
			createdAt: ev.created_at,
			name: getName(ev) || "",
			client: getClient(ev), // ["client",...] tag if the sender stamped one
			geohash: String(gTag[1]).toLowerCase(),
			expiresAt: noteExpiration(ev),
			// NIP-10: what this note answers, if anything. Cached with the note, unlike
			// `raw` below - it is two short strings, and a reply that forgot it was one
			// every time the sheet reopened would be the bug this exists to fix.
			replyTo: replyTarget(ev),
			// relay hints this note offers for the events it points at, so a quote or a
			// parent can be looked for where its author said it lives
			hints: [...eventRelayHints(ev)],
			// its NIP-92 photos (bitchat 2.0 sends them here instead of in the text) and
			// bitchat's urgent flag. Both small, both cached with the note.
			media: noteMedia(ev),
			playable: notePlayable(ev), // its imeta videos and voice notes (drawn with the text's)
			urgent: isUrgentNote(ev),
			pow: validatedDifficulty(ev), // NIP-13, as bitchat scores it
			posters: videoPosters(ev), // stills for its videos, when the post names one
		};
		// `raw` rides on the in-memory note only, NOT on `rec` - rec is what goes to
		// localStorage, and 400 cached notes each carrying their tags and a 128-character
		// signature is a quarter of a megabyte of persistent storage spent on a setting
		// that is off by default. A note restored from the cache therefore has no source
		// to show, and the button is absent for it until the relays hand it back.
		// `relay` rides on the in-memory note beside `raw`, and for the same reason it
		// is not in `rec`: the cache holds what a note IS, not where one copy of it
		// came from, and a restored note has no source to show either way.
		const added = insert({ ...rec, mine, raw: ev, relay: source });
		if (added) {
			cachePut(rec); // verified once, remembered for every future open
			if (state === "loading" || state === "empty") setState("ready");
			emit();
		}
	}

	// --- reactions and deletions ---------------------------------------------------

	function verified(ev) {
		try {
			return verifyEvent(ev);
		} catch {
			return false;
		}
	}

	function ingestReaction(ev) {
		if (reactions.has(ev.id)) return;
		const pubkey = String(ev.pubkey).toLowerCase();
		if (pendingDeletes.get(ev.id)?.has(pubkey)) return;
		const gTag = (ev.tags || []).find((t) => Array.isArray(t) && String(t[0]).toLowerCase() === "g" && inNeighborhood(String(t[1]).toLowerCase()));
		if (!gTag) return;
		const emoji = normalizeReaction(ev.content);
		const target = reactionTarget(ev);
		if (!emoji || !target || !verified(ev)) return;
		// one reaction per person per emoji per note: a second copy (another relay, a
		// re-send) changes nothing
		for (const r of reactions.values()) if (r.target === target && r.pubkey === pubkey && r.emoji === emoji) return;
		reactions.set(ev.id, { target, pubkey, emoji, geohash: String(gTag[1]).toLowerCase(), at: Number(ev.created_at) || 0 });
		emitSoon();
	}

	function ingestDeletion(ev) {
		const pubkey = String(ev.pubkey).toLowerCase();
		const targets = (ev.tags || [])
			.filter((t) => Array.isArray(t) && t[0] === "e" && /^[0-9a-f]{64}$/i.test(String(t[1] || "")))
			.map((t) => String(t[1]).toLowerCase());
		if (!targets.length || !verified(ev)) return;
		let changed = false;
		for (const id of targets) {
			dropGeoNote(id, pubkey);
			const r = reactions.get(id);
			if (r) {
				if (r.pubkey === pubkey) {
					reactions.delete(id);
					changed = true;
				}
				continue;
			}
			const note = notes.find((n) => n.id === id);
			if (note) {
				// only its author may withdraw it - anybody can SIGN a kind 5
				if (String(note.pubkey).toLowerCase() === pubkey) {
					notes = notes.filter((n) => n.id !== id);
					cacheDelete(id);
					changed = true;
				}
				continue;
			}
			let who = pendingDeletes.get(id);
			if (!who) {
				if (pendingDeletes.size >= PENDING_DELETES_MAX) pendingDeletes.delete(pendingDeletes.keys().next().value);
				pendingDeletes.set(id, (who = new Set()));
			}
			who.add(pubkey);
		}
		if (changed) {
			if (notes.length === 0 && eosed) setState("empty");
			emitSoon();
		}
	}

	// [{ emoji, pubkey, at }] for one note, oldest first - the "..." list
	function reactionLog(noteId) {
		const out = [];
		for (const r of reactions.values()) if (r.target === noteId && !isHidden(r.pubkey)) out.push({ emoji: r.emoji, pubkey: r.pubkey, at: r.at || 0 });
		return out.sort((x, y) => x.at - y.at);
	}

	// [{ emoji, count, mine }] for one note, most-used first
	function reactionsFor(noteId) {
		const me = String(getIdentity()?.pk || "").toLowerCase();
		const by = new Map();
		for (const [id, r] of reactions) {
			if (r.target !== noteId || isHidden(r.pubkey)) continue;
			const cur = by.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false, pending: false };
			cur.count++;
			if (r.pubkey === me) {
				cur.mine = true;
				cur.pending = noteOutbox.isPending(id); // ours, not confirmed by a relay yet
			}
			by.set(r.emoji, cur);
		}
		return [...by.values()].sort((a, b) => b.count - a.count);
	}

	// React to a note, or take your reaction back if it is already there - bitchat's
	// toggle. Taking it back is a kind 5 for the reaction event, tagged with the place
	// so the people watching it get the retraction on the same subscription.
	// Returns "added" | "removed" | "" (refused).
	// `shown` is the note itself, for a thread's first note that is on screen but not ours
	// to hold: another cell's, or older than the sheet
	function react(noteId, rawEmoji, shown = null) {
		const emoji = normalizeReaction(rawEmoji);
		const note = notes.find((n) => n.id === noteId) || shown;
		if (!emoji || !note) return "";
		const cell = String(note.geohash || geohash || "").toLowerCase();
		if (!cell) return "";
		const { sk, pk } = getIdentity();
		const me = String(pk).toLowerCase();
		for (const [id, r] of reactions) {
			if (r.target !== noteId || r.pubkey !== me || r.emoji !== emoji) continue;
			try {
				const del = makeDeleteEvent({ eventId: id, sk, pk, extraTags: [["g", r.geohash || cell], ["k", String(REACTION_KIND)]] });
				// still being sent? stop. The deletion goes out regardless, in case
				// one relay took it before we changed our mind.
				noteOutbox.cancel(id);
				noteOutbox.enqueue(del, relayPicks, { keep: true });
				broadcast(del);
				if (assist?.isActive?.()) assist.publish(del);
			} catch {
				return "";
			}
			reactions.delete(id);
			emit();
			return "removed";
		}
		let ev;
		try {
			ev = makeNoteReaction({ emoji, noteId, notePubkey: note.pubkey, geohash: cell, sk, pk });
		} catch {
			return "";
		}
		noteOutbox.enqueue(ev, relayPicks, { keep: true }); // re-sent until relays confirm it - see outbox.js
		broadcast(ev);
		if (assist?.isActive?.()) assist.publish(ev);
		reactions.set(ev.id, { target: noteId, pubkey: me, emoji, geohash: cell, at: ev.created_at });
		emit();
		return "added";
	}

	// the neighborhood's reactions and deletions - see subSide
	function sideFilter() {
		return { kinds: [REACTION_KIND, DELETE_KIND], "#g": cells, limit: SIDE_LIMIT };
	}

	// the neighborhood's own notes (channel + 8 neighbors), relay-filtered and
	// guaranteed regardless of firehose volume - native's exact filter shape
	function cellsFilter() {
		return { kinds: [NOTE_KIND], "#g": cells, limit: CELLS_LIMIT };
	}
	// a bounded sample of recent notes; we prefix-filter these client-side so a
	// note nested any number of levels under the channel still surfaces, without a
	// depth cap. `limit` is what bounds the pull - we then keep the newest MAX_NOTES.
	function broadFilter() {
		return { kinds: [NOTE_KIND], since: nowSecs() - SAMPLE_LOOKBACK_SECS, limit: SAMPLE_LIMIT };
	}

	function connect(url, attempt = 0) {
		const myGen = gen;
		let ws;
		try {
			ws = new WebSocket(url);
		} catch {
			failover(myGen);
			return;
		}
		sockets.set(url, ws);
		let everOpened = false;

		ws.addEventListener("open", () => {
			if (myGen !== gen) return;
			everOpened = true;
			ws.send(JSON.stringify(["REQ", subExact, cellsFilter()]));
			ws.send(JSON.stringify(["REQ", subBroad, broadFilter()]));
			ws.send(JSON.stringify(["REQ", subSide, sideFilter()]));
			// a connection that just came up carries anything of ours still waiting to
			// get out (nostr/outbox.js) - it is the surest sign the signal is back
			for (const ev of noteOutbox.pendingFor(url)) ws.send(JSON.stringify(["EVENT", ev]));
		});

		ws.addEventListener("close", () => {
			if (sockets.get(url) === ws) sockets.delete(url);
			if (myGen !== gen) return;
			// a relay that never opened after two tries is likely dead or blocked:
			// hand its slot to the next-nearest spare instead of retrying forever.
			// one that HAD opened gets the usual backoff reconnect (transient drop).
			if (!everOpened && attempt >= 1) {
				failover(myGen);
				return;
			}
			const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt + 1, 5));
			setTimeout(() => {
				if (myGen !== gen) return;
				connect(url, attempt + 1);
			}, delay);
		});

		ws.addEventListener("error", () => {});

		ws.addEventListener("message", (msg) => {
			if (myGen !== gen) return;
			let frame;
			try {
				frame = JSON.parse(msg.data);
			} catch {
				return;
			}
			if (!Array.isArray(frame)) return;
			if (frame[0] === "OK") {
				if (frame[2] || /^duplicate:/i.test(String(frame[3] || ""))) noteOutbox.ack(String(frame[1] || ""), url);
				return;
			}
			const sub = frame[1];
			if (sub !== subExact && sub !== subBroad && sub !== subSide) return;
			// a relay may reject the broad open-kind-1 filter; just let that sub lapse
			// (the exact #g floor still runs) instead of tearing down the socket.
			if (frame[0] === "CLOSED") return;
			if (frame[0] === "EOSE") {
				if (sub === subSide) return; // only the notes subs decide "empty"
				// first end-of-stored-events: if nothing landed, it's genuinely empty
				if (!eosed) {
					eosed = true;
					if (notes.length === 0 && state === "loading") setState("empty");
					else if (state === "loading") setState("ready");
					emit();
				}
				return;
			}
			if (frame[0] !== "EVENT") return;
			const ev = frame[2];
			if (ev?.id && ev?.pubkey) ingest(ev, url);
		});
	}

	// swap a dead relay slot for the next-nearest unused spare
	function failover(myGen) {
		if (myGen !== gen) return;
		const next = relaySpares.shift();
		if (next) connect(next, 0);
	}

	function closeAll() {
		for (const ws of sockets.values()) {
			try {
				ws.close();
			} catch {}
		}
		sockets.clear();
	}

	function broadcast(event) {
		const payload = JSON.stringify(["EVENT", event]);
		let sent = 0;
		for (const ws of sockets.values()) {
			if (ws.readyState === WebSocket.OPEN) {
				ws.send(payload);
				sent++;
			}
		}
		return sent;
	}

	// --- public ----------------------------------------------------------------

	// step 3 (server assist only): backfill from the server's long-lived cache -
	// notes it caught over time that our live scan missed. Runs on open and on a
	// timer; ingest() dedups so it's purely additive on top of the relay scan.
	// The server already prefix-scoped the result; we re-verify + prefix-check each.
	async function assistRefresh() {
		const myGen = gen;
		let events = [];
		try {
			events = (await assist.fetchNotes(geohash)) || [];
		} catch {
			events = [];
		}
		if (myGen !== gen) return; // channel switched while the fetch was in flight
		eosed = true;
		for (const ev of events) if (ev?.id && ev?.pubkey) ingest(ev);
		if (state === "loading") setState(notes.length ? "ready" : "empty");
		else if (state === "empty" && notes.length) setState("ready");
		emit();
	}

	// what the map holds here: a pin's posts are in the sheet it opens, relays or no relays
	function seedFromMap() {
		const pk = String(getIdentity()?.pk || "").toLowerCase();
		let seeded = false;
		for (const { own, ...n } of geoNotes()) {
			if (inNeighborhood(n.geohash) && !isHidden(n.pubkey) && insert({ ...n, mine: n.pubkey?.toLowerCase() === pk })) seeded = true;
		}
		if (seeded) setState("ready");
		return seeded;
	}

	// open the notes stream for a geohash channel. safe to call repeatedly; each
	// call retargets (closes the old sockets/timers, refetches for the new cell).
	// `keep`: the id of the note it is being opened for.
	function open(gh, { keep = "" } = {}) {
		gen++;
		keepId = keep;
		closeAll();
		clearInterval(pruneTimer);
		clearInterval(assistTimer);
		geohash = String(gh).toLowerCase();
		// the neighborhood this sheet covers: the channel itself + its 8 same-depth
		// neighbors (native parity - a note pinned one block over is still "here")
		let neighbors = [];
		try {
			neighbors = geohashNeighbors(geohash);
		} catch {}
		cells = [geohash, ...neighbors];
		notes = [];
		seen.clear();
		reactions.clear();
		pendingDeletes.clear();
		// our own reactions and retractions, sent or still on their way: laid down
		// first, so a reaction that has not reached a relay yet - or that the relays'
		// limit left out - is still on the sheet, and one we took back stays gone
		for (const ev of noteOutbox.events([REACTION_KIND, DELETE_KIND])) ingest(ev);
		eosed = false;
		setState("loading");
		emit();
		pruneTimer = setInterval(prune, PRUNE_INTERVAL_MS);

		// step 0: seed from the persistent cache - everything this client has ever
		// verified for this neighborhood renders immediately, before any socket.
		try {
			const pk = String(getIdentity()?.pk || "").toLowerCase();
			let seeded = false;
			for (const r of Object.values(cacheLoad())) {
				if (!r || !r.id || typeof r.geohash !== "string") continue;
				if (!inNeighborhood(r.geohash)) continue;
				if (insert({ ...r, mine: r.pubkey?.toLowerCase() === pk })) seeded = true;
			}
			if (seeded) setState("ready");
		} catch {}
		seedFromMap();
		emit();
		const myGen = gen;
		loadGeoNotes().then(() => myGen === gen && seedFromMap() && emit());

		// steps 1 + 2 (always, standalone): the neighborhood #g request plus a
		// firehose scan of recent kind-1 we filter client-side. relays are the
		// nearest GEO_RELAYS distinct hosts + the anchor relays; everything further
		// down the sorted list waits as failover spares.
		const suffix = Math.random().toString(36).slice(2, 10);
		subExact = `glub-notes-x-${suffix}`;
		subBroad = `glub-notes-b-${suffix}`;
		subSide = `glub-notes-s-${suffix}`;
		const distinct = [];
		const hosts = new Set();
		for (const url of getRelays(geohash) || []) {
			const h = relayHost(url);
			if (!h || hosts.has(h)) continue;
			hosts.add(h);
			distinct.push(url);
		}
		const geoPicks = distinct.slice(0, GEO_RELAYS);
		const geoHosts = new Set(geoPicks.map(relayHost));
		const anchors = ANCHOR_RELAYS.filter((a) => !geoHosts.has(relayHost(a)));
		const anchorHosts = new Set(anchors.map(relayHost));
		const own = getOwnRelays().filter((u) => !geoHosts.has(relayHost(u)) && !anchorHosts.has(relayHost(u)));
		const ownHosts = new Set(own.map(relayHost));
		relaySpares = distinct.slice(GEO_RELAYS).filter((u) => !anchorHosts.has(relayHost(u)) && !ownHosts.has(relayHost(u)));
		const picks = [...geoPicks, ...anchors, ...own];
		relayPicks = picks;
		for (const url of picks) connect(url, 0);

		// step 3 (with server assist): additively backfill from the server cache and
		// keep topping up while the sheet is open.
		const assisting = !!assist?.isActive?.();
		if (assisting) {
			assistRefresh();
			assistTimer = setInterval(assistRefresh, ASSIST_REFETCH_MS);
		}

		// nothing to read from at all (no relays, no assist) - though anything the
		// cache already seeded stays visible; the state only reads no_relays when
		// there's truly nothing to show or fetch.
		if (picks.length === 0 && !assisting && notes.length === 0) {
			setState("no_relays");
			emit();
		}
	}

	function close() {
		gen++;
		closeAll();
		clearInterval(pruneTimer);
		clearInterval(assistTimer);
		pruneTimer = null;
		assistTimer = null;
		setState("idle");
	}

	// publish a note to the current channel. content pre-validated by the caller.
	// expiresInSecs falsy = never expires. returns { ok, event, relays } - ok is
	// false only when signing failed; a note with zero live relays still echoes
	// locally and ships as sockets come up is out of scope (native drops it too),
	// so we surface relays===0 to let the caller warn.
	// `replyTo` is { id, root, relay, pubkey } - what replyTarget() reports for the note
	// being answered, plus its author. `cell` overrides the channel: a reply belongs in
	// the channel of the note it answers, and the sheet shows the 8 neighbouring cells
	// as well as its own, so the note you tapped is not necessarily in the open one.
	async function post({ content, name, expiresInSecs, client, replyTo = null, cell = "", media = [] }) {
		const target = /^[0-9a-z]{1,12}$/.test(String(cell || "").toLowerCase()) ? String(cell).toLowerCase() : geohash;
		if (!target) return { ok: false, relays: 0 };
		const { sk, pk } = getIdentity();
		const expiresAt = expiresInSecs ? nowSecs() + expiresInSecs : null;
		// "&"-code formatting: ship the stripped plaintext as `content` (what native
		// renders) and the raw coded text in a glub/rich tag glub prioritizes. Only
		// when codes are present, so a plain note - or a bare "&" - goes out untouched.
		const rich = hasFormat(content) ? content : undefined;
		const plain = rich ? stripFormat(content) : content;
		let event;
		try {
			event = await sealNote({ content: plain, geohash: target, name, expiresAt, sk, pk, client, rich, replyTo, media });
		} catch {
			return { ok: false, relays: 0 };
		}
		// always broadcast on our own sockets (geo + anchor relays); with assist on,
		// also hand it to the API for a wider fan-out and so the server caches it.
		const relays = broadcast(event);
		if (assist?.isActive?.()) assist.publish(event);
		// held and re-sent until relays confirm it (nostr/outbox.js) - a note written
		// with no signal still reaches the network when the signal comes back
		noteOutbox.enqueue(event, relayPicks, { sentNow: relays > 0 });
		// optimistic local echo so the note appears instantly; cached like any
		// ingested note so it survives reloads even if every relay dropped it
		const rec = {
			id: event.id,
			pubkey: pk,
			content: plain,
			rich: rich || null,
			createdAt: event.created_at,
			name: name || "",
			client: client || "",
			geohash: target,
			expiresAt,
			// read back off the event rather than copied from the argument, so the echo is
			// threaded exactly the way the thing we signed is - and shows the parent card
			// the moment it appears rather than when a relay hands it back to us
			replyTo: replyTarget(event),
			media: noteMedia(event),
			playable: notePlayable(event),
			urgent: false,
			pow: validatedDifficulty(event),
		};
		// the same split as ingest: `raw` in memory, `rec` on disk
		if (insert({ ...rec, mine: true, raw: event })) {
			cachePut(rec);
			setState("ready");
			emit();
		}
		return { ok: true, event, relays };
	}

	// Post to a geohash this client is NOT open on, with a timestamp of our choosing.
	// That is the geotag flow: the cell and the time both come out of a photo's exif,
	// so neither the open channel nor the wall clock is the right answer.
	//
	// No local echo, deliberately. `post` above inserts into the list the panel is
	// showing; a note for somewhere else would appear under the wrong heading. The
	// caller reports success itself, and the note arrives normally when that cell is
	// next opened.
	async function postTo({ content, geohash: target, name, expiresInSecs, client, createdAt, publish, media = [], relays: queueRelays = [] }) {
		const cell = String(target || "").toLowerCase();
		if (!/^[0-9a-z]{1,12}$/.test(cell)) return { ok: false, relays: 0 };
		const { sk, pk } = getIdentity();
		const expiresAt = expiresInSecs ? nowSecs() + expiresInSecs : null;
		const rich = hasFormat(content) ? content : undefined;
		const plain = rich ? stripFormat(content) : content;
		let event;
		try {
			event = await sealNote({ content: plain, geohash: cell, name, expiresAt, sk, pk, client, rich, createdAt, media });
		} catch {
			return { ok: false, relays: 0 };
		}
		// `publish` is the app's live chat pool, already connected and already
		// holding sockets. Opening throwaway ones for the target cell was the first
		// attempt and it was both slower and flakier - a relay that errors fires two
		// events, which raced the send and reported failure for notes that were fine.
		// A note is accepted by any relay regardless of its geohash, so the pool we
		// already have is the right place to hand it to.
		const relays = (publish ? publish(event) : broadcast(event)) || 0;
		const viaAssist = !!assist?.isActive?.();
		if (viaAssist) assist.publish(event);
		// held and re-sent until relays confirm it, so "no relay took it" is now a delay
		const targets = [...queueRelays, ...relayPicks];
		if (targets.length) noteOutbox.enqueue(event, targets, { sentNow: relays > 0 });
		return { ok: relays > 0 || viaAssist || targets.length > 0, event, relays, queued: targets.length > 0 };
	}

	// NIP-09 delete one of our own notes: emit a kind-5, drop it locally, and tombstone
	// the id so nothing can hand it back - not a relay that ignored the request, not
	// the api's own note cache, not a reload.
	function remove(noteId) {
		const note = notes.find((n) => n.id === noteId);
		if (!note || !note.mine) return false;
		const { sk, pk } = getIdentity();
		try {
			// tagged with the note's place, as bitchat 2.0 does: its readers take deletions
			// off the same #g subscription as the notes, and an untagged kind 5 never
			// reaches them
			const extraTags = note.geohash ? [["g", note.geohash], ["k", String(NOTE_KIND)]] : [["k", String(NOTE_KIND)]];
			const del = makeDeleteEvent({ eventId: noteId, sk, pk, extraTags });
			const n = broadcast(del); // always on our own sockets
			noteOutbox.enqueue(del, relayPicks, { sentNow: n > 0, keep: true }); // ...and until relays confirm it
			if (assist?.isActive?.()) assist.publish(del); // + wider fan-out via the API
		} catch {
			return false;
		}
		noteOutbox.cancel(noteId); // never went out? then it never needs to
		notes = notes.filter((n) => n.id !== noteId);
		cacheDelete(noteId); // the cache must not resurrect a deleted note next open
		tombstone(noteId); // ...and neither may a relay, the api, or a reload
		if (notes.length === 0 && eosed) setState("empty");
		emit();
		return true;
	}

	function getState() {
		return { state, notes: notes.slice(), geohash };
	}

	return { open, close, post, postTo, remove, getState, react, reactionsFor, reactionLog };
}
