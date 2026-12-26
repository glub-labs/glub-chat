// The box that picks a reaction, for a chat line or a note.

import { t } from "../i18n/index.js";
import { escapeHtml } from "../core/text.js";
import {
	DEFAULT_REACTION,
	REACTION_MAX_PER_MESSAGE,
	REACT_PINS_MAX,
	forgetReaction,
	graphemes,
	normalizeReaction,
	reactFavourites,
	reactListOrdered,
	reactPins,
	reactions,
	rememberReaction,
	toggleReactPin,
} from "../core/reaction-store.js";
import { identity } from "../core/session.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let dropHighlight, messageAuthorPubkey, noteById, noteReactions, pubkeyColor, pubkeyTint, renderNotes, sendReaction;
export function wireReactionPicker(app) {
	({ dropHighlight, messageAuthorPubkey, noteById, noteReactions, pubkeyColor, pubkeyTint, renderNotes, sendReaction } = app);
}

const reactGate = document.getElementById("reactGate");
const reactForm = document.getElementById("reactForm");
const reactInput = document.getElementById("reactInput");
const reactFavs = document.getElementById("reactFavs");
const reactSave = document.getElementById("reactSave");
const reactError = document.getElementById("reactError");
const reactCancel = document.getElementById("reactCancel");

// --- the picker -------------------------------------------------------------
let reactContext = null; // { messageId, to } - or { noteId } for a location note

export function openReactPicker(messageId, to) {
	if (!messageId) return;
	reactContext = { messageId, to };
	openReactGate(messageId);
}

// A location note's reactions are not glub's side channel: they are NIP-25 kind 7s
// with the note's place in a g tag, bitchat 2.0's shape, so bitchat sees them and we
// see bitchat's. The same picker, a different destination - see reactOnNote.
export function openNoteReactPicker(noteId) {
	if (!noteId || !noteReactions()) return;
	reactContext = { noteId };
	openReactGate(noteId);
}

export function noteReactedByMe(noteId, emoji) {
	return !!noteReactions()?.reactionsFor(noteId).some((r) => r.emoji === emoji && r.mine);
}

// one emoji onto a note, or off it again if it is already yours. Notes take emoji
// only - bitchat refuses anything else, and a letter nobody else can see is worse
// than a refusal.
export function reactOnNote(noteId, emoji) {
	const src = noteReactions();
	const done = src ? src.react(noteId, emoji, noteById(noteId)) : "";
	if (done) {
		if (noteReactedByMe(noteId, emoji)) rememberReaction(emoji);
		renderNotes();
	}
	return !!done;
}

function openReactGate(messageId) {
	reactInput.value = "";
	clearReactError();
	renderReactFavs(messageId);
	reactGate.classList.add("show");
	setTimeout(() => reactInput.focus(), 0);
}

// The favourites row. Ones already on THIS message are drawn highlighted, in the
// message author's color like every other pill, so the row doubles as where you
// take one back - and you never have to wonder whether tapping would add a second
// copy of something you already sent.
function renderReactFavs(messageId) {
	if (!reactFavourites.length) {
		reactFavs.innerHTML = "";
		reactFavs.hidden = true;
		return;
	}
	const noteId = reactContext?.noteId || "";
	const owner = noteId ? noteById(noteId)?.pubkey || "" : messageAuthorPubkey(messageId);
	const color = pubkeyColor(owner);
	const tint = pubkeyTint(owner);
	const chip = (e) => {
		const on = noteId ? noteReactedByMe(noteId, e) : reactions.mine(messageId, e, identity.pk);
		const pinned = reactPins.includes(e);
		const style = on ? ` style="color:${color};background:${tint}"` : "";
		return (
			`<span class="reactFav${on ? " mine" : ""}${pinned ? " pinned" : ""}"${style}>` +
			`<button class="reactFavPick" type="button" data-react-pick="${escapeHtml(e)}" aria-pressed="${on ? "true" : "false"}">` +
			`<span class="reactGlyph">${escapeHtml(e)}</span></button>` +
			`<button class="reactFavPin" type="button" data-react-pin="${escapeHtml(e)}" aria-pressed="${pinned}" aria-label="${escapeHtml(t("actions.react_fav"))}">` +
			`<svg class="reactFavStar" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.2 7.4 4.3 10.8 4.6 8.2 6.8 9 10.1 6 8.4 3 10.1 3.8 6.8 1.2 4.6 4.6 4.3Z"/></svg></button>` +
			`<button class="reactFavDrop" type="button" data-react-drop="${escapeHtml(e)}" aria-label="${escapeHtml(t("gallery.remove"))}">` +
			// drawn, not typed: the font's ✕ is a hairline that read as fiddly
			`<svg class="reactFavX" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2 10 10M10 2 2 10"/></svg></button>` +
			`</span>`
		);
	};
	const { pinned, rest } = reactListOrdered();
	reactFavs.innerHTML =
		pinned.map(chip).join("") +
		(pinned.length && rest.length ? `<hr class="reactFavsDivider" aria-hidden="true">` : "") +
		rest.map(chip).join("");
	reactFavs.hidden = false;
}

