// The text's font and size, and whether flair may animate: set on the page before it is
// first painted, and again when a setting changes.

export const textSizeDown = document.getElementById("textSizeDown");
export const textSizeUp = document.getElementById("textSizeUp");
const textSizeValue = document.getElementById("textSizeValue");

// --- the font, and the size of the text ----------------------------------------------
//
// jetbrains (default) | system | comic. JetBrains is the default because "the system
// monospace" is a different typeface on every platform, so bundling one is how the
// client looks the same everywhere. System gives the platform's own mono back. Comic
// is for readability - see html.comicFont in the stylesheet for why, and for how a
// font that may not be shipped still reaches phones.
//
// This replaced an on/off "jetbrains mono" switch stored under glub_webfont; a reader
// who had switched it off reads as "system" until they choose again.
const STORAGE_FONT_KEY = "glub_font";
const STORAGE_WEBFONT_KEY = "glub_webfont"; // the old switch, read once for the default
const FONTS = ["jetbrains", "system", "comic"];

export function getFont() {
	const v = localStorage.getItem(STORAGE_FONT_KEY);
	if (FONTS.includes(v)) return v;
	return localStorage.getItem(STORAGE_WEBFONT_KEY) === "false" ? "system" : "jetbrains";
}

export function setFont(name) {
	if (FONTS.includes(name)) localStorage.setItem(STORAGE_FONT_KEY, name);
}

// One class on the root, like syncRetro - the stylesheet holds each stack as
// variables and this only says which. Nothing re-renders: every text box in the app
// inherits from body, so the swap is a repaint.
export function syncFont() {
	const f = getFont();
	document.documentElement.classList.toggle("sysFont", f === "system");
	document.documentElement.classList.toggle("comicFont", f === "comic");
}
syncFont(); // before first paint, so a reader who chose one never sees another flash

// Text size: a multiplier every font-size in the stylesheet is scaled by (see
// --font-scale). Steps rather than a free slider, so two taps always land somewhere
// sensible and the readout is a round number.
export const STORAGE_TEXT_SCALE_KEY = "glub_text_scale";
export const TEXT_SCALES = [0.85, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.75];

export function getTextScale() {
	const v = Number(localStorage.getItem(STORAGE_TEXT_SCALE_KEY));
	return TEXT_SCALES.includes(v) ? v : 1;
}

export function syncTextScale() {
	const v = getTextScale();
	document.documentElement.style.setProperty("--font-scale", String(v));
	if (textSizeValue) textSizeValue.textContent = `${Math.round(v * 100)}%`;
	if (textSizeDown) textSizeDown.disabled = v === TEXT_SCALES[0];
	if (textSizeUp) textSizeUp.disabled = v === TEXT_SCALES[TEXT_SCALES.length - 1];
}
syncTextScale();

const STORAGE_FLAIR_FX_KEY = "glub_flair_fx";

// ON by default: flair is a big part of what the client looks like, and someone who
// has never seen it can't know to go and switch it on. Turning it off parks every
// flaired row in exactly the state a reduced-motion reader gets - tint kept so a
// flaired line still reads as flaired, everything that costs a frame dropped.
export function getFlairFxEnabled() {
	return localStorage.getItem(STORAGE_FLAIR_FX_KEY) !== "false";
}

export function setFlairFxEnabled(on) {
	localStorage.setItem(STORAGE_FLAIR_FX_KEY, on ? "true" : "false");
}

// The same preference as a root class, for animations that are NOT flair and so have
// no row for the budget to park.
//
// It lives here beside syncRetro rather than inside applyFlairBudget, which was the
// obvious place and the wrong one: that runs off an observer watching flaired rows,
// so on a page with none it never runs at all and the class would simply never be
// set. A setting has to be applied because it is the setting, not as a side effect
// of something else happening to be on screen.
//
// Reduced motion is not folded in - css sees that for itself, and each rule carries
// its own media query.
export function syncFlairFx() {
	document.documentElement.classList.toggle("fxOff", !getFlairFxEnabled());
}
syncFlairFx(); // before first paint, alongside the theme and the retro class
