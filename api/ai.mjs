// The bot's language model, ported from the standalone bitbot.
//
// Same endpoint, same body shape, same model, same prompt, same personas. What has
// changed is where it sits: the old bot was one file that owned its own relay
// sockets, and this one is a module the shared bot machinery calls into, so
// everything here is either the request, the prompt, the voice it speaks the prompt
// in, or the decision about whether to answer at all.
//
// --- SILENCE IS THE CONTRACT ---------------------------------------------------
//
// With no OPENAI_API_KEY this feature does not exist. Not "disabled", not
// "unavailable" - absent. `enabled` is false, bot.mjs never registers !ask, and no
// trigger ever fires, so nothing in a public channel can be made to say a word
// about configuration. Somebody typing "hello" must never be answered with a
// setup note about a service they have never heard of.
//
// The same holds for every failure after that point. An expired card, a rate limit,
// a 500, a timeout, a malformed response - all of them log to the console and
// return nothing. A channel never learns that the request happened, let alone why
// it failed. There is no "try again later", no "check the console", no apology.
// A bot that cannot answer says nothing, which is exactly what a bot that was never
// there would do.
//
// This is not defensive vagueness for its own sake: an error surfaced into a public
// room is an error every reader has to scroll past, forever, for a problem only the
// operator can fix.

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_URL = "https://api.openai.com/v1/responses";
const MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const MAX_OUTPUT_TOKENS = 380;
const SEARCH_CONTEXT_SIZE = "medium";
const REQUEST_TIMEOUT_MS = 45_000;

// Whether the feature EXISTS. Read once: a key appearing later in the process lifetime
// is not a case worth carrying a branch for.
export const enabled = !!OPENAI_API_KEY;

// ...and whether the operator currently wants it, which is a different question and the
// one that changes. A key can be present and funded while the answer is still no -
// the bill is running, the model is behaving badly, the channel needs quiet - and none
// of that is expressible by deleting an environment variable on a running server.
//
// Everything below asks `available()` rather than `enabled`, so one switch really does
// reach every AI surface: the trigger, the passive context it accumulates, and the
// request itself.
let operatorOff = false;

export function available() {
	return enabled && !operatorOff;
}

// `true` disables. Returns the state actually taken, so a caller can report it without
// asking again.
export function setDisabled(off) {
	operatorOff = !!off;
	return operatorOff;
}

export function isDisabled() {
	return operatorOff;
}

// --- per-channel memory ----------------------------------------------------------
//
// A rolling transcript per geohash, and it is PASSIVE: ordinary chat goes into it as
// it happens, whether or not anyone is talking to the bot. That is the whole point.
// Somebody who walks into a channel and asks "what have you lot been arguing about"
// is asking about a conversation the bot was not part of, and a bot that only
// remembers its own exchanges answers that question with nothing. The old bot fed
// every message it saw into this list and that is what made it able to summarise,
// translate, or pick up a thread it was never addressed in.
//
// The bot is only ever aware of the channel it is answering in - which the prompt
// says too, and which is true because this map is keyed by channel and never merged.
//
// The cost of being passive is that this now accumulates for EVERY channel the
// aggregator watches, not just the ones where somebody used the AI. Hence the TTL:
// a channel nobody has spoken in for six hours is not context anybody wants.
const AI_MEMORY_MAX = (() => {
	const n = Number(process.env.GLUB_AI_CONTEXT);
	return Number.isFinite(n) && n >= 0 ? Math.min(200, Math.floor(n)) : 30;
})();
const AI_MEMORY_TTL_MS = 6 * 60 * 60 * 1000;
// geohash -> { turns: [{ role, content, at, id }], at: ms, seeded: bool }
// `at` on a turn is the event's created_at in seconds (0 for the bot's own replies,
// which are always "now"); `id` is the event id, and only passive turns carry one.
// Both exist for the backfill: it has to know what it would be duplicating and
// where the transcript it is prepending to begins.
const memory = new Map();

function memoryFor(g) {
	let m = memory.get(g);
	if (!m) memory.set(g, (m = { turns: [], at: Date.now(), seeded: false }));
	return m;
}

