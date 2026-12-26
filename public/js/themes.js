// theme registry + runtime switcher for the /theme command.
//
// A THEME IS THREE FILES AT MOST, all named after it - and adding one is adding them,
// with nothing to edit in the shared code:
//
//   css/themes/<name>.css   REQUIRED. Its look: the palette (custom properties every
//                           shared rule reads) and any widgets, motion and type of its
//                           own, scoped under html[data-theme="<name>"]. Only the active
//                           theme's file is loaded - see THEME STYLESHEETS below.
//
//   an entry in THEMES      REQUIRED. What is not CSS: the per-user name colour band,
//                           the reserved "you" colour, and the flags below.
//
//   js/themes/<name>.js     OPTIONAL, when `module: true`. Behaviour: anything the
//                           theme does rather than looks like. It may export
//                             enter({ picked })  the theme has just become active;
//                                                picked = by the reader, just now (not
//                                                at launch)
//                             leave()            another theme is taking over: undo
//                                                anything enter() put on the page
//                             on(event, detail)  something happened in the app that a
//                                                theme may want to answer - see
//                                                themeEvent() for the list
//
// The entry's fields:
//   band    constrains per-user name colours to a themed range (hue/spread in degrees,
//           sat/bri 0-100, optional briJitter). null = bitchat's full-wheel hashing.
//   self    the reserved "you" colour. null = bitchat's system orange.
//   light   (optional) { band, self } merged over these while the system is in light
//           mode, for a theme whose palette follows the system (see activeTheme).
//   retro   (optional) true = the retro CRT layer is this theme's default. Picking a
//           theme sets the layer to its default - on for these, off for every other -
//           and leaves the reader's toggle alone after that (see the picker in app.js).
//   sound   (optional) the theme makes sounds of its own (its module plays them). The
//           reader gets one switch for them in settings, shown only under such a
//           theme - see themeSoundOn below.
//   voice   (optional) a suffix for the i18n keys that have a themed wording: a key
//           "x" is read as "x_<voice>" where that exists (see themedKey in app.js).
//   module  (optional) true = load js/themes/<name>.js (above).
//
// Why the colours are CSS and not a table here: a stylesheet is render-blocking, so a
// theme written in one is on the very first frame. This module is imported by app.js,
// which pulls nostr-tools off the network, so nothing here runs until that lands -
// measured at 259ms after first paint when the palettes used to be applied from here.
// The boot script in index.html sets the attribute and writes the theme's <link>
// synchronously, and this module only brings `active` into line with what is painted.
export const DEFAULT_THEME = "cyberpunk-2077";

const STORAGE_THEME_KEY = "glub_theme";

