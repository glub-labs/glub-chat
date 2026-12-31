// Conquest: two to four people and a map of the world.
//
// The lands, the rules and the dice nobody can load are in conquest.js; the map itself, which
// is large, in conquest-map.js, fetched when there is a game to draw. This is sitting down,
// keeping everybody's clients in step, the clock, and the two places it is drawn: a small
// table in the log that anybody can follow, and the map over the whole window to play on.
//
// duel.js has two seats all through it, so this does its own seating, but in the same way: a
// message is all of its sender's side of the game, clients repeat themselves while they wait,
// and whoever hears that somebody is behind says theirs again. Every message also carries
// what its sender has heard from the others. Players take nobody's word but the player's own
// for what that player did; it is there for people who come by to watch.
//
// A game against bots (conquest-bots.js) is the same game with every side of it kept here:
// nothing is sent, nobody is waited for, and there is no clock.

import { t } from "../i18n/index.js";
import { onSide } from "../core/side-bus.js";
import { entries } from "../core/state.js";
import { name } from "../core/session.js";
import { clipText, escapeHtml } from "../core/text.js";
import { SIDE_NAME_MAX, gameScopeTo, gameWhoHtml, newGameId, playerColors, sideNames } from "./games.js";
import { gameSoundOn, playGameSound, setGameSound, wakeGameSound } from "./game-sounds.js";
import {
	ANSWER_MS, BEAT_MS, REPEAT_MS, SEND_GAP_MS, TABLE_TTL_MS, addDuel, announceTurn, appendSystem, callHtml, dismissEntry,
	duelButton, isKey, keepTime, listenForTaps, me, newSeed, pushSystem, rerenderEntryEl, sendSide, sha, shortWho,
	sideTarget, signIn, soundButton, stayAtBottom,
} from "./duel.js";
import {
	CHAIN, CONTINENTS, FLAGS, HOLD, LANDS, NEAR, PEACE_FROM, ROUNDS, SEATS_MAX, SEA_ROUTES, chainFor, continentOf,
	canAttack, canMove, emptySide, holds, isPromise, landsOf, letter, merge, oddsOf, pack, play, reach, sizeOf, useHash,
} from "../conquest.js";
import { BOTS, think } from "../conquest-bots.js";

useHash(sha);

const TYPE = "cq2"; // on the wire. "cq" was the first week's, whose moves were simpler
// How long somebody may do nothing. Anything they do, down to a tap on the map, starts it
// again, so it only ever runs out on people who have stopped playing...
const PICK_MS = 30_000;
const TURN_MS = 45_000;
const SHUFFLE_MS = 10_000; // nothing left to attack with: only moving armies about
const LONGEST_MS = 5 * 60_000; // ...or on a turn that has gone on this long all the same
const TAP_MS = 8000; // the others are told of taps, at most this often
const GRACE_MS = 20_000; // and give it this much longer, for word on its way
const NOTHING_LEFT_MS = 1100; // for a turn with nothing left to do in it to be seen ending
const STAND_IN_MS = 5000; // for a witness to answer before the next one does it
const GIVE_UP_MS = 75_000; // past the end of a turn with nobody heard from at all
const CALL_AGAIN_MS = 20_000; // an open table says so again, for people arriving
const TABLES_MAX = 3;

const tables = new Map(); // id -> table
let open = null; // the table on the big map
let map = null; // conquest-map.js, once it is here

// --- a table ------------------------------------------------------------------------------------

function newTable(id, x, scope) {
	return {
		type: TYPE, g: id, x, scope,
		roster: [], // seat -> pubkey; the host's to say, and settled once it has begun
		sides: [], // seat -> side
		go: false, // begun
		asked: 0, seed: "", chain: null,
		got: new Set(), // host: who is known to have heard that it has begun
		sentAt: 0, sendTimer: 0, repeats: 0, heardAt: Date.now(),
		clock: { turn: "", pos: -1, at: Date.now(), began: Date.now() },
		taps: { turn: "", n: 0, at: 0 }, ending: 0,
		rollKey: "", rollAt: 0, idle: 0, auto: false,
		left: false, // everybody else has gone quiet
		bots: 0, choosing: false, chains: null, botTimer: 0, // a game on this device alone: how many of them
		st: null, // where the game is (conquest.js, play)
		seen: -1, view: null, anim: null, animTimer: 0, // how much of its log has been shown
		ui: blankUi(), entry: null, drawnAt: 0, bumpKey: "",
	};
}
const blankUi = () => ({ sel: null, to: null, count: 0, cc: "", put: [] });

const seatOf = (g, pk = me()) => g.roster.indexOf(pk);
const mySeat = (g) => (g.seed && !g.asked ? seatOf(g) : -1);
// against bots it is over when I am: nobody has to sit and watch them finish
const beatenBy = (g) => (g.bots && g.st ? (g.st.log.find((e) => e.t === "battle" && e.beaten === mySeat(g))?.seat ?? -1) : -1);
const isOver = (g) => g.left || g.st?.phase === "over" || beatenBy(g) >= 0;
const winnerOf = (g) => (g.left ? mySeat(g) : beatenBy(g) >= 0 ? beatenBy(g) : g.st.winner);
const stillIn = (g, seat) => seat >= 0 && !!g.st?.alive[seat];
const domain = (g, pk) => ({ g: g.g, pk });

function remember(g) {
	tables.set(g.g, g);
	while (tables.size > TABLES_MAX) {
		const dead = [...tables.values()].find((x) => x !== g && x !== open && mySeat(x) < 0) || tables.values().next().value;
		tables.delete(dead.g);
		clearTimeout(dead.sendTimer);
		clearTimeout(dead.animTimer);
		clearTimeout(dead.botTimer);
		clearTimeout(dead.tape?.timer);
		if (open === dead) closeMap();
		takeDown(dead);
	}
}

const setChain = (g) => (g.chain = chainFor(domain(g, me()), g.seed));

// after anything has changed
function settle(g, mustSend = false) {
	if (tables.get(g.g) !== g) return;
	if (g.go) {
		g.st = play(g.g, g.sides);
		if (g.bots) rollHere(g);
		else if (testify(g)) {
			mustSend = true;
			g.st = play(g.g, g.sides);
		}
		wind(g);
	}
	if (mustSend) {
		g.repeats = 0;
		send(g);
	}
	keep(g);
	follow(g);
	draw(g);
	keepTime();
}

// my secret for somebody else's roll, if I am the one to ask
function testify(g) {
	const { st } = g;
	const seat = mySeat(g);
	if (st.phase !== "roll") return false;
	const key = `${st.need}`;
	if (g.rollKey !== key) {
		g.rollKey = key;
		g.rollAt = Date.now();
	}
	const place = st.from.indexOf(seat);
	if (seat < 0 || place < 0 || g.sides[seat].links.length >= st.need) return false;
	if (Date.now() - g.rollAt < place * STAND_IN_MS) return false;
	show(g, st.need);
	return true;
}
const show = (g, n) => (g.sides[mySeat(g)].links = g.chain.slice(1, n + 1));

// ...and everybody's, when everybody is here
function rollHere(g) {
	while (g.st.phase === "roll") {
		const [seat] = g.st.from;
		g.sides[seat].links = g.chains[seat].slice(1, g.st.need + 1);
		g.st = play(g.g, g.sides);
	}
}

// something I do, in the letters of conquest.js; or a bot does
function act(g, deed, seat = mySeat(g)) {
	const { st } = g;
	if (seat < 0 || isOver(g) || st.seat !== seat || st.phase === "roll") return;
	const side = g.sides[seat];
	side.a.push(`${st.last ?? "-"}${deed}`);
	// what may need a roll goes with my half of it. Harmless when it turns out not to
	const ends = deed === "e" || deed[0] === "m";
	if ((deed[0] === "a" || (ends && st.round >= PEACE_FROM)) && st.e < CHAIN) {
		side.links = (g.bots ? g.chains[seat] : g.chain).slice(1, Math.max(side.links.length, st.e + 1) + 1);
	}
	if (!g.auto) g.idle = 0;
	if (seat === mySeat(g)) g.ui = blankUi();
	settle(g, true);
}

// --- sending ----------------------------------------------------------------------------------------

