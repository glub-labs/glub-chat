// Sudoku: the grid, the solver, and the puzzle generator.
//
// Unlike the other three games this file answers to no shared interface, because
// sudoku is not that kind of game. Noughts and crosses, connect four and dots and
// boxes all take turns, which is what lets app.js accept a state only when it is
// the legal successor of the one it holds. Nobody takes turns here - two people
// filling two different cells at the same moment are both right - so the wire model
// is the poll's rather than the board games', and app.js owns that. What lives here
// is only what is true about a grid.
//
// A board is 81 characters, "." for empty and "1".."9" for a digit, in reading
// order. The puzzle (the givens) is the same shape, and a cell is a given exactly
// when the puzzle has a digit there - so nothing has to carry a separate list of
// which cells are locked.

export const N = 9;
export const BOX = 3;
export const CELLS = N * N;
export const EMPTY = ".".repeat(CELLS);

export const rowOf = (i) => Math.floor(i / N);
export const colOf = (i) => i % N;
export const boxOf = (i) => Math.floor(rowOf(i) / BOX) * BOX + Math.floor(colOf(i) / BOX);

// The 20 cells that share a row, column or box with this one - everything that
// constrains it. Precomputed once: it is asked for on every keystroke of the
// conflict check and never changes.
const PEERS = (() => {
	const out = [];
	for (let i = 0; i < CELLS; i++) {
		const set = new Set();
		for (let j = 0; j < CELLS; j++) {
			if (j === i) continue;
			if (rowOf(j) === rowOf(i) || colOf(j) === colOf(i) || boxOf(j) === boxOf(i)) set.add(j);
		}
		out.push([...set]);
	}
	return out;
})();

export const peersOf = (i) => PEERS[i];

export function isBoard(b) {
	return typeof b === "string" && b.length === CELLS && /^[.1-9]+$/.test(b);
}

// Every cell whose digit is repeated by one of its peers. Both cells in a clash are
// reported, not just the later one - the board cannot know which of them is the
// mistake, and marking one would be picking a side.
export function conflictsOf(b) {
	const bad = new Set();
	if (!isBoard(b)) return bad;
	for (let i = 0; i < CELLS; i++) {
		if (b[i] === ".") continue;
		for (const j of PEERS[i]) {
			if (b[j] === b[i]) {
				bad.add(i);
				bad.add(j);
			}
		}
	}
	return bad;
}

export function filled(b) {
	let n = 0;
	for (let i = 0; i < CELLS; i++) if (b[i] !== ".") n++;
	return n;
}

export const isComplete = (b) => isBoard(b) && filled(b) === CELLS;

// A full grid with no repeats IS a solution - there is nothing else to check, which
// is why no solution ever has to be transmitted or stored alongside the puzzle.
export const isSolved = (b) => isComplete(b) && conflictsOf(b).size === 0;

// --- solving -------------------------------------------------------------------
// Bitmasks, one bit per digit, for the three groups a cell belongs to. Trying a
// digit is then a single AND, which is what makes counting solutions cheap enough
// to run fifty times inside the generator.
function masksOf(cells) {
	const rows = new Array(N).fill(0);
	const cols = new Array(N).fill(0);
	const boxes = new Array(N).fill(0);
	for (let i = 0; i < CELLS; i++) {
		const c = cells[i];
		if (c === 0) continue;
		const bit = 1 << c;
		rows[rowOf(i)] |= bit;
		cols[colOf(i)] |= bit;
		boxes[boxOf(i)] |= bit;
	}
	return { rows, cols, boxes };
}

const ALL = 0b1111111110; // bits 1..9

