// What a bot does next, in each of the two-player games. Each is given what a person in its
// seat can see and nothing more, and each is meant to be beaten now and then: good enough
// that a mistake costs something, and it makes some of its own.
//
// (Conquest has its own, in conquest-bots.js.)

import * as TTT from "./tictactoe.js";
import * as C4 from "./connectfour.js";
import * as DB from "./dotsboxes.js";
import { total } from "./twentyone.js";
import { CELLS, FLEET, cellsOf } from "./seabattle.js";

const other = (mark) => (mark === "x" ? "o" : "x");
const one = (list, random) => list[Math.floor(random() * list.length)];

// the ones worth most, with any that are even
function best(list, worth) {
	let top = -Infinity;
	let out = [];
	for (const x of list) {
		const w = worth(x);
		if (w > top) [top, out] = [w, []];
		if (w === top) out.push(x);
	}
	return out;
}

// --- tic-tac-toe -----------------------------------------------------------------------------
// Takes three in a row when it has it, and mostly sees yours coming. For the rest it looks
// ahead only now and then: played perfectly this game is always a draw.

const TTT_SLIPS = 0.7;
const TTT_MISSES = 0.3; // of your two in a row

const tttKnown = new Map(); // board -> what it is worth to x
function tttWorth(b, mark) {
	if (!tttKnown.has(b)) {
		const win = TTT.winnerOf(b);
		const turn = TTT.turnOf(b);
		let worth = 0;
		if (win) worth = (win.mark === "x" ? 1 : -1) * (10 - TTT.filled(b));
		else if (turn) worth = Math[turn === "x" ? "max" : "min"](...tttOpen(b).map((i) => tttWorth(TTT.place(b, i, turn), "x")));
		tttKnown.set(b, worth);
	}
	return tttKnown.get(b) * (mark === "x" ? 1 : -1);
}
const tttOpen = (b) => [...b].flatMap((c, i) => (c === "." ? [i] : []));

export function thinkTtt(b, mark, random = Math.random) {
	const open = tttOpen(b);
	const makes = (who) => open.find((i) => TTT.LINES.some((l) => l.includes(i) && l.every((x) => x === i || b[x] === who)));
	const must = makes(mark) ?? (random() < TTT_MISSES ? undefined : makes(other(mark)));
	if (must !== undefined) return must;
	if (random() < TTT_SLIPS) return one(open, random);
	return one(best(open, (i) => tttWorth(TTT.place(b, i, mark), mark)), random);
}

// --- connect four -----------------------------------------------------------------------------
// Looks a disc ahead, except when it does not, and past that counts the lines
// each side could still make.

const C4_AHEAD = [0, 0, 1, 1, 1, 1]; // at none it does not see what you are about to do
const C4_BLUR = 34; // how far apart two moves can be and still look alike
const C4_WORTH = [0, 1, 5, 22];
const C4_ORDER = [3, 2, 4, 1, 5, 0, 6];
const C4_THROUGH = Array.from({ length: C4.CELLS }, (_, i) => C4.LINES.filter((l) => l.includes(i)));

function c4Count(cells, mark) {
	let sum = 0;
	for (const line of C4.LINES) {
		let [mine, theirs] = [0, 0];
		for (const i of line) {
			if (cells[i] === mark) mine++;
			else if (cells[i] !== ".") theirs++;
		}
		if (!theirs) sum += C4_WORTH[mine];
		else if (!mine) sum -= C4_WORTH[theirs];
	}
	return sum;
}
const c4Row = (cells, col) => {
	for (let r = C4.ROWS - 1; r >= 0; r--) if (cells[C4.idx(r, col)] === ".") return C4.idx(r, col);
	return -1;
};
// what dropping there is worth to whoever does it; exact between `low` and `high`
function c4Drop(cells, at, mark, deep, low, high) {
	cells[at] = mark;
	let worth;
	if (C4_THROUGH[at].some((l) => l.every((i) => cells[i] === mark))) worth = 10_000 + deep;
	else if (!deep) worth = c4Count(cells, mark);
	else {
		let theirs = -high; // the best they can do about it
		let any = false;
		for (const col of C4_ORDER) {
			const next = c4Row(cells, col);
			if (next < 0) continue;
			any = true;
			theirs = Math.max(theirs, c4Drop(cells, next, other(mark), deep - 1, theirs, -low));
			if (theirs >= -low) break;
		}
		worth = any ? -theirs : 0;
	}
	cells[at] = ".";
	return worth;
}