function send(g) {
	if (g.sendTimer || g.bots) return;
	const wait = g.sentAt + SEND_GAP_MS - Date.now();
	// at once if it can be: a tab in the background may wait a minute for a timer
	if (wait <= 0) say(g);
	else g.sendTimer = setTimeout(() => ((g.sendTimer = 0), say(g)), wait);
}

function say(g) {
	if (!g.seed || g.bots || tables.get(g.g) !== g) return;
	g.sentAt = Date.now();
	const seat = seatOf(g);
	const d = { g: g.g, x: g.x, n: name };
	if (!g.go) {
		d.k = g.chain[0];
		if (g.x === me()) d.r = g.roster.map((pk, i) => [pk, g.sides[i].k]);
	} else {
		d.go = 1;
		d.r = g.roster.map((pk, i) => [pk, g.sides[i].k]);
		Object.assign(d, pack(g.sides[seat]));
		d.h = g.sides.map(sizeOf);
		if (g.taps.turn === turnKey(g)) d.w = [g.taps.turn, g.taps.n];
		d.s = g.sides.map((side, i) => (i === seat ? 0 : pack(side)));
		if (JSON.stringify(d).length > 6500) delete d.s;
	}
	sendSide(TYPE, d, gameScopeTo(g.scope));
}

function repeat(g) {
	if (Date.now() - g.sentAt < REPEAT_MS[Math.min(g.repeats, REPEAT_MS.length - 1)]) return;
	g.repeats++;
	send(g);
}

// --- hearing the others -----------------------------------------------------------------------------

function rosterIn(d) {
	const r = Array.isArray(d.r) ? d.r : [];
	const good = r.length >= 1 && r.length <= SEATS_MAX && r.every((p) => Array.isArray(p) && isKey(p[0]) && isPromise(p[1])) && r[0][0] === d.x;
	return good && new Set(r.map((p) => p[0])).size === r.length ? r : null;
}

function apply(d, meta) {
	const from = String(meta.pubkey || "").toLowerCase();
	if (meta.mine || from === me()) return;
	const id = typeof d.g === "string" && /^[0-9a-f]{4,16}$/.test(d.g) ? d.g : "";
	if (!id || !isKey(d.x)) return;
	const at = Number(meta.createdAt);
	if (at > 0 && Date.now() / 1000 - at > TABLE_TTL_MS / 1000) return;
	if (typeof d.n === "string" && d.n.trim()) sideNames.set(from, clipText(d.n.trim(), SIDE_NAME_MAX));

	// the host has gone to play against bots instead
	if (d.off) {
		const gone = tables.get(id);
		if (from === d.x && gone && !gone.go) callOff(gone);
		return;
	}
	if (tables.get(id)?.bots) {
		if (isPromise(d.k)) withdraw(tables.get(id));
		return;
	}

	const roster = rosterIn(d);
	let news = !tables.has(id);
	let answer = false;
	let g = tables.get(id) || revive(id);
	if (!g) {
		// first heard of from the host, or from somebody in a game that is under way; and a
		// game of mine that this tab knows nothing about is one it cannot play
		if (!roster || (from !== d.x && !(d.go && roster.some((p) => p[0] === from)))) return;
		g = newTable(id, d.x, meta.scope || null);
	}
	if (d.x !== g.x) return;

	// who is playing: the host's word, until it has begun
	const theirs = from === g.x || (!g.seed && d.go && !g.roster.length);
	if (roster && theirs && !g.go) {
		const was = g.roster.join();
		g.sides = roster.map(([pk, k]) => {
			const have = g.sides[g.roster.indexOf(pk)];
			return have && have.k === k ? have : emptySide(k);
		});
		g.roster = roster.map((p) => p[0]);
		if (g.roster.join() !== was) news = true;
		if (g.asked && seatOf(g) >= 0) {
			g.asked = 0;
			news = true;
		}
		if (d.go && g.roster.length > 1) {
			g.go = news = answer = true;
			if (g.asked) {
				g.asked = 0;
				g.seed = "";
				appendSystem(t("game.cq_full"));
			}
			if (mySeat(g) >= 0) openMap(g);
		}
	}
	if (g.x === me() && !d.go && isPromise(d.k)) {
		if (seatOf(g, from) < 0 && !g.go && g.roster.length < SEATS_MAX) {
			g.roster.push(from);
			g.sides.push(emptySide(d.k));
			news = true;
		}
		answer = true; // they are still asking, so they have not heard
	}
	if (!g.go) {
		if (!tables.has(id)) remember(g);
		if (news) settle(g, answer && !!g.seed);
		else if (answer) send(g);
		return;
	}

	const seat = seatOf(g, from);
	if (seat < 0) {
		if (answer) send(g);
		return;
	}
	g.heardAt = Date.now();
	const mine = mySeat(g);
	if (d.go) {
		g.got.add(from);
		const side = g.sides[seat];
		if (side.hearsay) g.sides[seat] = emptySide(side.k); // what they say themselves goes over what was said of them
		if (merge(g.sides[seat], d, domain(g, from))) news = true;
		else if (side.hearsay) g.sides[seat] = side;
		if (mine < 0 && Array.isArray(d.s)) {
			g.sides.forEach((s, i) => {
				if (i === seat || !d.s[i] || (sizeOf(s) && !s.hearsay)) return;
				if (merge(s, d.s[i], domain(g, g.roster[i]))) news = s.hearsay = true;
			});
		}
		// still there, and thinking
		if (Array.isArray(d.w) && d.w[0] === turnKey(g) && g.st.seat === seat && d.w[1] > (g.taps.turn === d.w[0] ? g.taps.n : 0)) {
			g.taps = { turn: d.w[0], n: Number(d.w[1]) || 0, at: 0 };
			g.clock.at = Date.now();
			if (!news) draw(g);
		}
		// they have not heard all of mine
		if (mine >= 0 && Array.isArray(d.h) && !(d.h[mine] >= sizeOf(g.sides[mine]))) answer = true;
	}
	if (g.left && news) g.left = false;
	if (!tables.has(id)) remember(g);
	if (news) settle(g, answer && mine >= 0);
	else if (answer && mine >= 0) send(g);
}
onSide(TYPE, apply);

// --- time ----------------------------------------------------------------------------------------------
// Everybody keeps their own clock. When yours runs out your own client finishes the turn for
// you; if it does not (a closed tab), the others agree between them that you have gone, and
// play on. Two turns run out in a row is gone as well.

// (Against bots there is all the time in the world.)
function wind(g) {
	const { st } = g;
	const turn = turnKey(g);
	const now = Date.now();
	if (g.clock.turn !== turn) g.clock = { turn, pos: st.pos, at: now, began: now };
	else if (g.clock.pos !== st.pos) Object.assign(g.clock, { pos: st.pos, at: now });
}
const turnKey = (g) => `${g.st?.seat}|${g.st?.round}|${g.st?.turn}`;
const anyAttack = (g) => LANDS.some((_, land) => canAttack(g.st, land));
const shuffling = (g) => g.st.phase === "act" && !anyAttack(g);
const allowed = (g) => Math.min(shuffling(g) ? SHUFFLE_MS : g.st.round ? TURN_MS : PICK_MS, Math.max(0, g.clock.began + LONGEST_MS - g.clock.at));

// a tap of mine, in my turn
function stillHere(g) {
	const now = Date.now();
	const turn = turnKey(g);
	g.clock.at = now;
	if (g.taps.turn !== turn) g.taps = { turn, n: 0, at: 0 };
	if (now - g.taps.at < TAP_MS) return;
	g.taps.at = now;
	g.taps.n++;
	send(g);
}

// nothing to attack with and nothing to move: no reason to have to say so
const nothingLeft = (g) => g.st.phase === "act" && !LANDS.some((_, land) => canAttack(g.st, land) || canMove(g.st, land));
function endIfDone(g) {
	if (!canAct(g) || !nothingLeft(g) || g.ending) return;
	const { pos } = g.st;
	g.ending = setTimeout(() => {
		g.ending = 0;
		if (tables.get(g.g) !== g || g.st.pos !== pos || !canAct(g)) return;
		g.auto = true; // not a sign that anybody is there
		act(g, "e");
		g.auto = false;
	}, NOTHING_LEFT_MS);
}

