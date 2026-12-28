// The sounds of a game, for the people playing it.
//
// Made on the spot from noise and plain tones, like the fallout theme's (themes/fallout.js),
// so there is nothing to download. The same rules hold here: a browser stays silent until
// the reader has touched the page, so the first tap on a table is what wakes the audio, and
// a sound that cannot be played now is dropped, never saved up. A browser that has put the
// audio to sleep (a locked phone) gets it back at the next tap. Nothing is left running once
// a game is over.

const KEY = "glub_game_sounds";
const IDLE_MS = 180_000; // longer than anybody's turn
let ctx = null;
let desk = null; // the voices, built on ctx
let wanted = false;
let idle = 0;

export function gameSoundOn() {
	try {
		return localStorage.getItem(KEY) !== "off";
	} catch {
		return true;
	}
}
export function setGameSound(on) {
	try {
		if (on) localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, "off");
	} catch {}
	if (!on) sleepIn(0);
}

function sleepIn(ms) {
	clearTimeout(idle);
	idle = setTimeout(() => ctx?.suspend().catch(() => {}), ms);
}

// from inside a tap, or it does nothing
export function wakeGameSound() {
	if (!gameSoundOn()) return;
	if (!ctx) {
		const AC = window.AudioContext || window.webkitAudioContext;
		if (!AC) return;
		try {
			ctx = new AC();
		} catch {
			return;
		}
		desk = soundDesk(ctx);
	}
	if (ctx.state !== "running") ctx.resume().catch(() => {});
	sleepIn(IDLE_MS);
}

// while a game is on, any tap at all will do to wake it: after a reload the first one may
// well be somewhere else
export function gameSoundWanted(on) {
	if (wanted && !on) sleepIn(6000); // the last of it still has to be heard
	wanted = on;
}
document.addEventListener("click", () => wanted && wakeGameSound(), true);

// `away`: worth hearing even from a tab that is not being looked at
export function playGameSound(name, { wait = 0, away = false } = {}) {
	if (!ctx || !gameSoundOn() || (document.hidden && !away)) return;
	const go = () => {
		desk[name](ctx.currentTime + 0.01 + wait);
		sleepIn(IDLE_MS);
	};
	if (ctx.state === "running") go();
	else if (!document.hidden) {
		const asked = performance.now();
		ctx.resume().then(() => performance.now() - asked < 400 && go()).catch(() => {});
	}
}

