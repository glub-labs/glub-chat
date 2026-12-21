// The cooldown non-sequitur.
//
// When the AI budget refuses a request the bot used to say nothing, which is correct
// but reads as broken - you asked it something and it ignored you. So instead it
// says SOMETHING ELSE: one real message, picked at random out of the network's
// recent history, posted with a straight face. You asked what the weather is like
// and it replies "has anyone seen my charger". It is obviously not an answer, and
// that is the joke; the bot stays responsive and nobody has to wonder whether it is
// down.
//
// --- WHAT THIS ACTUALLY DOES, STATED PLAINLY -------------------------------------
//
// It republishes a stranger's words, unattributed, under the bot's name, in a
// channel that never saw them. That is the feature. It is also the risk, and the
// filtering below exists because of it rather than out of squeamishness:
//
//   - NO LINKS. A random echoed url is the least funny and most dangerous category
//     there is - it is how this would end up rebroadcasting a scam, a tracker, or
//     the very media an operator just took down. Anything with a url in it is out,
//     which also removes every "[image] ..." and "[voice] ..." marker.
//   - NO PROFANITY. Reusing the client's own /censor list, so the bar is the one
//     this project already set for itself rather than a new opinion. An echo is
//     said BY the bot: whatever it repeats, it is saying.
//   - NOTHING LONG, nothing multi-line. A wall of text is not a punchline, and long
//     messages are where pasted documents, addresses and logs live.
//   - NO COMMANDS, nothing from the bot itself. The first is not conversation, the
//     second is how a bot ends up quoting itself into a loop.
//
// None of that makes an arbitrary stranger's sentence safe to repeat. It makes the
// common failures unlikely. An operator who does not want their bot saying things it
// did not write should turn this off.

import { isProfane } from "../public/js/censor.js";

// Long enough for a real remark, short enough that nothing pasted survives.
const MAX_LEN = 140;
const MIN_LEN = 2;

const HAS_URL = /\b(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:com|net|org|io|xyz|tv|co|me|gg|sh|app|dev|onion)\b)/i;

// Is this message repeatable by a bot, in a room that never saw it?
export function usable(text, { maxLen = MAX_LEN } = {}) {
	const s = String(text || "").trim();
	if (s.length < MIN_LEN || s.length > maxLen) return false;
	if (s.includes("\n")) return false; // multi-line is a paste or a drawing, not a remark
	if (s.startsWith("!") || s.startsWith("/")) return false; // commands are not conversation
	if (HAS_URL.test(s)) return false;
	if (isProfane(s)) return false;
	return true;
}

// One message out of the pool, or "" when nothing in it qualifies.
//
// `rows` are stored events (newest-first is fine, order does not matter here).
// `exclude` is the set of pubkeys to skip - the bot's own, so it cannot quote
// itself and spiral.
export function pick(rows = [], { exclude = new Set(), maxLen = MAX_LEN, rand = Math.random } = {}) {
	const pool = [];
	for (const ev of rows) {
		if (!ev || exclude.has(ev.pubkey)) continue;
		const text = String(ev.content || "").trim();
		if (!usable(text, { maxLen })) continue;
		pool.push(text);
	}
	if (!pool.length) return "";
	return pool[Math.floor(rand() * pool.length)];
}