// Count solutions, stopping at `limit`. Two is all anyone ever asks for: the
// question is "is this unique", and a third solution would not make it more
// ambiguous than the second already did.
//
// The generator no longer calls this - solvableBySingles subsumed it, being both
// stricter and cheaper. It stays because it is the INDEPENDENT check: singles-
// solvability implies uniqueness by an argument (every step is forced), and this
// is the thing that can go and verify that argument on real puzzles rather than
// taking its word for it.
//
// Solves the most constrained cell first. Without that, counting solutions for a
// nearly empty grid takes long enough to be felt.
export function countSolutions(board, limit = 2, rand = null) {
	if (!isBoard(board)) return 0;
	const cells = new Array(CELLS);
	for (let i = 0; i < CELLS; i++) cells[i] = board[i] === "." ? 0 : board[i].charCodeAt(0) - 48;
	const { rows, cols, boxes } = masksOf(cells);
	let found = 0;

	const step = () => {
		let best = -1;
		let bestMask = 0;
		let bestCount = 10;
		for (let i = 0; i < CELLS; i++) {
			if (cells[i]) continue;
			const used = rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)];
			const free = ALL & ~used;
			let n = 0;
			for (let m = free; m; m &= m - 1) n++;
			if (n === 0) return false; // a hole nothing fits: this branch is dead
			if (n < bestCount) {
				bestCount = n;
				best = i;
				bestMask = free;
				if (n === 1) break; // cannot do better than forced
			}
		}
		if (best === -1) {
			found++;
			return found >= limit;
		}
		const digits = [];
		for (let d = 1; d <= N; d++) if (bestMask & (1 << d)) digits.push(d);
		if (rand) shuffle(digits, rand);
		const r = rowOf(best);
		const c = colOf(best);
		const bx = boxOf(best);
		for (const d of digits) {
			const bit = 1 << d;
			cells[best] = d;
			rows[r] |= bit;
			cols[c] |= bit;
			boxes[bx] |= bit;
			const stop = step();
			cells[best] = 0;
			rows[r] &= ~bit;
			cols[c] &= ~bit;
			boxes[bx] &= ~bit;
			if (stop) return true;
		}
		return false;
	};

	step();
	return found;
}

// The solved grid, or "" if there isn't exactly one way to finish it.
export function solve(board) {
	if (!isBoard(board)) return "";
	const cells = new Array(CELLS);
	for (let i = 0; i < CELLS; i++) cells[i] = board[i] === "." ? 0 : board[i].charCodeAt(0) - 48;
	const { rows, cols, boxes } = masksOf(cells);
	let out = "";
	const step = () => {
		let best = -1;
		let bestMask = 0;
		let bestCount = 10;
		for (let i = 0; i < CELLS; i++) {
			if (cells[i]) continue;
			const free = ALL & ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]);
			let n = 0;
			for (let m = free; m; m &= m - 1) n++;
			if (n === 0) return false;
			if (n < bestCount) {
				bestCount = n;
				best = i;
				bestMask = free;
				if (n === 1) break;
			}
		}
		if (best === -1) {
			out = cells.join("");
			return true;
		}
		const r = rowOf(best);
		const c = colOf(best);
		const bx = boxOf(best);
		for (let d = 1; d <= N; d++) {
			if (!(bestMask & (1 << d))) continue;
			const bit = 1 << d;
			cells[best] = d;
			rows[r] |= bit;
			cols[c] |= bit;
			boxes[bx] |= bit;
			if (step()) return true;
			cells[best] = 0;
			rows[r] &= ~bit;
			cols[c] &= ~bit;
			boxes[bx] &= ~bit;
		}
		return false;
	};
	step();
	return out;
}

// --- generating -----------------------------------------------------------------

