import { verifyEvent, getEventHash } from "nostr-tools";

// the client's protocol.js imports nostr-tools from esm.sh (a browser URL Node
// can't resolve), so the api keeps its own tiny copy of the few helpers it
// needs rather than importing that module.

export const CHAT_KIND = 20000;
export const PRESENCE_KIND = 20001; // bitchat presence/announce ("i'm here") events
export const METADATA_KIND = 0; // nostr profile metadata (NIP-01 set_metadata)
export const NOTE_KIND = 1; // location notes: persistent geohash-tagged text notes
export const DELETE_KIND = 5; // NIP-09 deletion request
// glub's side channel (public/js/nostr/sidechannel.js): structured client-to-
// client messages that are not chat - reactions today, more later. Ephemeral,
// and invisible to native bitchat, which never asks a relay for this kind.
export const SIDE_KIND = 20002;

// NAMED CHANNELS (nymchat's kind 23333, a ["d", channel] tag instead of ["g", ...]).
// See public/js/nostr/protocol.js for what they are and public/js/channelkey.js for how
// they are spelled; this file only has to agree about the two things that cross the
// wire between us and our own client.
export const NAMED_KIND = 23333;

// The "%" IS THE CONTRACT with public/js/channelkey.js. The store keys chat by a plain
// text column, and the client asks for history by the same channel key it uses on
// screen - so as long as both sides prefix named channels identically, "%nymchat" is
// just another channel name to the database and to /api/history, and neither needed a
// schema or a query to learn what kind 23333 is. Change it here and it must change
// there in the same commit, or a client asks for rooms this api has filed elsewhere.
export const NAMED_PREFIX = "%";

export function getNamedChannel(ev) {
	return getTag(ev, "d");
}

// WHICH ROOM IS THIS EVENT IN, for either transport - the api-side twin of the
// client's channelKeyOf. Returns "" for anything with no room.
export function channelKeyOf(ev) {
	if (!ev) return "";
	if (ev.kind === NAMED_KIND) {
		const d = String(getNamedChannel(ev) || "").toLowerCase();
		return d ? NAMED_PREFIX + d : "";
	}
	return getGeohash(ev) || "";
}

// parse a kind-0 metadata event's JSON content into the fields we surface. only
// the display bits (name/about/picture/nip05), each length-capped. null if the
// event isn't usable.
export function parseProfile(ev) {
	if (!ev || ev.kind !== METADATA_KIND) return null;
	let data;
	try {
		data = JSON.parse(ev.content);
	} catch {
		return null;
	}
	if (!data || typeof data !== "object") return null;
	const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
	// the bio gets a generous cap; when it does overflow we keep the truncation
	// visible with a "... (N chars)" tail (N = the true original length) rather
	// than silently swallowing the rest.
	const ABOUT_MAX = 2000;
	const rawAbout = typeof data.about === "string" ? data.about : "";
	const about =
		rawAbout.length > ABOUT_MAX
			? `${rawAbout.slice(0, ABOUT_MAX).trimEnd()}... (${rawAbout.length} chars)`
			: rawAbout;
	return {
		name: str(data.display_name || data.displayName || data.name, 64),
		about,
		picture: str(data.picture, 512),
		banner: str(data.banner, 512),
		nip05: str(data.nip05, 128),
		website: str(data.website, 256),
		lud16: str(data.lud16, 128), // lightning address
		updated: typeof ev.created_at === "number" ? ev.created_at : 0, // revision token: bumps on every profile edit
	};
}

// first value of the first tag matching `key`, or "" if absent.
function getTag(ev, key) {
	const tags = Array.isArray(ev.tags) ? ev.tags : [];
	const t = tags.find((x) => Array.isArray(x) && x[0] === key);
	return t && typeof t[1] === "string" ? t[1] : "";
}

export function getGeohash(ev) {
	return getTag(ev, "g");
}

// Where a location note is: the most exact place it names (some apps tag one post at
// every size of cell), or "" when its g tags are not places at all. Plenty are not -
// group chats, backups and test rigs use the tag as a mailbox.
const PLACE = /^[0-9b-hjkmnp-z]{1,18}$/;
export function placeOfNote(ev) {
	let best = "";
	for (const t of Array.isArray(ev?.tags) ? ev.tags : []) {
		if (!Array.isArray(t) || t[0] !== "g") continue;
		const g = String(t[1] || "").trim().toLowerCase();
		if (PLACE.test(g) && (!best || (g.length > best.length && g.startsWith(best)))) best = g;
	}
	return best;
}

