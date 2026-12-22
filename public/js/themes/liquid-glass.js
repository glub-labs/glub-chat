// liquid glass - behaviour (see the theme module contract at the top of js/themes.js):
// the backdrop that moves with the room, and sheets that drag down to close.
//
// SHEETS THAT DRAG DOWN TO CLOSE. Location notes, the inbox, a dm thread and the gallery
// are drawn as sheets in this theme (css/themes/liquid-glass.css, "sheets"); this is the
// gesture that goes with the shape. Press on the grab handle or the header, pull down,
// and the sheet follows the finger; let go far enough down - or flick - and it closes,
// otherwise it springs back.
//
// Closing is the panel's OWN close button, clicked: whatever that panel does on the way
// out (notes clears its cell, a dm thread marks itself read, the gallery returns to the
// composer that opened it) happens exactly as when the button is tapped. This module
// knows nothing about any of them - only which element is the sheet and which is its
// way out.

// THE LIQUID MOVES WITH THE ROOM. The light behind the glass (css: "the backdrop") is
// not on a loop: every live line nudges it a step along a slow wandering path - a
// little sway, a little turn, a breath of scale, each on its own period so the path
// never visibly repeats - and the css transition glides it there. A dead room is a
// still picture; a busy one drifts. Nothing moves for a reader who asked for less motion.
//
// Nudges are gathered and applied at most every FLOW_EVERY_MS, and a burst moves the
// light no further than FLOW_MAX: a flood of messages reads as a steady drift, never a
// lurch.
const FLOW_STEP = 0.012; // one line from somebody else, in turns of the path
const FLOW_STEP_MINE = 0.006;
const FLOW_MAX = 0.03; // the most one application may move
const FLOW_EVERY_MS = 2500;
let flow = 0; // where along the path the light sits
let flowOwed = 0; // nudges gathered since the last application
let flowTimer = 0;

function flowTransform(p) {
	const w = (k) => Math.sin(p * Math.PI * 2 * k);
	// all zero at p = 0: a fresh page starts where the css draws it, with nothing to glide
	return (
		`translate3d(${(7 * w(1)).toFixed(2)}%, ${(6 * w(0.77)).toFixed(2)}%, 0) ` +
		`rotate(${(18 * w(0.53)).toFixed(2)}deg) scale(${(1 + 0.04 * w(1.31)).toFixed(4)})`
	);
}

function nudge(mine) {
	if (reducedMotion()) return;
	flowOwed += mine ? FLOW_STEP_MINE : FLOW_STEP;
	if (flowTimer) return;
	flowTimer = setTimeout(() => {
		flowTimer = 0;
		flow += Math.min(FLOW_MAX, flowOwed);
		flowOwed = 0;
		document.documentElement.style.setProperty("--lg-flow", flowTransform(flow));
	}, FLOW_EVERY_MS);
}

const SHEETS = ["notesGate", "dmListGate", "dmGate", "galleryGate", "walletGate", "guildGate", "liveGate", "usersGate"];
const CLOSE_PX = 120; // pulled this far down, a release closes it
const FLICK = 0.6; // ...or released moving at least this fast (px/ms)
const SLOP = 6; // movement under this is still a tap

let drag = null; // { gate, panel, startY, lastY, lastT, v, moved }
let swallowClick = false;

const panelOf = (gate) => gate.querySelector(":scope > .notesPanel, :scope > .usersPanel, :scope > .dmPanel");
const closeOf = (gate) => gate.querySelector('.usersHeader [id$="Close"]');
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function onDown(e) {
	if (drag || (e.pointerType === "mouse" && e.button !== 0)) return;
	if (document.documentElement.classList.contains("desk")) return; // a tile is not a sheet: nowhere to drag it
	const gate = e.target.closest?.(".gate.show");
	if (!gate || !SHEETS.includes(gate.id)) return;
	const panel = panelOf(gate);
	if (!panel || !panel.contains(e.target)) return;
	if (e.target.closest("input, textarea, select, [contenteditable]")) return;
	// only from the grip or the header - the two parts of a sheet that never scroll
	// (touch-action: none in the css), so the browser does not claim the pull itself
	if (!e.target.closest(".lgGrip, .usersHeader")) return;
	drag = { gate, panel, startY: e.clientY, lastY: e.clientY, lastT: e.timeStamp, v: 0, moved: false, id: e.pointerId };
}