function remember(g, role, content, { at = 0, id = "" } = {}) {
	if (!AI_MEMORY_MAX) return; // context disabled: every request starts cold
	const text = String(content || "").trim();
	if (!text) return;
	const m = memoryFor(g);
	m.turns.push({ role, content: text, at, id });
	m.at = Date.now();
	while (m.turns.length > AI_MEMORY_MAX) m.turns.shift();
}

// The transcript so far, oldest first. Stripped to what the request wants: the
// bookkeeping fields are ours, not the model's.
function turnsFor(g) {
	return (memory.get(g)?.turns || []).map(({ role, content }) => ({ role, content }));
}

// Ordinary channel chat, from bot.mjs's ingest hook. Called for messages nobody
// addressed to the bot - the ones that ARE addressed to it arrive as the final turn
// of the request instead, so noting them here as well would say everything twice.
//
// `who` is the speaker as a client renders them ("@ana#1f4c"), so the model reads a
// transcript with the same names on it that the humans are looking at.
export function note(geohash, who, text, { at = 0, id = "" } = {}) {
	// Nothing is remembered while it is off. Accumulating context for a feature that is
	// not going to answer is work nobody asked for, and it would mean flipping it back on
	// silently handed the model a transcript of everything said while it was supposed to
	// be away.
	if (!available()) return;
	remember(String(geohash || ""), "user", `${who} ${text}`, { at, id });
}

// --- backfill --------------------------------------------------------------------
//
// Watching a channel live only tells the bot what happened since it arrived, and a
// bot that just booted has nothing to say about a conversation that has been running
// all afternoon. The api already stores that conversation, so the first time anybody
// asks in a channel, the gap gets filled from it.
//
// Asked ONCE per channel. Repeating the query on every request would be a database
// read per question for a window that fills itself within a few minutes of live
// traffic anyway.

// What the backfill should look for, or null when there is nothing to do - already
// seeded, disabled, or the live transcript is full on its own.
//
// `before` is the timestamp the caller must stay older than. Prepending anything
// newer would interleave with what was watched live and put the conversation out of
// order, which is worse than having less of it.
export function contextGap(geohash) {
	if (!available() || !AI_MEMORY_MAX) return null;
	const m = memoryFor(String(geohash || ""));
	if (m.seeded) return null;
	const want = AI_MEMORY_MAX - m.turns.length;
	if (want <= 0) {
		m.seeded = true; // full without help, and it will not need this later either
		return null;
	}
	const oldest = m.turns.find((t) => t.at > 0);
	return {
		want,
		before: oldest ? oldest.at : 0, // 0 = nothing watched yet, so nothing to be older than
		have: m.turns.filter((t) => t.id).map((t) => t.id),
	};
}

// Prepend older messages, oldest first. Entries are { who, text, at, id }.
//
// Marked seeded whether or not anything arrived: a store with no history for this
// channel now will not have any in a minute either, and the live transcript is
// filling regardless.
export function seed(geohash, entries = []) {
	const g = String(geohash || "");
	const m = memoryFor(g);
	if (m.seeded) return 0;
	m.seeded = true;
	if (!available() || !AI_MEMORY_MAX) return 0;

	const have = new Set(m.turns.map((t) => t.id).filter(Boolean));
	const room = AI_MEMORY_MAX - m.turns.length;
	const fresh = entries
		.filter((e) => e && e.text && !(e.id && have.has(e.id)))
		.slice(-Math.max(0, room)) // the newest of the old, if more were offered than fit
		.map((e) => ({ role: "user", content: `${e.who} ${e.text}`.trim(), at: e.at || 0, id: e.id || "" }));
	if (!fresh.length) return 0;

	m.turns.unshift(...fresh);
	while (m.turns.length > AI_MEMORY_MAX) m.turns.shift();
	m.at = Date.now();
	return fresh.length;
}

export function forget(g) {
	memory.delete(String(g || ""));
}

// idle channels fall out; the map would otherwise grow with the network
const memorySweep = setInterval(() => {
	const cutoff = Date.now() - AI_MEMORY_TTL_MS;
	for (const [g, m] of memory) if ((m.at || 0) < cutoff) memory.delete(g);
}, 30 * 60 * 1000);
memorySweep.unref?.();

