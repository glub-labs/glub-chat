// Your own censor list, and whether a line is hidden by it or by the built-in one.

import { addWords, isLocallyCensored, isProfane, setLocalWords } from "../censor.js";
import { censorMessages, getDevMode } from "../core/prefs.js";
import { entries, hiddenMessages, revealedMessages } from "../core/state.js";
import { focusedGeo, focusedGuild } from "../core/session.js";
import { iAmAdmin } from "../core/view.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let entryVisible, renderPingList, rerenderTerminal, updatePingPill;
export function wireCensorList(app) {
	({ entryVisible, renderPingList, rerenderTerminal, updatePingPill } = app);
}

export const pingListGate = document.getElementById("pingListGate");

// Is this short string - a handle, a channel name - one the filter holds?
//
// A line puts three pieces of somebody else's text on your screen: what they said, who
// they are, and where they said it. All three are the same problem and get the same
// answer, because a rule that covers one and not the others is not a filter, it is a
// gap with a policy in front of it.
//
// The first version of this replaced a filtered NAME with "censored" and left the
// message readable, which was the wrong shape: a handle is not a word in a sentence
// you can paint over, it is the label on every line that person sends, and a row
// reading "<@censored#a6f4> good morning" is a message half-redacted by a rule the
// reader cannot see the edge of. A channel is worse again - it is not even something
// the sender chose, and it sits on every line from that room.
//
// So any of the three hides the ENTRY, with the same placeholder, the same fade and
// the same tap to reveal. Whether the other two are clean does not come into it: the
// word is on the line either way.
//
// Memoised because it runs per string per render, and a room of thirty repainting is a
// thousand regex passes over the same handful of values.
const textCensorCache = new Map();
const TEXT_CENSOR_CACHE_MAX = 12000; // > 3 strings per buffered entry (text, name, channel)

// Teach the filter a term while the client is running.
//
// The list is not the only thing holding an answer, and the two that go with it are
// both invisible when they are wrong:
//
//   textCensorCache  memoises a verdict per string. Adding a word changes the verdict
//                    for every string already in it, so a cache left standing goes on
//                    answering with the list from before the word was added - forever,
//                    for any handle or channel the client has already seen.
//   entry.profane    is decided once, at ingest, because a message's words do not
//                    change. What CAN change is the list they are judged against, so a
//                    buffer that is never re-judged means a runtime /censor applies to
//                    the next message and nothing already on screen.
//
// That was the state: "applied here too, so the admin who added it sees it working at
// once" was true only of traffic that had not arrived yet, which is the half an admin
// typing the command is least likely to be looking at.
// --- THE READER'S OWN CENSOR LIST -------------------------------------------------
//
// /censor used to be admin-only, because the only thing it could do was append to the
// instance's file. That left everybody else with a filter they could not adjust: the
// vendored list or nothing. This is the other half - a list that is yours, held on this
// device, and removable, which the instance's list deliberately is not.
//
// THE TWO ARE NOT THE SAME COMMAND WEARING ONE NAME. Which one /censor means is decided
// by whether you could write to the instance's file at all: an admin WITH developer
// mode on is editing the instance, anybody else (including that same admin with it off)
// is editing their own. Developer mode is the switch because it is the one that already
// means "show me the machinery"; an operator who just wants to mute a word for
// themselves turns it off, which is a thing they can do from any client at any time.
//
// Stored as a json array so a phrase with spaces survives - the same reason the file
// format is a list and not a newline-delimited blob. Hand-editable storage, so it is
// re-validated on the way in rather than trusted.
const STORAGE_CENSOR_LOCAL_KEY = "glub_censor_local";
// PAUSED keeps the list and stops it hiding anything - /censor pause, /censor resume,
// or the "my censor list" switch in settings, which are one switch. Separate from the
// built-in filter's setting on purpose: that one is ours, this one is yours.
const STORAGE_CENSOR_LOCAL_PAUSED = "glub_censor_local_paused";
export let censorLocalPaused = localStorage.getItem(STORAGE_CENSOR_LOCAL_PAUSED) === "true";
export function setCensorLocalPaused(paused) {
	censorLocalPaused = paused;
	try {
		localStorage.setItem(STORAGE_CENSOR_LOCAL_PAUSED, paused ? "true" : "false");
	} catch {}
	syncCensorLocalRow();
	recensorEverything();
}
export function syncCensorLocalRow() {
	const row = document.getElementById("censorLocalRow");
	if (!row) return;
	row.hidden = !censorLocal.length;
	document.getElementById("censorLocalToggle").checked = !censorLocalPaused;
	document.getElementById("censorLocalCount").textContent = `(${censorLocal.length})`;
}
export const CENSOR_LOCAL_MAX = 500; // a personal list, not a corpus - and it compiles to one regex
export let censorLocal = [];

