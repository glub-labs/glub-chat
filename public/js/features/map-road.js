// The stream's globe goes down like a sun, and there is a road under it (see map-tour.js):
// a straight highway through wireframe hills, taken faster and faster until it is not
// driving any more, and then up off it, with the globe rising back to where it was.
//
// Speed is exponential: every second is so many TIMES the last, which is what goes on
// feeling like acceleration. Nothing here is moved by the clock except through it - the
// road is a real distance, added up frame by frame.
//
// Lines at even spacing going by faster than the frame rate stand still, or run
// backwards. So a line is only drawn while it passes slowly enough to be followed, and as
// the speed climbs the close-set ones fade and leave ever wider ones; the rest of what
// says "fast" is smeared along the road, as a camera would.
//
// Lengths are in camera heights above the road; the screen's are in parts of its height.

const LAND_MS = 6500; // down onto the road
const CRUISE_MS = 165_000; // most of it: an easy, middling speed
const PICKUP_MS = 26_000; // ...of that, getting up to it
const RUSH_MS = 24_000;
const TOP_MS = 5000;
const CLIMB_MS = 7500;
const RUSH_AT = LAND_MS + CRUISE_MS;
const CLIMB_AT = RUSH_AT + RUSH_MS + TOP_MS;
export const ROAD_MS = CLIMB_AT + CLIMB_MS;

// how far up the exponent from V0 to V1 it cruises, and how much that breathes
const CRUISE = 0.25;
const SWELL = 0.045;
const SWELL_MS = 38_000;

const V0 = 3; // a second
const V1 = 700;
const SHUTTER = 1 / 40; // how long the camera's eye is open: the length of a smear

const HORIZON = 0.57;
const HORIZON_OFF = 1.12; // below the frame
const SUN = [0.27, 0.36]; // the globe's radius as the sun, at the start of the rush and the end
const SUN_UP = 0.3; // how far its middle stands over the horizon, in radii
const LENS = [0.95, 0.5]; // wider as it goes faster: the edges are what rushes
const HIGH = 45; // where the camera comes down from and goes up to

const ROAD = 1.15; // half its width
const DASH = 1.7;
const DASH_EVERY = 4.5;
const COLS = [ROAD, 1.7, 2.5, 3.5, 4.8, 6.4, 8.4, 10.8, 13.6, 17, 21, 26, 34, 46, 64, 90, 130];
const HILLS = [9, 26, 80, 260]; // how long, near to far
const HILL_MAX = 7;
const LEVELS = 11; // cross lines 1, 2, 4... apart
const ROWS = 40;
const STREAKS = 340;
const STREAK_FAR = 210;

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, p) => a + (b - a) * p;
const mixLog = (a, b, p) => a * (b / a) ** p;
const smooth = (p) => ((p = clamp(p)), p * p * p * (p * (p * 6 - 15) + 10));
const mod = (a, n) => ((a % n) + n) % n;

// the same "random" number for the same place, every frame
function hash(a, b) {
	const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
	return s - Math.floor(s);
}
function noise(a, z) {
	const i = Math.floor(z);
	const f = z - i;
	return mix(hash(a, i), hash(a, i + 1), f * f * (3 - 2 * f));
}

// how much of something `every` long can still be followed at speed v
const followed = (every, v, perSec = 7) => 1 - smooth((v / every / perSec - 0.7) / 1.1);