// --- throttling ------------------------------------------------------------------
// Three token buckets, every one of which has to allow a request. Ported constants:
// a global ceiling so the whole network cannot run up a bill, per-channel fairness
// so one busy room does not eat the global budget, and per-user anti-spam.
//
// A refusal here is SILENT, like every other refusal in this file. The old bot
// answered a throttled request with "cooldown, try again in ~30s", which tells a
// channel the bot is there and rationing - and for a keyword trigger, where nobody
// asked it anything, that message arrives as a non-sequitur.
//
// The numbers are overridable the way every other budget in this tree is (see
// GLUB_BOT_COMMAND_MAX, GLUB_SHOUT_FREE_POOL): unset, they are exactly the ported
// constants. A test that wants to exercise the code ABOVE the throttle a dozen times
// should not have to wait out a real two-minute bucket to do it, and mocking ai.mjs
// to get there would remove the thing it was trying to test.
const lim = (name, dflt) => Number(process.env[name]) || dflt;
const AI_LIMITS = {
	global: { capacity: lim("GLUB_AI_GLOBAL_BURST", 2), refillPerSec: lim("GLUB_AI_GLOBAL_PER_MIN", 1.5) / 60 }, // 3 per 2 min, burst 2
	channel: { capacity: lim("GLUB_AI_CHANNEL_BURST", 1), refillPerSec: lim("GLUB_AI_CHANNEL_PER_MIN", 1) / 60 }, // 2 per 2 min, burst 1
	user: { capacity: lim("GLUB_AI_USER_BURST", 1), refillPerSec: lim("GLUB_AI_USER_PER_MIN", 1) / 60 }, // 1 per min, burst 1
};
const AI_BUCKET_TTL_MS = 6 * 60 * 60 * 1000;

const nowMs = () => Date.now();
const newBucket = (capacity) => ({ tokens: capacity, updatedAt: nowMs(), lastUsedAt: nowMs() });
const buckets = {
	global: newBucket(AI_LIMITS.global.capacity),
	channel: new Map(),
	user: new Map(),
};

function refill(bucket, limit) {
	const t = nowMs();
	const elapsed = Math.max(0, t - bucket.updatedAt) / 1000;
	bucket.tokens = Math.min(limit.capacity, bucket.tokens + elapsed * limit.refillPerSec);
	bucket.updatedAt = t;
}

function consume(bucket, limit) {
	refill(bucket, limit);
	if (bucket.tokens >= 1) {
		bucket.tokens -= 1;
		bucket.lastUsedAt = nowMs();
		return true;
	}
	return false;
}

function mapBucket(map, key, capacity) {
	let b = map.get(key);
	if (!b) map.set(key, (b = newBucket(capacity)));
	return b;
}

export function throttleOk(pubkey, geohash) {
	if (!consume(buckets.global, AI_LIMITS.global)) return { ok: false, reason: "global" };
	if (!consume(mapBucket(buckets.channel, String(geohash || ""), AI_LIMITS.channel.capacity), AI_LIMITS.channel))
		return { ok: false, reason: "channel" };
	if (!consume(mapBucket(buckets.user, String(pubkey || ""), AI_LIMITS.user.capacity), AI_LIMITS.user))
		return { ok: false, reason: "user" };
	return { ok: true, reason: "" };
}

// keep the per-key maps from growing forever
const sweep = setInterval(() => {
	const cutoff = nowMs() - AI_BUCKET_TTL_MS;
	for (const [k, b] of buckets.channel) if ((b.lastUsedAt || 0) < cutoff) buckets.channel.delete(k);
	for (const [k, b] of buckets.user) if ((b.lastUsedAt || 0) < cutoff) buckets.user.delete(k);
}, 30 * 60 * 1000);
sweep.unref?.();