// Every sound, on any audio context. Each takes the moment it is to start.
export function soundDesk(ac) {
	const noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
	const data = noise.getChannelData(0);
	for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
	const out = ac.createGain();
	out.gain.value = 0.55;
	const limit = ac.createDynamicsCompressor(); // two explosions at once are not twice as loud
	out.connect(limit).connect(ac.destination);

	const shape = (t, len, gain, attack) => {
		const g = ac.createGain();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(gain, t + attack);
		g.gain.exponentialRampToValueAtTime(gain * 0.004, t + len);
		g.connect(out);
		return g;
	};
	const slide = (param, t, len, from, to) => {
		param.setValueAtTime(from, t);
		if (to !== from) param.exponentialRampToValueAtTime(to, t + len);
	};
	// a burst of noise through a filter that slides from one pitch to another
	const hiss = (t, len, type, from, to, gain, { q = 0.8, attack = 0.004 } = {}) => {
		const src = ac.createBufferSource();
		src.buffer = noise;
		const f = ac.createBiquadFilter();
		f.type = type;
		f.Q.value = q;
		slide(f.frequency, t, len, from, to);
		src.connect(f).connect(shape(t, len, gain, attack));
		src.start(t, Math.random() * 0.4);
		src.stop(t + len + 0.02);
	};
	const tone = (t, len, wave, from, to, gain, attack = 0.005) => {
		const o = ac.createOscillator();
		o.type = wave;
		slide(o.frequency, t, len, from, to);
		o.connect(shape(t, len, gain, attack));
		o.start(t);
		o.stop(t + len + 0.02);
	};

	const blast = (t, size = 1) => {
		hiss(t, 0.06, "highpass", 1500, 1500, 0.5 * size);
		hiss(t, 1.1, "lowpass", 3400, 160, 1.5 * size);
		hiss(t + 0.02, 0.7, "bandpass", 900, 300, 0.8 * size); // the part a phone's speaker can manage
		tone(t, 0.7, "sine", 125, 34, 1.1 * size);
	};
	const bubbles = (t, n) => {
		for (let i = 0; i < n; i++) tone(t + i * 0.11 + Math.random() * 0.05, 0.08, "sine", 280 + Math.random() * 200, 700 + Math.random() * 300, 0.13);
	};
	const notes = (t, list, gap, len) => list.forEach((f, i) => tone(t + i * gap, i === list.length - 1 ? len * 2.2 : len, "triangle", f, f, 0.42));

	return {
		// it is you: two rising pings of a sonar, which nothing else here sounds like
		turn(t) {
			for (const [at, f] of [[0, 988], [0.2, 1480]]) {
				tone(t + at, 1.1, "sine", f, f, 0.6);
				tone(t + at, 0.4, "sine", f * 2, f * 2, 0.12);
			}
		},
		place(t) {
			hiss(t, 0.06, "bandpass", 900, 600, 1.2);
			tone(t, 0.1, "sine", 420, 260, 0.6);
		},
		aim(t) {
			hiss(t, 0.03, "bandpass", 3000, 3000, 0.9);
			tone(t, 0.07, "sine", 1500, 1500, 0.4);
		},
		fire(t) {
			hiss(t, 0.4, "lowpass", 2400, 200, 1.5);
			tone(t, 0.28, "sine", 190, 46, 0.9);
			hiss(t + 0.08, 0.6, "bandpass", 2400, 600, 0.5, { q: 2, attack: 0.08 }); // away over the water
		},
		miss(t) {
			hiss(t, 0.3, "lowpass", 700, 180, 0.8, { attack: 0.01 });
			hiss(t + 0.03, 0.6, "highpass", 1200, 2600, 0.4, { attack: 0.06 });
			bubbles(t + 0.35, 3);
		},
		hit: (t) => blast(t),
		// one of yours: from inside the ship, with the alarm going
		struck(t) {
			hiss(t, 0.8, "lowpass", 1500, 120, 1.7);
			tone(t, 0.6, "sine", 95, 30, 1.2);
			for (const at of [0.28, 0.5]) tone(t + at, 0.16, "triangle", 660, 520, 0.3);
		},
		sunk(t) {
			blast(t);
			blast(t + 0.32, 0.7);
			tone(t + 0.5, 1.5, "sawtooth", 115, 46, 0.2, 0.25); // the hull going
			bubbles(t + 1, 6);
		},
		// cards: flicked onto cloth, turned over, a knuckle on the table for "enough"
		card(t) {
			hiss(t, 0.09, "bandpass", 2600, 5200, 1.1, { q: 1.2, attack: 0.02 });
			hiss(t + 0.07, 0.05, "lowpass", 1300, 500, 1.4);
		},
		flip(t) {
			hiss(t, 0.12, "bandpass", 1500, 4200, 1, { q: 1.4, attack: 0.05 });
			hiss(t + 0.12, 0.04, "highpass", 2200, 2200, 0.9);
		},
		stand(t) {
			for (const at of [0, 0.15]) {
				hiss(t + at, 0.05, "bandpass", 900, 500, 1.6);
				tone(t + at, 0.11, "sine", 260, 150, 0.9);
			}
		},
		full: (t) => [1047, 1319, 1568, 2093].forEach((f, i) => tone(t + i * 0.07, 0.7, "sine", f, f, 0.3)),
		bust(t) {
			tone(t, 0.5, "sawtooth", 240, 62, 0.32);
			hiss(t, 0.35, "bandpass", 1200, 250, 0.9);
		},
		// conquest: boots, dice in a cup, a land taken, an attack thrown back, bells for peace
		march(t) {
			for (let i = 0; i < 4; i++) hiss(t + i * 0.13, 0.07, "bandpass", 1900, 1200, i % 2 ? 0.7 : 1.1, { q: 1.2 });
		},
		dice(t) {
			for (let i = 0; i < 9; i++) hiss(t + i * 0.055 + Math.random() * 0.03, 0.035, "bandpass", 2600 + Math.random() * 1800, 1800, 0.9, { q: 3 });
			tone(t, 0.5, "sine", 95, 60, 0.7);
		},
		seize(t) {
			tone(t, 0.45, "sine", 120, 50, 1);
			hiss(t, 0.25, "lowpass", 1800, 200, 1);
			for (const [at, f] of [[0.05, 392], [0.2, 587]]) tone(t + at, 0.4, "sawtooth", f, f, 0.16, 0.02);
		},
		repel(t) {
			hiss(t, 0.3, "lowpass", 900, 140, 1.5);
			tone(t, 0.35, "sine", 150, 48, 0.9);
		},
		peace(t) {
			for (const [at, f] of [[0, 523], [0.35, 659], [0.7, 784]]) {
				tone(t + at, 1.8, "sine", f, f, 0.4);
				tone(t + at, 0.8, "sine", f * 2.76, f * 2.76, 0.08);
			}
		},
		took: (t) => notes(t, [659, 988], 0.13, 0.25),
		gave: (t) => notes(t, [392, 294], 0.17, 0.25),
		even: (t) => notes(t, [440, 440], 0.17, 0.2),
		win: (t) => notes(t, [523, 659, 784, 1047], 0.13, 0.3),
		lose: (t) => notes(t, [392, 330, 262, 196], 0.2, 0.4),
	};
}
