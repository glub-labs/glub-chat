// The moving flairs: shooting stars, lightning, rain, bubbles, the sonar, the tear and the
// surge, and the timers that decide which line on screen gets one.

import { bubblePopMarkup, glitchTearMarkup, lightningStrikeMarkup, plumeSurgeMarkup, rainGustMarkup, sonarBlipMarkup } from "../flair.js";
import { terminal } from "./dom.js";
import { getFlairFxEnabled } from "./look.js";

// --- "&k" obfuscated text animation --------------------------------------------
// Minecraft "magic text", ported from the prototype: mostly the real message,
// with a fraction of the glyphs flickering to random look-alikes each frame.
// A glyph only rotates within its own class - digit->digit, lower->lower,
// upper->upper, and punctuation stays punctuation while other symbols stay
// symbols (so a "." or ";" flickers to another small mark like ",:;!?", never to
// "@" or "#") - so the text keeps its shape and length while churning;
// whitespace and anything outside these classes (emoji, other unicode) are never
// swapped. The real characters live in the wire plaintext (copyable) and are
// stashed in data-obf-text so every frame rebuilds from them - only the display
// churns. One shared timer drives every on-screen .fmtObf run (the hook
// renderFormat leaves for us), across the terminal AND the notes sheet.
const OBF_BUCKETS = [
	"0123456789",
	"abcdefghijklmnopqrstuvwxyz",
	"ABCDEFGHIJKLMNOPQRSTUVWXYZ",
	".,;:!?'\"`", // small punctuation - its own bucket so "." / ";" only rotate among these
	"@#$%^&*()_+-=[]{}<>/\\|~", // the wider symbols
];
const OBF_INTERVAL_MS = 70;
const OBF_SWAP_RATE = 0.15; // per glyph, per frame: 15% flicker to an alternate, 85% stay real
function obfGlyph(ch) {
	for (const bucket of OBF_BUCKETS) if (bucket.includes(ch)) return bucket[(Math.random() * bucket.length) | 0];
	return ch; // whitespace / emoji / other unicode: left alone
}
// rebuild `real`, swapping each glyph to a same-class alternate with probability
// `rate` (rate 1 = fully garbled, used for the static reduced-motion frame).
function obfuscateText(real, rate) {
	let out = "";
	for (const ch of real) out += Math.random() < rate ? obfGlyph(ch) : ch;
	return out;
}
setInterval(() => {
	if (document.hidden) return; // don't churn while backgrounded
	// scan the whole document, not just the terminal: formatted notes live in the
	// notes sheet too (early-returns cheaply when nothing is obfuscated).
	const els = document.querySelectorAll(".fmtObf");
	if (!els.length) return;
	const still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	for (const el of els) {
		// capture the real text once (renderFormat rendered it in), reuse every frame
		if (el.dataset.obfText == null) el.dataset.obfText = el.textContent;
		if (still) {
			// reduced motion: a single static fully-garbled frame, then leave it (no flicker)
			if (!el.dataset.obfStatic) {
				el.textContent = obfuscateText(el.dataset.obfText, 1);
				el.dataset.obfStatic = "1";
			}
			continue;
		}
		el.textContent = obfuscateText(el.dataset.obfText, OBF_SWAP_RATE);
	}
}, OBF_INTERVAL_MS);

// --- shooting stars (the "stars" flair) --------------------------------------
// The twinkling is pure CSS, but a shooting star has to be RARE and unpredictable:
// a CSS loop would fire on a fixed beat and always trace the same path. So one
// shared ticker rolls the dice, picks a random on-screen stars line, and animates
// its .flairFx layer along a fresh trajectory. Only transform+opacity are touched,
// so the compositor owns the motion; the timer itself does nothing at all unless a
// flaired line is actually on screen.
const SHOOT_TICK_MS = 1500;
const SHOOT_CHANCE = 0.13; // per tick -> roughly one streak every ~12s on screen
function shootStar(el) {
	if (typeof el.animate !== "function") return; // no Web Animations: skip silently
	const row = el.parentElement;
	const w = Math.max(120, row ? row.clientWidth : 320);
	const h = Math.max(10, row ? row.clientHeight : 20);
	const angle = 8 + Math.random() * 16; // shallow downward streak
	const x0 = -70 + Math.random() * (w * 0.5 + 70);
	const y0 = -3 + Math.random() * (h + 2);
	const dist = w * (0.45 + Math.random() * 0.5);
	const drop = dist * Math.tan((angle * Math.PI) / 180) * 0.35;
	const rot = `rotate(${angle.toFixed(1)}deg)`;
	el.animate(
		[
			{ transform: `translate3d(${x0.toFixed(1)}px, ${y0.toFixed(1)}px, 0) ${rot}`, opacity: 0 },
			{ opacity: 0.95, offset: 0.2 },
			{ opacity: 0.85, offset: 0.7 },
			{ transform: `translate3d(${(x0 + dist).toFixed(1)}px, ${(y0 + drop).toFixed(1)}px, 0) ${rot}`, opacity: 0 },
		],
		{ duration: 420 + Math.random() * 280, easing: "cubic-bezier(.2,.65,.3,1)" },
	);
}
// a full strike: a freshly generated bolt plus the whiteout that sells it. The
// markup only exists for the ~200ms the strike lasts - built on demand, dropped on
// finish - and the flare itself is a double-tap so it reads as a real discharge
// rather than a fade. Rare on purpose: the storm's faint sheet flashes are the
// constant, and this is the one that makes you look up.
function lightningStrike(el) {
	if (typeof el.animate !== "function") return;
	const row = el.parentElement;
	if (!row) return;
	// appended, not assigned: the rain flair keeps its drops in this same layer, so
	// replacing its contents would empty the shower.
	el.insertAdjacentHTML("beforeend", lightningStrikeMarkup(row.clientWidth, row.clientHeight));
	const strike = el.lastElementChild;
	const anim = strike.animate(
		[
			{ opacity: 0 },
			{ opacity: 1, offset: 0.12 },
			{ opacity: 0.25, offset: 0.3 },
			{ opacity: 0.9, offset: 0.46 },
			{ opacity: 0.15, offset: 0.66 },
			{ opacity: 0 },
		],
		// long enough to register. Under ~200ms the double-tap flicker reads as a
		// single blink and half of it lands between two frames on a 60Hz panel, which
		// is most of why the effect felt like it wasn't firing at all.
		{ duration: 260 + Math.random() * 170, easing: "linear" },
	);
	anim.onfinish = () => strike.remove(); // leave nothing behind between strikes
	anim.oncancel = () => strike.remove();
}