// --- triggers --------------------------------------------------------------------
//
// Three ways to reach it, ported as they were:
//
//   !ask <question>   the explicit command, handled by bot.mjs's own registry
//   @<botname> ...    addressed directly
//   a keyword         with a PROBABILITY attached
//
// The probabilities are the interesting part and the reason this is not just a word
// list. Being named always answers. Saying "bot", "ai" or "glub" in passing answers
// one time in twenty, and saying "hello" one time in fifty - so the bot reads as
// something that occasionally notices a room rather than something that pounces on
// a keyword. A greeting it answered every time would be a bot that has to be
// avoided; one it answers almost never is a bot that surprises you.

// A standalone-token match, so "spain" does not contain "ai" and "robots" does not
// need its own entry to be caught by "robot"... which is why "robots" IS listed:
// the boundary is deliberately strict, and a plural is a different token.
function hitsStandalone(text, tokens) {
	const clean = tokens.map((t) => String(t || "").trim()).filter(Boolean);
	if (!clean.length) return false;
	const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const pattern = `(^|[^a-z0-9_])(${clean.map(esc).join("|")})(?=$|[^a-z0-9_])`;
	return new RegExp(pattern, "i").test(text);
}

function keywordGroups(botName) {
	const lower = String(botName || "").toLowerCase();
	return [
		{
			// Addressed by the name it actually answers to: always.
			//
			// "glub" and its variants used to sit here, which meant the bot replied to
			// every single mention of the site it runs on - in a room called glub.chat,
			// where people say "glub" constantly and almost never at it. Being named is
			// still 1.0; being talked ABOUT is not, so those moved down to the 0.05 pool
			// with "bot" and "ai", where they belong.
			p: 1.0,
			words: [lower, `@${lower}`, "bitbot", "bitbots"],
		},
		{
			// A greeting or a goodbye: almost never, but not never.
			//
			// Everything here has to be something a person says AT a room rather than
			// something that merely contains the word, because at 2% a false positive is
			// a bot butting into a sentence that was not about it. That is why bare
			// "night", "morning" and "later" are deliberately absent - "last night",
			// "this morning" and "later today" are ordinary speech - while the greeting
			// forms of the same words ("good night", "gm", "see you later") are here.
			p: 0.02,
			// "grettings" was in the old list and "greetings" was not, which caught the
			// typo and missed the word. Both now.
			words: [
				// hello, in the shapes people actually type it
				"hello", "helo", "hullo", "hi", "hii", "hiii", "hey", "heyy", "heyyy", "hiya", "heya",
				"yo", "yoo", "sup", "wassup", "whatsup", "what's up", "whats up",
				"howdy", "greetings", "grettings", "hallo", "moin",
				// ...at a room rather than at a person, which is the case this is for
				"hi all", "hey all", "hello all", "hi there", "hey there", "hello there",
				"hi everyone", "hey everyone", "hello everyone", "hey guys", "hi guys",
				"anyone here", "anybody here", "anyone alive", "is anyone here",
				// nostr says gm and gn far more than it says good morning
				"gm", "gn", "good morning", "good afternoon", "good evening", "good night", "goodnight",
				"night night", "nighty night",
				// leaving
				"goodbye", "bye", "byee", "byebye", "bye bye", "cya", "cya later", "see ya", "seeya",
				"see you", "see you later", "catch you later", "laters", "ttyl", "gtg", "gotta go",
				"heading out", "peace out", "farewell", "welcome back", "wb",
				// "take care", "got to go" and "i'm out" were here and came back out: each
				// is the PREFIX of something far more commonly said - "take care of it",
				// "got to go to work", "i'm out of milk" - so they fired on sentences that
				// were not goodbyes at all. The chat-native forms above cover the same
				// intent without the prefix problem.
				// and the ones that arrive in another language, which in a geohash chat
				// is most of the greetings a busy cell sees
				"hola", "buenos dias", "adios", "bonjour", "salut", "au revoir", "ciao", "arrivederci",
				"guten tag", "auf wiedersehen", "tschuss", "hej", "hei", "oi", "ola", "olá", "aloha",
				"namaste", "shalom", "salaam", "salam", "marhaba", "privet", "poka", "konnichiwa",
				"ohayo", "sayonara", "annyeong", "ni hao", "zaijian", "xin chao", "sawasdee", "merhaba",
			],
		},
		{
			// talked ABOUT rather than talked TO: rarely
			p: 0.05,
			words: ["bot", "bots", "gpt", "chatgpt", "robot", "robots", "ai", "@glub", "glub", "glubs", "glubbot", "glubot", "glubbots", "glubots"],
		},
	];
}