// A small seeded generator, so a puzzle can be reproduced exactly in a test. The
// app passes a crypto-backed one; nothing here depends on which.
export function mulberry32(seed) {
	let a = seed >>> 0;
	return function () {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function shuffle(arr, rand) {
	for (let i = arr.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[arr[i], arr[j]] = [arr[j], arr[i]];
	}
	return arr;
}

// A complete, valid, randomly chosen grid.
function fullGrid(rand) {
	// countSolutions with a shuffled digit order walks to the first solution it
	// finds, which with a random order is a random grid - so the solver doubles as
	// the filler and there is only one piece of backtracking in this file.
	const cells = new Array(CELLS).fill(0);
	const { rows, cols, boxes } = masksOf(cells);
	let out = "";
	const step = () => {
		let best = -1;
		let bestMask = 0;
		let bestCount = 10;
		for (let i = 0; i < CELLS; i++) {
			if (cells[i]) continue;
			const free = ALL & ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]);
			let n = 0;
			for (let m = free; m; m &= m - 1) n++;
			if (n === 0) return false;
			if (n < bestCount) {
				bestCount = n;
				best = i;
				bestMask = free;
				if (n === 1) break;
			}
		}
		if (best === -1) {
			out = cells.join("");
			return true;
		}
		const digits = [];
		for (let d = 1; d <= N; d++) if (bestMask & (1 << d)) digits.push(d);
		shuffle(digits, rand);
		const r = rowOf(best);
		const c = colOf(best);
		const bx = boxOf(best);
		for (const d of digits) {
			const bit = 1 << d;
			cells[best] = d;
			rows[r] |= bit;
			cols[c] |= bit;
			boxes[bx] |= bit;
			if (step()) return true;
			cells[best] = 0;
			rows[r] &= ~bit;
			cols[c] &= ~bit;
			boxes[bx] &= ~bit;
		}
		return false;
	};
	step();
	return out;
}

// --- how hard is it, really -----------------------------------------------------
//
// Clue count is a bad proxy for difficulty and it was the only thing this file used
// to steer by. What actually costs a solver TIME is not how many blanks there are,
// it's whether the blanks can be filled by looking. A grid needing pairs, pointing
// pairs or a chain sends you off to pencil-mark candidates, and that is where five
// minutes go - it is not harder to type, it is harder to hold in your head.
//
// So measure the thing that matters: can this grid be finished using only the two
// techniques a person actually scans for?
//
//   naked single   a cell with exactly one candidate left
//   hidden single  a digit with exactly one place left to go in some row, column
//                  or box
//
// Both are found by looking at the board, which is why a puzzle made of nothing but
// these two reads as fast even when it has plenty of holes. You are never stuck;
// there is always a next cell you can see, and the whole thing becomes a scan for
// the next obvious move rather than a sit-down.
//
// It is also strictly stronger than a uniqueness check. Every step here is FORCED,
// so there is no branch anywhere, so the solution it walks to is the only one the
// grid has - which means the generator can use this in place of counting solutions
// and get both properties from one test.
export function solvableBySingles(board) {
	if (!isBoard(board)) return false;
	const cells = new Array(CELLS);
	let left = 0;
	for (let i = 0; i < CELLS; i++) {
		cells[i] = board[i] === "." ? 0 : board[i].charCodeAt(0) - 48;
		if (!cells[i]) left++;
	}
	const { rows, cols, boxes } = masksOf(cells);
	const place = (i, d) => {
		const bit = 1 << d;
		cells[i] = d;
		rows[rowOf(i)] |= bit;
		cols[colOf(i)] |= bit;
		boxes[boxOf(i)] |= bit;
		left--;
	};
	const freeAt = (i) => ALL & ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]);

	while (left > 0) {
		let moved = false;

		// naked singles: one candidate, one cell
		for (let i = 0; i < CELLS; i++) {
			if (cells[i]) continue;
			const free = freeAt(i);
			if (!free) return false; // a hole nothing fits - the grid is broken
			if ((free & (free - 1)) === 0) {
				place(i, 31 - Math.clz32(free));
				moved = true;
			}
		}
		if (moved) continue; // cheapest technique first, and it cascades

		// hidden singles: one digit, one place. Each of the 27 groups is scanned for a
		// digit that fits in exactly one of its empty cells - the deduction that makes
		// a grid feel solvable at a glance, and the one naked singles alone can't make.
		for (let unit = 0; unit < 3 * N && !moved; unit++) {
			const kind = Math.floor(unit / N);
			const n = unit % N;
			for (let d = 1; d <= N && !moved; d++) {
				const bit = 1 << d;
				if (kind === 0 && rows[n] & bit) continue;
				if (kind === 1 && cols[n] & bit) continue;
				if (kind === 2 && boxes[n] & bit) continue;
				let spot = -1;
				let count = 0;
				for (let k = 0; k < N; k++) {
					const i =
						kind === 0 ? n * N + k : kind === 1 ? k * N + n : Math.floor(n / BOX) * BOX * N + (n % BOX) * BOX + Math.floor(k / BOX) * N + (k % BOX);
					if (cells[i] || !(freeAt(i) & bit)) continue;
					count++;
					if (count > 1) break;
					spot = i;
				}
				if (count === 0) return false; // nowhere left for a digit this group still needs
				if (count === 1) {
					place(spot, d);
					moved = true;
				}
			}
		}
		if (!moved) return false; // stuck: finishing this would take more than looking
	}
	return true;
}

