import { finalizeEvent, verifyEvent } from "https://esm.sh/nostr-tools@2";
import { GLUB_TAG, GLUB_VERSION_FIELD } from "./glubtag.js";

// re-exported so the client can verify events the (untrusted) history api hands
// back - the api is a convenience transport, not an authority.
export { verifyEvent };

// bitchat's geohash channels ride on these two ephemeral nostr kinds:
// 20000 = chat message, 20001 = presence/announce.
export const CHAT_KIND = 20000;
export const PRESENCE_KIND = 20001;
// glub's side channel (see nostr/sidechannel.js). Listed here because WE want
// them; native bitchat asks for 20000/20001 only, which is precisely why these
// are invisible to it - a relay never sends a client a kind it did not request.
export const SIDE_KIND = 20002;

// NAMED CHANNELS, which are somebody else's idea and worth explaining.
//
// Nymchat (github.com/Spl0itable/NYM) is another client on this network. It splits
// channels by whether the NAME decodes as a geohash: one that does rides 20000 with a
// ["g", geohash] tag, exactly as bitchat's do, and one that does not rides kind 23333
// with a ["d", channel] tag instead. Their default landing room, "nymchat", is a named
// one - the geohash alphabet has no "a" in it, so that string could never be a place.
//
// We do NOT adopt that split. A word channel here stays on 20000 where it has always
// been, because moving it would make every #minecraft message we have ever sent
// invisible to the clients that already read it. 23333 is a SECOND transport we also
// listen to, so their rooms are reachable from here - written "%name" in this client to
// say that it is a different network under the same chat window.
//
// Still in nostr's ephemeral range (20000-29999), so relays are not obliged to store it
// and mostly do not - the same deal as everything else here.
export const NAMED_KIND = 23333;

// no `since` - relays are asked for whatever backlog of these ephemeral
// kinds they're still holding/rebroadcasting, capped by `limit`.
export function subscribeFilter(limit = 500) {
	return { kinds: [CHAT_KIND, PRESENCE_KIND, SIDE_KIND, NAMED_KIND], limit };
}

// "teleport" marks a message posted into a geohash we're not physically in -
// bitchat treats the tag's ABSENCE as "local" (there is no explicit local tag).
// This web client defaults to teleport (you pick any channel regardless of
// location), but the "local tag" setting can omit it to read as local instead.
// `client` (optional) stamps a ["client", name] tag - the informal convention
// nostr clients use to identify themselves ("client":"amethyst" etc). On by
// default, opt-out in settings. Attacker-controlled on the way IN, so anything
// reading it must escape + length-cap.
function geoTags(geohash, name, client, teleport = true) {
	const tags = [["g", geohash]];
	if (teleport) tags.push(["t", "teleport"]); // omitted => reads as "local"
	if (name) tags.push(["n", name]);
	if (client) tags.push(["client", client]);
	return tags;
}

// --- glub's own metadata, in one tag ----------------------------------------------
//
// Everything else on one of our events is native: `g` and `n` and `t` are bitchat's,
// `client` and `expiration` and `nonce` are nostr's. Only this is ours, and it used to
// take a tag per field:
//
//     ["glub","rich","..."], ["glub","fmt","..."], ["glub","flair","stars"]
//
// which put OUR namespace on three of a seven-tag event and made the client that wrote
// the message the loudest thing in it. One tag, with the fields as pairs after the
// name:
//
//     ["glub","rich","...","fmt","...","flair","stars"]
//
// Pairs rather than a JSON blob deliberately. A nostr tag is an array of strings, so
// pairs are the shape the format already has; a JSON string in slot 1 would arrive
// backslash-escaped and turn the one thing a person might actually want to read in the
// raw event into a wall of \" - which is the opposite of the point.
//
// THE OLD FORM STILL PARSES, and not by a compatibility branch - it is the same
// grammar. ["glub","fmt",X] read as pairs-from-index-1 gives exactly ("fmt", X), so a
// reader written for the new shape understands every event ever sent, and one written
// for the old shape still finds the first field of a new one. Which is why the tag
// keeps the name "glub": renaming it to "glub_meta" would break every deployed reader
// to gain nothing this does not already have.
// re-exported from the dependency-free module the api shares - see glubtag.js
export { GLUB_TAG, GLUB_VERSION_FIELD, GLUB_CLIENT_TAG, hasGlubTag, claimsGlubClient, glubVersion, glubVersionOk } from "./glubtag.js";