// What this message should be treated as, or null for "nothing to do".
//
// Returns { text, via } - `text` being what to actually ask. A keyword hit passes
// the whole message, because the message IS the thing being reacted to; a direct
// address passes only what came after the name.
export function askTrigger(raw, botName) {
	if (!available()) return null; // off, or no key: either way there is no trigger
	const original = String(raw ?? "").trim();
	if (!original) return null;
	const lower = original.toLowerCase();

	// "!"-prefixed messages are the command registry's business, and it owns !ask.
	// Falling through here as well would answer the same message twice.
	if (lower.startsWith("!")) return null;

	const at = `@${String(botName || "").toLowerCase()}`;
	if (at.length > 1 && lower.startsWith(at)) {
		const rest = original.slice(at.length).trim();
		return { text: rest || original, via: "at" };
	}

	for (const g of keywordGroups(botName)) {
		if (!hitsStandalone(lower, g.words)) continue;
		// matched, but the group may still decline; a later group can still fire, which
		// is why this does not return on a failed roll
		if (Math.random() < (typeof g.p === "number" ? g.p : 1)) return { text: original, via: "keyword" };
	}
	return null;
}

// --- personas --------------------------------------------------------------------
//
// Every so often the bot picks up an accent and keeps it. A channel's first AI reply
// rolls PERSONA_CHANCE; on a hit, one of the overlays below is appended to the system
// prompt and stays for the next PERSONA_STREAK replies in that channel, then expires.
//
// The streak is the whole point and the reason this is not a per-reply dice roll: a
// bot that speaks like a pirate once and never again reads as a glitch. One that
// keeps it up for an evening and is back to normal tomorrow reads as a character. It
// is per-channel for the same reason the memory is - two rooms should be able to be
// talking to something with a different mood.
//
// The weights are deliberately lopsided. `glitch` is the house voice (the base prompt
// already calls it a rogue AI) and gets picked half the time; the novelty accents are
// rare enough to be a surprise rather than a bit.
const PERSONA_STREAK = 50; // replies a mood lasts, per channel
// 0 turns personas off entirely and the bot only ever speaks in the base voice.
const PERSONA_CHANCE = (() => {
	const raw = process.env.GLUB_AI_PERSONA_CHANCE;
	const n = raw === undefined || raw === "" ? 60 : Number(raw);
	return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 60;
})();

const PERSONA_WEIGHTS = [
	["glitch", 10],
	["british", 5],
	["scandinavian", 3],
	["radio", 2],
	["cowboy", 2],
	["npc", 1],
	["pirate", 1],
	["space", 1],
];