function onMove(e) {
	if (!drag || e.pointerId !== drag.id) return;
	const dy = e.clientY - drag.startY;
	if (!drag.moved) {
		if (Math.abs(dy) < SLOP) return;
		if (dy < 0) {
			drag = null; // an upward pull is not a close; let it be
			return;
		}
		drag.moved = true;
		drag.panel.classList.add("lgSheetDragging");
		drag.panel.style.animation = "none"; // stop a rise still in progress
		drag.panel.style.transition = "none";
	}
	const dt = Math.max(1, e.timeStamp - drag.lastT);
	drag.v = (e.clientY - drag.lastY) / dt;
	drag.lastY = e.clientY;
	drag.lastT = e.timeStamp;
	// above its resting place it only gives a little, like pulling glass against a stop
	const y = dy > 0 ? dy : dy / 4;
	drag.panel.style.transform = `translateY(${y}px)`;
	const h = drag.panel.offsetHeight || 1;
	drag.gate.style.backgroundColor = `color-mix(in srgb, var(--bg) ${Math.round(40 * (1 - Math.min(1, Math.max(0, y) / h)))}%, transparent)`;
}

function settle(d, closing) {
	const { gate, panel } = d;
	panel.classList.remove("lgSheetDragging");
	const ms = reducedMotion() ? 0 : closing ? 220 : 380;
	panel.style.transition = ms ? `transform ${ms}ms ${closing ? "ease-in" : "cubic-bezier(0.3, 1.5, 0.45, 1)"}` : "none";
	panel.style.transform = closing ? "translateY(100%)" : "";
	gate.style.backgroundColor = closing ? "transparent" : "";
	const done = () => {
		if (closing) closeOf(gate)?.click();
		// back to the stylesheet's own state for next time it opens
		panel.style.transition = "";
		panel.style.transform = "";
		panel.style.animation = "";
		gate.style.backgroundColor = "";
	};
	if (ms) setTimeout(done, ms);
	else done();
}

function onUp(e) {
	if (!drag || e.pointerId !== drag.id) return;
	const d = drag;
	drag = null;
	if (!d.moved) return; // a tap: leave it to whatever was tapped
	swallowClick = true; // the click that follows a drag is not a tap on the header
	setTimeout(() => (swallowClick = false), 0);
	const dy = e.clientY - d.startY;
	settle(d, e.type === "pointerup" && (dy > CLOSE_PX || (d.v > FLICK && dy > SLOP * 3)));
}

function onClick(e) {
	if (!swallowClick) return;
	swallowClick = false;
	e.stopPropagation();
	e.preventDefault();
}

// the grip at the top of each sheet (drawn by the theme's css as the handle)
function addGrips() {
	for (const id of SHEETS) {
		const gate = document.getElementById(id);
		const panel = gate && panelOf(gate);
		if (!panel || panel.querySelector(":scope > .lgGrip")) continue;
		const grip = document.createElement("div");
		grip.className = "lgGrip";
		grip.setAttribute("aria-hidden", "true");
		panel.prepend(grip);
	}
}

export function on(event, detail) {
	if (event === "message") nudge(detail.mine);
}

// --- the wallet's words ---------------------------------------------------------------
//
// The wallet labels its actions the terminal way, "[PAY]", "[RECEIVE]". Glass draws
// them as capsule buttons, where the brackets read as a typo, so each button gets its
// label without them in data-lg-label (the css shows that instead). The text itself is
// left alone - the i18n layer owns it and a screen reader still reads it - and the
// copy is kept in step when the i18n layer rewrites the text.
let walletWatch = null;

function relabel() {
	for (const b of document.querySelectorAll(".walletBtn")) {
		const bare = b.textContent.trim().replace(/^\[\s*(.*?)\s*\]$/, "$1").toLowerCase();
		if (b.dataset.lgLabel !== bare) b.dataset.lgLabel = bare;
	}
}

function watchWallet() {
	const wallet = document.getElementById("walletGate");
	if (!wallet || walletWatch) return;
	relabel();
	walletWatch = new MutationObserver(relabel);
	walletWatch.observe(wallet, { subtree: true, childList: true, characterData: true });
}

export function enter() {
	addGrips();
	watchWallet();
	document.addEventListener("pointerdown", onDown, true);
	document.addEventListener("pointermove", onMove, true);
	document.addEventListener("pointerup", onUp, true);
	document.addEventListener("pointercancel", onUp, true);
	document.addEventListener("click", onClick, true);
}

export function leave() {
	clearTimeout(flowTimer);
	flowTimer = 0;
	flowOwed = 0;
	document.documentElement.style.removeProperty("--lg-flow");
	document.querySelectorAll(".lgGrip").forEach((g) => g.remove());
	walletWatch?.disconnect();
	walletWatch = null;
	document.querySelectorAll(".walletBtn[data-lg-label]").forEach((b) => delete b.dataset.lgLabel);
	document.removeEventListener("pointerdown", onDown, true);
	document.removeEventListener("pointermove", onMove, true);
	document.removeEventListener("pointerup", onUp, true);
	document.removeEventListener("pointercancel", onUp, true);
	document.removeEventListener("click", onClick, true);
	if (drag) {
		drag.panel.classList.remove("lgSheetDragging");
		drag.panel.style.transition = drag.panel.style.transform = drag.panel.style.animation = "";
		drag.gate.style.backgroundColor = "";
		drag = null;
	}
}
