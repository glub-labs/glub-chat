import WebSocket from "ws";
import { fetchRelayList } from "../public/js/nostr/relayList.js";
import { isBitchatFile } from "../public/js/nostr/bitchatFile.js";
import { isRelayBlocked, relayKey, withoutBlockedRelays } from "../public/js/nostr/relayblock.js";
import { createMessageRateLimiter, createPresenceRateLimiter } from "../public/js/ratelimit.js";
import {
	CHAT_KIND,
	NAMED_KIND,
	channelKeyOf,
	PRESENCE_KIND,
	NOTE_KIND,
	DELETE_KIND,
	SIDE_KIND,
	getGeohash,
	placeOfNote,
	getName,
	noteExpiration,
	deletionTargets,
	verifyEvent,
	idDifficulty,
	committedDifficulty,
} from "./nostr.mjs";
import { geohashToLatLon, haversineKm } from "./geo.mjs";

// Use the `ws` library (not Node's built-in/undici WebSocket): it's the
// battle-tested standard the nostr ecosystem relies on and holds far more
// simultaneous relay connections reliably (the undici one tops out / drops).

const SUB_ID = "glub-api";
const MAX_GEOHASH_LEN = 32; // ignore absurd geohashes (anti-flood, mirrors the client)
const MAX_FUTURE_SECS = 120; // drop events timestamped more than this far in the future
const MAX_BACKOFF_MS = 60_000;
const REFRESH_MS = 24 * 60 * 60_000; // re-scrape the relay list daily to pick up list changes
const RETRY_MS = 5 * 60_000; // until we have any relays (e.g. a failed startup fetch), retry sooner
const PRESENCE_FRESH_MS = 5 * 60_000; // a presence is "live" if seen within this window
const PRESENCE_PRUNE_MS = 60_000; // sweep stale presences this often
// presence (kind 20001) is a high-volume heartbeat and we only ever keep the
// live window, so we must NOT let relays replay their whole presence history on
// connect: signature-verifying that backlog (~3ms each, single-threaded) across
// hundreds of relays starves the event loop and freezes the http server. Scope
// the presence subscription to just the recent window + a hard replay cap.
const PRESENCE_SINCE_SECS = PRESENCE_FRESH_MS / 1000;
const PRESENCE_REPLAY_LIMIT = 200;
// location notes (kind 1) are persistent, so unlike presence we do want history -
// but bounded, so a relay's kind-1 backlog can't dump unbounded work at connect.
// (non-geohash notes are dropped before signature verification, so the verify
// cost is limited to actual geohash notes.)
const NOTES_SINCE_SECS = 180 * 24 * 60 * 60; // ignore notes older than ~6 months
// the side channel's catch-up window. A day is long enough that opening the app
// on another device the next morning still shows yesterday's reactions, and
// short enough that this stays a buffer rather than a record.
const SIDE_SINCE_SECS = 24 * 60 * 60;
const SIDE_REPLAY_LIMIT = 500; // per-relay backlog cap on connect
const NOTES_REPLAY_LIMIT = 500; // per-relay backlog cap on connect
const NOTES_PRUNE_MS = 5 * 60_000; // sweep expired/overflow notes this often
// chat (kind 20000) is *ephemeral* and shouldn't be replayed at all, but some
// relays store + replay it anyway. left unbounded, that backlog gets re-dumped
// and fully signature-verified on every (re)connect across hundreds of relays -
// the single biggest way to peg the event loop. Scope it like presence/notes:
// a short recency window + per-relay cap. Live events (post-EOSE) are unaffected,
// so the store still accrues deep history from live traffic over time.
const CHAT_SINCE_SECS = 6 * 60 * 60; // only backfill the last ~6h of chat on connect
const CHAT_REPLAY_LIMIT = 500; // per-relay chat backlog cap on connect
const METRICS_LOG_MS = 30_000; // how often to log the ingest/verify profile
// presence (kind 20001) is ~85% of the firehose and its signature check was ~85%
// of the api's CPU. presence is NOT stored - it only drives an in-memory roster
// (name + count, 5-min window) - and verifying it buys little: a spammer signs
// fakes with throwaway keys anyway (so it never stopped fake crowds), it only
// blocked impersonating one specific existing pubkey's heartbeat. So default to
// NOT verifying presence; set GLUB_VERIFY_PRESENCE=1 to restore strict checking.
const VERIFY_PRESENCE = process.env.GLUB_VERIFY_PRESENCE === "1";
const MAX_PRESENCE_PER_CHANNEL = 2000; // roster memory backstop (unverified presence is cheap to spam)

// The relay aggregator: subscribes to every relay it can, signature-verifies
// events, and stores geohash chat events. Unlike the browser client (which caps
// its own connections to save the device), the server casts as wide a net as
// possible and self-heals - reconnecting dropped relays with exponential backoff
// and periodically re-fetching the list to add newly-listed relays.
// `onStored(ev, geo, relay)` fires once per newly-stored event so the http layer can fan
// it out to live SSE subscribers.
// `onChat(ev, geo)` (optional) fires for each accepted LIVE chat event - the global
// bot subscribes to it to track activity/language and serve commands.
// `onLive(ev, geo)` (optional) fires for each accepted LIVE chat event of EITHER
// transport (20000 and 23333) - the busy switch's traffic (see feedmode.mjs).
const BOT_FANOUT = 16; // how many geo-nearest relays a bot reply is broadcast to

