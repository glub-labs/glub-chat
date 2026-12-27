// Sea battle: the rules and the secrets, and nothing about screens or relays.
//
// --- keeping a fleet secret, and honest ---------------------------------------------
//
// Before the first shot each player promises what is in EVERY square of their own sea:
// one hash per square, of what is there and a random salt. The hashes say nothing about
// the squares - water and ship look alike, and the salt is far too long to guess - but
// they cannot be changed afterwards. When a square is fired at, its owner's client shows
// that square's content and salt, and everybody checks it against the promise. So:
//
//   reading the events    shows only what has already been fired at
//   calling a hit a miss  does not match the promise, and is not taken as an answer
//   moving a ship         likewise
//   placing no fleet      cannot be seen square by square - so when it is over the
//                         winner's whole sea is opened, and a fleet that is not the
//                         proper one has lost
//
// All the salts come from one seed, so opening the whole sea is a matter of showing that.
// A square holds 0 for water or the number of its ship, which is how everybody can tell
// for themselves when a ship has gone down.
//
// As in twenty-one, what is sent is a player's own side so far, which only ever grows.

export const SIZE = 8;
export const CELLS = SIZE * SIZE;
export const FLEET = [4, 3, 3, 2]; // ship 1 is FLEET[0] long, and so on
export const other = (seat) => (seat === "x" ? "o" : "x");
const AFLOAT = FLEET.reduce((a, b) => a + b);

// sha256 of a string as hex, handed over by whoever loads this
let hash = null;
export function useHash(fn) {
	hash = fn;
}

// --- a fleet ----------------------------------------------------------------------------
// ships: [{ at, down }], in the order of FLEET; `at` is the square nearest the top left

export function cellsOf(ship, len) {
	const [row, col] = [Math.floor(ship.at / SIZE), ship.at % SIZE];
	if (ship.at < 0 || (ship.down ? row : col) + len > SIZE) return null;
	return Array.from({ length: len }, (_, i) => ship.at + i * (ship.down ? SIZE : 1));
}

// what each square holds, or null if the ships do not fit
export function valuesOf(ships) {
	const out = Array(CELLS).fill(0);
	for (let i = 0; i < FLEET.length; i++) {
		const cells = cellsOf(ships[i], FLEET[i]);
		if (!cells || cells.some((c) => out[c])) return null;
		for (const c of cells) out[c] = i + 1;
	}
	return out;
}

export function randomFleet(rand = Math.random) {
	for (;;) {
		const ships = FLEET.map(() => ({ at: Math.floor(rand() * CELLS), down: rand() < 0.5 }));
		if (valuesOf(ships)) return ships;
	}
}

// Put ship `i` so that it covers `cell`, keeping as near to where it was tapped as will
// fit. The ships as they then are, or null.
export function moveShip(ships, i, cell, down = ships[i].down) {
	for (let back = 0; back < FLEET[i]; back++) {
		const at = cell - back * (down ? SIZE : 1);
		if (!down && Math.floor(at / SIZE) !== Math.floor(cell / SIZE)) break;
		const next = ships.map((s, n) => (n === i ? { at, down } : s));
		if (at >= 0 && valuesOf(next)) return next;
	}
	return null;
}

export function isFleet(values) {
	return FLEET.every((len, i) => {
		const cells = values.flatMap((v, c) => (v === i + 1 ? [c] : []));
		if (cells.length !== len) return false;
		return [false, true].some((down) => cellsOf({ at: cells[0], down }, len)?.join() === cells.join());
	});
}

// --- one player's side --------------------------------------------------------------------

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"; // a square is one of these
const SHORT = 22; // 16 bytes, written in those
const isText = (v, len) => typeof v === "string" && v.length === len && /^[\w-]*$/.test(v);