let lastSecond = 0; // when the clock last ticked
function second() {
	const now = Date.now();
	const slept = lastSecond && now - lastSecond > 5000 ? now - lastSecond : 0;
	lastSecond = now;
	let live = false;
	for (const g of tables.values()) {
		if (!g.go) {
			live = lobbySecond(g, now) || live;
			continue;
		}
		if (isOver(g)) continue;
		if (g.bots) {
			// keep it in the log, but not for ever after somebody has walked away from it
			const about = now - g.clock.at < 30 * 60_000;
			live ||= about;
			if (about && now - g.drawnAt > TABLE_TTL_MS / 2) draw(g, true);
			continue;
		}
		live = true;
		const { st } = g;
		const seat = mySeat(g);
		const mine = seat >= 0 && st.seat === seat;
		// this device was asleep: nobody else is late for that
		if (slept && !mine) {
			g.clock.at += slept;
			g.clock.began += slept;
			g.rollAt += slept;
			g.heardAt = now;
		}
		if (st.phase === "roll") {
			if (stillIn(g, seat) && st.from.includes(seat)) settle(g); // it may be for me to stand in
			else if (stillIn(g, seat) && now - g.rollAt > TURN_MS) vote(g, st.from[0]);
		}
		const spent = now - g.clock.at;
		if (mine && st.phase !== "roll" && spent > allowed(g)) finishFor(g);
		else if (stillIn(g, seat) && !mine && st.phase !== "roll" && spent > allowed(g) + GRACE_MS) vote(g, st.seat);
		if (seat >= 0 && (!mine || st.phase === "roll")) repeat(g);
		else if (g.x === me() && g.got.size < g.roster.length - 1) repeat(g);
		if (spent > allowed(g) + GIVE_UP_MS && now - g.heardAt > GIVE_UP_MS) {
			g.left = true;
			settle(g);
		} else if (now - g.drawnAt > TABLE_TTL_MS / 2) draw(g, true);
	}
	if (!live) lastSecond = 0; // the clock may stop here, and that is not sleep
	return live;
}

function lobbySecond(g, now) {
	if (g.asked) {
		if (now - g.asked > ANSWER_MS) {
			g.asked = 0;
			g.seed = "";
			appendSystem(t("game.duel_nohost"));
			draw(g);
		} else repeat(g);
		return true;
	}
	if (g.x !== me() || !g.seed || now - g.drawnAt > TABLE_TTL_MS) return false;
	if (now - g.sentAt > CALL_AGAIN_MS && g.roster.length < SEATS_MAX) send(g);
	return true;
}

function vote(g, about) {
	const side = g.sides[mySeat(g)];
	const word = `${about}.${g.st.pos}`;
	if (side.v.includes(word)) return;
	side.v.push(word);
	settle(g, true);
}

// time is up: something sensible, and on to the next
function finishFor(g) {
	const { st } = g;
	const seat = mySeat(g);
	g.auto = true;
	if (st.phase === "pick") {
		const free = landsOf(st.own, -1);
		const land = free[Math.floor(Math.random() * free.length)];
		act(g, `p${letter(land)}${st.flags[seat] || FLAGS[land][0]}`);
	} else {
		if (st.phase === "place") {
			if (++g.idle > 1) act(g, "q");
			else {
				const danger = (land) => NEAR[land].reduce((sum, x) => sum + (st.own[x] === seat ? 0 : st.n[x]), 0) - st.n[land];
				act(g, `r${letter(landsOf(st.own, seat).reduce((a, b) => (danger(b) > danger(a) ? b : a)))}${st.add.toString(36)}`);
			}
		}
		if (g.st.phase === "act" && g.st.seat === seat) act(g, "e");
	}
	g.auto = false;
}

// --- a reload in the middle of it --------------------------------------------------------------------------

const keepKey = (id) => `glub_${TYPE}_${id}`;

function keep(g) {
	if (!g.seed) return;
	try {
		if (isOver(g)) sessionStorage.removeItem(keepKey(g.g));
		else {
			const { x, scope, seed, asked, roster, go, bots } = g;
			sessionStorage.setItem(keepKey(g.g), JSON.stringify({ x, scope, seed, asked, roster, go, bots, away: open !== g, names: roster.map((pk) => sideNames.get(pk) || ""), sides: g.sides.map((s) => ({ k: s.k, ...pack(s) })) }));
		}
	} catch {}
}

function revive(id) {
	try {
		const s = JSON.parse(sessionStorage.getItem(keepKey(id)) || "null");
		if (!s || !s.seed || (!s.asked && !s.roster.includes(me()))) return null;
		s.roster.forEach((pk, i) => s.names?.[i] && !sideNames.has(pk) && sideNames.set(pk, s.names[i]));
		signIn();
		const g = newTable(id, s.x, s.scope);
		Object.assign(g, { seed: s.seed, asked: s.asked, roster: s.roster, go: s.go, bots: s.bots || 0 });
		setChain(g);
		g.sides = s.sides.map((wire, i) => {
			const side = emptySide(wire.k);
			merge(side, wire, domain(g, s.roster[i]));
			return side;
		});
		if (g.bots) g.chains = chainsHere(g);
		else if (g.go) setTimeout(() => tables.get(id) === g && !isOver(g) && openMap(g), 0);
		return g;
	} catch {
		return null;
	}
}

// --- sitting down --------------------------------------------------------------------------------------------

function start() {
	wakeGameSound();
	const scope = sideTarget(null);
	if (!scope) {
		appendSystem(t("game.nowhere"));
		return;
	}
	signIn();
	const g = newTable(newGameId(), me(), scope);
	g.seed = newSeed();
	setChain(g);
	g.roster = [me()];
	g.sides = [emptySide(g.chain[0])];
	remember(g);
	settle(g, true);
}

function join(g) {
	if (g.go || g.seed || seatOf(g) >= 0 || g.roster.length >= SEATS_MAX) return;
	signIn();
	g.seed = newSeed();
	setChain(g);
	g.asked = Date.now();
	settle(g, true);
}

function begin(g) {
	if (g.x !== me() || !g.seed || g.go || g.roster.length < 2) return;
	g.go = true;
	g.heardAt = Date.now();
	settle(g, true);
	openMap(g);
}

// --- against bots ----------------------------------------------------------------------------------------------

const botAt = (g, seat) => BOTS.find((b) => b.name === sideNames.get(g.roster[seat])) || BOTS[0];
const chainsHere = (g) => g.roster.map((pk) => (pk === me() ? g.chain : chainFor(domain(g, pk), sha(`${g.seed}|${pk}`))));
const shuffled = (list) => list.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

// the table I had open is not open to anybody any more
const withdraw = (g) => sendSide(TYPE, { g: g.g, x: g.x, n: name, off: 1 }, gameScopeTo(g.scope));
function callOff(g) {
	if (g.asked) appendSystem(t("game.duel_nohost"));
	clearTimeout(g.sendTimer);
	tables.delete(g.g);
	takeDown(g);
}

function beginBots(g, bots) {
	if (g.x !== me() || !g.seed || g.go || g.roster.length > 1) return;
	clearTimeout(g.sendTimer);
	g.sendTimer = 0;
	withdraw(g);
	deal(g, bots);
}
function deal(g, bots) {
	const names = shuffled(BOTS).slice(0, bots).map((b) => b.name);
	// a key each, for a color and a name to hang on. Nobody has the other half of it
	const keys = names.map((botName) => {
		const pk = newSeed();
		sideNames.set(pk, botName);
		return pk;
	});
	g.roster = shuffled([me(), ...keys]);
	g.bots = bots;
	g.chains = chainsHere(g);
	g.sides = g.chains.map((chain) => emptySide(chain[0]));
	g.go = true;
	openMap(g);
	settle(g);
}
function again(old) {
	if (!old.bots || !isOver(old)) return;
	const g = newTable(newGameId(), me(), old.scope);
	g.seed = newSeed();
	setChain(g);
	callOff(old);
	remember(g);
	deal(g, old.bots);
}

const BOT_MS = { pick: 350, place: 450, act: 350 }; // to be seen to think
const botsTurn = (g) => g.bots > 0 && g.go && !isOver(g) && g.st.seat !== mySeat(g);
function botsMove(g) {
	if (!botsTurn(g) || g.botTimer) return;
	g.botTimer = setTimeout(() => {
		g.botTimer = 0;
		if (tables.get(g.g) !== g || !botsTurn(g) || !caughtUp(g)) return;
		act(g, think(g.st, botAt(g, g.st.seat)), g.st.seat);
	}, BOT_MS[g.st.phase]);
}