// How many clues to leave.
//
// Raised a long way, and deliberately. This is a chat game sitting in a feed that
// moves - people are talking around it - and the old default left 47 blanks in a
// grid that regularly needed real technique, which is a sit-down, not something you
// dip into between messages. Nobody finished them.
//
// Paired with the singles-only rule above, this is now the other half of "quick":
// singles decide how long each cell takes to see, the clue count decides how many
// there are to see. Both had to move.
// Measured rather than guessed: across this range the target is what binds (the
// singles rule never refuses a removal until far sparser than any of these), so the
// number here is simply how many cells a player has to fill. 53 leaves ~28 - a full
// third of the grid still empty, so it reads as a sudoku, against the 48 the old
// default left.
export const CLUES = { quick: 53, easy: 47, medium: 40 };

// A puzzle that can be finished by looking at it, and the solution it has.
//
// Removing clues at random from a full grid produces something that LOOKS like a
// sudoku and very often has several solutions - unsolvable by reasoning, and in a
// shared grid genuinely broken, because two people would fill the same cell with
// different digits and both be right. So every removal is tried and then checked,
// and put back if it spoiled the puzzle.
//
// The check is solvableBySingles rather than a solution count, which is what makes
// these quick. It asks for more than uniqueness: not just "is there one answer" but
// "can it be reached by scanning", so no puzzle this returns can ever need
// pencil-marking or a guess. Uniqueness comes free with it (every step is forced),
// so one test buys both properties - and it is cheaper than counting solutions,
// since it never backtracks.
//
// Cells are removed in PAIRS about the centre, which is what gives a sudoku its
// familiar symmetry. It also halves the number of checks.
export function generate(rand = Math.random, { clues = CLUES.quick } = {}) {
	const solution = fullGrid(rand);
	const cells = solution.split("");
	let left = CELLS;

	const order = shuffle(
		Array.from({ length: CELLS }, (_, i) => i),
		rand,
	);
	for (const i of order) {
		if (left <= clues) break;
		const mirror = CELLS - 1 - i;
		const pair = mirror === i ? [i] : [i, mirror];
		if (pair.some((k) => cells[k] === ".")) continue;
		const kept = pair.map((k) => cells[k]);
		for (const k of pair) cells[k] = ".";
		if (solvableBySingles(cells.join(""))) {
			left -= pair.length;
		} else {
			// without them you'd have to start pencilling candidates: put them back
			// and try somewhere else
			pair.forEach((k, n) => (cells[k] = kept[n]));
		}
	}
	return { puzzle: cells.join(""), solution };
}

// The digits that are already placed nine times, so a renderer can retire them from
// a picker rather than offering a choice that cannot be right.
export function exhausted(b) {
	const counts = new Array(10).fill(0);
	if (!isBoard(b)) return new Set();
	for (let i = 0; i < CELLS; i++) if (b[i] !== ".") counts[b.charCodeAt(i) - 48]++;
	const out = new Set();
	for (let d = 1; d <= N; d++) if (counts[d] >= N) out.add(d);
	return out;
}
