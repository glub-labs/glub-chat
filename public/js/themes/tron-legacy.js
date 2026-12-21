// tron-legacy - behaviour (see the theme module contract at the top of js/themes.js):
// the grid floor and the light that runs on it, the trail along the top bar, and the
// trace that runs round a panel as it opens (all below).
//
// Mood, not the film: a lit grid in perspective and lines of light are a look of their
// own by now. No names, no marks, nothing lifted.

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const ME = "var(--tr-me)"; // your colour (css), so a line of yours reads as yours

// --- THE GRID FLOOR ------------------------------------------------------------------
//
// A lit floor in perspective under the bottom of the screen, running away to a glowing
// horizon (css: "the grid"). Its lines are drawn by css on one tilted plane; this only
// mounts the plane and sends light down it.
//
// Every live line sends a CYCLE: a streak of light down one of the floor's long lines,
// out of the horizon towards you - others' in the grid's blue, yours in your own
// colour. The perspective does the rest: it starts small and slow at the horizon and
// rushes past at the front. A quiet room is a still grid; a busy one is all traffic.
// At most MAX_CYCLES at once, so a flood is busy, never a blur.

const CELL = 44; // px between the plane's lines - css draws the same (--tr-cell)
const MAX_CYCLES = 7;
let grid = null;
let plane = null;
let cycles = 0;

function mountGrid() {
	if (grid) return;
	grid = document.createElement("div");
	grid.id = "trGrid";
	grid.setAttribute("aria-hidden", "true");
	plane = document.createElement("div");
	plane.className = "trPlane";
	grid.appendChild(plane);
	document.body.prepend(grid);
}

function cycle(mine) {
	if (!plane || reducedMotion() || cycles >= MAX_CYCLES) return;
	const lines = Math.floor(plane.offsetWidth / CELL);
	if (!lines) return;
	const c = document.createElement("i");
	c.className = "trCycle";
	// on a line, never between two: the light rides the grid
	c.style.left = Math.floor(Math.random() * lines) * CELL + "px";
	if (mine) c.style.setProperty("--tr-c", ME);
	c.style.animationDuration = 1.6 + Math.random() * 0.8 + "s";
	cycles++;
	c.addEventListener(
		"animationend",
		() => {
			c.remove();
			cycles--;
		},
		{ once: true }
	);
	plane.appendChild(c);
}

// --- THE TRAIL ALONG THE TOP BAR ---------------------------------------------------
//
// The same news, nearer: a streak of light runs the length of the top bar's lit edge,
// from a random end. Gathered - at most one every TRAIL_GAP_MS - so a burst is a run of
// streaks, not a strobe.

const TRAIL_GAP_MS = 260;
let lastTrail = 0;

function trail(mine) {
	if (reducedMotion()) return;
	const now = performance.now();
	if (now - lastTrail < TRAIL_GAP_MS) return;
	lastTrail = now;
	const bar = document.getElementById("topbar");
	if (!bar) return;
	let lane = bar.querySelector(".trLane");
	if (!lane) {
		lane = document.createElement("span");
		lane.className = "trLane";
		lane.setAttribute("aria-hidden", "true");
		bar.appendChild(lane);
	}
	const t = document.createElement("i");
	t.className = "trTrail" + (Math.random() < 0.5 ? " back" : "");
	if (mine) t.style.setProperty("--tr-c", ME);
	t.addEventListener("animationend", () => t.remove(), { once: true });
	lane.appendChild(t);
}

// --- THE TRACE ROUND A PANEL ---------------------------------------------------------
//
// A panel opening is drawn rather than shown: once it has risen into place, a bright
// segment of light runs once round its edge and fades, as if the frame were being cut
// by it. An svg outline laid over the panel for the length of the run - nothing is
// added to the panel itself, so no theme-specific markup leaks into the shared panels.
//
// Watched per gate (each .gate is in the page from the start) for the moment it gains
// .show, rather than on the whole document: the feed changes classes constantly.

const SVGNS = "http://www.w3.org/2000/svg";
const PANEL = ".gateCard, .usersPanel, .notesPanel, .settingsPanel, .dmPanel";
const RISE_MS = 200; // the shared rise into place (style.css "cardIn")
const TRACE_MS = 700;
let watcher = null;

function trace(gate) {
	if (reducedMotion()) return;
	setTimeout(() => {
		if (!gate.classList.contains("show")) return;
		const panel = [...gate.querySelectorAll(PANEL)].find((p) => p.offsetWidth > 0);
		if (!panel) return;
		const r = panel.getBoundingClientRect();
		const svg = document.createElementNS(SVGNS, "svg");
		svg.setAttribute("class", "trTrace");
		svg.setAttribute("aria-hidden", "true");
		svg.style.left = r.left + "px";
		svg.style.top = r.top + "px";
		svg.setAttribute("width", r.width);
		svg.setAttribute("height", r.height);
		const rect = document.createElementNS(SVGNS, "rect");
		rect.setAttribute("x", 1);
		rect.setAttribute("y", 1);
		rect.setAttribute("width", Math.max(0, r.width - 2));
		rect.setAttribute("height", Math.max(0, r.height - 2));
		rect.setAttribute("pathLength", 100);
		svg.appendChild(rect);
		svg.addEventListener("animationend", (e) => e.target === svg && svg.remove());
		document.body.appendChild(svg);
	}, RISE_MS);
}

function watchGates() {
	watcher = new MutationObserver((records) => {
		for (const rec of records) {
			const g = rec.target;
			const was = (rec.oldValue || "").split(/\s+/).includes("show");
			if (!was && g.classList.contains("show")) trace(g);
		}
	});
	document.querySelectorAll(".gate").forEach((g) => watcher.observe(g, { attributes: true, attributeFilter: ["class"], attributeOldValue: true }));
}

export function enter() {
	mountGrid();
	watchGates();
}

export function on(event, detail) {
	if (event === "message") {
		cycle(detail.mine);
		trail(detail.mine);
	}
}

export function leave() {
	grid?.remove();
	grid = plane = null;
	cycles = 0;
	watcher?.disconnect();
	watcher = null;
	document.querySelectorAll(".trLane, .trTrace").forEach((e) => e.remove());
}