// What the box currently means, for whichever button is pressed: a LIST of
// reactions, because a field is a field and people type more than one thing in
// one. "YES" is three separate reactions, not a rejected mess.
//
// Empty resolves to the placeholder: the box is showing a fish, so acting on an
// untouched field does the fish rather than nothing. One rule, so "react" and
// "save" can never disagree about what was in the box.
//
// Repeats collapse - a reaction is a state, so the second "Y" in "YAY" would be
// the same fact said twice - but the ORDER of first appearance is kept, because
// that is the order the row will end up in.
function resolveReactionInput() {
	const typed = String(reactInput.value || "").trim();
	if (!typed) return [DEFAULT_REACTION];
	const out = [];
	for (const g of graphemes(typed)) {
		const one = normalizeReaction(g);
		if (one && !out.includes(one)) out.push(one);
	}
	return out;
}

// Say why nothing happened. A press that silently does nothing reads as broken;
// this is the difference between "rejected" and "ignored".
let reactErrorTimer = null;
function showReactError(msg) {
	clearTimeout(reactErrorTimer);
	reactError.textContent = msg;
	reactError.hidden = false;
	reactErrorTimer = setTimeout(() => {
		reactError.hidden = true;
		reactError.textContent = "";
	}, 4000);
}

function clearReactError() {
	clearTimeout(reactErrorTimer);
	reactError.hidden = true;
	reactError.textContent = "";
}

function closeReactPicker() {
	reactGate.classList.remove("show");
	reactContext = null;
	dropHighlight();
}

reactForm.addEventListener("submit", (e) => {
	e.preventDefault();
	if (!reactContext) return;
	const list = resolveReactionInput();
	const { messageId, to, noteId } = reactContext;
	if (!list.length) {
		showReactError(t("actions.react_bad"));
		return;
	}
	if (noteId) {
		const sent = list.filter((emoji) => reactOnNote(noteId, emoji));
		if (!sent.length) {
			showReactError(t("notes.react_emoji_only"));
			return;
		}
		closeReactPicker();
		return;
	}
	// A message has a hard ceiling on how many DIFFERENT things it can wear, so a
	// batch that could not fit is refused whole rather than half-applied - landing
	// the first few and dropping the rest silently would look like a bug.
	const already = reactions.emojiCount(messageId);
	const adding = list.filter((e) => !reactions.mine(messageId, e, identity.pk)).length;
	if (list.length > REACTION_MAX_PER_MESSAGE || already + adding > REACTION_MAX_PER_MESSAGE) {
		showReactError(t("actions.react_full", { max: REACTION_MAX_PER_MESSAGE }));
		return;
	}
	closeReactPicker();
	// Stamped in order, a millisecond apart, so every client sorts the row the way
	// it was typed (see reactions.js on why ordering is by stamp and not arrival).
	// "YES" arrives as Y, E, S everywhere rather than in whatever order the relay
	// happened to hand them over.
	const base = Date.now();
	list.forEach((emoji, i) => {
		// re-sending one you already have takes it back, so the field and the pill
		// agree on what a press means rather than the field being a one-way "add"
		sendReaction(messageId, emoji, !reactions.mine(messageId, emoji, identity.pk), to, base + i);
	});
});
reactSave.addEventListener("click", () => {
	if (!reactContext) return;
	const list = resolveReactionInput();
	if (!list.length) {
		showReactError(t("actions.react_bad"));
		return;
	}
	for (const emoji of list) rememberReaction(emoji);
	// stays open, and the row repaints so the save is visibly done. Saving is
	// curation, not a choice of reaction - it must not send anything.
	renderReactFavs(reactContext.messageId || reactContext.noteId);
	reactInput.focus();
});

reactFavs.addEventListener("click", (e) => {
	if (!reactContext) return;
	// dropping one is checked first: the ✕ sits on top of the glyph, and a tap
	// meant for it must not also react
	const pin = e.target.closest("[data-react-pin]");
	if (pin) {
		e.stopPropagation();
		if (!toggleReactPin(pin.getAttribute("data-react-pin"))) showReactError(t("actions.react_fav_full", { max: REACT_PINS_MAX }));
		else clearReactError();
		renderReactFavs(reactContext.messageId || reactContext.noteId);
		return;
	}
	const drop = e.target.closest("[data-react-drop]");
	if (drop) {
		e.stopPropagation();
		forgetReaction(drop.getAttribute("data-react-drop"));
		renderReactFavs(reactContext.messageId || reactContext.noteId); // stays open - dropping is curation, not a choice
		return;
	}
	const pick = e.target.closest("[data-react-pick]");
	if (!pick) return;
	const emoji = pick.getAttribute("data-react-pick");
	const { messageId, to, noteId } = reactContext;
	if (noteId) {
		if (reactOnNote(noteId, emoji)) closeReactPicker();
		else showReactError(t("notes.react_emoji_only"));
		return;
	}
	closeReactPicker();
	sendReaction(messageId, emoji, !reactions.mine(messageId, emoji, identity.pk), to);
});
reactCancel.addEventListener("click", closeReactPicker);
reactGate.addEventListener("click", (e) => {
	if (e.target === reactGate) closeReactPicker();
});