// straight on to my next turn, for who does not care to watch
function skip(g) {
	clearTimeout(g.animTimer);
	clearTimeout(g.botTimer);
	g.anim = null;
	g.botTimer = 0;
	const { round } = g.st;
	g.hurry = true;
	while (botsTurn(g) && g.st.round <= round + 1) act(g, think(g.st, botAt(g, g.st.seat)), g.st.seat);
	g.hurry = false;
	g.toldTurn = ""; // it is my turn anew
	g.seen = g.st.log.length;
	g.view = g.st.log[g.seen - 1];
	if (isOver(g)) playGameSound(winnerOf(g) === mySeat(g) ? "win" : "lose");
	settle(g);
}

// Nobody will send word of a game that is only here, so after a reload it is looked for.
function resume() {
	try {
		for (const key of Object.keys(sessionStorage)) {
			const id = key.startsWith(keepKey("")) ? key.slice(keepKey("").length) : "";
			const s = id && !tables.has(id) ? JSON.parse(sessionStorage.getItem(key)) : null;
			if (!s?.bots) continue;
			const g = revive(id);
			if (!g) continue;
			remember(g);
			settle(g);
			if (!s.away) openMap(g);
		}
	} catch {}
}

function tap(id, what) {
	const g = tables.get(id);
	if (!g) return;
	if (what === "sound") setGameSound(!gameSoundOn());
	wakeGameSound();
	const { ui, st } = g;
	if (what === "sound") {
		playGameSound("aim");
		draw(g);
	} else if (what === "join") join(g);
	else if (what === "start") begin(g);
	else if (what === "bots") {
		g.choosing = !g.choosing;
		draw(g);
	} else if (/^bots[1-3]$/.test(what)) beginBots(g, Number(what[4]));
	else if (what === "again") again(g);
	else if (what === "replay") replay(g);
	else if (what === "stop") stopTape(g);
	else if (what === "skip") {
		if (botsTurn(g)) skip(g);
	}
	else if (what === "view") openMap(g);
	else if (what === "close") closeMap();
	else if (!canAct(g)) return;
	else if (what.startsWith("flag-")) {
		stillHere(g);
		ui.cc = what.slice(5);
		paint(g);
	} else if (what === "claim") {
		if (st.phase === "pick" && ui.sel !== null) act(g, `p${letter(ui.sel)}${st.flags[mySeat(g)] || ui.cc}`);
	} else if (what === "undo") {
		stillHere(g);
		ui.put.pop();
		paint(g);
	} else if (what === "rest") {
		stillHere(g);
		while (ui.put.length && ui.put.length < st.add) ui.put.push(ui.put[ui.put.length - 1]);
		playGameSound("place");
		paint(g);
	} else if (what === "done") {
		if (st.phase !== "place" || ui.put.length !== st.add) return;
		const count = new Map();
		for (const land of ui.put) count.set(land, (count.get(land) || 0) + 1);
		act(g, `r${[...count].map(([land, n]) => letter(land) + n.toString(36)).join("")}`);
	} else if (what === "attack" || what === "move") {
		if (st.phase === "act" && ui.to !== null) act(g, `${what[0]}${letter(ui.sel)}${letter(ui.to)}${ui.count.toString(36)}`);
	} else if (what === "less" || what === "more") {
		if (ui.to === null) return;
		stillHere(g);
		ui.count = Math.max(1, Math.min(st.n[ui.sel] - 1, ui.count + (what === "more" ? 1 : -1)));
		paint(g);
	} else if (what === "end") {
		if (st.phase === "act") act(g, "e");
	}
}

// --- what has happened, shown one thing after another --------------------------------------------------------
// Messages can bring a whole turn at once, and the players want to see each battle. So the
// board drawn is not the game's own but `view`, which is walked through the log at a pace
// people can follow. Nobody is asked for a move before their view has caught up.

const SHOW_MS = { pick: 450, place: 600, move: 700, left: 900, claim: 600, turn: 0, over: 0 };
const BACKLOG_MAX = 8; // further behind than that, it skips to where things are
const ROLL_MS = 1500; // a battle's rolls, however many there were
const LAND_MS = 900; // ...and a look at how it ended

const caughtUp = (g) => !g.anim && g.seen === g.st.log.length;
const canAct = (g) => g.go && !isOver(g) && mySeat(g) >= 0 && g.st.seat === mySeat(g) && g.st.phase !== "roll" && caughtUp(g);

// battles between bots go by quicker than my own
const quick = (g, e) => g.bots > 0 && e.seat !== mySeat(g) && e.def !== mySeat(g);
const rollMs = (g, e) => (quick(g, e) ? 700 : ROLL_MS);
const landMs = (g, e) => (quick(g, e) ? 450 : LAND_MS);

function follow(g) {
	if (!g.go || g.hurry || g.tape) return;
	const { log } = g.st;
	const skip = g.seen < 0 ? log.length > 1 : log.length - g.seen > BACKLOG_MAX || log.length < g.seen;
	if (skip) {
		clearTimeout(g.animTimer);
		g.anim = null;
		g.seen = log.length;
		g.view = log[log.length - 1];
	}
	if (g.seen < 0) g.seen = 0;
	if (!g.view) g.view = { own: Array(LANDS.length).fill(-1), n: Array(LANDS.length).fill(2), alive: g.st.alive };
	while (!g.anim && g.seen < log.length) {
		const e = log[g.seen++];
		// what I put down myself I have already seen, and may be on to the next thing
		const mine = e.seat === mySeat(g) && (e.t === "pick" || e.t === "place");
		const ms = e.t === "battle" ? rollMs(g, e) + landMs(g, e) : mine ? 0 : SHOW_MS[e.t];
		sounds(g, e);
		if (e.t !== "battle") g.view = e;
		if (!ms) continue;
		g.anim = { e, at: Date.now(), ms, before: g.view };
		step(g);
	}
	if (!g.anim && !isOver(g)) {
		yourTurn(g);
		endIfDone(g);
		botsMove(g);
	}
}

// one frame of whatever is moving
function step(g) {
	clearTimeout(g.animTimer);
	const { e, at, ms } = g.anim;
	const spent = Date.now() - at;
	const rolling = rollMs(g, e);
	if (e.t === "battle" && spent >= rolling && g.view !== e) {
		g.view = e;
		if (mySeat(g) >= 0) playGameSound(e.won ? "seize" : "repel");
		if (g.bots && e.beaten >= 0 && e.beaten === mySeat(g)) playGameSound("lose", { wait: 0.6 });
		draw(g);
	}
	if (spent >= ms) {
		g.anim = null;
		follow(g);
		draw(g);
		return;
	}
	if (e.t === "battle" && open === g) paint(g);
	const until = e.t !== "battle" ? ms : spent < rolling ? Math.min(rolling, spent + 100) : ms;
	g.animTimer = setTimeout(() => step(g), Math.max(16, until - spent));
}

// --- the whole game over again, in a few seconds ----------------------------------------------------------
// Every board there was is in its log. For whoever played and whoever watched alike.

const TAPE_MS = 14_000;
const FRAME_MS = [45, 420]; // however short or long the game was
const CHANGES = new Set(["pick", "place", "battle", "move", "left"]);

function replay(g) {
	if (!isOver(g) || g.tape || !g.st) return;
	const frames = g.st.log.flatMap((e, i) => (CHANGES.has(e.t) ? [i] : []));
	if (!frames.length) return;
	clearTimeout(g.animTimer);
	g.anim = null;
	g.ui = blankUi();
	g.tape = { frames, i: -1, ms: Math.max(FRAME_MS[0], Math.min(FRAME_MS[1], TAPE_MS / frames.length)), timer: 0, from: 0 };
	openMap(g);
	g.tape.from = Date.now();
	wound(g);
}
function wound(g) {
	const { tape } = g;
	// by the clock and not by the frame, so a slow phone skips some instead of dragging
	const i = Math.floor((Date.now() - tape.from) / tape.ms);
	if (i >= tape.frames.length) return stopTape(g);
	if (i !== tape.i) {
		tape.i = i;
		g.seen = tape.frames[i] + 1;
		g.view = g.st.log[tape.frames[i]];
		paint(g);
	}
	tape.timer = setTimeout(() => wound(g), Math.max(16, tape.from + (i + 1) * tape.ms - Date.now()));
}
function stopTape(g) {
	if (!g.tape) return;
	clearTimeout(g.tape.timer);
	g.tape = null;
	g.seen = g.st.log.length;
	g.view = g.st.log[g.seen - 1];
	draw(g);
}
const tapeRound = (g) => g.st.log.slice(0, g.seen).reduce((round, e) => e.round || round, 0);

