// Dots and boxes: the rules, and nothing else.
//
// Same interface the other two answer to (EMPTY_BOARD, isReachable, turnOf,
// winnerOf, isOver, filled, place, legalNext), so app.js runs its whole session
// machinery over this without knowing what the game is.
//
// Two things make it the awkward one, and both are solved the same way - by putting
// the answer IN the board rather than deriving it.
//
// 1. WHOSE TURN. Everywhere else this falls out of the position: count the marks
//    and take the parity. Here, closing a box earns another go, so the players stop
//    alternating - and you cannot recover from a finished position how many extra
//    turns were taken, because one move can close two boxes at once and still only
//    grants one. So the turn is the last character of the board.
//
// 2. WHOSE BOX. A box belongs to whoever drew its fourth edge, and the edges do not
//    remember who closed them last. So ownership is stored too.
//
// Neither is trusted for arriving on the wire. isReachable checks a board is
// self-consistent (no box owned without being closed, none closed without an owner),
// and legalNext checks a whole transition: the one edge that changed, the boxes that
// closing it did and did not win, and the turn that follows from that. A state that
// claims a box it did not close, or keeps a turn it did not earn, is refused by the
// same path that refuses an illegal move in the other two games.

export const ROWS = 4; // boxes down
export const COLS = 4; // boxes across
const H_COUNT = (ROWS + 1) * COLS; // horizontal edges: one row of them above each row of boxes, plus one below
const V_COUNT = ROWS * (COLS + 1); // vertical edges: one column of them left of each column, plus one right
export const EDGES = H_COUNT + V_COUNT; // 40
export const BOXES = ROWS * COLS; // 16
export const TURN_AT = EDGES + BOXES; // the turn character sits after both
const CELLS = TURN_AT + 1; // 57

// "x" opens, so the empty board already says so
export const EMPTY_BOARD = ".".repeat(EDGES) + ".".repeat(BOXES) + "x";

// --- indices ------------------------------------------------------------------
// A horizontal edge is named by the dot-row it runs along (0..ROWS) and the box
// column it spans (0..COLS-1); a vertical one by the box row it spans and the
// dot-column it runs down.
export function hIdx(r, c) {
	return r * COLS + c;
}

export function vIdx(r, c) {
	return H_COUNT + r * (COLS + 1) + c;
}

export function boxIdx(r, c) {
	return EDGES + r * COLS + c;
}

export function isHorizontal(i) {
	return i >= 0 && i < H_COUNT;
}

// --- the dots themselves -------------------------------------------------------
// A move is made by naming the two dots a line runs between, so the lattice needs
// names of its own. This lives here rather than in the renderer because it is the
// game's geometry, not its presentation: which dots are neighbours, and which edge
// joins them, is the same fact whatever is drawing it.
export const DOT_ROWS = ROWS + 1;
export const DOT_COLS = COLS + 1;
export const DOTS = DOT_ROWS * DOT_COLS;

export function dotIdx(r, c) {
	return r * DOT_COLS + c;
}

export function dotRC(i) {
	return [Math.floor(i / DOT_COLS), i % DOT_COLS];
}

// The edge joining two dots, or -1 if they are not neighbours. Diagonals and
// same-dot pairs both fall through to -1, which is what makes "tap two dots" a
// safe way to name a move: only an adjacent pair means anything.
export function edgeBetween(a, b) {
	if (!Number.isInteger(a) || !Number.isInteger(b)) return -1;
	if (a < 0 || b < 0 || a >= DOTS || b >= DOTS || a === b) return -1;
	const [ar, ac] = dotRC(a);
	const [br, bc] = dotRC(b);
	if (ar === br && Math.abs(ac - bc) === 1) return hIdx(ar, Math.min(ac, bc));
	if (ac === bc && Math.abs(ar - br) === 1) return vIdx(Math.min(ar, br), ac);
	return -1;
}

// The dots this one could still be joined to: a neighbour whose edge is undrawn.
// Empty means picking this dot leads nowhere, which is how a renderer knows not to
// offer it.
export function dotTargets(b, i) {
	const out = [];
	if (!isBoard(b)) return out;
	const [r, c] = dotRC(i);
	for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
		const nr = r + dr;
		const nc = c + dc;
		if (nr < 0 || nc < 0 || nr >= DOT_ROWS || nc >= DOT_COLS) continue;
		const j = dotIdx(nr, nc);
		const e = edgeBetween(i, j);
		if (e >= 0 && b[e] === ".") out.push(j);
	}
	return out;
}

// the four edges that would close a box
export function boxEdges(r, c) {
	return [hIdx(r, c), hIdx(r + 1, c), vIdx(r, c), vIdx(r, c + 1)];
}

// the one or two boxes an edge belongs to. An edge on the outside of the grid
// touches one; everything inside touches two.
function edgeBoxes(i) {
	const out = [];
	if (isHorizontal(i)) {
		const r = Math.floor(i / COLS);
		const c = i % COLS;
		if (r < ROWS) out.push([r, c]); // it is this box's top
		if (r > 0) out.push([r - 1, c]); // ...and the one above's bottom
	} else {
		const j = i - H_COUNT;
		const r = Math.floor(j / (COLS + 1));
		const c = j % (COLS + 1);
		if (c < COLS) out.push([r, c]); // this box's left
		if (c > 0) out.push([r, c - 1]); // ...and the one before's right
	}
	return out;
}

