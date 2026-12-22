// Plain text: escaping it for html, cutting it to length without splitting a character,
// and reading what kind of line it is.

import { EMOJI_SEQ_RE } from "../format.js";
import { MSG_CLIP_LINES } from "./limits.js";

export function escapeHtml(s) {
	return String(s).replace(
		/[&<>"']/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
	);
}

// the inverse of escapeHtml, for reading a url back out of already-escaped text
export function unescapeHtml(s) {
	return String(s).replace(
		/&(?:amp|lt|gt|quot|#39);/g,
		(e) => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" })[e]
	);
}

// The pieces a reader would call "characters". Intl.Segmenter gets the hard cases
// right - an emoji is one thing, a family emoji joined with ZWJ is one thing, a letter
// with a combining accent is one thing - and the fallback (code points) at least never
// splits a surrogate pair, which is the failure that actually shows on screen.
export function graphemesOf(str) {
	try {
		return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(str)].map((s) => s.segment);
	} catch {
		return [...str];
	}
}

// The longest prefix that fits in `maxUnits` UTF-16 units AND ends on a boundary a
// reader would recognise.
function sliceGraphemes(str, maxUnits) {
	if (maxUnits <= 0) return "";
	if (str.length <= maxUnits) return str;
	let out = "";
	for (const g of graphemesOf(str)) {
		if (out.length + g.length > maxUnits) break;
		out += g;
	}
	return out;
}

// Budgets stay in UTF-16 units, so every existing caller keeps the width it asked for.
// What changed is where the cut lands: `.slice()` measures in units and will happily
// cut an emoji in half, leaving a lone surrogate that renders as a replacement box.
// That was always latent for a name or a client tag carrying one; it stopped being
// hypothetical when /client made emoji a thing people are invited to type.
export function clipText(str, max) {
	if (!str) return "";
	return str.length > max ? sliceGraphemes(str, max - 3) + "..." : str;
}


export function clipWithEllipsis(str, max) {
	if (!str) return "";
	return str.length > max ? str.slice(0, max) + "..." : str;
}

// What a collapsed message shows: whichever budget bites first, characters or lines.
//
// Neither alone is enough. A character cap cannot bound a message made of thirty
// near-empty lines - it is under any sane character budget and still eats thirty
// lines of screen, which is the exact shape WALL_MAX_LINES exists to catch. A line
// cap cannot bound one enormous unbroken paragraph. So both, always.
export function clipForCollapse(str, maxChars) {
	const byChars = clipWithEllipsis(str, maxChars);
	const lines = byChars.split("\n");
	if (lines.length <= MSG_CLIP_LINES) return byChars;
	return lines.slice(0, MSG_CLIP_LINES).join("\n") + "...";
}

export function escapeRegExp(str) {
	return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// bitchat-style action/emote: "* did something *" (spaces required, like /me).
export function isActionMessage(text) {
	return /^\*\s+[\s\S]+?\s+\*$/.test(String(text || "").trim());
}

// --- emoji-only messages ---------------------------------------------------
// A message that is nothing but emoji renders large, the way most chat apps do it:
// at body size a lone reaction reads as a typographic accessory, at three or four
// times that it reads as the gesture it was meant to be. Purely a local render
// choice - the wire content is untouched, so native bitchat shows it as ever.
//
// Matching counts SEQUENCES rather than code points, because what a reader calls
// one emoji routinely isn't one: a flag is two regional indicators, a family is
// several pictographs joined by ZWJ, a skin tone is a modifier, and a keycap is a
// digit plus U+20E3. Counting code points would size "👨‍👩‍👧‍👦" as if it were four.
// Shared with format.js, which splits emoji out of colored runs on the same
// definition - two regexes for "one emoji" would eventually disagree.

// how many emoji the message is made of, or 0 if it isn't made only of emoji.
// Deliberately strict: every sequence is consumed and whatever is left must be
// whitespace, so "ok 👍" stays normal size. Anything else would blow up messages
// that merely CONTAIN an emoji, which is most of them.
function emojiOnlyCount(text) {
	const s = String(text || "").trim();
	if (!s) return 0;
	let n = 0;
	const rest = s.replace(EMOJI_SEQ_RE, () => {
		n++;
		return "";
	});
	return n > 0 && !/\S/.test(rest) ? n : 0;
}

// two sizes and a ceiling. One or two emoji are the reaction case and get the most
// room; up to eight still reads as a gesture at a smaller bump. Past that it's a
// wall, and scaling a wall just costs the reader their screen.
const EMOJI_BIG_MAX = 2;
const EMOJI_MED_MAX = 8;

export function emojiScaleClass(text) {
	const n = emojiOnlyCount(text);
	if (!n || n > EMOJI_MED_MAX) return "";
	return n <= EMOJI_BIG_MAX ? "emojiBig" : "emojiMed";
}

// a glub reply: a message whose content quotes the message it answers, in the
// form "> @user: quoted text\n\nreply body" (an optional leading "#geo " channel
// prefix is tolerated so replies from the old prototype still parse). native
// clients that don't know the format just show it as plain text. returns
// { targetUser, quotedText, body } or null.
//
// The blank line is OPTIONAL: bitchat 2.0 writes its quoted replies as
// "> @user: snippet\nbody" - one newline (MessageInteractionCodec.encodeReply) - and
// those have to read as replies too. We still SEND the blank line: bitchat trims the
// body, so ours read fine there, and older glub clients only understood that form.
const REPLY_RE = /^(?:#[a-z0-9]{1,12}\s+)?>\s+@?([^:\n]+):[ \t]*([^\n]*)\n(?:[ \t]*\n)?(?=[\s\S]*\S)([\s\S]+)$/i;
export function parseReplyMessage(text) {
	const raw = String(text || "").replace(/\r\n/g, "\n").trim();
	const m = raw.match(REPLY_RE);
	if (!m) return null;
	return { targetUser: String(m[1] || "").trim(), quotedText: String(m[2] || "").trim(), body: String(m[3] || "").trim() };
}
