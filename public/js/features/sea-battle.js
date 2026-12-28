// Sea battle, played on a table in the log.
//
// The rules, and why nobody can see or move a fleet, are in seabattle.js; sitting down,
// the clock and keeping in step are in duel.js. This is placing the ships, taking aim,
// answering shots (which a player's client does by itself) and drawing the two seas.

import { t } from "../i18n/index.js";
import { gameColors, gameWhoHtml } from "./games.js";
import { canSit, clockHtml, createDuel, duelButton, me, movement, mySeat, other, pkOf, sha, shortWho } from "./duel.js";
import { gameSoundOn, gameSoundWanted, playGameSound, setGameSound, wakeGameSound } from "./game-sounds.js";
import { shipSvg } from "./sea-ships.js";
import { CELLS, FLEET, SIZE, answer, emptySide, merge, moveShip, pack, playSea, promiseAll, randomFleet, shotChar, shotsOf, useHash, valuesOf } from "../seabattle.js";

useHash(sha);

const TYPE = "sea";
const FLY_MS = 700; // a shot landing
const SWEEP_MS = 5000; // once round for the radar
const CALL_MS = 1700; // "your turn", across the sea
const FLIGHT_MS = 450; // from the gun to the splash, to the ear
const DIM_MS = 400;
const BEAT_MS = 1400;

const rand = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
const at = (g, seat) => ({ g: g.g, pk: pkOf(g, seat) });

// --- my part ------------------------------------------------------------------------------

function doMyPart(g, seat) {
	if (g.asked) return false;
	const p = playSea(g.sides);
	const side = g.sides[seat];
	if (p.phase === "play" && p.need.includes(seat)) {
		side.a.set(p.last.cell, answer(g.seed, valuesOf(g.ships), p.last.cell));
		return true;
	}
	// over: both seas are opened, the winner's to be checked and the loser's to be seen
	if ((p.phase === "show" || p.phase === "done") && !side.e) return merge(side, { ...pack(side), e: g.seed }, at(g, seat));
	return false;
}

function fire(g) {
	const seat = mySeat(g);
	const p = playSea(g.sides);
	if (!seat || g.asked || g.left || p.turn !== seat || g.aim < 0) return;
	const side = g.sides[seat];
	if (side.s.includes(shotChar(g.aim))) return;
	side.s += shotChar(g.aim);
	g.aim = -1;
	g.since = Date.now();
	duel.settle(g, true);
}

function tap(g, what) {
	const cell = /^c\d+$/.test(what) ? Number(what.slice(1)) : -1;
	if (what === "sound") {
		setGameSound(!gameSoundOn());
		wakeGameSound();
		playGameSound("aim");
		duel.draw(g);
		return;
	}
	if (g.placing) {
		const place = g.placing;
		playGameSound("place");
		if (what === "shuffle") {
			place.ships = randomFleet(rand);
			place.held = -1;
		} else if (cell >= 0) {
			const ship = valuesOf(place.ships)[cell] - 1;
			if (ship >= 0 && ship !== place.held) place.held = ship;
			else if (ship >= 0) place.ships = moveShip(place.ships, ship, cell, !place.ships[ship].down) || place.ships;
			else if (place.held >= 0) place.ships = moveShip(place.ships, place.held, cell) || place.ships;
		}
		duel.draw(g);
	} else if (what === "fire") fire(g);
	else if (cell >= 0 && cell < CELLS && playSea(g.sides).turn === mySeat(g)) {
		// a square is small and a thumb is not: the first tap takes aim, the second fires
		if (g.aim === cell) fire(g);
		else {
			g.aim = cell;
			playGameSound("aim");
			duel.draw(g);
		}
	}
}

// --- telling the player ------------------------------------------------------------------

