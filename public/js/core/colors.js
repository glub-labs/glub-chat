// The colour a key gets, and keeping two colours apart.

import { activeTheme } from "../themes.js";

// Apple's system orange (SwiftUI's Color.orange), reserved for the current
// user. Native bitchat always renders "you" in orange and deliberately steers
// every other user's hue away from orange (see the avoidance below) so the
// color stays unique to you.
export const SELF_RGB = { r: 255, g: 149, b: 0 };

// DJB2 hash over a string's UTF-8 bytes, in a wrapping UInt64 - the exact hash
// bitchat uses (String+DJB2.swift). BigInt gives us the 64-bit overflow.
function djb2(str) {
	let h = 5381n;
	const mask = 0xFFFFFFFFFFFFFFFFn;
	for (const b of new TextEncoder().encode(str)) {
		h = ((h << 5n) + h + BigInt(b)) & mask; // h*33 + b
	}
	return h;
}

// HSB/HSV -> { r, g, b } (0-255). SwiftUI's Color(hue:saturation:brightness:)
// is HSB, not CSS's HSL, so we convert here rather than emitting hsl().
function hsbToRgb(h, s, v) {
	const i = Math.floor(h * 6);
	const f = h * 6 - i;
	const p = v * (1 - s);
	const q = v * (1 - f * s);
	const t = v * (1 - (1 - f) * s);
	let r, g, b;
	switch (i % 6) {
		case 0: r = v; g = t; b = p; break;
		case 1: r = q; g = v; b = p; break;
		case 2: r = p; g = v; b = t; break;
		case 3: r = p; g = q; b = v; break;
		case 4: r = t; g = p; b = v; break;
		default: r = v; g = p; b = q; break;
	}
	return { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255) };
}

// native bitchat's per-user color palette (MinimalDistancePalette.swift, nostr
// config): the hue wheel is quantized into 36 evenly-spaced slots with the
// "orange" band (reserved for "you") removed, leaving 33. a key's slot is
// djb2("nostr:"+hex) % 33; saturation and brightness are FIXED dark-mode
// constants (0.80 / 0.75), NOT jittered from the hash. This is why a key looks
// the same to every viewer and identical to native - our old build derived the
// hue continuously from the hash (h%1000/1000), landing on a completely
// different color for the same key.
//
// native additionally nudges two visible keys off a shared slot to keep them
// distinguishable, but that resolution is per-viewer (each client excludes
// itself and sees a slightly different crowd), so it can't agree across clients
// anyway. the slot color is the part everyone agrees on, so that's what we
// reproduce - exact in the (overwhelmingly common) no-collision case.
const COLOR_SLOT_COUNT = 36; // uiPeerPaletteSlots
const COLOR_AVOID_CENTER = 30 / 360; // orange, reserved for self
const COLOR_AVOID_DELTA = 0.05; // uiColorHueAvoidanceDelta
let _colorSlots = null;
function colorSlots() {
	if (_colorSlots) return _colorSlots;
	const out = [];
	for (let i = 0; i < COLOR_SLOT_COUNT; i++) {
		const hue = i / COLOR_SLOT_COUNT;
		if (Math.abs(hue - COLOR_AVOID_CENTER) < COLOR_AVOID_DELTA) continue; // skip the orange band
		out.push(hue);
	}
	if (out.length === 0) for (let i = 0; i < COLOR_SLOT_COUNT; i++) out.push(i / COLOR_SLOT_COUNT);
	return (_colorSlots = out);
}

// the per-key color everyone (yourself included) is seen as. themes can constrain
// it: when the active theme defines a color band, the same hash instead picks a
// hue inside the theme's range (with per-user sat/brightness jitter) so every
// name sits in the theme's palette - that's a glub feature, intentionally not
// native. with no band (the default bitchat look) it's native's exact slot color.
export function peerRgb(pubkey) {
	const h = djb2("nostr:" + pubkey.toLowerCase());

	const band = activeTheme().band;
	if (band) {
		const hueRand = Number(h % 1000n) / 1000;
		const sRand = Number((h >> 17n) & 0x3ffn) / 1023;
		const bRand = Number((h >> 27n) & 0x3ffn) / 1023;
		// The jitter around the band's sat and bri is normally small - the hue is what
		// separates people and these only stop a band looking flat. A theme can widen
		// them, and one has to: a MONOCHROME theme has no hue to vary, so for giedi
		// prime the whole of the variety is brightness. See the band comments there.
		const satJitter = (band.satJitter ?? 12) / 100;
		const briJitter = (band.briJitter ?? 14) / 100;
		const hue = (((band.hue + (hueRand - 0.5) * band.spread) % 360) + 360) % 360;
		const saturation = Math.min(1, Math.max(0, band.sat / 100 + (sRand - 0.5) * satJitter));
		const brightness = Math.min(1, Math.max(0.3, band.bri / 100 + (bRand - 0.5) * briJitter));
		return hsbToRgb(hue / 360, saturation, brightness);
	}

	const slots = colorSlots();
	const hue = slots[Number(h % BigInt(slots.length))];
	return hsbToRgb(hue, 0.8, 0.75); // fixed dark-mode saturation / brightness
}

