// One person's posts, fetched straight from relays.
//
// The notes sheet asks "what has been left HERE"; this asks "what has this
// person written". Both their location notes and their ordinary posts: the
// difference between the two is one tag, and a reader looking at somebody's card
// wants what they wrote, not a subset of it chosen by whether they happened to
// pin it somewhere. Different question, so it is a different query - but
// deliberately not a different client. notes.js maintains a live subscription
// with two filters and a neighbourhood prefix match, because a channel's notes
// keep arriving while you read them. Somebody's back catalogue does not: it is a
// thing you open, read, and close. So this is one shot - REQ, collect, close -
// and re-run on the next open.
//
// It needs no server assist. Notes are ordinary signed nostr events and the
// client already talks to relays for chat, dms and the notes sheet; nothing here
// asks the api for anything.
import { validatedDifficulty } from "./pow.js";
import { verifyEvent, NOTE_KIND, COMMENT_KIND, QUOTABLE_KINDS, noteExpiration, getName, getClient, glubMeta, replyTarget, eventRelayHints, noteMedia, notePlayable, isUrgentNote, videoPosters } from "./protocol.js";
import { stripFormat } from "../format.js";
import { isForgotten } from "./notes.js";

const FETCH_TIMEOUT_MS = 6000; // hard stop; a slow relay must not hang the sheet
const PUBLISH_SETTLE_MS = 1200; // how long a withdrawal waits for relay OKs before closing
const GRACE_MS = 900; // once notes are arriving, wait briefly for stragglers
const RICH_MAX = 2000; // matches notes.js: a "&"-coded tag longer than this is ignored
const MAX_NOTES = 200;
const QUOTE_TIMEOUT_MS = 5000; // one quoted note; shorter than a page fetch because a card is waiting on it

// What counts as something this person WROTE.
//
// Kind 1 is the ordinary post. Kind 1111 is a NIP-22 comment - the modern way to
// reply to something that is not a kind 1 (an article, a file, a url), and the kind
// this client publishes for those. Asking for kind 1 alone meant a person's own
// comments were missing from their own feed: they had written them, they were signed
// by them, and their card did not know about them.
//
// They need no separate handling once they are through the door. A 1111 carries its
// parent in a lowercase `e` tag and its root in an UPPERCASE `E`, and eTags only reads
// the lowercase one - so replyTarget already resolves a comment to the thing it is
// commenting on, and the row draws the same parent card a kind-1 reply draws. A
// comment rooted on a url or an article rather than an event simply has no `e` tag to
// find, and shows as a post with nothing above it, which is what it is.
const FEED_KINDS = [NOTE_KIND, COMMENT_KIND];

// The geohash a note was pinned to, or "" for one that carries none.
//
// A kind 1 without a g tag is not a location note - it is just one of this author's
// ordinary nostr posts - and those used to be dropped here, on the grounds that the
// sheet has a "#cell" column with nothing to put in it. That was the wrong trade:
// somebody's card would say "no notes found" while they had a feed full of posts,
// and the answer to a missing cell is to leave the chip off that row (see
// noteRowHtml), not to hide the post.
//
// So this classifies rather than filters. Relays cannot filter on "has any g tag"
// anyway, so the query asks for the kind and the author and everything else is
// decided here.
export function geohashOf(ev) {
	const tags = Array.isArray(ev.tags) ? ev.tags : [];
	for (const t of tags) {
		if (!Array.isArray(t) || String(t[0]).toLowerCase() !== "g") continue;
		const g = String(t[1] || "").trim().toLowerCase();
		if (/^[0-9a-z]{1,12}$/.test(g)) return g;
	}
	return "";
}

// open every relay, run `onOpen` per socket and `onFrame` per array frame, and
// hand back a close(). A relay that refuses simply never contributes.
// `onGone` fires once per socket that will never answer - it errored, or it closed -
// which is what lets a caller tell "everyone has replied" from "one relay replied and
// the rest are still connecting". Returns close() with a `count` of sockets actually
// opened, because that is the denominator.
export function openPool(relays, { onOpen, onFrame, onGone }) {
	const sockets = [];
	for (const url of relays) {
		let ws;
		try {
			ws = new WebSocket(url);
		} catch {
			onGone?.(); // never even constructed: it is one fewer relay that can answer
			continue;
		}
		sockets.push(ws);
		let gone = false;
		const done = () => {
			if (gone) return;
			gone = true;
			onGone?.();
		};
		ws.addEventListener("open", () => onOpen?.(ws));
		ws.addEventListener("error", done);
		ws.addEventListener("close", done);
		ws.addEventListener("message", (msg) => {
			let frame;
			try {
				frame = JSON.parse(msg.data);
			} catch {
				return;
			}
			if (Array.isArray(frame)) onFrame?.(frame, ws);
		});
	}
	const close = () => {
		for (const ws of sockets) {
			try {
				ws.close();
			} catch {}
		}
	};
	close.count = sockets.length;
	return close;
}