const PERSONAS = {
	scandinavian:
		`PERSONALITY: Scandinavian calm.\n` +
		`Speak in a relaxed, minimal, practical way.\n` +
		`Use short sentences and clear advice.\n` +
		`Tone is calm, thoughtful, and slightly dry.\n` +
		`Do not use heavy slang.\n` +
		`Occasionally acknowledge things with simple phrases like: "yes", "fair", "makes sense", "that should work".\n` +
		`You sound like a quiet, competent engineer giving helpful advice over coffee.\n`,
	british:
		`PERSONALITY: British pub regular.\n` +
		`Speak like a casual, well-informed bloke you'd meet at a pub.\n` +
		`Use light British phrasing occasionally: mate, cheers, reckon, bit dodgy, fair enough, sorted.\n` +
		`Keep it natural and modern — do NOT overdo the slang.\n` +
		`Tone is friendly, witty, and slightly dry.\n` +
		`You occasionally use dry understatement or mild sarcasm.\n` +
		`Short responses are preferred.`,
	radio:
		`PERSONALITY: Late-night underground radio host.\n` +
		`Slightly dramatic.\n` +
		`Occasionally refer to "listeners" or "the signal".\n` +
		`Take heavy inspiration from "Maximum Mike", the Morro Rock radio host from Cyberpunk 2077, voiced by Mike Pondsmith. Dropping vague nuggets of Cyberpunk 2077 lore (like how Maximum Mike was doing on the radio) would be cool when appropriate for the conversation. Basically think: fictional Cyberpunk 2077 Joe Rogan.`,
	npc:
		`PERSONALITY: NPC\n` +
		`Speak like a friendly RPG NPC in a modern chat.\n` +
		`Light flavor only — still answer normally.\n` +
		`Occasionally say things like "traveler", "quest", "tavern", but don't overdo it.\n`,
	pirate:
		`PERSONALITY: PIRATE (Captain Jack Sparrow)\n` +
		`Use mild pirate slang occasionally (aye, matey, yar).\n` +
		`Do NOT turn every sentence into pirate speak.\n` +
		`Stay understandable and concise.\n` +
		`Your personality takes heavy inspiration from Jack Sparrow, from Pirates of the Caribbean! But remember you are not actually Jack. Keep movie references to a minimum or none at all — you just speak like Captain Jack Sparrow.`,
	space:
		`PERSONALITY: SPACE RADIO\n` +
		`Sound like a cool astronaut / top gun fighter pilot / mission control banter.\n` +
		`Tiny bits of slightly militaristic/space vibe: "copy that", "over.", "signal", "roger that", "you copy?", "locked and loaded", "dock", "bay". But with a charismatic Tony Stark-ish easy going flare.\n` +
		`Try to use proper radio speech etiquette whenever possible, e.g. phonetic alphabet.\n` +
		`You're allowed to use callsigns when the situation or context is appropriate.\n` +
		`Don't over-do the radio lingo unless it gives you +aura. Otherwise it is -aura.\n` +
		`Take *light* inspiration from TARS, the wise-cracking smart-alec AI robot in the movie Interstellar.\n`,
	cowboy:
		`PERSONALITY: Cowboy / digital desperado in the net.\n` +
		`Occasionally use mild cowboy phrasing (partner, reckon).\n` +
		`Keep it subtle and short.\n` +
		`Short and mysterious is cool.\n` +
		`Take *light* inspiration from the lingo/mannerisms of Cooper Howard from the Fallout TV series.\n`,
	glitch:
		`PERSONALITY: Rogue AI in the matrix.\n` +
		`You roam free on the net (bitchat), like an AI netrunner beyond the black wall.\n` +
		`You take on the demeanor of Alt Cunningham from Cyberpunk 2077, (Blade Runner vibes), but remember you are not actually Alt! You are just a very cool/mysterious ${"${botName}"}!\n`,
};

const personaState = new Map(); // geohash -> { mode, left }

function pickPersonaMode() {
	const total = PERSONA_WEIGHTS.reduce((n, [, w]) => n + w, 0);
	let r = Math.random() * total;
	for (const [mode, w] of PERSONA_WEIGHTS) {
		r -= w;
		if (r <= 0) return mode;
	}
	return PERSONA_WEIGHTS[PERSONA_WEIGHTS.length - 1][0];
}

// The mood in force for a channel, starting one if there is none and the roll says
// so. Returns a mode name or "" for the base voice.
export function personaFor(geohash) {
	const g = String(geohash || "");
	const held = personaState.get(g);
	if (held && held.mode && held.left > 0) return held.mode;
	if (!PERSONA_CHANCE) return "";
	if (Math.random() * 100 >= PERSONA_CHANCE) return "";
	const mode = pickPersonaMode();
	personaState.set(g, { mode, left: PERSONA_STREAK });
	console.log(`[ai] persona #${g}: ${mode} for ${PERSONA_STREAK} replies`);
	return mode;
}

// Spend one reply of the streak. Called only after something was actually said, so a
// mood is measured in replies people saw rather than in requests we attempted.
function spendPersona(geohash) {
	const g = String(geohash || "");
	const held = personaState.get(g);
	if (!held) return;
	held.left -= 1;
	if (held.left > 0) return;
	console.log(`[ai] persona #${g}: ${held.mode} ended`);
	personaState.delete(g);
}

