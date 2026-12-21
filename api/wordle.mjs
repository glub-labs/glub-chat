// !wordle - the guessing game, played from any client.
//
// Ported from the standalone bitbot, and it is the one game in this project that a
// native bitchat user can actually play. Tic-tac-toe, connect four, dots and boxes
// and sudoku all live on glub's side channel, which means they exist only for people
// using the web client; this one is plain chat both ways, so an iOS bitchat user with
// no idea glub exists can play it in full.
//
// A session belongs to a PUBKEY, not to a channel. Several people can be playing in
// one room without sharing a word, and one person can carry a game between channels,
// which is the behaviour that matches "my puzzle" rather than "the channel's puzzle".
//
// --- the dictionary question ------------------------------------------------------
//
// A GUESS has to be a real word: it is checked against the word bank, and anything
// the bank does not know is turned away without costing a try - so "aeiou" is no
// longer a free probe. The bank is the answer list (public/data/wordle-words.json),
// plus, when one is there, a second list of words that are fine to GUESS but never
// chosen as the answer (public/data/wordle-guesses.json, or WORDLE_GUESSES) - real
// wordle splits its dictionary the same way. That file is the five-letter words of
// ENABLE, the public-domain word list (about 8,600 of them, minus the ones already
// answers). Without it only answer words would be accepted, which is too strict: a
// perfectly good word the answer list never heard of would be refused.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WORD_LEN = 5;
export const MAX_TRIES = 6;
// A session is abandoned far more often than it is finished - somebody guesses twice
// and wanders off - so they age out rather than accumulating for the life of the
// process.
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_MS = 60 * 60 * 1000;

// The word list is the one the client's own /wordle already reads:
// public/data/wordle-words.json. Shared rather than duplicated, so growing or
// swapping it improves both games at once - which is what that file was for.
//
// Read once, synchronously, at import. It is 18kb and this happens at boot; making
// it async would mean the command has to cope with "not loaded yet" for no gain.
// If it cannot be read, ANSWERS is empty and bot.mjs never registers !wordle - the
// same posture !ask takes without a key. A command that exists and always fails is
// worse than one that was never there.
const WORDS_PATH =
	process.env.WORDLE_WORDS || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "data", "wordle-words.json");

function loadAnswers(file) {
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8"));
		// a bare array, or { words: [...] } - both shapes the client accepts
		const raw = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.words) ? parsed.words : [];
		const out = [...new Set(raw.map((x) => String(x).toLowerCase().trim()).filter((x) => new RegExp(`^[a-z]{${WORD_LEN}}$`).test(x)))];
		if (!out.length) console.warn(`[wordle] no usable words in ${file} - !wordle will not be offered`);
		return out;
	} catch (e) {
		console.warn(`[wordle] could not read ${file}: ${e.message} - !wordle will not be offered`);
		return [];
	}
}

export const ANSWERS = loadAnswers(WORDS_PATH);

// every word a guess may be: the answers, plus the optional guess-only list. Read the
// same way as the answers and just as optional - a missing file is not a warning.
const GUESSES_PATH =
	process.env.WORDLE_GUESSES || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "data", "wordle-guesses.json");

function loadGuessOnly(file) {
	try {
		const parsed = JSON.parse(readFileSync(file, "utf8"));
		const raw = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.words) ? parsed.words : [];
		return raw.map((x) => String(x).toLowerCase().trim()).filter((x) => new RegExp(`^[a-z]{${WORD_LEN}}$`).test(x));
	} catch {
		return [];
	}
}

const WORD_BANK = new Set([...ANSWERS, ...loadGuessOnly(GUESSES_PATH)]);

export function isKnownWord(word) {
	return WORD_BANK.has(String(word || "").toLowerCase());
}

const GREEN = "🟩"; // right letter, right place
const YELLOW = "🟨"; // right letter, wrong place
const BLACK = "⬛"; // not in the word

export function pickWord(rand = Math.random) {
	return ANSWERS[Math.floor(rand() * ANSWERS.length)];
}

// Two passes, and the order matters. Greens are taken first and CONSUME the letter
// they matched, so one 'e' in the answer can only account for one 'e' in the guess -
// guess "geese" against "those" and the placed 'e' takes the answer's only one, so
// the other two are black rather than yellow. Getting this wrong is the classic
// wordle clone bug and it stays invisible until somebody guesses a doubled letter.
//
// Returns an ARRAY of squares, one per position. Everything that has to reason about
// a square uses this rather than the rendered string, because the squares are emoji:
// they are surrogate pairs, so `row[i]` on the joined string is half a character and
// compares equal to nothing. That is not hypothetical - the bot this was ported from
// indexed the string, and its "correct/present" letter tracker silently never
// recorded anything for six years' worth of games. Only "absent" worked, because it
// was the else branch.
function scoreCells(secret, guess) {
	const s = String(secret).toLowerCase().split("");
	const g = String(guess).toLowerCase().split("");
	const out = Array(WORD_LEN).fill(BLACK);

	for (let i = 0; i < WORD_LEN; i++) {
		if (g[i] === s[i]) {
			out[i] = GREEN;
			s[i] = null;
			g[i] = null;
		}
	}
	for (let i = 0; i < WORD_LEN; i++) {
		if (!g[i]) continue;
		const j = s.indexOf(g[i]);
		if (j === -1) continue;
		out[i] = YELLOW;
		s[j] = null;
	}
	return out;
}