// `gate` (optional, see channelgate.mjs): the ceiling on channels carried at once -
// refuses(geo) before the signature, admit(geo) once an event is accepted.
export function createAggregator(store, { onStored, onChat, onLive, dropChannel = () => false, gate = null } = {}) {
	const sockets = new Map(); // url -> WebSocket (live attempts)
	const managed = new Set(); // every url we're keeping connected (incl. mid-backoff)
	const relayCoords = new Map(); // url -> { lat, lon } from the relay list (bot fan-out targeting)
	const presence = new Map(); // geo -> Map<pubkey, { name, teleport, lastSeen }>
	// event-id dedup across relays so a duplicate is never re-verified. two
	// generations rotate: when the young set fills, it ages into `seenOld` and a
	// fresh young set starts. a lookup checks both, so nothing seen within the last
	// SEEN_MAX distinct ids is ever re-verified - unlike a wholesale clear(), which
	// forgot everything at once and re-verified the ongoing duplicate stream.
	// WHICH RELAY IS TALKING, so a flood can be named before it can be blocked.
	//
	// /blacklist already stops a relay dead - it is dropped before a socket is opened
	// and refused again at ingest - but it takes a relay URL, and nothing anywhere said
	// which URL to type. During an incident that is the whole question, and the answer
	// was only visible by reading the sqlite file by hand.
	//
	// Counted on FIRST SIGHT only (this sits behind markSeen), so it measures what each
	// relay actually brought us rather than how eagerly it echoes everyone else. A relay
	// at the top of this list is carrying traffic no one else is.
	const relayTally = new Map(); // url -> events first seen here
	// ...and what we refused from each, so the throttle is visible rather than a feed
	// that quietly has holes in it. A relay with a large number here is the one that
	// would otherwise have been the whole feed - and is the argument to /blacklist if
	// it keeps doing it.
	const relayDrops = new Map(); // url -> events dropped unverified
	// Bounded the same way the rest of this file is: a flood of relay urls is a flood.
	// 1000 is far above the ~330 in the list, so it only trims if something is wrong.
	const RELAY_TALLY_MAX = 1000;
	function tallyRelay(url) {
		if (!url) return;
		relayTally.set(url, (relayTally.get(url) || 0) + 1);
		if (relayTally.size > RELAY_TALLY_MAX) {
			for (const [k, v] of [...relayTally.entries()].sort((a, b) => a[1] - b[1]).slice(0, 200)) {
				if (v <= 1) relayTally.delete(k);
			}
		}
	}

	const SEEN_MAX = 100_000; // ids per generation (~64 bytes each; a few MB total)
	let seenYoung = new Set();
	let seenOld = new Set();
	function markSeen(id) {
		if (seenYoung.has(id) || seenOld.has(id)) return false; // recently seen
		seenYoung.add(id);
		if (seenYoung.size >= SEEN_MAX) {
			seenOld = seenYoung;
			seenYoung = new Set();
		}
		return true;
	}

	// ingest/verify profiling (logged every METRICS_LOG_MS, deltas since last log).
	// verifyMs / interval tells you what fraction of a core signature-checking eats;
	// byKind shows whether chat (20000), presence (20001), or notes (1) dominates.
	const metrics = { received: 0, duplicates: 0, verifyCount: 0, verifyMs: 0, stored: 0, byKind: Object.create(null) };
	// A VERIFY BUDGET, because the thing being defended is the EVENT LOOP.
	//
	// Signature verification is synchronous and this process is single-threaded, so
	// every millisecond inside it is a millisecond the http server cannot answer in.
	// Measured: a valid schnorr check costs ~2ms on a fast box and ~10ms on the vps
	// this runs on, and at 94 of them a second the aggregator logged 97% of a core.
	// At that point /api/health stops answering and the api is indistinguishable from
	// a dead one from outside. It was never crashing. It was busy.
	//
	// So verification gets a share of each second and no more. Over budget, a new event
	// is dropped UNVERIFIED rather than queued: a queue turns a cpu problem into a
	// memory problem and then delivers the flood late anyway, and an unverified event
	// is one we were never going to be able to trust in time.
	//
	// The number is a floor under responsiveness, not a throughput target. 70% leaves
	// three tenths of every second for express, the sse heartbeats, sqlite and the bot,
	// which is the difference between a degraded api and an absent one. Dropping some
	// chat is the price, and it is the right way round: a reader would rather see most
	// of the feed than none of the site.
	const VERIFY_BUDGET_FRAC = Math.min(0.95, Math.max(0.1, Number(process.env.API_VERIFY_BUDGET) || 0.7));
	const VERIFY_WINDOW_MS = 1000;

	// ...AND A FAIR SHARE OF IT, which is the half that stops one relay BEING the feed.
	//
	// The budget above protects the process and nothing else. It is first-come, first
	// served, so a relay firing thousands of events spends the whole allowance before
	// any other relay is heard - the box stays up and the feed is still entirely the
	// flood. One relay carrying 13,000 events wedged this api until it was blacklisted
	// BY HAND, which is a fix that requires somebody to be awake.
	//
	// The obvious rule - cap every relay at a fixed share - is wrong, and measurably so:
	// relays race to deliver the same event and only the winner is a first sighting, so
	// the fastest relay legitimately carries most of the feed. In one local run a single
	// relay won all 300. Throttling it would be throttling the network's best link.
	//
	// So the share only engages UNDER PRESSURE. While there is spare capacity nobody is
	// limited at all and the fastest relay keeps winning. Once the window is half spent,
	// a relay that has already taken more than its share stops being verified and the
	// budget that remains goes to everybody else. Quiet: unchanged. Saturated: the
	// loudest source is the one that gets cut, which is exactly the flood.
	const VERIFY_PRESSURE_FRAC = 0.5; // below this, no relay is limited
	const VERIFY_RELAY_SHARE = 0.25; // above it, no relay may hold more than this
	let verifyWindowStart = 0;
	let verifySpentMs = 0;
	const relaySpendMs = new Map(); // url -> ms spent verifying its events this window

	function verifyBudgetAllows(url) {
		const now = Date.now();
		if (now - verifyWindowStart >= VERIFY_WINDOW_MS) {
			verifyWindowStart = now;
			verifySpentMs = 0;
			relaySpendMs.clear();
			return true;
		}
		const budgetMs = VERIFY_WINDOW_MS * VERIFY_BUDGET_FRAC;
		if (verifySpentMs >= budgetMs) return false; // the process-level floor
		// under pressure only: has this source already had its share of the second?
		if (url && verifySpentMs >= budgetMs * VERIFY_PRESSURE_FRAC) {
			if ((relaySpendMs.get(url) || 0) > budgetMs * VERIFY_RELAY_SHARE) return false;
		}
		return true;
	}

	// Who the next verify is billed to. Set by handleFrame around its dispatch rather
	// than threaded through verifyCounted's six callers - the whole dispatch is
	// synchronous, so there is exactly one event in flight and no interleaving to get
	// wrong. Empty for events that came from no relay (our own publishes, the bot):
	// those are charged to the process budget but to nobody's share.
	let chargingRelay = "";

	function verifyCounted(ev) {
		const t = process.hrtime.bigint();
		const ok = verifyEvent(ev);
		const spent = Number(process.hrtime.bigint() - t) / 1e6;
		metrics.verifyMs += spent;
		verifySpentMs += spent; // charged to this second's budget, whatever the answer
		if (chargingRelay) relaySpendMs.set(chargingRelay, (relaySpendMs.get(chargingRelay) || 0) + spent);
		metrics.verifyCount++;
		return ok;
	}

	// live-traffic rate buckets (same module + constants the client runs; see
	// public/js/ratelimit.js). the store is a rolling most-recent-N buffer, so an
	// unmetered flood doesn't just spam subscribers - it EVICTS real history.
	// only live events are metered: each relay's stored backlog (pre-EOSE) is a
	// compressed replay of hours, and store.insert dedups it anyway.
	const chatLimiter = createMessageRateLimiter();
	const presenceLimiter = createPresenceRateLimiter();
	const noteLimiter = createMessageRateLimiter(); // notes are low-volume; reuse the chat bucket shape
	// `blockedRelay` is counted apart from the rest on purpose: the others are what the
	// metering turned away, this is what the operator turned away. An operator reading
	// /api/health wants to know whether a block is actually catching anything before
	// they decide it was worth the reach it costs.
	// `overloaded` is not a judgement about the events - it is this process admitting it
	// ran out of second. Kept beside the others because an operator reading a feed with
	// holes in it needs to be able to tell "we refused this" from "we never looked".
	const spamDrops = { chat: 0, presence: 0, note: 0, blockedRelay: 0, overloaded: 0, flood: 0, gate: 0, file: 0 };
	// Counted apart from spamDrops on purpose. Both are the same limiter saying no,
	// but one is a relay handing us somebody else's flood and the other is somebody
	// pointing a script at THIS server - and telling those two apart in /api/health is
	// the difference between "the network is noisy" and "we are being used".
	const publishDrops = { chat: 0, presence: 0, note: 0, delete: 0, pow: 0 };

	// returns an event's CHANNEL KEY if it's acceptable to store/relay, else "".
	// Signed chat with a sane room and a non-future timestamp (skewed/forged clocks).
	//
	// Both transports: kind 20000 keyed by its geohash, and kind 23333 keyed by
	// "%name" (see channelKeyOf). The store's column is text and history() matches it
	// exactly, so a named channel needs no schema and no second query - it is a
	// channel name that happens to start with a "%".
	function acceptableGeo(ev) {
		if (!ev || (ev.kind !== CHAT_KIND && ev.kind !== NAMED_KIND)) return "";
		if (typeof ev.id !== "string" || typeof ev.pubkey !== "string") return "";
		if (ev.created_at > Math.floor(Date.now() / 1000) + MAX_FUTURE_SECS) return "";
		const geo = channelKeyOf(ev);
		if (!geo || geo.length > MAX_GEOHASH_LEN) return "";
		// a channel dropped as the flood (feedmode.mjs) is refused before the signature:
		// not verifying it is most of what dropping it saves
		if (dropChannel(geo)) {
			spamDrops.flood++;
			return "";
		}
		// ...and so is a NEW channel while we already carry as many as we will: it does
		// not exist here (see channelgate.mjs). Before the signature, for the same reason.
		if (gate && gate.refuses(geo)) {
			spamDrops.gate++;
			return "";
		}
		if (!verifyCounted(ev)) return "";
		return geo;
	}

	// validate + store a single event arriving from a relay. Exposed for unit
	// tests (no live relay needed). Streams to subscribers only when it's new, so
	// relays resending the same event don't double-fire. `live` = arrived after
	// its source socket's EOSE (backlog replays bypass the rate buckets).
	function ingest(ev, live = true, source) {
		// Refused before anything else looks at it. This is the half of the blocklist
		// that covers the window the connection filter cannot: a socket that was already
		// open when the relay was blocked, and the events already in flight on it. The
		// same message on a relay we do read still arrives normally - a blocked relay
		// loses its vote, not its traffic.
		if (source && isRelayBlocked(source)) {
			spamDrops.blockedRelay++;
			return false;
		}
		// Native bitchat sends photos and voice notes INSIDE chat messages. Pictures do not
		// go through this server: not stored, not streamed. The page reads them off the
		// relays itself (see watchFiles in app.js).
		if (isBitchatFile(ev?.content)) {
			spamDrops.file++;
			return false;
		}
		const geo = acceptableGeo(ev);
		if (!geo) return false;
		if (live && !chatLimiter.allow("nostr:" + ev.pubkey.toLowerCase(), ev.content)) {
			spamDrops.chat++;
			return false;
		}
		// verified and accepted: the channel takes (or keeps) its slot
		gate?.admit(geo);
		const inserted = store.insert(ev, geo, source);
		if (inserted) metrics.stored++;
		// `source` rides out to the SSE subscribers too, so an assist client learns the
		// relay for a live event exactly as it does for one it pulls from /api/history.
		// Only on first insert, which is what makes it the FIRST relay: the same event
		// from a second socket does not get this far.
		if (inserted && onStored) onStored(ev, geo, source);
		// feed the global bot every fresh live chat event (activity/language/commands).
		// only on first insert + live, so backlog replays and cross-relay duplicates
		// don't double-count or trigger stale command replies. `source` is the relay
		// url that carried it, passed through for the bot's abuse logging.
		// NOT FOR NAMED CHANNELS. The bot answers by building a kind-20000 with a
		// ["g", <room>] tag (see makeBotChatMessage), so handing it a "%name" would
		// publish a geohash event tagged with a string that is not a geohash, into a
		// channel nobody is in - while the room that asked heard nothing. Teaching it
		// to reply on 23333 is a separate job; until then it does not see these, which
		// is the honest version of not being able to answer them.
		if (inserted && live && onChat && ev.kind === CHAT_KIND) onChat(ev, geo, source);
		if (inserted && live && onLive) onLive(ev, geo);
		return inserted;
	}

	// record a presence (kind-20001) heartbeat. Like chat events these are signed
	// and carry a geohash; we keep only the latest sighting per pubkey per channel
	// and let prunePresence() age them out.
	function trackPresence(ev, live = true) {
		if (!ev || ev.kind !== PRESENCE_KIND) return false;
		if (typeof ev.pubkey !== "string") return false;
		if (ev.created_at > Math.floor(Date.now() / 1000) + MAX_FUTURE_SECS) return false;
		const geo = getGeohash(ev);
		if (!geo || geo.length > MAX_GEOHASH_LEN) return false;
		if (dropChannel(geo)) {
			spamDrops.flood++;
			return false;
		}
		// presence is unverified by default (see VERIFY_PRESENCE) - it's the bulk of
		// the verify CPU and buys little for an ephemeral roster count.
		if (VERIFY_PRESENCE && !verifyCounted(ev)) return false;
		// rate-limit on the claimed pubkey (bounds how fast one key churns the roster)
		if (live && !presenceLimiter.allow("nostr:" + ev.pubkey.toLowerCase())) {
			spamDrops.presence++;
			return false;
		}

		let chan = presence.get(geo);
		if (!chan) presence.set(geo, (chan = new Map()));
		// memory backstop: a full channel stops admitting NEW pubkeys until prune
		// frees stale slots; existing pubkeys keep updating (so real users refresh).
		if (!chan.has(ev.pubkey) && chan.size >= MAX_PRESENCE_PER_CHANNEL) return false;
		const teleport = Array.isArray(ev.tags) && ev.tags.some((t) => t[0] === "t" && t[1] === "teleport");
		// lastSeen (receipt time) drives freshness/pruning; createdAt (the event's
		// own timestamp) is what the client renders as "x ago".
		chan.set(ev.pubkey, { name: getName(ev), teleport, createdAt: ev.created_at, lastSeen: Date.now() });
		return true;
	}

	// live presences for a channel, freshest first. Stale entries are skipped here
	// too so a snapshot is never stale even between prune sweeps.
	function presenceFor(geo) {
		const chan = presence.get(geo);
		if (!chan) return [];
		const cutoff = Date.now() - PRESENCE_FRESH_MS;
		const out = [];
		for (const [pubkey, p] of chan) {
			if (p.lastSeen < cutoff) continue;
			out.push({ pubkey, name: p.name, teleport: p.teleport, createdAt: p.createdAt });
		}
		out.sort((a, b) => b.createdAt - a.createdAt);
		return out;
	}

	function prunePresence() {
		const cutoff = Date.now() - PRESENCE_FRESH_MS;
		for (const [geo, chan] of presence) {
			for (const [pubkey, p] of chan) {
				if (p.lastSeen < cutoff) chan.delete(pubkey);
			}
			if (chan.size === 0) presence.delete(geo);
		}
	}

	// store a location note (kind 1). Only signed notes with a sane geohash and a
	// non-past NIP-40 expiry are cached; non-geohash kind-1 (the bulk of the global
	// text-note firehose) is dropped BEFORE the signature check, so verify cost is
	// bounded to actual geohash notes.
	// One side channel event, from a relay or from an assist client's publish.
	//
	// Stored as well as forwarded, and that is the whole point: these are
	// ephemeral, so relays keep nothing and a client that was not connected when
	// one went past would never learn of it. Someone opening the app on a second
	// device would see a message with no reactions on it.
	//
	// Verified like anything else we retain - the signature is what makes the
	// pubkey inside it mean anything, and the reaction tally is counted per pubkey.
	function ingestSide(ev, live = true) {
		if (!ev || ev.kind !== SIDE_KIND) return false;
		if (typeof ev.id !== "string" || typeof ev.pubkey !== "string") return false;
		if (ev.created_at > Math.floor(Date.now() / 1000) + MAX_FUTURE_SECS) return false;
		const geo = getGeohash(ev);
		if (!geo || geo.length > MAX_GEOHASH_LEN) return false;
		if (dropChannel(geo)) {
			spamDrops.flood++;
			return false;
		}
		if (gate && gate.refuses(geo)) {
			spamDrops.gate++;
			return false;
		}
		// metered on the same bucket chat uses: this is a cheaper thing to send than
		// a message, so it is a cheaper thing to flood with
		if (live && !chatLimiter.allow("side:" + ev.pubkey.toLowerCase(), ev.content)) {
			spamDrops.chat++;
			return false;
		}
		if (!verifyCounted(ev)) return false;
		const inserted = store.insertSide(ev, geo);
		// broadcast on first sight only, so the same event arriving from five relays
		// does not reach subscribers five times
		if (inserted && onStored) onStored(ev, geo);
		return true; // accepted even if already stored - publish() forwards regardless
	}

	function ingestNote(ev, live = true) {
		if (!ev || ev.kind !== NOTE_KIND) return false;
		if (typeof ev.id !== "string" || typeof ev.pubkey !== "string") return false;
		if (ev.created_at > Math.floor(Date.now() / 1000) + MAX_FUTURE_SECS) return false;
		const geo = placeOfNote(ev);
		if (!geo) return false; // not a geohash note - ignore
		const expiresAt = noteExpiration(ev);
		if (expiresAt != null && expiresAt <= Math.floor(Date.now() / 1000)) return false; // already expired
		if (!verifyCounted(ev)) return false;
		if (live && !noteLimiter.allow("nostr:" + ev.pubkey.toLowerCase(), ev.content)) {
			spamDrops.note++;
			return false;
		}
		const inserted = store.insertNote(ev, geo, expiresAt);
		return inserted;
	}

	// honor a NIP-09 deletion (kind 5): drop any cached note it references, but only
	// notes authored by the deletion's signer (store.deleteNote enforces this too).
	function handleDeletion(ev, _live = true) {
		if (!ev || ev.kind !== DELETE_KIND) return false;
		if (typeof ev.pubkey !== "string") return false;
		const targets = deletionTargets(ev);
		if (targets.length === 0) return false;
		// the vast majority of relayed deletions target events we don't cache; skip
		// the (expensive) signature check unless we actually hold one of the notes.
		if (!targets.some((id) => store.hasNote(id))) return false;
		if (!verifyCounted(ev)) return false;
		let removed = 0;
		for (const id of targets) removed += store.deleteNote(id, ev.pubkey);
		return removed > 0;
	}

	// publish a client-signed event on the client's behalf (assist mode holds no
	// relay sockets of its own): validate and fan it out to every connected relay.
	// Accepts chat (stored + streamed to subscribers), presence (tracked), location
	// notes (cached), and note deletions (applied to the cache). Returns the relay
	// count, -1 if the event is invalid, -2 if it was rate limited, or -3 if it did
	// not carry enough proof of work.
	//
	// --- why the limiter is here ---------------------------------------------------
	//
	// This endpoint takes any correctly signed event from anyone: it has to, because
	// assist-mode clients hold no relay sockets and this is how they send. What it
	// must not be is a cheaper way to flood the network than talking to relays
	// directly. It was exactly that - ingest() metered live relay traffic per pubkey
	// and per content, and publish() went straight to store.insert - so the same
	// flood was throttled arriving from a relay and unthrottled arriving through us,
	// and we forwarded it to every relay we hold, over our own connections, from our
	// own address.
	//
	// The IP bucket in front of this is not a substitute. It meters a source, and a
	// script with a list of addresses has as many sources as it likes; this meters an
	// IDENTITY and a MESSAGE, which cost the same to make wherever they are sent from.
	// Fresh keys are free, which is what the content bucket is for.
	// Chat published through the api must be MINED (NIP-13). Rate limits meter an
	// identity and a message, and both are free to make - fresh keys cost nothing and
	// unique text costs nothing, so a script with enough of each walks past them. Work
	// is the only price that holds however many keys or addresses are behind it.
	//
	// Chat only, and not because the others go unmined - the client mines presence
	// too (see broadcastPresence). Chat is the kind that gets STORED and fanned out to
	// every relay we hold, so it is the one where a flood costs us disk, bandwidth and
	// our own reputation as a sender. Presence is a heartbeat nobody keeps and notes
	// are rare; the buckets are proportionate for those, and every extra gate is
	// another way to turn away real traffic for no gain.
	//
	// This endpoint is a safe place for a rule the BOT could not adopt. The bot reads
	// events off relays, where a lot of the traffic is ios bitchat attaching no nonce
	// at all, which is why GLUB_BOT_REQUIRE_POW defaults off. /api/publish is only
	// ever reached by our own client - native clients talk to relays directly - so
	// requiring what our client already does costs a real user nothing.
	//
	// GLUB_PUBLISH_MIN_POW tunes it; 0 turns it off, which is the switch to reach for
	// if it is ever wrong about what real traffic looks like.
	const PUBLISH_MIN_POW = (() => {
		const raw = process.env.GLUB_PUBLISH_MIN_POW;
		const n = raw === undefined ? 12 : Number(raw);
		return Number.isFinite(n) && n >= 0 ? n : 12;
	})();

	function minedEnough(ev) {
		if (PUBLISH_MIN_POW <= 0) return true;
		const committed = committedDifficulty(ev);
		// claimed, and actually done - see committedDifficulty
		return committed >= PUBLISH_MIN_POW && idDifficulty(ev.id) >= committed;
	}

	function publish(ev) {
		if (!ev || typeof ev.id !== "string" || typeof ev.pubkey !== "string") return -1;
		if (ev.created_at > Math.floor(Date.now() / 1000) + MAX_FUTURE_SECS) return -1;
		const who = "nostr:" + ev.pubkey.toLowerCase();

		if (ev.kind === CHAT_KIND || ev.kind === NAMED_KIND || ev.kind === PRESENCE_KIND) {
			if (isBitchatFile(ev.content)) return -1; // no pictures through here (see ingest)
			const geo = channelKeyOf(ev);
			if (!geo || geo.length > MAX_GEOHASH_LEN) return -1;
			if (!verifyCounted(ev)) return -1;
			// A reader sending into a channel dropped as the flood still gets their message
			// carried to the relays - sending is theirs to do - but it is not stored,
			// streamed or shown to the bot here, same as everything else in that room.
			const dropped = dropChannel(geo) || (ev.kind !== PRESENCE_KIND && !!gate && gate.refuses(geo));
			// After the signature, deliberately: a rate limit keyed on a pubkey means
			// nothing until we know the pubkey is really the sender's.
			const isChat = ev.kind === CHAT_KIND || ev.kind === NAMED_KIND;
			if (isChat) {
				// before the buckets: an unmined event should not also spend somebody's
				// tokens, and this is the cheaper check of the two
				if (!minedEnough(ev)) {
					publishDrops.pow++;
					return -3;
				}
				if (!chatLimiter.allow(who, ev.content)) {
					publishDrops.chat++;
					return -2;
				}
			} else if (!presenceLimiter.allow(who)) {
				publishDrops.presence++;
				return -2;
			}
			if (dropped) {
				spamDrops.flood++;
			} else if (isChat) {
				// Not read from a relay at all - an assist client handed it to us directly,
				// which is a different fact about where it came from and is recorded as one
				// rather than left blank. Same marker the bot's !ping already answers with.
				gate?.admit(geo);
				const inserted = store.insert(ev, geo, "api:publish"); // idempotent
						if (inserted && onStored) onStored(ev, geo, "api:publish");
				// assist-mode clients send here instead of to relays, so this is the
				// bot's only sight of their chat + commands. Gate on `inserted` so the
				// relay echo of this same event (via handleFrame->ingest) can't re-fire.
				// CHAT_KIND only, for the reason spelled out in ingest()
				if (inserted && onChat && ev.kind === CHAT_KIND) onChat(ev, geo, "api:publish");
				if (inserted && onLive) onLive(ev, geo);
			} else {
				trackPresence(ev); // record our own presence like any relay-sourced one
			}
		} else if (ev.kind === NOTE_KIND) {
			const geo = placeOfNote(ev);
			if (!geo) return -1;
			const expiresAt = noteExpiration(ev);
			if (expiresAt != null && expiresAt <= Math.floor(Date.now() / 1000)) return -1;
			if (!verifyCounted(ev)) return -1;
			if (!noteLimiter.allow(who, ev.content)) {
				publishDrops.note++;
				return -2;
			}
			store.insertNote(ev, geo, expiresAt); // idempotent
		} else if (ev.kind === DELETE_KIND) {
			const targets = deletionTargets(ev);
			if (targets.length === 0) return -1;
			if (!verifyCounted(ev)) return -1;
			// Deletions were the one kind with no meter of any sort, here or in ingest.
			// They are rare in normal use and each one is a write, which is the shape
			// that makes a good flood. Keyed on the pubkey alone - two deletions are
			// not "the same content" the way two identical messages are.
			if (!noteLimiter.allow(who, "")) {
				publishDrops.delete++;
				return -2;
			}
			for (const id of targets) store.deleteNote(id, ev.pubkey); // NIP-09, author-scoped
		} else if (ev.kind === SIDE_KIND) {
			// Assist-mode clients publish HERE instead of to relays, so without this
			// branch a side channel event was rejected as "invalid event" and reached
			// nobody at all - the sender saw only their own local echo.
			// ingestSide already meters this one (live=true runs the chat bucket), so a
			// rejection here is either malformed or throttled; it cannot tell us which.
			if (!ingestSide(ev, true)) return -1;
		} else {
			return -1;
		}

		const payload = JSON.stringify(["EVENT", ev]);
		let sent = 0;
		for (const ws of sockets.values()) {
			if (ws.readyState === WebSocket.OPEN) {
				ws.send(payload);
				sent++;
			}
		}
		return sent;
	}

	// the N connected relays nearest a geohash's center, for bounded bot fan-out.
	// A non-geocodable channel (word-channel) or missing coords falls back to the
	// first N connected relays in whatever order.
	function nearestConnectedRelays(geo, count) {
		const open = [];
		for (const [url, ws] of sockets) if (ws.readyState === WebSocket.OPEN) open.push(url);

		const center = geohashToLatLon(geo);
		if (!center) return open.slice(0, count);

		return open
			.map((url) => {
				const c = relayCoords.get(url);
				const km = c ? haversineKm(center.lat, center.lon, c.lat, c.lon) : Infinity;
				return { url, km };
			})
			.sort((a, b) => a.km - b.km)
			.slice(0, count)
			.map((x) => x.url);
	}

	// broadcast a server-originated (bot) chat event: store + stream it so it shows
	// in glub's own feed like any message, then fan it out to the geo-nearest relays
	// (bounded, so the bot isn't a network-wide amplifier). Returns the relay count.
	// `source` is the marker recorded beside it - "api:bot" for the bot, "api:mesh" for
	// the meshtastic bridge - which is what a reader's relay label shows.
	function broadcast(ev, geo, count = BOT_FANOUT, source = "api:bot") {
		if (!ev || typeof ev.id !== "string") return 0;
		if (ev.kind === CHAT_KIND && geo) {
			// ...and this one we wrote ourselves, which is a third thing again
			if (store.insert(ev, geo, source) && onStored) onStored(ev, geo, source); // idempotent; surface locally
		}
		const payload = JSON.stringify(["EVENT", ev]);
		let sent = 0;
		for (const url of nearestConnectedRelays(geo, count)) {
			const ws = sockets.get(url);
			if (ws && ws.readyState === WebSocket.OPEN) {
				ws.send(payload);
				sent++;
			}
		}
		return sent;
	}

	// `conn` is the per-socket state ({ eosed }); direct callers (tests, one-off
	// frames) default to live, the stricter path.
	function handleFrame(raw, conn = { eosed: true }) {
		let frame;
		try {
			frame = JSON.parse(raw);
		} catch {
			return;
		}
		if (!Array.isArray(frame)) return;

		// end of this relay's stored backlog - everything after arrives live and
		// is subject to the rate buckets.
		if (frame[0] === "EOSE" && frame[1] === SUB_ID) {
			conn.eosed = true;
			return;
		}

		if (frame[0] !== "EVENT") return;
		const ev = frame[2];
		if (!ev || typeof ev.id !== "string") return;

		metrics.received++;
		metrics.byKind[ev.kind] = (metrics.byKind[ev.kind] || 0) + 1;

		// the same event is relayed by many relays; verify it only on first sight.
		// (publish() takes its own path, so client re-sends still re-confirm.)
		if (!markSeen(ev.id)) {
			metrics.duplicates++;
			return;
		}
		// past dedup, so this is "what this relay brought first", not "how loudly it
		// echoes". See relayTally.
		tallyRelay(conn.url);

		// THE ONE CHOKE POINT for the verify budget, and it is here for two reasons:
		// past markSeen, so a duplicate never spends budget it was never going to use;
		// and before the kind dispatch, so every path below inherits the protection
		// rather than each remembering to ask. Over budget, this second's remaining
		// events are dropped unverified - see verifyBudgetAllows.
		if (!verifyBudgetAllows(conn.url)) {
			spamDrops.overloaded++;
			relayDrops.set(conn.url, (relayDrops.get(conn.url) || 0) + 1);
			return;
		}

		// bill whatever the dispatch below verifies to the relay that brought it, so a
		// flood pays for itself out of its own share. try/finally because a throw in any
		// handler must not leave the next event charged to the wrong relay.
		chargingRelay = conn.url || "";
		try {
			if (ev.kind === PRESENCE_KIND) trackPresence(ev, conn.eosed);
			else if (ev.kind === NOTE_KIND) ingestNote(ev, conn.eosed);
			else if (ev.kind === DELETE_KIND) handleDeletion(ev, conn.eosed);
			else if (ev.kind === SIDE_KIND) ingestSide(ev, conn.eosed);
			else ingest(ev, conn.eosed, conn.url);
		} finally {
			chargingRelay = "";
		}
	}

	function connectRelay(url, attempt = 0) {
		// ...and the same question again at the far end of the timer, because a block
		// can land in the seconds between scheduling a reconnect and it firing.
		if (!managed.has(url) || isRelayBlocked(url)) return;
		let ws;
		try {
			ws = new WebSocket(url);
		} catch {
			scheduleReconnect(url, attempt);
			return;
		}
		sockets.set(url, ws);

		let reconnected = false;
		const retry = () => {
			if (reconnected) return;
			reconnected = true;
			if (sockets.get(url) === ws) sockets.delete(url);
			scheduleReconnect(url, attempt);
		};

		// ws EventEmitter API. The error handler is required - an unhandled "error"
		// event would crash the process. No `limit` on the REQ, matching what the
		// prototype subscribed with.
		ws.on("open", () => {
			// A connection that actually opened is not the fifth failed attempt in a
			// row, so the backoff starts over. Without this the counter only ever went
			// up: a relay that dropped once an hour spent the whole day at the ceiling,
			// and a relay that flapped early stayed slow to come back for the life of
			// the process, however healthy it had been in between.
			attempt = 0;
			// two filters in one REQ: full chat history (unchanged), but presence
			// scoped to the live window so we don't ingest a giant heartbeat backlog.
			const now = Math.floor(Date.now() / 1000);
			const since = now - PRESENCE_SINCE_SECS;
			ws.send(
				JSON.stringify([
					"REQ",
					SUB_ID,
					// chat scoped to a recent window + cap, so a relay that (wrongly)
					// stores this ephemeral kind can't dump an unbounded verify backlog
					{ kinds: [CHAT_KIND], since: now - CHAT_SINCE_SECS, limit: CHAT_REPLAY_LIMIT },
					// named channels (kind 23333), on the same window and cap as chat -
					// it is the same thing arriving under a different tag, and without
					// this the api never sees one, so %channels had no history at all
					// while #channels had days of it.
					{ kinds: [NAMED_KIND], since: now - CHAT_SINCE_SECS, limit: CHAT_REPLAY_LIMIT },
					{ kinds: [PRESENCE_KIND], since, limit: PRESENCE_REPLAY_LIMIT },
					// location notes + their NIP-09 deletions, bounded history
					{ kinds: [NOTE_KIND, DELETE_KIND], since: now - NOTES_SINCE_SECS, limit: NOTES_REPLAY_LIMIT },
					// the side channel (reactions, and whatever else gets built on it).
					// Bounded like chat: also an ephemeral kind, so a relay that keeps
					// them anyway must not be able to dump an unbounded backlog.
					{ kinds: [SIDE_KIND], since: now - SIDE_SINCE_SECS, limit: SIDE_REPLAY_LIMIT },
				])
			);
		});
		const conn = { eosed: false, url }; // per-socket backlog/live phase + source url (see handleFrame)
		ws.on("message", (data) => handleFrame(data.toString(), conn));
		ws.on("error", () => {});
		ws.on("close", retry);
	}

	function scheduleReconnect(url, attempt) {
		// A relay we have stopped managing does not get reconnected. Without this,
		// dropRelay would close the socket, the close handler would schedule a retry,
		// and a blocked relay would be back inside ten seconds - the feature working
		// just long enough to look like it worked.
		if (!managed.has(url)) return;
		const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt + 1, 6));
		setTimeout(() => connectRelay(url, attempt + 1), delay);
	}

	// fetch the relay list and start connecting to any relays we aren't already
	// managing. Safe to call repeatedly - existing connections are left alone.
	async function loadAndConnect() {
		let relays;
		try {
			// API_RELAY_CSV lets an operator point at their own relay set instead of
			// bitchat's published one. It is also what makes the api bootable with no
			// relays at all (an unreachable url leaves `managed` empty, and the fetch
			// failure below is already non-fatal) - which is how the http surface gets
			// tested without a test instance talking to live relays.
			relays = await fetchRelayList(process.env.API_RELAY_CSV || undefined);
		} catch (err) {
			console.error(`[aggregator] could not fetch relay list: ${err.message}`);
			return;
		}
		let added = 0;
		// The blocked ones never get as far as a coordinate or a socket. Filtered here
		// rather than inside connectRelay so a blocked relay is not even MANAGED: it
		// does not count toward the monitored total, does not get a reconnect timer, and
		// cannot be picked as a nearest-N target for the bot's fan-out.
		for (const { url, lat, lon } of withoutBlockedRelays(relays)) {
			if (Number.isFinite(lat) && Number.isFinite(lon)) relayCoords.set(url, { lat, lon });
			if (managed.has(url)) continue;
			managed.add(url);
			connectRelay(url);
			added++;
		}
		if (added) console.log(`[aggregator] connecting to ${added} relays (${managed.size} total)`);
	}

	// re-scrape on the long (daily) cycle once we're up, but back off to a short
	// retry while we still have zero relays (e.g. the startup fetch failed), so a
	// transient hiccup doesn't leave the api dead until tomorrow.
	function scheduleRefresh() {
		const delay = managed.size > 0 ? REFRESH_MS : RETRY_MS;
		setTimeout(async () => {
			await loadAndConnect();
			scheduleRefresh();
		}, delay).unref();
	}

	// log the ingest/verify profile each interval and reset the deltas. this is the
	// "what's eating CPU" readout: verifyMs vs the interval is the fraction of a
	// core spent signature-checking; byKind shows which kind dominates the firehose.
	function logMetrics() {
		const m = metrics;
		const secs = METRICS_LOG_MS / 1000;
		const kinds = Object.entries(m.byKind)
			.sort((a, b) => b[1] - a[1])
			.map(([k, n]) => `${k}=${n}`)
			.join(" ");
		console.log(
			`[aggregator] ${secs}s: recv=${m.received} dup=${m.duplicates} ` +
				`verify=${m.verifyCount} (${m.verifyMs.toFixed(0)}ms, ${((m.verifyMs / METRICS_LOG_MS) * 100).toFixed(0)}% of a core) ` +
				`stored=${m.stored}, kinds[${kinds}]`,
		);
		m.received = 0;
		m.duplicates = 0;
		m.verifyCount = 0;
		m.verifyMs = 0;
		m.stored = 0;
		for (const k in m.byKind) delete m.byKind[k];
	}

	async function start() {
		await loadAndConnect();
		scheduleRefresh();
		setInterval(prunePresence, PRESENCE_PRUNE_MS).unref();
		store.pruneNotes(); // sweep any expired notes carried across a restart
		setInterval(() => store.pruneNotes(), NOTES_PRUNE_MS).unref();
		setInterval(logMetrics, METRICS_LOG_MS).unref();
	}

	function stats() {
		let connected = 0;
		for (const ws of sockets.values()) {
			if (ws.readyState === WebSocket.OPEN) connected++;
		}
		return {
			monitored: managed.size,
			connected,
			spamDrops: { ...spamDrops },
			// what the api's OWN publish endpoint turned away, separately from what
			// arrived over relay sockets
			publishDrops: { ...publishDrops },
			// live-ish ingest profile (resets each METRICS_LOG_MS log); dedup shows the
			// generations, so you can see how much re-verification is being avoided
			ingest: {
				received: metrics.received,
				duplicates: metrics.duplicates,
				verifyCount: metrics.verifyCount,
				verifyMs: Math.round(metrics.verifyMs),
				stored: metrics.stored,
				byKind: { ...metrics.byKind },
				dedupTracked: seenYoung.size + seenOld.size,
			},
			// The loudest sources, most first-sightings first. Ten, because this is a
			// field on a public health endpoint and not a report - it exists so that
			// "who do I blacklist" has an answer without shell access, and a flood is
			// never subtle enough to hide outside the top of this list.
			topRelays: [...relayTally.entries()]
				.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
				.slice(0, 10)
				.map(([url, events]) => ({ url, events, dropped: relayDrops.get(url) || 0 })),
		};
	}

	// Hang up on a relay that was just blocked, rather than waiting for the daily
	// refresh sweep to stop managing it. Somebody typing the command is reacting to
	// something arriving NOW.
	//
	// Both the socket and the managed entry go: leaving it managed would let
	// scheduleReconnect bring it straight back, which is the shape of bug where a
	// feature appears to work for ten seconds. Returns how many sockets were closed, so
	// the endpoint can say whether there was anything to close.
	function dropRelay(relay) {
		const key = relayKey(relay);
		let closed = 0;
		for (const url of [...managed]) {
			if (relayKey(url) !== key) continue;
			managed.delete(url);
			relayCoords.delete(url);
			const ws = sockets.get(url);
			sockets.delete(url);
			if (ws) {
				try {
					ws.close();
				} catch {}
				closed++;
			}
		}
		return closed;
	}

	const relayList = () => [...relayCoords].map(([url, c]) => ({ url, ...c }));
	return { start, stats, relayList, ingest, ingestNote, handleDeletion, publish, broadcast, handleFrame, trackPresence, presenceFor, dropRelay, refreshRelays: loadAndConnect };
}
