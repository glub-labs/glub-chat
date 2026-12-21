// matrix-neo - behaviour (see the theme module contract at the top of js/themes.js):
// the rain behind the feed, and lines that decode as they land (both below).
//
// Mood, not the film: a field of falling glyphs is a genre of its own by now, and
// nothing here is lifted from any one source - no logo, no names, no lines.

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// --- THE RAIN ------------------------------------------------------------------------
//
// Columns of glyphs falling behind the feed, on a canvas under everything (css: "the
// rain"). Kept dim by the canvas's own opacity, so the feed always reads over it.
//
// It falls at the ROOM'S PACE: every live line adds energy, the energy halves every
// HALF_LIFE_MS, and the energy sets how many columns are running and how fast. A quiet
// room is a slow, sparse drizzle; a busy one pours. Same smoothing as fallout's rad
// meter, so a single message is a ripple, not a downpour.
//
// Drawn explicitly every frame - each column's trail repainted at falling brightness
// over a cleared canvas - rather than by fading the last frame with a translucent fill:
// that trick never quite reaches black (8-bit rounding leaves a grey smear behind every
// trail), and this theme's black is a true black that an oled switches off.
//
// Frame rate is capped (FPS): the rain is texture, and a phone's battery is worth more
// than a smoother drizzle. Nothing runs while the page is hidden (requestAnimationFrame
// stops on its own), and for a reader who asked for less motion it is one still frame.

const GLYPHS = "ｦｱｳｴｵｶｷｹｺｻｼｽｾｿﾀﾂﾃﾅﾆﾇﾈﾊﾋﾎﾏﾐﾑﾒﾓﾔﾕﾗﾘﾜ0123456789Z:.=*+-<>¦|";
const CELL = 16; // css px per glyph, both ways
const FPS = 24;
const HALF_LIFE_MS = 10000;
const ENERGY_FULL = 6; // this much energy is a full downpour
let canvas = null;
let g = null;
let cols = [];
let rows = 0;
let energy = 0;
let lastEnergyAt = 0;
let raf = 0;
let lastFrame = 0;
let head = "#d9fff0";
let trail = "#00ffa1";

const pick = () => GLYPHS[(Math.random() * GLYPHS.length) | 0];
// 0 (dead room) .. 1 (pouring)
const pace = () => Math.min(1, energy / ENERGY_FULL);

function spawn(c, fresh) {
	c.on = Math.random() < 0.28 + 0.6 * pace();
	// a fresh screen starts mid-rain (columns already part way down) rather than empty
	// and filling from the top; a respawn starts above the screen and falls into it
	c.y = fresh ? Math.random() * rows * 1.2 - rows * 0.2 : -Math.random() * rows * 0.6;
	c.speed = 3 + Math.random() * 5; // rows per second, before the room's pace
	c.len = 8 + ((Math.random() * 16) | 0);
}

function size() {
	if (!canvas) return;
	const dpr = Math.min(2, window.devicePixelRatio || 1);
	const w = window.innerWidth;
	const h = window.innerHeight;
	canvas.width = Math.round(w * dpr);
	canvas.height = Math.round(h * dpr);
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
	g.font = `${CELL - 2}px ui-monospace, "SF Mono", Menlo, monospace`;
	g.textAlign = "center";
	g.textBaseline = "top";
	rows = Math.ceil(h / CELL);
	const n = Math.ceil(w / CELL);
	cols = Array.from({ length: n }, (_, i) => {
		const c = cols[i] || { glyphs: Array.from({ length: rows + 30 }, pick) };
		if (c.glyphs.length < rows + 30) c.glyphs.push(...Array.from({ length: rows + 30 - c.glyphs.length }, pick));
		if (c.y === undefined) spawn(c, true);
		return c;
	});
	const css = getComputedStyle(document.documentElement);
	trail = css.getPropertyValue("--accent").trim() || trail;
	head = css.getPropertyValue("--selection-fg").trim() || head;
	draw(0);
}

function draw(dt) {
	g.clearRect(0, 0, canvas.width, canvas.height);
	const speedUp = 1 + 1.4 * pace();
	for (let x = 0; x < cols.length; x++) {
		const c = cols[x];
		if (dt) {
			c.y += c.speed * speedUp * dt;
			if (c.y - c.len > rows) spawn(c, false);
			// a few glyphs change under the rain as it passes - the column is alive
			if (Math.random() < 0.3) c.glyphs[(Math.random() * c.glyphs.length) | 0] = pick();
		}
		if (!c.on) continue;
		const top = Math.floor(c.y);
		for (let k = 0; k < c.len; k++) {
			const r = top - k;
			if (r < 0) break;
			if (r >= rows) continue;
			g.globalAlpha = k === 0 ? 1 : Math.pow(1 - k / c.len, 1.6) * 0.8;
			g.fillStyle = k === 0 ? head : trail;
			g.fillText(c.glyphs[r], x * CELL + CELL / 2, r * CELL);
		}
	}
	g.globalAlpha = 1;
}