// A whitelist, and the write order. Explicit rather than derived from the object, for
// two reasons: an unknown key is not something we should be signing, and old readers
// take the FIRST field of a consolidated tag - so `rich` leads, because it is the one
// that carries the actual message and the others are decoration around it.
const GLUB_FIELDS = ["rich", "fmt", "flair"];

// The tag, or null when there is nothing to say - callers push only a truthy result, so
// an event with no glub metadata carries no glub tag at all rather than an empty one.
export function glubTag(meta) {
	const tag = [GLUB_TAG];
	for (const field of GLUB_FIELDS) {
		const v = meta && meta[field];
		if (typeof v === "string" && v) tag.push(field, v);
	}
	// The build, LAST and not first, which is the whole reason the order above is
	// written down rather than derived. A reader written for the original three-tag
	// shape takes the first pair it finds; leading with the version would hand it
	// ("v", <sha>) and lose the message's own formatting to a field it has never heard
	// of. At the end it is invisible to those readers and exactly where the gate looks.
	//
	// Stamped even when there is nothing else to say. An event with only a version is
	// still a glub event making a claim about which build wrote it, and that claim is
	// what the gate reads - a message with no formatting is not a message with no
	// provenance.
	const build = meta && meta[GLUB_VERSION_FIELD];
	if (typeof build === "string" && build) tag.push(GLUB_VERSION_FIELD, build);
	return tag.length > 1 ? tag : null;
}

// Read them back, from either shape and from any number of tags.
//
// First wins. A second `glub` tag naming a field the first already set is ignored
// rather than allowed to overwrite it, so nothing is gained by appending a tag to an
// event that already has one - the values a reader uses are the ones that came first,
// and every guard downstream (rich must strip to `content`, fmt is sanitized, flair is
// resolved against a whitelist) still applies to whatever comes back from here.
export function glubMeta(ev) {
	const out = {};
	for (const tag of (ev && ev.tags) || []) {
		if (!Array.isArray(tag) || tag[0] !== GLUB_TAG) continue;
		// i + 1 < length, so a dangling key with no value at the end is dropped rather
		// than read as a field set to undefined
		for (let i = 1; i + 1 < tag.length; i += 2) {
			const k = tag[i];
			const v = tag[i + 1];
			if (typeof k === "string" && typeof v === "string" && !(k in out)) out[k] = v;
		}
	}
	return out;
}

// --- NIP-10: what a note is answering ---------------------------------------------
//
// A kind 1 says what it replies to with `e` tags, and there are two schemes in the
// wild. Both have to be read, because both are still being written.
//
// MARKED (what NIP-10 asks for now): each e tag carries a marker in slot 3 -
// "root", "reply" or "mention".
//
//     ["e", <root id>,  <relay>, "root"]
//     ["e", <parent id>, <relay>, "reply"]
//
// The parent is the "reply" one. A note answering the top of a thread carries ONLY
// a root marker and no reply marker at all - it is replying TO the root - and reading
// that as "not a reply" is the single most common way to get this wrong.
//
// POSITIONAL (deprecated, still everywhere): no markers. One e tag means that is the
// parent; two or more mean the first is the root and the LAST is the parent.
//
// A "mention" marker is neither: it is the old way of quoting, and treating it as a
// parent turns every quote into a reply.
//
// Unmarked tags mixed in among marked ones are ignored rather than guessed at - the
// events in the wild that do this (see the third `e` in a typical Amethyst reply)
// carry the answer in the markers, and inventing a rule for the leftovers would
// mostly invent wrong ones.
const HEX64 = /^[0-9a-f]{64}$/;