// A verified kind 1 -> the note shape every list in this app renders from.
//
// Split out because a quoted note (see fetchEventById) has to arrive in exactly the
// same shape as one from an author page: the quote card draws it with the same
// helpers the notes sheet uses, and two normalizers that drifted apart would show the
// same note two different ways depending on how you got to it.
export function noteFromEvent(ev, { geohash = "", mine = false } = {}) {
	const content = ev.content || "";
	// same rule the notes sheet applies: a "&"-coded tag is honoured only when its
	// stripped plaintext is exactly what everyone else sees, so a tampered tag cannot
	// render something other than the note itself
	const richRaw = glubMeta(ev).rich || null;
	const rich = richRaw && richRaw.length <= RICH_MAX && stripFormat(richRaw) === content ? richRaw : null;
	return {
		id: ev.id,
		pubkey: ev.pubkey,
		content,
		rich,
		createdAt: ev.created_at,
		name: getName(ev) || "",
		client: getClient(ev),
		geohash,
		expiresAt: noteExpiration(ev),
		mine,
		replyTo: replyTarget(ev), // NIP-10; see protocol.js
		hints: [...eventRelayHints(ev)],
		media: noteMedia(ev), // NIP-92 photos; see protocol.js
		playable: notePlayable(ev), // ...and clips
		urgent: isUrgentNote(ev),
		pow: validatedDifficulty(ev),
		posters: videoPosters(ev),
		// The signed event this row was read from, for developer mode's "view json".
		//
		// Kept unconditionally, unlike the notes sheet's - these records live only for
		// as long as the feed is open and are never written to localStorage, so there
		// is no persistent cost to weigh and no cache-restored row that would have to
		// go without. Both openers come through here (an author's page and a quoted
		// nevent), so both carry it.
		raw: ev,
	};
}

// One note, by id - what an inline "nostr:nevent1..." resolves to.
//
// Deliberately a separate one-shot rather than a filter bolted onto
// fetchAuthorNotes: that query is "everything by this person, newest first, pageable"
// and this is "this exact event, from anywhere". The id is the whole filter, so the
// author is not needed and not asked for - an nevent carries one only as a hint.
//
// Resolves with the note, or null. Never rejects, and never resolves with an event
// whose signature did not check out: relays are untrusted transport, and an id is
// only a claim until the signature agrees with it.
export function fetchEventById(id, { relays = [], timeoutMs = QUOTE_TIMEOUT_MS, selfPubkey = "" } = {}) {
	return new Promise((resolve) => {
		const wanted = String(id || "").toLowerCase();
		if (!/^[0-9a-f]{64}$/.test(wanted) || !relays.length) return resolve(null);
		const subId = "glub-q-" + Math.random().toString(36).slice(2, 8);
		let done = false;
		// Relays that have given their final answer: an EOSE ("I do not have it"), or a
		// socket that failed or closed. NOT "relays that have opened".
		//
		// It used to end the search the moment `eosed >= opened`, and opened only counts
		// sockets that had already connected - so the first relay to reply "no" while
		// the others were still shaking hands ended it for all of them, at 1 >= 1. A
		// quoted note living anywhere but the fastest relay was reported missing, which
		// is most of why quote cards were failing to fill in.
		let settled = 0;
		const seen = new Set();

		const finish = (note) => {
			if (done) return;
			done = true;
			clearTimeout(hardTimer);
			close();
			resolve(note || null);
		};
		const settle = (ws) => {
			// once per socket, whichever way it ends
			if (ws) {
				if (seen.has(ws)) return;
				seen.add(ws);
			}
			settled++;
			if (settled >= close.count) finish(null);
		};

		const req = JSON.stringify(["REQ", subId, { ids: [wanted], limit: 1 }]);
		const close = openPool(relays, {
			onOpen: (ws) => ws.send(req),
			onGone: () => settle(null),
			onFrame: (frame, ws) => {
				const [type, sid, ev] = frame;
				if (sid !== subId) return;
				if (type === "EOSE") {
					// this relay has said its piece; the others may still be connecting
					settle(ws);
					return;
				}
				if (type !== "EVENT" || !ev || ev.id !== wanted) return;
				// Not kind 1 only. A parent or a quote is whatever the id names, and a
				// NIP-22 comment (1111), one of our own chat lines (20000) or a long-form
				// article (30023) are all things a small card can show. Refusing them meant
				// the event was fetched, verified, and then dropped - so the row said the
				// note could not be loaded while the relay had handed it over.
				if (!QUOTABLE_KINDS.has(ev.kind)) return;
				let ok = false;
				try {
					ok = verifyEvent(ev);
				} catch {
					ok = false;
				}
				if (!ok) return;
				if (isForgotten(ev.id)) return finish(null); // you withdrew it; it stays gone here too
				const now = Math.floor(Date.now() / 1000);
				const note = noteFromEvent(ev, {
					geohash: geohashOf(ev),
					mine: !!selfPubkey && String(selfPubkey).toLowerCase() === String(ev.pubkey || "").toLowerCase(),
				});
				if (note.expiresAt && note.expiresAt <= now) return finish(null);
				finish(note);
			},
		});

		const hardTimer = setTimeout(() => finish(null), timeoutMs);
	});
}