// a hash cut to 16 bytes: there are sixty-four of them in every message
function short(text) {
	const hex = hash(text).slice(0, 32);
	const bytes = hex.match(/../g).map((b) => String.fromCharCode(parseInt(b, 16)));
	return btoa(bytes.join("")).replace(/\+/g, "-").replace(/\//g, "_").slice(0, SHORT);
}
const saltOf = (seed, cell) => short(`glubsea|salt|${seed}|${cell}`);
const promiseOf = (at, cell, value, salt) => short(`glubsea|${at.g}|${at.pk}|${cell}|${value}|${salt}`);

// k promises, s squares fired at (as characters), a answers: square -> [value, salt],
// e the seed once it is over, open: what that showed the sea to hold ([] for a false one)
export const emptySide = () => ({ k: "", s: "", a: new Map(), e: "", open: null });

export const promiseAll = (at, seed, values) => values.map((v, c) => promiseOf(at, c, v, saltOf(seed, c))).join("");
export const answer = (seed, values, cell) => [values[cell], saltOf(seed, cell)];
export const shotChar = (cell) => ABC[cell];
export const shotsOf = (side) => [...side.s].map((c) => ABC.indexOf(c));

export function pack(side) {
	return { k: side.k, s: side.s, a: [...side.a].map(([c, [v, salt]]) => ABC[c] + v + salt).join(""), e: side.e };
}

// Take in what a player says their side is; true when something new came of it.
export function merge(side, wire, at) {
	if (!wire || typeof wire !== "object" || !isText(wire.k, CELLS * SHORT) || (side.k && side.k !== wire.k)) return false;
	let news = false;
	if (!side.k) {
		side.k = wire.k;
		news = true;
	}
	const promised = (c) => side.k.slice(c * SHORT, (c + 1) * SHORT);
	const s = wire.s;
	if (typeof s === "string" && s.length > side.s.length && s.length <= CELLS && isText(s, s.length) && s.startsWith(side.s) && new Set(s).size === s.length) {
		side.s = s;
		news = true;
	}
	const one = SHORT + 2;
	if (typeof wire.a === "string" && wire.a.length <= CELLS * one && wire.a.length % one === 0) {
		for (let i = 0; i < wire.a.length; i += one) {
			const cell = ABC.indexOf(wire.a[i]);
			const value = Number(wire.a[i + 1]);
			const salt = wire.a.slice(i + 2, i + one);
			if (cell < 0 || side.a.has(cell) || !(value >= 0 && value <= FLEET.length)) continue;
			if (promiseOf(at, cell, value, salt) !== promised(cell)) continue;
			side.a.set(cell, [value, salt]);
			news = true;
		}
	}
	if (!side.e && typeof wire.e === "string" && /^[0-9a-f]{64}$/.test(wire.e)) {
		side.e = wire.e;
		side.open = openSea(side, at);
		news = true;
	}
	return news;
}

// the whole sea by its seed, or [] when that is not the sea that was promised
function openSea(side, at) {
	const out = [];
	for (let c = 0; c < CELLS; c++) {
		const salt = saltOf(side.e, c);
		const promise = side.k.slice(c * SHORT, (c + 1) * SHORT);
		const value = [0, 1, 2, 3, 4].find((v) => promiseOf(at, c, v, salt) === promise);
		if (value === undefined) return [];
		out.push(value);
	}
	return out;
}

// --- the battle ------------------------------------------------------------------------------
//
// phase  "promise"  somebody has not placed their ships
//        "play"     `turn` is to fire, or a shot is waiting for its answer (`need`)
//        "show"     the fleet is down and the winner's sea is still to be opened
//        "done"     `win` is who has it; `foul` when that is because the other cheated
//
// A hit fires again. Whoever sat down fires first: they have just arrived, and the host
// may have been waiting a while.
export function playSea(sides) {
	const seats = ["x", "o"];
	const damage = { x: FLEET.map(() => 0), o: FLEET.map(() => 0) }; // hits taken, by ship
	const out = { phase: "promise", damage, turn: "", need: [], last: null, win: "", foul: false };
	out.need = seats.filter((s) => !sides[s].k);
	if (out.need.length) return out;
	const shots = { x: shotsOf(sides.x), o: shotsOf(sides.o) };
	const at = { x: 0, o: 0 };
	let turn = "o";
	for (;;) {
		const them = other(turn);
		// every square tried and there was no fleet: there never was one
		if (at[turn] >= CELLS) return { ...out, phase: "done", win: turn, foul: true };
		const cell = shots[turn][at[turn]];
		if (cell === undefined) return { ...out, phase: "play", turn };
		const said = sides[them].a.get(cell);
		if (!said) return { ...out, phase: "play", need: [them], last: { by: turn, cell, value: -1 } };
		at[turn]++;
		const [value] = said;
		const sunk = value > 0 && ++damage[them][value - 1] === FLEET[value - 1];
		out.last = { by: turn, cell, value, sunk };
		if (!value) {
			turn = them;
			continue;
		}
		if (damage[them][value - 1] > FLEET[value - 1]) return { ...out, phase: "done", win: turn, foul: true };
		if (damage[them].reduce((a, b) => a + b) === AFLOAT) break;
	}
	if (!sides[turn].e) return { ...out, phase: "show", need: [turn], win: turn };
	const honest = isFleet(sides[turn].open || []);
	return { ...out, phase: "done", win: honest ? turn : other(turn), foul: !honest };
}
