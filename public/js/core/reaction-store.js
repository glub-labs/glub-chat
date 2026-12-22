// Reactions: the store, your favourites and pins, and what counts as one.

import { createReactionStore } from "../reactions.js";
import { isBlocked } from "./blocks.js";
import { isOffDisk } from "./dm-ephemeral.js";

// --- reactions ------------------------------------------------------------------
//
// The first thing built on the side channel, and a deliberate proof that the
// layer works: this file sends and receives reactions without ever naming a
// transport. sendSide picks one from where you are, so the same code reacts in
// public chat, in a sealed guild, and in a dm.
//
// The wire fact is tiny and absolute rather than relative: "I am / am not
// reacting to <message> with <emoji>". Never "+1"/"-1". A counter increment is
// unrecoverable if an event is missed, duplicated or replayed - and all three
// happen on relays - whereas a statement of state converges no matter how many
// times or in what order it arrives. reactions.js does the counting.
export const reactions = createReactionStore({ hidden: isBlocked }); // blocked people's reactions are not drawn
export const REACTION_TYPE = "reaction";
// the store owns the number; the ui reads it so the two can never disagree about
// what "full" means
export const REACTION_MAX_PER_MESSAGE = reactions.MAX_EMOJI_PER_MESSAGE;
const STORAGE_REACTIONS_KEY = "glub_reactions_v1";
const STORAGE_REACT_FAVS_KEY = "glub_react_favs_v1"; // the recents list (it began life as "saved")
const STORAGE_REACT_PINS_KEY = "glub_react_pins_v1";

// What an empty field sends. It is the placeholder in the box, so pressing
// react without typing does the thing the box was already showing you rather
// than nothing at all - an empty press that silently does nothing reads as
// broken, not as strict.
// A red heart, in the form phone keyboards type (U+2764 + the emoji variation
// selector), so the default and a heart typed into the box are the same reaction.
export const DEFAULT_REACTION = "\u2764\uFE0F";

// Your reactions, most recently used first. Every reaction you put on something
// moves to the front, "save" adds what is in the box without sending it, and the
// ✕ takes one off. Up to REACT_PINS_MAX of them can be starred: starred ones sit
// above a divider at the top of the picker and are what a long-press offers
// first, with the most recent unstarred ones filling any slot left over.
const REACT_FAVS_MAX = 24;
export const REACT_PINS_MAX = 5;
export let reactPins = [];
// Loaded AFTER normalizeReaction's constants exist, not here: reading storage at
// this point ran normalizeReaction while REACTION_MAX_UNITS was still in its
// temporal dead zone, and the try/catch below turned that ReferenceError into a
// silently empty list - the saved reactions came back from a reload as nothing.
export let reactFavourites = [];

function loadReactFavourites() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_REACT_FAVS_KEY) || "null");
		if (!Array.isArray(raw)) return [];
		// normalized on the way IN as well as out: this is hand-editable storage,
		// and a multi-character entry would blow out the row it renders in
		const out = [];
		for (const x of raw) {
			const one = normalizeReaction(x);
			if (one && !out.includes(one)) out.push(one);
			if (out.length >= REACT_FAVS_MAX) break;
		}
		return out;
	} catch {
		return [];
	}
}

function loadReactPins() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_REACT_PINS_KEY) || "null");
		if (!Array.isArray(raw)) return [];
		return raw.map(normalizeReaction).filter((x, i, a) => x && reactFavourites.includes(x) && a.indexOf(x) === i).slice(0, REACT_PINS_MAX);
	} catch {
		return [];
	}
}

function saveReactFavourites() {
	try {
		localStorage.setItem(STORAGE_REACT_FAVS_KEY, JSON.stringify(reactFavourites));
		localStorage.setItem(STORAGE_REACT_PINS_KEY, JSON.stringify(reactPins));
	} catch {}
}