// Relay hints are attacker-supplied strings that go straight into a WebSocket url, and
// they arrive malformed in practice - "wss://relay.primal.net/|" is a real example from
// a real client. Anything that is not a plain ws/wss url is dropped rather than tried.
export function cleanRelayHint(raw) {
	const s = String(raw || "").trim().replace(/[|,;\s]+$/, "");
	if (!/^wss?:\/\/[^\s"'<>]+$/i.test(s)) return "";
	try {
		const u = new URL(s);
		if (u.protocol !== "ws:" && u.protocol !== "wss:") return "";
		return u.toString();
	} catch {
		return "";
	}
}

function eTags(ev) {
	return (ev?.tags || []).filter((t) => Array.isArray(t) && t[0] === "e" && HEX64.test(String(t[1] || "").toLowerCase()));
}

// { id, relay, root } - the event this one is a reply to - or null if it is not a
// reply. `root` is the thread's first message, which may be the same id.
export function replyTarget(ev) {
	const tags = eTags(ev);
	if (!tags.length) return null;
	const marker = (t) => String(t[3] || "").toLowerCase();
	const marked = tags.filter((t) => ["root", "reply", "mention"].includes(marker(t)));
	let parent = null;
	let root = null;
	if (marked.length) {
		root = marked.find((t) => marker(t) === "root") || null;
		parent = marked.find((t) => marker(t) === "reply") || root;
		// every marked tag is a mention: quotes, not a reply
		if (!parent) return null;
	} else {
		root = tags[0];
		parent = tags.length === 1 ? tags[0] : tags[tags.length - 1];
	}
	const id = String(parent[1]).toLowerCase();
	return { id, relay: cleanRelayHint(parent[2]), root: root ? String(root[1]).toLowerCase() : id };
}

// Relay hints this event offers for other events, by id: its own `e` tags and its
// NIP-18 `q` (quote) tags. A "nostr:nevent1..." in the body often carries no hints of
// its own while the `q` tag beside it names exactly where the thing lives - so the two
// are read together rather than trusting whichever the body happened to use.
export function eventRelayHints(ev) {
	const out = new Map();
	const add = (id, relay) => {
		const key = String(id || "").toLowerCase();
		if (!HEX64.test(key)) return;
		const url = cleanRelayHint(relay);
		if (!out.has(key)) out.set(key, []);
		if (url && !out.get(key).includes(url)) out.get(key).push(url);
	};
	for (const t of ev?.tags || []) {
		if (!Array.isArray(t)) continue;
		if (t[0] === "e" || t[0] === "q") add(t[1], t[2]);
	}
	return out;
}

// build/sign are split so events can be worked on between the two steps -
// NIP-13 mining appends a nonce tag to the UNSIGNED event (the nonce changes
// the id, so it must be settled before signing). created_at is stamped at
// build time and must not change afterwards for the same reason.
// `rich`, `fmt` and `flair` (all optional) are glub's own metadata, and they travel
// together in the single `glub` tag above rather than in three tags of their own.
// `rich` is the raw "&"-coded message text, which native clients ignore (they render
// the plaintext `content`) and glub prioritizes - see format.js. `fmt` is the sender's
// line TEMPLATE, "&"-coded decoration around {name}/{tag}/{msg} placeholders, kept a
// separate field from `rich` on purpose: `rich` still has to strip exactly to
// `content` so it can never show something native does not, while the template is pure
// decoration glub substitutes the guarded body into at render time. `flair` names a
// preset ambient line effect (see flair.js). Three fields, read independently, one tag.
// A message into a NAMED channel (see NAMED_KIND). The tag set is deliberately not
// buildChatEvent's:
//
//   no `g`        the channel is not a place. A ["g","minecraft"] would be a lie to
//                 every client that decodes that tag into coordinates.
//   no `t`        teleport says "I am not physically in this geohash", which is not a
//                 statement a room with no location can make. Nymchat's own sender
//                 omits it here too.
//   no `ms`       their millisecond ordering tag. OPTIONAL by their own code, which
//                 falls back to created_at and refuses sub-second ordering unless BOTH
//                 messages carry one ("cross-client ordering can't be flipped by one
//                 peer's missing 'ms' tag" - their messages.js). So leaving it off
//                 costs only the tie-break between two messages in the same second,
//                 and buys not stamping a millisecond clock onto every line.
//
// The glub tag and `client` stay, as they do on everything else we send: nymchat
// ignores tags it does not know, and OUR build gate needs the version stamp to let the
// message back in when it echoes off a relay.
export function buildNamedChatEvent({ content, channel, name, pk, client, rich, fmt, flair, build }) {
	const tags = [["d", channel]];
	if (name) tags.push(["n", name]);
	if (client) tags.push(["client", client]);
	const glub = glubTag({ rich, fmt, flair, v: build });
	if (glub) tags.push(glub);
	return {
		kind: NAMED_KIND,
		created_at: Math.floor(Date.now() / 1000),
		tags,
		content,
		pubkey: pk,
	};
}

// the `d` of a named-channel event, or "" - the counterpart of getGeohash
export function getNamedChannel(ev) {
	return getTag(ev, "d") || "";
}

export function buildChatEvent({ content, geohash, name, pk, client, teleport = true, rich, fmt, flair, build }) {
	const tags = geoTags(geohash, name, client, teleport);
	const glub = glubTag({ rich, fmt, flair, v: build });
	if (glub) tags.push(glub);
	return {
		kind: CHAT_KIND,
		created_at: Math.floor(Date.now() / 1000),
		tags,
		content,
		pubkey: pk,
	};
}

// a presence/announce heartbeat: "i'm in this geohash". Same tag conventions as
// a chat message (g + teleport + n) but the ephemeral 20001 kind and empty
// content - the name in the `n` tag is the whole payload.
export function buildPresenceEvent({ geohash, name, pk, client, teleport = true, build }) {
	const tags = geoTags(geohash, name, client, teleport);
	// A heartbeat carries no metadata of its own, so before the gate learned to read the
	// `client` tag it had nothing on it to version and passed untouched. Now that
	// claiming to be this client is enough to be asked, presence has to answer - and a
	// heartbeat that could not would take every glub name out of everyone else's roster
	// while the messages beside them arrived fine.
	const glub = glubTag({ v: build });
	if (glub) tags.push(glub);
	return {
		kind: PRESENCE_KIND,
		created_at: Math.floor(Date.now() / 1000),
		tags,
		content: "",
		pubkey: pk,
	};
}

// bitchat's "location notes": persistent (stored) kind-1 text notes tagged to a
// geohash, optionally expiring via NIP-40. Unlike chat (ephemeral 20000) these
// stick around on relays, so a channel accrues a little bulletin board. Deletes
// are NIP-09 kind-5. No teleport tag and no PoW - matches native exactly.
export const NOTE_KIND = 1;
// NIP-22 comment. Its threading is NOT NIP-10's: the ROOT scope goes in uppercase
// tags (E/A/I/K/P) and the immediate parent in lowercase (e/a/i/k/p) - so a comment
// carries one lowercase `e` naming its parent and no marker at all. replyTarget reads
// that correctly through its positional branch (a single unmarked `e` IS the parent),
// and the uppercase tags are ignored because the scan is case-sensitive.
//
// Worth being explicit about what this kind is FOR, because it is easy to over-apply:
// NIP-22 is for commenting on things that are not kind 1 - articles, files, urls,
// podcasts. A reply to a kind 1 note stays a kind 1 under NIP-10, which is what every
// client threading kind-1 conversations still reads. We publish no threaded replies of
// either sort today (our chat replies are bitchat's quoted-text form), so this is here
// to be READ, not written.
export const COMMENT_KIND = 1111;
// long-form article (NIP-23), and the live-activity chat kind - both turn up as the
// parent of a comment, and both have body text a small card can show
export const LONGFORM_KIND = 30023;

// What a quote card or a reply parent is allowed to be.
//
// A whitelist rather than "whatever came back": an id can name any event, and a kind 0
// or a contact list rendered as a note would put raw JSON on screen. These are the
// kinds that carry something a reader recognises as a message.
export const QUOTABLE_KINDS = new Set([NOTE_KIND, COMMENT_KIND, CHAT_KIND, LONGFORM_KIND]);
export const DELETE_KIND = 5;

// build an unsigned location note. expiresAt is a unix-seconds number or null
// (null = never expires). name goes in an `n` tag like chat. `rich` (optional)
// is glub's "&"-code raw text, carried in the `glub` tag native ignores and glub
// prioritizes over the plaintext `content` - same scheme as chat. A note has no
// template or flair today, so its glub tag holds the one field.
// `createdAt` (unix secs) backdates the note. Only the geotag flow passes it, where
// the timestamp is read out of a photo's exif rather than being "now" - a picture
// taken in 2008 is a note ABOUT 2008, and stamping it with the upload time would
// throw away the one fact that made it worth posting.
// NIP-10 threading tags for a reply, in the "marked" form every current client reads.
//
// `target` is what replyTarget() hands back for the note being answered, plus its
// author: { id, root, relay, pubkey }. Two shapes, and the difference matters:
//
//   answering the top of a thread   ->  one e tag, marked "root"
//   answering a reply within one    ->  the thread's root marked "root",
//                                       AND the note itself marked "reply"
//
// The second tag is what stops a client drawing the answer as a child of the root
// rather than of the note you actually tapped. Writing "reply" on its own is also
// wrong - a reader who arrives at the leaf has no way back up to the thread.
//
// The p tag is not decoration: it is the whole notification mechanism. A reply with
// perfect e tags and no p tag threads correctly in a client the author never opens.
export function replyTags({ id, root, relay, pubkey } = {}) {
	if (!HEX64.test(String(id || "").toLowerCase())) return [];
	const at = String(id).toLowerCase();
	const top = HEX64.test(String(root || "").toLowerCase()) ? String(root).toLowerCase() : at;
	const hint = cleanRelayHint(relay) || "";
	const tags = top === at ? [["e", at, hint, "root"]] : [["e", top, hint, "root"], ["e", at, hint, "reply"]];
	if (HEX64.test(String(pubkey || "").toLowerCase())) tags.push(["p", String(pubkey).toLowerCase()]);
	return tags;
}

// the text with each imeta url not already in it appended on a line of its own
function withMediaUrls(text, imetas) {
	let out = String(text || "");
	const add = [];
	for (const tag of imetas) {
		const url = String(tag[1] || "").replace(/^url /, "");
		if (url && !out.includes(url) && !add.includes(url)) add.push(url);
	}
	if (!add.length) return out;
	out = out.replace(/\s+$/, "");
	return (out ? out + "\n" : "") + add.join("\n");
}

export function buildNoteEvent({ content, geohash, name, pk, expiresAt = null, client, rich, createdAt = null, build, replyTo = null, media = [] }) {
	const tags = [["g", geohash]];
	// straight after the g tag: a reply is still a note in a place, and the threading
	// tags are the next most important thing about it
	if (replyTo) tags.push(...replyTags(replyTo));
	if (name) tags.push(["n", name]);
	if (expiresAt) tags.push(["expiration", String(Math.floor(expiresAt))]);
	if (client) tags.push(["client", client]);
	// Photos ride as NIP-92 imeta tags AND as their urls on lines of their own at the
	// end of the text. NIP-92 is explicit that an imeta tag describes a url that IS in
	// the content: most clients (Nostur, Damus, Primal, Amethyst) find media by its
	// link in the text and use imeta only to lay it out, so a photo that lived in the
	// tag alone - bitchat 2.0's convention, which this used to follow - showed up
	// there as an empty post. The cost is bitchat drawing the link as text under the
	// picture; glub hides a link that duplicates a picture it is showing.
	const imetas = [];
	for (const m of (media || []).slice(0, NOTE_MEDIA_MAX)) {
		const tag = imetaTag(m);
		if (tag) imetas.push(tag);
	}
	const body = withMediaUrls(content, imetas);
	// the formatted copy says the same thing as the text, links included - the reader
	// only trusts it while stripping its formatting gives the text back exactly
	const glub = glubTag({ rich: rich ? withMediaUrls(rich, imetas) : rich, v: build });
	if (glub) tags.push(glub);
	tags.push(...imetas);
	return {
		kind: NOTE_KIND,
		created_at: Number.isFinite(createdAt) ? Math.floor(createdAt) : Math.floor(Date.now() / 1000),
		tags,
		content: body,
		pubkey: pk,
	};
}

export function makeNote({ content, geohash, name, expiresAt, sk, pk, client, rich, createdAt, replyTo, media }) {
	return signEvent(buildNoteEvent({ content, geohash, name, pk, expiresAt, client, rich, createdAt, replyTo, media }), sk);
}

// --- photos on a note: NIP-92 imeta -------------------------------------------------
//
// bitchat 2.0 stopped putting a photo's url in the note text. The picture travels as
//   ["imeta", "url https://...", "m image/jpeg", "x <sha256>", "size <bytes>", "dim WxH"]
// and the text is only what the person wrote. bitchat shows at most four, only
// images, only over https from a public host, and only with a valid sha256 - which
// it checks against the downloaded bytes. We send exactly that shape.
//
// Reading is a little looser than bitchat, on purpose: plenty of nostr clients put
// imeta on ordinary notes, and a missing `x` is no reason for US to hide a picture
// (we do not verify the bytes; the browser loads the url like any other image).
// Notes from before this - and from clients that never adopted it - keep their urls
// in the text, and those still render from there; the renderer de-duplicates the two.
export const NOTE_MEDIA_MAX = 4;

function publicHttpsUrl(raw) {
	const s = String(raw || "").trim();
	if (!s || s.length > 1024) return "";
	let u;
	try {
		u = new URL(s);
	} catch {
		return "";
	}
	if (u.protocol !== "https:") return "";
	const h = u.hostname.toLowerCase();
	if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return "";
	if (/^(127\.|10\.|192\.168\.|0\.|169\.254\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h === "[::1]") return "";
	return u.href;
}

export function imetaTag({ url, mime, sha256, size, dim } = {}) {
	const href = publicHttpsUrl(url);
	if (!href || !/^[0-9a-f]{64}$/.test(String(sha256 || ""))) return null;
	const tag = ["imeta", `url ${href}`, `m ${mime || "image/jpeg"}`, `x ${sha256}`];
	if (Number(size) > 0) tag.push(`size ${Math.floor(Number(size))}`);
	if (/^\d{1,6}x\d{1,6}$/.test(String(dim || ""))) tag.push(`dim ${dim}`);
	return tag;
}

// What an imeta tag describes, when it does not say. NIP-92 makes `m` optional and
// plenty of clients leave it off - Damus among them, for its videos - so "no m" cannot
// mean "a picture": a .mov described that way used to be drawn as a broken image AND,
// from the url in the text, as the video it is. The file's extension decides instead.
const IMETA_VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)$/i;
const IMETA_AUDIO_EXT = /\.(m4a|mp3|wav|aac|opus|oga|ogg|flac)$/i;
function imetaMime(f, url) {
	const m = String(f.m || "").toLowerCase().slice(0, 64);
	if (m) return m;
	let path = url;
	try {
		path = new URL(url).pathname;
	} catch {}
	if (IMETA_VIDEO_EXT.test(path)) return "video/*";
	if (IMETA_AUDIO_EXT.test(path)) return "audio/*";
	return "image/jpeg";
}

// every imeta tag on the event as { url, mime, fields }, valid public urls only, once each
function imetaEntries(ev) {
	const out = [];
	const seenUrls = new Set();
	for (const tag of ev?.tags || []) {
		if (!Array.isArray(tag) || String(tag[0]).toLowerCase() !== "imeta") continue;
		const f = {};
		for (const field of tag.slice(1)) {
			const str = String(field || "");
			const sp = str.indexOf(" ");
			if (sp <= 0) continue;
			const key = str.slice(0, sp).toLowerCase();
			if (!(key in f)) f[key] = str.slice(sp + 1).trim();
		}
		const url = publicHttpsUrl(f.url);
		if (!url || seenUrls.has(url)) continue;
		seenUrls.add(url);
		out.push({ url, mime: imetaMime(f, url), fields: f });
	}
	return out;
}

// { video: [url], audio: [url] } - the clips a note's imeta tags describe, at most
// NOTE_MEDIA_MAX of each. Merged with the urls in the note's text by whoever draws it,
// and drawn once: the tag is the authoritative copy of a url that is in both.
export function notePlayable(ev) {
	const video = [];
	const audio = [];
	for (const { url, mime } of imetaEntries(ev)) {
		if (mime.startsWith("video/") && video.length < NOTE_MEDIA_MAX) video.push(url);
		else if (mime.startsWith("audio/") && audio.length < NOTE_MEDIA_MAX) audio.push(url);
	}
	return { video, audio };
}

// [{ url, mime, sha256, dim }] - the note's imeta images, at most NOTE_MEDIA_MAX.
export function noteMedia(ev) {
	const out = [];
	for (const { url, mime, fields: f } of imetaEntries(ev)) {
		if (!mime.startsWith("image/")) continue;
		const item = { url, mime };
		if (/^[0-9a-f]{64}$/i.test(f.x || "")) item.sha256 = f.x.toLowerCase();
		if (/^\d{1,6}x\d{1,6}$/.test(f.dim || "")) item.dim = f.dim;
		out.push(item);
		if (out.length >= NOTE_MEDIA_MAX) break;
	}
	return out;
}

// Video previews a post supplies: an imeta tag for a VIDEO that names a still to show
// before play (NIP-92's `image`, or the `thumb` some hosts write). [{ url, image }].
export function videoPosters(ev) {
	const out = [];
	for (const tag of ev?.tags || []) {
		if (!Array.isArray(tag) || String(tag[0]).toLowerCase() !== "imeta") continue;
		const f = {};
		for (const field of tag.slice(1)) {
			const str = String(field || "");
			const sp = str.indexOf(" ");
			if (sp > 0 && !(str.slice(0, sp).toLowerCase() in f)) f[str.slice(0, sp).toLowerCase()] = str.slice(sp + 1).trim();
		}
		const url = publicHttpsUrl(f.url);
		const image = publicHttpsUrl(f.image || f.thumb);
		const isVideo = String(f.m || "").toLowerCase().startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(url);
		if (url && image && isVideo) out.push({ url, image });
		if (out.length >= NOTE_MEDIA_MAX) break;
	}
	return out;
}

// bitchat's "urgent" flag on a note: ["t", "urgent"]
export function isUrgentNote(ev) {
	return (ev?.tags || []).some((t) => Array.isArray(t) && String(t[0]).toLowerCase() === "t" && String(t[1] || "").toLowerCase() === "urgent");
}

// --- reactions on a note: NIP-25 kind 7 ---------------------------------------------
//
// bitchat 2.0's shape: ["g", <the place>], ["e", <note id>], ["p", <note author>],
// content one emoji. The g tag is what lets a place's single #g subscription carry
// its reactions along with its notes. "" and "+" mean a heart, "-" (a downvote) is
// not shown, and anything that is not a single emoji is refused so arbitrary text
// cannot pose as a reaction chip - all three as bitchat does it.
export const REACTION_KIND = 7;

export function normalizeReaction(raw) {
	const s = String(raw ?? "").trim();
	if (!s || s === "+") return "\u2764\uFE0F";
	if (s === "-") return null;
	if (new TextEncoder().encode(s).length > 16) return null;
	let count = 0;
	try {
		count = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].length;
	} catch {
		count = [...s].length;
	}
	if (count !== 1) return null;
	return /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\uFE0F/u.test(s) ? s : null;
}

// the note a reaction is about: its FIRST e tag, as bitchat reads it
export function reactionTarget(ev) {
	const e = (ev?.tags || []).find((t) => Array.isArray(t) && t[0] === "e" && /^[0-9a-f]{64}$/i.test(String(t[1] || "")));
	return e ? String(e[1]).toLowerCase() : "";
}

export function makeNoteReaction({ emoji, noteId, notePubkey, geohash, sk, pk }) {
	const tags = [["g", geohash], ["e", noteId]];
	if (/^[0-9a-f]{64}$/i.test(String(notePubkey || ""))) tags.push(["p", String(notePubkey).toLowerCase()]);
	return signEvent({ kind: REACTION_KIND, created_at: Math.floor(Date.now() / 1000), tags, content: emoji, pubkey: pk }, sk);
}

// a NIP-09 deletion request for one of your own notes (relays that honor it drop
// the referenced event; we also drop it locally regardless).
// `extraTags` rides alongside the mandatory ["e", target]. Guilds use it to carry the
// frequency tag, without which members - who subscribe by frequency, not by event id -
// would never see that a message had been withdrawn.
export function makeDeleteEvent({ eventId, sk, pk, extraTags = [] }) {
	return signEvent(
		{
			kind: DELETE_KIND,
			created_at: Math.floor(Date.now() / 1000),
			tags: [["e", eventId], ...extraTags],
			content: "",
			pubkey: pk,
		},
		sk,
	);
}

// the NIP-40 expiration (unix secs) an event carries, or null.
export function noteExpiration(ev) {
	const raw = getTag(ev, "expiration");
	const n = Number(raw);
	return raw && Number.isFinite(n) ? n : null;
}

// NIP-01 profile metadata: a replaceable kind-0 whose content is a JSON
// "directory" of your public profile fields (name/about/picture/banner/lud16/
// nip05/...). Editing = publish a fresh kind-0 with the full merged JSON; relays
// keep only the newest per pubkey. Doesn't ride the geohash chat relays - it
// belongs on general/profile relays (see profile.js).
export const METADATA_KIND = 0;

// build an unsigned kind-0. `content` is the pre-stringified JSON directory; the
// caller owns merging existing fields so nothing gets clobbered. `client`
// optionally stamps the same ["client", name] tag as chat/notes.
export function buildProfileEvent({ content, pk, client }) {
	const tags = [];
	if (client) tags.push(["client", client]);
	return {
		kind: METADATA_KIND,
		created_at: Math.floor(Date.now() / 1000),
		tags,
		content,
		pubkey: pk,
	};
}

export function makeProfileEvent({ content, sk, pk, client }) {
	return signEvent(buildProfileEvent({ content, pk, client }), sk);
}

// NIP-02 contact list: a replaceable kind-3 whose ["p", pubkey, relay, petname] tags
// are everyone you follow. Same relays and same "newest wins" rule as kind-0.
//
// `tags` and `content` are passed straight through from the caller because they are
// the caller's to own: an edit is a read-modify-write of somebody's existing list,
// unknown tags and all, and this must never be the layer that decides to drop
// something it didn't recognise. No `client` tag either - it would be one more tag
// appearing in a list other clients render, for no benefit to the reader.
// See nostr/contacts.js for the read-modify-write itself.
export const CONTACTS_KIND = 3;

export function buildContactsEvent({ tags, content = "", pk }) {
	return {
		kind: CONTACTS_KIND,
		created_at: Math.floor(Date.now() / 1000),
		tags: Array.isArray(tags) ? tags : [],
		content: typeof content === "string" ? content : "",
		pubkey: pk,
	};
}

export function makeContactsEvent({ tags, content, sk, pk }) {
	return signEvent(buildContactsEvent({ tags, content, pk }), sk);
}

export function signEvent(unsigned, sk) {
	return finalizeEvent(unsigned, sk);
}

// one-step build+sign, for callers that don't mine
export function makeChatMessage({ content, geohash, name, sk, pk }) {
	return signEvent(buildChatEvent({ content, geohash, name, pk }), sk);
}

export function makePresenceEvent({ geohash, name, sk, pk }) {
	return signEvent(buildPresenceEvent({ geohash, name, pk }), sk);
}

export function getTag(ev, key) {
	const tags = Array.isArray(ev.tags) ? ev.tags : [];
	return tags.find((t) => Array.isArray(t) && t[0] === key)?.[1] || "";
}

export function getGeohash(ev) {
	return getTag(ev, "g");
}

export function getName(ev) {
	return getTag(ev, "n");
}

// the ["client", name] tag, if the sender stamped one (the cross-client
// convention for "which app posted this"). "" when absent.
export function getClient(ev) {
	return getTag(ev, "client");
}

// --- threading tags on a CHAT event -----------------------------------------------
//
// `p` and `e` are ordinary NIP-01 tags - a pubkey and an event id - given threading
// meaning by NIP-10, and they are most of how replies and mentions work on kind 1.
// This client reads them there and nowhere else. Geohash chat has no threading in
// either bitchat or here: a reply is TEXT ("@name > quoted", see parseReplyMessage),
// and a mention is the "@name" in the words. So on a kind 20000 these tags are a
// convention from a different kind, arriving with no defined meaning in this one.
//
// Which would be merely untidy if `p` were not the tag the rest of nostr builds
// notification feeds out of. A client watching "#p = me" is watching for events that
// concern it, so a kind 20000 carrying a p tag is a message posted to an ephemeral
// geohash room that will surface in the tagged person's notifications on clients they
// use for something else entirely - a room they never joined, from a channel with no
// membership to leave. Drawing that as an ordinary chat line hides the one fact about
// it that is unusual: it is addressed at somebody outside the room.
//
// So the same answer the build-version gate gives (see glubtag.js): a shape we cannot
// read the meaning of is not rendered half-understood, it is dropped.
//
// KIND 20000 ONLY, and that restriction is load-bearing rather than cautious. The side
// channel (kind 20002) addresses its target with exactly this tag - targetTag() in
// sidechannel.js IS ["e", id] - so a rule applied by tag alone would take out every
// targeted edit and every reaction on the network, ours included.
//
// `q` (NIP-18 quote) is the same class of thing and is deliberately NOT here yet:
// nothing has been seen using it on this kind, and a gate is easier to widen later
// than to explain to somebody whose messages stopped arriving.
export const CHAT_FOREIGN_TAGS = ["p", "e"];

export function hasThreadTags(ev) {
	const tags = Array.isArray(ev && ev.tags) ? ev.tags : [];
	return tags.some((t) => Array.isArray(t) && CHAT_FOREIGN_TAGS.includes(t[0]));
}

// The geohash geometry lives in geohash.js now - it is pure, and node cannot import
// anything through this file (see the nostr-tools import at the top). Re-exported here
// so every caller that has always asked protocol.js for it still gets it.
// IMPORTED as well as re-exported, and the two lines are not redundant. `export {x}
// from` forwards a name to importers WITHOUT binding it in this module's scope, so
// sortRelaysByGeohash below - which calls both of these - was a ReferenceError from the
// moment the split landed. See the glubtag pair at the top of this file, which has
// always done it correctly and is what this should have copied.
import { decodeGeohash, haversineKm } from "./geohash.js";
export { decodeGeohash, encodeGeohash, geohashNeighbors, geohashCell, haversineKm } from "./geohash.js";

// sorts relays by distance from a geohash channel's center, nearest first
export function sortRelaysByGeohash(relays, geohash) {
	const center = decodeGeohash(geohash);
	return relays
		.map((relay) => ({ relay, distKm: haversineKm(center, { lat: relay.lat, lon: relay.lon }) }))
		.sort((a, b) => a.distKm - b.distKm)
		.map((x) => x.relay);
}
