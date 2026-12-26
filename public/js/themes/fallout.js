// fallout - behaviour (see the theme module contract at the top of js/themes.js):
// the tube's power-on, the rad meter, and the sound (all below).

import { themeSoundOn } from "../themes.js";
//
// The tube's POWER-ON: the screen clipped to a dot, opened into a line, then out to the
// full picture (the animation is "the tube alive" in css/themes/fallout.css, keyed on
// the shared `themeOpening` class). The boot script runs it at launch; this runs it for
// the moments the tube switches on while the app is already open - picking the theme,
// or turning the retro layer on under it. Only with the retro layer on (no tube, no
// power-on) and never for a reader who asked for less motion.

const OPEN_MS = 1400;
let timer = 0;

function powerOn() {
	const root = document.documentElement;
	if (!root.classList.contains("retro")) return;
	if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	root.classList.remove("themeOpening");
	void root.offsetWidth; // restart the animation if it is already mid-run
	root.classList.add("themeOpening");
	clearTimeout(timer);
	timer = setTimeout(() => root.classList.remove("themeOpening"), OPEN_MS);
}

// THE RAD METER: five ticks in the top bar reading the room's pace (css: "the rad
// meter"). Every live line adds a dose; the dose decays continuously, losing half of
// itself every HALF_LIFE_MS, so the reading is a smoothed rate rather than a count. Your
// own lines read lighter than the room's - it is the room being measured.
const TICKS = 5;
const DOSE = 1; // one line from somebody else
const DOSE_MINE = 0.4;
const HALF_LIFE_MS = 12000;
const DECAY_EVERY_MS = 500;
let meter = null;
let dose = 0;
let decayTimer = 0;
let clickTimer = 0;

function mountMeter() {
	const topbar = document.getElementById("topbar");
	const status = document.getElementById("status");
	if (!topbar || !status || meter) return;
	meter = document.createElement("span");
	meter.className = "foRad";
	meter.setAttribute("aria-hidden", "true"); // decoration: the same pace is in the feed itself
	meter.innerHTML = "<b>RAD</b>" + "<i></i>".repeat(TICKS);
	topbar.insertBefore(meter, status);
	draw();
	decayTimer = setInterval(() => {
		if (dose <= 0) return;
		dose *= Math.pow(0.5, DECAY_EVERY_MS / HALF_LIFE_MS);
		if (dose < 0.05) dose = 0;
		draw();
	}, DECAY_EVERY_MS);
}

function draw() {
	if (!meter) return;
	const lit = Math.min(TICKS, Math.ceil(dose - 0.15));
	meter.querySelectorAll("i").forEach((t, i) => t.classList.toggle("on", i < lit));
}

function click() {
	if (!meter) return;
	meter.classList.add("click");
	clearTimeout(clickTimer);
	clickTimer = setTimeout(() => meter && meter.classList.remove("click"), 90);
}

// THE SOUND: a terminal's keys under your fingers, and a geiger counter that crackles
// when a line is addressed to you. Every sound is synthesised on the spot from a burst
// of noise - no sample files, nothing fetched - and all of it is quiet: it is texture,
// not an alert.
//
// The rules it keeps:
//   - the reader's switch (themeSoundOn - "theme sounds" in settings) is read at the
//     moment of each sound, so flipping it needs no wiring;
//   - nothing plays while the page is hidden: a suspended context would save the sounds
//     up and fire them all at once on return;
//   - navigator.audioSession is left ALONE. It is one setting for the whole page, not for
//     these sounds: "ambient" here once put every live stream and voice note behind the
//     iphone's silent switch too. Left on auto, safari already treats synthesised sound
//     as ambient by itself, and gives a playing stream what a stream needs;
//   - a browser will not start audio before the reader has touched the page. The first
//     touch or key while this theme is on wakes the context; until then a crackle is
//     simply skipped.
const KEY_GAP_MS = 28; // a key repeat or a fast typist: clicks closer than this merge
let audioCtx = null;
let noise = null;
let master = null;
let lastKey = 0;

function audio() {
	if (!themeSoundOn() || document.hidden) return null;
	if (!audioCtx) {
		const AC = window.AudioContext || window.webkitAudioContext;
		if (!AC) return null;
		try {
			audioCtx = new AC();
		} catch {
			return null;
		}
		// one shared second of white noise; every sound is a slice of it, filtered
		noise = audioCtx.createBuffer(1, audioCtx.sampleRate, audioCtx.sampleRate);
		const d = noise.getChannelData(0);
		for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
		master = audioCtx.createGain();
		master.gain.value = 0.5;
		master.connect(audioCtx.destination);
	}
	if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
	return audioCtx.state === "running" ? audioCtx : null;
}

