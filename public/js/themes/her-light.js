// her-light - behaviour (see the theme module contract at the top of js/themes.js):
// the sunlit paper behind the feed, with its dust and its growing sprig (below).
//
// Mood, not the film and not anybody's artwork: warm light, grain and a line-drawn
// sprig are a look of their own. No names, no marks, nothing lifted.

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const SVG = "http://www.w3.org/2000/svg";

// --- THE ROOM'S WARMTH ---------------------------------------------------------------
//
// One number, the room's pace: every live line adds to it (yours a little less), and it
// halves every HALF_LIFE. It sets two custom properties on the backdrop and the CSS
// does the rest, with long transitions, so nothing here runs per frame:
//   --hr-warm (0..1)   how strong the sun is and how bright the dust
//   --hr-grow (0..1)   how far the sprig's stem has drawn out; leaves unfold as it
//                      passes them, and the flower opens at the tip
// A quiet room keeps a short sprig with one leaf; about FULL lines in quick
// succession bring it into flower, and it folds back slowly as the room goes quiet.

const HALF_LIFE = 75000;
const FULL = 8;
const BASE = 0.3; // the stem drawn at rest
const TICK = 2000;
const LEAVES = [0.16, 0.3, 0.44, 0.57, 0.7, 0.82]; // where along the stem
const STEM = "M196 0 C176 46 188 98 152 138 S96 198 104 262";
const MOTES = 7;

let root = null;
let sprig = null;
let leaves = [];
let energy = 0;
let at = 0;
let timer = 0;

function el(tag, attrs) {
	const n = document.createElementNS(SVG, tag);
	for (const k in attrs) n.setAttribute(k, attrs[k]);
	return n;
}

function buildSprig() {
	const svg = el("svg", { class: "hrSprig", viewBox: "0 0 220 300", "aria-hidden": "true" });
	const stem = el("path", { class: "hrStem", d: STEM, pathLength: "1" });
	svg.append(stem);
	document.getElementById("hrLight").append(svg); // measured in the page
	const len = stem.getTotalLength();
	leaves = LEAVES.map((f, i) => {
		const p = stem.getPointAtLength(len * f);
		const q = stem.getPointAtLength(Math.min(len, len * f + 1));
		const along = Math.atan2(q.y - p.y, q.x - p.x);
		const side = i % 2 ? 1 : -1;
		const a = along + side * 1.05; // out from the stem, leaning the way it grows
		const L = 30 - i * 2.4;
		const tx = p.x + Math.cos(a) * L;
		const ty = p.y + Math.sin(a) * L;
		const nx = -Math.sin(a) * L * 0.34;
		const ny = Math.cos(a) * L * 0.34;
		const mx = (p.x + tx) / 2;
		const my = (p.y + ty) / 2;
		const f2 = (n) => n.toFixed(1);
		const leaf = el("path", {
			class: "hrLeaf",
			d: `M${f2(p.x)} ${f2(p.y)} Q${f2(mx + nx)} ${f2(my + ny)} ${f2(tx)} ${f2(ty)} Q${f2(mx - nx)} ${f2(my - ny)} ${f2(p.x)} ${f2(p.y)} M${f2(p.x)} ${f2(p.y)} L${f2(mx + (tx - mx) * 0.7)} ${f2(my + (ty - my) * 0.7)}`,
			style: `--o:${f2(p.x)}px ${f2(p.y)}px`,
		});
		svg.insertBefore(leaf, stem);
		return { at: f, el: leaf };
	});
	// the flower at the tip: five rounded petals around a kraft heart
	for (let i = 0; i < 5; i++) {
		svg.append(el("ellipse", { class: "hrPetal", cx: "104", cy: "250", rx: "6.5", ry: "11", style: `--a:${i * 72 + 8}deg;--i:${i}` }));
	}
	svg.append(el("circle", { class: "hrHeart", cx: "104", cy: "262", r: "4" }));
	return svg;
}

function level(now = performance.now()) {
	if (at) energy *= Math.pow(0.5, (now - at) / HALF_LIFE);
	at = now;
	return Math.min(1, energy / FULL);
}

function apply() {
	if (!root) return;
	const warm = level();
	const grow = BASE + (1 - BASE) * warm;
	root.style.setProperty("--hr-warm", warm.toFixed(3));
	root.style.setProperty("--hr-grow", grow.toFixed(3));
	for (const l of leaves) l.el.classList.toggle("on", grow >= l.at + 0.04);
	sprig?.classList.toggle("bloom", grow >= 0.96);
	if (energy < 0.02) {
		energy = 0;
		clearInterval(timer);
		timer = 0;
	}
}

function wake() {
	if (!timer) timer = setInterval(() => !document.hidden && apply(), TICK);
}

function mount() {
	if (root) return;
	root = document.createElement("div");
	root.id = "hrLight";
	root.setAttribute("aria-hidden", "true");
	document.body.prepend(root);
	for (let i = 0; i < MOTES; i++) {
		const m = document.createElement("i");
		m.className = "hrMote";
		const r = Math.random;
		m.style.cssText = `left:${45 + r() * 55}%;top:${r() * 45}%;--s:${(2 + r() * 2.5).toFixed(1)}px;--d:${(18 + r() * 16).toFixed(1)}s;--w:${(-r() * 30).toFixed(1)}s;--dx:${(-40 - r() * 80).toFixed(0)}px;--dy:${(50 + r() * 90).toFixed(0)}px`;
		root.append(m);
	}
	sprig = buildSprig();
	apply();
}

export function enter() {
	mount();
}

export function on(event, detail) {
	if (event !== "message" || !root) return;
	level();
	energy += detail.mine ? 0.5 : 1;
	apply();
	wake();
}

export function leave() {
	clearInterval(timer);
	timer = 0;
	root?.remove();
	root = sprig = null;
	leaves = [];
	energy = 0;
	at = 0;
}