// how much of the world is whose
function shareHtml(g, inks) {
	const { own } = g.view;
	const parts = g.roster.map((_, seat) => [landsOf(own, seat).length, inks[seat]]);
	return `<span class="cqShare">${parts.map(([n, ink]) => `<i style="flex-grow:${n};background:${ink}"></i>`).join("")}<i style="flex-grow:${landsOf(own, -1).length}"></i></span>`;
}

function sounds(g, e) {
	const seat = mySeat(g);
	if (seat < 0) return; // a game being watched is silent
	if (e.t === "battle") playGameSound("dice");
	else if (e.t === "pick" || e.t === "place") playGameSound("place");
	else if (e.t === "move") playGameSound("march");
	else if (e.t === "left") playGameSound("gave");
	else if (e.t === "over") {
		const peace = e.how === "peace";
		if (peace) playGameSound("peace");
		playGameSound(e.seat === seat ? "win" : "lose", { wait: peace ? 1.6 : 0.3 });
	}
}

function yourTurn(g) {
	const { st } = g;
	const seat = mySeat(g);
	if (seat < 0 || st.phase === "roll") return;
	announceTurn(g, `s${st.seat}`, `s${seat}`, false);
}

// --- drawing: the parts ------------------------------------------------------------------------------------------

const roundHtml = (g, n) => (n ? t("game.cq_round", { n, of: ROUNDS }) : t("game.cq_claiming"));
const flagOf = (cc) => (cc ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "");
// Its name, from the browser's own list, but for the few that are too long for a player's
// box or say more than the name.
const SHORT_NAMES = { ae: "uae", ba: "bosnia", cd: "dr congo", cf: "central africa", cg: "congo", mm: "myanmar", ps: "palestine" };
let regions = null;
function countryName(cc) {
	if (!cc) return "";
	try {
		regions ||= new Intl.DisplayNames(["en"], { type: "region" });
		return SHORT_NAMES[cc] || regions.of(cc.toUpperCase()).toLowerCase();
	} catch {
		return "";
	}
}
const inksOf = (g) => playerColors(g.roster);
const nameOf = (g, seat, inks) => (seat === mySeat(g) ? `<span style="color:${inks[seat]}">${t("game.you")}</span>` : shortWho(g.roster[seat], inks[seat]));

let fetching = null;
function needMap() {
	if (map || fetching) return;
	fetching = import("../conquest-map.js")
		.then((m) => {
			map = m;
			// every map on the page is drawn out of this one
			const NS = "http://www.w3.org/2000/svg";
			const svg = document.createElementNS(NS, "svg");
			svg.setAttribute("class", "cqDefs");
			svg.setAttribute("aria-hidden", "true");
			svg.innerHTML = `<defs>${m.OUTLINES.map((d, i) => `<path id="cqL${i}" vector-effect="non-scaling-stroke" d="${d}"/><path id="cqB${i}" vector-effect="non-scaling-stroke" d="${m.BORDERS[i]}"/>`).join("")}</defs>`;
			document.body.append(svg);
			for (const g of tables.values()) draw(g);
		})
		.catch(() => {
			fetching = null; // the next redraw asks again
		});
}

const curve = (a, b, lift) => {
	const [x, y] = map.SPOTS[a];
	const [u, v] = map.SPOTS[b];
	return `M${x} ${y}Q${(x + u) / 2} ${(y + v) / 2 - lift} ${u} ${v}`;
};

let grid = "";
function gridHtml() {
	if (grid) return grid;
	let d = "";
	for (let x = 500; x < map.MAP_W; x += 500) d += `M${x} 0V${map.MAP_H}`;
	for (let y = 500; y < map.MAP_H; y += 500) d += `M0 ${y}H${map.MAP_W}`;
	return (grid = `<path class="cqGrid" d="${d}"/>`);
}

// `marks`: land -> a class for it; `more`: anything over the lands
function mapHtml(g, inks, { marks = {}, more = "", add = {}, big = false } = {}) {
	if (!map) {
		needMap();
		return `<span class="cqMap cqNoMap"></span>`;
	}
	const { own, n } = g.view || { own: Array(LANDS.length).fill(-1), n: [] };
	const ink = (land) => (own[land] < 0 ? "" : ` style="--ink:${inks[own[land]]}"`);
	// what is lit is drawn last, or its neighbors would lie over its edge
	const order = LANDS.map((_, land) => land).sort((a, b) => !!marks[a] - !!marks[b]);
	const lands = order
		.map((land) => `<g class="cqLand${own[land] < 0 ? " cqFree" : ""}${marks[land] ? ` ${marks[land]}` : ""}"${ink(land)}><use href="#cqL${land}"/>${big ? `<use class="cqInner" href="#cqB${land}"/>` : ""}</g>`)
		.join("");
	const routes = SEA_ROUTES.map(([a, b]) => `<path class="cqRoute" d="${curve(a, b, 180)}"/>`).join("");
	const counts = n
		.map((c, land) => {
			const [x, y] = map.SPOTS[land];
			const flag = big && own[land] >= 0 ? `<i>${flagOf(g.st?.flags[own[land]])}</i>` : "";
			return `<span class="cqCount${own[land] < 0 ? " cqFree" : ""}${add[land] ? " cqAdded" : ""}" style="left:${(x / map.MAP_W) * 100}%;top:${(y / map.MAP_H) * 100}%${own[land] < 0 ? "" : `;--ink:${inks[own[land]]}`}">${flag}${c + (add[land] || 0)}</span>`;
		})
		.join("");
	return (
		`<span class="cqMap"><svg viewBox="0 0 ${map.MAP_W} ${map.MAP_H}" aria-hidden="true">${gridHtml()}${routes}${lands}${more}</svg>` +
		`${counts}</span>`
	);
}

function playersHtml(g, inks) {
	const { own, n, alive } = g.view || {};
	return `<span class="cqPlayers">${g.roster
		.map((pk, seat) => {
			const lands = own ? landsOf(own, seat) : [];
			const out = alive && !alive[seat];
			const line = !g.go ? "" : out ? t("game.cq_out") : t(lands.length === 1 ? "game.cq_land" : "game.cq_lands", { n: lands.length, armies: lands.reduce((sum, l) => sum + n[l], 0) });
			const country = countryName(g.st?.flags[seat]);
			const turn = g.go && !isOver(g) && g.st.seat === seat;
			return (
				`<span class="cqPlayer${turn ? " cqTurn" : ""}${out ? " cqGone" : ""}" style="--ink:${inks[seat]}">` +
				`<span class="cqFlag">${flagOf(g.st?.flags[seat]) || "<i></i>"}</span>` +
				`<span class="cqWho">${shortWho(pk, inks[seat])}${country ? `<small class="cqCountry">${country}</small>` : ""}<small>${line}</small></span></span>`
			);
		})
		.join("")}</span>`;
}

// the last thing worth telling, in words
function newsOf(g, inks) {
	const list = g.st.log.slice(0, g.anim?.e.t === "battle" && g.view !== g.anim.e ? g.seen - 1 : g.seen);
	for (let i = list.length - 1; i >= 0; i--) {
		const e = list[i];
		const who = e.seat >= 0 ? nameOf(g, e.seat, inks) : "";
		const land = LANDS[e.to ?? e.land];
		if (e.t === "battle") return e.beaten >= 0 ? t("game.cq_beaten", { name: nameOf(g, e.beaten, inks) }) : t(e.won ? "game.cq_took" : "game.cq_failed", { name: who, land });
		if (e.t === "pick") return t("game.cq_picked", { name: who, land });
		if (e.t === "place") return t("game.cq_placed", { name: who, n: e.put.reduce((sum, [, c]) => sum + c, 0) });
		if (e.t === "move") return t("game.cq_moved", { name: who, land });
		if (e.t === "left") return t("game.cq_left", { name: who });
		if (e.t === "claim") return t("game.cq_claims", { name: who });
	}
	return t("game.cq_claiming");
}

