// Connect four: the rules, and nothing else.
//
// The same shape as tictactoe.js, deliberately - both modules answer to the same
// small set of names (EMPTY_BOARD, isReachable, turnOf, winnerOf, isOver, filled,
// place, legalNext), so app.js can hold either one as a namespace and run the
// session machinery over it without knowing which game it has. Everything that is
// not board rules - who holds a seat, how a state is validated against its sender,
// how the board gets on screen - is shared and lives over there.
//
// A board is 42 characters of ".xo": index = row * COLS + col, row 0 at the TOP. In
// that order the string reads exactly the way the grid is drawn, so rendering is a
// straight walk and nothing has to be flipped.
//
// The one rule that makes this a different game from noughts and crosses is gravity:
// a disc goes in a COLUMN and lands on whatever is already there. So `place` takes a
// column rather than a cell, and a position where a disc floats above a gap is not
// merely unreached - it is unreachable, which is a thing isReachable can prove and
// therefore a forgery it can refuse.

export const COLS = 7;
export const ROWS = 6;
export const CELLS = COLS * ROWS;
export const EMPTY_BOARD = ".".repeat(CELLS);

const BOARD_RE = /^[.xo]{42}$/;
const NEED = 4;

export const idx = (row, col) => row * COLS + col;

// every run of four, once, at module load: 24 across, 21 down, 12 each way
// diagonally. Generated rather than written out - sixty-nine hand-typed index
// quadruples is sixty-nine chances to fat-finger one, and a single wrong line is a
// game that occasionally refuses a real win.
export const LINES = (() => {
	const out = [];
	for (let r = 0; r < ROWS; r++) {
		for (let c = 0; c < COLS; c++) {
			if (c + NEED <= COLS) out.push([idx(r, c), idx(r, c + 1), idx(r, c + 2), idx(r, c + 3)]);
			if (r + NEED <= ROWS) out.push([idx(r, c), idx(r + 1, c), idx(r + 2, c), idx(r + 3, c)]);
			if (c + NEED <= COLS && r + NEED <= ROWS) out.push([idx(r, c), idx(r + 1, c + 1), idx(r + 2, c + 2), idx(r + 3, c + 3)]);
			if (c - NEED + 1 >= 0 && r + NEED <= ROWS) out.push([idx(r, c), idx(r + 1, c - 1), idx(r + 2, c - 2), idx(r + 3, c - 3)]);
		}
	}
	return out;
})();

export function isBoard(b) {
	return typeof b === "string" && BOARD_RE.test(b);
}

export function countMarks(b, mark) {
	let n = 0;
	for (let i = 0; i < b.length; i++) if (b[i] === mark) n++;
	return n;
}

export function filled(b) {
	return countMarks(b, "x") + countMarks(b, "o");
}

// which row a disc dropped into `col` would come to rest in, or -1 if the column is
// full. The lowest empty cell, which is the largest row index still ".".
export function landingRow(b, col) {
	if (!isBoard(b) || !Number.isInteger(col) || col < 0 || col >= COLS) return -1;
	for (let r = ROWS - 1; r >= 0; r--) if (b[idx(r, col)] === ".") return r;
	return -1;
}

// every mark holding at least one run of four. A Set because "did both of them win"
// is a question isReachable has to ask, and the answer has to be no.
function winnersOf(b) {
	const marks = new Set();
	for (const line of LINES) {
		const first = b[line[0]];
		if (first === ".") continue;
		if (line.every((i) => b[i] === first)) marks.add(first);
	}
	return marks;
}

// Every run of four `mark` is holding. A win is not always one line: a single disc can
// complete a row and a diagonal at once, and a run of FIVE is two overlapping fours -
// which is the common case, and the one where returning the first match alone left a
// disc sitting unlit in the middle of the run that won the game.
//
// Overlaps are not merged or de-duplicated here. The caller wants the union of the
// cells, and a Set does that for it without this having to care that some index turns
// up in two runs.
export function winningLines(b, mark) {
	if (!isBoard(b) || (mark !== "x" && mark !== "o")) return [];
	return LINES.filter((line) => line.every((i) => b[i] === mark));
}