export function createMapRoad({ stage, map, colors }) {
	const globeCanvas = stage.querySelector("canvas");
	const canvas = document.createElement("canvas");
	canvas.className = "mapRoad";
	canvas.setAttribute("aria-hidden", "true");
	const ctx = canvas.getContext("2d");
	let W = 0;
	let H = 0;

	function fit() {
		const r = stage.getBoundingClientRect();
		const dpr = Math.min(1.5, window.devicePixelRatio || 1);
		const w = Math.round(r.width * dpr);
		const h = Math.round(r.height * dpr);
		if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
		W = r.width;
		H = r.height;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	}

	// how far up the exponent, over the cruise
	function cruising(t) {
		const on = Math.max(0, t - LAND_MS * 0.6);
		const swell = Math.sin((on / SWELL_MS) * Math.PI * 2) * smooth(on / PICKUP_MS) * SWELL;
		return CRUISE * smooth(on / PICKUP_MS) + swell;
	}

	// where everything is at `t`; `from` is how fast it was going when the rush began
	function at(t, from) {
		const rush = clamp((t - RUSH_AT) / RUSH_MS);
		// mostly straight, with its ends eased: an even climb of the exponent
		const fast = t < RUSH_AT ? cruising(t) : mix(from, 1, mix(rush, smooth(rush), 0.75));
		const land = smooth(t / LAND_MS);
		const climb = smooth((t - CLIMB_AT) / CLIMB_MS);
		const up = 1 - land + climb;
		return { t, fast, sun: { r: 0, y: 0 }, up, climb, land, v: mixLog(V0, V1, fast), high: mixLog(1, HIGH, up), horizon: mix(HORIZON, HORIZON_OFF, up) * H, lens: mix(...LENS, smooth(fast)) * H };
	}

	// the globe, as a sun going down and coming up. `home` is how it stood before.
	function placeGlobe(s, home) {
		const m = Math.min(W, H) * 0.42;
		const sun = mix(...SUN, s.fast) * H;
		const r = mixLog(sun, home.r, s.up);
		const y = mix(HORIZON * H - sun * SUN_UP, home.y, s.up);
		s.sun = { x: home.x, y, r };
		map().setCamera({ zoom: clamp(r / m, 1, home.zoom) }); // never bigger than its own canvas until it is home
		const g = map().globe();
		const k = r / g.r;
		const tx = home.x - g.x * k;
		const ty = y - g.y * k;
		globeCanvas.style.transformOrigin = "0 0";
		globeCanvas.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`;
		globeCanvas.style.clipPath = `inset(0 0 ${Math.max(0, H - (s.horizon - ty) / k)}px 0)`;
	}

	function draw(s, dist, c, streaks) {
		ctx.clearRect(0, 0, W, H);
		if (s.horizon > H * 1.1) return;
		const px = H / 720;
		const { v, high, lens } = s;
		const shake = smooth((s.fast - 0.55) / 0.45) * (1 - s.up) * 0.0016 * H;
		const jx = (noise(1, s.t * 0.017) - 0.5) * shake * 2;
		const jy = (noise(2, s.t * 0.019) - 0.5) * shake * 2;
		const cx = W / 2 + jx;
		const cy = s.horizon + jy;
		const sx = (x, z) => cx + (x * lens) / z;
		const sy = (y, z) => cy + ((high - y) * lens) / z;
		const near = 0.45 * high;
		const smear = v * SHUTTER;
		const heat = smooth((s.fast - 0.25) / 0.75);
		ctx.lineCap = "butt";
		ctx.lineJoin = "round";
		ctx.strokeStyle = ctx.fillStyle = c.accent;

		// a glow twice as wide under every line; shadowBlur would cost the frame rate
		const stroke = (alpha, width) => {
			if (alpha < 0.008) return;
			ctx.globalAlpha = alpha * 0.22;
			ctx.lineWidth = width * 4 * px;
			ctx.stroke();
			ctx.globalAlpha = alpha;
			ctx.lineWidth = width * px;
			ctx.stroke();
		};

		// --- the light along the horizon
		const glow = ctx.createLinearGradient(0, cy - 0.1 * H, 0, cy + 0.16 * H);
		glow.addColorStop(0, "transparent");
		glow.addColorStop(0.385, c.accent);
		glow.addColorStop(1, "transparent");
		ctx.fillStyle = glow;
		ctx.globalAlpha = mix(0.1, 0.24, heat);
		ctx.fillRect(0, cy - 0.1 * H, W, 0.26 * H);
		ctx.fillStyle = c.accent;

		// --- the sun's edge, lit, down to the horizon
		const lit = 1 - s.up;
		if (lit > 0.01) {
			const a = Math.asin(clamp((cy - s.sun.y) / s.sun.r, -1, 1));
			ctx.beginPath();
			ctx.arc(s.sun.x, s.sun.y, s.sun.r, Math.PI - a, a);
			stroke(lit * mix(0.45, 0.85, heat), 1.4);
			const halo = ctx.createRadialGradient(s.sun.x, s.sun.y, s.sun.r, s.sun.x, s.sun.y, s.sun.r * 1.45);
			halo.addColorStop(0, c.accent);
			halo.addColorStop(1, "transparent");
			ctx.save();
			ctx.beginPath();
			ctx.rect(0, 0, W, cy);
			ctx.arc(s.sun.x, s.sun.y, s.sun.r, 0, Math.PI * 2, true);
			ctx.clip("evenodd");
			ctx.globalAlpha = lit * mix(0.1, 0.26, heat);
			ctx.fillStyle = halo;
			ctx.fillRect(0, 0, W, cy);
			ctx.restore();
			ctx.fillStyle = c.accent;
		}

		// --- the hills
		const tall = HILLS.map((len) => followed(len, v, 2.5));
		const hill = (i, side, z) => {
			const x = COLS[i];
			const room = Math.min(HILL_MAX, Math.max(0, x - 2.6) ** 1.1 * 0.3);
			if (!room) return 0;
			let sum = 0;
			for (let k = 0; k < HILLS.length; k++) {
				const w = tall[k] * clamp(2 - z / (HILLS[k] * 4 * high)); // too fast or too far to make out: its average
				sum += w ? mix(0.5, noise(i * 7 + (side > 0 ? 3 : 90) + k * 31, (dist + z) / HILLS[k]), w) : 0.5;
			}
			// open country, then a canyon, then open again
			const land = tall[2] < 0.01 ? 0.8 : mix(0.8, 0.25 + 1.35 * noise(side + 50, (dist + z) / 330), tall[2]);
			return room * land * clamp((sum / HILLS.length - 0.28) * 2.1, 0.06, 1.2);
		};
		const cols = COLS.filter((x) => x < 30 || high > 1.6);
		const far = 260 * high;
		const zs = Array.from({ length: ROWS }, (_, i) => mixLog(near, far, i / (ROWS - 1)));
		// lines along the road, in lengths so the far end can fade
		const BANDS = 5;
		for (let b = 0; b < BANDS; b++) {
			const from = Math.floor((b * (ROWS - 1)) / BANDS);
			const to = Math.floor(((b + 1) * (ROWS - 1)) / BANDS);
			ctx.beginPath();
			for (const side of [-1, 1])
				for (let i = 1; i < cols.length; i++)
					for (let r = from; r <= to; r++) {
						const X = sx(side * cols[i], zs[r]);
						const Y = sy(hill(i, side, zs[r]), zs[r]);
						r === from ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y);
					}
			stroke([0.42, 0.42, 0.36, 0.24, 0.1][b], 1);
		}

		// --- lines across
		for (let k = 0; k < LEVELS; k++) {
			const every = 2 ** k;
			const seen = followed(every, v);
			if (seen < 0.01) continue;
			const reach = Math.min(far, every * 46);
			if (reach < near) continue;
			// each line belongs to the widest spacing it is part of
			const step = k === LEVELS - 1 ? every : every * 2;
			const first = k === LEVELS - 1 ? 0 : every;
			for (let z = mod(first - dist, step); z < reach; z += step) {
				if (z < near) continue;
				const fade = seen * (1 - z / reach) ** 1.5 * clamp((z / near - 1) * 2);
				const span = ((high * lens) / z ** 2) * Math.min(smear, z * 0.5) / px; // how far it smears, on screen
				const n = Math.min(5, Math.ceil(span / 5) || 1);
				ctx.beginPath();
				for (let j = 0; j < n; j++) {
					const zz = z + (Math.min(smear, z * 0.5) * j) / n;
					for (const side of [-1, 1])
						for (let i = 0; i < cols.length; i++) {
							const X = sx(side * cols[i], zz);
							const Y = sy(hill(i, side, zz), zz);
							i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
							if (X < -W || X > 2 * W) break;
						}
				}
				stroke((0.6 * fade) / n ** 0.8, 1);
			}
		}

		// --- the road: a dark strip, its edges, its dashes
		ctx.beginPath();
		for (const side of [-1, 1]) {
			ctx.moveTo(sx(side * ROAD, near), sy(0, near));
			ctx.lineTo(sx(side * ROAD, far * 4), sy(0, far * 4));
		}
		stroke(0.95, 2);
		const len = DASH + smear;
		const solid = smooth((len / DASH_EVERY - 0.75) / 0.5);
		const wide = 0.035;
		const strip = (z0, z1) => {
			ctx.moveTo(sx(-wide, z0), sy(0, z0));
			ctx.lineTo(sx(wide, z0), sy(0, z0));
			ctx.lineTo(sx(wide, z1), sy(0, z1));
			ctx.lineTo(sx(-wide, z1), sy(0, z1));
		};
		ctx.fillStyle = c.fg;
		if (solid < 1) {
			ctx.beginPath();
			for (let z = mod(-dist, DASH_EVERY) - DASH_EVERY; z < 90 * high; z += DASH_EVERY) if (z + len > near) strip(Math.max(near, z), Math.max(near, z + len));
			ctx.globalAlpha = 0.9 * (1 - solid) * mix(1, DASH / len, 0.6);
			ctx.fill();
		}
		if (solid > 0) {
			ctx.beginPath();
			strip(near, far);
			ctx.globalAlpha = 0.55 * solid;
			ctx.fill();
		}

		// --- what goes by: specks at first, then streaks
		const show = smooth((s.fast - 0.12) / 0.4) * (1 - s.climb * 0.6);
		if (show > 0) {
			const bright = [[], [], []];
			for (const p of streaks) {
				const z = mod(p.z - dist, STREAK_FAR);
				const lap = Math.floor((p.z - dist) / STREAK_FAR); // somewhere else each time round, or the eye finds the loop
				const side = hash(p.n, lap) < 0.5 ? -1 : 1;
				const low = p.n % 3 === 0; // a third of them on the ground, close in
				const x = side * (low ? 1.3 + hash(p.n + 0.3, lap) * 5 : 1.6 + hash(p.n + 0.3, lap) ** 1.6 * 26);
				const y = low ? 0 : hash(p.n + 0.6, lap) ** 1.5 * 13;
				const back = z + 0.12 + smear * 0.9;
				if (back < 0.5) continue;
				const f = Math.max(0.35, z);
				bright[z < 12 ? 2 : z < 50 ? 1 : 0].push([sx(x, f), sy(y, f), sx(x, back), sy(y, back)]);
			}
			ctx.strokeStyle = c.accent;
			bright.forEach((list, i) => {
				ctx.beginPath();
				for (const [x0, y0, x1, y1] of list) ctx.moveTo(x1, y1), ctx.lineTo(x0, y0);
				stroke(show * [0.25, 0.5, 0.75][i], [0.8, 1.2, 1.9][i]);
			});
			// the hottest of them, near the top of it
			ctx.strokeStyle = c.fg;
			ctx.beginPath();
			for (const [x0, y0, x1, y1] of bright[1]) ctx.moveTo(x1, y1), ctx.lineTo(x0, y0);
			stroke(show * heat * 0.4, 0.8);
		}
		ctx.globalAlpha = 1;
	}

	// Resolves when the globe is home again. `hurry()` turning true while it cruises is the
	// foot going down early: somebody is waiting for the sky.
	function drive(hurry = () => false) {
		stage.querySelector(".mapSky").after(canvas);
		const root = document.documentElement.classList;
		root.add("mapRoadOn");
		fit();
		const home = { ...map().globe(), zoom: map().view().zoom };
		const c = colors();
		const streaks = Array.from({ length: STREAKS }, (_, n) => ({ n, z: Math.random() * STREAK_FAR }));
		return new Promise((done) => {
			let t = 0;
			let dist = 0;
			let from = cruising(RUSH_AT);
			let last = performance.now();
			function frame(now) {
				const dt = clamp(now - last, 0, 100); // a hiccup is a hiccup, not a leap
				last = now;
				t += dt;
				if (t > LAND_MS && t < RUSH_AT && hurry()) {
					from = cruising(t);
					t = RUSH_AT;
				}
				if (t >= ROAD_MS) {
					map().setCamera({ zoom: home.zoom });
					for (const k of ["transform", "transformOrigin", "clipPath"]) globeCanvas.style[k] = "";
					canvas.remove();
					root.remove("mapRoadOn");
					return done();
				}
				fit();
				const s = at(t, from);
				dist += (s.v * dt) / 1000;
				placeGlobe(s, home);
				draw(s, dist, c, streaks);
				requestAnimationFrame(frame);
			}
			requestAnimationFrame(frame);
		});
	}

	return { drive };
}