function other(mark) {
	return mark === "x" ? "o" : "x";
}

function isBoard(b) {
	return typeof b === "string" && b.length === CELLS;
}

// Every box that is closed by these edges. Read fresh from a board rather than
// tracked, so it says the same thing however the board got into that shape.
function closedBoxes(b) {
	const out = [];
	for (let r = 0; r < ROWS; r++) {
		for (let c = 0; c < COLS; c++) {
			if (boxEdges(r, c).every((e) => b[e] !== ".")) out.push([r, c]);
		}
	}
	return out;
}

// --- the interface -------------------------------------------------------------

// A board somebody could actually be looking at. This cannot tell whether the
// history was legal - that is legalNext's job, move by move - but it can refuse a
// position that is not internally consistent, which is what stops a fabricated
// board from being accepted as an opening state.
export function isReachable(b) {
	if (!isBoard(b)) return false;
	for (let i = 0; i < EDGES; i++) if (!".xo".includes(b[i])) return false;
	for (let i = EDGES; i < TURN_AT; i++) if (!".xo".includes(b[i])) return false;
	if (b[TURN_AT] !== "x" && b[TURN_AT] !== "o") return false;
	// a box is owned if and only if it is closed
	for (let r = 0; r < ROWS; r++) {
		for (let c = 0; c < COLS; c++) {
			const closed = boxEdges(r, c).every((e) => b[e] !== ".");
			const owned = b[boxIdx(r, c)] !== ".";
			if (closed !== owned) return false;
		}
	}
	return true;
}

export function turnOf(b) {
	if (!isBoard(b)) return "";
	if (isOver(b)) return "";
	return b[TURN_AT] === "o" ? "o" : "x";
}

// how many edges have been drawn - what app.js's forward-jump check counts
export function filled(b) {
	if (!isBoard(b)) return 0;
	let n = 0;
	for (let i = 0; i < EDGES; i++) if (b[i] !== ".") n++;
	return n;
}

export function isOver(b) {
	if (!isBoard(b)) return false;
	for (let i = 0; i < EDGES; i++) if (b[i] === ".") return false;
	return true;
}

export function score(b) {
	const out = { x: 0, o: 0 };
	if (!isBoard(b)) return out;
	for (let i = EDGES; i < TURN_AT; i++) {
		if (b[i] === "x") out.x++;
		else if (b[i] === "o") out.o++;
	}
	return out;
}

// Only once every edge is drawn. Being ahead is not winning here - the lead
// changes hands right up to the end, and a chain handed over at the wrong moment
// turns a comfortable score around in one move.
//
// `line` is the winner's boxes, so a renderer can mark them the way the other two
// games mark the line that ended it.
export function winnerOf(b) {
	if (!isOver(b)) return null;
	const s = score(b);
	if (s.x === s.o) return null;
	const mark = s.x > s.o ? "x" : "o";
	const line = [];
	for (let i = EDGES; i < TURN_AT; i++) if (b[i] === mark) line.push(i);
	return { mark, line };
}

// Draw edge `at` for `mark`, returning the board that follows - or "" if that is
// not a move this player can make right now.
//
// The two consequences of a move both live here so that a caller cannot forget
// them: any box the edge closed becomes this player's, and the turn only passes on
// if it closed none.
export function place(b, at, mark) {
	if (!isReachable(b) || isOver(b)) return "";
	if (mark !== "x" && mark !== "o") return "";
	if (turnOf(b) !== mark) return "";
	const i = Number(at);
	if (!Number.isInteger(i) || i < 0 || i >= EDGES) return "";
	if (b[i] !== ".") return "";

	const cells = b.split("");
	cells[i] = mark;
	let closed = 0;
	for (const [r, c] of edgeBoxes(i)) {
		if (!boxEdges(r, c).every((e) => cells[e] !== ".")) continue;
		if (cells[boxIdx(r, c)] !== ".") continue; // already somebody's
		cells[boxIdx(r, c)] = mark;
		closed++;
	}
	// closing a box earns another go - which is the whole game
	cells[TURN_AT] = closed ? mark : other(mark);
	return cells.join("");
}

// Is `next` exactly what one legal move on `prev` produces? Returns the mark that
// moved, or "" - the same answer shape the other two rules modules give.
//
// Written as "recompute and compare" rather than as a list of checks, because the
// list is where this would go wrong: the boxes a move closes, the boxes it does
// not, and whether the turn passes are three facts that have to agree with each
// other, and place() is already the one place that knows how. Anything place could
// not have produced is refused, without having to enumerate the ways.
export function legalNext(prev, next) {
	if (!isReachable(prev) || !isBoard(next)) return "";
	if (isOver(prev)) return "";
	const mark = turnOf(prev);
	if (!mark) return "";
	let at = -1;
	for (let i = 0; i < EDGES; i++) {
		if (prev[i] === next[i]) continue;
		if (at !== -1) return ""; // two edges in one move
		if (prev[i] !== "." || next[i] !== mark) return ""; // overdrawn, or the wrong player's line
		at = i;
	}
	if (at === -1) return ""; // nothing was drawn
	return place(prev, at, mark) === next ? mark : "";
}

// Every edge that could still be drawn, for a renderer deciding what is live.
export function openEdges(b) {
	const out = [];
	if (!isBoard(b)) return out;
	for (let i = 0; i < EDGES; i++) if (b[i] === ".") out.push(i);
	return out;
}