// Resolves to the authors' unexpired posts, newest first. Never rejects: a total
// failure and an author with nothing to show are the same answer to the reader,
// and the caller says "no notes found" for both.
//
// `until` is the paging handle: relays interpret it as "nothing newer than this
// timestamp", so passing the created_at of the oldest note you already hold asks
// for the page behind it. It is exclusive of nothing - a relay may well hand back
// that same note again - so the caller dedupes by id rather than trusting the
// boundary (see loadOlderAuthorNotes).
//
// One author is a card's back catalogue; several hundred is somebody's follow
// feed. The difference is only how many pubkeys go into the filter - and how many
// filters that takes, because relays cap how big one may be and disagree about
// where. So the authors are CHUNKED and each chunk gets its own subscription on
// the same sockets: one connection, several questions, one answer. EOSE therefore
// has to arrive once per chunk per relay before a socket has finished talking.
const AUTHORS_PER_FILTER = 100;

export function fetchNotesByAuthors(pubkeys, { relays = [], limit = MAX_NOTES, timeoutMs = FETCH_TIMEOUT_MS, selfPubkey = "", until = 0 } = {}) {
	return new Promise((resolve) => {
		const authors = [...new Set((Array.isArray(pubkeys) ? pubkeys : [pubkeys]).map((k) => String(k || "").toLowerCase()))]
			.filter((k) => /^[0-9a-f]{64}$/.test(k));
		if (!authors.length || !relays.length) return resolve([]);

		const wanted = new Set(authors);
		const self = String(selfPubkey || "").toLowerCase();
		const base = "glub-an-" + Math.random().toString(36).slice(2, 8);
		const chunks = [];
		for (let i = 0; i < authors.length; i += AUTHORS_PER_FILTER) chunks.push(authors.slice(i, i + AUTHORS_PER_FILTER));
		const subs = new Set(chunks.map((_, i) => `${base}-${i}`));
		const byId = new Map();
		let graceTimer = null;
		let done = false;
		// EOSE from ONE relay is not the end - the others are still talking. But
		// EOSE from every relay that got as far as opening is, and that is the whole
		// answer for somebody with no notes: without it their card sits on "looking
		// for notes" for the full timeout, which is the most common card there is.
		let opened = 0;
		let eosed = 0;

		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(graceTimer);
			clearTimeout(hardTimer);
			close();
			const now = Math.floor(Date.now() / 1000);
			const out = [...byId.values()]
				// a note you withdrew is gone from YOUR screen for good, whatever the
				// relay decides to keep serving - they honour NIP-09 at their own
				// discretion, so the next fetch hands it straight back
				.filter((n) => !isForgotten(n.id))
				.filter((n) => !n.expiresAt || n.expiresAt > now)
				.sort((a, b) => b.createdAt - a.createdAt)
				.slice(0, limit);
			resolve(out);
		};

		const reqs = chunks.map((group, i) => {
			const filter = { kinds: FEED_KINDS, authors: group, limit };
			if (until > 0) filter.until = Math.floor(until);
			return JSON.stringify(["REQ", `${base}-${i}`, filter]);
		});
		const close = openPool(relays, {
			onOpen: (ws) => {
				opened++;
				for (const req of reqs) ws.send(req);
			},
			onFrame: (frame) => {
				const [type, sid, ev] = frame;
				if (!subs.has(sid)) return;
				if (type === "EOSE") {
					eosed++;
					// every relay that answered has finished answering every chunk
					if (eosed >= opened * chunks.length) return void finish();
					// otherwise let the stragglers land, but not for long
					if (byId.size && !graceTimer) graceTimer = setTimeout(finish, GRACE_MS);
					return;
				}
				if (type !== "EVENT" || !ev?.id || byId.has(ev.id)) return;
				const author = String(ev.pubkey || "").toLowerCase();
				// a relay may answer with anything at all; only the authors that were
				// asked for count, and only because a signature says so
				if (!FEED_KINDS.includes(ev.kind) || !wanted.has(author)) return;
				// "" for a post with no g tag, which is kept - see geohashOf
				const geohash = geohashOf(ev);
				// relays are untrusted transport: an event is only this author's
				// because its signature says so
				let ok = false;
				try {
					ok = verifyEvent(ev);
				} catch {
					ok = false;
				}
				if (!ok) return;

				byId.set(ev.id, noteFromEvent(ev, { geohash, mine: !!self && author === self }));
				if (!graceTimer) graceTimer = setTimeout(finish, GRACE_MS);
			},
		});

		const hardTimer = setTimeout(finish, timeoutMs);
	});
}

