// The feed, kept current while it is open: new posts arrive by themselves.
//
// At the top of the list they slide in. Anywhere else - scrolled down, in a thread, in
// the middle of a search or a video - nothing on screen moves: they are held, and a bar
// says how many. Tapping it, or scrolling back up, lets them in.
//
// Feeds of many people only (view.live). One person's page and a search stay a page you
// open, read and close.

import { t } from "../i18n/index.js";
import { isBlocked } from "../core/blocks.js";
import { identity } from "../core/session.js";
import { fetchNotesByAuthors, watchNotesByAuthors } from "../nostr/authorNotes.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let authorNotesRelays, currentThread, currentView, fetchFeedProfiles, noteReplyDead, notesScrollInFlight, notesSearchActive, renderNotes;
export function wireFeedLive(app) {
	({ authorNotesRelays, currentThread, currentView, fetchFeedProfiles, noteReplyDead, notesScrollInFlight, notesSearchActive, renderNotes } = app);
}

const notesGate = document.getElementById("notesGate");
const notesList = document.getElementById("notesList");
const bar = document.getElementById("feedNewBar");

const BATCH_MS = 3000; // posts go in a few at a time, not one repaint each
const COUNT_MAX = 20; // past this the bar says "20+"
const AT_TOP_PX = 4; // the same "at the top" the list's own anchoring uses (captureNotesAnchor)
const OVERLAP_S = 300; // how far back the subscription reaches, for posts a relay is slow to pass on
const FUTURE_S = 900; // a post dated further ahead than this would sit on top of everything
const KEEP_MAX = 400; // a feed left open all day is trimmed back to KEEP_TRIM at the top...
const KEEP_TRIM = 250; // ...and scrolling down loads the rest again, as it always has
const HIDDEN_STOP_MS = 60_000; // in the background this long: hang up
const AWAY_MS = 15_000; // back after this long: the sockets may be dead without saying so
const RETRY_MS = 10_000; // a catch-up nobody answered
const SETTLE_MS = 60_000; // a post this new has no replies or zaps worth asking for yet

let on = null; // the view being kept current
let stopWatch = null;
let pending = new Map(); // id -> note, arrived and not shown
let fresh = null; // after a long absence: the newest page, when it no longer meets the list
let batchTimer = 0;
let batchAt = 0; // when it goes off
let retryTimer = 0;
let settleTimer = 0;
let hiddenTimer = 0;
let hiddenAt = 0; // when the page went to the background
let hungUp = false; // ...and stayed there long enough to stop listening
let run = 0; // a catch-up belongs to the run that asked for it
const arrived = new Map(); // id -> when it was let in

const nowS = () => Math.floor(Date.now() / 1000);

// Too new to be asked about: every question opens sockets, and a busy feed would ask
// every few seconds about posts nobody has had time to answer.
export const justArrived = (id) => arrived.has(id);

function wanted() {
	const view = currentView();
	return view && view.live && view.state === "ready" && notesGate.classList.contains("show") && !hungUp ? view : null;
}

// Called wherever the sheet is drawn or closed: follow whatever is on screen now.
export function syncFeedLive() {
	const view = wanted();
	if (view !== on) {
		stop();
		if (view) start(view);
	} else if (on && (pending.size || fresh)) queue(500); // back from a thread or a search: let them in
	paintBar();
}

function start(view) {
	on = view;
	const mine = ++run;
	settleTimer = setInterval(settle, SETTLE_MS);
	const since = nowS() - OVERLAP_S;
	stopWatch = watchNotesByAuthors(view.authors, {
		relays: authorNotesRelays(),
		selfPubkey: identity.pk,
		since,
		onNote: take,
	});
	// the page it was opened with is current; one that was left and come back to is not
	if (view.lapsed) catchUp(view, mine);
	view.lapsed = false;
}

function stop() {
	if (!on) return;
	on.lapsed = true;
	on = null;
	run++;
	stopWatch?.();
	stopWatch = null;
	clearTimeout(batchTimer);
	clearTimeout(retryTimer);
	clearInterval(settleTimer);
	batchTimer = 0;
	pending = new Map();
	fresh = null;
	arrived.clear();
}

async function catchUp(view, mine) {
	// a first answer that reaches back to what the list holds can go in while the rest come
	const onPartial = (page) => {
		if (mine !== run || !view.notes.length || page[page.length - 1].createdAt > view.notes[0].createdAt) return;
		for (const n of page) hold(n);
		queue(0);
	};
	const page = await fetchNotesByAuthors(view.authors, { relays: authorNotesRelays(), selfPubkey: identity.pk, limit: view.page, onPartial }).catch(() => []);
	if (mine !== run) return;
	if (!page.length) {
		// a list that has posts cannot have none: nobody answered
		if (view.notes.length) retryTimer = setTimeout(() => catchUp(view, mine), RETRY_MS);
		return;
	}
	const newest = view.notes.length ? view.notes[0].createdAt : 0;
	// More was posted than one page holds, so there is a hole between this page and the
	// list. The page takes the list's place, and scrolling down fills in from there.
	if (page.length >= view.page && page[page.length - 1].createdAt > newest) fresh = page;
	else for (const n of page) hold(n);
	queue(0);
}

