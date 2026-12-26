// The chat line's own format (/format): the template, and drawing a line with it.

import { renderFormat } from "../format.js";
import { escapeHtml } from "./text.js";

// --- chat line format template (/format) -------------------------------------
// Your personal line template: "&"-coded decoration around {name}/{tag}/{msg}
// placeholders, e.g. "&b[cool]&f<{name}&7{tag}&f> &b» &g{msg}". It rides outbound
// chat as the `fmt` field of the `glub` tag, so other glub clients render your line
// while native bitchat keeps the clean plaintext `content`. Persisted, so your
// look survives reloads.
const STORAGE_FORMAT_KEY = "glub_format";
export const FMT_MAX = 200; // cap: a template is decoration, not a payload

// Normalize a template from ANY source (yours or a peer's). Newlines collapse to
// spaces so a template can't spam vertically, and an oversized one is rejected
// outright rather than truncated (a cut mid-code would render as literal junk).
export function sanitizeFormatTemplate(raw) {
	const s = String(raw || "").replace(/[\r\n\t]+/g, " ").trim();
	return s && s.length <= FMT_MAX ? s : "";
}

export function getFormatTemplate() {
	try {
		return sanitizeFormatTemplate(localStorage.getItem(STORAGE_FORMAT_KEY) || "");
	} catch {
		return "";
	}
}

export function setFormatTemplate(tpl) {
	try {
		if (tpl) localStorage.setItem(STORAGE_FORMAT_KEY, tpl);
		else localStorage.removeItem(STORAGE_FORMAT_KEY);
	} catch {}
}

// a template without an explicit {msg} still has to show the message - append it
// so "/format &l6ix" reads as "<bold 6ix> the message".
function normalizeFormatTemplate(tpl) {
	return tpl.includes("{msg}") ? tpl : `${tpl} {msg}`;
}

// render a template to html. The template itself goes through renderFormat (so
// its "&" codes style it and every literal run is escaped), THEN the placeholder
// tokens are swapped for pre-built safe html. Order matters: substituting first
// would let renderFormat escape the html we're inserting. The replacement pass is
// single-shot, so a message that itself contains "{name}" is never re-substituted.
// shown by a bare "/format", each rendered live so the codes are self-teaching:
// a decorated full line, a bold-name classic, and the bare-name shorthand (no
// {msg}, so it gets one appended).
export const FORMAT_EXAMPLES = [
	"&b[cool]&f<{name}&7{tag}&f> &b» &g{msg}",
	"&b&l<{name}> &r{msg}",
	"&l{name}&7{tag}&f: {msg}",
];

export function renderFormatLine(tpl, parts) {
	// spareEmoji:false - a template is a standing style you chose deliberately, so an
	// emoji you put IN it is meant to take the color and read as a silhouette. That's
	// the opposite call from a message, where the codes sit alongside what you're
	// saying and the emoji should stay itself. See renderFormat.
	const html = renderFormat(normalizeFormatTemplate(tpl), (s) => escapeHtml(s), { spareEmoji: false });
	// the name says that it is one: a flair that sets names in its own face (theatre's
	// script) finds .user in the default layout and .fmtName in every other
	const put = { ...parts, name: parts.name != null ? `<span class="fmtName">${parts.name}</span>` : null };
	return html.replace(/\{(name|tag|msg)\}/g, (m, key) => (put[key] != null ? put[key] : m));
}

// {tag} keeps its identity-anchor styling inside a template: .tag dims by opacity
// (not a fixed color), so the key suffix inherits whatever color is active at that
// point in the template and renders as a dimmer shade of it - the same hierarchy
// the default <@name#tag> layout has, without overriding the author's color choice.
export function formatTagHtml(tag) {
	return `<span class="tag">#${escapeHtml(tag)}</span>`;
}