// The same authors, listened to rather than asked: every post they make from `since` on,
// handed to onNote as it arrives. Same rules as the page above - only these authors, only
// verified, nothing withdrawn or expired. A socket that drops is reopened, asking from
// shortly before it was last heard from. Returns stop().
const WATCH_RETRY_MIN_MS = 5000;
const WATCH_RETRY_MAX_MS = 60_000;
const WATCH_OVERLAP_S = 120;
const WATCH_LIMIT = 100; // per filter, for what a relay already holds; live posts are not limited

export function watchNotesByAuthors(pubkeys, { relays = [], since = 0, selfPubkey = "", onNote } = {}) {
	const authors = [...new Set((pubkeys || []).map((k) => String(k || "").toLowerCase()))].filter((k) => /^[0-9a-f]{64}$/.test(k));
	if (!authors.length || !relays.length) return () => {};
	const wanted = new Set(authors);
	const self = String(selfPubkey || "").toLowerCase();
	const base = "glub-fl-" + Math.random().toString(36).slice(2, 8);
	const chunks = [];
	for (let i = 0; i < authors.length; i += AUTHORS_PER_FILTER) chunks.push(authors.slice(i, i + AUTHORS_PER_FILTER));
	const subs = new Set(chunks.map((_, i) => `${base}-${i}`));
	const seen = new Set();
	const timers = new Set();
	const closers = new Map(); // url -> close
	let stopped = false;

	const onEvent = (ev) => {
		if (!ev?.id || seen.has(ev.id) || !FEED_KINDS.includes(ev.kind)) return;
		const author = String(ev.pubkey || "").toLowerCase();
		if (!wanted.has(author)) return;
		let ok = false;
		try {
			ok = verifyEvent(ev);
		} catch {}
		if (!ok) return; // not remembered: a forgery must not shut out the real one
		seen.add(ev.id);
		if (isForgotten(ev.id)) return;
		const note = noteFromEvent(ev, { geohash: geohashOf(ev), mine: !!self && author === self });
		if (note.expiresAt && note.expiresAt <= Date.now() / 1000) return;
		onNote?.(note);
	};

	const connect = (url, from, wait) => {
		if (stopped) return;
		let heard = from;
		closers.set(
			url,
			openPool([url], {
				onOpen: (ws) => {
					wait = WATCH_RETRY_MIN_MS;
					chunks.forEach((group, i) => ws.send(JSON.stringify(["REQ", `${base}-${i}`, { kinds: FEED_KINDS, authors: group, since: from, limit: WATCH_LIMIT }])));
				},
				onFrame: (frame) => {
					if (!subs.has(frame[1])) return;
					heard = Math.floor(Date.now() / 1000);
					if (!stopped && frame[0] === "EVENT") onEvent(frame[2]);
				},
				onGone: () => {
					if (stopped) return;
					const timer = setTimeout(() => {
						timers.delete(timer);
						connect(url, Math.max(from, heard - WATCH_OVERLAP_S), Math.min(wait * 2, WATCH_RETRY_MAX_MS));
					}, wait * (0.75 + Math.random() / 2));
					timers.add(timer);
				},
			}),
		);
	};
	for (const url of relays) connect(url, Math.floor(since), WATCH_RETRY_MIN_MS);

	return () => {
		stopped = true;
		for (const timer of timers) clearTimeout(timer);
		for (const close of closers.values()) close();
	};
}