// What has happened since the last time, as sounds, and when the turn last changed hands.
// Only for the two playing: a battle being watched is silent.
function changed(g, p, { seat, seated, over, winner }) {
	if (!seat || !seated) return;
	const was = g.heard;
	const { last } = p;
	const shot = last ? `${last.by}${last.cell}:${last.value}` : "";
	// a shot in the air is still its owner's turn, so a hit does not announce it again
	const turn = over ? "" : p.turn || was?.turn || "";
	g.heard = { shot, turn, over };
	gameSoundWanted(!over);
	let wait = 0;
	if (was && shot && shot !== was.shot) {
		const mine = last.by === seat;
		if (last.value < 0) {
			if (mine) playGameSound("fire");
			g.firedAt = Date.now();
		} else {
			// an answer can be here before the gun has finished
			wait = mine ? Math.max(0, FLIGHT_MS - (Date.now() - (g.firedAt || 0))) / 1000 : 0;
			playGameSound(!last.value ? "miss" : last.sunk ? "sunk" : mine ? "hit" : "struck", { wait });
			wait += last.sunk ? 1.2 : 0.7;
		}
	}
	if (over && was && !was.over) playGameSound(winner === seat ? "win" : "lose", { wait });
	if (turn && turn !== was?.turn) {
		g.turns = (g.turns || 0) + 1;
		g.callWait = wait * 1000;
		if (turn === seat) {
			playGameSound("turn", { wait, away: true });
			callBack();
		}
	}
}

// a tab in the background says so where it can be seen
let title = "";
function callBack() {
	if (!document.hidden || title) return;
	title = document.title;
	document.title = `● ${t("game.sea_yours")}`;
}
document.addEventListener("visibilitychange", () => {
	if (document.hidden || !title) return;
	document.title = title;
	title = "";
});

// --- drawing --------------------------------------------------------------------------------

// what is known of a sea: all of it when it is mine or has been opened, else what was hit
function known(g, seat, mine) {
	const side = g.sides[seat];
	if (side.open?.length) return side.open;
	if (mine && g.ships) return valuesOf(g.ships);
	const out = Array(CELLS).fill(0);
	for (const [c, [v]] of side.a) out[c] = v;
	return out;
}

// One sea: its squares, with the ships lying under them. A ship is drawn once all of it is
// known - mine always, theirs when it has gone down or their sea has been opened.
function seaHtml(g, seat, { mine = false, values, damage = [], live = false, held = -1, small = false, sweep = false, wait = false, call = "" }) {
	const shots = seat ? shotsOf(g.sides[other(seat)]) : [];
	const hit = new Map(shots.map((c, i) => [c, i]));
	const answers = seat ? g.sides[seat].a : new Map();
	const all = !seat || mine || g.sides[seat].open?.length;
	let cells = "";
	let ships = "";
	for (let c = 0; c < CELLS; c++) {
		const v = values[c];
		const col = c % SIZE;
		let cls = "seaCell";
		if (v && (all || damage[v - 1] === FLEET[v - 1])) {
			cls += " seaShip";
			if (values.indexOf(v) === c) ships += hullHtml(c, v, values[c + SIZE] === v, damage[v - 1] === FLEET[v - 1], held === v - 1);
		}
		let mark = "";
		if (hit.has(c)) {
			const said = answers.get(c);
			const kind = !said ? "seaShot" : said[0] ? "seaHit" : "seaMiss";
			const move = said ? movement(g, `${seat}:${c}`, FLY_MS) : "";
			cls += ` ${kind}${move ? " seaNew" : ""}`;
			mark = `<i${move ? ` style="${move}"` : ""}></i>`;
		}
		if (live && g.aim === c) cls += " seaAim";
		if (small) cells += `<span class="${cls}">${mark}</span>`;
		else {
			const on = !seat || (live && !hit.has(c));
			cells += `<button class="${cls}" type="button" data-game="${TYPE}" data-game-id="${g.g}" data-game-at="c${c}" aria-label="${"ABCDEFGH"[col]}${Math.floor(c / SIZE) + 1}"${on ? "" : " disabled"}>${mark}</button>`;
		}
	}
	const radar = sweep ? `<span class="seaSweep" style="animation-duration:${SWEEP_MS}ms;animation-delay:-${Date.now() % SWEEP_MS}ms"></span>` : "";
	const dim = wait ? movement(g, `dim:${g.turns}`, DIM_MS, 900) : "";
	return `<span class="seaGrid${small ? " seaSmall" : ""}${live ? " seaLive" : ""}${wait ? " seaWait" : ""}${dim ? " seaDimming" : ""}"${dim ? ` style="${dim}"` : ""}>${radar}${ships}${cells}${call}</span>`;
}