function frame(now) {
	raf = requestAnimationFrame(frame);
	if (now - lastFrame < 1000 / FPS - 2) return;
	const dt = Math.min(0.1, (now - (lastFrame || now)) / 1000);
	lastFrame = now;
	if (energy > 0) {
		energy *= Math.pow(0.5, (now - lastEnergyAt) / HALF_LIFE_MS);
		lastEnergyAt = now;
		if (energy < 0.02) energy = 0;
	}
	draw(dt);
}

function mountRain() {
	if (canvas) return;
	canvas = document.createElement("canvas");
	canvas.id = "mxRain";
	canvas.setAttribute("aria-hidden", "true");
	g = canvas.getContext("2d");
	document.body.prepend(canvas);
	size();
	window.addEventListener("resize", size);
	if (!reducedMotion()) raf = requestAnimationFrame(frame);
}

function unmountRain() {
	cancelAnimationFrame(raf);
	raf = 0;
	lastFrame = 0;
	window.removeEventListener("resize", size);
	canvas?.remove();
	canvas = g = null;
	cols = [];
	energy = 0;
}

// --- DECODE-IN -------------------------------------------------------------------------
//
// A line arriving live resolves out of noise: its letters and digits start as random
// glyphs and lock into place one by one over DECODE_MS, roughly left to right with some
// scatter. Your own line sweeps in strictly left to right, as if typed.
//
// Only ASCII letters and digits are scrambled, and only with ASCII glyphs: in the
// monospace face those are all one width, so the line never shifts while it decodes.
// Everything else - spaces, punctuation, emoji, other scripts - is simply there.
//
// The DOM is the line's own text nodes, rewritten in place and put back exactly at the
// end; nothing is wrapped or added. Lines that land in a burst past MAX_LIVE decoding at
// once just appear, so a flood costs nothing extra.

const DECODE_MS = 380;
const MAX_LIVE = 6;
const NOISE = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
const SCRAMBLE = /[A-Za-z0-9]/;
const decoding = new Set();

function decode(el, mine) {
	if (reducedMotion() || decoding.size >= MAX_LIVE) return;
	const nodes = [];
	const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue.trim()) nodes.push(n);
	const parts = nodes.map((n) => ({ n, orig: n.nodeValue, chars: Array.from(n.nodeValue) }));
	const total = parts.reduce((s, p) => s + p.chars.length, 0);
	if (!total) return;
	// when each character locks: spread across the first 70% of the run in reading
	// order, plus scatter over the rest (none for your own line - it types)
	let i = 0;
	for (const p of parts) {
		p.at = p.chars.map(() => {
			const order = i++ / total;
			return mine ? order * DECODE_MS : (order * 0.7 + Math.random() * 0.3) * DECODE_MS;
		});
	}
	const job = { parts };
	decoding.add(job);
	const start = performance.now();
	const step = (now) => {
		const t = now - start;
		if (t >= DECODE_MS) {
			for (const p of parts) p.n.nodeValue = p.orig;
			decoding.delete(job);
			return;
		}
		for (const p of parts) {
			let s = "";
			for (let k = 0; k < p.chars.length; k++) {
				const ch = p.chars[k];
				if (t >= p.at[k] || !SCRAMBLE.test(ch)) s += ch;
				else s += NOISE[(Math.random() * NOISE.length) | 0];
			}
			p.n.nodeValue = s;
		}
		job.raf = requestAnimationFrame(step);
	};
	job.raf = requestAnimationFrame(step);
}

function stopDecodes() {
	for (const job of decoding) {
		cancelAnimationFrame(job.raf);
		for (const p of job.parts) p.n.nodeValue = p.orig;
	}
	decoding.clear();
}

export function enter() {
	mountRain();
}

export function on(event, detail) {
	if (event === "message") {
		const now = performance.now();
		if (energy > 0) energy *= Math.pow(0.5, (now - lastEnergyAt) / HALF_LIFE_MS);
		lastEnergyAt = now;
		energy = Math.min(ENERGY_FULL * 1.5, energy + (detail.mine ? 0.5 : 1));
	}
	if (event === "line") decode(detail.el, detail.mine);
	if (event === "livetext") decode(detail.el, false); // the live banner's title, as it changes
}

export function leave() {
	unmountRain();
	stopDecodes();
}