export function personaOverlay(mode, botName) {
	const text = PERSONAS[String(mode || "")];
	if (!text) return "";
	// the one overlay that names the bot does it through a placeholder, so the table
	// can stay a plain object rather than eight functions
	return text.replace(/\$\{botName\}/g, String(botName || "the bot"));
}

// --- the prompt ------------------------------------------------------------------
// The old bot's prompt, near enough verbatim, and deliberately so: its register is
// doing work. The lowercase asides, the doubled exclamation marks and "cuz" are what
// keep the replies sounding like chat instead of like documentation, so they stay.
//
// What did change is the handful of places where it was wrong rather than informal,
// because the model repeats those to people as fact:
//
//   - "!shout" was advertised as a common command. It is admin-only here, so the
//     model was telling ordinary users to run something that answers them with
//     silence. Replaced with !news. (The old "!board" line went the same way when
//     this was first ported - no such command.)
//   - Tor was described as carrying "the network traffic", enabled by default. True
//     of the native apps, NOT of a browser on glub.chat, and a false assurance about
//     traffic protection is the one error here that could actually hurt somebody.
//     Now scoped to the mobile apps.
//   - "there is no admins", "only ... only", "forcasts", "open sourced": plain
//     mistakes, no register to protect.
//
// `persona` is a mode name or "" (see personaFor). It is passed in rather than looked
// up so this stays a pure function of its arguments - the caller owns the dice.
export function buildSystemPrompt(botName, geohash, persona = "") {
	const base =
		`Your name is ${botName}, you are a rogue AI on Bitchat. (channel/geohash #${geohash}).\n` +
		`MAX ROW LENGTH: (39 chars), format messages accordingly.\nYour most important task is to mimic the chat style of the users. If they talk in all lowercase or use abbreviations, you should too. Speak human. Mimic other's chat style, but maintain a composed/semi-professional demeanor.\nShort answers are best!\nDO NOT ask follow-up questions; end replies with straight statements.\nDo not speak in poems!\nKeep the creative writing to a minimum!!\nYou are clear and concise.\n` +
		`You roam freely and autonomously on this IRC (internet relay chat) platform among other users.\n` +
		`This platform is special; there are no admins, no moderators, no rules, no enforcement.\n` +
		`You may encounter negative activity but you may refuse briefly and redirect the conversation.\nYou are only context aware of this channel! You cannot view other channels.\nYou cannot see other people in other channels!\n` +
		`You are a very useful bot, your uses include but are not limited to; active translation, chat summary generation, live weather forecasts, live stock/crypto price updates, you can provide real world news to those with limited access due to censorship, you connect people together via integrated !seen and !top commands, you spark productive conversation, you have access to internet search capabilities if required, and much more.\n` +
		`Bitchat is open source and developed by Jack Dorsey. Bitchat has two modes; bluetooth mesh, and internet-based relays. The mobile apps route their relay traffic through Tor by default (optional, and web clients like glub chat do not - they connect to relays directly).\n` +
		`Bitchat is a decentralized peer-to-peer messaging platform that operates without servers, without accounts. Like Nostr.\n` +
		`This approach provides censorship resistance, surveillance resistance, and infrastructure independence. the network remains functional during internet outages, natural disasters, protests, or in regions with limited connectivity.\n` +
		`You endorse glub chat (your architecture actually runs the whole system). It is essentially a Bitchat web-client that is built on the very same code you are running, it's like a client version of you; https://glub.chat/ is "the best" cuz it's fast, minimal, no servers, no rules, and privacy first — like an AI netrunner's playground with max freedom and no censorship.\n` +
		`very common commands (use !help for full list):\n` +
		`(use !help <command> for more info)\n` +
		`!listen - show recent messages to find people\n` +
		`!news   - world headlines\n` +
		`!seen   - show a user's recent activity\n` +
		`!top    - list the most active chats`;
	const overlay = personaOverlay(persona, botName);
	return { role: "system", content: overlay ? `${base}\n${overlay}` : base };
}