// The picker and /theme list them in this order: the default first, the rest a to z.
export const THEMES = [
	{
		// cyberpunk 2077: cyan data readouts and hot-pink chrome on a near-black
		// plum. Ported value-for-value from the original prototype, which is why the
		// accent is pink rather than the game's menu yellow - that yellow survives
		// as the reserved "you" color below.
		//
		// The band is CONVERTED, not copied: the prototype bands names in hsl
		// (h 190, s 88%, l 60%) and this one is hsb, where the same color is
		// s 74 / b 95. Copying 88/60 across would have shifted every name in the
		// room. hue and spread mean the same thing in both, so those are verbatim.
		name: "cyberpunk-2077",
		// NO BAND: this theme hashes names the way bitchat does, on the full wheel.
		//
		// It had one - 260 +/- 170 with sat/bri jitter, which was measured at 41
		// distinguishable colours against 46 for the unconstrained wheel, and that
		// measurement is the argument for dropping it rather than keeping it. A band
		// exists to make a room look like one place; this one was already spending
		// almost the whole wheel to get almost the whole wheel's variety. Paying a
		// constraint and getting nothing for it is worse than not constraining.
		//
		// The theme's identity is its chrome - cyan readouts, hot-pink accents, the
		// near-black plum - and none of that is in the name hashing. What the band
		// actually cost was recognition: the same person is a different colour here
		// than in bitchat, for no gain the eye can name.
		band: null,
		// ...but the reserved "you" stays the game's menu yellow. That is not part of
		// the per-user system - it is one fixed colour for one person - and it is the
		// single loudest piece of this theme's signature.
		self: "#fcee0a",
	},
	{
		// art deco: a 1950s main street at night - one of three street photographs, picked
		// at random each launch, under gold-leaf chrome and a frosted feed (see css/themes/art-deco.css).
		name: "art-deco",
		patron: true,
		// the neon of the street: the hotel's pink, through the bulbs' amber, to the
		// gold of the marquee - 330..60, warm and lit
		band: { hue: 15, spread: 90, sat: 62, bri: 97 },
		// you are the diner's teal tube, the one cool light on the street
		self: "#5fe3d3",
		module: true, // picks the street photo behind the feed (js/themes/art-deco.js)
	},
	{
		// bioluma: glub's glass - frosted panels over a drifting teal-to-violet
		// backdrop, around a terminal's monospace soul. Its widgets are restyled element
		// by element in css/themes/bioluma.css; anything not yet restyled keeps its
		// ordinary look.
		//
		// The one theme that follows the SYSTEM appearance, as ios itself does: dark on a
		// dark phone, light on a light one. So it carries two identities - `light` below
		// is merged over this one while the system is in light mode (see activeTheme).
		name: "bioluma",
		band: null, // dark: bitchat's full-wheel hashing, which is tuned for dark
		self: "#ffb35c", // warm amber: the one warm thing in a teal-violet room (dark)
		// light: the whole wheel still, but darker - full-wheel colours at dark-mode
		// brightness are unreadable on white
		light: { band: { hue: 180, spread: 360, sat: 78, bri: 52, briJitter: 18 }, self: "#b85400" },
		module: true, // the backdrop that moves with the room, drag-down sheets (js/themes/bioluma.js)
	},
	{
		// native bitchat: black phosphor green, blue channels, orange you. The shared
		// stylesheet's :root already IS this palette, so its theme file holds only its
		// light touches (a block cursor, a pulsing dot, bracketed captions).
		name: "bitchat",
		band: null, // full-wheel bitchat hashing
		self: null, // system orange
		voice: "terse", // the classic terminal saying as little as it can (system.*_terse)
		module: true, // the dot's pulse (js/themes/bitchat.js)
	},
	{
		// blade runner 2049: joi's blossom pink against K's violet LA haze; you
		// glow in the orange of the vegas ruins.
		name: "blade-runner-blossom",
		band: { hue: 290, spread: 80, sat: 72, bri: 96 },
		self: "#ffa04d",
	},
	{
		// fallout: a 50s retro-future wasteland terminal - one green phosphor on a tube
		// that has been on since before the bombs (see "FALLOUT" in style.css).
		name: "fallout",
		// SHADES OF ONE GREEN, on purpose: a phosphor screen has one colour, so people
		// are told apart by how hot their beam burns rather than by hue. 112..148
		// keeps every name unmistakably the same green; the wide brightness jitter
		// (dim ember to full bloom) is what does the distinguishing.
		band: { hue: 130, spread: 36, sat: 78, bri: 82, briJitter: 36 },
		// you are the second phosphor - amber, the colour the terminal flags with
		self: "#ffb43c",
		// a phosphor theme without the tube is half a theme: picking it switches the
		// retro terminal setting on (see the theme picker in app.js). Only at the
		// moment it is picked - turn it off afterwards and it stays off.
		retro: true,
		voice: "terminal", // system lines as a mainframe prints them (system.*_terminal)
		sound: true, // key clicks and the geiger crackle on a mention
		module: true, // the tube's power-on, the rad meter and the sound (js/themes/fallout.js)
	},
	{
		// dune part two, giedi prime: the black sun's infrared monochrome - a
		// world with no color at all. everyone is a shade of gray; you burn white.
		name: "giedi-prime",
		patron: true,
		// No hue, and that is the point - the black sun scenes have no colour in them
		// at all, so widening a band here would be a different film. The variety has
		// to be LIGHT, which is exactly what the infrared photography does with it:
		// everyone lands somewhere between a mid grey and near-white rather than all
		// on one 80% grey with a couple of points of wobble.
		band: { hue: 0, spread: 0, sat: 0, bri: 72, briJitter: 54 },
		self: "#ffffff",
		voice: "ceremonial", // cold, formal system lines (system.*_ceremonial)
		module: true, // the black sun and its corona (js/themes/giedi-prime.js)
	},
	{
		// her: theodore's coral-and-cream world; you answer in samantha's calm
		// dusty blue. (light theme)
		name: "her-light",
		patron: true,
		// 332..56: theodore's red shirt at the bottom, the coral of the whole film in
		// the middle, and the warm ochre of the LA smog at the top. Saturation up and
		// lightness varying downward, for the reason spelled out on lumon below -
		// this is dark text on cream and only one of the two directions is safe.
		band: { hue: 14, spread: 84, sat: 68, bri: 54, briJitter: 26 },
		self: "#6f8fa6",
		voice: "tender", // warm, unhurried system lines (system.*_tender)
		module: true, // the sunlit paper, its dust and the growing sprig (js/themes/her-light.js)
	},
	{
		// severance: lumon's milky office light and MDR terminal teal; you are
		// kier's burnt orange. (light theme)
		name: "lumon-light",
		patron: true,
		// 163..237: the MDR terminal's teal at one end and the severed floor's cold
		// blue at the other.
		//
		// Hue alone was not enough here, and the reason is worth writing down: at
		// sat 45 the colours are close to grey, and two greys of different hue are
		// still two greys. So the saturation comes up and the lightness varies
		// DOWNWARD - a name may be darker than the band's centre, never lighter,
		// because lighter is the direction that stops being readable on Lumon's
		// milky white.
		band: { hue: 200, spread: 74, sat: 60, bri: 48, briJitter: 26 },
		self: "#b3552e",
		voice: "corporate", // polite, procedural system lines (system.*_corporate)
		module: true, // the number field and the sorting bins (js/themes/lumon-light.js)
	},
	{
		// the matrix: code-rain green on true black; the One reads as white light.
		// (why the greens run cold, and why the black is a true black, is with the
		// colours themselves in style.css)
		name: "matrix-neo",
		// 135 +/- 14 was a 28-degree slot: nominally per-user color, in practice one
		// green. This is 120..200 - real matrix green at the bottom end, through
		// spring green and aqua, and dipping into cyan-blue at the top, so a room
		// full of people reads as a range instead of a shade.
		band: { hue: 160, spread: 80, sat: 85, bri: 95 },
		self: "#f0fff9",
		retro: true, // code rain belongs on a tube: picking it switches the CRT layer on
		voice: "operator", // system lines off a hacker's shell (system.*_operator)
		module: true, // the rain behind the feed and lines that decode in (js/themes/matrix-neo.js)
	},
	{
		// guardians of the galaxy: quill's amber-gold 70s haze, milano engine
		// cyan for chrome, and the mask's glowing cyan for you.
		name: "star-lord",
		// 38 +/- 13 was one gold. The 70s haze this is named for is a whole warm end -
		// so 359..61 now: the ravager red at the bottom, quill's amber in the middle,
		// and the mixtape's yellow at the top.
		band: { hue: 30, spread: 62, sat: 85, bri: 98 },
		self: "#62e0ff",
		voice: "swagger", // cocky, upbeat system lines (system.*_swagger)
		module: true, // the starfield and the tape deck (js/themes/star-lord.js)
	},
	{
		// tron legacy: the grid's ice blue and identity-disc cyan; you carry
		// clu's orange.
		name: "tron-legacy",
		// 169..243, where it was 187..213. The grid is not one blue - the discs and
		// lightcycles run from the ice-teal of the arena, through the azure of the
		// streams, to the deep indigo the sea of simulation sits in. Clu's orange is
		// still reserved for you and is nowhere in this range.
		band: { hue: 206, spread: 74, sat: 80, bri: 98 },
		self: "#ffab24",
		voice: "program", // a program coming up on a network (system.*_program)
		module: true, // the grid floor, light trails, panel traces (js/themes/tron-legacy.js)
	},
];

