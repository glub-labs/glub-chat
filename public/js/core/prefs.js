// The reader's settings: each one read from this device and saved back to it. What a
// setting DOES lives with whatever it changes; this is only what was chosen.

import { GLUB_CLIENT_TAG } from "../nostr/protocol.js";
import { graphemesOf } from "./text.js";

// client-side censorship (the settings-window toggles), persisted to localStorage.
// media: images blurred + tap-to-reveal (default on) vs auto-load (off).
// text: messages containing listed profanity collapse to a nameless
//   "* censored message *" placeholder, tap to reveal (default on).
const STORAGE_CENSOR_MEDIA = "glub_censor_media";
const STORAGE_CENSOR_TEXT = "glub_censor_text";
export const mediaSettings = { censorImages: localStorage.getItem(STORAGE_CENSOR_MEDIA) !== "false" };
// ON by default, read the same way the media blur above it is: anything but an
// explicit "false" means on, so a reader who has never opened settings gets it and
// one who turned it off keeps it off. `=== "true"` would have re-enabled it for
// everybody who had already said no, since their stored value is "false" either way
// - the asymmetry is the whole reason the two spellings are not interchangeable.
//
// The lock this used to carry is gone, and nobody's stored preference was written over
// while it was on - setCensorText refused to persist anything - so a reader who had
// turned it off before it landed comes back to it off, exactly as they left it.
export let censorMessages = localStorage.getItem(STORAGE_CENSOR_TEXT) !== "false";

export function setCensorMedia(on) {
	mediaSettings.censorImages = on;
	localStorage.setItem(STORAGE_CENSOR_MEDIA, on ? "true" : "false");
}

export function setCensorText(on) {
	censorMessages = on;
	localStorage.setItem(STORAGE_CENSOR_TEXT, on ? "true" : "false");
}

// "server assist": optional API-backed history/low-bandwidth mode. Phase 0 only
// persists the preference - nothing reads it yet. Defaults ON (per the plan:
// assist-by-default with automatic fallback to pure client when unavailable).
const STORAGE_ASSIST_KEY = "glub_assist";

export function getAssistEnabled() {
	// On unless the reader said otherwise. The stored "false" of anybody who turned it
	// off while it was whitelisted still reads as off, which is right - they turned it
	// off, and this change is about who MAY use assist, not about overriding who declined.
	return localStorage.getItem(STORAGE_ASSIST_KEY) !== "false";
}

export function setAssistEnabled(on) {
	localStorage.setItem(STORAGE_ASSIST_KEY, on ? "true" : "false");
}

// nostr profiles (avatars + bios) rely entirely on the api, so they're only ever
// enabled when server assist is too - and only actually usable once the api is
// reachable. On by default (like assist), so a plain load shows avatars/bios;
// only an explicit "false" opts out.
const STORAGE_PROFILES_KEY = "glub_profiles";

// Profiles used to require server assist, because the api owned the kind-0
// fetching and caching. It never had to: a kind-0 is an ordinary signed event on
// ordinary relays, and this client already talks to relays for chat, dms, notes
// and its own profile editor. So the setting stands on its own now, and the api
// is an accelerator rather than a prerequisite (see revalidateProfile).
//
// Pictures were the one piece held back, and they no longer are. /api/avatar and
// /api/banner proxy them where an api exists, and where none does the client loads the
// profile's own url - which does hand that host an ip, and is why it was declined
// before. Holding them back is what made off-assist profiles feel broken rather than
// private, and the mitigations that are actually available are applied instead: http(s)
// only, no referrer, lazy, and nothing at all when this switch is off. See
// profileFromRelays.
export function getProfilesEnabled() {
	return localStorage.getItem(STORAGE_PROFILES_KEY) !== "false";
}

export function setProfilesEnabled(on) {
	localStorage.setItem(STORAGE_PROFILES_KEY, on ? "true" : "false");
}