// the rendered row, for a chat line
export function score(secret, guess) {
	return scoreCells(secret, guess).join("");
}

export function isGuessShaped(word) {
	return new RegExp(`^[a-z]{${WORD_LEN}}$`).test(String(word || "").toLowerCase());
}

// --- sessions --------------------------------------------------------------------
const sessions = new Map(); // pubkey -> session

function newSession(rand) {
	return {
		word: pickWord(rand),
		tries: 0,
		board: [], // rendered rows, "🟩⬛🟨⬛⬛  GUESS"
		correct: new Map(), // position -> letter
		present: new Set(), // in the word, position unknown
		absent: new Set(), // not in the word at all
		at: Date.now(),
	};
}

export function sessionFor(pubkey, rand = Math.random) {
	const key = String(pubkey || "");
	let s = sessions.get(key);
	if (!s) sessions.set(key, (s = newSession(rand)));
	s.at = Date.now();
	return s;
}

export function reset(pubkey, rand = Math.random) {
	sessions.delete(String(pubkey || ""));
	return sessionFor(pubkey, rand);
}

const sweep = setInterval(() => {
	const cutoff = Date.now() - SESSION_TTL_MS;
	for (const [k, s] of sessions) if ((s.at || 0) < cutoff) sessions.delete(k);
}, SWEEP_MS);
sweep.unref?.();

// What is known so far, as one line: what is in the word but unplaced, and what is
// not in it at all.
//
// Greens are deliberately not listed. They were, as "correct: 2:r 3:u 4:s 5:t", and
// that is the one column the board above it already says - a green letter is drawn in
// its own position on every row, with the guess spelled out beside it. Naming the
// position again in prose was the same fact twice, in the harder form to read.
//
// They are still tracked, and `placed` is why: a letter known green must not ALSO be
// listed as present, or a solved position reappears as though it were a fresh clue.
export function letters(s) {
	const parts = [];
	const placed = new Set(s.correct.values());
	const present = [...s.present].filter((ch) => !placed.has(ch)).sort();
	const absent = [...s.absent].sort();
	if (present.length) parts.push(`present: ${present.join("")}`);
	if (absent.length) parts.push(`absent: ${absent.join("")}`);
	// Only reachable before the first guess. Every letter of a guess comes back green,
	// yellow or grey, so a scored guess always leaves something in `present` or
	// `absent` - unless all five were green, and that is a win, which never prints
	// this line.
	return parts.length ? parts.join(" | ") : "(nothing known yet)";
}

// Play one guess. Returns { status, ... } and NEVER throws:
//   "malformed"  not five letters a-z
//   "playing"    scored, more tries left
//   "won"        solved; the session is replaced with a fresh word
//   "lost"       out of tries; same
export function play(pubkey, guess, rand = Math.random) {
	const word = String(guess || "").toLowerCase();
	if (!isGuessShaped(word)) return { status: "malformed" };
	// not in the bank: refused before the session is touched, so it costs no try
	if (!isKnownWord(word)) return { status: "unknown" };

	const s = sessionFor(pubkey, rand);
	const cells = scoreCells(s.word, word);

	for (let i = 0; i < WORD_LEN; i++) {
		const ch = word[i];
		if (cells[i] === GREEN) {
			s.correct.set(i, ch);
			s.present.add(ch);
			s.absent.delete(ch);
		} else if (cells[i] === YELLOW) {
			s.present.add(ch);
			s.absent.delete(ch);
		} else if (!s.word.includes(ch)) {
			// only absent if the letter is nowhere in the answer: a black square on a
			// doubled letter means "not this many", not "not at all"
			s.absent.add(ch);
		}
	}

	s.tries++;
	s.board.push(`${cells.join("")}  ${word.toUpperCase()}`);

	const board = s.board.join("\n");
	const tries = s.tries;
	if (word === s.word) {
		reset(pubkey, rand);
		return { status: "won", tries, board };
	}
	if (s.tries >= MAX_TRIES) {
		const answer = s.word;
		reset(pubkey, rand);
		return { status: "lost", tries, board, answer };
	}
	return { status: "playing", tries, board, letters: letters(s), remaining: MAX_TRIES - s.tries };
}

export const available = ANSWERS.length > 0;

export function stats() {
	return { words: ANSWERS.length, sessions: sessions.size };
}
