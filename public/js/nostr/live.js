// NIP-53 live streams: kind 30311, "Live Streaming Event".
//
// Nothing here touches the dom. app.js owns the panel; this owns what a stream IS.
//
// THREE THINGS ABOUT THE SHAPE that decide everything below.
//
// It is ADDRESSABLE - parameterized replaceable - keyed on (kind, pubkey, d). A host
// does not announce a stream once and then send heartbeats; they republish the SAME
// address over and over, and relays keep only the newest. So the store here is keyed
// on the address and not on the event id, and an older copy arriving late from a slow
// relay must lose to the newer one we already have rather than appear beside it.
//
// The video is NOT on nostr. A ["streaming", url] tag points at an HLS playlist on
// somebody's cdn. What nostr carries is the announcement, the metadata, the participant
// list and (as kind 1311) the chat. So "is this stream live" is never a question about
// bytes arriving - it is a question about how fresh the announcement is.
//
// And that is the third thing: LIVENESS IS STALENESS. There is no heartbeat kind and no
// "ended" signal you can rely on. The NIP's own advice is that a status=live event with
// no update for an hour MAY be treated as ended, so the replaceable event's own
// created_at is the heartbeat. A host whose machine dies leaves a "live" event behind
// forever, and a client that believes it shows a room that is not there.

export const LIVE_KIND = 30311;
export const LIVE_CHAT_KIND = 1311; // the stream's own chat - see livechat.js

// An hour, from the NIP: "Clients MAY choose to consider status=live events after 1hr
// without any update as ended." Ours is the same number for the same reason - it is not
// a guess, it is the interop convention, and picking a tighter one would hide streams
// that other clients are happily showing.
export const LIVE_STALE_SEC = 60 * 60;
// how long an ENDED stream stays in the list: three hours, then it is dropped
export const ENDED_KEEP_SEC = 3 * 60 * 60;

const tagVal = (ev, name) => {
	const t = (ev.tags || []).find((x) => Array.isArray(x) && x[0] === name && typeof x[1] === "string");
	return t ? t[1] : "";
};
const num = (s) => {
	const n = Number(s);
	return Number.isFinite(n) ? n : 0;
};