// "retro terminal": the CRT dressing - scanlines, vignette, phosphor glow, the
// topbar cursor + relay dot, the name-gate typewriter. purely cosmetic and
// CSS-gated on a `retro` class on <html> (see style.css). defaults OFF (clean
// modern skin); opting in brings the full terminal aesthetic. persisted in
// localStorage.
// the cross-client "client" tag: we stamp outgoing events with this so other
// nostr clients can show "via glub.chat", the way amethyst/primal/etc do. on by
// default; the settings toggle opts out (nothing is stamped when off).
// the same string the gate compares against - see glubtag.js
const GLUB_CLIENT = GLUB_CLIENT_TAG;
const STORAGE_CLIENT_KEY = "glub_client_tag";
// ...and what it reads, which /client can change. Separate key from the on/off switch
// above: they are different questions, and turning the tag off and on again should not
// forget what you called yourself.
const STORAGE_CLIENT_NAME_KEY = "glub_client_name";
// Counted in graphemes, not in UTF-16 units, or "15 characters" would mean seven emoji.
// Short on purpose: this is a byline other clients render inline next to a message, and
// a long one crowds out the message it is a footnote to.
export const CLIENT_TAG_MAX = 15;

export function getClientTagEnabled() {
	return localStorage.getItem(STORAGE_CLIENT_KEY) !== "false"; // default on
}

export function setClientTagEnabled(on) {
	localStorage.setItem(STORAGE_CLIENT_KEY, on ? "true" : "false");
}

// Anything a person can type, minus the things that are not really characters.
//
// This string is signed into an event and rendered by clients we have never seen, so
// what comes out has to be inert everywhere rather than merely safe in ours: newlines
// and control codes (a tag value spanning two lines breaks naive parsers, and ESC is an
// ANSI sequence in a terminal client), the bidi overrides (which can visually reverse
// surrounding text), and the zero-width space (an invisible tag reads as a blank byline
// nobody can account for). ZWJ and ZWNJ survive deliberately - the first is what holds
// an emoji sequence together and the second is load-bearing in Persian and Hindi.
export function sanitizeClientTag(raw) {
	const s = String(raw || "")
		.replace(/[\u0000-\u001f\u007f-\u009f]/g, "") // C0/C1 controls: newlines, NUL, ESC
		.replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "") // zero-width space, bidi overrides
		.replace(/\s+/g, " ")
		.trim();
	if (!s) return "";
	const g = graphemesOf(s);
	return g.length > CLIENT_TAG_MAX ? g.slice(0, CLIENT_TAG_MAX).join("") : s;
}

// what the tag reads: yours if you set one, ours otherwise
export function getClientTag() {
	try {
		return sanitizeClientTag(localStorage.getItem(STORAGE_CLIENT_NAME_KEY)) || GLUB_CLIENT;
	} catch {
		return GLUB_CLIENT;
	}
}

// Sanitized on the way in AND on the way out, deliberately. localStorage is
// hand-editable, so what was stored is not necessarily what this client wrote there.
export function setClientTag(raw) {
	const clean = sanitizeClientTag(raw);
	try {
		if (clean) localStorage.setItem(STORAGE_CLIENT_NAME_KEY, clean);
		else localStorage.removeItem(STORAGE_CLIENT_NAME_KEY);
	} catch {
		/* out of quota - the tag holds for this session */
	}
	return clean;
}

// the value to stamp on outgoing events (or null to omit the tag entirely)
export function outgoingClient() {
	return getClientTagEnabled() ? getClientTag() : null;
}

// "local tag": bitchat has no explicit local tag - the ABSENCE of the teleport
// tag reads as local. So "local tag on" just omits teleport from our events;
// off (default) keeps teleport, which is what a location-agnostic web client
// honestly is. Persisted, default off.
const STORAGE_LOCAL_KEY = "glub_local_tag";

export function getLocalTagEnabled() {
	return localStorage.getItem(STORAGE_LOCAL_KEY) === "true"; // default off
}

export function setLocalTagEnabled(on) {
	localStorage.setItem(STORAGE_LOCAL_KEY, on ? "true" : "false");
}

// --- location services -------------------------------------------------------
// The teleport tag answers exactly one question: are you actually IN the place
// you're posting to? The "local tag" switch answers it by hand, which means
// answering it once and then being wrong about every channel you visit afterwards.
// With this on, the browser answers it per message instead: your coordinate is
// encoded to a geohash at the CHANNEL's own precision and compared to the channel.
// Stand in #9q5cs and post to #9q5 and you're local; post to #dr5 from there and
// you're teleporting, and neither costs you a thought.
//
// The fix is cached rather than fetched on demand, because outgoingTeleport() is
// called synchronously while an event is being built - there is nowhere to await a
// coordinate, and a message must never wait on a gps lock. A watch keeps it current
// while the setting is on; a stale fix is treated as no fix at all, because claiming
// to be somewhere on the strength of a five-minute-old coordinate is exactly the
// claim this feature exists to stop making.
const STORAGE_GEO_KEY = "glub_location_services";