// The list as it is SHOWN, which is not the order it is stored in.
//
// Stored order is the order you added things, because that is what a push costs nothing
// to keep; but nobody scans a list of up to five hundred terms by remembering when they
// added them, and both commands that print it print it to be scanned - /censor to see
// what is on it, /uncensor to find the one to take off. Alphabetical is the order in
// which a person can find a word they are only holding in their head.
//
// A copy, deliberately. Sorting in place would quietly reorder what the next save writes
// to localStorage, which is a change to stored data made by a command that only asked to
// look at it. localeCompare rather than the default: the default sorts by code unit,
// which puts every accented or non-latin term in a heap after "z".
export function localCensorSorted() {
	return [...censorLocal].sort((a, b) => a.localeCompare(b));
}

export function loadLocalCensor() {
	let raw = [];
	try {
		raw = JSON.parse(localStorage.getItem(STORAGE_CENSOR_LOCAL_KEY) || "[]");
	} catch {
		raw = []; // hand-editable and therefore not to be trusted into a RegExp
	}
	censorLocal = (Array.isArray(raw) ? raw : [])
		.map((t) => String(t || "").toLowerCase())
		.filter((t) => t && t.trim())
		.slice(0, CENSOR_LOCAL_MAX);
	// deduped here rather than relying on the matcher, so the list a reader is SHOWN
	// matches the list that is stored
	censorLocal = [...new Set(censorLocal)];
	setLocalWords(censorLocal);
	return censorLocal;
}

function saveLocalCensor() {
	try {
		localStorage.setItem(STORAGE_CENSOR_LOCAL_KEY, JSON.stringify(censorLocal));
	} catch {} // a full or blocked store is not a reason to lose the live list
	setLocalWords(censorLocal);
	syncCensorLocalRow();
	recensorEverything();
}

// Returns "added" | "known" | "full".
export function addLocalCensor(term) {
	const t = String(term || "").toLowerCase();
	if (!t || !t.trim()) return "full";
	if (censorLocal.includes(t)) return "known";
	if (censorLocal.length >= CENSOR_LOCAL_MAX) return "full";
	censorLocal.push(t);
	saveLocalCensor();
	return "added";
}

export function removeLocalCensor(term) {
	const t = String(term || "").toLowerCase();
	const i = censorLocal.indexOf(t);
	if (i === -1) return false;
	censorLocal.splice(i, 1);
	saveLocalCensor();
	return true;
}

// Returns the terms it removed, not a count - the caller prints them, and that echo is
// the only undo a wipe has.
export function clearLocalCensor() {
	const gone = censorLocal;
	censorLocal = [];
	saveLocalCensor();
	return gone;
}

// Whether /censor edits the INSTANCE's list rather than your own. Both conditions, and
// the client's idea of either is only a hint - the api verifies the signature and checks
// its own allow-list on every request, so the worst a wrong answer here does is send a
// request that comes back refused.
export function censorEditsInstance() {
	return iAmAdmin && getDevMode();
}

export function learnCensorWords(list) {
	// derived: these are the operator's terms, and an obfuscated spelling of one means
	// the word behind it. The vendored list is not derived from - see addWords.
	addWords(list, { derive: true });
	recensorEverything();
}