// Only http(s). A stream url is handed to a <video> or opened in a tab, and both of
// those will cheerfully act on a javascript: or data: url given the chance.
function safeUrl(raw) {
	const s = String(raw || "").trim();
	if (!/^https?:\/\//i.test(s)) return "";
	try {
		return new URL(s).toString();
	} catch {
		return "";
	}
}

// ...and the same rule for relays: a websocket url or nothing.
export function safeRelayUrl(raw) {
	const s = String(raw || "").trim();
	if (!/^wss?:\/\//i.test(s)) return "";
	try {
		return new URL(s).toString().replace(/\/$/, "");
	} catch {
		return "";
	}
}

// ["relays", url, url, ...] - one tag with the urls as its values, which is how NIP-53
// says where the stream's chat is published. It matters more here than anywhere else in
// the client: the geohash relays this app holds open are chosen by distance, and a
// stream's chat lives wherever its host's client put it, which is usually somewhere else.
function relaysTag(ev) {
	const out = [];
	for (const tag of ev.tags || []) {
		if (!Array.isArray(tag) || tag[0] !== "relays") continue;
		for (const raw of tag.slice(1)) {
			const url = safeRelayUrl(raw);
			if (url && !out.includes(url)) out.push(url);
		}
	}
	return out.slice(0, 8);
}

// The address a live event replaces itself at, and the thing a kind-1311 chat message
// points back to with its `a` tag.
export function liveAddress(ev) {
	const d = tagVal(ev, "d");
	if (!ev || typeof ev.pubkey !== "string" || !d) return "";
	return `${LIVE_KIND}:${ev.pubkey}:${d}`;
}

// One event -> one stream, or null if it is not one.
//
// `relay` rides along for the same reason it does on a chat message: it is the only
// evidence about where an announcement came from.
export function parseLive(ev, relay = "") {
	if (!ev || ev.kind !== LIVE_KIND) return null;
	const address = liveAddress(ev);
	if (!address) return null; // no d tag: not addressable, so not a stream we can track

	const status = String(tagVal(ev, "status") || "").toLowerCase();
	// Who to NAME as the host. Streaming services publish the event under their own
	// key and list the person streaming as a participant with the role "host", so the
	// event's author is often a service account nobody would recognise. `host` stays
	// the author - it is part of the address - and `presenter` is who is on camera.
	const hostTag = (ev.tags || []).find(
		(x) => Array.isArray(x) && x[0] === "p" && /^[0-9a-f]{64}$/i.test(String(x[1] || "")) && /^host$/i.test(String(x[3] || "").trim()),
	);
	return {
		address,
		id: ev.id,
		host: ev.pubkey,
		presenter: hostTag ? hostTag[1].toLowerCase() : ev.pubkey,
		d: tagVal(ev, "d"),
		title: tagVal(ev, "title").slice(0, 200),
		summary: tagVal(ev, "summary").slice(0, 1000),
		image: safeUrl(tagVal(ev, "image")),
		streaming: safeUrl(tagVal(ev, "streaming")),
		recording: safeUrl(tagVal(ev, "recording")),
		starts: num(tagVal(ev, "starts")),
		ends: num(tagVal(ev, "ends")),
		// anything the host wrote that is not one of the three we know is treated as
		// unknown rather than as "ended" - see liveState
		status: ["planned", "live", "ended"].includes(status) ? status : "",
		viewers: num(tagVal(ev, "current_participants")),
		total: num(tagVal(ev, "total_participants")),
		hashtags: (ev.tags || [])
			.filter((x) => Array.isArray(x) && x[0] === "t" && typeof x[1] === "string")
			.map((x) => x[1].slice(0, 40))
			.slice(0, 8),
		// ["p", pubkey, relay, role, proof]. The fifth element is the anti-abuse field:
		// a signature by that person's own key over this event's address, so a host
		// cannot list well-known accounts as speakers to lure their followers in. We
		// record whether one is PRESENT and say "invited" when it is not, which is the
		// NIP's own suggestion. We do not verify it, and so we never say "confirmed" -
		// that word would need a schnorr check this client does not do yet.
		participants: (ev.tags || [])
			.filter((x) => Array.isArray(x) && x[0] === "p" && typeof x[1] === "string" && /^[0-9a-f]{64}$/i.test(x[1]))
			.map((x) => ({ pubkey: x[1].toLowerCase(), role: String(x[3] || "").slice(0, 24), vouched: typeof x[4] === "string" && x[4].length > 0 }))
			.slice(0, 50),
		relays: relaysTag(ev),
		updatedAt: Number(ev.created_at) || 0,
		relay,
		raw: ev,
	};
}

// "live" | "planned" | "ended" | "stale"
//
// `stale` is its own answer and not folded into `ended`, because they are different
// facts and a reader deserves the difference: ended is the host saying so, stale is the
// host having said nothing for an hour. One is news, the other is a shrug.
export function liveState(s, nowSec = Math.floor(Date.now() / 1000)) {
	if (!s) return "ended";
	if (s.status === "ended") return "ended";
	if (s.status === "planned") return "planned";
	// An event with no status tag at all but a stream url and a recent update is a
	// stream: the tag is optional in the spec, and refusing to show one because a host
	// left it off would be us enforcing a MAY.
	const looksLive = s.status === "live" || (!s.status && !!s.streaming);
	if (!looksLive) return "ended";
	return nowSec - s.updatedAt > LIVE_STALE_SEC ? "stale" : "live";
}

// How long it has been going, in seconds, or 0 when that cannot be said. `starts` is
// the host's own claim and can be nonsense (zero, or the future); when it is, the
// event's own timestamp is the honest floor.
export function liveRunFor(s, nowSec = Math.floor(Date.now() / 1000)) {
	if (!s) return 0;
	const from = s.starts > 0 && s.starts <= nowSec ? s.starts : s.updatedAt;
	return from > 0 && nowSec >= from ? nowSec - from : 0;
}

// The store, and the whole of its job is the replaceable rule.
//
// Relays answer a REQ for an addressable kind with the newest they hold, but "newest"
// is per relay: forty sockets will hand over forty copies of the same stream at
// different ages, and a late one from a slow relay is not an update. Keyed on address,
// newest created_at wins, ties broken by id so two clients holding the same pair agree.
export function createLiveStore(max = 500) {
	const byAddress = new Map();
	return {
		get size() {
			return byAddress.size;
		},
		// true when this changed what we hold
		add(ev, relay = "") {
			const s = parseLive(ev, relay);
			if (!s) return false;
			const have = byAddress.get(s.address);
			if (have) {
				if (s.updatedAt < have.updatedAt) return false;
				if (s.updatedAt === have.updatedAt && s.id <= have.id) return false;
			}
			byAddress.set(s.address, s);
			// bounded: a flood of invented d tags is a flood like any other. Oldest
			// updates go first, which is also the order they stop being interesting in.
			if (byAddress.size > max) {
				const oldest = [...byAddress.values()].sort((a, b) => a.updatedAt - b.updatedAt).slice(0, byAddress.size - max);
				for (const o of oldest) byAddress.delete(o.address);
			}
			return true;
		},
		get(address) {
			return byAddress.get(address) || null;
		},
		// What to show, and in what order: live first, then planned, then everything
		// else; within a group the busiest, then the freshest. A stream with no viewer
		// count is not therefore empty - it is a host who did not say - so it sorts by
		// freshness alone rather than being pushed below one claiming a single viewer.
		//
		// A stream that ended three hours ago or more is not listed at all: it is history,
		// and so is one still saying "live" with no update for that long (stale that long is
		// ended in all but name). Neither is something to tune into.
		// The age is the host's last update, which for an
		// ended stream is normally the "ended" event itself.
		list(nowSec = Math.floor(Date.now() / 1000)) {
			const rank = { live: 0, planned: 1, stale: 2, ended: 3 };
			return [...byAddress.values()]
				.map((s) => ({ ...s, state: liveState(s, nowSec) }))
				.filter((s) => !((s.state === "ended" || s.state === "stale") && nowSec - s.updatedAt >= ENDED_KEEP_SEC))
				.sort((a, b) =>
					rank[a.state] - rank[b.state] ||
					b.viewers - a.viewers ||
					b.updatedAt - a.updatedAt);
		},
	};
}

// --- not safe for work ------------------------------------------------------------------
//
// Live streams are shown unfiltered on explore, so anything that says it is adult is
// left out - wherever it says so. Every tag the event carries (hashtags, NIP-32 labels,
// anything a service invents), NIP-36's content-warning tag, the title and summary,
// and the names the caller passes (the host's and presenter's profile names).
//
// "nsfw" counts anywhere in a word ("#NSFWstream", "nsfw_only"). The rest are whole
// words only, so a place called Essex or a stream about "unexpected" sex-ed policy
// debates is not caught by a fragment - false positives hide real streams, and the
// list is short on purpose: words that are almost never anything else.
const NSFW_ANYWHERE = /nsfw|nsfl/i;
const NSFW_WORDS = /(^|[^a-z0-9])(porn|porno|pornhub|xxx|nude|nudes|nudity|onlyfans|fansly|hentai|lewd|camgirl|camboy|r18|18\+|adult ?content|sex ?stream)([^a-z0-9]|$)/i;

export function isNsfwText(text) {
	const s = String(text || "");
	return !!s && (NSFW_ANYWHERE.test(s) || NSFW_WORDS.test(s));
}

// `names`: extra strings to judge with the stream (profile names, chiefly)
export function isNsfwStream(s, names = []) {
	if (!s) return false;
	const tags = Array.isArray(s.raw?.tags) ? s.raw.tags : [];
	// NIP-36: the host flagged it themselves, whatever reason they gave
	if (tags.some((t) => Array.isArray(t) && String(t[0] || "").toLowerCase() === "content-warning")) return true;
	for (const t of tags) {
		if (!Array.isArray(t)) continue;
		// the url-bearing tags are where a random path segment could spell anything
		if (["streaming", "recording", "image", "relays", "p", "e", "a", "d"].includes(t[0])) continue;
		if (t.slice(1).some(isNsfwText)) return true;
	}
	return [s.title, s.summary, s.raw?.content, ...s.hashtags, ...names].some(isNsfwText);
}
