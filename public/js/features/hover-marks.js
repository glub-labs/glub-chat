// What a mouse has instead of holding and swiping: point at a message and small marks
// appear at its corner. The face opens the row of reactions a long press does; the other,
// on a message in another language, translates it, and puts it back. On a touch screen
// these never show. They share SWIPE_LISTS in app.js with the gestures, so the two can
// never disagree about what a message is or what can be done to it.
//
// A message already in your language gets no translate mark. That is auto-translate's own
// check (detectForeign), run on the device and only for a line the mouse rests on.

import { detectForeign } from "../localtranslate.js";
import { preferredContentLanguage, t } from "../i18n/index.js";
import { translateAvailable } from "./translate.js";

const DWELL_MS = 90; // so a mouse crossing the page does not leave a trail of marks
const KNOWN_MAX = 500;
const known = new Map(); // "language, text" -> is it foreign

let lists = [];
let openReactions = null; // app.js: (target, row, x, y)
let bar = null; // holds the two marks
let face = null;
let mark = null; // translate
let at = null; // { spec, row, list, on } - the message the marks belong to, or will
let timer = 0;

async function isForeign(content) {
	const lang = preferredContentLanguage();
	const key = `${lang}\n${content}`;
	if (!known.has(key)) {
		let foreign = true;
		try {
			foreign = (await detectForeign(content, lang)).foreign;
		} catch {
			return true; // the detector did not load: offer it, rather than hide the feature
		}
		remember(key, foreign);
	}
	return known.get(key);
}
function remember(key, foreign) {
	known.set(key, foreign);
	if (known.size > KNOWN_MAX) known.delete(known.keys().next().value);
}

function hide() {
	clearTimeout(timer);
	at = null;
	if (bar) bar.hidden = true;
}

// Where it covers no words, if there is such a place: beside a bubble that leaves room
// (touching it, so the mouse can get there without leaving the message), else the row's
// right edge - on the last line of a chat message that wraps, which is the short one.
function place() {
	if (!at?.on) return;
	if (!at.row.isConnected) return hide();
	const r = at.row.getBoundingClientRect();
	const box = at.list.getBoundingClientRect();
	const w = bar.offsetWidth;
	const h = bar.offsetHeight;
	let left = Math.min(r.right, box.right) - w - 2;
	const after = r.right + w <= box.right;
	if (after) left = r.right;
	else if (r.left - w >= box.left) left = r.left - w;
	const oneLine = r.height < 30;
	let top = oneLine ? r.top + (r.height - h) / 2 : at.spec.markLast ? r.bottom - h + 4 : r.top;
	// your own note has [delete] in that corner: beside it, or at the foot of the note when
	// the line it is on has no room
	const del = at.row.querySelector(".noteDelete");
	if (del) {
		const d = del.getBoundingClientRect();
		const before = del.previousElementSibling?.getBoundingClientRect();
		if (!before || before.bottom <= d.top || before.right + w + 12 <= d.left) {
			left = d.left - w - 8;
			top = d.top + (d.height - h) / 2;
		} else {
			top = r.bottom - h;
		}
	}
	if (!r.width || top + h / 2 < box.top || top + h / 2 > box.bottom) return hide();
	// the face stays put when the slower translate mark joins it: that one goes on the open side
	bar.classList.toggle("after", after && !del);
	bar.style.top = `${top}px`;
	bar.style.left = `${left}px`;
}

function button(cls, inside, run) {
	const b = document.createElement("button");
	b.type = "button";
	b.className = `hoverMark ${cls}`;
	b.innerHTML = inside;
	b.addEventListener("click", run);
	bar.append(b);
	return b;
}
function build() {
	bar = document.createElement("span");
	bar.className = "hoverMarks";
	mark = button("translateMark", "文A", click);
	face = button(
		"reactMark",
		`<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7.6"/><path d="M6.600 12a4 4 0 0 0 6.800 0M7.500 7.600v.6M12.500 7.600v.6"/></svg>`,
		react,
	);
	document.body.append(bar);
}

async function show(mine) {
	if (!bar) build();
	const target = mine.spec.react?.(mine.row);
	face.hidden = !target;
	mark.hidden = true;
	if (target) {
		face.title = t("actions.react");
		face.setAttribute("aria-label", face.title);
		appear(mine);
	}
	const act = translateAvailable() ? mine.spec.act(mine.row) : null;
	if (!act || act.busy) return;
	// one already translated keeps its mark whatever the check thinks, to be put back
	if (!act.shown && !(await isForeign(act.content))) return;
	if (at !== mine || !mine.row.isConnected) return;
	const label = t(act.shown ? "actions.untranslate" : "actions.translate");
	mark.title = label;
	mark.setAttribute("aria-label", label);
	mark.classList.toggle("on", act.shown);
	mark.hidden = false;
	appear(mine);
}
function appear(mine) {
	bar.hidden = false;
	mine.on = true;
	place();
}

function react(e) {
	e.stopPropagation();
	const mine = at;
	const target = mine && mine.spec.react(mine.row);
	const r = face.getBoundingClientRect();
	hide();
	if (target) openReactions(target, mine.row, r.left + r.width / 2, r.top + r.height / 2);
}

async function click(e) {
	e.stopPropagation();
	const mine = at;
	const act = mine && mine.spec.act(mine.row);
	hide();
	if (!act) return;
	const key = `${preferredContentLanguage()}\n${act.content}`;
	// the translator looked and says it was yours all along: do not offer it again
	if ((await act.run()) === "same") remember(key, false);
	// The mouse is usually still on it, and may not move: offer the way back. On another
	// message by now, leave that one's marks be.
	if (at && at.row !== mine.row) return;
	hide();
	const under = [...document.querySelectorAll(":hover")].pop();
	if (under) point(under);
}

function point(target) {
	if (bar?.contains(target)) return;
	for (const spec of lists) {
		const list = spec.list();
		if (!list || !list.contains(target)) continue;
		const row = target.closest(spec.row);
		if (!row || !list.contains(row)) break;
		if (at?.row === row) return;
		hide();
		const mine = (at = { spec, row, list, on: false });
		timer = setTimeout(() => show(mine), DWELL_MS);
		return;
	}
	hide();
}

export function wireHoverMarks(swipeLists, onReact) {
	lists = swipeLists;
	openReactions = onReact;
	document.addEventListener("pointerover", (e) => {
		if (e.pointerType !== "mouse") return hide();
		if (e.buttons || !(e.target instanceof Element)) return; // dragging: selecting text
		point(e.target);
	});
	document.addEventListener("pointerdown", (e) => !bar?.contains(e.target) && hide(), true);
	document.documentElement.addEventListener("pointerleave", hide);
	// the log moves under a still mouse whenever somebody speaks: the marks go with their line
	document.addEventListener("scroll", place, { capture: true, passive: true });
	window.addEventListener("resize", hide);
}