// EVERY SURFACE THAT HOLDS A CENSOR VERDICT, refreshed in one pass.
//
// Four of them, and each was a separate way for a change to look like it did nothing:
// the per-text cache, the flag carried on every entry, the rows and digest on screen,
// and a mention already counted on the ping pill. Split out of learnCensorWords so the
// reader's own list gets the identical treatment - a personal term that only applied to
// messages arriving AFTER it would be a filter you cannot test by using it.
export function recensorEverything() {
	textCensorCache.clear();
	for (const entry of entries) if (!entry.system) entry.profane = textIsCensored(entry.text);
	rerenderTerminal(); // repaints the rows, the digest and the fades in one pass
	updatePingPill(); // ...and a mention already recorded stops counting
	if (pingListGate.classList.contains("show")) renderPingList();
}

export function textIsCensored(raw) {
	const text = String(raw || "");
	if (!text) return false;
	let bad = textCensorCache.get(text);
	if (bad === undefined) {
		// the instance's list (only while the censor setting is on), or the reader's
		// own (unless they paused it - it is a list they wrote themselves, so the setting that
		// switches off OUR list does not switch off theirs). The row is held back
		// either way, and everything downstream treats "censored" as one state.
		bad = (censorMessages && isProfane(text)) || (!censorLocalPaused && isLocallyCensored(text));
		// Bounded, but well above what one pass over the buffer can ask about. At 500
		// it was smaller than the buffer it serves: censorHeldByChannel asks about
		// every recent entry's text, name and channel, the cache emptied itself
		// part-way through, and the whole profanity check ran again for thousands of
		// strings - on every arriving message.
		if (textCensorCache.size > TEXT_CENSOR_CACHE_MAX) textCensorCache.clear();
		textCensorCache.set(text, bad);
	}
	return bad;
}

// The everything-at-once view: no channel focused and no guild tuned in. Named because
// several rules turn on it and `!focusedGeo && !focusedGuild` states the mechanism
// rather than the thing.
export function inGlobalFeed() {
	return !focusedGeo && !focusedGuild;
}

// WHERE A CENSORED MESSAGE GOES - and it depends on which view you are in.
//
// Both behaviours are live, and the view picks between them, because the two views are
// asking different questions.
//
//   global   the row is not drawn at all. It is held out of the feed and counted in
//            the "lost in the noise" digest at the foot of it, alongside the channels
//            the flood sampler is holding back. The global feed is every channel at
//            once; several filtered rooms stacking up turns it into a column of
//            tombstones, and a placeholder for a room you were not reading is not
//            information, it is noise about noise.
//
//   focused  the row IS drawn, as "* censored message *", tappable to reveal, and it
//            fades on CENSORED_TTL_MS. You went to this channel on purpose, so a gap
//            in this conversation is a fact about the conversation you came to read -
//            worth a line, and worth being able to open.
//
// The digest and the placeholder are the same statement made in two places, so exactly
// one of them is made at a time: censorHeldByChannel returns nothing outside the global
// feed, which is what keeps a focused channel from both drawing the row and counting it
// underneath.
//
// This function answers the narrower question the FADE has to ask - is a placeholder for
// this entry on screen right now - which is not the same as "is this censored". A
// filtered message in a channel you are not looking at is censored, has no row, and must
// not be counting down: the fade ends by dismissing the entry outright, so a timer over
// an invisible row would quietly delete a message the reader never saw, and take it out
// of the global digest with it - the one place it WAS being reported.
//
// entryVisible is safe to call from here despite testing the censor itself: that test is
// guarded by inGlobalFeed(), which is false everywhere this function gets past its first
// clause.
export function censorPlaceholderShown(entry) {
	if (inGlobalFeed()) return false;
	return isMessageCensored(entry) && entryVisible(entry);
}

export function isMessageCensored(entry) {
	if (entry.system) return false;
	// hiding it yourself outranks having revealed it - otherwise the two sets would
	// argue and the message you just asked to put away would stay open.
	if (hiddenMessages.has(entry.id)) return true;
	// content, sender, channel - see textIsCensored for why all three
	const flagged = entry.profane || textIsCensored(entry.who) || textIsCensored(entry.geo);
	return flagged && !revealedMessages.has(entry.id);
}