export function getName(ev) {
	return getTag(ev, "n");
}

// the NIP-40 expiration (unix secs) an event carries, or null.
export function noteExpiration(ev) {
	const raw = getTag(ev, "expiration");
	const n = Number(raw);
	return raw && Number.isFinite(n) ? n : null;
}

// the event ids a NIP-09 deletion (kind 5) references via its `e` tags.
export function deletionTargets(ev) {
	const tags = Array.isArray(ev.tags) ? ev.tags : [];
	return tags.filter((t) => Array.isArray(t) && t[0] === "e" && typeof t[1] === "string").map((t) => t[1]);
}

// --- NIP-13 proof of work -----------------------------------------------------
//
// Shared rather than kept where they started, in bot.mjs: the aggregator needs the
// same two answers to gate /api/publish, and a second copy of "how many leading zero
// bits does this id have" is a second chance to get it subtly wrong.

// leading zero BITS of an event id, which is what NIP-13 difficulty counts.
export function idDifficulty(idHex) {
	let bits = 0;
	for (const c of String(idHex || "")) {
		const nibble = parseInt(c, 16);
		if (Number.isNaN(nibble)) break;
		if (nibble === 0) {
			bits += 4;
			continue;
		}
		bits += nibble < 2 ? 3 : nibble < 4 ? 2 : nibble < 8 ? 1 : 0;
		break;
	}
	return bits;
}

// the difficulty an event's nonce tag COMMITS to (3rd element), or 0 if absent.
//
// Both numbers matter and neither is enough alone. The committed value is a claim
// anybody can write down; the id's actual difficulty is the work. An event is only
// mined if it did the work AND said it was going to - otherwise a lucky id, or a
// nonce tag claiming 30 over an id worth 4, would both pass for effort.
export function committedDifficulty(ev) {
	const tag = (Array.isArray(ev?.tags) ? ev.tags : []).find((t) => Array.isArray(t) && t[0] === "nonce");
	if (!tag) return 0;
	const n = parseInt(tag[2], 10);
	return Number.isFinite(n) ? n : 0;
}

// Mine a ["nonce", n, difficulty] tag for an UNSIGNED event.
//
// The nonce is part of the event, so it changes the id - which means it has to be
// settled before signing, not added to a finished event. Pass an unsigned event
// carrying its pubkey, push the returned tag onto its tags, then finalize.
//
// The client mines in a Worker because a browser must not block a keystroke on it.
// Here it is a plain loop, and it can be: at the difficulties this is used for the
// expected work is a few hundred hashes - microseconds - and node has nothing to
// keep responsive in between. `maxTries` is the guard against the tail, not the
// average: it fails OPEN, returning null so the caller sends unmined, on the same
// principle the client states outright - spam defence must never be the reason a
// message cannot go out.
//
// Expected tries is 2^difficulty, so the ceiling is 2^difficulty * 64: a run that
// unlucky is astronomically improbable and, if the difficulty is ever raised past
// what a synchronous loop should attempt, it bounds the damage to a slow reply
// rather than a stalled process.
export function mineNonceTag(unsigned, difficulty, { maxTries = 0 } = {}) {
	const target = Number(difficulty) || 0;
	if (target <= 0) return null;
	const limit = maxTries || Math.min(2 ** 24, 2 ** target * 64);
	const tag = ["nonce", "0", String(target)];
	const ev = { ...unsigned, tags: [...(unsigned.tags || []), tag] };
	for (let n = 0; n < limit; n++) {
		tag[1] = String(n);
		if (idDifficulty(getEventHash(ev)) >= target) return tag;
	}
	return null;
}

// The tag's name only. The rule about it moved to the client and stayed there.
//
// It used to be enforced here as well, on the principle that a rule deciding whether
// an event exists has to be the same rule on both sides. That principle still holds -
// it is precisely why the new rule is NOT enforced here. A build version is a fact
// about the client that wrote an event and the client that reads it; the api runs its
// own commit, restarted on its own schedule, and gating on that would drop traffic
// between two clients that agree with each other perfectly because a third party's
// checkout had moved. The api relays; it does not have an opinion about anyone's
// build.
export { GLUB_TAG, GLUB_CLIENT_TAG } from "../public/js/nostr/glubtag.js";

export { verifyEvent };
