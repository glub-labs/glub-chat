// Guild invites and channels in a url.

import { normalizeGuildName } from "../nostr/guild.js";
import { parseChannelArg } from "./channels.js";

// --- the channel in the address bar --------------------------------------------------
//
// glub.chat/#dr opens #dr. The part after "#" is the url's FRAGMENT, which a browser
// never sends to the server - so this needs nothing server-side, the site stays one
// static page, and which room a link points at is not something our logs ever see.
//
// Both directions: a link opens its channel (at launch, ahead of home, and live while
// the app is open), and the address bar follows you, so copying it shares the room
// you are in. replaceState, not pushState: the app keeps its own back trail, and a
// browser history entry per channel hop would make the back button walk through
// every room you ever passed through.
//
// Geohash and word channels only. A guild is a password room; the app never writes
// its name into the address bar, which is shared, synced and kept in browser history -
// an invite link (below) carries the name in, and is wiped as soon as it is read.
// GUILD INVITES: glub.chat/guild#gameroom opens the guilds panel with the name filled
// in. Only the name - the password is the guild, and it never goes in a link; the
// person invited types it, having been told it some other way. The name rides in the
// fragment for the same reason a channel does (never sent to the server, never in its
// logs), and is wiped from the address bar the moment it is read, so it is not left
// sitting in the tab, in history, or in the next link somebody copies from it.
//
// Read once, at module load, ahead of channelFromUrl - which would otherwise take
// "#gameroom" for a word channel and walk the reader into a public room of that name.
export const guildInvite = (() => {
	try {
		if (!/^\/guild\/?$/.test(location.pathname)) return null;
		let raw = String(location.hash || "").replace(/^#/, "");
		try {
			raw = decodeURIComponent(raw);
		} catch {}
		history.replaceState(history.state, "", "/");
		return normalizeGuildName(raw);
	} catch {
		return null;
	}
})();

export function guildInviteUrl(name) {
	return `${location.origin}/guild#${encodeURIComponent(name)}`;
}

export function channelFromUrl() {
	let raw = String(location.hash || "").replace(/^#/, "");
	if (!raw) return "";
	try {
		raw = decodeURIComponent(raw);
	} catch {} // "#%name" is not valid percent-encoding, and is meant literally
	return parseChannelArg(raw);
}