// --- telling two players apart ---------------------------------------------------
//
// A per-key color is a hash, so two people can land on the same one. In the
// default palette that is a straight collision: 36 hue slots less the orange band
// reserved for self, so about one pair in thirty shares a color exactly. A themed
// palette makes it worse in a subtler way - a band constrains every user into a
// narrow spread, so pairs come out merely SIMILAR far more often than identical.
//
// On a chat line that is survivable, because the handle is written next to the
// color. On a game board it is not: the board says who owns what using nothing but
// color, and two players the same color makes the position unreadable.

// Perceptual-ish distance between two rgb triples ("redmean"), which is far closer
// to how different two colors LOOK than plain euclidean rgb, and costs a square
// root. Comparing the finished rgb rather than the hue that made it means brightness
// and saturation differences count too, which is what tells two users apart inside a
// theme band that has already pinned their hues close together.
export function rgbDistance(a, z) {
	const rm = (a.r + z.r) / 2;
	const dr = a.r - z.r;
	const dg = a.g - z.g;
	const db = a.b - z.b;
	return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

// How far apart two players have to be. Anchored to the palette rather than picked
// by eye: the default slots are 10 degrees of hue apart, which measures 39, so a
// threshold just under that means a pair the palette itself would have produced is
// never second-guessed, and only pairs closer than the palette ever gets are moved.
export const COLOR_MIN_DISTANCE = 34;
const COLOR_NUDGE_STEP = 1 / 30; // a twelfth of a turn per try, smallest change first

function rgbToHsb({ r, g, b }) {
	const R = r / 255;
	const G = g / 255;
	const B = b / 255;
	const max = Math.max(R, G, B);
	const min = Math.min(R, G, B);
	const d = max - min;
	let h = 0;
	if (d) {
		if (max === R) h = ((G - B) / d) % 6;
		else if (max === G) h = (B - R) / d + 2;
		else h = (R - G) / d + 4;
		h /= 6;
		if (h < 0) h += 1;
	}
	return { h, s: max ? d / max : 0, v: max };
}

// Move `rgb` around the hue wheel until it is far enough from `from`, keeping its
// saturation and brightness. Steps outward from where it started so the smallest
// change that works is the one taken - a nudged player still looks as much like
// their own color as the board allows.
export function nudgeAway(rgb, from) {
	const { h, s, v } = rgbToHsb(rgb);
	// a color with no saturation has no hue to turn; lift it enough to have one
	const sat = s < 0.25 ? 0.55 : s;
	for (let i = 1; i <= 15; i++) {
		const out = hsbToRgb((h + i * COLOR_NUDGE_STEP) % 1, sat, v);
		if (rgbDistance(out, from) >= COLOR_MIN_DISTANCE) return out;
	}
	return rgb; // nothing separated it; leave it be rather than return a lie
}

// The same against several others at once, and further apart: for whole areas of color side
// by side, where the palette's own steps are too fine to tell. The nearest hue that will do,
// or whichever comes closest to it.
const AREA_MIN_DISTANCE = 230;
export function standApart(rgb, others) {
	const gap = (c) => Math.min(...others.map((x) => rgbDistance(c, x)));
	if (!others.length || gap(rgb) >= AREA_MIN_DISTANCE) return rgb;
	const { h, s, v } = rgbToHsb(rgb);
	const sat = Math.max(s, 0.55);
	let best = rgb;
	for (let i = 1; i <= 15; i++) {
		for (const turn of [i, 30 - i]) {
			const c = hsbToRgb((h + turn * COLOR_NUDGE_STEP) % 1, sat, v);
			if (gap(c) >= AREA_MIN_DISTANCE) return c;
			if (gap(c) > gap(best)) best = c;
		}
	}
	return best;
}
