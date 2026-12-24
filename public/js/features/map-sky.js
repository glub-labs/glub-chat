// What passes over the stream's globe now and then (see map-tour.js): a satellite that
// goes round it, broadcasting, shooting stars, and a rocket for a zap, which becomes a
// satellite with the sender's name on it.
//
// Drawn on a canvas of its own over the map's, which is only awake while there is
// something up. Everything is in parts of the globe's radius or the frame's height, so it
// is the same picture at any size.

const TAU = Math.PI * 2;

const ORBIT_MS = 15_000; // once round
const ORBITS = 2.5; // in from one side, out at the other
// How open the orbit looks from here. Negative is seen from below, so its near side goes
// over the north: that is where most people are for the rings to reach.
const ORBIT_FLAT = -0.3;
const ENTRY = 0.14; // the part of the flight spent coming in, and again leaving
const TRAIL_MS = 3600;
const TRAIL_STEPS = 60;
const RING_EVERY_MS = 1500;
const RING_MS = 3000;
const RING_REACH = 0.62; // of the globe's radius

const ROCKET_MS = 6000;
const PAD_MS = 1100; // of that, still on the ground
const ROCKET_FROM = Math.PI; // where in the orbit it lets go: out at the side, about to come round the front

const STAR_EVERY_MS = [5 * 60_000, 10 * 60_000];
const SHOWER_ODDS = 1 / 12; // ...and once in a while, many
const SHOWER = 16;

const between = ([lo, hi]) => lo + Math.random() * (hi - lo);