// OFF BY DEFAULT. It was briefly on, to resolve a home channel on first launch, and that
// is reverted: a permission prompt is the first thing a new reader met, before they had
// seen the app or had any reason to trust it with anything. Home is still here - it is
// just something you go and ask for rather than something you are asked for.
//
// `=== "true"` and not `!== "false"`: with the default off, only an explicit yes reads as
// on, and the readers who said yes while it was on-by-default have "true" stored and keep
// it. Nobody's answer changes meaning.
// HOME CHANNEL: whether a launch opens in your home geohash. ON unless turned off -
// but it only acts while location services is on, which is where home comes from (see
// the geoToggle handler). Off, every launch is the global feed, home or no home.
const STORAGE_HOME_CHANNEL_KEY = "glub_home_channel";
export function getHomeChannelEnabled() {
	try {
		return localStorage.getItem(STORAGE_HOME_CHANNEL_KEY) !== "false";
	} catch {
		return true;
	}
}
export function setHomeChannelEnabled(on) {
	try {
		localStorage.setItem(STORAGE_HOME_CHANNEL_KEY, on ? "true" : "false");
	} catch {}
}

export function getLocationServicesEnabled() {
	return localStorage.getItem(STORAGE_GEO_KEY) === "true";
}

export function setLocationServicesEnabled(on) {
	localStorage.setItem(STORAGE_GEO_KEY, on ? "true" : "false");
}

// whether we announce our own presence (kind-20001) in the channel we're viewing.
// on by default. off = you browse invisibly - others don't see you in their user
// list or "here" counts, and you still receive everyone else's presence + chat.
const STORAGE_PRESENCE_KEY = "glub_presence";

export function getPresenceEnabled() {
	return localStorage.getItem(STORAGE_PRESENCE_KEY) !== "false";
}

export function setPresenceEnabled(on) {
	localStorage.setItem(STORAGE_PRESENCE_KEY, on ? "true" : "false");
}

// Developer mode: show the protocol underneath the chat.
//
// Off by default and deliberately not discoverable from the message itself - it adds
// a "view json" row to the action popup that prints the signed event a message or a
// note actually arrived as. Everything this client draws is a reading of that event,
// and being able to see the reading and the source side by side is the difference
// between trusting the client and checking it.
//
// A mode rather than a permanently-present button because the popup is already eleven
// rows deep, and the answer to "what did they really send" is one almost nobody is
// asking. The name is the conventional one: other nostr clients put the same thing
// behind "developer mode" or "show raw event", and matching that is worth more than
// a cleverer word of our own.
const STORAGE_DEV_KEY = "glub_dev";

export function getDevMode() {
	return localStorage.getItem(STORAGE_DEV_KEY) === "true";
}

export function setDevMode(on) {
	localStorage.setItem(STORAGE_DEV_KEY, on ? "true" : "false");
}


const STORAGE_WL_PILL_KEY = "glub_wl_pill";
const STORAGE_WL_GLOBAL_KEY = "glub_wl_global";
const STORAGE_WL_FOCUSED_KEY = "glub_wl_focused";

// ON by default again. It still hides itself while the whitelist is empty (updateWlPill),
// so a first visit with no list sees nothing. Only "never touched it" changes meaning -
// somebody who turned it on reads "true" and stays on, and somebody who turned it off
// reads "false" and stays off. A default that silently overrode an explicit choice would
// be the one unforgivable way to do this.
function readWlPillEnabled() {
	return localStorage.getItem(STORAGE_WL_PILL_KEY) !== "false";
}

// The three positions, stored as themselves.
//
// These were BOOLEANS, back when the switch had two positions and "invert" was the off
// one behaving differently under developer mode. That had a hole in it nobody could get
// out of: with developer mode on, `!on` meant invert, so the plain unfiltered view was
// simply unreachable. A reader who wanted to see everything had to go and turn developer
// mode off to do it.
//
// So the stored value is the mode, and the button walks all three. The old booleans are
// read as what they meant - it is a setting people already have on disk, and losing it
// would silently re-filter their feed.
//
// OFF in both views by default. They used to be opposite - off in the global feed, on in
// a channel - on the theory that a channel is a conversation you only wanted with the
// people you chose. In practice that met every new reader with a channel that hid
// strangers before they had chosen anybody. The filter is now something you turn on,
// in either view, once you have a list worth filtering by. Stored choices are kept.
export const WL_MODES = ["on", "off", "invert"];

