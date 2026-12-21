// optional message translation. Like avatars/media, this is an assist-only
// nicety: the translation provider's api key stays server-side and the client
// works fully without it.
//
// Ships against DeepL by default (clean REST, generous free tier), but the
// endpoint + auth are env-overridable so you can point it at DeepL Pro, a
// self-hosted LibreTranslate, or any DeepL-compatible proxy without code
// changes. When no key is set the /api/translate route reports "not configured"
// and the client quietly hides the translate action.

const API_KEY = process.env.TRANSLATE_API_KEY || process.env.DEEPL_API_KEY || "";
// free tier vs pro live on different hosts; default to free.
const API_URL = process.env.TRANSLATE_API_URL || "https://api-free.deepl.com/v2/translate";
// DeepL wants "DeepL-Auth-Key <key>"; override for other schemes (e.g. "Bearer").
const AUTH_SCHEME = process.env.TRANSLATE_AUTH_SCHEME || "DeepL-Auth-Key";

const MAX_INPUT = 2000; // matches the client-side bio/message ceilings; keeps costs bounded

export function translateConfigured() {
	return !!API_KEY;
}

// languages DeepL can translate INTO (base codes). a request for anything else
// falls back to english rather than bouncing off the provider with a 400.
// override with TRANSLATE_TARGETS (comma-separated base codes) when pointing
// at a provider with different coverage (e.g. LibreTranslate).
const DEFAULT_TARGETS =
	"ar,bg,cs,da,de,el,en,es,et,fi,fr,he,hu,id,it,ja,ko,lt,lv,nb,nl,pl,pt,ro,ru,sk,sl,sv,th,tr,uk,vi,zh";
const SUPPORTED = new Set(
	(process.env.TRANSLATE_TARGETS || DEFAULT_TARGETS).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
);

// regional variants DeepL distinguishes; anything else collapses to the base
// code (e.g. "fr-CA" -> "FR", but "pt-BR" stays "PT-BR").
const REGIONAL = new Set(["en-gb", "en-us", "pt-br", "pt-pt", "zh-hans", "zh-hant"]);

// normalize a BCP-47-ish tag from the client ("pt-BR", "es", "fr-CA") into a
// target code the provider accepts, falling back to english when the language
// is outside the provider's coverage.
function normalizeTarget(target) {
	const tag = String(target || "en").trim().toLowerCase().slice(0, 10);
	const base = tag.split("-")[0];
	if (!/^[a-z]{2,3}$/.test(base) || !SUPPORTED.has(base)) return "EN";
	if (REGIONAL.has(tag)) return tag.toUpperCase();
	return base.toUpperCase();
}

// --- cache -------------------------------------------------------------------
//
// The same line gets translated over and over: a busy channel is read by many
// people, and "gm" / "lol" / a link are typed constantly. Every one of those was
// a paid provider call.
//
// Keyed by (normalized target, sha256 of the source text) rather than by event
// id, which is what makes it actually earn its keep:
//
//   - two DIFFERENT messages with the same words share one entry, and in chat
//     that is most of the repetition. An event-id key would miss all of it.
//   - it needs nothing from the client, so it cannot be poisoned by a caller
//     claiming somebody else's id, and it works for notes and bios too.
//   - normalizing the target first means "fr" and "fr-CA" share an entry, since
//     they resolve to the same provider code anyway.
//
// The source text is NOT stored - only its digest - so the cache holds the
// translation and nothing that would let you read back what came in.
//
// In memory, bounded, and TTL'd: this is an optimization, not a store. A restart
// simply pays for the first of each again.
import { createHash } from "node:crypto";

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 2000;
const cache = new Map(); // key -> { text, detected, at }
const cacheStats = { hits: 0, misses: 0, stored: 0 };

function cacheKey(text, targetCode) {
	return targetCode + "\u0000" + createHash("sha256").update(text).digest("hex");
}

function cacheGet(key) {
	const hit = cache.get(key);
	if (!hit) return null;
	if (Date.now() - hit.at > CACHE_TTL_MS) {
		cache.delete(key);
		return null;
	}
	// refresh recency: Map preserves insertion order, so re-inserting moves it to
	// the young end and keeps the eviction below approximately LRU rather than FIFO
	cache.delete(key);
	cache.set(key, hit);
	return hit;
}

function cacheSet(key, value) {
	cache.set(key, { ...value, at: Date.now() });
	cacheStats.stored++;
	// oldest-first, which after the recency refresh above is the least recently used
	while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

export function translateCacheStats() {
	return { ...cacheStats, size: cache.size };
}

// translate `text` into `target`, answering from cache when we already have it.
//
// `cacheable` is the caller's call, not ours: a dm is end-to-end content that
// happens to pass through here to be translated, and holding its wording in
// server memory for six hours to save a call that two people at most would ever
// make is a bad trade. Public chat, notes and bios are read by many and cache
// well, so they opt in.
export async function translateText(text, target, { cacheable = true } = {}) {
	if (!API_KEY) throw new Error("not configured");
	const source = String(text).slice(0, MAX_INPUT);
	const key = cacheable ? cacheKey(source, normalizeTarget(target)) : "";
	if (key) {
		const hit = cacheGet(key);
		if (hit) {
			cacheStats.hits++;
			return { text: hit.text, detected: hit.detected, cached: true };
		}
		cacheStats.misses++;
	}
	const out = await translateProvider(source, target);
	// an empty translation is not an answer worth remembering - caching it would
	// turn one bad provider response into six hours of them
	if (key && out.text) cacheSet(key, out);
	return { ...out, cached: false };
}

// the raw provider call
async function translateProvider(text, target) {
	const body = new URLSearchParams();
	body.set("text", String(text).slice(0, MAX_INPUT));
	body.set("target_lang", normalizeTarget(target));

	const res = await fetch(API_URL, {
		method: "POST",
		headers: {
			Authorization: `${AUTH_SCHEME} ${API_KEY}`,
			"Content-Type": "application/x-www-form-urlencoded",
		},
		body,
	});
	if (!res.ok) throw new Error(`translate provider ${res.status}`);

	const data = await res.json();
	const first = data && Array.isArray(data.translations) ? data.translations[0] : null;
	return {
		text: first && typeof first.text === "string" ? first.text : "",
		// two-letter source language DeepL auto-detected (e.g. "ES"); "" if unknown
		detected: first && typeof first.detected_source_language === "string" ? first.detected_source_language : "",
	};
}