export function thinkC4(b, mark, random = Math.random) {
	const cells = [...b];
	const ahead = one(C4_AHEAD, random);
	const open = C4_ORDER.filter((c) => c4Row(cells, c) >= 0);
	// each worked out in full, then blurred a little so that no two games go the same
	return best(open, (c) => c4Drop(cells, c4Row(cells, c), mark, ahead, -Infinity, Infinity) + random() * C4_BLUR)[0];
}

// --- dots and boxes ---------------------------------------------------------------------------
// Takes what is there to be taken and mostly gives nothing away while it can help it. Once
// something has to go it does not always count what is the least. It does not know the trick
// of leaving two boxes to gain a row.

const DB_SLIPS = 0.2; // draws a line without looking
const DB_GUESSES = 0.7; // gives away something, not the least

function dbTaken(b, mark) {
	// all that can be closed one after another from here
	for (let n = 0; ; n++) {
		const next = DB.openEdges(b).map((e) => DB.place(b, e, mark)).find((x) => x && DB.turnOf(x) !== other(mark));
		if (!next) return n;
		b = next;
		if (DB.isOver(b)) return n + 1;
	}
}

export function thinkDb(b, mark, random = Math.random) {
	const open = DB.openEdges(b);
	const boxes = (x) => DB.score(x)[mark];
	const closing = best(open, (e) => boxes(DB.place(b, e, mark)));
	if (boxes(DB.place(b, closing[0], mark)) > boxes(b)) return one(closing, random);
	if (random() < DB_SLIPS) return one(open, random);
	const costs = (e) => dbTaken(DB.place(b, e, mark), other(mark));
	const least = best(open, (e) => -costs(e));
	return one(costs(least[0]) && random() < DB_GUESSES ? open : least, random);
}

// --- 21 ------------------------------------------------------------------------------------------
// `mine` are its cards, `theirs` the other hand with null for the one face down.

export function think21(mine, theirs, theyStand) {
	const sum = total(mine);
	if (sum <= 11) return "h";
	if (!theyStand) return sum < 17 ? "h" : "s";
	// they are done: against every card that could be under there, stay or take one more
	const ranks = Array.from({ length: 13 }, (_, r) => r);
	const against = (n) => {
		if (n > 21) return 0;
		return ranks.reduce((won, r) => {
			const they = total(theirs.map((c) => c ?? r));
			// nobody stands on very little
			const likely = they < 14 ? 0.25 : 1;
			return won + likely * (they > 21 || n > they ? 1 : n === they ? 0.5 : 0);
		}, 0);
	};
	const more = ranks.reduce((won, r) => won + against(total([...mine, r])), 0) / 13;
	return more > against(sum) ? "h" : "s";
}

// --- battleship -----------------------------------------------------------------------------------
// `seen` is square -> what was there, for the squares it has fired at. It thinks of every way
// the ships still afloat could lie, and fires where many of them do.

export function thinkSea(seen, random = Math.random) {
	const hits = FLEET.map((_, i) => [...seen].filter(([, v]) => v === i + 1).length);
	const afloat = FLEET.flatMap((len, i) => (hits[i] < len ? [len] : []));
	const wounded = new Set([...seen].filter(([, v]) => v && hits[v - 1] < FLEET[v - 1]).map(([c]) => c));
	const heat = Array(CELLS).fill(0);
	for (const len of afloat) {
		for (const down of [false, true]) {
			for (let at = 0; at < CELLS; at++) {
				const cells = cellsOf({ at, down }, len);
				if (!cells || cells.some((c) => seen.has(c) && !wounded.has(c))) continue;
				const on = cells.filter((c) => wounded.has(c)).length;
				if (on === len) continue;
				for (const c of cells) heat[c] += on ? 40 ** on : 1;
			}
		}
	}
	const free = heat.map((h, c) => [c, seen.has(c) ? 0 : h]).filter(([, h]) => h);
	if (!free.length) return Array.from({ length: CELLS }, (_, c) => c).find((c) => !seen.has(c));
	// looking for one, anywhere likely will do; on to one, it goes after it
	const power = wounded.size ? 3 : 1.5;
	let left = random() * free.reduce((sum, [, h]) => sum + h ** power, 0);
	return (free.find(([, h]) => (left -= h ** power) <= 0) || free[free.length - 1])[0];
}