function hold(n) {
	if (!on || pending.has(n.id)) return;
	const held = on.notes.find((x) => x.id === n.id);
	if (held) {
		held.relay ||= n.relay; // kept from last time, so it had no relay to name until now
		return;
	}
	if (n.createdAt > nowS() + FUTURE_S) return;
	// older than everything loaded: that is the pager's to fetch, in its turn
	const oldest = on.notes[on.notes.length - 1];
	if (oldest && n.createdAt < oldest.createdAt) return;
	pending.set(n.id, n);
}

function take(n) {
	hold(n);
	if (pending.has(n.id)) queue(BATCH_MS);
}

function queue(ms) {
	const at = Date.now() + ms;
	if (batchTimer && batchAt <= at) return;
	clearTimeout(batchTimer);
	batchAt = at;
	batchTimer = setTimeout(flush, ms);
}

const showable = (n) => !isBlocked(n.pubkey) && !noteReplyDead(n);
const playing = () => [...notesList.querySelectorAll("video, audio")].some((m) => !m.paused);

function flush() {
	batchTimer = 0;
	if (!on || (!pending.size && !fresh)) return;
	if (!currentThread() && !notesSearchActive() && notesList.scrollTop <= AT_TOP_PX) {
		if (playing()) return queue(BATCH_MS); // not out from under a video; look again shortly
		// a finger is on the list, or an older page is on its way in: in a moment
		if (notesScrollInFlight() || on.paging) return queue(500);
		letIn();
	}
	paintBar();
}

function letIn() {
	const view = on;
	const base = fresh || view.notes;
	const held = new Set(base.map((n) => n.id));
	// nothing from behind a new page: scrolling down fetches that without gaps
	const floor = fresh ? fresh[fresh.length - 1].createdAt : 0;
	const come = [...pending.values()].filter((n) => !held.has(n.id) && n.createdAt >= floor);
	const before = new Set(view.notes.map((n) => n.id));
	let notes = base.concat(come).sort((a, b) => b.createdAt - a.createdAt);
	if (fresh || notes.length > KEEP_MAX) {
		if (!fresh) notes = notes.slice(0, KEEP_TRIM);
		view.done = false;
		view.misses = 0;
		// a page of the old list still on its way would leave a hole under the new one
		view.gen = (view.gen || 0) + 1;
		view.paging = false;
	}
	const added = notes.filter((n) => !before.has(n.id));
	if (!fresh) for (const n of added) arrived.set(n.id, Date.now());
	pending = new Map();
	fresh = null;
	view.notes = notes;
	renderNotes();
	const ids = new Set(added.map((n) => n.id));
	for (const el of notesList.querySelectorAll("[data-note-id]")) if (ids.has(el.dataset.noteId)) {
		el.classList.add("noteArrived");
		setTimeout(() => el.classList.remove("noteArrived"), 600); // rows are kept: it must not play again
	}
	fetchFeedProfiles(view, added);
}

// posts that have been up a while are asked about like any other, on the next drawing
function settle() {
	if (notesScrollInFlight()) return; // next minute will do
	const cut = Date.now() - SETTLE_MS;
	let any = false;
	for (const [id, at] of arrived) {
		if (at > cut) continue;
		arrived.delete(id);
		any = true;
	}
	if (any) renderNotes();
}

// Only posts that will be on top count as new: one that was merely slow to reach us goes
// in at its own place when the rest do.
function newCount() {
	if (!on) return 0;
	const top = on.notes.reduce((m, n) => (n.createdAt <= nowS() ? Math.max(m, n.createdAt) : m), 0);
	const all = new Map([...(fresh || []).map((n) => [n.id, n]), ...pending]);
	return [...all.values()].filter((n) => n.createdAt > top && showable(n)).length;
}

function paintBar() {
	const n = on && !currentThread() && !notesSearchActive() && notesList.scrollTop > AT_TOP_PX ? newCount() : 0;
	bar.hidden = !n;
	if (!n) return;
	const text = t("notes.new_posts", { count: n, n: n > COUNT_MAX ? `${COUNT_MAX}+` : n });
	if (bar.textContent !== text) bar.textContent = text;
}

bar.addEventListener("click", () => {
	if (!on) return;
	notesList.scrollTop = 0;
	letIn();
	notesList.scrollTop = 0;
	paintBar();
});

notesList.addEventListener(
	"scroll",
	() => {
		if (!on || (!pending.size && !fresh) || notesList.scrollTop > AT_TOP_PX) return;
		bar.hidden = true;
		queue(250);
	},
	{ passive: true },
);

function restart() {
	stop();
	syncFeedLive();
}

document.addEventListener("visibilitychange", () => {
	clearTimeout(hiddenTimer);
	if (document.hidden) {
		hiddenAt = Date.now();
		hiddenTimer = setTimeout(() => {
			hungUp = true;
			stop();
		}, HIDDEN_STOP_MS);
		return;
	}
	const away = hiddenAt ? Date.now() - hiddenAt : 0;
	hiddenAt = 0;
	hungUp = false;
	if (away >= AWAY_MS) restart();
});
window.addEventListener("online", restart);