// The winning runs, or null. They come back with the mark because the ui lights up the
// discs that did it, and working that out again in the renderer would be the same rule
// written twice.
export function winnerOf(b) {
	if (!isBoard(b)) return null;
	for (const line of LINES) {
		const mark = b[line[0]];
		if (mark === "." || !line.every((i) => b[i] === mark)) continue;
		// `line` is the first of them, kept because the shared game interface hands back
		// a single run and callers that only want to know THAT somebody won read it.
		const lines = winningLines(b, mark);
		return { mark, lines, line: lines[0] };
	}
	return null;
}

// Could two people taking turns have reached this? X goes first, so X has played as
// many discs as O or exactly one more; discs fall, so no column may have a gap under
// a filled cell; and a game stops the moment somebody connects four, so exactly one
// player can hold a run and their disc count has to match having played it.
//
// This is what a client falls back on when a state arrives for a game it has never
// seen: no predecessor to check it against, so the board has to justify itself. The
// gravity clause is the one that matters most here - it is what makes an invented
// connect-four position obvious in a way an invented noughts-and-crosses one is not.
export function isReachable(b) {
	if (!isBoard(b)) return false;
	const x = countMarks(b, "x");
	const o = countMarks(b, "o");
	if (x !== o && x !== o + 1) return false;
	for (let c = 0; c < COLS; c++) {
		let seenGap = false;
		// bottom to top: once a column has an empty cell, everything above it must be
		// empty too, or something is floating
		for (let r = ROWS - 1; r >= 0; r--) {
			if (b[idx(r, c)] === ".") seenGap = true;
			else if (seenGap) return false;
		}
	}
	const won = winnersOf(b);
	if (won.size > 1) return false;
	if (!won.size) return true;
	return won.has("x") ? x === o + 1 : x === o;
}

export function isOver(b) {
	return !!winnerOf(b) || filled(b) === CELLS;
}

// Whose move it is, or "" when the board is finished or malformed - callers read the
// empty string as "nobody may play", which is right for both.
export function turnOf(b) {
	if (!isReachable(b) || isOver(b)) return "";
	return countMarks(b, "x") === countMarks(b, "o") ? "x" : "o";
}

// Drop `mark` into column `i`, or "" if that is not a legal move. Same signature as
// tictactoe's place, and the same contract - nothing mutates, so the ui can work out
// where the game WOULD be before committing to broadcasting it - but `i` is a column
// here, not a cell. The disc's own landing square is not the player's to choose.
export function place(b, i, mark) {
	if (!isReachable(b) || isOver(b)) return "";
	if (mark !== "x" && mark !== "o") return "";
	if (turnOf(b) !== mark) return "";
	const row = landingRow(b, i);
	if (row < 0) return "";
	const at = idx(row, i);
	return b.slice(0, at) + mark + b.slice(at + 1);
}

// THE check. Which mark was played to get from `prev` to `next`, or "" if `next` is
// not one legal move on from `prev`.
//
// Everything a peer can lie about is caught here: two cells changed at once, a disc
// dropped on an occupied square, a disc played out of turn, a cell quietly emptied,
// the same state sent twice - and, unique to this game, a disc that came to rest
// somewhere gravity would not have put it. The caller still has to check that whoever
// SENT it is the player this says moved; that needs identity, which this module
// deliberately knows nothing about.
export function legalNext(prev, next) {
	if (!isReachable(prev) || !isBoard(next)) return "";
	if (isOver(prev)) return ""; // a finished game has no next move
	const mark = turnOf(prev);
	if (!mark) return "";
	let at = -1;
	for (let i = 0; i < CELLS; i++) {
		if (prev[i] === next[i]) continue;
		if (at !== -1) return ""; // two cells changed - not a move
		if (prev[i] !== "." || next[i] !== mark) return ""; // overwrote something, or played the wrong mark
		at = i;
	}
	if (at === -1) return ""; // nothing changed at all is not a move either
	// ...and it has to have fallen there
	const col = at % COLS;
	return idx(landingRow(prev, col), col) === at ? mark : "";
}
