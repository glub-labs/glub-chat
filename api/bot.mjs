// The global bot: a server-side participant that watches every geohash channel
// through the aggregator's firehose and answers `!commands` by posting an
// ordinary signed chat message back into the channel. Native bitchat clients
// (which have no global view) get commands like `!top` that surface glub's
// server-side index of the whole network.
//
// This is a faithful port of the old standalone glub bot: the same command set,
// aliases, scoring, language detection (franc) and reply text. What's new is
// *where it lives* - instead of holding its own relay sockets it rides the
// aggregator: observe() is fed each live chat event, and replies fan out through
// the aggregator's existing connections. !top is the first command; the plumbing
// (observe/parse/alias/cooldown/dispatch/reply) is shared so !listen etc. slot in
// beside it.

import crypto from "node:crypto";
import { finalizeEvent, getPublicKey, generateSecretKey, nip19 } from "nostr-tools";
import { franc } from "franc";
import { CHAT_KIND, getName, getGeohash, idDifficulty, committedDifficulty, mineNonceTag, GLUB_TAG, GLUB_CLIENT_TAG } from "./nostr.mjs";
import { geohashToLatLon, countryCodeToFlag, latLonToGeohash, formatRegionSize, parseLatLonInput } from "./geo.mjs";
// The language model. Absent without an OPENAI_API_KEY - see the note in ai.mjs:
// every path through it is silent about its own failures, and this file has to hold
// up the other half of that bargain by never announcing one either.
import * as ai from "./ai.mjs";
// !wordle. Pure game logic + per-pubkey sessions; everything about how it is worded
// to a channel lives here (see cmdWordle).
import * as wordle from "./wordle.mjs";
// vanity key mining, for the identity rotation and !rotate
import * as vanityLib from "./vanity.mjs";
// the cooldown non-sequitur: what the bot says instead of nothing when the AI
// budget refuses a request
import * as echo from "./echo.mjs";
// the same list the web client filters with, and the same instance /api/censor adds
// to - so a term added at runtime applies here without a restart
import { isProfane } from "../public/js/censor.js";
import { isCoded } from "../public/js/core/coded.js";
import { RECORD_KINDS } from "./tally.mjs";
import { createGreeter } from "./greeter.mjs";
// The other half of that non-sequitur: the /8ball answers. Imported from the client's
// english dictionary rather than retyped here so the bot's oracle and the one people
// already get from /8ball cannot drift into two different sets of twenty lines.
// English deliberately: everything else this bot says is english too.
import enDict from "../public/js/i18n/en.js";

const now = () => Math.floor(Date.now() / 1000);

// long messages are clipped with a char count, so a !listen line can't blow out
// the reply (ported verbatim).
function clipText(s, max = 200) {
	const str = String(s ?? "");
	if (str.length <= max) return str;
	return str.slice(0, max) + `... (${str.length} chars)`;
}

