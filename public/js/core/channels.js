// Channels by name and by place: labels, what a typed one means, how local a prefix is.

import { NAMED_KIND, getGeohash, getNamedChannel } from "../nostr/protocol.js";
import { getLocale, t } from "../i18n/index.js";
import { relayProximity } from "../nostr/relaygeo.js";
import { NAMED_PREFIX, channelLabel as channelLabelRaw } from "../channelkey.js";
import { MAX_GEO_LEN } from "./limits.js";
import { clipText } from "./text.js";
import { getRelayGeoLimit } from "./relay-geo.js";

// --- named channels: "%minecraft" ------------------------------------------------
// The rule itself lives in channelkey.js, because the i18n layer needs it too and must
// not import this file. Read it there; the short version is that "%" marks a room on
// the other transport (kind 23333) and is part of the channel key everywhere in here.

// channelkey.js takes a clip FUNCTION so it need not know about clipText; every caller
// in here wants a width. This is that adapter and nothing more.
export const channelLabel = (key, max = 0) => channelLabelRaw(key, max ? (s) => clipText(s, max) : null);

// WHICH ROOM IS THIS EVENT IN? The one place either transport is decoded, so nothing
// downstream has to know there are two. A `d` is clipped and lowercased the same way a
// `g` is: both are attacker-controlled strings off the wire.
export function channelKeyOf(ev) {
	if (ev && ev.kind === NAMED_KIND) {
		const d = String(getNamedChannel(ev) || "").toLowerCase().slice(0, MAX_GEO_LEN);
		return d ? NAMED_PREFIX + d : "";
	}
	return getGeohash(ev) || "";
}

// A relay url as a bare host: scheme and trailing slash off, everything else left
// exactly as the socket was opened to. The same shape !ping answers in (see
// prettyRelay in api/bot.mjs), deliberately - the two are answering the same
// question about the same network and reading one should teach you the other.
//
// "wss://" on the front of forty of these is forty times the same six characters, and
// what you are actually comparing between two rows is the host. A path or a port is
// kept: those DO distinguish one endpoint from another.
// HOW LOCAL THE RELAY WAS: the geofilter's own number, in front of the host.
//
// The geofilter ranks every relay by distance to the message's channel and drops
// anything past the reader's ceiling (see relayProximity and getRelayGeoLimit). The
// rank is shown as an ORDINAL - "3rd", "11th of 20" - because that is the one way of
// writing it that cannot be misread: a fraction like 11/20 reads as a score where more
// is better, and here it is the opposite. 1st is the nearest relay there is.
//
// "of 20" is the ceiling, and only while the filter is on: with it off there is no
// line to be measured against. It wears the relay label's own colour (see .relayBadge)
// rather than one of its own.
//
// Nothing at all when the rank cannot be had: a guild or a stream's room has no
// geohash, a named channel has no geography, the api's markers are not relays.
export function prefixLocality(el, url, ctx) {
	el.removeAttribute("title");
	delete el.dataset.locality;
	const geo = ctx && ctx.raw ? channelKeyOf(ctx.raw) : (ctx && ctx.geo) || "";
	const near = geo && !(ctx && (ctx.guild || ctx.live)) ? relayProximity(geo, url) : null;
	if (!near) return;
	const limit = getRelayGeoLimit();
	const rank = ordinal(near.rank);
	const score = document.createElement("span");
	score.className = "localityScore";
	score.textContent = limit ? t("actions.locality_of", { rank, n: limit }) : rank;
	el.textContent = "";
	el.append(score, ` · ${relayHost(url)}`);
	el.dataset.locality = String(near.rank);
	el.title = t(limit ? "actions.locality_hint" : "actions.locality_hint_off", {
		rank, geo: geo.startsWith(NAMED_PREFIX) ? geo : "#" + geo, n: limit, of: near.of, km: near.km.toLocaleString(getLocale() || undefined),
	});
}

// 1st, 2nd, 3rd, 11th - by the locale's ordinal rules, worded by i18n
const ordinalRules = new Map();
function ordinal(n) {
	const loc = getLocale() || "en";
	if (!ordinalRules.has(loc)) {
		try {
			ordinalRules.set(loc, new Intl.PluralRules(loc, { type: "ordinal" }));
		} catch {
			ordinalRules.set(loc, new Intl.PluralRules("en", { type: "ordinal" }));
		}
	}
	return t(`actions.ordinal_${ordinalRules.get(loc).select(n)}`, { n });
}

export function relayHost(url) {
	const s = String(url || "").trim();
	// the two markers the api records for an event it did not read from a relay: one
	// an assist client published straight through it, one its own bot wrote. Named
	// rather than printed raw, and in the same words !ping answers with.
	if (s === "api:publish") return t("actions.relay_api");
	if (s === "api:bot") return t("actions.relay_bot");
	if (s === "api:mesh") return t("actions.relay_mesh");
	return s.replace(/^wss?:\/\//i, "").replace(/\/+$/, "");
}

// --- home ---------------------------------------------------------------------------
//
// A remembered channel. If you have one, every launch opens it; if you do not, the client
// opens the global feed exactly as it always did.
//
// NOTHING HERE ASKS ANYBODY ANYTHING. Home is not resolved on launch - it is read off
// disk, and that is the whole of the launch path. It gets SET in one place only: turning
// on location services in settings, which is the one moment a reader has explicitly asked
// this client to find out where they are. Location services is off by default, so a new
// reader is never prompted and never has a home until they go and ask for one.
//
// It is a precision-2 geohash (bitchat's "region", ~1250km x 625km). Nothing sharper is
// ever stored or sent: the fix is truncated to two characters at the point it arrives and
// the coordinate itself goes nowhere.
//
// Decided ONCE and cached, so later launches cost nothing and the room is stable - a
// reader on a train does not get a different channel every time they open the tab, which
// is worth more here than being accurate to the mile in a cell that is 1250km across.
//
// TURNING LOCATION SERVICES OFF DOES NOT CLEAR IT. By then home is just a channel you
// have been opening into; forgetting it would eject somebody from their room as a side
// effect of a switch about tagging. Re-enabling re-derives it, which is the way to move.
export const REGION_PRECISION = 2;
const REGION_RE = /^[0-9b-hjkmnp-z]{2}$/;
const STORAGE_HOME_KEY = "glub_home";

export function readHome() {
	try {
		const v = String(localStorage.getItem(STORAGE_HOME_KEY) || "").toLowerCase();
		return REGION_RE.test(v) ? v : null;
	} catch {
		return null; // storage blocked: no home, which is a supported state
	}
}

export function writeHome(cell) {
	if (!REGION_RE.test(cell)) return false;
	try {
		localStorage.setItem(STORAGE_HOME_KEY, cell);
		return true;
	} catch {
		return false;
	}
}

// normalize a /mute or /unmute argument to a bare geohash: drop a leading "#",
// lowercase it, and require it to look like a geohash. "" if it doesn't.
export function parseChannelArg(arg) {
	const raw = arg.trim().toLowerCase();
	// "%name" is a named channel on the other transport (see NAMED_PREFIX). The "%" is
	// kept on the way out, because it IS the channel key everywhere in this client -
	// dropping it here would land you in the 20000 room of the same name, which is a
	// different room with different people in it.
	if (raw.startsWith(NAMED_PREFIX)) {
		const name = raw.slice(1);
		return /^[a-z0-9]{1,12}$/.test(name) ? NAMED_PREFIX + name : "";
	}
	const geo = raw.replace(/^#/, "");
	return /^[a-z0-9]{1,12}$/.test(geo) ? geo : "";
}