function hullHtml(cell, number, down, sunk, held) {
	const pc = (n) => `${(n * 100) / SIZE}%`;
	const len = FLEET[number - 1];
	return (
		`<span class="seaHull${sunk ? " seaSunk" : ""}${held ? " seaHeld" : ""}" style="left:${pc(cell % SIZE)};top:${pc(Math.floor(cell / SIZE))};` +
		`width:${pc(down ? 1 : len)};height:${pc(down ? len : 1)}">${shipSvg(number, down)}</span>`
	);
}

const fleetHtml = (damage) =>
	`<span class="seaFleet">${FLEET.map((len, i) => `<span class="${damage[i] === len ? "down" : ""}">${Array.from({ length: len }, (_, n) => `<i${n < damage[i] ? ' class="on"' : ""}></i>`).join("")}</span>`).join("")}</span>`;

const nameHtml = (g, seat, ink) => `<span class="seaName" style="--ink:${ink || "var(--muted)"}">${pkOf(g, seat) ? gameWhoHtml(pkOf(g, seat)) : t("game.seat_open")}</span>`;

function newsText(g, p, ink) {
	if (p.foul) return t("game.sea_foul", { name: shortWho(pkOf(g, other(p.win)), ink[other(p.win)]) });
	if (!p.last) return t("game.sea_begin");
	const { by, value, sunk } = p.last;
	const name = pkOf(g, by) === me() ? t("game.you") : shortWho(pkOf(g, by), ink[by]);
	return t(value < 0 ? "game.sea_fired" : sunk ? "game.sea_sank" : value ? "game.sea_hit" : "game.sea_miss", { name, ship: sunk ? t(`game.sea_ship_${value}`) : "" });
}

const SPEAKER = `<path d="M3 9v6h4l5 4V5L7 9z" fill="currentColor"/>`;
const soundButton = (g) => {
	const on = gameSoundOn();
	return (
		`<button class="seaSound" type="button" data-game="${TYPE}" data-game-id="${g.g}" data-game-at="sound" aria-pressed="${on}" aria-label="${t("game.sea_sound")}">` +
		`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SPEAKER}<path d="${on ? "M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" : "M16.5 9.5l5 5M21.5 9.5l-5 5"}"/></svg></button>`
	);
};

// Whose turn it is, said so it cannot be missed: filled in when it is yours, an empty frame
// when it is not, and always in the same place.
function bannerHtml(g, p, { seat, over, winner }, ink) {
	const live = !over && p.turn === seat;
	const again = live && p.last?.by === seat;
	let say;
	if (over) say = t(!winner ? "game.duel_empty" : winner === seat ? "game.you_win" : "game.sea_lost");
	else if (live) say = t(again ? "game.sea_again" : "game.sea_yours");
	else if (p.turn) say = t("game.sea_theirs", { name: shortWho(pkOf(g, p.turn), ink[p.turn]) });
	else say = t("game.sea_waiting");
	const won = over && winner === seat;
	return (
		`<span class="seaBanner${live ? " seaYours" : won ? " seaWon" : ""}" style="--beat:-${Date.now() % BEAT_MS}ms">` +
		`<span class="seaSay"><b>${say}</b><span class="seaNews">${newsText(g, p, ink)}</span></span>${soundButton(g)}</span>`
	);
}

