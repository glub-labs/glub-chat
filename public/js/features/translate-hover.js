// The mouse's way to translate: point at a message in another language and a small mark
// appears at its corner. Click translates, click again hides it. On a touch screen this
// never shows; there it is a swipe (see SWIPE_LISTS in app.js, which this shares, so the
// two can never disagree about what a message is or how to translate it).
//
// A message already in your language gets no mark. That is auto-translate's own check
// (detectForeign), run on the device and only for a line the mouse rests on.

import { detectForeign } from "../localtranslate.js";
import { preferredContentLanguage, t } from "../i18n/index.js";
import { translateAvailable } from "./translate.js";

const DWELL_MS = 90; // so a mouse crossing the page does not leave a trail of marks
const KNOWN_MAX = 500;
const known = new Map(); // "language, text" -> is it foreign

let lists = [];
let mark = null;
let at = null; // { spec, row, list, on } - the message the mark belongs to, or will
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
	if (mark) mark.hidden = true;
}

// Where it covers no words, if there is such a place: beside a bubble that leaves room
// (touching it, so the mouse can get there without leaving the message), else the row's
// right edge - on the last line of a chat message that wraps, which is the short one.
function place() {
	if (!at?.on) return;
	if (!at.row.isConnected) return hide();
	const r = at.row.getBoundingClientRect();
	const box = at.list.getBoundingClientRect();
	const w = mark.offsetWidth;
	const h = mark.offsetHeight;
	let left = Math.min(r.right, box.right) - w - 2;
	if (r.right + w <= box.right) left = r.right;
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
	mark.style.top = `${top}px`;
	mark.style.left = `${left}px`;
}

async function show(mine) {
	const act = translateAvailable() ? mine.spec.act(mine.row) : null;
	if (!act || act.busy) return;
	// one already translated keeps its mark whatever the check thinks, to be put back
	if (!act.shown && !(await isForeign(act.content))) return;
	if (at !== mine || !mine.row.isConnected) return;
	if (!mark) {
		mark = document.createElement("button");
		mark.type = "button";
		mark.className = "translateMark";
		mark.textContent = "文A";
		mark.addEventListener("click", click);
		document.body.append(mark);
	}
	const label = t(act.shown ? "actions.untranslate" : "actions.translate");
	mark.title = label;
	mark.setAttribute("aria-label", label);
	mark.classList.toggle("on", act.shown);
	mark.hidden = false;
	mine.on = true;
	place();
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
	// The mouse is usually still on it, and may not move: offer the way back.
	// (Pointed at while it was still working, a row is waiting in `at` with no mark.)
	if (at?.on) return;
	hide();
	const under = [...document.querySelectorAll(":hover")].pop();
	if (under) point(under);
}

function point(target) {
	if (mark && target === mark) return;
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

export function wireTranslateHover(swipeLists) {
	lists = swipeLists;
	document.addEventListener("pointerover", (e) => {
		if (e.pointerType !== "mouse") return hide();
		if (e.buttons || !(e.target instanceof Element)) return; // dragging: selecting text
		point(e.target);
	});
	document.addEventListener("pointerdown", (e) => e.target !== mark && hide(), true);
	document.documentElement.addEventListener("pointerleave", hide);
	// the log moves under a still mouse whenever somebody speaks: the mark goes with its line
	document.addEventListener("scroll", place, { capture: true, passive: true });
	window.addEventListener("resize", hide);
}