// One filtered tick of noise: `type` filter at `freq`, peaking at `gain` and gone after
// `len` seconds, starting `at` seconds from now.
function tick(ctx, { at = 0, freq, q = 1, type = "bandpass", gain, len }) {
	const t = ctx.currentTime + at;
	const src = ctx.createBufferSource();
	src.buffer = noise;
	const f = ctx.createBiquadFilter();
	f.type = type;
	f.frequency.value = freq;
	f.Q.value = q;
	const g = ctx.createGain();
	g.gain.setValueAtTime(0, t);
	g.gain.linearRampToValueAtTime(gain, t + 0.001);
	g.gain.exponentialRampToValueAtTime(0.0001, t + len);
	src.connect(f).connect(g).connect(master);
	src.start(t, Math.random() * 0.9, len + 0.01);
}

const jitter = (n, by) => n * (1 + (Math.random() * 2 - 1) * by);

// a key: the bright snap of the switch over the dull knock of it bottoming out. The
// delete key sits a little lower; return is the big carriage key.
function keySound(kind) {
	const now = performance.now();
	if (now - lastKey < KEY_GAP_MS) return;
	lastKey = now;
	const ctx = audio();
	if (!ctx) return;
	const low = kind === "delete" ? 0.8 : 1;
	if (kind === "return") {
		tick(ctx, { freq: jitter(2600, 0.1), q: 1.4, gain: 0.55, len: 0.03 });
		tick(ctx, { freq: jitter(240, 0.08), q: 0.9, gain: 1.7, len: 0.09 });
		tick(ctx, { at: 0.055, freq: jitter(3400, 0.1), q: 2, gain: 0.2, len: 0.02 }); // the latch
		return;
	}
	tick(ctx, { freq: jitter(3200 * low, 0.15), q: 1.6, gain: 0.42, len: 0.018 });
	tick(ctx, { freq: jitter(650 * low, 0.12), q: 1.1, gain: 0.56, len: 0.035 });
}

// the counter finding something: a short run of clicks at random intervals, thick at
// the start and thinning out, with the occasional pair landing almost together - the
// irregularity is what makes it read as a geiger counter rather than a metronome
function crackle() {
	const ctx = audio();
	if (!ctx) return;
	let at = 0;
	const clicks = 9 + Math.floor(Math.random() * 5);
	for (let i = 0; i < clicks; i++) {
		tick(ctx, { at, freq: jitter(2200, 0.3), q: 0.7, type: "highpass", gain: jitter(0.45, 0.3), len: 0.004 });
		if (Math.random() < 0.2) tick(ctx, { at: at + 0.012, freq: 2400, q: 0.7, type: "highpass", gain: 0.28, len: 0.004 });
		at += -Math.log(1 - Math.random()) * (0.035 + i * 0.012); // exponential gaps, lengthening
	}
}

// typing, read off the `input` event rather than keydown: a phone's keyboard sends
// keydown with no key in it, but every keyboard says what the input did
const TYPED = "textarea, input:not([type]), input[type=text], input[type=search], input[type=url], [contenteditable=true]";
function onInput(e) {
	const type = e.inputType || "";
	if (!e.target.matches?.(TYPED)) return;
	if (type.startsWith("delete")) keySound("delete");
	else if (type === "insertLineBreak" || type === "insertParagraph") keySound("return");
	else if (type === "insertText" || type === "insertCompositionText" || type === "insertReplacementText") keySound("key");
}

// the first touch or key wakes the audio (see the rules above); once it runs, this is done
function wake() {
	if (!audio()) return;
	document.removeEventListener("pointerup", wake, true);
	document.removeEventListener("keydown", wake, true);
}

export function enter({ picked }) {
	mountMeter();
	if (picked) powerOn();
	document.addEventListener("input", onInput, true);
	document.addEventListener("pointerup", wake, true);
	document.addEventListener("keydown", wake, true);
}

export function on(event, detail) {
	if (event === "retro" && detail.on) powerOn();
	if (event === "message") {
		dose = Math.min(TICKS + 2, dose + (detail.mine ? DOSE_MINE : DOSE));
		draw();
		click();
		if (detail.mine) keySound("return"); // your line going out is the carriage key
	}
	if (event === "mention") {
		dose = Math.min(TICKS + 2, dose + 2); // something hot: the needle jumps
		draw();
		crackle();
	}
}

export function leave() {
	clearTimeout(timer);
	document.documentElement.classList.remove("themeOpening");
	clearInterval(decayTimer);
	clearTimeout(clickTimer);
	meter?.remove();
	meter = null;
	dose = 0;
	document.removeEventListener("input", onInput, true);
	document.removeEventListener("pointerup", wake, true);
	document.removeEventListener("keydown", wake, true);
	// the context stays: closing and reopening one costs more than a sleeping one, and
	// switching back would need another touch to wake it
	audioCtx?.suspend().catch(() => {});
}
