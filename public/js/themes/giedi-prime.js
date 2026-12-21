// giedi-prime - behaviour (see the theme module contract at the top of js/themes.js):
// the black sun behind the feed, and its corona answering the room (below).
//
// Mood, not the film: a dark disc in a white corona, in a world with no colour, is an
// image of its own. No names, no marks, nothing lifted.

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// THE BLACK SUN: a dark disc hanging in a harsh white corona, behind the feed, under a
// fine film grain (all drawn by css: "the black sun"). This mounts it and drives one
// number, --gp-flare (0..1): the room's pace. Every live line adds heat, the heat
// halves every HALF_LIFE_MS, and the corona flares and spreads with it - slowly, the
// css easing each change over seconds. A quiet room is a cold, still sun; a busy one
// burns. Same smoothing as the other themes' pace readings (fallout's rad meter,
// matrix-neo's rain). Held cold for a reader who asked for less motion.

const HALF_LIFE_MS = 14000;
const HEAT = 1; // one line from somebody else
const HEAT_MINE = 0.5;
const HEAT_FULL = 6; // this much heat is a full flare
const TICK_MS = 1000;
let sun = null;
let heat = 0;
let timer = 0;

function mountSun() {
	if (sun) return;
	sun = document.createElement("div");
	sun.id = "gpSun";
	sun.setAttribute("aria-hidden", "true");
	sun.innerHTML = '<i class="gpCorona"></i><i class="gpDisc"></i>';
	document.body.prepend(sun);
	draw();
}

function draw() {
	if (!sun) return;
	sun.style.setProperty("--gp-flare", Math.min(1, heat / HEAT_FULL).toFixed(3));
}

function tick() {
	heat *= Math.pow(0.5, TICK_MS / HALF_LIFE_MS);
	if (heat < 0.05) {
		heat = 0;
		clearInterval(timer);
		timer = 0;
	}
	draw();
}

export function enter() {
	mountSun();
}

export function on(event, detail) {
	if (event !== "message" || reducedMotion()) return;
	heat = Math.min(HEAT_FULL * 1.5, heat + (detail.mine ? HEAT_MINE : HEAT));
	draw();
	if (!timer) timer = setInterval(tick, TICK_MS);
}

export function leave() {
	clearInterval(timer);
	timer = 0;
	heat = 0;
	sun?.remove();
	sun = null;
}