function readWlFilter(global) {
	const raw = localStorage.getItem(global ? STORAGE_WL_GLOBAL_KEY : STORAGE_WL_FOCUSED_KEY);
	if (WL_MODES.includes(raw)) return raw;
	if (raw === "true") return "on"; // the two-position era
	if (raw === "false") return "off";
	return "off";
}

// Held in memory, not read back off disk per call. entryVisible asks this once per row
// and rerenderTerminal walks the whole buffer, so a localStorage read here would be a
// synchronous disk touch per message on every view change.
export let wlPillEnabled = readWlPillEnabled();
// ONE position for both views now. They used to be remembered apart - the global feed
// and a focused channel each kept their own - which meant throwing the switch in one
// place and finding it the other way round in the next. The two variables are kept so
// every reader of them still works; they simply always hold the same value.
//
// Its own storage key. The first time it is read, it starts from what the global feed
// had (the view most people set it from), or the channel's if the global one was never
// touched; the old per-view keys are left alone.
const STORAGE_WL_SHARED_KEY = "glub_wl_mode";
function readSharedWlFilter() {
	const raw = localStorage.getItem(STORAGE_WL_SHARED_KEY);
	if (WL_MODES.includes(raw)) return raw;
	if (localStorage.getItem(STORAGE_WL_GLOBAL_KEY) !== null) return readWlFilter(true);
	return readWlFilter(false);
}
export let wlFilterGlobal = readSharedWlFilter();
export let wlFilterFocused = wlFilterGlobal;

export function setWlPillEnabled(on) {
	wlPillEnabled = !!on;
	localStorage.setItem(STORAGE_WL_PILL_KEY, wlPillEnabled ? "true" : "false");
}

// `global` is still accepted and no longer matters: both views share the one position
export function setWlFilter(global, mode) {
	const m = WL_MODES.includes(mode) ? mode : "off";
	wlFilterGlobal = m;
	wlFilterFocused = m;
	try {
		localStorage.setItem(STORAGE_WL_SHARED_KEY, m);
	} catch {}
}


// The big word the WoT switch throws across the screen (see flashWotLabel).
//
// ON by default, unlike retro below it, and the two defaults are opposite for a reason:
// the CRT layer is a costume nobody asked for, and this is the acknowledgement for a tap
// that changes who you can hear. Written `!== "false"` so an explicit off is the only
// thing that reads as off.
//
// It is the LABEL, not the filter. Off, the switch and everything downstream of it behave
// identically - it just stops announcing itself.
const STORAGE_WOT_LABELS_KEY = "glub_wot_labels";

export function getWotLabelsEnabled() {
	return localStorage.getItem(STORAGE_WOT_LABELS_KEY) !== "false";
}

export function setWotLabelsEnabled(on) {
	localStorage.setItem(STORAGE_WOT_LABELS_KEY, on ? "true" : "false");
}

// The splash screen at launch. On by default; the stored value is read by an inline
// script in index.html before the splash is painted, which is why this key name is
// written out there too.
const STORAGE_SPLASH_KEY = "glub_splash";

export function getSplashEnabled() {
	try {
		return localStorage.getItem(STORAGE_SPLASH_KEY) !== "false";
	} catch {
		return true;
	}
}

export function setSplashEnabled(on) {
	try {
		localStorage.setItem(STORAGE_SPLASH_KEY, on ? "true" : "false");
	} catch {}
}

// The tiled desktop layout (js/ui/desktop.js). On by default where the screen has room;
// the key is also read by the inline script in index.html, before first paint.
export const STORAGE_DESKTOP_KEY = "glub_desktop";
export function getDesktopEnabled() {
	try {
		return localStorage.getItem(STORAGE_DESKTOP_KEY) !== "false";
	} catch {
		return true;
	}
}

// inbound NIP-13 filter: drop events that don't carry at least this much
// proof-of-work. OFF by default and deliberately so - iOS bitchat doesn't mine
// at all, so any nonzero setting hides every iOS (and legacy-web) user, not
// just bots. it's the big gun for when a channel is actively under attack.
const STORAGE_POW_FILTER_KEY = "glub_pow_filter";

export function getPowFilter() {
	const n = parseInt(localStorage.getItem(STORAGE_POW_FILTER_KEY), 10);
	return Number.isFinite(n) && n > 0 ? Math.min(n, 32) : 0;
}

export function setPowFilter(n) {
	localStorage.setItem(STORAGE_POW_FILTER_KEY, String(n));
}
