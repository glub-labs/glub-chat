// Judging a message by its shape: a wall of text, ascii art, a pile of links or of
// mentions.

import { escapeRegExp } from "./text.js";
import { MAX_LINK_PREVIEWS, extractUrls } from "./media-links.js";

// screen-wall heuristics: content that eats vertical space without saying much
// gets collapsed by default (never deleted - the more/less toggle reveals it).
// three shapes: tall multiline blocks, ascii art (long + mostly non-letters,
// like box-drawing/punctuation walls), and link dumps.
export const WALL_CLIP_LEN = 120; // how much of a collapsed wall stays visible
// Kept in step with MAX_MSG_LEN (15 lines ~= 600 characters at phone width), so a
// message cannot pass one cap and fail the other.
//
// This is lower than it was, and the tradeoff is known: at 10 everything the bot
// writes as a list - !help, !top, !news, !notes - arrived collapsed, which is why it
// went to 30. At 15 the longest of those (a full !news, ~25 lines) collapses again.
// It is a softer landing than it was, though, because collapsing no longer means
// "two of eight stories then a toggle" - it means six lines and a toggle, and the
// toggle is now doing enough work to be worth tapping.
const WALL_MAX_LINES = 15;
const WALL_MIN_ART_LEN = 80;
const WALL_MAX_LETTER_RATIO = 0.35; // below this share of letters/digits, it's art not prose
// A message carrying more links than we will ever draw cards for is a dump; one
// carrying fewer is a list, and now renders as a legible column of cards rather
// than the wall of naked urls this was written to hide. Matched to
// MAX_LINK_PREVIEWS so the two agree on where "list" stops.
export const WALL_MAX_LINKS = MAX_LINK_PREVIEWS;

// Drawing, or writing? Mostly-punctuation is how this codebase already tells ascii
// art from prose (see WALL_MAX_LETTER_RATIO above), and the gallery needs the same
// call for a different reason: a drawing has to be shown whole or it stops being the
// drawing, while writing only has to be legible from its first words.
export function looksLikeArt(text) {
	const str = String(text || "");
	if (str.length < 12) return false; // too short to tell, and it fits either way
	const letters = (str.match(/[\p{L}\p{N}]/gu) || []).length;
	return letters / str.length < WALL_MAX_LETTER_RATIO;
}

export function looksLikeWall(text) {
	const str = String(text || "");
	if (str.split("\n").length > WALL_MAX_LINES) return true;
	if (extractUrls(str).length > WALL_MAX_LINKS) return true;
	if (str.length >= WALL_MIN_ART_LEN) {
		const letters = (str.match(/[\p{L}\p{N}]/gu) || []).length;
		if (letters / str.length < WALL_MAX_LETTER_RATIO) return true;
	}
	return false;
}

// mention-bomb guard: a message @-ing half the channel shouldn't light up as a
// personal mention for everyone in it.
export const MENTION_BOMB_MAX = 5;

export function countMentions(text) {
	return (String(text || "").match(/@[\p{L}\p{N}_]/gu) || []).length;
}

// true if text @-mentions the current user: "@name" optionally followed by the
// "#xxxx" pubkey suffix, bounded so "@names" or "@nameother" don't false-match.
export function isMention(text, currentName) {
	const n = (currentName || "").trim();
	if (!n) return false;
	const pattern = new RegExp(
		`(^|[^a-z0-9_.-])@${escapeRegExp(n)}(?:#[a-z0-9]{4})?(?![a-z0-9_.-])`,
		"i"
	);
	return pattern.test(String(text || ""));
}
