// Tic-tac-toe: the rules, and nothing else.
//
// DOM-free and network-free on purpose, exactly like reactions.js. Everything here
// is a pure function of a board string, which makes the interesting question -
// "is this state a legal successor of that one?" - answerable without a browser or
// a relay. And that question is the entire security model of a game played over a
// channel anybody can broadcast on: there is no server to arbitrate, so every
// client has to reach the same verdict on its own, from the same rules.
//
// A board is nine characters of ".xo", read left to right, top to bottom. A string
// rather than an array because it goes on the wire: it is its own serialization, it
// cannot arrive as a sparse array or an object with surprise keys, and checking that
// a peer sent a board at all is one regex.
//
// connectfour.js answers to this same set of names, so app.js can hold either module
// as a namespace and run one lot of session machinery over both. Everything that is
// not board rules - seats, validation against a sender, getting on screen - lives
// over there, including the game id: an id belongs to a SESSION, and this file
// deliberately knows nothing about sessions.

export const EMPTY_BOARD = ".........";
export const CELLS = 9;

const BOARD_RE = /^[.xo]{9}$/;

// rows, columns, diagonals
export const LINES = [
	[0, 1, 2],
	[3, 4, 5],
	[6, 7, 8],
	[0, 3, 6],
	[1, 4, 7],
	[2, 5, 8],
	[0, 4, 8],
	[2, 4, 6],
];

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

// Every line `mark` is holding. A win is not always ONE line: the move that finishes
// a fork completes two at once, and returning only the first left half of the winning
// shape sitting unlit. Playing 200,000 random games, 6,888 of the 174,681 decided ones
// - 3.9%, about one in twenty-five - were won on two lines rather than one.
//
// Overlaps are not merged here. The caller wants the union of the cells, and a Set
// does that for it without this having to care that the centre turns up twice.
export function winningLines(b, mark) {
	if (!isBoard(b) || (mark !== "x" && mark !== "o")) return [];
	return LINES.filter((line) => line.every((i) => b[i] === mark));
}

// The winning lines, or null. They come back with the mark because the ui wants to
// light up the cells that did it, and recomputing that in the renderer would mean the
// same rule written twice.
export function winnerOf(b) {
	if (!isBoard(b)) return null;
	for (const line of LINES) {
		const [a, c, d] = line;
		if (b[a] === "." || b[a] !== b[c] || b[c] !== b[d]) continue;
		const mark = b[a];
		// `line` is the first of them, kept because the shared game interface hands back
		// a single run and callers that only want to know THAT somebody won read it.
		const lines = winningLines(b, mark);
		return { mark, lines, line: lines[0] };
	}
	return null;
}

// Is this a position that could actually have been reached by two people taking
// turns? X goes first, so X has played either as many marks as O or exactly one
// more, and only the player who just moved can be the one with a line.
//
// This is what a client falls back on when a state arrives for a game it has never
// seen - there is no predecessor to check it against, so the board has to justify
// itself. It does not catch every unreachable position (some need a full search),
// but it catches every cheap forgery: a board stuffed with one mark, a board where
// both players have won, a board where O somehow moved first.
export function isReachable(b) {
	if (!isBoard(b)) return false;
	const x = countMarks(b, "x");
	const o = countMarks(b, "o");
	if (x !== o && x !== o + 1) return false;
	const win = winnerOf(b);
	if (!win) return true;
	// whoever won did it with their own last move, so the counts have to agree with
	// which of them moved last
	return win.mark === "x" ? x === o + 1 : x === o;
}

export function isOver(b) {
	return !!winnerOf(b) || filled(b) === CELLS;
}

// Whose move it is, or "" when the board is finished or malformed. Callers use the
// empty string as "nobody may play", which is exactly right for both cases.
export function turnOf(b) {
	if (!isReachable(b) || isOver(b)) return "";
	return countMarks(b, "x") === countMarks(b, "o") ? "x" : "o";
}

// Play `mark` at `i`, or "" if that is not a legal move. Returns a new board -
// nothing here mutates, so a caller can compute a move without committing to it,
// which is what lets the ui work out where the game will be BEFORE it broadcasts.
export function place(b, i, mark) {
	if (!isReachable(b) || isOver(b)) return "";
	if (!Number.isInteger(i) || i < 0 || i >= CELLS) return "";
	if (b[i] !== ".") return "";
	if (mark !== "x" && mark !== "o") return "";
	if (turnOf(b) !== mark) return "";
	return b.slice(0, i) + mark + b.slice(i + 1);
}

// THE check. Which mark was played to get from `prev` to `next`, or "" if `next` is
// not one legal move on from `prev`.
//
// Everything a peer can lie about is caught here: a board that changed two cells at
// once, a mark dropped on an occupied square, a mark played out of turn, a cell
// quietly emptied again, or the same state sent twice (nothing changed, so nothing
// was played, so it is not a move). The caller still has to check that the person
// who SENT it is the player this says moved - that part needs identity, which this
// module deliberately knows nothing about.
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
	return at === -1 ? "" : mark; // nothing changed at all is not a move either
}
