// lumon-light - behaviour (see the theme module contract at the top of js/themes.js):
// the field of numbers behind the feed, and the sorting bins in the top bar (below).
//
// Mood, not the show: a calm field of digits on an office terminal and a row of tidy
// bins are a look of their own. No names, no marks, nothing lifted.

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// --- THE NUMBER FIELD ----------------------------------------------------------------
//
// A faint grid of digits behind the feed, each bobbing very gently on its own slow
// phase. Every live line STIRS a few of them: they swell, wobble, and settle back as a
// different digit - so a quiet room is a calm, breathing field and a busy one is full
// of numbers that will not sit still.
//
// On a canvas under everything (css: "the number field"). The bob is slow, so the
// field runs at CALM_FPS and only speeds up to STIR_FPS while something is stirring;
// nothing runs while the page is hidden, and a reader who asked for less motion gets
// one still field.

const CELL_W = 26;
const CELL_H = 30;
const STIR_CELLS = 5; // digits stirred by one line from somebody else
const STIR_MS = 1800;
const CALM_FPS = 10;
const STIR_FPS = 40;
let canvas = null;
let g = null;
let cells = [];
let cols = 0;
let W = 0;
let H = 0;
let raf = 0;
let last = 0;
let stirring = 0; // cells currently stirred
let ink = "#24424a";

const digit = () => String((Math.random() * 10) | 0);

function size() {
	if (!canvas) return;
	const dpr = Math.min(2, window.devicePixelRatio || 1);
	W = window.innerWidth;
	H = window.innerHeight;
	canvas.width = Math.round(W * dpr);
	canvas.height = Math.round(H * dpr);
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
	g.font = `500 14px ui-monospace, "SF Mono", Menlo, monospace`;
	g.textAlign = "center";
	g.textBaseline = "middle";
	cols = Math.ceil(W / CELL_W);
	const rows = Math.ceil(H / CELL_H);
	cells = [];
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			cells.push({ x: c * CELL_W + CELL_W / 2, y: r * CELL_H + CELL_H / 2, d: digit(), ph: Math.random() * Math.PI * 2, stir: 0 });
		}
	}
	stirring = 0;
	ink = getComputedStyle(document.documentElement).getPropertyValue("--fg").trim() || ink;
	draw(performance.now());
}

function draw(now) {
	g.clearRect(0, 0, W, H);
	g.fillStyle = ink;
	const t = now / 1000;
	const still = reducedMotion();
	for (const c of cells) {
		const bob = still ? 0 : Math.sin(t * 0.8 + c.ph) * 1.6;
		if (c.stir > 0) {
			const s = c.stir;
			const wob = Math.sin(t * 22 + c.ph) * 2.2 * s;
			g.globalAlpha = 0.06 + 0.26 * s;
			g.save();
			g.translate(c.x + wob, c.y + bob);
			g.scale(1 + 0.6 * s, 1 + 0.6 * s);
			g.fillText(c.d, 0, 0);
			g.restore();
		} else {
			g.globalAlpha = 0.06;
			g.fillText(c.d, c.x, c.y + bob);
		}
	}
	g.globalAlpha = 1;
}

function frame(now) {
	raf = requestAnimationFrame(frame);
	const fps = stirring ? STIR_FPS : CALM_FPS;
	if (last && now - last < 1000 / fps - 2) return;
	const dt = last ? Math.min(0.2, now - last) : 0;
	last = now;
	if (stirring && dt) {
		for (const c of cells) {
			if (c.stir <= 0) continue;
			c.stir -= dt / STIR_MS;
			if (c.stir <= 0) {
				c.stir = 0;
				c.d = digit(); // it settles as something else
				stirring--;
			}
		}
	}
	draw(now);
}

function stir(n) {
	if (!cells.length || reducedMotion()) return;
	for (let i = 0; i < n; i++) {
		// near the middle more often than the edges: a cluster, not confetti
		const col = Math.min(cols - 1, Math.max(0, Math.round(cols / 2 + (Math.random() + Math.random() - 1) * cols * 0.6)));
		const row = (Math.random() * (cells.length / cols)) | 0;
		const c = cells[row * cols + col];
		if (!c) continue;
		if (c.stir <= 0) stirring++;
		c.stir = 1;
	}
}

function mountField() {
	if (canvas) return;
	canvas = document.createElement("canvas");
	canvas.id = "lmField";
	canvas.setAttribute("aria-hidden", "true");
	g = canvas.getContext("2d");
	document.body.prepend(canvas);
	size();
	window.addEventListener("resize", size);
	if (!reducedMotion()) raf = requestAnimationFrame(frame);
}

// --- THE SORTING BINS ----------------------------------------------------------------
//
// Five small bins before the status in the top bar. Every live line is sorted into one
// of them and fills it a little (--fill, 0..1); a full bin closes its lid, and opens
// again empty. Purely a pleasant thing to watch: the bins are not a count of anything.

const BINS = 5;
let binsEl = null;

function mountBins() {
	const bar = document.getElementById("topbar");
	const status = document.getElementById("status");
	if (!bar || !status || binsEl) return;
	binsEl = document.createElement("span");
	binsEl.className = "lmBins";
	binsEl.setAttribute("aria-hidden", "true"); // decoration: the pace is in the feed
	binsEl.innerHTML = '<i class="lmBin"></i>'.repeat(BINS);
	bar.insertBefore(binsEl, status);
}

function sort(mine) {
	if (!binsEl) return;
	const bins = [...binsEl.children].filter((b) => !b.classList.contains("closing"));
	if (!bins.length) return;
	const bin = bins[(Math.random() * bins.length) | 0];
	const fill = Math.min(1, (Number(bin.style.getPropertyValue("--fill")) || 0) + (mine ? 0.12 : 0.2 + Math.random() * 0.14));
	bin.style.setProperty("--fill", fill.toFixed(2));
	if (fill < 1) return;
	if (reducedMotion()) {
		bin.style.setProperty("--fill", "0");
		return;
	}
	bin.classList.add("closing");
	setTimeout(() => {
		bin.style.setProperty("--fill", "0");
		bin.classList.remove("closing");
	}, 900);
}

export function enter() {
	mountField();
	mountBins();
}

export function on(event, detail) {
	if (event !== "message") return;
	stir(detail.mine ? 2 : STIR_CELLS);
	sort(detail.mine);
}

export function leave() {
	cancelAnimationFrame(raf);
	raf = 0;
	last = 0;
	window.removeEventListener("resize", size);
	canvas?.remove();
	canvas = g = null;
	cells = [];
	stirring = 0;
	binsEl?.remove();
	binsEl = null;
}