// To the front: the list is ordered by last use. The cap drops the oldest
// UNSTARRED one - a favourite never falls off the end for being idle.
export function rememberReaction(emoji) {
	const one = normalizeReaction(emoji);
	if (!one) return false;
	const next = [one, ...reactFavourites.filter((x) => x !== one)];
	while (next.length > REACT_FAVS_MAX) {
		const i = next.findLastIndex((x) => !reactPins.includes(x));
		if (i < 0) break;
		next.splice(i, 1);
	}
	reactFavourites = next;
	saveReactFavourites();
	return true;
}

export function forgetReaction(emoji) {
	reactFavourites = reactFavourites.filter((x) => x !== emoji);
	reactPins = reactPins.filter((x) => x !== emoji);
	saveReactFavourites();
}

// star / unstar. False when all the favourite slots are taken.
export function toggleReactPin(emoji) {
	if (reactPins.includes(emoji)) reactPins = reactPins.filter((x) => x !== emoji);
	else if (reactPins.length >= REACT_PINS_MAX) return false;
	else reactPins = [...reactPins, emoji];
	saveReactFavourites();
	return true;
}

// the picker's order: favourites, then everything else, each by last use
export function reactListOrdered() {
	const pinned = reactFavourites.filter((x) => reactPins.includes(x));
	return { pinned, rest: reactFavourites.filter((x) => !reactPins.includes(x)) };
}

// Restored at boot and saved on change, because these ride an ephemeral kind and
// a reload would otherwise have nothing to re-fetch (see reactions.js). Debounced:
// a busy channel can produce a burst of these, and writing localStorage on every
// one of them is a lot of serialising to describe the same second.
let reactionSaveTimer = null;
export function scheduleSaveReactions() {
	clearTimeout(reactionSaveTimer);
	reactionSaveTimer = setTimeout(() => {
		try {
			const snap = reactions.snapshot();
			for (const id of Object.keys(snap.m)) if (isOffDisk(id)) delete snap.m[id]; // an ephemeral chat's
			localStorage.setItem(STORAGE_REACTIONS_KEY, JSON.stringify(snap));
		} catch {} // quota / private mode: the in-memory state still works this session
	}, 800);
}
try {
	reactions.restore(JSON.parse(localStorage.getItem(STORAGE_REACTIONS_KEY) || "null"));
} catch {}

// A reaction is ONE character - and any character will do. Not an emoji
// whitelist: "B", "?", "±" and 🐟 are all things somebody might reasonably want
// to stamp on a message, and a client deciding which of those counts as a real
// reaction is a client inventing a rule nobody asked for.
//
// "One character" means one GRAPHEME, not one code unit. 👨‍👩‍👧 is eleven code
// units and one thing on screen; "é" can be one or two depending on how it was
// typed. Intl.Segmenter is what actually knows the difference, so it does the
// counting and a code-point split covers the (very old) engines without it.
//
// The cap matters beyond tidiness: this is rendered inside a pill on every copy
// of the message, so a long "reaction" is a layout attack as much as an ugly one.
const REACTION_MAX_UNITS = 32; // bound the input BEFORE segmenting it

export function graphemes(str) {
	const s = String(str || "");
	if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
		return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].map((x) => x.segment);
	}
	return [...s]; // code points: splits some sequences, but never mid-surrogate
}

// The first grapheme of whatever was typed, or "" if there isn't exactly one
// thing there. Whitespace-only is nothing, and a reaction that is a space would
// render as an invisible pill nobody could tell apart from another.
export function normalizeReaction(str) {
	const s = String(str || "").trim();
	if (!s || s.length > REACTION_MAX_UNITS) return "";
	const parts = graphemes(s);
	return parts.length === 1 ? parts[0] : "";
}

// safe here: REACTION_MAX_UNITS above is initialised, so normalizeReaction works
reactFavourites = loadReactFavourites();
reactPins = loadReactPins();

// what arrives from other clients has to clear the same bar
export function isReactionEmoji(str) {
	return !!normalizeReaction(str) && normalizeReaction(str) === String(str || "").trim();
}