function table(g, p, { seat, seated, over, winner }) {
	const ink = gameColors(g);
	const wrap = (html) => `<span class="seaTable${over ? " seaOver" : ""}${seat && seated && !over && p.turn === seat ? " seaGo" : ""}">${html}</span>`;
	const note = (html) => `<span class="t21Mid"><span>${html}</span></span>`;

	if (g.placing) {
		return wrap(
			note(t(g.placing.held < 0 ? "game.sea_place" : "game.sea_move")) +
				seaHtml(g, "", { values: valuesOf(g.placing.ships), held: g.placing.held }) +
				`<span class="duelKeys">${duelButton(g, "shuffle", t("game.sea_shuffle"))}${duelButton(g, "ready", t("game.sea_ready"))}</span>`,
		);
	}
	const turn = seated && !over ? p.turn : "";
	const damage = p.damage;
	if (!seat) {
		// watching, or about to sit down: both seas, side by side
		const one = (s) =>
			`<span class="seaHalf${g.left === s ? " seaOut" : ""}">${nameHtml(g, s, ink[s])}${seaHtml(g, s, { values: known(g, s, false), damage: damage[s], small: true })}${fleetHtml(damage[s])}</span>`;
		return wrap(
			note(seated ? newsText(g, p, ink) : t("game.sea_rules")) +
				`<span class="seaBoth">${one("x")}${one("o")}</span>${clockHtml(g, turn, ink[turn])}` +
				(!seated && canSit(g) ? `<span class="duelKeys">${duelButton(g, "sit", t("game.duel_sit"))}</span>` : ""),
		);
	}
	const them = other(seat);
	const live = turn === seat;
	const calling = live && p.last?.by !== seat ? movement(g, `call:${g.turns}`, CALL_MS, g.callWait) : "";
	return wrap(
		`<span class="seaTop">${nameHtml(g, them, ink[them])}${fleetHtml(damage[them])}</span>` +
			seaHtml(g, them, { values: known(g, them, false), damage: damage[them], live,
				sweep: seated && !over && turn !== them,
				wait: turn === them,
				call: calling ? `<span class="seaCall" style="${calling}">${t("game.sea_yours")}</span>` : "",
			}) +
			// between the seas, not on top: on a short screen the top of the table is out of sight
			(seated ? bannerHtml(g, p, { seat, over, winner }, ink) : note(t("game.sea_rules"))) +
			`<span class="seaMine">${seaHtml(g, seat, { mine: true, values: known(g, seat, true), damage: damage[seat], small: true })}` +
			`<span class="seaSide">${nameHtml(g, seat, ink[seat])}${fleetHtml(damage[seat])}` +
			(over ? "" : duelButton(g, "fire", t(live && g.aim < 0 ? "game.sea_aim" : "game.sea_fire"), live && g.aim >= 0)) +
			`</span></span>${clockHtml(g, turn, ink[turn])}`,
	);
}

// --- the game, as duel.js wants it ---------------------------------------------------------------

const duel = createDuel({
	type: TYPE,
	blank(g) {
		g.sides = { x: emptySide(), o: emptySide() };
		g.ships = null;
		g.aim = -1;
	},
	prepare(g) {
		g.placing = { ships: randomFleet(rand), held: -1 };
	},
	begin(g, seat) {
		g.ships = g.placing.ships;
		g.sides[seat] = { ...emptySide(), k: promiseAll(at(g, seat), g.seed, valuesOf(g.ships)) };
	},
	began: (g, seat) => !!g.sides[seat].k,
	look(g) {
		const p = playSea(g.sides);
		return { ...p, champ: p.phase === "done" ? p.win : "" };
	},
	doMyPart,
	body: (g, seat) => ({ p: pack(g.sides[seat]) }),
	valid: (d) => !!d.p && typeof d.p === "object",
	late: (d) => !!d.p.s || !!d.p.a,
	take: (g, seat, d, from) => merge(g.sides[seat], d.p, { g: g.g, pk: from }),
	forget(g, seat) {
		g.sides[seat] = emptySide();
		g.ships = mySeat(g) ? g.ships : null;
	},
	save: (g) => ({ ships: g.ships, sx: pack(g.sides.x), so: pack(g.sides.o) }),
	load(g, s) {
		g.ships = s.ships;
		merge(g.sides.x, s.sx, at(g, "x"));
		merge(g.sides.o, s.so, at(g, "o"));
	},
	tap,
	touched: wakeGameSound,
	changed,
	busy: () => t("game.sea_waiting"),
	table,
});