function howHtml(g) {
	const how = g.left ? "last" : beatenBy(g) >= 0 ? "you" : g.st.how;
	return t(`game.cq_how_${how}`, { n: how === "you" ? g.st.round : HOLD });
}

// the whole game over again: a tape's rewind, and its stop while it runs
function tapeButton(g) {
	if (!g.tape && (!isOver(g) || g.anim || !g.st)) return "";
	const what = g.tape ? "stop" : "replay";
	const shape = g.tape ? "M7 7h10v10H7z" : "M11.5 6v12L3 12zM20.5 6v12L12 12z";
	return (
		`<button class="duelSound" type="button" data-game="${TYPE}" data-game-id="${escapeHtml(g.g)}" data-game-at="${what}" aria-label="${t(`game.cq_${what}`)}" title="${t(`game.cq_${what}`)}">` +
		`<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="${shape}"/></svg></button>`
	);
}

function bannerHtml(g, inks) {
	const { st, ui } = g;
	const seat = mySeat(g);
	const over = isOver(g) && !g.anim && !g.tape;
	const winner = over ? winnerOf(g) : -1;
	const live = !over && canAct(g);
	const won = over && seat >= 0 && winner === seat;
	let text;
	let news = newsOf(g, inks);
	if (g.tape) text = roundHtml(g, tapeRound(g));
	else if (over) {
		text = winner < 0 ? t("game.duel_empty") : won ? t("game.you_win") : t("game.win", { name: shortWho(g.roster[winner], inks[winner]) });
		if (winner >= 0) news = howHtml(g);
		if (st.gone[seat]) news = t("game.cq_away");
	} else if (live) {
		text =
			st.phase === "pick" ? t(st.flags[seat] ? "game.cq_say_pick" : "game.cq_say_first")
			: st.phase === "place" ? t(ui.put.length === st.add ? "game.cq_say_placed" : st.add - ui.put.length === 1 ? "game.cq_say_place1" : "game.cq_say_place", { n: st.add - ui.put.length })
			: t(nothingLeft(g) ? "game.cq_say_nothing" : shuffling(g) ? "game.cq_say_shuffle" : "game.cq_say_act");
	} else if (seat >= 0 && st.seat === seat) text = t(st.phase === "roll" || g.anim?.e.t === "battle" ? "game.cq_say_roll" : "game.duel_yours");
	else text = t("game.duel_theirs", { name: shortWho(g.roster[st.seat], inks[st.seat]) });
	return (
		`<span class="duelBanner${live ? " duelYours" : won ? " duelWon" : ""}" style="--beat:-${Math.round((Date.now() % BEAT_MS) / 100) * 100}ms">` +
		`<span class="duelSay"><b>${text}</b><span class="duelNews">${news}</span></span>${tapeButton(g)}${seat >= 0 ? soundButton(g) : ""}</span>`
	);
}

function clockHtml(g, inks) {
	if (g.tape) return shareHtml(g, inks);
	if (!g.go || g.bots || isOver(g)) return "";
	const all = allowed(g);
	const spent = Math.min(all, Date.now() - g.clock.at);
	return `<span class="duelClock"><span style="animation-duration:${all}ms;animation-delay:${-Math.round(spent / 1000) * 1000}ms;background:${inks[g.st.seat]}"></span></span>`;
}

// --- drawing: the table in the log ---------------------------------------------------------------------------------

function headHtml(g) {
	const who = (pk) => (g.bots && pk !== me() ? shortWho(pk, "inherit") : gameWhoHtml(pk)); // no profile to open
	let state;
	if (g.asked) state = t("game.duel_asking");
	else if (!g.go) state = t("game.cq_open", { n: g.roster.length });
	else if (isOver(g)) {
		const w = winnerOf(g);
		state = w < 0 ? t("game.duel_empty") : g.roster[w] === me() ? t("game.you_win") : t("game.win", { name: who(g.roster[w]) });
	} else state = roundHtml(g, g.st.round);
	return `<span class="ts">* ${t("game.cq_head", { game: t("game.cq"), who: g.roster.map(who).join(", "), state })} *</span>`;
}

function cardHtml(g) {
	const inks = inksOf(g);
	const seat = mySeat(g);
	let keys = "";
	let words = "";
	if (g.go) {
		words = bannerHtml(g, inks) + clockHtml(g, inks);
		keys = duelButton(g, "view", t(seat >= 0 || isOver(g) ? "game.cq_view" : "game.cq_watch")) + againHtml(g);
	} else {
		words = `<span class="cqTip">${t("game.cq_tip_lobby", { hold: HOLD, peace: PEACE_FROM })}</span>`;
		if (g.x === me() && g.seed) {
			const alone = g.roster.length < 2;
			if (alone && g.choosing) keys = [1, 2, 3].map((n) => duelButton(g, `bots${n}`, t(n === 1 ? "game.cq_bot" : "game.cq_bots", { n }))).join("");
			else keys = (alone ? duelButton(g, "bots", t("game.cq_solo")) : "") + duelButton(g, "start", t("game.cq_start"), !alone);
		}
		else if (seat >= 0) words += `<span class="cqTip">${t("game.cq_ready", { n: g.roster.length, name: shortWho(g.x, inks[0]) })}</span>`;
		else if (seatOf(g) < 0) keys = duelButton(g, "join", t(g.asked ? "game.duel_asking" : "game.cq_join"), !g.asked && g.roster.length < SEATS_MAX);
	}
	return (
		`<span class="cqTable${g.go && canAct(g) ? " duelGo" : ""}">${mapHtml(g, inks)}${playersHtml(g, inks)}${words}` +
		`${keys ? `<span class="duelKeys">${keys}</span>` : ""}</span>`
	);
}

const againHtml = (g) => (isOver(g) && !g.tape && !g.anim && g.st && g.bots ? duelButton(g, "again", t("game.cq_again")) : "");
const html = (g) => `${headHtml(g)}\n${cardHtml(g)}`;

function takeDown(g) {
	if (!g.entry) return;
	const el = g.entry.el;
	dismissEntry(g.entry);
	el?.remove();
	g.entry = null;
}

// where it is for most things; brought down to the end of the log for a new round
function draw(g, again = false) {
	if (tables.get(g.g) !== g) return;
	listenForTaps();
	const full = html(g);
	const over = isOver(g);
	const brief = over ? "" : headHtml(g);
	const key = [g.roster.length, g.go, g.st?.round, over].join();
	const up = g.entry && entries.includes(g.entry);
	const last = up && entries[entries.length - 1] === g.entry;
	if (up && !again && (last || key === g.bumpKey)) {
		if (g.entry.html !== full) {
			g.entry.html = full;
			g.entry.brief = brief;
			rerenderEntryEl(g.entry);
			stayAtBottom();
		}
	} else {
		takeDown(g);
		g.entry = pushSystem(full, TABLE_TTL_MS, g.scope, brief);
		g.drawnAt = Date.now();
	}
	g.bumpKey = key;
	if (open === g) paint(g);
}

// --- drawing: the big map ----------------------------------------------------------------------------------------------

let gate = null;
const parts = {};

function buildGate() {
	gate = document.createElement("div");
	gate.className = "gate cqGate";
	gate.innerHTML =
		`<div class="cqPanel" role="dialog" aria-label="${escapeHtml(t("game.cq"))}">` +
		`<div class="cqHead"><span data-cq="title"></span><strong class="usersExit" data-cq-exit>${t("users.exit")}</strong></div>` +
		`<div class="cqSea" data-cq="sea"></div><div class="cqSide"><div data-cq="players"></div><div data-cq="banner"></div>` +
		`<div data-cq="clock"></div><div class="cqInfo" data-cq="info"></div><div class="duelKeys" data-cq="keys"></div></div></div>`;
	for (const el of gate.querySelectorAll("[data-cq]")) parts[el.dataset.cq] = { el, html: "" };
	gate.addEventListener("click", (e) => {
		if (e.target.closest("[data-cq-exit]")) return closeMap();
		const button = e.target.closest("[data-game]");
		if (button) return tap(button.dataset.gameId, button.dataset.gameAt);
		if (open && map && e.target.closest(".cqMap")) tapMap(open, e);
	});
	gate.addEventListener("pointerdown", dragStart);
	gate.addEventListener("pointermove", dragMove);
	gate.addEventListener("pointerup", dragEnd);
	gate.addEventListener("pointercancel", dragEnd);
	document.addEventListener("keydown", (e) => e.key === "Escape" && open && closeMap());
	document.getElementById("app").append(gate);
}