// a squall sweeping the row. Unlike the lightning strike this must NOT clobber the
// fx layer's contents - rain's drops live there permanently - so the sheet is
// appended, driven, and removed on its own.
function rainGust(el) {
	if (typeof el.animate !== "function") return;
	const row = el.parentElement;
	if (!row) return;
	const w = Math.max(120, row.clientWidth);
	el.insertAdjacentHTML("beforeend", rainGustMarkup());
	const sheet = el.lastElementChild;
	const from = Math.random() < 0.5 ? -1 : 1; // enters from either side
	const anim = sheet.animate(
		[
			{ transform: `translate3d(${(-from * w * 0.7).toFixed(0)}px, 0, 0)`, opacity: 0 },
			{ opacity: 0.9, offset: 0.25 },
			{ opacity: 0.75, offset: 0.7 },
			{ transform: `translate3d(${(from * w * 0.9).toFixed(0)}px, 0, 0)`, opacity: 0 },
		],
		{ duration: 520 + Math.random() * 320, easing: "cubic-bezier(.3,.5,.4,1)" },
	);
	anim.onfinish = () => sheet.remove();
	anim.oncancel = () => sheet.remove();
}

// the plume surging: a dense blob swells out of the lit edge and thins away.
// Appended like the squall so it leaves the drifting puffs alone - it just gives
// them something much brighter to overlap for a moment, and `screen` blending turns
// that overlap into a blown-out highlight on its own.
function plumeSurge(el) {
	if (typeof el.animate !== "function") return;
	el.insertAdjacentHTML("beforeend", plumeSurgeMarkup());
	const billow = el.lastElementChild;
	const drift = 12 + Math.random() * 30; // always rightward - away from the light
	const anim = billow.animate(
		[
			{ transform: "scale(0.35)", opacity: 0 },
			{ opacity: 0.62, offset: 0.28 },
			{ opacity: 0.5, offset: 0.6 },
			{ transform: `translate3d(${drift.toFixed(0)}px, 0, 0) scale(1.75)`, opacity: 0 },
		],
		{ duration: 2200 + Math.random() * 1600, easing: "cubic-bezier(.25,.6,.35,1)" },
	);
	anim.onfinish = () => billow.remove();
	anim.oncancel = () => billow.remove();
}