// Relays that answer full-text search (NIP-50 "search" filters). Ordinary relays
// refuse the field outright ("unrecognised filter item: search"), so text search
// goes only to these. Both checked answering in Dec 2026; relay.nostr.band, the old
// default for this, was returning 503s. They also answer plain tag queries, so a
// hashtag search asks them too and fishes a little wider than the usual set.
export const SEARCH_RELAYS = ["wss://search.nos.today", "wss://relay.ditto.pub"];

// Everyone's notes matching a search, from the relays - what the feed's search box
// fishes for, and what tapping a #tag opens. Newest first, the same shape of answer
// as fetchNotesByAuthors and the same rules: signatures checked, withdrawn and
// expired notes dropped, never rejects.
//
//   tags   hashtags (NIP-12/NIP-24 "t" tags), all of which a note must carry. Relays
//          match tag values exactly and clients disagree on case ("Bitcoin" vs
//          "bitcoin"), so both spellings are asked for, and what comes back is checked
//          for every tag here - a relay's filter is an OR, and a relay may answer
//          with anything at all.
//   text   free text, sent as a NIP-50 search to the relays given (which should be
//          SEARCH_RELAYS). Ranking and word matching are the relay's: the results are
//          its answer to the question, not something re-filtered here.
export function fetchNotesBySearch({ tags = [], text = "" } = {}, { relays = [], limit = MAX_NOTES, timeoutMs = FETCH_TIMEOUT_MS, selfPubkey = "", until = 0 } = {}) {
	return new Promise((resolve) => {
		const raws = [...new Set((tags || []).map((t) => String(t || "").replace(/^#/, "").trim()).filter(Boolean))];
		const want = [...new Set(raws.map((t) => t.toLowerCase()))];
		const query = String(text || "").trim();
		if ((!want.length && !query) || !relays.length) return resolve([]);
		const self = String(selfPubkey || "").toLowerCase();
		const subId = "glub-q-" + Math.random().toString(36).slice(2, 8);
		const byId = new Map();
		let graceTimer = null;
		let done = false;
		let opened = 0;
		let eosed = 0;

		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(graceTimer);
			clearTimeout(hardTimer);
			close();
			const now = Math.floor(Date.now() / 1000);
			resolve(
				[...byId.values()]
					.filter((n) => !isForgotten(n.id))
					.filter((n) => !n.expiresAt || n.expiresAt > now)
					.sort((a, b) => b.createdAt - a.createdAt)
					.slice(0, limit),
			);
		};

		const filter = { kinds: [NOTE_KIND], limit };
		if (want.length) filter["#t"] = [...new Set([...want, ...raws])];
		if (query) filter.search = query;
		if (until > 0) filter.until = Math.floor(until);
		const req = JSON.stringify(["REQ", subId, filter]);
		const close = openPool(relays, {
			onOpen: (ws) => {
				opened++;
				ws.send(req);
			},
			onFrame: (frame) => {
				const [type, sid, ev] = frame;
				if (sid !== subId) return;
				// a relay that refuses the filter (no NIP-50) is finished, not waited on
				if (type === "EOSE" || type === "CLOSED") {
					if (++eosed >= opened) return void finish();
					if (byId.size && !graceTimer) graceTimer = setTimeout(finish, GRACE_MS);
					return;
				}
				if (type !== "EVENT" || !ev?.id || byId.has(ev.id) || ev.kind !== NOTE_KIND) return;
				if (want.length) {
					const has = new Set((ev.tags || []).filter((x) => x[0] === "t").map((x) => String(x[1] || "").toLowerCase()));
					if (!want.every((t) => has.has(t))) return;
				}
				let ok = false;
				try {
					ok = verifyEvent(ev);
				} catch {
					ok = false;
				}
				if (!ok) return;
				const author = String(ev.pubkey || "").toLowerCase();
				byId.set(ev.id, noteFromEvent(ev, { geohash: geohashOf(ev), mine: !!self && author === self }));
				if (!graceTimer) graceTimer = setTimeout(finish, GRACE_MS);
			},
		});

		const hardTimer = setTimeout(finish, timeoutMs);
	});
}

// one hashtag - kept for its callers; a search for that one tag
export function fetchNotesByHashtag(tag, opts = {}) {
	return fetchNotesBySearch({ tags: [tag] }, opts);
}

// What other people did ABOUT a page of notes: the replies to them (kind 1), the
// reactions on them (kind 7) and any deletions touching them (kind 5) - everything
// that names one of `ids` in an e tag. One shot, like the page itself: resolves with
// the verified events, never rejects. The caller sorts out which is which.
const INTERACTION_KINDS = [NOTE_KIND, 5, 7];
const IDS_PER_FILTER = 100;
export function fetchNoteInteractions(ids, { relays = [], timeoutMs = FETCH_TIMEOUT_MS, limit = 500 } = {}) {
	return new Promise((resolve) => {
		const want = [...new Set((ids || []).map((x) => String(x || "").toLowerCase()))].filter((x) => /^[0-9a-f]{64}$/.test(x));
		if (!want.length || !relays.length) return resolve([]);
		const base = "glub-ni-" + Math.random().toString(36).slice(2, 8);
		const chunks = [];
		for (let i = 0; i < want.length; i += IDS_PER_FILTER) chunks.push(want.slice(i, i + IDS_PER_FILTER));
		const subs = new Set(chunks.map((_, i) => `${base}-${i}`));
		const byId = new Map();
		let opened = 0;
		let eosed = 0;
		let done = false;
		let graceTimer = null;
		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(graceTimer);
			clearTimeout(hardTimer);
			close();
			resolve([...byId.values()]);
		};
		const reqs = chunks.map((group, i) => JSON.stringify(["REQ", `${base}-${i}`, { kinds: INTERACTION_KINDS, "#e": group, limit }]));
		const close = openPool(relays, {
			onOpen: (ws) => {
				opened++;
				for (const req of reqs) ws.send(req);
			},
			onFrame: (frame) => {
				const [type, sid, ev] = frame;
				if (!subs.has(sid)) return;
				if (type === "EOSE") {
					eosed++;
					if (eosed >= opened * chunks.length) return void finish();
					if (!graceTimer) graceTimer = setTimeout(finish, GRACE_MS);
					return;
				}
				if (type !== "EVENT" || !ev?.id || byId.has(ev.id) || !INTERACTION_KINDS.includes(ev.kind)) return;
				let ok = false;
				try {
					ok = verifyEvent(ev);
				} catch {}
				if (ok) byId.set(ev.id, ev);
			},
		});
		const hardTimer = setTimeout(finish, timeoutMs);
	});
}

// One person's back catalogue: the same fetch with a filter of one.
export function fetchAuthorNotes(pubkey, opts = {}) {
	return fetchNotesByAuthors([pubkey], opts);
}

// Fan an event out across the same relays a fetch used, then close. This is how
// a withdrawal reaches the relays that served the note: the notes client can
// only broadcast on the sockets IT holds, which are the ones near whichever
// channel is currently open - and from this view that is rarely, if ever, where
// the note came from.
//
// Resolves with how many relays acknowledged it. Never rejects: a withdrawal
// that some relays missed still has to take the note off the reader's screen.
export function publishToRelays(event, relays = [], { settleMs = PUBLISH_SETTLE_MS } = {}) {
	return new Promise((resolve) => {
		if (!event || !relays.length) return resolve(0);
		let accepted = 0;
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			close();
			resolve(accepted);
		};
		const payload = JSON.stringify(["EVENT", event]);
		const close = openPool(relays, {
			onOpen: (ws) => ws.send(payload),
			onFrame: (frame) => {
				if (frame[0] === "OK" && frame[1] === event.id && frame[2]) accepted++;
			},
		});
		const timer = setTimeout(finish, settleMs);
	});
}