// compact "23s / 4m / 2h / 3d" elapsed label (ported verbatim).
function timeAgo(nowSec, thenSec) {
	const d = Math.max(0, nowSec - thenSec);
	if (d < 60) return `${d}s`;
	const m = Math.floor(d / 60);
	if (m < 60) return `${m}m`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h}h`;
	return `${Math.floor(h / 24)}d`;
}

// !seen matches on the bare name: drop a leading "@" and a trailing "#abcd" key
// suffix, lower-cased, so "@6ix#dead" and "6ix" resolve to the same person.
function normalizeSeenName(name) {
	const s = String(name || "").trim();
	if (!s) return "";
	return s.replace(/^@/, "").replace(/#([0-9a-f]{4})$/i, "").toLowerCase();
}

// a hex pubkey as an npub, or "" if it is not one - nip19 throws on input it cannot
// make sense of, and a bot that throws mid-dispatch says nothing at all.
function encodeNpub(pubkey) {
	const hex = String(pubkey || "").trim().toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(hex)) return "";
	try {
		return nip19.npubEncode(hex);
	} catch {
		return "";
	}
}

// A display name the bot can safely answer to, or "" if it isn't one.
//
// It goes in an `n` tag, so no whitespace and nothing that would make a chat line
// ambiguous - letters, digits, dot, underscore, hyphen. (The old bot's version of
// this rejected dots, which meant it could not be renamed to anything shaped like
// its own default, "glub.bot".)
//
// THE MINIMUM LENGTH IS THE INTERESTING PART. The name is also an always-answer
// trigger word for the language model - ai.mjs matches it as a standalone token at
// p=1.0 - so renaming the bot to "a" or "hi" would have it try to answer nearly
// every message in every channel it watches. Three characters does not make that
// impossible ("the" would still be a bad idea) but it rules out the accidents, and
// the AI throttle caps what a bad choice can actually cost.
const BOT_NAME_MAX = 24;
const BOT_NAME_MIN = 3;
function sanitizeBotName(raw) {
	const name = String(raw || "").trim().replace(/^@/, "");
	if (name.length < BOT_NAME_MIN || name.length > BOT_NAME_MAX) return "";
	if (!/^[a-zA-Z0-9._-]+$/.test(name)) return "";
	return name;
}

// ---- tunables (ported verbatim from the old bot) --------------------------
const ACTIVE_WINDOW_SEC = 60; // a pubkey counts as "active" if seen within this
const ACTIVITY_WINDOW_SEC = 60; // !top scores messages seen in the last minute (mpm)
const LANG_MIN_CHARS = 160; // don't detect a channel's language below this much text
const LANG_MAX_CHARS = 800; // keep only the most recent ~800 chars per channel
const LANG_RECHECK_EVERY = 6; // re-run franc every N messages
const LISTEN_BUFFER_SIZE = 800; // cross-channel recent-message ring for !listen
const RECENT_BY_LANGUAGE_MAX = 10; // recent messages kept per detected language
const LISTEN_SHOW = 10; // how many messages a !listen reply dumps (tight one-line items)
const LISTEN_FRESH_SEC = 60 * 60; // bare !listen only shows chatter this fresh - it's a "who's talking now" firehose, not a backlog
const SEEN_MAX_PER_NAME = 5; // channels remembered per name for !seen
const SEEN_TTL_SEC = 24 * 60 * 60; // forget a name's sightings after ~24h
const NOTES_PAGE_SIZE = 10; // notes shown per !notes page (tight one-line items)
const NOTES_FETCH_CAP = 100; // most notes we page through for a channel
const NOTES_SNAPSHOT_TTL_MS = 60_000; // reuse a channel's note snapshot while paging
const NOTE_CLIP = 100; // per-note content clip in a !notes list (inline, so kept short)
// The cooldown non-sequitur (see echoReply). GLUB_BOT_ECHO=off turns it off and a
// throttled request goes back to saying nothing at all.
const ECHO_ON = process.env.GLUB_BOT_ECHO !== "off";
// How much recent network-wide history to draw the line from. Bigger is a wider
// net but also older; the store returns newest-first across every channel, so this
// is "the last N messages anywhere".
const ECHO_POOL = Number(process.env.GLUB_BOT_ECHO_POOL) || 300;
// ...and how often the throttled reply is an 8ball answer instead of a line from history.
// Two flavours of non-sequitur read better than one: history alone becomes recognisable
// as "the bot is quoting somebody" once you have seen it a few times, and an oracle
// answer to a question you actually asked lands as a joke rather than as a malfunction.
const ORACLE_CHANCE = (() => {
	const raw = Number(process.env.GLUB_BOT_ORACLE_CHANCE);
	return Number.isFinite(raw) && raw >= 0 && raw <= 1 ? raw : 0.3;
})();
// The pool itself, read once. A missing/renamed key must not take the throttle path down
// with it, so this degrades to an empty pool (and the echo, as before) rather than throwing.
const ORACLE_ANSWERS = Array.isArray(enDict?.system?.eightball_answers)
	? enDict.system.eightball_answers.filter((s) => typeof s === "string" && s.trim())
	: [];
const COMMAND_COOLDOWN_WINDOW_MS = 60_000; // global command budget window
// ...and how many commands fit in it. Global, not per-user, so an instance watching
// a dozen busy geohashes needs more headroom than one sitting on a quiet channel -
// hence the knob.
const COMMAND_COOLDOWN_MAX = Number(process.env.GLUB_BOT_COMMAND_MAX) || 12;
// How wide a !help row may get. Measured off the narrow end of the phones this is
// read on: a 393px screen at the terminal's 14px monospace fits ~41 characters, and
// a row over that wraps and breaks the column the list is read down. Exported so
// the test can hold the descriptions to it instead of hoping.
export const HELP_LINE_BUDGET = 40;
// How long a channel's derived state (its language, the text blob it was detected
// from) is kept after the channel goes quiet, and the hard ceilings behind that.
//
// These exist because every one of the rolling maps below is keyed by something
// UNBOUNDED - a geohash, or a name somebody typed - while only its VALUE was ever
// trimmed. A 60-second window emptied the array and left the key; a name's sightings
// aged out and left the key. So the maps only ever grew, one entry per distinct
// geohash and per distinct name the bot had ever seen, for as long as the process
// lived. On a public firehose that is monotonic growth, and growth of exactly the
// shape that shows up as "it gets slower the longer it runs": more memory, more GC,
// and a linear scan in !top over every channel ever observed rather than the handful
// that are actually busy.
//
// Six hours is generous on purpose - a slow channel needs to accumulate LANG_MIN_CHARS
// across quiet stretches before its language can be detected at all, so this must not
// be the activity window.
const CHANNEL_STATE_TTL_MS = 6 * 60 * 60 * 1000;
const CHANNEL_STATE_MAX = 5000; // backstop if a burst outruns the sweep
const SEEN_NAMES_MAX = 5000; // ...and for the name index, which anyone can add to
// Distinct keys remembered per name for !seen. Small: past a handful the honest answer
// is already "say which one", so remembering more would only make the ambiguity longer.
const NAME_KEYS_MAX = 8;
const STATE_SWEEP_MS = 5 * 60 * 1000;
// What !ai accepts either side. Both spellings of each, because an operator typing
// this into a phone at speed should not have to remember which one this bot wanted.
const AI_ON_WORDS = new Set(["on", "true", "yes", "1", "enable", "enabled"]);
const AI_OFF_WORDS = new Set(["off", "false", "no", "0", "disable", "disabled"]);
// !ai's access words: who the model answers while it is on
const AI_OPEN_WORDS = new Set(["everyone", "anyone", "all", "open", "public"]);
const AI_LISTED_WORDS = new Set(["whitelist", "whitelisted", "listed", "vouched", "closed", "restrict", "restricted"]);
const GEO_CACHE_MAX = 5000; // reverse-geocode cache bound
const PLACE_CACHE_MAX = 2000; // forward place-lookup (!goto) cache bound
const GEOCODE_TIMEOUT_MS = 2500; // per reverse-geocode; a flag must never stall a reply
const NOMINATIM_UA = "glub.chat-bot (https://glub.chat)";

// the bot honors the same visibility rules a client does: a message no client
// would render must not be able to drive the bot either.
const MAX_FUTURE_SEC = 120; // drop events timestamped this far ahead (forged/skewed clock), matching the client
// live chat reads as "~now"; a backdated event is a replay clients won't surface
// as a live message (native hides ephemeral chat outside a recency window). 5min
// default is generous enough for clock skew + relay latency, env-tunable tighter.
const MAX_PAST_SEC = Number(process.env.GLUB_BOT_MAX_PAST_SEC) || 300;
// PoW is OFF by default: ios bitchat attaches no nonce tag at all (only android's
// *inbound* filter drops no-nonce events, and even that's opt-in), so requiring
// one here drops heaps of legit traffic. leave this off unless you've confirmed
// your abuser mines and your audience does too; set GLUB_BOT_REQUIRE_POW=1.
const BOT_REQUIRE_POW = process.env.GLUB_BOT_REQUIRE_POW === "1";
const BOT_MIN_POW = Number(process.env.GLUB_BOT_MIN_POW) || 0; // extra floor on the committed difficulty when PoW is required

// ...and what the bot mines into its OWN messages, which is a separate question from
// what it demands of others. It used to be nothing: the bot was the one participant
// on this network publishing zero-PoW events, while our client is required to mine 12
// before /api/publish will take a message from it. Anyone filtering inbound on PoW -
// android bitchat ships exactly that as an opt-in - was entitled to drop every reply
// the bot made, and would have been right to.
//
// 8 rather than the client's 12 because these are two different costs. The client
// mines once per thing a person typed, in a Worker, off the main thread. The bot
// mines on the server, synchronously, for every reply it makes to everybody.
// Measured over a thousand messages: 1.5ms each at 8 (245 hashes), 33ms each at 12
// (4101). The second is not free - it is the event loop, held, per reply - and it
// buys nothing here, because what no-nonce filters actually test for is whether an
// event was mined at all. 0 turns it off.
const BOT_POW = (() => {
	const raw = process.env.GLUB_BOT_POW;
	const n = raw === undefined ? 8 : Number(raw);
	return Number.isFinite(n) && n >= 0 ? n : 8;
})();

// glub.chat promo: on this fraction of command replies to NON-glub clients (native
// bitchat users who may not know the web client exists), tack a small nudge onto
// the reply. Fully reversible via env - GLUB_BOT_PROMO_RATE=0 turns it off; the
// value is clamped to [0,1], default 0.25.
const PROMO_RATE = (() => {
	const n = Number(process.env.GLUB_BOT_PROMO_RATE);
	return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.25;
})();
const PROMO_TEXT = "\n\ntry https://glub.chat/";

// --- shouts (admin broadcast) ----------------------------------------------
// A shout is deliberately NOT a fan-out to every channel we know about. It stays
// live for a window and drops into a channel the FIRST time that channel shows
// activity, so it only ever lands somewhere a person is currently present to read
// it. Blasting the index instead would reach mostly-empty geohashes, and would look
// exactly like the spam the bot exists to not be.
const SHOUT_WINDOW_SEC = Number(process.env.GLUB_SHOUT_WINDOW_SEC) || 420; // how long a shout stays live
const SHOUT_MAX_CHANNELS = Number(process.env.GLUB_SHOUT_MAX_CHANNELS) || 250; // safety cap per shout
const SHOUT_INTERVAL_MS = Number(process.env.GLUB_SHOUT_INTERVAL_MS) || 400; // min gap between deliveries, across ALL jobs

// --- who may shout, and how often -------------------------------------------
// Three tiers, and the free one is the interesting one.
//
// A per-pubkey limit is not a limit when anyone can mint a keypair in a second -
// which on nostr they can, for free, forever. So the free tier has TWO gates: one
// shout per pubkey, and a shared pool across every free shout in the window. The
// pool is the real defence; the per-pubkey rule only stops one person taking all
// of it in a minute.
//
// The counts live in sqlite (see store.shoutCounts) rather than in memory. The api
// restarts several times a day, and an in-memory 24-hour window would reset with
// it - turning a daily cap into a per-restart cap, which is several times the
// volume the number says.
const SHOUT_WINDOW_HOURS = Number(process.env.GLUB_SHOUT_WINDOW_HOURS) || 24;
const SHOUT_WINDOW_LIMIT_SEC = SHOUT_WINDOW_HOURS * 3600;
const SHOUT_PATRON_MAX = Number(process.env.GLUB_SHOUT_PATRON_MAX) || 10; // per patron, per window
const SHOUT_FREE_PER_PUBKEY = Number(process.env.GLUB_SHOUT_FREE_PER_PUBKEY) || 1; // per pubkey, per window
const SHOUT_FREE_POOL = Number(process.env.GLUB_SHOUT_FREE_POOL) || 7; // shared across ALL free shouts
// a non-admin broadcast is one line, and this is how long that line may be. Long
// enough to say something, short enough that it cannot be a wall in a stranger's feed.
const SHOUT_BODY_MAX = Number(process.env.GLUB_SHOUT_BODY_MAX) || 180;

// --- !news: world headlines from public rss ----------------------------------
// Ported from the original bitbot. Plain RSS/Atom over https: no api key, no
// quota, nothing to bill. The cache is there to be polite to the feeds rather
// than to save anything - one refresh an hour serves every channel this instance
// is sitting on.
const NEWS_CACHE_TTL_MS = 60 * 60_000; // serve cached headlines this long
const NEWS_COUNT = 8; // headlines per reply
const NEWS_FETCH_TIMEOUT_MS = 8000; // per feed; one slow source must not hold the rest
const NEWS_MAX_AGE_MS = 48 * 3600_000; // ignore anything older than this
const NEWS_TITLE_CLIP = 110;

// All keyless and free. A feed that fails or disappears is skipped silently, so
// this list can be edited without breaking the command.
const NEWS_SOURCES = [
	["bbc", "https://feeds.bbci.co.uk/news/world/rss.xml"],
	["aljaz", "https://www.aljazeera.com/xml/rss/all.xml"],
	["npr", "https://feeds.npr.org/1001/rss.xml"],
	["guardian", "https://www.theguardian.com/world/rss"],
	["dw", "https://rss.dw.com/rdf/rss-en-world"],
	["cbc", "https://www.cbc.ca/webfeed/rss/rss-world"],
];

const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#8217": "'" };

function decodeXml(text) {
	return String(text)
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
		// markup comes off before entities are decoded: otherwise an escaped
		// "&lt;tag&gt;" inside a headline turns into markup and gets stripped
		.replace(/<[^>]+>/g, "")
		.replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
		.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
		.replace(/&([a-z0-9#]+);/gi, (m, e) => XML_ENTITIES[e.toLowerCase()] ?? m)
		.replace(/\s+/g, " ")
		.trim();
}

function firstXmlTag(block, tag) {
	const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
	return m ? decodeXml(m[1]) : "";
}

// RSS puts the url in <link>text</link>; Atom puts it in an href attribute.
function firstFeedLink(block) {
	const rss = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
	if (rss && rss[1].trim()) return decodeXml(rss[1]);
	const atom =
		block.match(/<link[^>]*\srel=["']alternate["'][^>]*\shref=["']([^"']+)["']/i) ||
		block.match(/<link[^>]*\shref=["']([^"']+)["']/i);
	return atom ? decodeXml(atom[1]) : "";
}

// Feeds append tracking parameters and they bloat a chat line for no one's benefit.
// Two lists, because some of these are families with a shared prefix (utm_source,
// utm_medium, at_campaign...) and some are whole names that must match exactly - a
// prefix rule on "ref" would eat "referendum".
const TRACKING_PREFIXES = /^(at_|utm_|ns_|pk_|mc_)/i;
const TRACKING_PARAMS = new Set(["cmpid", "ito", "smid", "traffic_source", "maca", "ref", "src", "source", "cid", "ncid", "fbclid", "gclid"]);
function cleanArticleUrl(url) {
	const raw = String(url || "").trim();
	if (!/^https?:\/\//i.test(raw)) return "";
	try {
		const u = new URL(raw);
		for (const key of [...u.searchParams.keys()]) {
			if (TRACKING_PREFIXES.test(key) || TRACKING_PARAMS.has(key.toLowerCase())) u.searchParams.delete(key);
		}
		return u.toString();
	} catch {
		return raw;
	}
}

// Two outlets almost never file the same story in the same words - "Volcano erupts
// and strands travellers" and "Travellers stranded as volcano erupts" are one story -
// so duplicates are found by how much vocabulary two headlines share rather than by
// any exact key. Endings are clipped first so "strands" and "stranded" count as one
// word; it is not real stemming, just enough to survive a rewrite.
const NEWS_STOPWORDS = new Set([
	"after", "amid", "another", "around", "been", "before", "being", "could", "does",
	"during", "from", "have", "into", "more", "most", "over", "said", "says", "than",
	"that", "their", "them", "then", "there", "these", "they", "this", "were", "what",
	"when", "which", "while", "will", "with", "would", "your",
]);
const NEWS_DUPE_RATIO = 0.6; // shared words, as a fraction of the shorter headline
const NEWS_DUPE_MIN = 3; // below this there is too little vocabulary to judge on

function newsStem(word) {
	const cut = word.replace(/(ings?|ed|es|s)$/, "");
	return cut.length >= 3 ? cut : word;
}

function headlineTokens(title) {
	return new Set(
		String(title)
			.toLowerCase()
			.replace(/[^a-z0-9 ]+/g, " ")
			.split(/\s+/)
			.filter((w) => w.length > 3 && !NEWS_STOPWORDS.has(w))
			.map(newsStem),
	);
}

function sameStory(a, b) {
	const small = a.size < b.size ? a : b;
	if (small.size < NEWS_DUPE_MIN) return false;
	let shared = 0;
	for (const w of small) if (a.has(w) && b.has(w)) shared++;
	return shared / small.size >= NEWS_DUPE_RATIO;
}

// RSS <item> and Atom <entry> parse the same way here; both carry a title and a date.
function parseFeed(xml, source) {
	const out = [];
	const blocks = String(xml).match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
	for (const block of blocks) {
		const title = firstXmlTag(block, "title");
		if (!title) continue;
		const when =
			firstXmlTag(block, "pubDate") ||
			firstXmlTag(block, "published") ||
			firstXmlTag(block, "updated") ||
			firstXmlTag(block, "dc:date");
		const ts = when ? Date.parse(when) : NaN;
		out.push({ title, source, url: cleanArticleUrl(firstFeedLink(block)), ts: Number.isFinite(ts) ? ts : 0 });
	}
	return out;
}

async function fetchFeed(name, url) {
	const res = await fetch(url, {
		headers: { "User-Agent": NOMINATIM_UA },
		signal: AbortSignal.timeout(NEWS_FETCH_TIMEOUT_MS),
	});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return parseFeed(await res.text(), name);
}

// Pull every feed at once, drop stale and duplicate stories, then INTERLEAVE the
// sources - taking each outlet's freshest, then each outlet's second, and so on -
// so one prolific wire service can't own the whole list.
async function fetchHeadlines() {
	const results = await Promise.allSettled(NEWS_SOURCES.map(([name, url]) => fetchFeed(name, url)));
	const bySource = new Map();
	const cutoff = Date.now() - NEWS_MAX_AGE_MS;
	let ok = 0;

	results.forEach((r, i) => {
		const [name] = NEWS_SOURCES[i];
		if (r.status !== "fulfilled") {
			console.log(`[bot] news: ${name} failed: ${r.reason?.message || r.reason}`);
			return;
		}
		// items with no parseable date are KEPT: a headline of unknown timing beats
		// silently dropping a whole source over a date format
		const fresh = r.value.filter((x) => !x.ts || x.ts >= cutoff);
		fresh.sort((a, b) => b.ts - a.ts);
		if (fresh.length) {
			bySource.set(name, fresh);
			ok++;
		}
	});
	if (!ok) throw new Error("all feeds failed");

	const picked = [];
	const takenUrls = new Set();
	const takenTokens = [];
	const queues = [...bySource.values()];
	for (let round = 0; picked.length < NEWS_COUNT * 2 && round < 20; round++) {
		let advanced = false;
		for (const q of queues) {
			const item = q[round];
			if (!item) continue;
			advanced = true;
			if (item.url && takenUrls.has(item.url)) continue; // literally the same article
			const tokens = headlineTokens(item.title);
			if (takenTokens.some((prev) => sameStory(prev, tokens))) continue; // same story, different outlet
			takenTokens.push(tokens);
			if (item.url) takenUrls.add(item.url);
			picked.push(item);
		}
		if (!advanced) break;
	}
	console.log(`[bot] news: refreshed from ${ok}/${NEWS_SOURCES.length} feeds, ${picked.length} headlines`);
	return picked;
}

// Module-level so every channel this instance serves shares one cache. Concurrent
// callers share the in-flight fetch rather than each starting their own, and a
// failed refresh keeps serving the previous headlines - stale news beats no news,
// and the header says how old it is either way.
const newsCache = { items: [], at: 0, pending: null };

async function getHeadlines(force = false) {
	const fresh = newsCache.items.length && Date.now() - newsCache.at < NEWS_CACHE_TTL_MS;
	if (!force && fresh) return newsCache.items;
	if (newsCache.pending) return newsCache.pending;

	newsCache.pending = (async () => {
		try {
			const items = await fetchHeadlines();
			newsCache.items = items;
			newsCache.at = Date.now();
			return items;
		} catch (err) {
			console.log("[bot] news: refresh failed:", err.message);
			if (newsCache.items.length) return newsCache.items; // serve stale
			throw err;
		} finally {
			newsCache.pending = null;
		}
	})();
	return newsCache.pending;
}

// --- NIP-13 proof-of-work (ported from the client's pow.js) ------------------
// leading-zero *bits* of a hex event id.
// would a client actually render this event? forged-future timestamps are out,
// and (like a default native client) a message must carry a real, self-consistent
// proof-of-work nonce. returns { ok } or { ok:false, reason } for logging.
function isRenderable(ev, nowSec) {
	if (ev.created_at > nowSec + MAX_FUTURE_SEC) return { ok: false, reason: `future-timestamp(+${ev.created_at - nowSec}s)` };
	if (ev.created_at < nowSec - MAX_PAST_SEC) return { ok: false, reason: `stale-timestamp(-${nowSec - ev.created_at}s)` };
	if (BOT_REQUIRE_POW) {
		const committed = committedDifficulty(ev);
		if (committed === 0) return { ok: false, reason: "no-pow-nonce" };
		if (idDifficulty(ev.id) < committed) return { ok: false, reason: "pow-mismatch" };
		if (committed < BOT_MIN_POW) return { ok: false, reason: `pow-below-min(${committed}<${BOT_MIN_POW})` };
	}
	return { ok: true };
}

// createBot({ broadcast, botName })
//   broadcast(signedEvent, geohash)  fan the reply out (the aggregator supplies it)
//   botName                          the `n` tag / display handle (default "glub.bot")
export function createBot({
	broadcast,
	store,
	tally = null, // the counts behind !stats (tally.mjs). Absent, the command is not registered.
	// The commit this api is running. Stamped onto every message the bot sends, because
	// those carry `client: glub.chat` and a reader asks anything making that claim which
	// build wrote it - see glubtag.js. Absent, the bot is silently dropped by every
	// client on the network while looking, from in here, like it is working.
	build = "",
	patrons = null,
	admin = null,
	// (action, pubkey, byPubkey) -> { status, count }: the instance whitelist editor,
	// for !whitelist / !blacklist. Absent, the commands are not registered.
	editWhitelist = null,
	// the busy switch (api/feedmode.mjs), for !busy. Absent, the command is not registered.
	feedMode = null,
	// the channel gate (api/channelgate.mjs), reported by !busy
	channelGate = null,
	// IS THIS KEY ON THE INSTANCE'S WHITELIST? (api/whitelist.mjs). Injected rather than
	// imported so this module keeps owning no disk and no config, the same way it takes
	// `admin` and `patrons` - and so a test can hand it a predicate instead of a file.
	//
	// Absent, it answers YES to everything, which keeps a bot constructed without one
	// behaving exactly as it did. That default is fail-OPEN on purpose and is safe only
	// because the one caller that matters passes it; the gates below are fail-closed
	// about everything else.
	isWhitelisted = null,
	nip05Domain = "glub.chat",
	botKeys = null, // the persisted roster clients check us against (see botkeys.mjs)
	botName = process.env.GLUB_BOT_NAME || "glub.bot",
	// (geohash) after a real, visible message in that channel - the same signal a
	// shout waits for; hazard alerts use it to know who is in a room (hazards.mjs)
	onActivity = null,
	// () -> the hazard alerts being watched (hazards.mjs pending()), for !hazards
	hazardList = null,
	// () -> each hazard source's health (hazards.mjs sources()), for !hazards' footer
	hazardSources = null,
	// (pubkey hex) -> Promise<kind-1 events, newest first>: one person's notes from
	// general relays, for !notes @name / !notes npub. Absent, those forms say so.
	authorNotes = null,
	// (pubkey hex) -> Promise<display name | "">: for an npub asked about directly
	profileName = null,
} = {}) {
	// --- identity ------------------------------------------------------------
	// bitchat-style disposable burner keys: the bot mints a fresh keypair on boot
	// and rotates it every GLUB_BOT_ROTATE_MIN minutes (default 45; 0 disables).
	// GLUB_BOT_SK (64-hex), if set, seeds the FIRST key - handy for a known
	// starting npub or tests - but rotation still applies unless it's disabled.
	// Because replies signed with a just-retired key can still echo back from
	// relays, we skip ANY of our recent keys (botPubkeys), not just the current one.
	//
	// A rotation MINES for a vanity suffix where it can (see vanity.mjs). Clients
	// show the last four hex of a pubkey beside the name, so rotating into #8888 and
	// then #cccc is legible as something deliberate - which is the only thing
	// distinguishing the real bot from somebody who turns up wearing its name, given
	// that the key changes every 45 minutes by design. Mining is best-effort: on
	// timeout the bot rotates to an unmined key anyway, because staying ephemeral
	// matters more than the pattern.
	const ROTATE_MIN = Number(process.env.GLUB_BOT_ROTATE_MIN ?? 45);
	// ...with jitter, so the cadence is not a fingerprint. A bot that rotates on the
	// dot every 45 minutes is one an observer can follow across identities.
	const ROTATE_JITTER_PCT = 10;
	// Length of the mined suffix. 4 is about the practical limit (~30s of grinding
	// here); 0 turns mining off and rotations are plain random keys.
	const VANITY_LEN = Number(process.env.GLUB_BOT_VANITY_LEN ?? 4);
	const VANITY_TIMEOUT_MS = Number(process.env.GLUB_BOT_VANITY_TIMEOUT_MS ?? 120_000);
	const BOT_PUBKEYS_MAX = 12; // recent keys remembered so our own echoes are ignored
	const botPubkeys = new Set();
	let sk;
	let pk;
	let vanity = ""; // the suffix the current key was mined for ("" = unmined)
	let mining = false; // one grind at a time: two would just halve each other's rate
	let rotateTimer = null;
	let keysPerSec = 0; // measured lazily, on the first mining attempt

	function adoptKey(skBytes, suffix = "") {
		sk = skBytes;
		pk = getPublicKey(sk);
		vanity = suffix;
		botPubkeys.add(pk);
		// ...and onto the public roster, which is a different list with a different job.
		// `botPubkeys` is a short in-memory window for ignoring our own echoes; the roster
		// is written to disk, pruned by age, and served to clients so they can tell this
		// key was ours after we have stopped using it. Recorded HERE rather than in
		// rotateIdentity because this is the one place a key becomes ours - the seeded
		// boot key comes through here too, and it is the one an impersonator would most
		// like left off the list.
		botKeys?.record?.(pk);
		while (botPubkeys.size > BOT_PUBKEYS_MAX) botPubkeys.delete(botPubkeys.values().next().value);
	}
	const randomKey = () => Uint8Array.from(crypto.randomBytes(32));

	// Install a fresh identity, mining for `suffix` when asked to. Returns
	// { ok, vanity, attempts, ms, reason } - `ok:false` with reason "timeout" still
	// means the key CHANGED, just without the pattern.
	async function rotateIdentity({ suffix = "", mine = true, why = "timer" } = {}) {
		if (mining) return { ok: false, reason: "busy", vanity };

		if (!mine || !VANITY_LEN) {
			adoptKey(randomKey());
			console.log(`[bot] identity -> ${pk.slice(0, 8)}...${pk.slice(-4)} unmined (${why})`);
			return { ok: true, vanity: "", reason: "" };
		}

		const target = vanityLib.validSuffix(suffix) || vanityLib.randomTarget(VANITY_LEN);
		mining = true;
		try {
			if (!keysPerSec) keysPerSec = vanityLib.measureRate();
			console.log(`[bot] mining ...${target} (${why}, ~${Math.round(vanityLib.expectedSeconds(target, keysPerSec))}s expected)`);
			const found = await vanityLib.mine(target, { timeoutMs: VANITY_TIMEOUT_MS });
			if (found) {
				adoptKey(found.sk, target);
				console.log(`[bot] identity -> ...${pk.slice(-4)} after ${found.attempts.toLocaleString()} keys in ${(found.ms / 1000).toFixed(1)}s`);
				return { ok: true, vanity: target, attempts: found.attempts, ms: found.ms, reason: "" };
			}
			// The rotation still happens. The point of rotating is to stop being the
			// same key, and a missed vanity does not change that.
			adoptKey(randomKey());
			console.log(`[bot] mining ...${target} timed out; rotated unmined -> ...${pk.slice(-4)}`);
			return { ok: false, reason: "timeout", vanity: "" };
		} finally {
			mining = false;
		}
	}

	// setTimeout rather than setInterval, so a manual !rotate can reset the clock -
	// otherwise rotating by hand could be followed by the timer firing seconds later.
	function scheduleRotation() {
		clearTimeout(rotateTimer);
		if (ROTATE_MIN <= 0) return;
		const base = ROTATE_MIN * 60_000;
		const jitter = base * (ROTATE_JITTER_PCT / 100);
		const delay = Math.max(30_000, base + (Math.random() * 2 - 1) * jitter);
		rotateTimer = setTimeout(async () => {
			await rotateIdentity({ why: "timer" });
			scheduleRotation();
		}, delay);
		rotateTimer.unref?.();
	}

	// The operator's AI switch, restored from admin state before anything can trigger.
	// This is the half that makes it survive a deploy: without it a restart would come
	// up with the model answering again, minutes after somebody turned it off.
	if (admin?.getAiOff?.()) {
		ai.setDisabled(true);
		if (ai.enabled) console.log("[bot] ai is OFF (operator switch; !ai on to restore)");
	}

	const seedHex = (process.env.GLUB_BOT_SK || "").trim().toLowerCase();
	adoptKey(/^[0-9a-f]{64}$/.test(seedHex) ? Uint8Array.from(Buffer.from(seedHex, "hex")) : randomKey());
	console.log(
		`[bot] identity ${pk.slice(0, 8)}...${pk.slice(-4)} name=${botName}` +
			(ROTATE_MIN > 0 ? ` (rotating every ~${ROTATE_MIN}m${VANITY_LEN ? `, mining ${VANITY_LEN}-char suffixes` : ""})` : " (rotation off)"),
	);
	scheduleRotation();

	// --- rolling state -------------------------------------------------------
	const channelActivity = new Map(); // geohash -> [created_at secs] (rolling 60s window) → !top score
	const activePubkeys = new Map(); // pubkey -> lastSeen secs → active-user count
	const langBlob = new Map(); // geohash -> { blob, n } accumulating text for detection
	const channelLanguage = new Map(); // geohash -> { lang, updated } (ISO 639-3, e.g. "eng")
	const geoNameCache = new Map(); // geohash -> { country_code, geocodable } (reverse-geocode cache)
	const placeCache = new Map(); // normalized query -> Promise<{ lat, lon, label } | null> (forward-geocode cache for !goto)
	const commandHits = []; // ms timestamps of recently-served commands (global cooldown)
	const recentOther = []; // cross-channel recent messages, newest last → !listen
	const recentByLanguage = new Map(); // ISO-639-3 lang -> [{ g, user, msg, t }] → !listen <lang>
	const seenByName = new Map(); // normalized name -> [{ g, t }] (oldest first) → !seen
	// ...and the keys behind those names → !seen's npub line. A separate map rather than a field on
	// the one above, because that one collapses consecutive sightings in a channel into
	// one entry: two people sharing a nickname and talking in the same room would
	// overwrite each other there, and "whose key is this" is the one question where
	// answering with the wrong person is worse than not answering.
	const keysByName = new Map(); // normalized name -> [{ pk, t }] (oldest last), deduped by pk
	const notesSnapshots = new Map(); // channel -> { at, notes } cached page source for !notes

	// --- activity + language bookkeeping ------------------------------------
	function recordChannelActivity(geohash, tsSec) {
		if (!geohash) return;
		const t = typeof tsSec === "number" && tsSec > 0 ? tsSec : now();
		let arr = channelActivity.get(geohash);
		if (!arr) channelActivity.set(geohash, (arr = []));
		arr.push(t);
		const cutoff = t - ACTIVITY_WINDOW_SEC;
		while (arr.length && arr[0] < cutoff) arr.shift();
	}

	function noteActivePubkey(pubkey, tsSec) {
		if (!pubkey) return;
		activePubkeys.set(pubkey, typeof tsSec === "number" ? tsSec : now());
	}

	function activeUserCount() {
		const cutoff = now() - ACTIVE_WINDOW_SEC;
		for (const [pkey, t] of activePubkeys) if (t < cutoff) activePubkeys.delete(pkey);
		return activePubkeys.size;
	}

	// Drop the KEYS whose values have aged out to nothing.
	//
	// Every trim below already existed somewhere - in recordChannelActivity, in
	// noteSeen, in the !top scan - and every one of them trimmed the array and left
	// the empty map entry sitting there. This is the other half: once there is nothing
	// left under a key, the key goes too.
	//
	// Run on a timer rather than on every message so a busy firehose is not paying for
	// a full scan per event; the caps underneath are what covers the gap between runs.
	function sweepRollingState() {
		const tSec = now();
		// !notes page sources: only worth keeping while someone could still be paging
		for (const [k, v] of notesSnapshots) if (Date.now() - v.at >= NOTES_SNAPSHOT_TTL_MS) notesSnapshots.delete(k);
		const activityCutoff = tSec - ACTIVITY_WINDOW_SEC;
		for (const [g, arr] of channelActivity) {
			if (arr) while (arr.length && arr[0] < activityCutoff) arr.shift();
			if (!arr || arr.length === 0) channelActivity.delete(g);
		}

		// activePubkeys had the same shape with an extra twist: it IS pruned, but only
		// as a side effect of activeUserCount(), which only runs when somebody asks for
		// a count. On a quiet bot nothing asks, and one entry per distinct pubkey ever
		// seen accumulates unread. Pruning here makes it unconditional.
		const activeCutoff = tSec - ACTIVE_WINDOW_SEC;
		for (const [pkey, t] of activePubkeys) if (t < activeCutoff) activePubkeys.delete(pkey);

		const stale = Date.now() - CHANNEL_STATE_TTL_MS;
		for (const [g, st] of langBlob) if ((st?.at || 0) < stale) langBlob.delete(g);
		for (const [g, st] of channelLanguage) if ((st?.updated || 0) < stale) channelLanguage.delete(g);

		const seenCutoff = tSec - SEEN_TTL_SEC;
		for (const [n, arr] of seenByName) {
			if (arr) while (arr.length && arr[0].t < seenCutoff) arr.shift();
			if (!arr || arr.length === 0) seenByName.delete(n);
		}
		for (const [n, arr] of keysByName) {
			if (arr) while (arr.length && arr[0].t < seenCutoff) arr.shift();
			if (!arr || arr.length === 0) keysByName.delete(n);
		}

		// Backstops. A burst of thousands of fresh geohashes or fresh names between
		// sweeps is all still within its TTL and none of it would be dropped above, so
		// the ceilings are what stop a flood from being unbounded in the meantime.
		// Maps iterate in insertion order, so this drops the oldest first.
		capMap(channelActivity, CHANNEL_STATE_MAX);
		capMap(langBlob, CHANNEL_STATE_MAX);
		capMap(channelLanguage, CHANNEL_STATE_MAX);
		capMap(seenByName, SEEN_NAMES_MAX);
		capMap(keysByName, SEEN_NAMES_MAX);
		capMap(activePubkeys, CHANNEL_STATE_MAX);
	}

	function capMap(map, max) {
		if (map.size <= max) return;
		for (const k of map.keys()) {
			if (map.size <= max) break;
			map.delete(k);
		}
	}

	// remember a name's last channels for !seen: newest-last, consecutive repeats in
	// the same channel just refresh the time, capped per name and aged out at TTL.
	// Every distinct key that has answered to a name lately, newest last. Capped per
	// name: a nickname a hundred throwaway keys have used is not a lookup, it is a
	// flood, and the answer to it is the same either way (ask for the #tag).
	function noteNameKey(name, pubkey, tsSec) {
		const n = normalizeSeenName(name);
		if (!n || !/^[0-9a-f]{64}$/i.test(String(pubkey || ""))) return;
		const pk = String(pubkey).toLowerCase();
		const t = typeof tsSec === "number" ? tsSec : now();
		let arr = keysByName.get(n);
		if (!arr) keysByName.set(n, (arr = []));
		const at = arr.findIndex((x) => x.pk === pk);
		if (at >= 0) arr.splice(at, 1); // seen before: move it to the front of "newest"
		arr.push({ pk, t });
		while (arr.length > NAME_KEYS_MAX) arr.shift();
	}

	function noteSeen(name, g, tsSec) {
		const n = normalizeSeenName(name);
		if (!n || !g) return;
		const t = typeof tsSec === "number" ? tsSec : now();
		const cutoff = now() - SEEN_TTL_SEC;

		let arr = seenByName.get(n);
		if (!arr) seenByName.set(n, (arr = []));
		while (arr.length && arr[0].t < cutoff) arr.shift();

		const last = arr[arr.length - 1];
		if (last && last.g === g) {
			last.t = t; // still here - just bump the timestamp
			return;
		}
		arr.push({ g, t });
		while (arr.length > SEEN_MAX_PER_NAME) arr.shift();
	}

	// accumulate a channel's chat text and periodically re-detect its dominant
	// language with franc; the result is what !top prints beside the flag.
	function updateChannelLanguage(g, text) {
		const clean = String(text || "").trim();
		if (!clean) return;

		let st = langBlob.get(g);
		if (!st) langBlob.set(g, (st = { blob: "", n: 0, at: 0 }));

		st.blob += (st.blob ? " " : "") + clean;
		st.n++;
		st.at = Date.now(); // what the sweep ages this entry out on
		if (st.blob.length > LANG_MAX_CHARS) st.blob = st.blob.slice(st.blob.length - LANG_MAX_CHARS);

		if (st.n % LANG_RECHECK_EVERY !== 0) return;
		if (st.blob.length < LANG_MIN_CHARS) return;

		const lang = franc(st.blob, { minLength: 10 });
		if (!lang || lang === "und") return;
		channelLanguage.set(g, { lang, updated: Date.now() });
	}

	// !top ranking: channels by messages in the last 60s (messages-per-minute).
	function topActiveChannels(limit = 5) {
		const out = [];
		const t = now();
		const cutoff = t - ACTIVITY_WINDOW_SEC;
		for (const [g, arr] of channelActivity.entries()) {
			if (arr) while (arr.length && arr[0] < cutoff) arr.shift();
			// a channel with nothing left in the window is not "scoring zero", it is
			// gone - and leaving the key behind is what made this scan grow without
			// bound over the life of the process
			if (!arr || arr.length === 0) {
				channelActivity.delete(g);
				continue;
			}
			out.push({ g, mpm: arr.length, count: arr.length });
		}
		out.sort((a, b) => b.mpm - a.mpm);
		return out.slice(0, limit);
	}

	// --- !listen buffers + formatters (ported verbatim) ----------------------
	// a readable display name for a message author: the `n` tag, else a short key.
	function nameOf(ev) {
		return String(getName(ev) || "").trim() || "anon" + String(ev.pubkey || "").slice(0, 4);
	}

	// cross-channel recent-message ring (newest last), bounded.
	function pushRecent(ev, geohash, content) {
		if (!geohash || !content) return;
		recentOther.push({ g: geohash, t: typeof ev.created_at === "number" ? ev.created_at : now(), name: nameOf(ev), content });
		if (recentOther.length > LISTEN_BUFFER_SIZE) recentOther.splice(0, recentOther.length - LISTEN_BUFFER_SIZE);
	}

	// per-language recent buffer, so !listen <lang> can show what a language sounds
	// like right now. detection is per-message here (not the channel blob).
	function rememberMessageLanguage(g, user, text, createdAt) {
		const clean = String(text || "").trim();
		if (clean.length < 10) return;
		const lang = franc(clean, { minLength: 10 });
		if (!lang || lang === "und") return;
		let arr = recentByLanguage.get(lang);
		if (!arr) recentByLanguage.set(lang, (arr = []));
		arr.push({ g, user, msg: clean, t: createdAt || now() });
		if (arr.length > RECENT_BY_LANGUAGE_MAX) arr.shift();
	}

	// shared !listen renderer: a header, then one tight line per message in the raw
	// firehose shape `#geo <name> message  Nm ago`, or a quiet empty note.
	// What !listen is allowed to repeat.
	//
	// This is the one place the bot takes something one person said in one room and
	// says it again, in its own voice, to a room that never saw it. A client can hide
	// a line behind a placeholder for the reader who does not want it; the bot cannot
	// hide anything, because by the time it has spoken the words are a message of its
	// own with the bot's name on them. Repeating a filtered line here would launder it
	// straight past the filter and into a channel that never asked.
	//
	// All three parts of the line are checked, for the same reason the client checks
	// all three: a rendered entry here is `#geo <name> message`, so a filtered channel
	// or a filtered handle is the word published just as surely as a filtered message
	// is. Whichever of the three carries it, the line does not get repeated.
	//
	// Two buffer shapes reach this - recentOther holds {name, content}, the language
	// buffer holds {user, msg} - so both are read rather than normalising first, which
	// would put the check further from the thing it protects.
	const listenable = (m) =>
		!!m &&
		!isProfane(String(m.content ?? m.msg ?? "")) &&
		!isProfane(String(m.name ?? m.user ?? "")) &&
		!isProfane(String(m.g ?? ""));

	function listenBlock(header, items, empty) {
		if (!items.length) return `${header}\n\n${empty}`;
		const nowSec = now();
		const body = items
			.map((m) => `#${m.g} <${m.name}> ${clipText(String(m.content || "").replace(/\s+/g, " ").trim(), 100)} ${timeAgo(nowSec, m.t)} ago`)
			.join("\n");
		return `${header}\n\n${body}`;
	}

	// !listen (no arg): recent messages from channels OTHER than the caller's. the
	// point is to catch a live convo you might chime in on, so anything older than
	// LISTEN_FRESH_SEC is dropped rather than backfilling the list with stale chatter
	// when the network is quiet.
	function buildListenOutput(currentG, n) {
		const cutoff = now() - LISTEN_FRESH_SEC;
		const picked = [];
		for (let i = recentOther.length - 1; i >= 0 && picked.length < n; i--) {
			const m = recentOther[i];
			if (!m || !m.g || !m.t || m.t < cutoff || m.g === currentG) continue;
			if (!listenable(m)) continue; // filtered before counting, so n means n readable ones
			picked.push(m);
		}
		picked.reverse(); // oldest -> newest for readability
		return listenBlock("recent messages:", picked, "nothing else active right now");
	}

	// !listen <#geohash>: recent messages from one specific channel.
	function buildListenOutputForChannel(targetG, n) {
		const picked = [];
		for (let i = recentOther.length - 1; i >= 0 && picked.length < n; i--) {
			const m = recentOther[i];
			if (!m || !m.g || m.g !== targetG) continue;
			if (!listenable(m)) continue;
			picked.push(m);
		}
		picked.reverse();
		return listenBlock(`recent in #${targetG}:`, picked, "nothing here yet");
	}

	// !listen <lang>: recent messages detected in an ISO-639-3 language (eng/rus/...).
	function buildListenOutputForLanguage(code, n) {
		const recent = (recentByLanguage.get(String(code || "").trim().toLowerCase()) || []).filter(listenable);
		const picked = [...recent].slice(-n).reverse();
		// this buffer stores {user,msg}; normalize to the {name,content} listenBlock wants
		const items = picked.map((m) => ({ g: m.g, name: m.user, content: m.msg, t: m.t }));
		return listenBlock(`recent in ${code}:`, items, "nothing detected yet");
	}

	// --- reverse-geocoded flags (Nominatim, cached) -------------------------
	async function geocodeGeohash(g) {
		if (geoNameCache.has(g)) return geoNameCache.get(g);

		const coords = geohashToLatLon(g);
		if (!coords) {
			const result = { country_code: null, geocodable: false };
			cacheGeo(g, result);
			return result;
		}

		let countryCode = null;
		let label = null;
		try {
			const url =
				`https://nominatim.openstreetmap.org/reverse?format=json` +
				`&lat=${coords.lat}&lon=${coords.lon}&zoom=10&addressdetails=1&accept-language=en`;
			// hard timeout: this enrichment (flag for !top, label for !goto) must NEVER
			// stall a reply. A host that can't reach nominatim (or a slow/rate-limited
			// response) would otherwise leave the awaiting command hanging forever.
			const res = await fetch(url, {
				headers: { "User-Agent": NOMINATIM_UA, "Accept-Language": "en" },
				signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
			});
			if (res.ok) {
				const json = await res.json().catch(() => null);
				if (json?.address) {
					countryCode = String(json.address.country_code || "").toLowerCase() || null;
					label = formatGeoLabel(g, json.address);
				}
			}
		} catch {
			// timeout / network hiccup: geocodable-but-unknown (🌐); don't cache a hard miss
			return { country_code: null, label: null, lat: coords.lat, lon: coords.lon, geocodable: true };
		}

		const result = { country_code: countryCode, label, lat: coords.lat, lon: coords.lon, geocodable: true };
		cacheGeo(g, result);
		return result;
	}

	// build a human place label from a Nominatim address, scaled to the geohash's
	// precision (broad channels name a country, local ones a city). Ported verbatim.
	function formatGeoLabel(g, addr) {
		const len = g.length;
		const country = addr.country || null;
		const state = addr.state || addr.region || addr.state_district || addr.province || null;
		const city = addr.city || addr.town || addr.village || addr.municipality || addr.county || null;

		const withCountry = (place) => {
			if (!place) return country || null;
			if (!country) return place;
			if (String(place).toLowerCase() === String(country).toLowerCase()) return country;
			return `${place}, ${country}`;
		};

		if (len <= 2) return country;
		if (len === 3) return withCountry(state);
		if (len <= 5) {
			if (city && state) return withCountry(`${city}, ${state}`);
			if (city) return withCountry(city);
			if (state) return withCountry(state);
			return country;
		}
		if (city) return withCountry(city);
		if (state) return withCountry(state);
		return country;
	}

	// forward geocode a free-text place query to { lat, lon, label } (or null),
	// cached by normalized query so the same place never hits nominatim twice - a
	// place's coordinates don't change, and !goto <place> is the kind of thing that
	// gets repeated. the Promise itself is cached, so simultaneous lookups of the
	// same place share one request. a resolved value (hit or genuine no-match) stays
	// cached; a thrown request (down/rate-limited/timeout) is evicted so it retries.
	function geocodePlaceQuery(query) {
		const q = String(query || "").trim();
		if (!q) return Promise.resolve(null);
		const key = q.toLowerCase().replace(/\s+/g, " ");
		const cached = placeCache.get(key);
		if (cached) return cached;

		const p = (async () => {
			const url =
				`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}` +
				`&format=jsonv2&limit=1&addressdetails=1&accept-language=en`;
			const res = await fetch(url, {
				headers: { "User-Agent": NOMINATIM_UA, "Accept-Language": "en" },
				signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
			});
			if (!res.ok) throw new Error(`geocode failed (${res.status})`);
			const json = await res.json().catch(() => null);
			const hit = Array.isArray(json) ? json[0] : null;
			if (!hit) return null;
			const lat = Number(hit.lat);
			const lon = Number(hit.lon);
			if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
			return { lat, lon, label: String(hit.display_name || q).trim() };
		})();

		p.catch(() => placeCache.delete(key)); // don't cache transient failures
		if (placeCache.size >= PLACE_CACHE_MAX) placeCache.clear();
		placeCache.set(key, p);
		return p;
	}

	// !goto's resolver: a "lat, lon" pair, else a place-name lookup.
	async function resolveGotoTarget(input) {
		const raw = String(input || "").trim();
		if (!raw) return null;
		const coords = parseLatLonInput(raw);
		if (coords) return { lat: coords.lat, lon: coords.lon, label: `${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)}` };
		return await geocodePlaceQuery(raw);
	}

	function cacheGeo(g, result) {
		if (geoNameCache.size >= GEO_CACHE_MAX) geoNameCache.clear();
		geoNameCache.set(g, result);
	}

	async function getGeohashFlag(g) {
		const geo = await geocodeGeohash(g);
		if (!geo?.geocodable) return "🌀"; // word-channel / non-geohash
		return countryCodeToFlag(geo?.country_code);
	}

	// --- outgoing ------------------------------------------------------------
	// Every event the bot emits is built here - replies, announcements, all of it - so
	// this is the one place the outbound nonce has to go.
	function makeBotChatMessage(content, geohash) {
		const tags = [
			["g", geohash],
			["n", botName],
			["client", GLUB_CLIENT_TAG],
		];
		// ...and the build behind that claim. The version field goes last, matching the
		// client's own tag order, so a reader written for the older three-tag shape
		// still finds a message's formatting in the first pair rather than this.
		if (build) tags.push([GLUB_TAG, "v", build]);
		const unsigned = {
			kind: CHAT_KIND,
			created_at: now(),
			tags,
			content,
			pubkey: pk,
		};
		// Mined before signing, because the nonce is part of what the id is over.
		// A null tag means the mine gave up, and the message goes unmined rather
		// than not at all - see mineNonceTag.
		const nonce = mineNonceTag(unsigned, BOT_POW);
		if (nonce) unsigned.tags.push(nonce);
		return finalizeEvent(unsigned, sk);
	}

	// the promo suffix for the CURRENT command's reply, chosen once per dispatch
	// from the triggering event (see dispatch). reply() appends it and clears it,
	// so only the command's first posted line carries the nudge. Best-effort under
	// rare async interleaving of two commands - it's a cosmetic promo, worst case a
	// reply gets a different 25% draw than intended.
	let promoForReply = "";
	// the lower-cased "client" tag value on an event ("" if none).
	function clientOf(ev) {
		const tags = Array.isArray(ev?.tags) ? ev.tags : [];
		const tag = tags.find((t) => Array.isArray(t) && t[0] === "client");
		return tag && typeof tag[1] === "string" ? tag[1].toLowerCase() : "";
	}
	// pick the promo for a triggering event: nothing if disabled, the sender is
	// already on glub.chat (don't sell them what they're using), or the dice miss.
	function pickPromo(ev) {
		if (!PROMO_RATE || !ev) return "";
		if (clientOf(ev) === "glub.chat") return "";
		return Math.random() < PROMO_RATE ? PROMO_TEXT : "";
	}

	function reply(content, geohash) {
		if (!content || !geohash) return;
		const promo = promoForReply;
		promoForReply = ""; // consume: only the first reply of a command carries it
		const ev = makeBotChatMessage(content + promo, geohash);
		const sent = broadcast?.(ev, geohash);
		console.log(`[bot] reply -> #${geohash} (${sent ?? 0} relays)${promo ? " +promo" : ""}`);
	}

	// A message nobody asked for - the background sweep noticing a donation landed,
	// possibly minutes after the /donate that started it. Deliberately not reply():
	// promoForReply belongs to a dispatch, and borrowing it here would staple one
	// command's promo onto an unrelated announcement long after the fact.
	function announce(content, geohash) {
		if (!content || !geohash) return;
		const ev = makeBotChatMessage(content, geohash);
		const sent = broadcast?.(ev, geohash);
		console.log(`[bot] announce -> #${geohash} (${sent ?? 0} relays)`);
	}

	// --- shouts -----------------------------------------------------------------
	// Ported from the standalone bitbot, and the reason it works this way is worth
	// keeping: a shout is opportunistic, not a broadcast. The job sits in a list for
	// its window and gets delivered to a channel the first time that channel shows
	// live activity - so it reaches people who are there, in the order they turn up,
	// rather than every geohash the index has ever seen.
	const shouts = [];
	let shoutSeq = 0;
	let shoutLastMs = 0; // global across all jobs, so two shouts can't double the rate

	function startShout(message, owner = "") {
		const msg = String(message || "").trim();
		if (!msg) return null;
		// the owner rides on the job so `!shout stop` can mean "mine" for a caller who
		// is not an admin - without it, stop would either be an admin-only verb (and a
		// non-admin typing it would BROADCAST the word "stop") or a way for anyone to
		// cancel everybody else's
		const job = { id: ++shoutSeq, msg, owner: String(owner || "").toLowerCase(), until: now() + SHOUT_WINDOW_SEC, channels: new Set() };
		shouts.push(job);
		console.log(`[bot] shout #${job.id} queued for ${SHOUT_WINDOW_SEC}s`);
		return job;
	}

	// Drop jobs that ran out of time or hit their channel cap.
	function pruneShouts() {
		const t = now();
		for (let i = shouts.length - 1; i >= 0; i--) {
			const job = shouts[i];
			if (t < job.until && job.channels.size < SHOUT_MAX_CHANNELS) continue;
			shouts.splice(i, 1);
			console.log(`[bot] shout #${job.id} done, reached ${job.channels.size} channels`);
		}
	}

	// `owner` empty = stop everything (an admin). Otherwise only that pubkey's own.
	function stopShouts(owner = "") {
		const pk = String(owner || "").toLowerCase();
		let n = 0;
		for (let i = shouts.length - 1; i >= 0; i--) {
			if (pk && shouts[i].owner !== pk) continue;
			shouts.splice(i, 1);
			n++;
		}
		if (n) console.log(`[bot] stopped ${n} shout(s)${pk ? ` for ${pk.slice(0, 12)}` : ""}`);
		return n;
	}

	// Called for every channel we see activity in. Delivers at most ONE shout per
	// sighting: with several queued, a single busy channel would otherwise receive
	// all of them back to back, which is the exact thing that reads as spam.
	function maybeShout(geo) {
		pruneShouts();
		if (!geo || !shouts.length) return;

		const ms = Date.now();
		if (ms - shoutLastMs < SHOUT_INTERVAL_MS) return;

		for (const job of shouts) {
			if (job.channels.has(geo)) continue; // already reached; never twice
			job.channels.add(geo);
			shoutLastMs = ms;
			announce(job.msg, geo);
			console.log(`[bot] shout #${job.id} -> #${geo} (${job.channels.size})`);
			break; // one per sighting keeps delivery gentle
		}

		pruneShouts();
	}

	// called by the zap watcher when a zap makes somebody a patron. The thank-you goes
	// to the channel /donate was typed in (the zap request's g tag), which is also the
	// channel that watched them decide to do it. A zap from another client has no
	// channel, and gets no announcement.
	function announcePatron(patron, zap) {
		if (!patron || !zap?.geohash) return;
		announce(`thank you. you're a patron: ${nip05Of(patron.name)}. !nip05 <name> to change it`, zap.geohash);
	}

	// --- commands ------------------------------------------------------------
	// !top: the most active channels, messages-per-minute over the last 60s. The
	// layout is the original bot's: a numbered list, geohashes padded into a
	// column, each with its mpm + the derived "one message every Ns" and a
	// detected-language flag, then a unique-active-users tally.
	async function cmdTop(geo) {
		const top = topActiveChannels(5);

		if (top.length === 0) {
			reply("top channels: (no activity yet)", geo);
			return;
		}

		const maxG = Math.max(...top.map((x) => x.g.length)); // pad geohashes so the columns line up
		const flags = await Promise.all(top.map((x) => getGeohashFlag(x.g)));

		const lines = top.map((x, i) => {
			const gPadded = x.g.padEnd(maxG, " ");
			const mpm = x.count.toFixed(1);
			const secs = (60 / x.count).toFixed(2); // avg gap: one message every N seconds
			const langCode = channelLanguage.get(x.g)?.lang;
			const langPart = langCode ? ` ${langCode} ${flags[i] || "🌐"}` : "";
			return `${i + 1}. #${gPadded} — ${mpm}/mpm (${secs}s)${langPart}`;
		});

		reply(`top channels:\n\n${lines.join("\n")}\n\nactive users: ${activeUserCount()}`, geo);
	}

	// !stats: how busy the network has been, and its records (see tally.mjs). Every row
	// keeps to HELP_LINE_BUDGET, so the columns hold on a phone.
	const num = (n) => n.toLocaleString("en-US");
	const hh = (h) => `${String(h).padStart(2, "0")}:00`;
	const utcDate = (sec) => {
		const d = new Date(sec * 1000);
		const year = d.getUTCFullYear() === new Date().getUTCFullYear() ? "" : ` ${d.getUTCFullYear()}`; // a record can be old
		return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).toLowerCase() + year;
	};
	const weekday = (sec) => new Date(sec * 1000).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }).toLowerCase();
	const row = (k, v) => k.padEnd(11) + v;
	// as many of these as the row has room for
	const fitting = (items) => {
		while (items.length > 1 && row("", items.join(", ")).length >= HELP_LINE_BUDGET) items = items.slice(0, -1);
		return items.join(", ");
	};
	// the 24 hours of a day as one line, midnight utc first
	const hoursLine = (byHour) => {
		const max = Math.max(...byHour);
		return `${byHour.map((n) => (n ? "▁▂▃▄▅▆▇█"[Math.ceil((n / max) * 8) - 1] : "·")).join("")}\n0     6     12    18   utc`;
	};
	const RECORD_TITLES = { day: "busiest day", hour: "busiest hour", minute: "busiest minute", people: "most people in a day" };
	function recordLines(kind, n) {
		return tally.records(kind, n).map((r, i) => {
			const time = kind === "hour" || kind === "minute" ? ` ${new Date(r.at * 1000).toISOString().slice(11, 16)}` : "";
			return `${i + 1}. ${(kind === "people" ? "~" : "") + num(r.value)}`.padEnd(12) + utcDate(r.at) + time;
		});
	}

	function cmdStats(geo, args) {
		const what = String(args[0] || "").toLowerCase();
		const since = now() - tally.began < 7 * 86_400 ? `\n\ncounting since ${utcDate(tally.began)}` : "";

		if (!what) {
			const s = tally.day();
			if (!s.msgs) return reply("stats: nothing counted yet", geo);
			const lines = [
				row("messages", num(s.msgs) + (s.change === null ? "" : ` (${s.change < 0 ? "" : "+"}${s.change}%)`)),
				row("people", `~${num(s.people)}`),
				row("channels", num(s.channels)),
				s.busiest && row("busiest", `#${s.busiest}`),
				s.peak && row("peak", `${hh(s.peak.hour)} utc (${num(s.peak.msgs)})`),
				s.langs.length && row("languages", fitting(s.langs)),
				s.said && row("most said", s.said),
				s.emoji.length && row("emoji", s.emoji.join(" ")),
			].filter(Boolean);
			return reply(`stats, last 24 hours:\n\n${lines.join("\n")}${since}`, geo);
		}

		if (what === "records" || what === "record") {
			const kind = String(args[1] || "").toLowerCase();
			const one = Object.hasOwn(RECORD_TITLES, kind);
			const blocks = (one ? [kind] : RECORD_KINDS).map((k) => [RECORD_TITLES[k], recordLines(k, one ? undefined : 3)]).filter(([, l]) => l.length);
			if (!blocks.length) return reply("records: none yet", geo);
			return reply(`${blocks.map(([title, l]) => `${title}:\n${l.join("\n")}`).join("\n\n")}\n\ntimes are utc${since}`, geo);
		}

		if (what === "week") {
			const w = tally.week();
			if (!w.msgs) return reply("stats: nothing counted yet", geo);
			const max = Math.max(...w.days.map((d) => d.msgs));
			const lines = w.days
				.filter((d) => d.msgs || d.day >= tally.began)
				.map((d) => `${weekday(d.day)}  ${"█".repeat(Math.max(d.msgs ? 1 : 0, Math.round((d.msgs / max) * 16))).padEnd(16)}  ${num(d.msgs)}`);
			return reply(`stats, last 7 days:\n\n${lines.join("\n")}\n\nby hour:\n${hoursLine(w.byHour)}${since}`, geo);
		}

		// anything else is a channel
		const g = what.replace(/^#/, "");
		const w = isProfane(g) ? null : tally.week(g);
		if (!w?.msgs) return reply("nothing counted there this week", geo);
		// the four hours in a row with the most in them
		const four = (h) => [0, 1, 2, 3].reduce((n, i) => n + w.byHour[(h + i) % 24], 0);
		const best = w.byHour.map((_, h) => h).reduce((a, h) => (four(h) > four(a) ? h : a), 0);
		const lines = [row("messages", num(w.msgs)), row("today", num(w.days[6].msgs)), row("rank", `${num(w.rank)} of ${num(w.of)}`), row("best time", `${hh(best)} to ${hh((best + 4) % 24)} utc`)];
		reply(`#${g}, last 7 days:\n\n${lines.join("\n")}\n\n${hoursLine(w.byHour)}${since}`, geo);
	}

	// A lonely hello, pointed at a room with people in it (see greeter.mjs, which decides
	// all of it). On unless an admin has said !greet off.
	const greeter = createGreeter({
		say: (text, geo) => {
			console.log(`[bot] greet #${geo}`);
			announce(text, geo);
		},
		enabled: () => !admin?.getGreetOff?.(),
		allowed: (geo) => !feedMode?.isDropped?.(geo),
	});
	setInterval(() => greeter.tick(), 15_000).unref?.();

	function cmdGreet(c) {
		const word = String(c.args[0] || "").toLowerCase();
		const want = AI_ON_WORDS.has(word) ? true : AI_OFF_WORDS.has(word) ? false : null;
		if (word && want === null) return reply("!greet on\n!greet off\n!greet (status)", c.geo);
		if (want !== null) admin.setGreetOff(!want);
		const s = greeter.stats();
		const open = greeter.talking().slice(0, 5).map((r) => `#${r.geo}  ${r.people} people  ${r.lang || "mixed"}`);
		reply(
			`greet: ${admin.getGreetOff() ? "off" : "on"}\n\n` +
				`since restart:\npointed    ${s.sent}\nwent       ${s.went}\nanswered   ${s.answered} (by people)\nnowhere    ${s.nowhere} (no room to send to)\n\n` +
				`rooms talking now:\n${open.join("\n") || "none"}`,
			c.geo,
		);
	}

	// !hazards: every event the hazard alerts are still watching, the !top way - the
	// broadest channel it would be posted in, what it is, how long it stays live and
	// how many channels have had it. Public: it is a reading of public feeds.
	function cmdHazards(geo) {
		const list = (hazardList?.() || []).slice();
		// Which sources are actually answering - so "nothing" can be told apart from
		// "can't reach gdacs". One short line per source:
		//   usgs ok - 7 events
		//   gdacs FAILING - http 403
		//   nws ok - nothing now
		const sources = (hazardSources?.() || []).map((x) => {
			if (!x.polled) return `${x.name} not polled yet`;
			if (!x.ok) return `${x.name} FAILING - ${x.error || "no answer"}`;
			return `${x.name} ok - ${x.count ? `${x.count} event${x.count === 1 ? "" : "s"}` : "nothing now"}`;
		});
		const sourceBlock = sources.length ? `\n\nsources:\n${sources.join("\n")}` : "";
		if (!list.length) {
			reply(`hazards:\n\nnothing being watched right now${sourceBlock}`, geo);
			return;
		}
		const left = (ms) => {
			const m = Math.max(1, Math.round(ms / 60_000));
			return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
		};
		// Three short lines per event rather than one long one, each held to roughly
		// the width a phone shows without wrapping (see HELP_LINE_BUDGET):
		//   1. ⚠️ tornado warning - 25m left
		//      Oklahoma, OK - #9y6c
		//      sent 3: #9y6cb #9y6c8 #9y6c
		// The geohash on line two is the broadest channel it would be posted in; line
		// three is where it HAS been posted, newest first, as many as fit.
		const shown = list.slice(0, 8);
		const sentLine = (x) => {
			if (!x.told) return "not sent yet";
			let line = `sent ${x.told}:`;
			let n = 0;
			for (const g of x.channels.slice(0, 5)) {
				// room left for the "+N" that may follow, inside the 3-space indent
				const tail = x.told - n - 1 > 0 ? ` +${x.told - n - 1}`.length : 0;
				if (3 + (line + ` #${g}`).length + tail > HELP_LINE_BUDGET) break;
				line += ` #${g}`;
				n++;
			}
			return n < x.told ? `${line} +${x.told - n}` : line;
		};
		const blocks = shown.map((x, i) =>
			[
				`${i + 1}. ${x.urgent ? "⚠️ " : ""}${x.title} - ${left(x.leftMs)} left`,
				`   ${x.where ? `${x.where} - ` : ""}#${x.geohash}`,
				`   ${sentLine(x)}`,
			].join("\n"));
		const more = list.length > shown.length ? ` (+${list.length - shown.length} more)` : "";
		reply(`hazards:\n\n${blocks.join("\n\n")}\n\n${list.length} watching${more}\nposted nearby when someone talks${sourceBlock}`, geo);
	}

	// !listen: recent chat. bare = other channels; <lang> = a detected language;
	// otherwise treat the arg as a #geohash. (a leading # is optional.)
	function cmdListen(geo, args) {
		const target = args.length >= 1 ? String(args[0] || "").trim().toLowerCase().replace(/^#/, "") : "";
		// The channel header echoes the argument, and the argument is whatever was
		// typed - so this is not only about rooms that exist. `!listen #<slur>` would
		// have the bot publish any word at all, in its own voice, to the room the
		// command was sent from, with no channel of that name needing to exist.
		//
		// Answered as an empty channel rather than as a refusal, because that is what
		// the truthful answer already is: listenable() drops every message from a
		// filtered room, so the block would come back empty regardless. This just
		// declines to repeat the name back while saying so.
		if (target && isProfane(target)) return reply("nothing here yet", geo);
		let msg;
		if (!target) msg = buildListenOutput(geo, LISTEN_SHOW);
		else if (recentByLanguage.has(target)) msg = buildListenOutputForLanguage(target, LISTEN_SHOW);
		else msg = buildListenOutputForChannel(target, LISTEN_SHOW);
		reply(msg, geo);
	}

	// !goto: with an arg, resolve a place-name or "lat,lon" to a ladder of geohash
	// channels at each precision. With NO arg, describe the CURRENT channel's real-
	// world location instead. Faithful to the old ladder format.
	async function cmdGoto(geo, args) {
		const raw = String(args.join(" ") || "").trim();

		// no arg: reverse-lookup where this channel actually is on the map.
		if (!raw) {
			const coords = geohashToLatLon(geo);
			if (!coords) {
				reply(`#${geo} is not a map location`, geo);
				return;
			}
			const info = await geocodeGeohash(geo);
			const label = (info?.label || "unknown area").toLowerCase();
			const flag = countryCodeToFlag(info?.country_code);
			const span = formatRegionSize(geo);
			reply(
				`#${geo}:\n\n` +
					`${label} ${flag}\n` +
					`${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)}` +
					(span ? `\n${span}` : ""),
				geo,
			);
			return;
		}

		let target;
		try {
			target = await resolveGotoTarget(raw);
		} catch (err) {
			console.error("[bot] !goto failed:", err?.message || err);
			reply("could not reach the map right now", geo);
			return;
		}
		if (!target) {
			reply("no match for that place", geo);
			return;
		}

		const ladder = [
			[2, "broad"],
			[3, "region"],
			[4, "city"],
			[5, "district"],
			[6, "local"],
		]
			.map(([p, label]) => {
				const gh = latLonToGeohash(target.lat, target.lon, p);
				const size = formatRegionSize(gh);
				return `- #${gh} ${label}${size ? `, ${size}` : ""}`;
			})
			.join("\n");

		reply(`${target.label.toLowerCase()}:\n${target.lat.toFixed(4)}, ${target.lon.toFixed(4)}\n\n${ladder}`, geo);
	}

	// !seen <name>: the channels a name was last active in (newest first), matched
	// on the bare name so "@6ix#dead" and "6ix" both work - and the npub behind the
	// name, last, so it can be copied off the bottom. Names are not unique: when
	// several keys used one recently each gets its own line, tagged with the #abcd
	// a client shows beside the name, and "name#abcd" narrows it to the one.
	function cmdSeen(geo, args) {
		const targetRaw = args.join(" ").trim();
		if (!targetRaw) {
			reply("usage:\n\n!seen <name>", geo);
			return;
		}
		const n = normalizeSeenName(targetRaw);
		const hits = seenByName.get(n) || [];
		if (!hits.length) {
			reply(`${targetRaw}:\n\nnot seen recently`, geo);
			return;
		}
		const nowSec = now();
		const items = [...hits].reverse().slice(0, SEEN_MAX_PER_NAME); // newest first
		const tag = ((/#([0-9a-f]{4})$/i.exec(targetRaw) || [])[1] || "").toLowerCase();
		const keys = [...(keysByName.get(n) || [])].reverse().filter((x) => !tag || x.pk.endsWith(tag));
		const npubs =
			keys.length === 1
				? encodeNpub(keys[0].pk)
				: keys.map((x) => `#${x.pk.slice(-4)} ${encodeNpub(x.pk)}`).join("\n");
		reply(`${targetRaw}:\n\n` + items.map((x) => `#${x.g} ${timeAgo(nowSec, x.t)} ago`).join("\n") + (npubs ? `\n\n${npubs}` : ""), geo);
	}

	// !notes: the location notes on a channel, from our note cache (works for any
	// channel string, geocodable or not, and includes notes nested beneath it) - OR
	// one person's notes, named by @mention or npub. Paginated either way.
	// forms: !notes | !notes <page> | !notes <channel> [page]
	//        !notes @name[#abcd] [page] | !notes <npub> [page]
	//
	// A bare word stays a channel, as it always was: only "@" or an npub/hex key means
	// a person, so nothing anyone already types changes meaning.
	const NOTES_USAGE = "usage:\n\n!notes\n!notes <page>\n!notes <#channel> [page]\n!notes <@name> [page]\n!notes <npub> [page]";
	function cmdNotes(geo, args) {
		let channel = String(geo || "").trim().toLowerCase();
		let page = 1;
		const raw0 = String(args[0] || "").trim();
		const a0 = raw0.toLowerCase();
		const a1 = String(args[1] || "").trim();
		if (a1 && !/^\d+$/.test(a1)) {
			reply(NOTES_USAGE, geo);
			return;
		}
		if (a0.startsWith("@") || /^npub1/.test(a0) || /^[0-9a-f]{64}$/.test(a0)) {
			cmdNotesByPerson(geo, raw0, a1 ? Number(a1) : 1).catch((e) => console.warn("[bot] !notes by person failed:", e?.message || e));
			return;
		}
		if (a0) {
			if (/^\d+$/.test(a0)) {
				if (a1) {
					reply(NOTES_USAGE, geo);
					return;
				}
				page = Number(a0);
			} else {
				channel = a0.replace(/^#/, "");
				if (a1) page = Number(a1);
			}
		}
		if (!channel) {
			reply("give a channel", geo);
			return;
		}

		const notes = notesSnapshot(channel);
		if (!notes.length) {
			reply(`notes in #${channel}:\n\nnone yet`, geo);
			return;
		}
		const chanArg = channel === String(geo || "").trim().toLowerCase() ? "" : `${channel} `;
		const { items, p, totalPages } = notesPage(notes, page, (ev) => `#${getGeohash(ev) || channel} <${String(getName(ev) || "").trim() || "anon"}> `);
		// !top-style footer stat: the total, plus the next-page hint when there's more
		const more = p < totalPages ? `. page ${p}/${totalPages}. !notes ${chanArg}${p + 1} for more` : "";
		reply(`notes in #${channel}:\n\n${items}\n\n${notes.length} total${more}`, geo);
	}

	// One page of a newest-first note list, in !listen's line shape: <prefix> body Nm ago
	function notesPage(notes, page, prefixOf) {
		const totalPages = Math.max(1, Math.ceil(notes.length / NOTES_PAGE_SIZE));
		const p = Math.min(Math.max(1, page), totalPages);
		const start = (p - 1) * NOTES_PAGE_SIZE;
		const nowSec = now();
		const items = notes
			.slice(start, start + NOTES_PAGE_SIZE)
			.map((ev) => {
				const body = clipText(String(ev.content || "").replace(/\s+/g, " ").trim(), NOTE_CLIP);
				return `${prefixOf(ev)}${body} ${timeAgo(nowSec, ev.created_at)} ago`;
			})
			.join("\n");
		return { items, p, totalPages };
	}

	// !notes @name / !notes npub: whose key, then their notes.
	//
	// A name is resolved the way !seen resolves one - from the keys seen using it
	// recently - because a name is not an identity: two people can wear it. One key is
	// an answer; several is a question back, listing each with the #abcd a client shows
	// beside the name, so "@name#abcd" picks one. An npub needs no resolving.
	async function cmdNotesByPerson(geo, rawArg, page) {
		let pk = "";
		let label = rawArg;
		const low = rawArg.toLowerCase();
		if (/^npub1/.test(low)) {
			try {
				const d = nip19.decode(low);
				if (d.type === "npub") pk = String(d.data).toLowerCase();
			} catch {}
			if (!pk) {
				reply(`"${clipText(rawArg, 24)}" is not an npub`, geo);
				return;
			}
			label = `${low.slice(0, 12)}…${low.slice(-4)}`;
		} else if (/^[0-9a-f]{64}$/.test(low)) {
			pk = low;
			label = `${low.slice(0, 8)}…${low.slice(-4)}`;
		} else {
			const n = normalizeSeenName(rawArg);
			if (!n) {
				reply(NOTES_USAGE, geo);
				return;
			}
			const tag = ((/#([0-9a-f]{4})$/i.exec(rawArg) || [])[1] || "").toLowerCase();
			const keys = [...(keysByName.get(n) || [])].reverse().filter((x) => !tag || x.pk.endsWith(tag));
			if (!keys.length) {
				reply(`${rawArg}:\n\nnot seen recently - try !notes <npub>`, geo);
				return;
			}
			if (keys.length > 1) {
				const list = keys.map((x) => `@${n}#${x.pk.slice(-4)}`).join("\n");
				reply(`${rawArg} is more than one person - pick one:\n\n${list}`, geo);
				return;
			}
			pk = keys[0].pk;
			label = `@${n}#${pk.slice(-4)}`;
		}
		if (!authorNotes) {
			reply("notes by person aren't available here", geo);
			return;
		}

		const notes = await personNotesSnapshot(pk);
		if (/^(npub1|[0-9a-f]{64})/.test(low) && profileName) {
			try {
				const nm = String((await profileName(pk)) || "").trim();
				if (nm) label = `${nm} (${label})`;
			} catch {}
		}
		if (!notes.length) {
			reply(`notes by ${label}:\n\nnone found`, geo);
			return;
		}
		const { items, p, totalPages } = notesPage(notes, page, (ev) => (getGeohash(ev) ? `#${getGeohash(ev)} ` : ""));
		// the next-page hint repeats what was typed, so a long npub pages as easily as a name
		const more = p < totalPages ? `. page ${p}/${totalPages}. !notes ${rawArg} ${p + 1} for more` : "";
		reply(`notes by ${label}:\n\n${items}\n\n${notes.length} recent${more}`, geo);
	}

	// one person's notes: their recent notes from general relays plus any location
	// notes of theirs we cache (geo relays are not where a big relay looks), merged,
	// newest first. Snapshotted like a channel's so paging is stable.
	async function personNotesSnapshot(pk) {
		const key = "pk:" + pk;
		const hit = notesSnapshots.get(key);
		if (hit && Date.now() - hit.at < NOTES_SNAPSHOT_TTL_MS) return hit.notes;
		let fetched = [];
		try {
			fetched = (await authorNotes(pk)) || [];
		} catch {}
		const cached = store?.notesByAuthor ? store.notesByAuthor(pk, NOTES_FETCH_CAP) : [];
		const byId = new Map();
		for (const ev of [...fetched, ...cached]) if (ev && ev.id && ev.pubkey === pk) byId.set(ev.id, ev);
		const notes = [...byId.values()].sort((a, b) => b.created_at - a.created_at).slice(0, NOTES_FETCH_CAP);
		notesSnapshots.set(key, { at: Date.now(), notes });
		return notes;
	}

	// cached page source: query the note store once per channel and reuse it while
	// paging (a fresh query per page could reorder under new arrivals).
	function notesSnapshot(channel) {
		const hit = notesSnapshots.get(channel);
		if (hit && Date.now() - hit.at < NOTES_SNAPSHOT_TTL_MS) return hit.notes;
		const notes = store?.notesByPrefix ? store.notesByPrefix(channel, NOTES_FETCH_CAP) : [];
		notesSnapshots.set(channel, { at: Date.now(), notes });
		return notes;
	}

	// a relay source url for display: drop the ws(s):// scheme + trailing slash so
	// it reads as a bare host. "api:publish" (an event that came in via our own
	// publish endpoint, not a relay socket) and unknowns get a friendly label.
	function prettyRelay(source) {
		const s = String(source || "").trim();
		if (!s || s === "?") return "unknown";
		if (s === "api:publish") return "api (direct publish)";
		return s.replace(/^wss?:\/\//i, "").replace(/\/+$/, "");
	}

	// a compact delay label: sub-second in ms, otherwise seconds with one decimal.
	function formatDelay(ms) {
		return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
	}

	// !ping: a liveness/latency check. Reports how long the command took to reach
	// the bot (receipt wall-clock minus the message's created_at) and which relay
	// carried it here. created_at is second-resolution, so the delay is an estimate
	// (and clamps at 0 when a sender's clock runs slightly ahead), but it's a real
	// one-way propagation figure and the relay is exactly the socket it arrived on.
	function cmdPing(c) {
		const ageMs = Math.max(0, c.recvMs - c.ev.created_at * 1000);
		// Two lines, and the labels are gone: "delay" and "relay" were spending a word
		// each on something the shape already says. A figure in ms next to "pong!" is
		// the round trip, and a host on its own line is where it came from.
		reply(`pong! ${formatDelay(ageMs)}\n${prettyRelay(c.source)}`, c.geo);
	}

	// !help: generated from the registry, so a new command shows up here for free.
	//
	// Laid out as a table rather than a bulleted list, because the reader is holding
	// a phone. #terminal is `white-space: pre-wrap`, so padding the names to a
	// common width puts every description in one column - the same trick !top uses
	// on geohashes, and computed the same way, from the longest entry ACTUALLY
	// shown. An admin's list has different members to everyone else's, and a
	// hardcoded width would be wrong for one of them.
	//
	// Wrapping is the thing to avoid: a wrapped row breaks the column and the whole
	// list stops reading as a table. Descriptions are budgeted for it (see
	// HELP_LINE_BUDGET by the registry) rather than trusted to stay short.
	// `usage` is a string, or a function returning one when it has to name something
	// that can change under it (the bot's own name - see !name).
	const usageOf = (c) => String((typeof c.usage === "function" ? c.usage() : c.usage) || `!${c.name}`);

	// How a command's name is printed. An admin-gated one wears a trailing "*", which
	// only ever appears in an admin's own output - everyone else's list has no admin
	// commands in it to mark. It saves an admin having to remember which of the
	// commands they can see are ones nobody else can.
	const labelOf = (c) => `!${c.name}${c.admin ? "*" : ""}`;

	function cmdHelp(geo, arg, asAdmin = false, pubkey = "") {
		const visible = (c) => !c.hidden && commandLive(c) && (!c.admin || asAdmin) && (!c.shownTo || c.shownTo(pubkey));
		const q = String(arg || "").trim().toLowerCase().replace(/^!/, "");
		if (q) {
			const c = byToken.get(q);
			// an admin command stays invisible even when asked for by name - otherwise
			// !help shout is a way to discover exactly what !shout denied you
			if (c && visible(c)) {
				// one form per line. These are the long strings, and a phone would wrap
				// them mid-argument otherwise, which is where they're least readable.
				const forms = usageOf(c)
					.split("\n")
					.map((s) => s.trim())
					.filter(Boolean);
				const alias = c.aliases?.length ? `\n\nalias: ${c.aliases.map((a) => "!" + a).join(", ")}` : "";
				// the "*" is spelled out here rather than left as a symbol: a detail page
				// shows one command, so there is no list for a legend to sit under
				const gated = c.admin ? "\n\n* admin only" : "";
				reply(`${labelOf(c)}. ${c.desc}\n\n${forms.join("\n")}${alias}${gated}`, geo);
				return;
			}
		}
		const shown = COMMANDS.filter(visible).sort((a, b) => a.name.localeCompare(b.name));
		// measured off the rendered LABEL, not the bare name: the admin marker is a
		// character wide and a width that ignored it would push those rows a column
		// right of everyone else's
		const width = Math.max(...shown.map((c) => labelOf(c).length));
		const lines = shown.map((c) => labelOf(c).padEnd(width, " ") + "  " + c.desc);
		// only when there is something marked - a legend for a symbol that does not
		// appear is a line explaining nothing
		const legend = shown.some((c) => c.admin) ? "\n* admin only" : "";
		reply(`commands:\n\n${lines.join("\n")}\n\n!help <command> for details${legend}`, geo);
	}

	// !news: world headlines. One reply, one line per story with its url beneath,
	// blank line between - the same layout the original bot used, which reads as a
	// list on a phone without any markup to lean on.
	//
	// "!news refresh" forces past the cache. It's the escape hatch for a stale hour
	// rather than a way to hammer the feeds: the global command budget already caps
	// how often anything here runs.
	async function cmdNews(geo, args) {
		const force = String(args[0] || "").toLowerCase() === "refresh";
		let items;
		try {
			items = await getHeadlines(force);
		} catch {
			reply("news unavailable right now", geo);
			return;
		}
		if (!items.length) {
			reply("no headlines", geo);
			return;
		}
		const ageMin = newsCache.at ? Math.floor((Date.now() - newsCache.at) / 60_000) : 0;
		const header = ageMin < 1 ? "news:" : `news (${ageMin}m ago):`;
		const entries = items.slice(0, NEWS_COUNT).map((x) => {
			const line = `${clipText(x.title, NEWS_TITLE_CLIP)} (${x.source})`;
			return x.url ? `${line}\n${x.url}` : line;
		});
		reply(`${header}\n\n${entries.join("\n\n")}`, geo);
	}

	// --- !ask / the language model ------------------------------------------------
	// Only registered when a key exists, so with no key `!ask` is an unknown command
	// and takes the same silent path any other unknown one does. Nothing here, and
	// nothing in ai.mjs, ever puts a word about configuration or failure into a
	// channel: a throttled request, a dead card, a 500 and a timeout all look
	// identical from the outside, which is to say they look like nothing at all.
	//
	// The one exception is the empty `!ask`, which gets its usage line like every
	// other command - somebody typed the command name, so they already know it exists
	// and are only asking how to hold it.
	async function cmdAsk(c) {
		const question = String(c.argStr || "").trim();
		if (!question) {
			reply("usage:\n\n!ask <message>", c.geo);
			return;
		}
		const answer = await askAndReply(c.ev, c.geo, question, { asAdmin: c.isAdmin, via: "bang" });
		// dispatch drew a promo for this command; a silent return would leave it sitting
		// in the slot for whatever replies next
		if (!answer) promoForReply = "";
	}

	// Fill the model's view of a channel from the history the api already keeps,
	// once, the first time anybody asks there.
	//
	// Watching live only covers what happened since the bot arrived, so a freshly
	// restarted process asked to summarise an argument that has been running all
	// afternoon has nothing to summarise. The store has that afternoon.
	//
	// What goes in matches what the live path files, so a backfilled transcript and a
	// watched one read the same: real chat only, no commands, nothing the bot said
	// itself. Deliberately NOT filtered through isRenderable - these are stale by
	// definition, which is the entire point, and its recency check would throw away
	// every row.
	function seedContext(geo) {
		const gap = ai.contextGap(geo);
		if (!gap) return;
		if (!store?.history) {
			ai.seed(geo, []); // no store to read: mark it asked rather than retrying forever
			return;
		}
		let rows = [];
		try {
			// ask for more than the gap, because the filtering below throws some away
			rows = store.history({ geo, limit: Math.min(200, gap.want * 4) }) || [];
		} catch (e) {
			console.warn(`[bot] context backfill for #${geo} failed: ${e.message}`);
		}
		const held = new Set(gap.have);
		const entries = rows
			.filter((e) => e && e.kind === CHAT_KIND && String(e.content || "").trim())
			.filter((e) => !botPubkeys.has(e.pubkey) && !burnerPubkeys.has(e.pubkey)) // our own replies (and !react's burners) are not the room talking
			.filter((e) => !String(e.content).trim().startsWith("!")) // commands are not conversation
			.filter((e) => !isCoded(e.content)) // nor is machine text
			.filter((e) => !held.has(e.id)) // already watched it go past
			// strictly older than the live transcript, or the two would interleave and
			// the conversation would read out of order
			.filter((e) => !gap.before || e.created_at < gap.before)
			.map((e) => ({
				who: `@${nameOf(e)}#${String(e.pubkey || "").slice(-4)}`,
				text: String(e.content).trim(),
				at: e.created_at,
				id: e.id,
			}))
			.sort((a, b) => a.at - b.at); // history comes back newest-first; a transcript reads forwards
		const added = ai.seed(geo, entries);
		if (added) console.log(`[bot] context backfill #${geo}: ${added} message(s) from history`);
	}

	// The reply for a request the AI budget refused: one real message, picked at
	// random from the network's recent history, posted straight. It is obviously not
	// an answer, and that is the point - the bot reads as present and a bit strange
	// rather than as broken.
	//
	// FROM ANY CHANNEL, deliberately: an empty geo asks the store for the whole
	// network, so the line that comes back is usually from a room the reader has
	// never been in. That is what makes it land as a non-sequitur instead of as the
	// bot repeating something everyone just watched go past.
	//
	// Only for requests somebody actually addressed to the bot. A keyword trigger is
	// the bot deciding on its own to butt in; being throttled out of that is not a
	// failure anyone noticed, and answering it with a random line would be the bot
	// talking to itself in public.
	//
	// echo.mjs decides what is repeatable. Nothing here is attributed - a quote with
	// a name on it is a different, worse thing than a bot saying something odd.
	//
	// Two thirds of the time. The other third is the oracle below - same job, different
	// voice; cooledDownReply picks between them.
	function echoReply(geo, via) {
		if (!ECHO_ON || via === "keyword" || !store?.history) return "";
		let rows = [];
		try {
			rows = store.history({ geo: "", limit: ECHO_POOL }) || [];
		} catch (e) {
			console.warn(`[bot] echo pool unavailable: ${e.message}`);
			return "";
		}
		const line = echo.pick(rows, { exclude: new Set([...botPubkeys, ...burnerPubkeys]) });
		if (!line) return ""; // nothing repeatable in the buffer; silence is the fallback
		console.log(`[bot] cooled down in #${geo}, echoing instead`);
		// No promo on this one, though !ask drew one on the way in. Two reasons: the
		// line is somebody else's sentence, and stapling "try https://glub.chat/" to
		// it makes it read as though THEY were advertising - and this is the one
		// reply whose whole filter exists to keep urls out of it, so putting one back
		// on the end is incoherent.
		promoForReply = "";
		reply(line, geo);
		return line;
	}

	// The other cooldown reply: one of the twenty /8ball answers, posted straight.
	//
	// It keeps its promo, unlike the echo - this is the bot's own sentence rather than
	// somebody else's, so a url on the end is the bot advertising itself, which is what
	// promos are for.
	function oracleReply(geo, via) {
		if (!ECHO_ON || via === "keyword" || !ORACLE_ANSWERS.length) return "";
		const line = ORACLE_ANSWERS[Math.floor(Math.random() * ORACLE_ANSWERS.length)];
		console.log(`[bot] cooled down in #${geo}, answering as the 8ball instead`);
		reply(line, geo);
		return line;
	}

	// What a throttled request gets: a real line from somewhere on the network, or - a
	// third of the time - an 8ball answer. Which one is a coin toss rather than anything
	// about the question, so the same question twice can come back either way.
	//
	// The oracle also covers for the echo when the echo has nothing to say (an instance
	// with a cold history buffer, or one with echo unavailable). The whole reason this
	// path exists is that silence reads as broken, and a pool that can be empty is a
	// silence waiting to happen; the oracle's pool never is.
	function cooledDownReply(geo, via) {
		if (Math.random() < ORACLE_CHANCE) return oracleReply(geo, via) || echoReply(geo, via);
		return echoReply(geo, via) || oracleReply(geo, via);
	}

	// --- WHO MAY USE THE EXPENSIVE HALF ---------------------------------------------
	//
	// The model costs money per question and the shout reaches rooms nobody opted into,
	// so both are held to the instance's own whitelist rather than offered to the open
	// network. Everything else the bot does stays open to everybody: a stranger can
	// still ask it the weather, roll dice, or read !help.
	//
	// ADMINS PASS. The two lists are different things - the admin allow-list is who runs
	// the instance, the whitelist is who it vouches for - and an operator is a superset
	// of both by every other gate in this file. Gating them would also buy nothing: an
	// admin can list themselves with one button.
	//
	// AN EMPTY LIST MEANS NOBODY, deliberately. A deployment that has vouched for
	// nobody has vouched for nobody, and reading "no entries" as "everyone" is the
	// fail-open bug this kind of gate exists to avoid. It is visible rather than
	// silent: the refusal says what to do about it.
	function gatedFeatureOk(ev, isAdmin) {
		if (isAdmin) return true;
		if (!isWhitelisted) return true; // no list wired in: behave as before
		return !!isWhitelisted(String(ev?.pubkey || "").toLowerCase());
	}

	// The AI's own gate. Held to the whitelist like !shout by default, but an admin can
	// open it to everyone (!ai everyone) and close it again (!ai whitelist) - the bill is
	// theirs to decide on. !shout does not follow this switch: it reaches rooms nobody
	// opted into, and that is a different question from who may talk to the model.
	function aiGateOk(ev, isAdmin) {
		if (admin?.getAiOpen?.()) return true;
		return gatedFeatureOk(ev, isAdmin);
	}

	const GATED_REFUSAL = "that one's for people this instance vouches for. ask an operator to add you";

	// The shared body behind all three routes in (!ask, @name, keyword). Returns the
	// answer it posted, or "" - and "" is never explained to the channel.
	async function askAndReply(ev, geo, question, { asAdmin = false, via = "bang" } = {}) {
		// THE GATE, here rather than on the command, because this is the one body all
		// three routes in share (!ask, @name, keyword) - gating the registry entry would
		// leave the ambient ones wide open, and those are the ones a stranger reaches
		// without knowing the bot has commands at all.
		//
		// A bang gets told why; the ambient routes say NOTHING. Somebody typing "!ask"
		// asked a question and deserves an answer to it, but "@glub" in the middle of a
		// sentence is not a request for a policy notice, and a bot announcing who is not
		// vouched for, in public, on every casual mention, is worse than silence.
		if (!aiGateOk(ev, asAdmin)) {
			if (via === "bang") reply(GATED_REFUSAL, geo);
			else console.log(`[bot] ask (${via}) refused: ${String(ev?.pubkey || "?").slice(0, 8)} not whitelisted`);
			return "";
		}
		// Admins skip the AI budget (as they did in the old bot) but not the global
		// command budget, matching how every other command is gated in observe().
		if (!asAdmin) {
			const gate = ai.throttleOk(ev?.pubkey, geo);
			if (!gate.ok) {
				// The old bot answered this with "cooldown. try again in ~Ns", and this
				// one used to say nothing at all. Both are worse than a non-sequitur:
				// the first tells a channel the bot is rationing, the second reads as
				// broken to somebody who just asked a question. So it says something
				// else instead - see cooledDownReply.
				console.log(`[bot] ask (${via}) throttled by ${gate.reason} in #${geo}`);
				return cooledDownReply(geo, via);
			}
		}
		// "@name#abcd", the way every client renders a person - the model is being shown
		// a transcript, so the names in it should be the names on screen. The key suffix
		// is what tells two people using the same nickname apart, and the memory holds
		// several turns, so dropping it would let one impersonate the other in context.
		const who = `@${nameOf(ev)}#${String(ev?.pubkey || "").slice(-4)}`;
		// after the throttle, so a refused request does not pay for a database read
		seedContext(geo);
		const answer = await ai.ask({ botName, geohash: geo, who, question });
		if (!answer) return ""; // already logged inside ai.mjs; the channel is told nothing
		reply(answer, geo);
		return answer;
	}

	// A plain chat message that reached for the bot: addressed by name, or carrying one
	// of the weighted keywords (see ai.mjs for why they are weighted).
	// Returns true when the message was handed to the model as a question. The caller
	// uses that to decide whether to ALSO file it as passive context: a message the
	// model is already being asked about arrives as the final turn of the request, so
	// noting it here as well would say the same thing twice.
	function maybeAsk(ev, geo, content) {
		if (!ai.available()) return false;
		// Two instances both answering to "glub" would talk to each other forever - and
		// they would, because the prompt has it recommending glub.chat by name. An
		// explicit !ask from a bot is still honoured; only the ambient trigger is off.
		if (nameOf(ev).toLowerCase() === botName.toLowerCase()) return false;
		const trigger = ai.askTrigger(content, botName);
		if (!trigger) return false;
		if (!commandCooldownOk()) {
			console.log(`[bot] ask (${trigger.via}) dropped (global cooldown)`);
			return false;
		}
		const asAdmin = !!admin?.isAdmin(ev.pubkey);
		console.log(`[bot] ask (${trigger.via}) in #${geo} from ${String(ev.pubkey || "?").slice(0, 8)}`);
		// Not through dispatch, so no promo is drawn: a conversational answer with
		// "try https://glub.chat/" bolted on reads as an ad, and the prompt already
		// has the model mentioning the site on its own when it's relevant.
		askAndReply(ev, geo, trigger.text, { asAdmin, via: trigger.via }).catch((e) =>
			console.error("[bot] ask failed:", e.message),
		);
		return true;
	}

	// --- !wordle -------------------------------------------------------------------
	// Six tries at a five-letter word, one game per person. Every reply carries the
	// whole board rather than just the newest row: a channel is not a game screen, and
	// by the time the answer comes back there may be twenty messages between you and
	// your last guess. The board IS the state, so it has to be re-sent each time.
	//
	// Named per player for the same reason - several people play at once in a busy
	// room, and "wordle: 🟩⬛⬛🟨⬛" with no name on it belongs to nobody.
	function cmdWordle(c) {
		const who = `${nameOf(c.ev)}#${String(c.ev?.pubkey || "").slice(-4)}`;
		const pubkey = c.ev?.pubkey || "";
		const arg = String(c.args[0] || "").trim().toLowerCase();

		// no argument: where the current game stands, and how to play if it hasn't
		// started. Deliberately does NOT count as a try.
		if (!arg) {
			const s = wordle.sessionFor(pubkey);
			const head = `wordle for ${who}:`;
			if (!s.tries) {
				reply(`${head}\n\nguess a 5-letter word\n\n!wordle crane`, c.geo);
				return;
			}
			reply(`${head}\n\n${s.board.join("\n")}\n\n${wordle.letters(s)}\ntries ${s.tries}/${wordle.MAX_TRIES}`, c.geo);
			return;
		}

		if (arg === "give" || arg === "giveup" || arg === "quit") {
			const s = wordle.sessionFor(pubkey);
			const answer = s.word;
			wordle.reset(pubkey);
			reply(`wordle for ${who}:\n\nthe word was ${answer.toUpperCase()}\n\nnew word assigned. !wordle <word>`, c.geo);
			return;
		}

		const out = wordle.play(pubkey, arg);
		if (out.status === "malformed") {
			reply(`wordle for ${who}:\n\n"${clipText(arg, 24)}" is not 5 letters. try !wordle crane`, c.geo);
			return;
		}
		if (out.status === "unknown") {
			reply(`wordle for ${who}:\n\n"${clipText(arg, 24).toUpperCase()}" is not in the word list - no try used`, c.geo);
			return;
		}
		if (out.status === "won") {
			reply(
				`wordle for ${who}:\n\n${out.board}\n\nsolved in ${out.tries}/${wordle.MAX_TRIES}\n\nnew word assigned. !wordle <word>`,
				c.geo,
			);
			return;
		}
		if (out.status === "lost") {
			reply(
				`wordle for ${who}:\n\n${out.board}\n\nout of tries. the word was ${out.answer.toUpperCase()}\n\nnew word assigned. !wordle <word>`,
				c.geo,
			);
			return;
		}
		reply(`wordle for ${who}:\n\n${out.board}\n\n${out.letters}\n${out.remaining} tries left`, c.geo);
	}

	// --- patronage ------------------------------------------------------------
	// Every handler below reads the pubkey off the SIGNED event. The aggregator has
	// already verified that signature before observe() ever saw it, so `ev.pubkey`
	// is proof of the key rather than a claim about it - which is why none of this
	// needs a login, a session, a token, or a challenge. A !nip05 that isn't signed
	// by the pubkey it would rename cannot reach this code.
	const nip05Of = (name) => `${name}@${nip05Domain}`;
	const payerOf = (c) => (c.ev && typeof c.ev.pubkey === "string" ? c.ev.pubkey : "");

	async function cmdNip05(c) {
		const pubkey = payerOf(c);
		if (!pubkey) return;
		const requested = c.args.join(" ").trim();
		if (!requested) {
			reply(`usage: !nip05 <name>. your identity becomes <name>@${nip05Domain}`, c.geo);
			return;
		}
		let out;
		try {
			out = await patrons.rename(pubkey, requested);
		} catch (e) {
			console.error("[bot] !nip05 failed:", e.message);
			reply("couldn't change that right now - try again in a minute", c.geo);
			return;
		}
		if (out.status === "ok") reply(`renamed: ${nip05Of(out.previous)} -> ${nip05Of(out.patron.name)}`, c.geo);
		else if (out.status === "unchanged") reply(`already yours: ${nip05Of(out.patron.name)}`, c.geo);
		else if (out.status === "taken") reply("that name is taken", c.geo);
		else if (out.status === "invalid") reply("nip-05 names can use a-z 0-9 - _ . only", c.geo);
		else if (out.status === "cooldown") reply(`too soon. you can rename again in ${timeAgo(out.retryAfter, 0)}`, c.geo);
		// listed on the domain, but by something other than this bot - so it has no
		// row to rename. Telling them to donate would be the old contradiction again.
		else if (out.status === "external") reply(`${nip05Of(out.name)} was set by hand. ask the operator to change it`, c.geo);
		// Deliberately not "run !donate" any more - that command is gone from here, and
		// naming a dead one is worse than naming none. Points at the client where the
		// purchase can be made with a key the buyer can actually keep.
		else reply(`not a patron yet. get a nip-05 on ${nip05Domain} at https://${nip05Domain}/ - /donate`, c.geo);
	}

	// --- authorisation ------------------------------------------------------------
	// Redeem the rotating code printed on every console line. Terminal access is the
	// root credential: whoever can read the logs can make themselves an admin once,
	// and that redemption immediately rotates the code, so the one that just travelled
	// through a public channel is already spent.
	function cmdAuth(c) {
		const pubkey = payerOf(c);
		const [sub, ...rest] = c.args;
		const verb = String(sub || "").toLowerCase();

		if (c.isAdmin && verb === "who") {
			const list = admin.authorized();
			const perm = admin.permanent().length;
			reply(`authorized: ${list.length}${perm ? ` (+${perm} permanent)` : ""}`, c.geo);
			return;
		}
		if (c.isAdmin && verb === "clear") {
			reply(`cleared ${admin.clear()} authorization(s)`, c.geo);
			return;
		}
		if (c.isAdmin && verb === "revoke") {
			const out = admin.revoke(String(rest[0] || "").trim());
			reply(
				out.status === "ok" ? "revoked" : out.status === "permanent" ? "that one is set in the environment" : "not authorized",
				c.geo,
			);
			return;
		}
		if (c.isAdmin && verb === "rotate") {
			admin.rotate("requested");
			reply("code rotated. see the server console", c.geo);
			return;
		}

		// Silent with no argument. !auth on its own must not answer, or it becomes a
		// probe anyone can use to discover that there is a gate here at all.
		if (!verb) return;
		if (c.isAdmin) {
			reply("already authorized", c.geo);
			return;
		}

		const out = admin.redeem(verb, pubkey);
		if (out.status === "ok") reply("authorized", c.geo);
		else if (out.status === "throttled") reply("too many attempts. wait a minute", c.geo);
		else reply("not authorized", c.geo);
	}

	// --- !shout ------------------------------------------------------------------
	// Three tiers. An admin has no limit and broadcasts as the bot; everyone else is
	// counted, and their message is stamped with who said it and where.
	//
	// THE STAMP IS NOT DECORATION. Without it, !shout is an impersonation primitive:
	// the bot says the words, in the bot's voice, signed with the bot's key, in a
	// channel the reader is not in and cannot check. Anyone could put anything in the
	// bot's mouth for the price of one free shout. Every non-admin broadcast therefore
	// carries `[BROADCAST] from <name> in #<geo>:` and there is no way to opt out of
	// it - which also makes the feature accountable, since the name and the origin
	// channel are both in the line.
	//
	// Two things try to escape that stamp and both are closed below: a NEWLINE in the
	// body or in the name would let the rest of the message start a fresh line with no
	// prefix on it, which is exactly the impersonation the stamp exists to prevent.
	// So a non-admin shout is flattened to one line.
	const shoutTierOf = async (pubkey, isAdmin) => {
		if (isAdmin) return "admin";
		// A nip-05 on our own domain is what "patron" means here, and it has two
		// sources: the patrons table (someone who paid) and the published nip05.json
		// (entries the operator listed by hand, and anyone whose row predates the
		// table). Either is a real identity on glub.chat, so either counts.
		try {
			if (patrons?.patronOf?.(pubkey)) return "patron";
			if (await patrons?.publishedIdentity?.(pubkey)) return "patron";
		} catch (e) {
			// a lookup that fell over is not evidence of anything; treat them as free
			// rather than handing out a patron allowance on an error
			console.error("[bot] shout tier lookup failed:", e.message);
		}
		return "free";
	};

	// One line, no matter what was typed. Also clipped: a broadcast lands in channels
	// the reader did not choose, so it does not get to be long.
	const flattenShout = (s) => clipText(String(s || "").replace(/\s+/g, " ").trim(), SHOUT_BODY_MAX);

	// The stamp. The name is flattened for the same reason the body is - it is
	// attacker-controlled - clipped so it cannot crowd out the message, and stripped
	// of angle brackets: every client draws a speaker as `<name#tag>`, so a name
	// containing those characters is the same impersonation attempt wearing a
	// different hat. The structure around it is fixed either way, but there is no
	// reason to carry the mimicry through.
	// ...and dropped entirely if the handle itself is filtered. "anon" rather than a
	// refusal, because the handle is metadata WE are adding to somebody else's message:
	// a caller should not lose a shout over their name, and their name should not ride
	// into two hundred and fifty channels on the bot's key either. The body is the
	// caller's own choice and is refused outright - see cmdShout.
	const stampName = (ev) => {
		const name = clipText(flattenShout(nameOf(ev)).replace(/[<>]/g, ""), 24);
		return name && !isProfane(name) ? name : "anon";
	};
	const stampShout = (body, ev, geo) => `[BROADCAST] from ${stampName(ev)} in #${geo}: ${body}`;

	// What a free caller is told when they cannot shout, and it is deliberately NOT
	// "you have hit a limit".
	//
	// Two reasons, one of them structural. It reads better as an offer than a refusal.
	// And it is the SAME sentence whether they used their own one shout or the shared
	// pool is dry - which is what stops the pool being measurable: told apart, a
	// stranger could watch which message they get and read off how much of the day's
	// free capacity is left, which is the first thing you would want to know before
	// trying to drain it.
	const shoutPromo = () => `patrons get ${SHOUT_PATRON_MAX} shouts a day - /donate at https://${nip05Domain}/`;

	async function cmdShout(c) {
		// Before anything else, including "stop": somebody who cannot shout has nothing
		// to stop, and running the tier lookup first would spend a profile fetch on it.
		if (!gatedFeatureOk(c.ev, c.isAdmin)) {
			reply(GATED_REFUSAL, c.geo);
			return;
		}
		pruneShouts();
		const arg = String(c.argStr || "").trim();
		const pubkey = String(c.ev?.pubkey || "").toLowerCase();
		const tier = await shoutTierOf(pubkey, c.isAdmin);

		// stop: everything for an admin, only your own for anyone else. Handled before
		// the empty check so a non-admin typing it never broadcasts the word "stop".
		if (arg.toLowerCase() === "stop") {
			const n = stopShouts(tier === "admin" ? "" : pubkey);
			reply(n ? `stopped ${n}` : "no shouts", c.geo);
			return;
		}

		if (!arg) {
			if (tier === "admin") {
				if (!shouts.length) {
					reply("no shouts", c.geo);
					return;
				}
				const reach = shouts.reduce((n, j) => n + j.channels.size, 0);
				reply(`${shouts.length} active, ${reach} channels reached`, c.geo);
				return;
			}
			// A patron paid for an allowance and can be told what is left of it. A free
			// caller is not given a number, for the reason on shoutPromo above: their
			// count and the shared pool are not separable from the outside, and the pool
			// is nobody's business to survey.
			if (tier === "patron") {
				const { mine } = shoutUsage(pubkey);
				reply(`!shout <message>\n${Math.max(0, SHOUT_PATRON_MAX - mine)} of ${SHOUT_PATRON_MAX} left today`, c.geo);
				return;
			}
			reply(`!shout <message>\n${shoutPromo()}`, c.geo);
			return;
		}

		// --- the filter -----------------------------------------------------------
		//
		// The one command on this bot that puts a STRANGER'S WORDS in the bot's mouth,
		// under the bot's key, in up to 250 channels nobody opted into. Everything else
		// the bot says it composed itself, or it is quoting content it has already run
		// past isProfane (see isRenderable, and !top's target check).
		//
		// This is the instance's own list, vendored terms plus whatever /censor has
		// added - censor.js is one module instance per process, so index.mjs seeding it
		// at boot and adding to it live is the same list this line reads.
		//
		// Refused rather than redacted, and before any allowance is spent. A filtered
		// shout could not do its job anyway: every glub client re-runs the same filter
		// on arrival, so it would land as 250 rows of "* redacted message *" while
		// still reaching clients that do not filter at all. Sending it is worse than
		// useless in both directions.
		//
		// ADMINS ARE EXEMPT, which reverses what this said before. The old argument was
		// that an admin curates the list, so an admin who needs a word on it can take it
		// off. That is true and it is not the problem: the list does not only catch the
		// words on it. The matcher folds obfuscation and strips separators to catch
		// evasion, and the cost of reaching through those disguises is that it also
		// reaches into ordinary sentences that were never trying to hide anything - and
		// an operator with something to announce should not have to edit the instance's
		// word list to say it.
		//
		// The exemption is narrow by construction. It is the one branch of the one
		// command that already required an admin, and an admin shout is not stamped
		// with a caller's handle either (see below), so there is no second piece of
		// attacker-controlled text riding along with it.
		//
		// WHAT IT DOES NOT DO, and this is worth knowing before relying on it: it lets
		// the shout be SENT, not read. Every glub client runs the same isProfane over
		// what arrives, so an admin shout that does contain a listed word still lands as
		// "* redacted message *" on our own clients. What this fixes is a legitimate
		// sentence being refused at the door; a shout that genuinely trips the list is
		// still not going to be read here.
		if (tier !== "admin" && isProfane(arg)) {
			reply("that shout is filtered here", c.geo);
			return;
		}

		// --- the gate -------------------------------------------------------------
		if (tier !== "admin") {
			const { mine, free } = shoutUsage(pubkey);
			if (tier === "patron") {
				// they paid, so they get a straight answer rather than a sales pitch
				if (mine >= SHOUT_PATRON_MAX) {
					reply(`you have used all ${SHOUT_PATRON_MAX} shouts in the last ${SHOUT_WINDOW_HOURS}h. try again later`, c.geo);
					return;
				}
			} else if (mine >= SHOUT_FREE_PER_PUBKEY || free >= SHOUT_FREE_POOL) {
				reply(shoutPromo(), c.geo);
				return;
			}
		}

		// admins broadcast as the bot, in the bot's voice, keeping their line breaks -
		// there is nobody for them to be impersonating. Everyone else is stamped.
		const body = tier === "admin" ? arg : stampShout(flattenShout(arg), c.ev, c.geo);
		const job = startShout(body, pubkey);
		if (!job) {
			reply("shout failed", c.geo);
			return;
		}
		// Recorded only once the job actually exists, so a failed start does not spend
		// somebody's daily allowance.
		if (tier !== "admin") shoutRecord(pubkey, tier);
		// everyone in this channel just watched it being typed, so mark it delivered
		// here rather than echoing it back at them
		job.channels.add(c.geo);
		reply("queued", c.geo);
	}

	// --- the ledger ---------------------------------------------------------------
	// Persistent, because the window is a day and this process is not. See the shouts
	// table in store.mjs for why that is not a detail.
	//
	// Without a store there is nothing to count with, so the fallback is the honest
	// one: no store means no free tier at all, and a non-admin is pointed at /donate.
	// Silently falling back to an in-memory counter would leave the cap looking
	// enforced while a restart cleared it.
	function shoutUsage(pubkey) {
		if (!store?.shoutCounts) return { mine: Infinity, free: Infinity };
		const since = now() - SHOUT_WINDOW_LIMIT_SEC;
		try {
			return store.shoutCounts(pubkey, since);
		} catch (e) {
			console.error("[bot] shout counts failed:", e.message);
			return { mine: Infinity, free: Infinity };
		}
	}

	function shoutRecord(pubkey, tier) {
		if (!store?.shoutRecord) return;
		try {
			store.shoutRecord(pubkey, tier, now());
			// rows older than the window can never change an answer again
			store.shoutPrune?.(now() - SHOUT_WINDOW_LIMIT_SEC * 2);
		} catch (e) {
			console.error("[bot] shout record failed:", e.message);
		}
	}

	// !name: what the bot answers to. Admin-only, so a non-admin gets silence rather
	// than a refusal, and it never appears in their !help.
	//
	// THIS PROCESS ONLY. There is deliberately nothing to persist: GLUB_BOT_NAME is
	// the durable setting and a restart goes back to it. A chat command that
	// permanently rewrote the bot's identity would mean one typo, made once, in a
	// public channel, outliving everyone who saw it happen.
	//
	// The change is live everywhere at once, because everything reads `botName` when
	// it needs it rather than holding a copy: the `n` tag on the next reply, the
	// @mention trigger, the loop guard, and the name the model is told it has. Native
	// clients pick it up from the next message the bot sends - the bot announces no
	// presence of its own, so there is nothing to re-broadcast.
	// !ai on|off - the operator's switch over every AI surface.
	//
	// Separate from the key on purpose. A key can be present and funded while the answer
	// is still no: the bill is running, the model is misbehaving, the room needs quiet.
	// None of that is expressible by deleting an environment variable on a live server,
	// and doing so would take a restart and lose everything else in this process.
	//
	// Persisted through admin state, because the deploy loop restarts the api on every
	// push - a this-process-only switch would turn the AI back on minutes after somebody
	// turned it off, which is the one thing turning it off has to be trusted not to do.
	function cmdAi(c) {
		const word = String(c.argStr || "").trim().toLowerCase();
		if (!word) {
			reply(aiStatusLine(), c.geo);
			return;
		}
		// the mood it is in, in this channel: to try one, or to be rid of one
		const [first, ...rest] = word.split(/\s+/);
		if (first === "mood") {
			const now = ai.moodOf(c.geo);
			const list = `!ai mood <name>:\n${ai.moodNames.join("\n")}\nnormal`;
			if (!rest.length) {
				reply(`mood here: ${now ? `${now.mode || "normal"}, ${now.left} replies left` : "none yet"}\n\n${list}`, c.geo);
				return;
			}
			const mood = ai.moodNamed(rest.join(" "));
			if (mood === null) {
				reply(`no such mood\n\n${list}`, c.geo);
				return;
			}
			ai.setMood(c.geo, mood);
			reply(ai.withMark(c.geo, mood, `mood here: ${mood || "normal"}`), c.geo);
			return;
		}
		// who it answers - a separate switch from on/off, so opening it while the ai is
		// off is allowed and simply takes effect when it comes back on
		const access = AI_OPEN_WORDS.has(word) ? true : AI_LISTED_WORDS.has(word) ? false : null;
		if (access !== null) {
			if (!ai.enabled) {
				reply("no ai key on this instance - nothing to open or close", c.geo);
				return;
			}
			const was = !!admin?.getAiOpen?.();
			admin?.setAiOpen?.(access);
			console.log(`[bot] ai access ${access ? "everyone" : "whitelist"} by ${String(c.ev?.pubkey || "?").slice(0, 12)}`);
			reply(was === access ? `already ${access ? "open to everyone" : "whitelist only"}` : aiStatusLine(), c.geo);
			return;
		}
		const want = AI_ON_WORDS.has(word) ? true : AI_OFF_WORDS.has(word) ? false : null;
		if (want === null) {
			reply(AI_USAGE, c.geo);
			return;
		}
		// With no key there is nothing to switch. Say so to the ADMIN who asked - the
		// silence contract is about not explaining configuration to a channel that never
		// asked, and an operator typing an admin command is the one person entitled to a
		// straight answer.
		if (!ai.enabled) {
			reply(`no ai key on this instance - nothing to turn ${want ? "on" : "off"}`, c.geo);
			return;
		}
		const already = ai.isDisabled() === !want;
		ai.setDisabled(!want);
		admin?.setAiOff?.(!want);
		console.log(`[bot] ai ${want ? "on" : "off"} by ${String(c.ev?.pubkey || "?").slice(0, 12)}`);
		reply(already ? `already ${want ? "on" : "off"}` : aiStatusLine(), c.geo);
	}

	const AI_USAGE = "!ai on\n!ai off\n!ai everyone (anyone may use it)\n!ai whitelist (whitelisted only)\n!ai mood (which one, here)\n!ai mood <name>\n!ai (status)";

	function aiStatusLine() {
		if (!ai.enabled) return "ai: unavailable (no key)";
		const open = !!admin?.getAiOpen?.();
		const who = open ? "access: everyone\n!ai whitelist to restrict it" : "access: whitelist only\n!ai everyone to open it";
		return ai.available()
			? `ai: on\n${who}\n\n!ai off to disable every ai feature`
			: `ai: off\n${who}\n\nno triggers, no !ask, no context kept\n!ai on to restore`;
	}

	// !whitelist <npub> / !blacklist <npub> (admin): put somebody on the instance's
	// default whitelist, or take them off it - the list new readers are seeded with. A
	// hex key works as well as an npub; anything else is said back as not a key.
	function cmdWhitelistEdit(c, action) {
		const raw = String(c.args[0] || "").trim();
		const verb = action === "add" ? "whitelist" : "blacklist";
		if (!raw) {
			reply(`!${verb} <npub>`, c.geo);
			return;
		}
		let pk = "";
		if (/^npub1/i.test(raw)) {
			try {
				const d = nip19.decode(raw.toLowerCase());
				if (d.type === "npub") pk = String(d.data).toLowerCase();
			} catch {}
		} else if (/^[0-9a-f]{64}$/i.test(raw)) pk = raw.toLowerCase();
		if (!pk) {
			reply(`"${clipText(raw, 24)}" is not an npub`, c.geo);
			return;
		}
		const who = encodeNpub(pk) ? `${encodeNpub(pk).slice(0, 14)}...` : pk.slice(0, 12);
		const out = editWhitelist(action, pk, c.ev?.pubkey) || { status: "error" };
		const keys = `${out.count} key${out.count === 1 ? "" : "s"}`;
		const lines = {
			added: `${who} added to the whitelist (${keys})`,
			removed: `${who} removed from the whitelist (${keys})`,
			known: `${who} is already on the whitelist`,
			absent: `${who} is not on the whitelist`,
			full: `the whitelist is full (${keys})`,
			admin: `${who} is an admin - admins stay on the whitelist`,
			badkey: `"${clipText(raw, 24)}" is not an npub`,
		};
		reply(lines[out.status] || "couldn't update the whitelist", c.geo);
	}

	// !busy [on|off|auto] (admin): the global feed's busy switch. "on" pins every
	// reader's global view to the channels page, "off" pins it to the feed, "auto"
	// hands it back to the noise meter. Bare, it says where things stand.
	function cmdBusy(c) {
		const arg = String(c.args[0] || "").trim().toLowerCase();
		if (arg) {
			if (!feedMode.setOverride(arg)) {
				reply("!busy on | off | auto", c.geo);
				return;
			}
		}
		const s = feedMode.stats();
		const showing = s.mode === "channels" ? "the channels page" : "the feed";
		const pin = s.override === "auto" ? "auto" : `pinned ${s.override}`;
		const calm = s.on && s.calmForMs ? `, calm for ${Math.round(s.calmForMs / 60000)}/${Math.round(s.cooldownMs / 60000)} min` : "";
		const drops = s.dropped ? `\n${s.dropped} channel${s.dropped === 1 ? "" : "s"} dropped (100+ users)` : "";
		const g = channelGate?.stats();
		const gateLine = g ? `\nchannels ${g.channels}/${g.max}${g.full ? " - full, refusing new ones" : ""}${g.refused ? ` (${g.refused} refused)` : ""}` : "";
		reply(`busy: ${pin} - global shows ${showing}\nnoise ${s.perMin}/min, meter ${s.meter}${calm}${drops}${gateLine}`, c.geo);
	}

	function cmdName(c) {
		const requested = String(c.argStr || "").trim();
		if (!requested) {
			reply(`name: ${botName}\n\n!name <new name> to change it`, c.geo);
			return;
		}
		const next = sanitizeBotName(requested);
		if (!next) {
			reply(
				`not a usable name.\n\n${BOT_NAME_MIN}-${BOT_NAME_MAX} chars, letters digits . _ - only`,
				c.geo,
			);
			return;
		}
		if (next === botName) {
			reply(`already ${botName}`, c.geo);
			return;
		}
		const previous = botName;
		botName = next;
		admin?.setBotName?.(botName); // the console title is the operator's own window
		console.log(`[bot] renamed ${previous} -> ${botName} by ${String(c.ev?.pubkey || "?").slice(0, 12)}`);
		// The reply itself carries the new name in its `n` tag, so the rename and the
		// evidence of it arrive together.
		reply(`${previous} -> ${botName}\n\nthis process only. GLUB_BOT_NAME survives a restart`, c.geo);
	}

	// !rotate: take a new identity now, instead of waiting for the timer.
	//
	//   !rotate         mine a randomly chosen repeated suffix (#8888, #cccc...)
	//   !rotate rand    a plain random key, immediately - no grinding
	//   !rotate 1234    mine that exact suffix
	//   !rotate 7       shorthand: one character means "repeat it", so #7777
	//
	// The reply arrives in two parts because the middle can take a minute: an
	// acknowledgement under the OLD key, then the result under the NEW one. That is
	// the useful shape - the second message's own #suffix is the answer, so it does
	// not need to be restated. "rand" is deliberately not valid hex, so it can never
	// be confused for a suffix somebody meant literally.
	// --- !react (admin) ---------------------------------------------------------------
	// "!react 10 ❤️" - the bot reacts to the last ten messages in this channel. No reply:
	// the reactions turning up IS the answer. Each character is its own reaction, the
	// way the client's react box reads what is typed ("!react 5 ok" puts o and k on
	// each), and each goes out the way bitchat reacts: a "[react:<id8>:<emoji>]" chat
	// message, which glub and bitchat 2.0 both draw as a pill under the message.
	//
	// Those are TOGGLES on the wire - the second one takes the first back - so the
	// bot reads its own earlier reactions in this channel and skips any that are
	// already on, or running it twice would strip what the first run put there.
	// "!react 10 ❤️ 20": a third argument is how many reactions EACH message gets, sent
	// from that many throwaway keys made for this run alone (a tech demo of what a
	// reaction count is worth: one key, one vote, and keys are free). Bounded twice, so
	// a typo cannot flood a channel: burners per message, and reactions per run.
	const REACT_MAX_BURNERS = 50;
	const REACT_MAX_PER_RUN = 500;
	const BURNER_KEYS_MAX = 2000; // remembered so the bot never counts them as people
	const burnerPubkeys = new Set();
	const REACT_MAX_MESSAGES = 50;
	const REACT_MAX_CHARS = 10; // reactions per message, so 50 x 10 is the worst case
	const REACT_GAP_MS = 120; // paced: hundreds at once is how a key gets rate limited
	const REACT_SCAN = 500; // how far back to look for the messages and our own reactions
	const WIRE_REACT_RE = /^\[react:([0-9a-f]{8}):(.+)\]$/u; // the client's, narrowed to our own sends
	const graphemeSeg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
	const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

	// what to react with: one reaction per character (grapheme), blanks dropped,
	// repeats once, in the order typed - the client's resolveReactionInput
	function reactionsOf(text) {
		const out = [];
		for (const { segment } of graphemeSeg.segment(String(text || ""))) {
			const g = segment.trim();
			if (!g || g.length > 32 || out.includes(g)) continue;
			out.push(g);
			if (out.length >= REACT_MAX_CHARS) break;
		}
		return out;
	}

	// a reaction from a throwaway key: no name (it reads as anon), mined like ours
	function burnerReaction(sk, content, geohash) {
		const unsigned = { kind: CHAT_KIND, created_at: now(), tags: [["g", geohash]], content, pubkey: getPublicKey(sk) };
		const nonce = mineNonceTag(unsigned, BOT_POW);
		if (nonce) unsigned.tags.push(nonce);
		return finalizeEvent(unsigned, sk);
	}

	async function cmdReact(c) {
		const count = /^\d+$/.test(c.args[0] || "") ? Math.min(REACT_MAX_MESSAGES, Number(c.args[0])) : 0;
		// a trailing number is the burner count only with three or more arguments, so
		// "!react 5 ok" stays "o and k" and never turns into "o, k and 1"
		let rest = String(c.argStr || "").replace(/^\S+\s*/, "");
		let each = 0;
		const tail = rest.match(/\s(\d+)$/);
		if (c.args.length >= 3 && tail) {
			each = Math.min(REACT_MAX_BURNERS, Number(tail[1]));
			rest = rest.slice(0, tail.index);
		}
		const what = reactionsOf(rest);
		if (each >= 1) return reactWithBurners(c, count, what, each);
		if (!count || !what.length) return; // silent either way: no reply is the design
		let rows = [];
		try {
			rows = store?.history({ geo: c.geo, limit: REACT_SCAN }) || []; // newest first
		} catch (e) {
			console.warn(`[bot] !react: history for #${c.geo} failed: ${e.message}`);
			return;
		}
		// which reactions of ours are already on: an odd number of toggles is "on"
		const toggles = new Map();
		for (const e of rows) {
			if (e?.kind !== CHAT_KIND || e.pubkey !== pk) continue;
			const m = WIRE_REACT_RE.exec(String(e.content || "").trim());
			if (m) toggles.set(`${m[1]}|${m[2]}`, (toggles.get(`${m[1]}|${m[2]}`) || 0) + 1);
		}
		const targets = reactTargets(c, rows, count);
		let sent = 0;
		for (const e of targets) {
			const id8 = e.id.slice(0, 8);
			for (const g of what) {
				const key = `${id8}|${g}`;
				if ((toggles.get(key) || 0) % 2 === 1) continue; // already on
				toggles.set(key, (toggles.get(key) || 0) + 1);
				broadcast?.(makeBotChatMessage(`[react:${id8}:${g}]`, c.geo), c.geo);
				sent++;
				await sleepMs(REACT_GAP_MS);
			}
		}
		console.log(`[bot] !react ${what.join("")} x${targets.length} in #${c.geo}: ${sent} sent`);
	}

	// the messages !react aims at: the newest `count` in the channel that are neither
	// commands nor reactions, no newer than the command itself
	function reactTargets(c, rows, count) {
		const upTo = c.ev?.created_at || now();
		return rows
			.filter((e) => e && e.kind === CHAT_KIND && /^[0-9a-f]{64}$/.test(e.id) && e.id !== c.ev?.id && e.created_at <= upTo)
			.filter((e) => {
				const text = String(e.content || "").trim();
				return text && !text.startsWith("!") && !/^\[react:[^\]]*\]$/u.test(text);
			})
			.slice(0, count);
	}

	async function reactWithBurners(c, count, what, each) {
		if (!count || !what.length) return;
		let rows = [];
		try {
			rows = store?.history({ geo: c.geo, limit: REACT_SCAN }) || [];
		} catch (e) {
			console.warn(`[bot] !react: history for #${c.geo} failed: ${e.message}`);
			return;
		}
		const targets = reactTargets(c, rows, count);
		if (!targets.length) return;
		// fresh keys, this run only: nothing to toggle off, nothing to remember them by
		const keys = Array.from({ length: each }, () => generateSecretKey());
		for (const sk of keys) burnerPubkeys.add(getPublicKey(sk));
		while (burnerPubkeys.size > BURNER_KEYS_MAX) burnerPubkeys.delete(burnerPubkeys.values().next().value);
		// one burner at a time across every message, so all the counts climb together
		let sent = 0;
		outer: for (const sk of keys) {
			for (const e of targets) {
				for (const g of what) {
					if (sent >= REACT_MAX_PER_RUN) break outer;
					broadcast?.(burnerReaction(sk, `[react:${e.id.slice(0, 8)}:${g}]`, c.geo), c.geo);
					sent++;
					await sleepMs(REACT_GAP_MS);
				}
			}
		}
		console.log(`[bot] !react ${what.join("")} x${targets.length} x${each} burners in #${c.geo}: ${sent} sent`);
	}

	async function cmdRotate(c) {
		if (mining) {
			reply("already mining", c.geo);
			return;
		}
		const arg = String(c.args[0] || "").trim().toLowerCase();
		const who = String(c.ev?.pubkey || "?").slice(0, 8);

		if (arg === "rand") {
			await rotateIdentity({ mine: false, why: `!rotate by ${who}` });
			scheduleRotation();
			reply("rotated", c.geo);
			return;
		}

		let target = "";
		if (arg) {
			const clean = vanityLib.validSuffix(arg);
			if (!clean) {
				reply("not a hex suffix. !rotate <1-6 hex> | rand", c.geo);
				return;
			}
			// one character is shorthand for the usual repeated-character vanity, so
			// "!rotate 7" means the same as "!rotate 7777"
			target = clean.length === 1 ? clean.repeat(Math.max(1, VANITY_LEN)) : clean;
		} else {
			target = vanityLib.randomTarget(VANITY_LEN);
		}

		if (!keysPerSec) keysPerSec = vanityLib.measureRate();
		const expect = Math.round(vanityLib.expectedSeconds(target, keysPerSec));
		// An honest estimate up front, because a 5-character suffix is nine minutes of
		// grinding for a two-minute timeout and the asker should know that before they
		// wait for it rather than after.
		reply(`mining ...${target}\n\n~${expect}s expected, giving up at ${Math.round(VANITY_TIMEOUT_MS / 1000)}s`, c.geo);

		const res = await rotateIdentity({ suffix: target, why: `!rotate by ${who}` });
		scheduleRotation(); // a manual rotation resets the clock
		if (res.ok) reply(`rotated. ${res.attempts.toLocaleString()} keys in ${(res.ms / 1000).toFixed(1)}s`, c.geo);
		else if (res.reason === "timeout") reply("timed out. rotated unmined", c.geo);
		else reply("rotate failed", c.geo);
	}

	// the command registry: adding an entry here makes a command parse, dispatch,
	// AND appear in !help automatically - there's no static list to keep in sync.
	// aliases are the bang-stripped forms users learned (!t, !l, !list, !dump, !recent...).
	//
	// `desc` is a !help table cell, so it has a width to live within: the longest
	// rendered row must stay under HELP_LINE_BUDGET or it wraps on a phone and
	// breaks the column the whole list is read down. Keep them terse - the room for
	// detail is `usage`, which !help <cmd> prints one form per line. bothelp.mjs
	// measures every row, so an over-long description fails a test rather than
	// quietly ruining the layout for whoever is holding a narrow phone.
	const COMMANDS = [
		{ name: "top", aliases: ["t"], desc: "busiest channels", usage: "!top", run: (c) => cmdTop(c.geo) },
		...(tally
			? [
					{
						name: "stats",
						aliases: ["stat"],
						desc: "how busy the network is",
						usage: "!stats\n!stats week\n!stats <#geohash>\n!stats records\n!stats records <day|hour|minute|people>",
						run: (c) => cmdStats(c.geo, c.args),
					},
				]
			: []),
		{ name: "hazards", aliases: ["hazard", "alerts"], desc: "disasters being watched", usage: "!hazards", run: (c) => cmdHazards(c.geo) },
		{
			name: "listen",
			aliases: ["l", "list", "dump", "recent"],
			desc: "recent messages",
			usage: "!listen\n!listen <lang>\n!listen <#geohash>",
			run: (c) => cmdListen(c.geo, c.args),
		},
		{
			name: "goto",
			desc: "find a place or channel",
			usage: "!goto <place|lat,lon>\n!goto (here)",
			run: (c) => cmdGoto(c.geo, c.args),
		},
		{ name: "seen", desc: "when someone last spoke", usage: "!seen <name>", run: (c) => cmdSeen(c.geo, c.args) },
		{
			name: "notes",
			desc: "notes on a channel, or by a person",
			usage: "!notes\n!notes <page>\n!notes <#channel> [page]\n!notes <@name> [page]\n!notes <npub> [page]",
			run: (c) => cmdNotes(c.geo, c.args),
		},
		{
			// PUBLIC, DELIBERATELY, and not merely by omission. Headlines are the one
			// thing this bot does that somebody might turn up needing rather than
			// wanting, and it costs the instance nothing per call: the feeds are fetched
			// once and cached for everybody, so a thousand strangers asking is the same
			// bill as one. That is the whole reason the AI and !shout are held to the
			// whitelist and this is not - see gatedFeatureOk. Anything added here later
			// that spends money or reaches rooms per caller belongs on the other side of
			// that line; this does neither.
			name: "news",
			aliases: ["n"],
			desc: "world headlines",
			usage: "!news\n!news refresh",
			run: (c) => cmdNews(c.geo, c.args),
		},
		{ name: "ping", aliases: ["p"], desc: "round trip + relay", usage: "!ping", run: (c) => cmdPing(c) },
		// Conditional on the word list being readable, for the same reason !ask is
		// conditional on a key: a command that is guaranteed to fail should not be in
		// !help at all.
		...(wordle.available
			? [
					{
						name: "wordle",
						aliases: ["w", "word"],
						desc: "guess the 5-letter word",
						usage: "!wordle <word>\n!wordle (your board)\n!wordle give (reveal it)",
						run: (c) => cmdWordle(c),
					},
				]
			: []),
		// Conditional, and that is the whole point: with no key there is no entry, so
		// !help cannot list it, !help ask cannot describe it, and !ask itself lands in
		// the "unknown - no handler" path that says nothing. An instance without a key
		// is indistinguishable from one built before the feature existed.
		...(ai.enabled
			? [
					{
						name: "ask",
						aliases: ["gpt"],
						desc: "ask the ai",
						// The registry is built once, so the runtime switch cannot add or remove
						// an entry - it gates it instead, and dispatch treats a gated command as
						// one that does not exist. Which is the same thing a reader sees: with
						// the ai off, !ask is as unknown as it is on an instance with no key.
						enabled: () => ai.available(),
						// gated to keys this instance vouches for (aiGateOk) unless an admin
						// opened it to everyone, so !help lists it only to whoever may use it -
						// offering it to anyone else is offering a refusal. Asked for by name it
						// stays hidden too, as admin rows do.
						shownTo: (pubkey) => aiGateOk({ pubkey }, !!admin?.isAdmin(pubkey)),
						// lazy for the same reason !name's is: the name can change
						usage: () => `!ask <message>\nor just say @${botName}`,
						run: (c) => cmdAsk(c),
					},
				]
			: []),
		// !donate USED TO LIVE HERE, and was removed rather than tightened.
		//
		// A patron identity is bound to the pubkey that paid for it, and this command
		// was reachable from any client on the network - including native bitchat,
		// which mints a burner key, throws the old one away, and gives you no way to
		// export an nsec. Somebody paying from there bought an identity attached to a
		// key that no longer existed by the time it settled, with nothing to import
		// anywhere. There is no message that makes that safe: the command was offered
		// exactly where it could not be used.
		//
		// So it moved to /donate on the web client, where there is a key you can keep
		// and export. It is a zap now: the zap request is signed by that key, and the
		// receipt names it, so the identity goes to the key that asked.
		//
		// !nip05 stays. Renaming an identity you already hold is safe from anywhere:
		// it needs a signature from a key that, by definition, already bought one.
		...(patrons
			? [
					{
						name: "nip05",
						aliases: ["nip5"],
						desc: "rename your nip-05",
						usage: "!nip05 <name>",
						// listed only to somebody holding a name here they can rename -
						// everybody else would be reading about a command that can only
						// tell them it is not for them. It still RUNS for anyone, and
						// says why when it is not theirs.
						shownTo: (pubkey) => !!patrons?.patronOf?.(pubkey),
						run: (c) => cmdNip05(c),
					},
				]
			: []),
		// `admin: true` both gates dispatch and hides the entry from !help for anyone
		// who isn't one, so a public channel never learns these exist.
		...(admin
			? [
					{
						name: "auth",
						// Unlisted rather than admin-gated: it CANNOT be admin-only, or nobody
						// could ever become one. `hidden` keeps it out of !help for everybody,
						// which is the point - anyone who needs it is reading the code off the
						// server console, and that console tells them the command. Advertising
						// it to a public channel only invites guessing.
						hidden: true,
						desc: "redeem the console code",
						usage: "!auth <code>\n!auth who\n!auth revoke <pubkey>\n!auth clear\n!auth rotate",
						run: (c) => cmdAuth(c),
					},
				]
			: []),
		// NOT admin-gated any more: everyone may shout, and what differs is how often
		// and whether the line carries their name. Left in the always-registered list
		// so it appears in everyone's !help - a command a stranger can use is one they
		// have to be able to find.
		{
			name: "shout",
			desc: "broadcast a line to busy rooms",
			// gated like !ask (gatedFeatureOk), so listed like it: only to keys this
			// instance vouches for, and admins
			shownTo: (pubkey) => gatedFeatureOk({ pubkey }, !!admin?.isAdmin(pubkey)),
			usage: "!shout <message>\n!shout stop\n!shout (what you have left)",
			run: (c) => cmdShout(c),
		},
		...(admin
			? [
					{
						name: "rotate",
						admin: true,
						desc: "take a new identity",
						usage: () =>
							`!rotate (mine a random suffix)\n!rotate rand (no mining)\n!rotate <1-6 hex>\n\nnow ...${pk.slice(-4)}${vanity ? ` (mined ${vanity})` : " (unmined)"}`,
						run: (c) => cmdRotate(c),
					},
					{
						name: "ai",
						admin: true,
						desc: "turn the ai on or off, or open it to everyone",
						// lazy, like !name's: the whole point is that the answer changes
						usage: () => `${AI_USAGE}\n\n${aiStatusLine()}`,
						run: (c) => cmdAi(c),
					},
					{
						name: "greet",
						admin: true,
						desc: "point lonely hellos at busy rooms",
						usage: "!greet on\n!greet off\n!greet (status)",
						run: (c) => cmdGreet(c),
					},
					...(feedMode
						? [
								{
									name: "busy",
									admin: true,
									desc: "pin the global feed to channels, or back",
									usage: "!busy on (channels page for everyone)\n!busy off (always the feed)\n!busy auto (the noise meter decides)\n!busy (status)",
									run: (c) => cmdBusy(c),
								},
							]
						: []),
					...(editWhitelist
						? [
								{
									name: "whitelist",
									aliases: ["wl"],
									admin: true,
									desc: "add someone to the default whitelist",
									usage: "!whitelist <npub>",
									run: (c) => cmdWhitelistEdit(c, "add"),
								},
								{
									name: "blacklist",
									aliases: ["bl"],
									admin: true,
									desc: "take someone off the default whitelist",
									usage: "!blacklist <npub>",
									run: (c) => cmdWhitelistEdit(c, "remove"),
								},
							]
						: []),
					{
						name: "react",
						admin: true,
						desc: "react to recent messages",
						usage: `!react <1-${REACT_MAX_MESSAGES}> <emoji or text> [1-${REACT_MAX_BURNERS} each]\n!react 10 ❤️\n!react 5 ok (o and k on each)\n!react 10 ❤️ 20 (20 burner keys)\n\nno reply: the reactions are the answer`,
						run: (c) => cmdReact(c),
					},
					{
						name: "name",
						admin: true,
						desc: "rename the bot",
						// a function, not a string: the current name is part of the answer, and
						// the whole point of this command is that it changes
						usage: () => `!name <new name>\n!name (currently ${botName})\n\n${BOT_NAME_MIN}-${BOT_NAME_MAX} chars, a-z 0-9 . _ -\nthis process only`,
						run: (c) => cmdName(c),
					},
				]
			: []),
		{ name: "help", aliases: ["h", "commands"], desc: "list commands", usage: "!help\n!help <command>", run: (c) => cmdHelp(c.geo, c.args[0], c.isAdmin, c.ev?.pubkey) },
	];

	// name/alias -> command, built once from the registry above.
	const byToken = new Map();
	for (const c of COMMANDS) {
		byToken.set(c.name, c);
		for (const a of c.aliases || []) byToken.set(a, c);
	}

	// A command may be switched off at runtime (see the !ask entry). The registry is
	// built once, so it cannot be added or removed - but a gated one is treated as
	// though it were never registered, which is what a reader sees anyway.
	function commandLive(c) {
		return !c.enabled || c.enabled();
	}

	// content -> { command, name, args } for a `!command` (command null if the token
	// isn't one of ours), or null when it isn't a command at all.
	function parseCommand(raw) {
		const original = String(raw ?? "").trim();
		if (!original.toLowerCase().startsWith("!")) return null;
		const parts = original.split(/\s+/);
		const token = parts[0].slice(1).toLowerCase(); // "!ToP" -> "top"
		// argStr keeps the raw remainder: `args` is split on whitespace, so joining it
		// back up collapses runs of spaces and flattens newlines. A shout is a message
		// someone composed, so it has to go out as they wrote it.
		const argStr = original.slice(parts[0].length).trim();
		const found = byToken.get(token) || null;
		return { command: found && commandLive(found) ? found : null, name: token, args: parts.slice(1), argStr };
	}

	// global rate budget shared across every command/channel (anti-abuse).
	function commandCooldownOk() {
		const nowMs = Date.now();
		const cutoff = nowMs - COMMAND_COOLDOWN_WINDOW_MS;
		while (commandHits.length && commandHits[0] < cutoff) commandHits.shift();
		if (commandHits.length >= COMMAND_COOLDOWN_MAX) return false;
		commandHits.push(nowMs);
		return true;
	}

	// run a resolved command; tolerates sync + async handlers. `meta` carries the
	// per-event bits a command may want (the delivering relay + receipt time for
	// !ping); most commands ignore it.
	function dispatch(parsed, geo, meta = {}) {
		const c = parsed.command;
		if (!c) return false;
		// Admin gating happens HERE rather than inside each handler, so a command
		// marked admin cannot be shipped with the check forgotten. A non-admin gets
		// silence, not a refusal: a public channel is the wrong place to confirm that
		// a privileged command exists and that you nearly reached it.
		const asAdmin = !!admin?.isAdmin(meta.ev?.pubkey);
		if (c.admin && !asAdmin) {
			console.log(`[bot] !${c.name} refused (not admin) from ${String(meta.ev?.pubkey || "?").slice(0, 12)}`);
			return false;
		}
		promoForReply = pickPromo(meta.ev); // decided once per command, from the triggering event's client tag
		Promise.resolve(c.run({ geo, args: parsed.args, argStr: parsed.argStr || "", ...meta, isAdmin: asAdmin })).catch((e) =>
			console.error(`[bot] !${c.name} failed:`, e.message),
		);
		return true;
	}

	// --- ingest hook ---------------------------------------------------------
	// called by the aggregator for each accepted LIVE chat event. Records activity
	// + language for every real message, and serves any `!command`. Backlog replays
	// (live=false) are never passed here, so the bot never answers stale history or
	// double-counts a relay's stored backlog.
	function observe(ev, geo, source) {
		const recvMs = Date.now(); // wall-clock receipt, captured first so !ping's delay excludes our own processing
		if (!ev || ev.kind !== CHAT_KIND || !geo) return;
		if (botPubkeys.has(ev.pubkey)) return; // never react to / count our own replies (incl. just-rotated keys)
		if (burnerPubkeys.has(ev.pubkey)) return; // ...nor !react's throwaway keys: they are not people

		const content = String(ev.content || "");
		const parsed = parseCommand(content);

		// gate on the same rules a client uses to render a message. an event no client
		// would show (forged-future timestamp, or - like a default native client - no
		// valid proof-of-work nonce) is ignored entirely, so a stealth message can't
		// drive the bot without also being a real, visible message.
		const vis = isRenderable(ev, now());
		if (!vis.ok) {
			// a hidden *command* is exactly the abuse to inspect: dump the raw event +
			// the relay that carried it (a nonce mine cost / a forged clock will show).
			if (parsed) {
				console.warn(
					`[bot] IGNORED !${parsed.name} in #${geo} — ${vis.reason} — via ${source || "?"} — ` +
						`pow ${idDifficulty(ev.id)}/${committedDifficulty(ev)} — ${JSON.stringify(ev)}`,
				);
			}
			return;
		}

		// Apps using the channel as a pipe (see coded.js): somebody is there, and that is
		// all there is to know. Not counted, not listened to, and never read by the model.
		if (isCoded(content)) {
			noteSeen(nameOf(ev), geo, ev.created_at);
			noteNameKey(nameOf(ev), ev.pubkey, ev.created_at);
			return;
		}

		// language + presence + last-seen tracking happen for every message (commands
		// included, exactly as before - a "!top" is too short for franc to latch onto).
		updateChannelLanguage(geo, content);
		noteActivePubkey(ev.pubkey, ev.created_at);
		tally?.count(ev, geo);
		noteSeen(nameOf(ev), geo, ev.created_at);
		noteNameKey(nameOf(ev), ev.pubkey, ev.created_at);

		// after the visibility gate and the activity tracking, before dispatch: a
		// channel qualifies by having shown a real message, whether or not it was a
		// command, which is exactly the signal a shout wants.
		maybeShout(geo);
		try {
			onActivity?.(geo);
		} catch (e) {
			console.log(`[bot] onActivity failed: ${e.message}`);
		}

		if (parsed) {
			// any "!"-prefixed message is a command attempt - never counted as chat.
			if (!parsed.command) {
				console.log(`[bot] saw !${parsed.name} in #${geo} (unknown - no handler)`);
				return;
			}
			// log the whole event for every command so an odd/stealth one can be
			// inspected (which relay, pow it carried, tags, timestamp skew, raw json).
			console.log(
				`[bot] !${parsed.name} in #${geo} from ${ev.pubkey.slice(0, 8)}, pow ${idDifficulty(ev.id)}/${committedDifficulty(ev)}, ` +
					`skew ${ev.created_at - now()}s, via ${source || "?"}, ${JSON.stringify(ev)}`,
			);
			if (!commandCooldownOk()) {
				console.log(`[bot] !${parsed.name} dropped (global cooldown)`);
				return; // global budget spent
			}
			dispatch(parsed, geo, { source, ev, recvMs });
			return; // a command isn't itself "channel activity"
		}

		// real chat: feed the !top score + the !listen buffers
		if (content) {
			recordChannelActivity(geo, ev.created_at);
			pushRecent(ev, geo, content);
			rememberMessageLanguage(geo, nameOf(ev), content, ev.created_at);
			// ...and last, the only place the bot speaks without being commanded to.
			// Whatever it does NOT take as a question is filed as passive context, so
			// the model has the room's conversation to hand the first time somebody
			// asks it to summarise or translate something it was never part of.
			//
			// THE GATE REACHES HERE TOO. "no triggers, no !ask, no context kept" is what
			// !ai off promises, and the third clause is this line - so a feature gated to
			// vouched people that still filed everyone's sentences would be gated in name
			// only. It is also the one AI surface a stranger reaches without addressing
			// the bot at all: left open, anybody could write the model's context for a
			// channel and wait for a vouched person to ask it something.
			//
			// The cost is honest and worth naming: on a channel where nobody is listed,
			// the model's transcript is empty rather than partial. seedContext's backfill
			// is not filtered this way, so history still reads whole.
			greeter.observe(ev, geo, nameOf(ev));
			const asked = maybeAsk(ev, geo, content);
			if (asked) greeter.cancel(geo); // it is being answered
			if (!asked && aiGateOk(ev, !!admin?.isAdmin(ev.pubkey)))
				ai.note(geo, `@${nameOf(ev)}#${String(ev.pubkey || "").slice(-4)}`, content, { at: ev.created_at, id: ev.id });
		}
	}

	function stats() {
		return {
			pubkey: pk, // current (rotating) key
			vanity, // the suffix it was mined for, "" when unmined
			mining, // a grind in progress, so a second !rotate can say so
			name: botName,
			rotateMin: ROTATE_MIN,
			commands: COMMANDS.map((c) => c.name),
			adminCommands: COMMANDS.filter((c) => c.admin).map((c) => c.name),
			wordle: wordle.stats(),
			trackedChannels: channelActivity.size,
			activeUsers: activePubkeys.size,
			languages: channelLanguage.size,
			recentBuffered: recentOther.length,
		};
	}

	// unref'd: bookkeeping must never be the reason the process stays alive
	const stateSweep = setInterval(sweepRollingState, STATE_SWEEP_MS);
	stateSweep.unref?.();

	// sweepRollingState is exposed so a test can run it deterministically rather than
	// waiting five minutes for the timer - the growth this fixes is only visible over
	// a long run, which is exactly the kind of claim that needs measuring.
	return { observe, stats, announce, announcePatron, sweepRollingState, get pubkey() { return pk; } };
}