// --- the bubble pop ------------------------------------------------------------
// A bubble reaching the surface and going. Rare, and one-shot for the same reason
// the shooting star is: a CSS loop pops on a fixed beat and always in the same
// place, and a burst you can predict is not a burst.
//
// Two animations on two elements, because a bubble that merely faded would read as
// one drifting off screen rather than as one bursting:
//   the bubble  swells hard and is gone - fast, because a film gives way at once
//   the ring    a hairline circle expanding out of where it was, gone almost
//               immediately after, and started slightly LATE so the eye reads it as
//               a consequence of the burst rather than as part of it
//
// Appended, not assigned: the bubbles live in this same layer permanently, and
// replacing its contents would empty the stream. Removed on finish, so between pops
// this leaves nothing behind at all.
const POP_CHANCE = 0.1; // per tick -> roughly one every 15s on screen
function bubblePop(el) {
	if (typeof el.animate !== "function") return;
	el.insertAdjacentHTML("beforeend", bubblePopMarkup());
	const pop = el.lastElementChild;
	const ring = pop.firstElementChild;
	const burst = 190 + Math.random() * 120;
	const anim = pop.animate(
		[
			{ scale: "0.9", opacity: 0 },
			{ scale: "1", opacity: 0.95, offset: 0.25 },
			{ scale: "1.45", opacity: 0 },
		],
		{ duration: burst, easing: "cubic-bezier(.3,.7,.4,1)" },
	);
	if (ring) {
		ring.animate(
			[
				{ scale: "0.5", opacity: 0 },
				{ opacity: 0.7, offset: 0.3 },
				{ scale: "2.6", opacity: 0 },
			],
			// starts as the bubble is giving way and outlasts it, which is what makes
			// the ring read as the burst's wake
			{ duration: burst + 240, delay: burst * 0.35, easing: "cubic-bezier(.15,.75,.3,1)" },
		);
	}
	// the ring is the longer of the two, so the wrapper is dropped on ITS clock -
	// removing on the bubble's would cut the wake off mid-expansion
	const done = () => pop.remove();
	const last = ring ? ring.getAnimations()[0] : anim;
	(last || anim).onfinish = done;
	(last || anim).oncancel = done;
}

// --- the sonar contact ---------------------------------------------------------
// Something out there, found by the sweep rather than merely drawn near it.
//
// A blip that simply appears is a notification. What makes it a contact is that the
// wavefront ARRIVES at it: the flash has to happen at the moment a ring's radius
// equals the contact's range, which means asking a live animation where it currently
// is rather than starting an effect whenever the ticker felt like it. Then it goes
// dark, the water is empty for the rest of the cycle, and the next ping finds it a
// little further along - so it reads as something moving, not as blips landing in
// random places.

