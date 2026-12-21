// star-lord - behaviour (see the theme module contract at the top of js/themes.js):
// the starfield behind the feed, and the tape deck in the top bar (both below).
//
// Mood, not the film: a 70s space-opera haze and a mixtape are a look of their own.
// No names, no marks, no songs.

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// --- THE STARFIELD -------------------------------------------------------------------
//
// Three layers of stars drifting slowly right to left behind the feed, the near ones
// faster and brighter (parallax). Every live line is a JUMP: the field's speed kicks up
// and the stars stretch into streaks, then it eases back to the drift. A quiet room
// drifts; a busy one keeps jumping.
//
// On a canvas under everything (css: "the starfield"). Cheap by design: a quiet room
// runs at IDLE_FPS (the drift is slow - more frames would only cost battery), a jump
// at FULL_FPS while it lasts, nothing at all while the page is hidden
// (requestAnimationFrame stops on its own), and one still frame for a reader who asked
// for less motion.

const STARS = 140;
const DRIFT = 7; // px/s of the nearest layer at rest
const KICK = 380; // px/s added by one live line (others'); yours kick half as hard
const SPEED_MAX = 950;
const DECAY = 3.2; // per second: how fast a jump eases back to the drift
const IDLE_FPS = 15;
const FULL_FPS = 45;
const TINTS = ["#fff4e2", "#ffd9a0", "#ffe9c9", "#bfefff", "#ffb877"];
let canvas = null;
let g = null;
let stars = [];
let W = 0;
let H = 0;
let speed = 0; // jump speed above the drift
let raf = 0;
let last = 0;

function seed() {
	stars = Array.from({ length: STARS }, () => {
		const z = Math.random(); // 0 far .. 1 near
		return {
			x: Math.random() * W,
			y: Math.random() * H,
			z,
			r: 0.4 + z * 1.2,
			a: 0.25 + z * 0.65,
			c: TINTS[(Math.random() * TINTS.length) | 0],
		};
	});
}

function size() {
	if (!canvas) return;
	const dpr = Math.min(2, window.devicePixelRatio || 1);
	W = window.innerWidth;
	H = window.innerHeight;
	canvas.width = Math.round(W * dpr);
	canvas.height = Math.round(H * dpr);
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
	seed();
	draw(0);
}

function draw(dt) {
	g.clearRect(0, 0, W, H);
	const v = DRIFT + speed;
	g.lineCap = "round";
	for (const s of stars) {
		const vs = v * (0.25 + s.z * 0.75); // parallax: near layers move faster
		s.x -= vs * dt;
		if (s.x < -40) {
			s.x = W + Math.random() * 40;
			s.y = Math.random() * H;
		}
		// a streak as long as the distance it covers in a thirtieth of a second, a
		// little dimmer than the star at rest - it is behind the feed, not over it
		const len = Math.max(0, vs * 0.033 - 1);
		g.globalAlpha = len > 1 ? s.a * 0.6 : s.a;
		g.strokeStyle = g.fillStyle = s.c;
		if (len > 1) {
			g.lineWidth = s.r * 1.6;
			g.beginPath();
			g.moveTo(s.x, s.y);
			g.lineTo(s.x + len, s.y);
			g.stroke();
		} else {
			g.beginPath();
			g.arc(s.x, s.y, s.r, 0, Math.PI * 2);
			g.fill();
		}
	}
	g.globalAlpha = 1;
}

function frame(now) {
	raf = requestAnimationFrame(frame);
	const fps = speed > 4 ? FULL_FPS : IDLE_FPS;
	if (last && now - last < 1000 / fps - 2) return;
	const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
	last = now;
	speed *= Math.exp(-DECAY * dt);
	if (speed < 0.5) speed = 0;
	draw(dt);
	deck(dt);
}

function mountField() {
	if (canvas) return;
	canvas = document.createElement("canvas");
	canvas.id = "slStars";
	canvas.setAttribute("aria-hidden", "true");
	g = canvas.getContext("2d");
	document.body.prepend(canvas);
	size();
	window.addEventListener("resize", size);
	if (!reducedMotion()) raf = requestAnimationFrame(frame);
}

// --- THE TAPE DECK -------------------------------------------------------------------
//
// A little cassette window before the status in the top bar: two reels behind the
// glass, turning while the room talks. The reels run off the same jump speed as the
// stars - a line sets them spinning, and they coast down to a stop as the room goes
// quiet. The tape winds across too: each line moves a little from the left spool to the
// right (--sl-wind, 0..1), and when the side is full it flips back to the start.

const WIND_STEP = 0.012;
let deckEl = null;
let reels = [];
let turn = 0;
let wind = 0;

function mountDeck() {
	const bar = document.getElementById("topbar");
	const status = document.getElementById("status");
	if (!bar || !status || deckEl) return;
	deckEl = document.createElement("span");
	deckEl.className = "slDeck";
	deckEl.setAttribute("aria-hidden", "true"); // decoration: the pace is in the feed
	deckEl.innerHTML = '<i class="slReel"></i><i class="slReel"></i>';
	bar.insertBefore(deckEl, status);
	reels = [...deckEl.querySelectorAll(".slReel")];
	deckEl.style.setProperty("--sl-wind", "0");
}

function deck(dt) {
	if (!deckEl || !dt || speed <= 0) return;
	// reels at about a turn a second per 300 px/s of jump, counter-clockwise like a
	// tape playing
	turn = (turn - (speed / 300) * 360 * dt) % 360;
	for (const r of reels) r.style.transform = `rotate(${turn.toFixed(1)}deg)`;
}

export function enter() {
	mountField();
	mountDeck();
}

export function on(event, detail) {
	if (event !== "message") return;
	if (deckEl) {
		wind += WIND_STEP;
		if (wind > 1) wind = 0; // side B
		deckEl.style.setProperty("--sl-wind", wind.toFixed(3));
	}
	if (reducedMotion()) return;
	speed = Math.min(SPEED_MAX, speed + (detail.mine ? KICK / 2 : KICK));
}

export function leave() {
	cancelAnimationFrame(raf);
	raf = 0;
	last = 0;
	speed = 0;
	window.removeEventListener("resize", size);
	canvas?.remove();
	canvas = g = null;
	stars = [];
	deckEl?.remove();
	deckEl = null;
	reels = [];
}