function openMap(g) {
	if (!g.go) return;
	if (!gate) buildGate();
	if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); // or a phone's keyboard stays up over it
	open = g;
	if (g.bots) keep(g);
	gate.classList.add("show");
	paint(g);
}
function closeMap() {
	const g = open;
	open = null;
	if (g?.tape) stopTape(g);
	if (g?.bots) keep(g); // so that a reload leaves it closed
	gate?.classList.remove("show");
}

function put(part, now) {
	const p = parts[part];
	if (p.html === now) return;
	p.html = now;
	p.el.innerHTML = now;
}

function paint(g) {
	if (open !== g || !g.st) return;
	const inks = inksOf(g);
	const { st } = g;
	put("title", `${t("game.cq")}<small>${isOver(g) ? "" : roundHtml(g, st.round)}</small>`);
	put("sea", seaHtml(g, inks) + (canAct(g) ? callHtml(g, st.phase === "place" ? t(st.add === 1 ? "game.cq_call_place1" : "game.cq_call_place", { n: st.add }) : "") : ""));
	put("players", playersHtml(g, inks));
	put("banner", bannerHtml(g, inks));
	put("clock", clockHtml(g, inks));
	put("info", infoHtml(g, inks));
	put("keys", keysHtml(g));
}

const isMoving = (g) => g.ui.to !== null && g.st.own[g.ui.to] === g.st.seat;

function seaHtml(g, inks) {
	const { ui, st } = g;
	const marks = {};
	const add = {};
	let more = "";
	const arrow = (from, to, seat, cls = "") => {
		marks[from] = marks[to] = "cqLit";
		if (map) more += `<path class="cqArrow ${cls}" style="--ink:${inks[seat]}" d="${curve(from, to, 260)}"/>`;
	};
	const e = g.tape ? g.view : g.anim?.e;
	if (e?.t === "battle" || e?.t === "move") arrow(e.from, e.to, e.seat, "cqMarch");
	else if (e?.t === "pick") marks[e.land] = "cqLit";
	else if (e?.t === "place") for (const [land] of e.put) marks[land] = "cqLit";
	else if (st.phase === "roll" && st.now) arrow(st.now.from, st.now.to, st.now.seat, "cqMarch");
	else {
		if (canAct(g)) {
			if (st.phase === "place") {
				for (const land of ui.put) add[land] = (add[land] || 0) + 1;
				if (ui.put.length < st.add) for (const land of landsOf(st.own, st.seat)) marks[land] = "cqAim";
			}
			if (st.phase === "act" && ui.sel !== null && ui.to === null && canAttack(st, ui.sel)) {
				for (const land of NEAR[ui.sel]) if (st.own[land] !== st.seat) marks[land] = "cqAim";
			}
		}
		if (ui.sel !== null && marks[ui.sel] !== "cqAim") marks[ui.sel] = "cqLit";
		if (ui.to !== null) arrow(ui.sel, ui.to, st.seat);
	}
	return mapHtml(g, inks, { marks, more, add, big: true });
}

const dieHtml = (n, cls) => `<b class="cqDie ${cls}">${n ? `<svg viewBox="0 0 12 12" aria-hidden="true">${PIPS[n].map((p) => `<circle cx="${3 + (p % 3) * 3}" cy="${3 + Math.floor(p / 3) * 3}" r="1.2"/>`).join("")}</svg>` : ""}</b>`;
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

function battleHtml(g, inks) {
	const { e, at } = g.anim;
	const i = Math.min(e.rolls.length - 1, Math.floor(((Date.now() - at) / rollMs(g, e)) * e.rolls.length));
	const r = e.rolls[i];
	const side = (land, left, dice, ink, cls) =>
		`<span class="cqArmy ${cls}" style="--ink:${ink}"><span class="cqDice">${dice.map((d) => dieHtml(d, "")).join("")}</span><strong>${left}</strong><small>${LANDS[land]}</small></span>`;
	return `<span class="cqBattle">${side(e.from, r.attack, r.A, inks[e.seat], "")}${side(e.to, r.defend, r.D, e.def < 0 ? "var(--muted)" : inks[e.def], "cqDefend")}</span>`;
}

function landHtml(g, land, inks, extra = 0) {
	const { own } = g.view;
	const n = g.view.n[land] + extra;
	const c = continentOf(land);
	const whose = own[land] < 0 ? t("game.cq_nobody", { n }) : t(n === 1 ? "game.cq_owned1" : "game.cq_owned", { name: nameOf(g, own[land], inks), n });
	return `<b>${LANDS[land]}</b><span>${whose}</span><span class="cqCont">${t("game.cq_continent", { name: c.name, n: c.bonus })}</span>`;
}

function continentsHtml(g, inks) {
	const { own } = g.view;
	return `<span class="cqConts">${CONTINENTS.map((c) => {
		const seat = own[c.lands[0]];
		const held = seat >= 0 && holds(own, seat, c);
		return `<span${held ? ` class="cqHeld" style="--ink:${inks[seat]}"` : ""}>${c.name} <b>+${c.bonus}</b></span>`;
	}).join("")}</span>`;
}

function infoHtml(g, inks) {
	const { st, ui } = g;
	if (g.anim?.e.t === "battle") return battleHtml(g, inks);
	if (st.phase === "roll" && st.now) return `<b>${t("game.cq_versus", { a: LANDS[st.now.from], b: LANDS[st.now.to] })}</b><span class="cqDice cqTumble">${dieHtml(5, "") + dieHtml(3, "") + dieHtml(6, "")}</span>`;
	const tip = (key) => `<span>${t(`game.cq_tip_${key}`, { land: ui.to === null ? "" : LANDS[ui.to] })}</span>`;
	if (!canAct(g)) return ui.sel !== null ? landHtml(g, ui.sel, inks) : (isOver(g) ? "" : tip("wait")) + continentsHtml(g, inks);
	const { sel, to } = ui;
	if (st.phase === "pick") {
		if (sel === null) return tip(st.flags[st.seat] ? "pick" : "first") + continentsHtml(g, inks);
		if (st.flags[st.seat]) return landHtml(g, sel, inks);
		const flags = FLAGS[sel].map((cc) => `<button class="cqPick${cc === ui.cc ? " on" : ""}" type="button" data-game="${TYPE}" data-game-id="${g.g}" data-game-at="flag-${cc}" aria-label="${cc}">${flagOf(cc)}</button>`);
		const country = countryName(ui.cc);
		return `<b>${LANDS[sel]}${country && country !== LANDS[sel] ? `<small>${country}</small>` : ""}</b><span class="cqFlags">${flags.join("")}</span>`;
	}
	if (st.phase === "place") {
		// the armies themselves, to be used up
		const pips = Array.from({ length: st.add }, (_, i) => `<i${i < ui.put.length ? ' class="cqSpent"' : ""}></i>`).join("");
		return (
			`<span class="cqPips" style="--ink:${inks[st.seat]}">${pips}</span>` +
			(sel === null ? tip("place") + continentsHtml(g, inks) : landHtml(g, sel, inks, ui.put.filter((land) => land === sel).length))
		);
	}
	if (to !== null) {
		const [a, d] = [ui.count, st.n[to]];
		const most = st.n[sel] - 1;
		const chance = Math.min(99, Math.max(1, Math.round(oddsOf(a, d) * 100)));
		const step = (what, sign, on) => `<button class="cqStep" type="button" data-game="${TYPE}" data-game-id="${g.g}" data-game-at="${what}" aria-label="${t(`game.cq_${what}`)}"${on ? "" : " disabled"}>${sign}</button>`;
		return (
			`<b>${t(isMoving(g) ? "game.cq_moving" : "game.cq_versus", { a: LANDS[sel], b: LANDS[to] })}</b>` +
			`<span class="cqSend">${step("less", "−", a > 1)}<strong>${a}</strong>${step("more", "+", a < most)}` +
			`<span>${isMoving(g) ? t("game.cq_stay", { n: st.n[sel] - a }) : t("game.cq_chance", { b: d, n: chance })}</span></span>` +
			(isMoving(g) ? tip(canAttack(st, to) ? "switch" : "last") : "")
		);
	}
	if (sel !== null) return landHtml(g, sel, inks) + (st.own[sel] === st.seat && st.n[sel] < 2 ? `<span>${t("game.cq_alone")}</span>` : "");
	return tip(nothingLeft(g) ? "nothing" : anyAttack(g) ? "act" : "noattack") + continentsHtml(g, inks);
}