// The ring's own clock, read out of its animation rather than from a copy of the
// keyframes kept over here. The stylesheet stays free to retune the ping's shape -
// how far into the cycle the travel ends, what the scale runs between - without this
// going quietly out of step with it, which is a failure that would look exactly like
// the contact "just not lining up" and would be very hard to trace.
//
// null when there is no clock to read: a row that went quiet cancels its animations,
// and a contact with nothing to be found by has to give up.
function ringClock(ring) {
	const anim = typeof ring.getAnimations === "function" ? ring.getAnimations()[0] : null;
	if (!anim || !anim.effect) return null;
	const t = anim.effect.getComputedTiming();
	const cycle = t.duration;
	if (!cycle || !isFinite(cycle) || t.progress == null) return null;
	// offsetWidth is the LAYOUT width, so it is the ring's radius at scale 1 with the
	// transform left out of it; getBoundingClientRect would hand back whatever it is
	// scaled to this instant, which is the thing being solved for.
	const base = ring.offsetWidth / 2;
	if (!base) return null;
	const scaleOf = (v) => {
		if (!v) return NaN;
		const s = String(v).match(/scale\(\s*([\d.]+)/);
		if (s) return parseFloat(s[1]);
		const m = String(v).match(/matrix\(\s*([-\d.]+)/);
		return m ? parseFloat(m[1]) : NaN;
	};
	const kf = anim.effect
		.getKeyframes()
		.map((k) => ({ o: k.offset, s: scaleOf(k.transform) }))
		.filter((k) => typeof k.o === "number" && !Number.isNaN(k.s));
	return {
		cycle,
		now: t.progress * cycle,
		base,
		// how far into a cycle this wavefront passes `radiusPx`, or null if it never
		// does. A phase rather than a countdown, because the interval between two
		// sweeps reaching two different radii is the difference of two of these - and
		// that interval is exactly how long the contact has to stay lit.
		phaseAt(radiusPx) {
			const want = radiusPx / base;
			for (let i = 1; i < kf.length; i++) {
				const a = kf[i - 1];
				const c = kf[i];
				if (c.s <= a.s) continue; // the flat, invisible rest after the ring has died
				if (want >= a.s && want <= c.s) return (a.o + ((want - a.s) / (c.s - a.s)) * (c.o - a.o)) * cycle;
			}
			return null;
		},
	};
}

// How long a contact is actually GONE between one sweep and the next finding it.
//
// This is the number the whole timing is built around, and it is small on purpose.
// The contact does not flash and vanish - it is struck by the wavefront and then sits
// decaying on the phosphor for very nearly the whole wait, going out only just before
// the next sweep gets back to it. So what you see is a light that dims almost to
// nothing, blinks out for about a second, and comes back a little further along.
//
// Everything else about the flash is derived: its length is the time until the sweep
// reaches wherever the contact will have moved to, less this.
const BLIP_DARK_MS = 1100;
// the pop is the contact REGISTERING, so it stays a fixed length however long the
// phosphor holds afterwards. Stretching it with the decay made the arrival sluggish.
const BLIP_POP_MS = 900;
const BLIP_MIN_HITS = 3;
const BLIP_MAX_HITS = 5;

function sonarBlip(fx) {
	if (typeof fx.animate !== "function") return;
	// one contact at a time per row. Without this the ticker starts a second sequence
	// on a row that is already tracking one, and two returns pinging out of step is
	// noise rather than a contact.
	if (fx.querySelector(".blip")) return;
	// The ring that LEADS the burst carries the timing - it is the first wavefront out
	// and so the first to touch the contact, and the other two sweep over it while it
	// is still lit.
	//
	// Which one that is has to be READ, not assumed. The burst leaves outermost-first,
	// so the leader is the last ring in document order, not the first: taking
	// querySelector(".ping") timed the contact against the TRAILING wavefront, and the
	// two ahead of it swept straight over it with nothing happening - measured at 45px
	// past the contact by the time the light finally came on. Picking by
	// animation-delay reads the actual stagger instead, so the stylesheet can reorder
	// or re-sign it without this quietly going back to the wrong ring. Most negative
	// delay = furthest into its cycle = outermost = first to arrive.
	const rings = [...fx.querySelectorAll(".ping")];
	if (!rings.length) return;
	const delayOf = (r) => parseFloat(getComputedStyle(r).animationDelay) || 0;
	const lead = rings.reduce((best, r) => (delayOf(r) < delayOf(best) ? r : best));
	const base = lead.offsetWidth / 2;
	if (!base) return;

	// inside the band a wavefront actually sweeps, and clear of both ends of it: at
	// the very edge a contact is found in the last instant of a ring's life, when
	// there is almost nothing left of the ring to find it with.
	let dx = (Math.random() < 0.5 ? -1 : 1) * base * (0.42 + Math.random() * 0.44);
	// the row is short, so range is almost all horizontal - a big vertical offset
	// would only put the contact outside the slot where it cannot be seen
	let dy = (Math.random() * 2 - 1) * 5;
	// ONE bearing for the whole contact, held across every hop. This is the difference
	// between something travelling and something twitching: a fresh random direction
	// each time averages out to staying put, however far each individual jump is. It
	// only ever changes when the contact reaches the edge of the swept band and turns.
	let vx = (Math.random() < 0.5 ? -1 : 1) * (12 + Math.random() * 10);
	const vy = (Math.random() * 2 - 1) * 3;
	const hits = BLIP_MIN_HITS + ((Math.random() * (BLIP_MAX_HITS - BLIP_MIN_HITS + 1)) | 0);

	// one hop along the bearing. Pure, because where the contact goes NEXT has to be
	// known before it is lit - the flash lasts until the sweep reaches that spot - and
	// it must not actually move until it has gone dark.
	const advance = (x, y, v) => {
		let nx = x + v + (Math.random() * 8 - 4);
		let ny = y + vy + (Math.random() * 3 - 1.5);
		let nv = v;
		// It has to stay inside the band a wavefront sweeps, or it would never be found
		// again and the sequence would end on a contact that looked like a bug rather
		// than like something leaving. But it TURNS at the edge rather than being pinned
		// to it: clamping the radius kept the bearing pointing at the wall, so every
		// later hop scaled straight back onto the same spot and the contact sat there
		// blinking instead of travelling. Reflecting the overshoot back inside and
		// reversing the bearing makes the edge a place it comes back from.
		const r = Math.hypot(nx, ny) || 1;
		const lo = base * 0.42;
		const hi = base * 0.86;
		if (r < lo || r > hi) {
			nv = -v;
			const bounced = r > hi ? hi - (r - hi) : lo + (lo - r);
			const k = Math.max(lo, Math.min(hi, bounced)) / r;
			nx *= k;
			ny *= k;
		}
		return { dx: nx, dy: ny, vx: nv };
	};

	fx.insertAdjacentHTML("beforeend", sonarBlipMarkup());
	const blip = fx.lastElementChild;
	const dot = blip.querySelector(".blipDot");
	const place = () => {
		blip.style.setProperty("--b-dx", `${dx.toFixed(1)}px`);
		blip.style.setProperty("--b-dy", `${dy.toFixed(1)}px`);
	};
	place();

	// `ms` is the whole time from being struck to going out. The rise is a fixed
	// duration rather than a fraction of it - a return registers as fast whether the
	// phosphor is going to hold it for four seconds or twelve - and everything after
	// is a decay spread across whatever is left.
	const flash = (ms) => {
		const rise = Math.min(0.05, 140 / ms);
		const d = (f) => rise + (1 - rise) * f;
		blip.animate(
			[
				{ opacity: 0, offset: 0 },
				{ opacity: 1, offset: rise },
				{ opacity: 0.74, offset: d(0.22) },
				{ opacity: 0.47, offset: d(0.48) },
				{ opacity: 0.24, offset: d(0.72) },
				{ opacity: 0.07, offset: d(0.92) },
				{ opacity: 0, offset: 1 },
			],
			{ duration: ms, easing: "linear" },
		);
		dot.animate([{ transform: "scale(0.2)" }, { transform: "scale(1.45)", offset: 0.1 }, { transform: "scale(1)", offset: 0.34 }, { transform: "scale(0.92)" }], {
			duration: BLIP_POP_MS,
			easing: "cubic-bezier(.2,.8,.3,1)",
		});
	};

	let n = 0;
	const step = () => {
		// the row was trimmed out of the log, or went quiet and cancelled the ring
		// animations this was timing against. Either way there is nothing to be found by.
		if (!blip.isConnected) return;
		if (n >= hits) return blip.remove();
		const c = ringClock(lead);
		if (!c) return blip.remove();
		const here = c.phaseAt(Math.hypot(dx, dy));
		if (here == null) return blip.remove();
		let wait = here - c.now;
		if (wait < 0) wait += c.cycle;
		setTimeout(() => {
			if (!blip.isConnected) return;
			n++;
			// Where it goes next is worked out BEFORE it is lit, because how long it
			// stays on the phosphor is "until just before the sweep gets back to it" -
			// and that depends on where it will be by then. A contact that has drifted
			// outward is reached later in the next cycle and so holds a little longer;
			// one that has come inward goes out a little sooner. Only an estimate - the
			// next step() re-reads the clock and schedules against the real thing - but
			// it is what keeps the dark gap the same length every time.
			const next = advance(dx, dy, vx);
			const there = c.phaseAt(Math.hypot(next.dx, next.dy));
			const gap = there == null ? c.cycle : c.cycle + there - here;
			const lit = Math.max(700, Math.round(gap - BLIP_DARK_MS));
			flash(lit);
			// moved only once it is dark, so the hop itself is never on screen: what you
			// see is a contact fading out here, a moment of nothing, then a contact over
			// there. The margin is so the reposition cannot land on the last frame of the
			// fade and show the jump.
			setTimeout(() => {
				if (!blip.isConnected) return;
				dx = next.dx;
				dy = next.dy;
				vx = next.vx;
				place();
				step();
			}, lit + 60);
		}, wait);
	};
	step();
}

// --- the glitch tear --------------------------------------------------------------
// The signal drops for a moment: the row splits into horizontal bands, they jump
// sideways, they snap back. See the note over glitchTearMarkup in flair.js for why
// this has to be built out of clones of the row's own content.
//
// TWO THINGS KEEP A MESSAGE READABLE, and they are the reason this effect is allowed
// to exist at all.
//
// It is SHORT. The whole tear is under a fifth of a second, which is a blink - long
// enough to register as a fault, too short to be in the way of reading. The rate is
// the other half of that: this is rolled about as rarely as a lightning bolt, so a row
// spends essentially all of its life untorn.
//
// And the original CANNOT BE LEFT HIDDEN. It has to go invisible while the bands stand
// in for it, and a chat client that loses a message to a cosmetic effect has failed at
// something much more important than animating. So it is hidden by a Web Animations
// keyframe rather than by a class or a style: an animation with the default fill of
// "none" hands the element back to the stylesheet the instant it ends OR is cancelled.
// A tear interrupted by a re-render, by the row being trimmed, by the tab going to the
// background - every one of those cancels the animation, and cancelling is what
// restores the text. There is no cleanup path to get wrong because there is none.
const TEAR_MS_MIN = 110;
const TEAR_MS_MAX = 190;
function glitchTear(el) {
	if (typeof el.animate !== "function") return; // no Web Animations: no tear, and no hiding
	const row = el.parentElement;
	if (!row) return;
	// one tear at a time on a row: a second would clone bands that are themselves
	// mid-jump, and hide the original twice with two clocks racing to restore it
	if (el.dataset.tearing === "1") return;

	// The row's own content, minus the layers that are not content. The fx layer has to
	// go or a tear would clone the bands of the tear before it; the glass is drawn by
	// the row itself and would be doubled.
	const copy = row.cloneNode(true);
	for (const junk of copy.querySelectorAll(".flairFx, .flairScan")) junk.remove();
	const inner = copy.innerHTML;
	if (!inner) return;
	// read rather than hardcoded: the bands are absolutely positioned over the row, so
	// they only line up with the original if they carry the same padding, and .line.flair
	// is free to change it without this knowing
	const cs = getComputedStyle(row);
	const pad = `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`;

	el.dataset.tearing = "1";
	el.insertAdjacentHTML("beforeend", glitchTearMarkup(inner, pad));
	const tear = el.lastElementChild;
	const ms = TEAR_MS_MIN + Math.random() * (TEAR_MS_MAX - TEAR_MS_MIN);

	// A tear JUMPS. Eased motion is something sliding, and nothing about a broken
	// signal slides - so a band holds a position for a frame or three and is somewhere
	// else the next time you look.
	//
	// The holds are written into the OFFSETS rather than asked for with an easing, and
	// that is not a style choice: `easing: "steps(1, end)"` on the options object does
	// not move the element at all in chromium. Measured, sampled live through a whole
	// playback - the band's x never left zero. So the first cut of this flair created
	// its bands, hid the row behind them and animated precisely nothing, which looks
	// exactly like a rare effect that had not fired yet. Duplicating each keyframe
	// just before the next one gives linear interpolation nothing to travel across,
	// which is the same staircase built out of parts that work.
	const STOPS = [
		[0, 0],
		[0.12, 1],
		[0.42, -0.45],
		[0.68, 0.8],
		[0.86, -0.2],
		[1, 0],
	];
	for (const band of tear.querySelectorAll(".tearBand")) {
		const dx = parseFloat(band.style.getPropertyValue("--g-dx")) || 0;
		const frames = [];
		for (let i = 0; i < STOPS.length; i++) {
			const [at, mul] = STOPS[i];
			const value = { transform: `translateX(${(dx * mul).toFixed(1)}px)` };
			frames.push({ ...value, offset: at });
			// ...and hold it right up to the next stop, so the change is a jump
			if (STOPS[i + 1]) frames.push({ ...value, offset: STOPS[i + 1][0] - 0.001 });
		}
		band.animate(frames, { duration: ms });
	}

	// VISIBILITY, NOT OPACITY, and the difference is the whole effect.
	//
	// The bands live inside the row, so hiding the row with opacity hides them too -
	// opacity applies to an element and everything under it, and no descendant can opt
	// back in. The first cut of this did exactly that and produced a row that vanished
	// for a sixth of a second with nothing standing in for it. Visibility is the one
	// of the two that a descendant CAN override, so the row goes hidden and
	// `.flair-glitch > .flairFx { visibility: visible }` brings the bands back.
	//
	// Two keyframes, both hidden, so it holds for the tear's length and is handed back
	// by fill:none rather than by anything this code has to remember to do. THIS is
	// the animation everything is timed against - the one whose end must not be missed
	// - so it owns the finish handler.
	const hide = row.animate([{ visibility: "hidden" }, { visibility: "hidden" }], { duration: ms });
	const done = () => {
		el.dataset.tearing = "";
		tear.remove();
	};
	hide.onfinish = done;
	hide.oncancel = done;
}

// --- the circuit surge ----------------------------------------------------------
// Power running through the board. The traces are already there and already dark
// (see circuitBoardMarkup); this is the only thing that ever makes them visible.
//
// THE LIGHT TRAVELS, and it is one number that does it. Every piece of the board
// carries `--t` - where it sits across the row, 0 at the left edge, just past 1 at
// the coin - and that becomes the piece's DELAY. Light the whole board at once and
// you have a row that blinks; light it in order of x and you have something moving
// through it. Nothing here animates position: each piece is a fixed rectangle whose
// opacity comes up when the front reaches it, which is how a wavefront gets drawn
// with nothing but compositor properties.
//
// THE FRONT SLOWS DOWN. delay = travel * t^p with p above 1, so equal steps across
// the row take longer the further right they are: the surge arrives fast at the left
// edge and is dragging by the time it reaches the coin. That is the half that makes
// it read as a discharge dissipating rather than as a scanner passing - a constant
// sweep is a machine, and this is supposed to be current finding its way out. Both
// directions were tried on screen; deceleration is the one that looks alive.
//
// A per-piece jitter on top of that, because a mathematically exact wavefront is a
// ruler. It is small - a few percent of the crossing - and it is the difference
// between a lit edge travelling and a row of lights being switched on in order.
const CIRCUIT_TRAVEL_MIN = 620; // ms to cross the row...
const CIRCUIT_TRAVEL_MAX = 1180; // ...and no two surges take the same time
function circuitSurge(el) {
	if (typeof el.animate !== "function") return; // no Web Animations: the board stays dark
	const bits = el.querySelectorAll(".cirSeg, .cirCoinWrap");
	if (!bits.length) return;
	// one surge already crossing: a second would light pieces the first has moved
	// past, and the two fronts would read as a flicker rather than as two pulses
	if (el.dataset.surging === "1") return;
	el.dataset.surging = "1";
	const travel = CIRCUIT_TRAVEL_MIN + Math.random() * (CIRCUIT_TRAVEL_MAX - CIRCUIT_TRAVEL_MIN);
	const p = 1.45 + Math.random() * 0.95; // how hard it decelerates
	const lit = 165 + Math.random() * 120; // how long one piece holds the light
	// Deliberately well short of full. A trace is a 1px horizontal line sitting at
	// roughly the height of a line of text, so at full strength it reads as an
	// underline or a strikethrough on whatever it passes behind - the effect stops
	// being a board under the row and becomes a mark on the words. Most of the
	// presence comes from the two box-shadows instead, which are a bloom rather than
	// a rule and cannot be mistaken for typography.
	const peak = 0.5 + Math.random() * 0.42; // not every surge is a full one
    let last = null;
	let lastEnd = -1;
	for (const b of bits) {
		const t = Math.max(0, Math.min(1.05, parseFloat(b.style.getPropertyValue("--t")) || 0));
		const delay = Math.max(0, travel * Math.pow(t, p) + (Math.random() * 46 - 23));
		// The coin is the destination, not another rung: it comes up a little harder
		// and holds a lot longer, so a surge reads as arriving somewhere rather than
		// as running off the right-hand edge.
		const coin = b.classList.contains("cirCoinWrap");
		const dur = coin ? lit * 3.8 : lit;
		// brighter than the traces, because it is the thing the surge was going to;
		// capped anyway, since it is a filled disc sitting behind readable text
		const top = coin ? Math.min(0.68, peak * 1.5) : peak;
		const anim = b.animate(
			coin
				? [{ opacity: 0 }, { opacity: top, offset: 0.12 }, { opacity: top * 0.72, offset: 0.4 }, { opacity: top * 0.3, offset: 0.72 }, { opacity: 0 }]
				: [{ opacity: 0 }, { opacity: top, offset: 0.22 }, { opacity: top * 0.45, offset: 0.5 }, { opacity: 0 }],
			{ duration: dur, delay, easing: "linear" },
		);
		// whichever piece finishes LAST clears the guard - not whichever was queued
		// last, which with a jittered delay is not the same element
		if (delay + dur > lastEnd) {
			lastEnd = delay + dur;
			last = anim;
		}
	}
	const done = () => {
		el.dataset.surging = "";
	};
	if (last) {
		last.onfinish = done;
		last.oncancel = done;
	} else done();
}

// pick a random fx layer for `selector`, preferring rows the reader can actually
// see so an effect is never "spent" on something scrolled out of view.
function pickFxTarget(selector) {
	const fx = terminal.querySelectorAll(selector);
	if (!fx.length) return null;
	// A parked row's fx layer is `display: none` (see .flairQuiet), so an effect sent
	// there is built, animated and removed with nobody able to see it. The old
	// fallback - "no visible rows? then any row" - could hand every strike in a row
	// to hidden layers, which is indistinguishable from the effect being broken.
	// Nothing to aim at is a fine answer: the tick just does nothing this time.
	const live = [];
	for (const el of fx) {
		const row = el.parentElement;
		if (row && !row.classList.contains("flairQuiet")) live.push(el);
	}
	if (!live.length) return null;
	// Rects rather than offsetTop. #terminal is not a positioned ancestor, so a row's
	// offsetTop is measured from #app and carries the topbar's height with it, while
	// scrollTop/clientHeight are in the scroller's own coordinates - comparing the two
	// slides the "visible" window by that much, and rows at the very bottom of a short
	// log fall out of it entirely.
	const box = terminal.getBoundingClientRect();
	const visible = live.filter((el) => {
		const r = el.parentElement.getBoundingClientRect();
		return r.bottom > box.top && r.top < box.bottom;
	});
	const pool = visible.length ? visible : live;
	return pool[(Math.random() * pool.length) | 0];
}

// every live, on-screen fx layer for `selector` - the pool a per-row effect rolls
// over. No fallback to off-screen rows: a per-row effect exists to be watched, and
// there is nothing to animate for on a row nobody can see.
function liveFxTargets(selector) {
	const box = terminal.getBoundingClientRect();
	const out = [];
	for (const el of terminal.querySelectorAll(selector)) {
		const row = el.parentElement;
		if (!row || row.classList.contains("flairQuiet")) continue;
		const r = row.getBoundingClientRect();
		if (r.bottom > box.top && r.top < box.bottom) out.push(el);
	}
	return out;
}

// Roll for EVERY row rather than once for the screen.
//
// pickFxTarget spends one roll on one row, which makes the rate a property of the
// SCREEN: the same cadence divided by however many rows are up. With a dozen
// lightning lines that worked out to one strike per row every couple of minutes, so
// the flair read as having no lightning in it - and raising the number kept being
// swallowed the moment the row count went up, because the two cancel out exactly.
// Rolling per row makes it a property of the ROW instead: every lightning line is
// having its own storm, which is the only way the bolt becomes part of what the
// flair IS rather than a rare event that happens somewhere on screen.
//
// Capped per tick anyway, so a very long screenful can't start dozens of animations
// in one frame. The start index rotates so it isn't always the topmost rows that get
// in under the cap.
function rollFxTargets(selector, chance, run, maxPerTick) {
	const targets = liveFxTargets(selector);
	if (!targets.length) return;
	const start = (Math.random() * targets.length) | 0;
	let fired = 0;
	for (let i = 0; i < targets.length && fired < maxPerTick; i++) {
		if (Math.random() >= chance) continue;
		run(targets[(start + i) % targets.length]);
		fired++;
	}
}

// one timer drives every flair's rare one-shot effect. Each rolls independently, so
// rates stay per-effect, and the tick costs nothing when no flaired line is up.
// These are the ONE-SHOT events only. Each flair's ambient motion - lightning's
// sheet-flicker and haze, rain's overcast wash, fire's huff - is pure CSS on a
// per-line randomized period (see flairVars) and has nothing to do with any of these
// numbers. STRIKE_CHANCE is the generated bolt and only the generated bolt.
//
// The bolt is the one effect rolled PER ROW (see rollFxTargets), and the reason is
// worth writing down because raising the number three times did not fix it. A single
// global roll makes the rate a property of the screen, divided by however many rows
// are up: measured on a busy log it came out at fifteen bolts a minute across
// twenty-seven live rows - one per row every couple of minutes - so the flair looked
// like it had no lightning in it no matter what this number said. Per row, every
// lightning line has its own storm and the bolt is finally part of what the flair is.
const STRIKE_CHANCE = 0.05; // per row, per tick -> ~2 strikes a minute on any given row
const STRIKE_MAX_PER_TICK = 8; // a very long screenful still can't start dozens at once
const GUST_CHANCE = 0.11; // squalls are weather, not events - a little more frequent
// Rain's borrowed bolt keeps its original rarity. It is a surprise INSIDE the rain,
// and it is already the more noticeable of the two despite being the rarer: a bolt
// over a calm shower is unmistakable, where a bolt over a row that is already
// flickering with sheet lightning has to compete with the flair's own weather.
const RAIN_BOLT_CHANCE = 0.03; // ~one thunderclap every ~50s of rain on screen
const SURGE_CHANCE = 0.13; // the plume is always burning, so this is the busiest of them
// The contact, rolled PER ROW for the reason spelled out at rollFxTargets: a single
// global roll would make this a rate for the SCREEN divided by however many sonar
// lines are up, and "something out there answers a node every so often" is not the
// same claim as "a blip happens somewhere". Every node gets its own quiet sea.
//
// Much rarer than the first cut of this, because a contact is no longer one flash -
// it is found, lost and found again over three to five ping cycles, which is the best
// part of a minute. At the old rate a row would have been tracking something almost
// continuously; sonarBlip refuses to start a second one anyway, so the real effect of
// too high a number here is only that the sea is never empty. It should be, most of
// the time. This is roughly one contact every couple of minutes on a given row.
const BLIP_CHANCE = 0.01;
const BLIP_MAX_PER_TICK = 3;
// The busiest roll here by a distance, and the reason is that the bitcoin flair has no
// ambient state at all: every other flair on this list is doing something between its
// one-shots, so a rare event is a surprise on top of a living row. A bitcoin row that
// is not surging is a flat dark bar, so the surge is not the surprise - it IS the
// flair, and at lightning's rate the effect would read as a bug. Per row, per tick,
// so it is a property of the ROW rather than of the screen (see rollFxTargets); at
// this rate a given board lights roughly every five seconds, unevenly, which is what
// a Bernoulli roll gives you and a css loop cannot.
const CIRCUIT_CHANCE = 0.3;
// A surge starts one short animation per piece of board - forty-odd - so this is a
// tighter cap than the others carry. Four boards is ~180 opacity animations queued in
// one frame, which the compositor handles; a screenful of twenty at once would not be
// worth finding out about.
const CIRCUIT_MAX_PER_TICK = 4;
// As rare as a lightning bolt, and for the same reason turned inside out: a bolt is
// rare so that it stays startling, and a tear is rare so that it stays out of the way.
// It is the one effect here that touches the words themselves, and a row that tore
// every few seconds would be a row you had to wait to read.
const TEAR_CHANCE = 0.055; // per row, per tick -> a given row tears every ~30s
const TEAR_MAX_PER_TICK = 3;
setInterval(() => {
	if (document.hidden) return;
	if (!getFlairFxEnabled()) return;
	if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	if (Math.random() < SHOOT_CHANCE) {
		const el = pickFxTarget(".flair-stars > .flairFx");
		if (el) shootStar(el);
	}
	rollFxTargets(".flair-lightning > .flairFx", STRIKE_CHANCE, lightningStrike, STRIKE_MAX_PER_TICK);
	if (Math.random() < GUST_CHANCE) {
		const el = pickFxTarget(".flair-rain > .flairFx");
		if (el) rainGust(el);
	}
	// a downpour occasionally turns into a thunderstorm: the same procedural bolt the
	// lightning flair uses, but rarer here - it's a surprise inside the rain, not the
	// point of it.
	if (Math.random() < RAIN_BOLT_CHANCE) {
		const el = pickFxTarget(".flair-rain > .flairFx");
		if (el) lightningStrike(el);
	}
	if (Math.random() < SURGE_CHANCE) {
		const el = pickFxTarget(".flair-plume > .flairFx");
		if (el) plumeSurge(el);
	}
	if (Math.random() < POP_CHANCE) {
		const el = pickFxTarget(".flair-bubbles > .flairFx");
		if (el) bubblePop(el);
	}
	rollFxTargets(".flair-sonar > .flairFx", BLIP_CHANCE, sonarBlip, BLIP_MAX_PER_TICK);
	rollFxTargets(".flair-bitcoin > .flairFx", CIRCUIT_CHANCE, circuitSurge, CIRCUIT_MAX_PER_TICK);
	rollFxTargets(".flair-glitch > .flairFx", TEAR_CHANCE, glitchTear, TEAR_MAX_PER_TICK);
}, SHOOT_TICK_MS);