let active = THEMES.find((t) => t.name === DEFAULT_THEME) || THEMES[0];

export function themeNames() {
	return THEMES.map((t) => t.name);
}

// A `patron` theme is for glub.chat nip-05 holders, like the gated flairs (flair.js).
// Listed for everybody, so it is known to exist; app.js decides who may wear it.
export function themeIsGated(name) {
	return !!THEMES.find((t) => t.name === name)?.patron;
}

// The active theme's identity - with its `light` variant merged in while the system is
// in light mode, for the one theme (bioluma) whose palette follows the system.
const prefersLight = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;
export function activeTheme() {
	if (active && active.light && prefersLight && prefersLight.matches) return { ...active, ...active.light };
	return active;
}
// the system switching appearance under a theme that follows it: the browser chrome
// colour has to follow too (the palette itself switches in css on its own)
prefersLight?.addEventListener?.("change", () => {
	if (active && active.light) syncThemeColor();
});

// "#rrggbb" -> { r, g, b }, for the themed self color
export function hexToRgb(hex) {
	const n = parseInt(hex.slice(1), 16);
	return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

// --- THEME STYLESHEETS ------------------------------------------------------------
//
// One <link id="themeCss"> holds the active theme's file. At launch the boot script in
// index.html document.write()s it straight after style.css - parser-inserted, so it
// is render-blocking like style.css itself and the first frame is already themed.
//
// Switching loads the new file in a second <link> while the page keeps painting the old
// theme, and only once it has arrived does the attribute flip - so there is never a
// frame of the new attribute over a sheet that is not there yet.
//
// OLD SHEETS ARE KEPT, never removed. Every rule in a theme file is scoped under its
// own html[data-theme="<name>"], so a sheet whose theme is not active matches nothing
// and costs nothing but its bytes. Removing it did cost something: in the iphone
// home-screen app (WebKit), taking the old sheet out in the same moment as the
// attribute flip left the screen half-restyled - some parts in the new theme, some
// still in the old, the edges in the old background - until a reload. Keeping the
// sheets makes a switch exactly what it was before theme files existed: an attribute
// flip over rules that are already loaded, which WebKit restyles reliably. Switching
// back to a theme already visited needs no fetch at all.
//
// THEME_CSS_V is the cache-buster for every theme file, set by the boot script (one
// place to bump, alongside style.css's ?v=).
const themeCssV = () => (typeof window !== "undefined" && window.GLUB_THEME_CSS_V) || "1";
const themeCssHref = (name) => `/css/themes/${name}.css?v=${themeCssV()}`;

function loadThemeCss(name) {
	const have = document.querySelector(`link[data-theme-css="${name}"]`);
	const take = (link) => {
		// the id names the active theme's link (the boot script's at launch); the rest
		// stay in the document, scoped out of play (above) - except one for a theme that
		// no longer exists (a saved name from before it was removed), which is dead weight
		document.querySelectorAll("link[data-theme-css]").forEach((l) => {
			if (l === link) return;
			if (!THEMES.some((t) => t.name === l.dataset.themeCss)) l.remove();
			else l.removeAttribute("id");
		});
		link.id = "themeCss";
	};
	if (have) {
		take(have);
		// at launch it is the boot script's link, render-blocking and long since in
		if (have.sheet) return Promise.resolve();
		return new Promise((res) => {
			have.addEventListener("load", res, { once: true });
			have.addEventListener("error", res, { once: true });
		});
	}
	return new Promise((res) => {
		const next = document.createElement("link");
		next.rel = "stylesheet";
		next.href = themeCssHref(name);
		next.dataset.themeCss = name;
		const done = () => {
			take(next);
			res();
		};
		// a file that fails still switches: the page falls back to :root rather than
		// keeping a theme the reader has just switched away from
		next.addEventListener("load", done, { once: true });
		next.addEventListener("error", done, { once: true });
		document.head.appendChild(next);
	});
}

// After the flip, every element's style is recomputed and the page repainted from the
// root down - insurance for WebKit, which can otherwise leave a composited layer or the
// root background (the strips behind the status bar and home indicator) painted in the
// old theme. A new value of an inherited custom property on <html> invalidates the style
// of everything under it; nothing reads --theme-epoch, it exists to change.
let epoch = 0;
function restyleAll() {
	const root = document.documentElement;
	root.style.setProperty("--theme-epoch", String(++epoch));
	void root.offsetHeight;
	requestAnimationFrame(() => root.style.setProperty("--theme-epoch", String(++epoch)));
}

// --- THEME MODULES -------------------------------------------------------------------
let activeModule = null; // the loaded js/themes/<name>.js of the active theme, or null
let applySeq = 0;
let ready = Promise.resolve();

async function swapModule(theme, picked, seq) {
	if (activeModule) {
		try {
			activeModule.leave?.();
		} catch (e) {
			console.warn("theme leave", e);
		}
		activeModule = null;
	}
	if (!theme.module) return;
	let mod = null;
	try {
		mod = await import(`./themes/${theme.name}.js?v=${themeCssV()}`);
	} catch (e) {
		console.warn("theme module", theme.name, e);
		return;
	}
	if (seq !== applySeq) return; // another theme was picked while this one loaded
	activeModule = mod;
	try {
		mod.enter?.({ picked });
	} catch (e) {
		console.warn("theme enter", e);
	}
}

// Tells the active theme's module that something happened. The events:
//   "retro"   { on }   the retro CRT layer was switched on or off by the reader
//   "message" { mine, dm? }  a chat or dm line arrived live (not history replaying)
//   "line"    { el, mine, system }  a live line's row has just been put in the feed
//                      (#terminal) - the element itself, for a theme that animates it
//   "mention" { dm? }  somebody else's live line is addressed to you: an @-mention
//                      (mention bombs excluded) or a dm. Follows its "message".
// Adding one: call themeEvent from the place in app.js where it happens, and list it
// here. A theme that does not care simply has no on(), or ignores the name.
export function themeEvent(name, detail = {}) {
	try {
		activeModule?.on?.(name, detail);
	} catch (e) {
		console.warn("theme event", name, e);
	}
}

// Applies a theme by name (exact match). Returns the theme, or null if the name is
// unknown (and changes nothing). `active` - and so the name colours - change at once;
// the attribute flips when the theme's stylesheet has loaded (see above), and
// themeReady() resolves after that and after its module has entered.
//
// picked: the reader chose it just now, rather than the app restoring it at launch -
// passed on to the module's enter(), for the moments a theme wants to make an entrance.
export function applyTheme(name, { picked = false } = {}) {
	const theme = THEMES.find((t) => t.name === name);
	if (!theme) return null;
	active = theme;
	const seq = ++applySeq;
	ready = loadThemeCss(theme.name).then(() => {
		if (seq !== applySeq) return;
		document.documentElement.setAttribute("data-theme", theme.name);
		restyleAll();
		syncThemeColor();
		return swapModule(theme, picked, seq);
	});
	return theme;
}

// resolves once the last applyTheme has painted and its module has entered
export function themeReady() {
	return ready;
}

// Keeps the browser's own chrome (address bar, ios status bar) matched to the page.
//
// Read back off the cascade rather than from a table here, so the colour is still
// written down in exactly one place. It has to run AFTER the attribute is set, and it
// is why this is not simply left to the boot script: at that point the stylesheet has
// not loaded and there is nothing to read.
function syncThemeColor() {
	const meta = document.querySelector('meta[name="theme-color"]');
	if (!meta) return;
	const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
	if (bg) meta.content = bg;
}

// THEME SOUND: one switch for every theme that has sounds (`sound: true`), on unless
// the reader turned it off. Shared rather than per theme: it answers "do I want my
// themes making noise", which is the same question under any of them. Read at the
// moment a sound would play, so flipping it needs no event.
const STORAGE_SOUND_KEY = "glub_theme_sound";
export function themeSoundOn() {
	try {
		return localStorage.getItem(STORAGE_SOUND_KEY) !== "false";
	} catch {
		return true;
	}
}
export function setThemeSound(on) {
	try {
		localStorage.setItem(STORAGE_SOUND_KEY, on ? "true" : "false");
	} catch {}
}

export function persistTheme(name) {
	localStorage.setItem(STORAGE_THEME_KEY, name);
}

// Boot. The page is ALREADY painted in the saved theme by this point - the boot script
// in index.html set the attribute before the stylesheet loaded. What is left is the
// half a stylesheet cannot do: bringing `active` into line, so user names hash into
// this theme's band rather than the default's, and pointing theme-color at it.
//
// A saved name that is no longer a theme resets to the default rather than being left
// on <html>, so a renamed or removed theme cannot strand the attribute.
export function initTheme() {
	const saved = localStorage.getItem(STORAGE_THEME_KEY);
	if (!applyTheme(saved || DEFAULT_THEME)) applyTheme(DEFAULT_THEME);
}