function keysHtml(g) {
	const { st, ui } = g;
	if (mySeat(g) < 0 || isOver(g)) return againHtml(g);
	const on = canAct(g);
	const key = (what, label, ok = true) => duelButton(g, what, t(`game.cq_${label}`, { land: ui.sel === null ? "" : LANDS[ui.sel] }), on && ok);
	if (botsTurn(g)) return duelButton(g, "skip", t("game.cq_skip"));
	if (st.phase === "pick") return ui.sel === null || !on ? "" : key("claim", "claim");
	if (st.phase === "place" && st.seat === mySeat(g)) {
		const { length } = ui.put;
		return key("undo", "undo", length > 0) + (length === st.add ? key("done", "ready_place") : key("rest", "rest", length > 0));
	}
	if (st.seat !== mySeat(g)) return "";
	return key("end", "end") + (isMoving(g) ? key("move", "move") : key("attack", "attack", ui.to !== null));
}

// --- a finger on the map ---------------------------------------------------------------------------------------------------

let pen = null;
const shapes = new Map(); // country -> Path2D
function countryAt(x, y) {
	pen ||= document.createElement("canvas").getContext("2d");
	return Object.keys(map.COUNTRIES).find((cc) => {
		if (!shapes.has(cc)) shapes.set(cc, new Path2D(map.COUNTRIES[cc]));
		return pen.isPointInPath(shapes.get(cc), x, y);
	});
}
const landOf = (cc) => FLAGS.findIndex((l) => l.includes(cc));

// The land that was meant: the one under the finger, unless that is of no use just now and
// one that is has its number right there.
function landAt(x, y, scale, useful) {
	const cc = countryAt(x, y);
	const exact = cc ? landOf(cc) : -1;
	if (exact >= 0 && useful(exact)) return { land: exact, cc };
	let best = null;
	map.SPOTS.forEach(([u, v], land) => {
		const far = Math.hypot(u - x, v - y) / scale; // in pixels
		if (far < 26 && useful(land) && (!best || far < best.far)) best = { land, far };
	});
	if (best) return { land: best.land, cc: "" };
	return exact >= 0 ? { land: exact, cc } : null;
}

// from one land to another, all that can go: true if that is something to do
function aim(g, from, to) {
	const { st } = g;
	if (st.phase !== "act" || st.own[from] !== st.seat || st.n[from] < 2) return false;
	const ok = st.own[to] === st.seat ? reach(st.own, st.seat, from).includes(to) : NEAR[from].includes(to);
	if (ok) Object.assign(g.ui, { sel: from, to, count: st.n[from] - 1 });
	return ok;
}

// The same by dragging from one to the other, with an arrow under the finger.
let drag = null;
function mapPoint(el, e) {
	const box = el.getBoundingClientRect();
	const scale = map.MAP_W / box.width;
	return [(e.clientX - box.left) * scale, (e.clientY - box.top) * scale, scale];
}
function dragStart(e) {
	const el = e.target.closest(".cqMap");
	drag = null;
	if (!el || !map || !open || !e.isPrimary || !canAct(open) || open.st.phase !== "act") return;
	const { st } = open;
	const hit = landAt(...mapPoint(el, e), (land) => st.own[land] === st.seat && st.n[land] > 1);
	if (hit && st.own[hit.land] === st.seat && st.n[hit.land] > 1) drag = { from: hit.land, x: e.clientX, y: e.clientY, on: false, pos: st.pos };
}
function dragMove(e) {
	if (!drag || !open) return;
	if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 14) return;
	const el = gate.querySelector(".cqMap");
	if (!drag.on) {
		drag.on = true;
		// the map is about to be drawn again, and a finger stays with what it first touched
		gate.setPointerCapture(e.pointerId);
		Object.assign(open.ui, { sel: drag.from, to: null });
		stillHere(open);
		paint(open);
	}
	const svg = (el.isConnected ? el : gate.querySelector(".cqMap")).querySelector("svg");
	let line = svg.querySelector(".cqDrag");
	if (!line) {
		line = document.createElementNS("http://www.w3.org/2000/svg", "path");
		line.setAttribute("class", "cqArrow cqDrag");
		svg.append(line);
	}
	const [x, y] = mapPoint(svg, e);
	line.setAttribute("d", `M${map.SPOTS[drag.from].join(" ")}L${Math.round(x)} ${Math.round(y)}`);
}
function dragEnd(e) {
	const d = drag;
	drag = null;
	if (!d?.on || !open) return;
	draggedAt = Date.now(); // the click that comes after it is not a tap
	gate.querySelector(".cqDrag")?.remove();
	const g = open;
	if (e.type === "pointerup" && canAct(g) && g.st.pos === d.pos) {
		const { st } = g;
		const near = new Set([...reach(st.own, st.seat, d.from), ...NEAR[d.from].filter((x) => st.own[x] !== st.seat)]);
		const hit = landAt(...mapPoint(gate.querySelector(".cqMap"), e), (land) => near.has(land));
		if (hit && aim(g, d.from, hit.land)) playGameSound("aim");
	}
	paint(g);
}
let draggedAt = 0;

function tapMap(g, e) {
	if (Date.now() - draggedAt < 300) return;
	const box = e.target.closest(".cqMap").getBoundingClientRect();
	const scale = map.MAP_W / box.width;
	const { ui, st } = g;
	const mine = canAct(g);
	const isMine = (land) => st.own[land] === st.seat;
	const useful = (land) => {
		if (!mine) return true;
		if (st.phase === "pick") return st.own[land] < 0;
		return isMine(land) || (st.phase === "act" && NEAR[land].some((x) => canAttack(st, x)));
	};
	const hit = landAt((e.clientX - box.left) * scale, (e.clientY - box.top) * scale, scale, useful);
	if (!hit) {
		ui.sel = ui.to = null;
		paint(g);
		return;
	}
	const { land } = hit;
	wakeGameSound();
	if (mine) stillHere(g);
	if (mine && useful(land) && st.phase !== "place") playGameSound("aim");
	if (!mine) ui.sel = ui.sel === land ? null : land;
	else if (st.phase === "pick") {
		if (useful(land)) Object.assign(ui, { sel: land, cc: hit.cc || (ui.sel === land && ui.cc) || FLAGS[land][0] });
	} else if (st.phase === "place") {
		ui.sel = land;
		if (isMine(land) && ui.put.length < st.add) {
			ui.put.push(land);
			playGameSound("place");
		}
	} else if (ui.sel !== null && ui.to !== land && aim(g, ui.sel, land)) {
		// from the land picked before to this one, whether to attack it or to join it
	} else if (isMine(land)) Object.assign(ui, { sel: land, to: null });
	else {
		// straight at them: from whichever of mine beside it is strongest
		const from = NEAR[land].filter((x) => canAttack(st, x)).sort((a, b) => st.n[b] - st.n[a])[0];
		if (from === undefined || !aim(g, from, land)) Object.assign(ui, { sel: land, to: null });
	}
	paint(g);
}

addDuel(TYPE, { start, tap, second, resume, playing: () => [...tables.values()].some((g) => g.go && mySeat(g) >= 0 && !isOver(g)) });

// a small flat world with a flag in it, for the games panel
export const conquestIconSvg =
	`<svg viewBox="0 0 40 40" aria-hidden="true"><rect class="icFrame" x=".5" y=".5" width="39" height="39" rx="2"/>` +
	`<path class="icHull" d="M4 12L9 9L15 10L17 13L13 16L12 19L9 18L6 15ZM12 22L17 23L18 27L14 34L12 29ZM21 11L27 8L36 10L36 14L32 18L30 21L27 18L23 16ZM21 19L26 20L27 24L24 31L21 26ZM31 27L36 26L36 31L32 31Z"/>` +
	`<path class="icDeck" d="M25.500 1.500H34L31.500 4L34 6.500H25.500Z"/><path class="icGuns" d="M25 1.500V14"/></svg>`;