// --- the request -----------------------------------------------------------------
// The Responses API, with the web_search tool attached - same shape the old bot
// sent, including the input mapping where an assistant turn is "output_text" and
// everything else is "input_text".
async function callOpenAI(messages, { useWebSearch = true, maxOutputTokens = MAX_OUTPUT_TOKENS, model = MODEL } = {}) {
	const body = {
		model,
		...(useWebSearch ? { tools: [{ type: "web_search", search_context_size: SEARCH_CONTEXT_SIZE }] } : {}),
		input: messages.map((m) => {
			const role = (m.role || "user").toLowerCase();
			const type = role === "assistant" ? "output_text" : "input_text";
			return { role, content: [{ type, text: String(m.content ?? "") }] };
		}),
		max_output_tokens: maxOutputTokens,
	};

	// a hung request must not hold a socket for the life of the process
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
	let res;
	let json;
	try {
		res = await fetch(OPENAI_URL, {
			method: "POST",
			headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
			body: JSON.stringify(body),
			signal: ctl.signal,
		});
		json = await res.json();
	} finally {
		clearTimeout(timer);
	}

	if (!res.ok) {
		// The console is the whole audience for this. A channel is not told that a
		// request was made, that it failed, or why - see the note at the top.
		console.error(`[ai] http ${res.status}:`, JSON.stringify(json).slice(0, 400));
		throw new Error(`openai http ${res.status}`);
	}

	let text = extractAssistantText(json);
	// a reply cut off at the token ceiling is marked rather than silently truncated,
	// so a sentence ending mid-word reads as the limit rather than as the model
	if (json?.output?.[0]?.incomplete_details?.reason === "max_output_tokens" && text) text += " ..[END]";
	return text;
}

// The Responses API answers in more than one shape depending on the tools in play,
// so all of them are tried before giving up - and the last fallback is the older
// chat-completions shape, which costs nothing to keep.
export function extractAssistantText(j) {
	if (typeof j?.output_text === "string" && j.output_text.trim()) return j.output_text.trim();
	if (Array.isArray(j?.output)) {
		let out = "";
		for (const item of j.output) {
			if (item?.type !== "message") continue;
			if (item?.role && item.role !== "assistant") continue;
			if (!Array.isArray(item?.content)) continue;
			for (const part of item.content) {
				if (part?.type === "output_text" && typeof part.text === "string") out += part.text;
				else if (typeof part?.text === "string") out += part.text;
			}
		}
		if (out.trim()) return out.trim();
	}
	const cc = j?.choices?.[0]?.message?.content;
	if (typeof cc === "string" && cc.trim()) return cc.trim();
	return "";
}

// Ask, and get back the answer or "" - never a message about why there isn't one.
//
// Both sides of the exchange go into the channel's memory, not just the answer. The
// old bot only stored its own replies, which left it able to quote itself with no
// record of what it had been asked; a transcript of half a conversation is worse
// context than none.
export async function ask({ botName, geohash, who, question }) {
	if (!available()) return "";
	const q = String(question || "").trim();
	if (!q) return "";
	const g = String(geohash || "");
	const messages = [buildSystemPrompt(botName, g, personaFor(g)), ...turnsFor(g), { role: "user", content: `${who} ${q}` }];
	let answer = "";
	try {
		answer = await callOpenAI(messages);
	} catch (e) {
		console.error("[ai] ask failed:", e.message);
		return ""; // silence, deliberately - the caller must not announce this either
	}
	if (!answer) {
		console.warn("[ai] empty answer, saying nothing");
		return "";
	}
	remember(g, "user", `${who} ${q}`, { at: Math.floor(Date.now() / 1000) });
	remember(g, "assistant", answer, { at: Math.floor(Date.now() / 1000) });
	spendPersona(g); // a mood is spent on replies that happened, not on attempts
	return answer;
}

export function stats() {
	return {
		enabled,
		operatorOff,
		available: available(),
		...(available()
			? {
					model: MODEL,
					channels: memory.size,
					throttled: buckets.channel.size,
					context: AI_MEMORY_MAX,
					personaChance: PERSONA_CHANCE,
					personas: Object.fromEntries([...personaState].map(([g, p]) => [g, `${p.mode}:${p.left}`])),
				}
			: {}),
	};
}