// `targets()` is the cells with somebody in them, which light up as a ring reaches them.
// `clear()` says whether the globe is home, with a sky round it.
export function createMapSky({ stage, map, colors, targets, clear }) {
	const canvas = document.createElement("canvas");
	canvas.className = "mapSky";
	canvas.setAttribute("aria-hidden", "true");
	stage.querySelector("canvas").after(canvas);
	const ctx = canvas.getContext("2d");
	let W = 0;
	let H = 0;
	let raf = 0;
	let sat = null;
	let rocket = null;
	let puffs = []; // its smoke, which outlasts it
	let stars = [];

	function fit() {
		const r = stage.getBoundingClientRect();
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		const w = Math.round(r.width * dpr);
		const h = Math.round(r.height * dpr);
		if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
		W = r.width;
		H = r.height;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	}

	function wake() {
		if (!raf) raf = requestAnimationFrame(frame);
	}

	function frame() {
		raf = 0;
		const now = performance.now();
		fit();
		ctx.clearRect(0, 0, W, H);
		const globe = map().globe();
		const c = colors();
		stars = stars.filter((s) => now < s.born + s.ms);
		behind(globe, () => stars.forEach((s) => now >= s.born && drawStar(s, now, c)));
		if (sat) {
			if (now - sat.t0 >= sat.orbits * ORBIT_MS) {
				sat.done();
				sat = null;
				ctx.clearRect(0, 0, W, H);
			} else drawSatellite(now, globe, c);
		}
		drawSmoke(now, c);
		if (rocket) drawRocket(now, globe, c);
		if (sat || rocket || puffs.length || stars.length) wake();
	}

	// draw with the globe's disc cut out: what is on its far side
	function behind(globe, paint) {
		ctx.save();
		ctx.beginPath();
		ctx.rect(0, 0, W, H);
		ctx.arc(globe.x, globe.y, globe.r, 0, TAU, true);
		ctx.clip("evenodd");
		paint();
		ctx.restore();
	}

	// --- the satellite ---------------------------------------------------------

	// where it is `t` ms into its flight; z > 0 is this side of the globe
	function where(t, globe, s = sat) {
		const p = t / (s.orbits * ORBIT_MS);
		const angle = Math.PI + (t / ORBIT_MS) * TAU;
		const edge = Math.max(0, 1 - Math.min(s.from ? 1 : p, 1 - p) / ENTRY);
		// wide enough to clear a logo in the middle, but inside the frame
		const a = Math.min(globe.r * 1.55, W * 0.44) * (1 + 1.5 * edge * edge);
		const x = a * Math.cos(angle) * s.dir;
		const y = a * Math.sin(angle) * ORBIT_FLAT;
		const cos = Math.cos(s.tilt);
		const sin = Math.sin(s.tilt);
		return { x: globe.x + x * cos - y * sin, y: globe.y + x * sin + y * cos, z: Math.sin(angle) };
	}

	function drawSatellite(now, globe, c) {
		const t = now - sat.t0;
		const at = where(t, globe);

		if (now - sat.rung >= RING_EVERY_MS) {
			sat.rung = now;
			sat.rings.push({ ...at, born: now, reached: 0 });
			sat.targets = targets();
		}
		sat.rings = sat.rings.filter((r) => now - r.born < RING_MS);

		const back = () => {
			for (const r of sat.rings) if (r.z <= 0) drawRing(r, now, globe, c);
			drawTrail(t, globe, c, false);
			if (at.z <= 0) drawNamed(at, now, c);
		};
		behind(globe, back);
		for (const r of sat.rings) {
			if (r.z <= 0) continue;
			drawRing(r, now, globe, c);
			reach(r, now, globe);
		}
		drawTrail(t, globe, c, true);
		if (at.z > 0) drawNamed(at, now, c);
	}

	function drawNamed(at, now, c) {
		drawCraft(at, now, c);
		if (!sat.label) return;
		const size = H * 0.034 * (1 + 0.15 * at.z);
		ctx.save();
		ctx.font = `700 ${size}px ui-monospace, monospace`;
		ctx.textAlign = "center";
		ctx.textBaseline = "top";
		const half = ctx.measureText(sat.label).width / 2 + W * 0.05;
		const x = Math.max(half, Math.min(W - half, at.x)); // all of the name, even out at the side
		ctx.lineJoin = "round";
		ctx.lineWidth = size * 0.28;
		ctx.strokeStyle = c.bg;
		ctx.strokeText(sat.label, x, at.y + H * 0.05);
		ctx.fillStyle = c.fg;
		ctx.fillText(sat.label, x, at.y + H * 0.05);
		ctx.restore();
	}

	const ringRadius = (r, now, globe) => {
		const p = (now - r.born) / RING_MS;
		return globe.r * RING_REACH * (1 - (1 - p) ** 1.7);
	};

	function drawRing(r, now, globe, c) {
		const left = 1 - (now - r.born) / RING_MS;
		ctx.globalAlpha = 0.95 * left ** 1.1;
		ctx.strokeStyle = c.accent;
		ctx.lineWidth = Math.max(1, H * 0.0045 * (0.5 + 0.5 * left));
		ctx.beginPath();
		ctx.arc(r.x, r.y, ringRadius(r, now, globe), 0, TAU);
		ctx.stroke();
		ctx.globalAlpha = 1;
	}

	// the places a ring has just passed over answer it
	function reach(r, now, globe) {
		const radius = ringRadius(r, now, globe);
		for (const cell of sat.targets) {
			const p = map().at(cell);
			if (!p?.front) continue;
			const d = Math.hypot(p.x - r.x, p.y - r.y);
			if (d > r.reached && d <= radius) map().ping(cell);
		}
		r.reached = radius;
	}

	function drawTrail(t, globe, c, front) {
		ctx.strokeStyle = c.accent;
		ctx.lineCap = "round";
		const step = TRAIL_MS / TRAIL_STEPS;
		let from = where(t, globe);
		for (let i = 1; i <= TRAIL_STEPS && t - i * step >= sat.from; i++) {
			const to = where(t - i * step, globe);
			if (to.z > 0 === front) {
				const left = 1 - i / TRAIL_STEPS;
				ctx.globalAlpha = 0.85 * left ** 1.6;
				ctx.lineWidth = Math.max(0.8, H * 0.0045 * left);
				ctx.beginPath();
				ctx.moveTo(from.x, from.y);
				ctx.lineTo(to.x, to.y);
				ctx.stroke();
			}
			from = to;
		}
		ctx.globalAlpha = 1;
	}

	// a box with a dish on it and two panels, turning slowly; nearer is bigger
	function drawCraft(at, now, c) {
		const u = H * 0.0145 * (1 + 0.3 * at.z); // half the body's height
		const turn = Math.cos((now - sat.t0) / 2600); // the panels swing toward and away
		const span = 0.72 + 0.28 * Math.abs(turn);
		ctx.save();
		ctx.translate(at.x, at.y);
		ctx.rotate(sat.tilt + 0.22 * Math.sin((now - sat.t0) / 3100));
		ctx.lineJoin = "round";
		ctx.lineWidth = Math.max(1, u * 0.13);
		ctx.shadowColor = c.accent;
		ctx.shadowBlur = u * 1.1;

		for (const side of [-1, 1]) {
			const x0 = side * u * 1.35;
			const w = side * u * 3.3 * span;
			ctx.strokeStyle = c.fg;
			ctx.beginPath(); // the arm
			ctx.moveTo(side * u * 0.8, 0);
			ctx.lineTo(x0, 0);
			ctx.stroke();
			ctx.beginPath();
			ctx.rect(x0, -u * 0.78, w, u * 1.56);
			ctx.fillStyle = c.bg;
			ctx.fill();
			ctx.globalAlpha = 0.5;
			ctx.fillStyle = c.accent;
			ctx.fill();
			ctx.globalAlpha = 1;
			ctx.strokeStyle = c.accent;
			for (let i = 1; i < 4; i++) {
				ctx.moveTo(x0 + (w * i) / 4, -u * 0.78);
				ctx.lineTo(x0 + (w * i) / 4, u * 0.78);
			}
			ctx.moveTo(x0, 0);
			ctx.lineTo(x0 + w, 0);
			ctx.stroke();
		}

		ctx.strokeStyle = c.fg;
		ctx.fillStyle = c.bg;
		ctx.beginPath(); // the body
		ctx.rect(-u * 0.8, -u, u * 1.6, u * 2);
		ctx.fill();
		ctx.stroke();
		ctx.beginPath();
		ctx.moveTo(-u * 0.8, -u * 0.3);
		ctx.lineTo(u * 0.8, -u * 0.3);
		ctx.stroke();
		ctx.beginPath(); // the dish, and what it listens with
		ctx.moveTo(-u * 0.95, u * 2.05);
		ctx.quadraticCurveTo(0, u * 0.55, u * 0.95, u * 2.05);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
		ctx.beginPath();
		ctx.moveTo(0, u * 1.4);
		ctx.lineTo(0, u * 2.6);
		ctx.stroke();
		if ((now - sat.t0) % 1100 < 420) {
			ctx.fillStyle = c.accent;
			ctx.shadowBlur = u * 2.5;
			ctx.beginPath();
			ctx.arc(0, -u * 1.35, u * 0.3, 0, TAU);
			ctx.fill();
		}
		ctx.restore();
	}

	// resolves when it has gone
	function satellite() {
		if (sat) return sat.over;
		const now = performance.now();
		sat = {
			t0: now,
			from: 0,
			orbits: ORBITS,
			dir: Math.random() < 0.5 ? -1 : 1,
			tilt: (Math.random() < 0.5 ? -1 : 1) * (0.22 + Math.random() * 0.16),
			rung: now,
			rings: [],
			targets: [],
		};
		sat.over = new Promise((r) => (sat.done = r));
		wake();
		return sat.over;
	}

	// --- a rocket ----------------------------------------------------------------

	// Up off the globe's left shoulder, over into orbit, and there it is a satellite called
	// `label` for `laps` times round. (Left: the caption is on the right.) Resolves when
	// that has gone.
	function launch({ label, laps }) {
		const now = performance.now();
		rocket = { t0: now, sat: { dir: -1, tilt: 0.16 + Math.random() * 0.12, from: (ROCKET_FROM / TAU) * ORBIT_MS, orbits: ROCKET_FROM / TAU + laps, label, rings: [], targets: [] } };
		const over = new Promise((r) => (rocket.sat.done = r));
		rocket.sat.over = over;
		wake();
		return over;
	}

	// its way up: from standing on the ground to going the way the orbit goes
	function ascent(globe) {
		const s = rocket.sat;
		const to = where(s.from, globe, s);
		const on = where(s.from + 60, globe, s);
		const n = Math.hypot(on.x - to.x, on.y - to.y) || 1;
		const lean = 0.2;
		const out = { x: -Math.cos(lean), y: Math.sin(lean) };
		const p0 = { x: globe.x + out.x * globe.r * 0.9, y: globe.y + out.y * globe.r * 0.9 };
		const far = Math.hypot(to.x - p0.x, to.y - p0.y);
		const p1 = { x: p0.x + out.x * far * 0.6, y: p0.y + out.y * far * 0.6 };
		const p2 = { x: to.x - ((on.x - to.x) / n) * far * 0.6, y: to.y - ((on.y - to.y) / n) * far * 0.6 };
		return (u) => {
			const v = 1 - u;
			const mix = (k) => v * v * v * p0[k] + 3 * v * v * u * p1[k] + 3 * v * u * u * p2[k] + u * u * u * to[k];
			const way = (k) => v * v * (p1[k] - p0[k]) + 2 * v * u * (p2[k] - p1[k]) + u * u * (to[k] - p2[k]);
			return { x: mix("x"), y: mix("y"), a: Math.atan2(way("y"), way("x")) };
		};
	}

	function drawSmoke(now, c) {
		const size = H * 0.017;
		puffs = puffs.filter((q) => now - q.born < 2200);
		ctx.fillStyle = c.muted;
		for (const q of puffs) {
			const age = (now - q.born) / 2200;
			ctx.globalAlpha = 0.34 * (1 - age) ** 1.4;
			ctx.beginPath();
			ctx.arc(q.x + q.vx * age, q.y + q.vy * age, size * (0.45 + 1.5 * age), 0, TAU);
			ctx.fill();
		}
		ctx.globalAlpha = 1;
	}

	function drawRocket(now, globe, c) {
		const t = now - rocket.t0;
		if (t >= ROCKET_MS) {
			sat = Object.assign(rocket.sat, { t0: now - rocket.sat.from, rung: 0 }); // rings at once: it has arrived
			rocket = null;
			return;
		}
		const p = Math.max(0, (t - PAD_MS) / (ROCKET_MS - PAD_MS));
		const u = p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p); // heavy at first, easing into the orbit
		const at = ascent(globe)(u);
		const size = H * 0.017;
		const lit = Math.min(1, t / 500) * (p > 0.88 ? (1 - p) / 0.12 : 1);
		const dx = Math.cos(at.a);
		const dy = Math.sin(at.a);

		const last = puffs.at(-1);
		if (lit > 0.3 && (!last || now - last.born > 45)) {
			const j = () => (Math.random() - 0.5) * size;
			puffs.push({ born: now, x: at.x - dx * size * 3 + j(), y: at.y - dy * size * 3 + j(), vx: -dx * size * (p ? 0.4 : 1.6) + j(), vy: -dy * size * (p ? 0.4 : 1.6) + j() * 2 });
		}

		ctx.save();
		const shake = p ? 0 : size * 0.09 * lit;
		ctx.translate(at.x + (Math.random() - 0.5) * shake, at.y + (Math.random() - 0.5) * shake);
		ctx.rotate(at.a);
		ctx.lineJoin = "round";
		ctx.lineWidth = Math.max(1, size * 0.14);
		ctx.shadowColor = c.accent;
		ctx.shadowBlur = size * 1.2;
		if (lit > 0) {
			const long = size * (2.2 + Math.random() * 0.9) * lit;
			const g = ctx.createLinearGradient(-size * 1.6, 0, -size * 1.6 - long, 0);
			g.addColorStop(0, c.fg);
			g.addColorStop(0.35, c.accent);
			g.addColorStop(1, "transparent");
			ctx.fillStyle = g;
			ctx.beginPath();
			ctx.moveTo(-size * 1.6, -size * 0.45);
			ctx.quadraticCurveTo(-size * 2.2, -size * 0.6, -size * 1.6 - long, 0);
			ctx.quadraticCurveTo(-size * 2.2, size * 0.6, -size * 1.6, size * 0.45);
			ctx.fill();
		}
		ctx.strokeStyle = c.accent;
		for (const side of [-1, 1]) { // fins
			ctx.beginPath();
			ctx.moveTo(-size * 0.5, side * size * 0.65);
			ctx.lineTo(-size * 1.7, side * size * 1.35);
			ctx.lineTo(-size * 1.5, side * size * 0.55);
			ctx.closePath();
			ctx.fillStyle = c.bg;
			ctx.fill();
			ctx.globalAlpha = 0.6;
			ctx.fillStyle = c.accent;
			ctx.fill();
			ctx.globalAlpha = 1;
			ctx.stroke();
		}
		ctx.strokeStyle = c.fg;
		ctx.fillStyle = c.bg;
		ctx.beginPath(); // the body, nose first
		ctx.moveTo(size * 2.3, 0);
		ctx.quadraticCurveTo(size * 1.2, -size * 0.85, -size * 0.4, -size * 0.7);
		ctx.lineTo(-size * 1.6, -size * 0.5);
		ctx.lineTo(-size * 1.6, size * 0.5);
		ctx.lineTo(-size * 0.4, size * 0.7);
		ctx.quadraticCurveTo(size * 1.2, size * 0.85, size * 2.3, 0);
		ctx.fill();
		ctx.stroke();
		ctx.strokeStyle = c.accent;
		ctx.beginPath();
		ctx.arc(size * 0.55, 0, size * 0.27, 0, TAU);
		ctx.stroke();
		ctx.restore();
	}

	// --- shooting stars ----------------------------------------------------------

	// Down and outward past the globe's shoulder, through the corner beside it.
	function star(delay = 0) {
		const side = Math.random() < 0.5 ? -1 : 1;
		const slope = 0.5 + Math.random() * 0.45; // radians below level
		const len = H * between([0.4, 0.75]);
		stars.push({
			born: performance.now() + delay,
			ms: between([750, 1250]),
			x: W / 2 + side * W * between([0.2, 0.42]),
			y: H * between([-0.04, 0.3]),
			dx: side * Math.cos(slope) * len,
			dy: Math.sin(slope) * len,
			size: between([0.7, 1.25]),
		});
		wake();
	}

	function shower() {
		for (let i = 0; i < SHOWER; i++) star(Math.random() * 9000);
	}

	function drawStar(s, now, c) {
		const p = (now - s.born) / s.ms;
		const glow = Math.sin(Math.PI * Math.min(1, p * 1.02)) ** 0.7;
		const tail = Math.max(0, p - 0.38);
		const x = s.x + s.dx * p;
		const y = s.y + s.dy * p;
		const x0 = s.x + s.dx * tail;
		const y0 = s.y + s.dy * tail;
		const wide = H * 0.0065 * s.size;
		const g = ctx.createLinearGradient(x0, y0, x, y);
		g.addColorStop(0, "transparent");
		g.addColorStop(0.75, c.accent);
		g.addColorStop(1, c.fg);
		ctx.save();
		ctx.globalAlpha = glow;
		ctx.fillStyle = g;
		const n = Math.hypot(s.dx, s.dy);
		const nx = (-s.dy / n) * wide * 0.5;
		const ny = (s.dx / n) * wide * 0.5;
		ctx.beginPath(); // a streak that comes to a point behind
		ctx.moveTo(x0, y0);
		ctx.lineTo(x + nx, y + ny);
		ctx.lineTo(x - nx, y - ny);
		ctx.fill();
		ctx.fillStyle = c.fg;
		ctx.shadowColor = c.accent;
		ctx.shadowBlur = wide * 4;
		ctx.beginPath();
		ctx.arc(x, y, wide * 0.75, 0, TAU);
		ctx.fill();
		ctx.restore();
	}

	function watchStars() {
		setTimeout(() => {
			if (clear()) Math.random() < SHOWER_ODDS ? shower() : star();
			watchStars();
		}, between(STAR_EVERY_MS));
	}

	// a trip leaves the sky behind: whatever star was falling goes with it
	return { satellite, launch, star, shower, watchStars, clearStars: () => (stars = []) };
}
