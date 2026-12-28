// Twenty-one: a duel, best of five, played on a table in the log.
//
// The cards, the rules and why nobody can cheat are in twentyone.js; sitting down, the
// clock and keeping in step are in duel.js. This is a round's worth of what a client does
// for its player (its half of every card, turning the hole card), and the table.

import { t } from "../i18n/index.js";
import { escapeHtml } from "../core/text.js";
import { gameColors, gameWhoHtml } from "./games.js";
import { playGameSound } from "./game-sounds.js";
import { announceTurn, bannerHtml, callHtml, canSit, clockHtml, createDuel, dimmed, duelButton, me, mySeat, other, pkOf, playerOf, sha, shortWho } from "./duel.js";
import { think21 } from "../game-bots.js";
import { WINS, chainsFor, emptySide, firstOf, merge, pack, playRound, promises, total, useHash } from "../twentyone.js";

useHash(sha);

const REST_MS = 5000; // the end of a round is looked at before the next is dealt
const ROUND_MAX = 60;

// --- where a game has got to ----------------------------------------------------------

const sideOf = (g, seat, r) => g.sides[seat].get(r) || emptySide();

function chainsOf(g, r) {
	if (!g.chains.has(r)) g.chains.set(r, chainsFor({ g: g.g, r, pk: playerOf(g) }, g.seed));
	return g.chains.get(r);
}

// a round, as everybody sees it - or as I do, who knows their own hole card
function roundOf(g, r, asMe = false) {
	const sides = { x: sideOf(g, "x", r), o: sideOf(g, "o", r) };
	const seat = asMe && mySeat(g);
	if (seat && sides[seat].k) sides[seat] = { ...sides[seat], h: [chainsOf(g, r).h[1]] };
	return playRound(g.g, r, sides, firstOf(r));
}

function progress(g) {
	const score = { ...g.baseScore };
	const before = new Map(); // round -> the score it began at
	let last = -1;
	for (let r = g.base; ; r++) {
		before.set(r, [score.x, score.o]);
		const v = roundOf(g, r);
		if (v.phase === "done") {
			last = r;
			if (v.win) score[v.win]++;
			const champ = score.x >= WINS ? "x" : score.o >= WINS ? "o" : "";
			if (!champ && r < ROUND_MAX) continue;
			return { r, v, score, before, last, champ };
		}
		return { r, v, score, before, last, champ: "" };
	}
}

// --- my own part ------------------------------------------------------------------------

// show my halves up to and including number `n` of a chain
function give(side, chains, part, n) {
	if (side[part].length >= n) return;
	side[part] = chains[part].slice(1, n + 1);
}

// Everything my client owes without being asked: promises, halves of cards, the hole card
// once it is all over, and standing on 21. True when there is something to send.
function doMyPart(g, seat) {
	let news = false;
	for (let guard = 0; guard < 24; guard++) {
		const p = progress(g);
		if (p.last > g.restFor) {
			g.restFor = p.last;
			g.rest = Date.now() + REST_MS;
			if (!p.champ) setTimeout(() => duel.settle(g), REST_MS + 30);
		}
		if (p.champ) break;
		const { r, v } = p;
		const chains = chainsOf(g, r);
		let side = g.sides[seat].get(r);
		if (!side) {
			g.sides[seat].set(r, (side = emptySide()));
			side.k = promises(chains);
			news = true;
			continue;
		}
		// nothing is shown before both have promised, or to a host who has not said yes
		if (v.phase === "promise" || g.asked || Date.now() < g.rest) break;
		if (!side.m.length || side.t.length < 2) {
			give(side, chains, "m", 1);
			give(side, chains, "t", 2);
		} else if (v.drawing && v.need.includes(seat)) {
			give(side, chains, v.drawing === seat ? "m" : "t", v.hands[v.drawing].length + (v.drawing === seat ? 0 : 1));
		} else {
			const mine = roundOf(g, r, true);
			if ((mine.phase === "show" || mine.phase === "done") && !side.h.length) give(side, chains, "h", 1);
			else if (v.phase === "play" && !v.drawing && v.turn === seat && total(mine.hands[seat]) === 21) side.a += "s";
			else break;
		}
		news = true;
	}
	return news;
}

function act(g, what) {
	const seat = mySeat(g);
	const p = progress(g);
	if (!seat || p.champ || g.left || g.asked || turnOf(p) !== seat) return;
	const mine = roundOf(g, p.r, true);
	if (mine.phase !== "play") return;
	const side = g.sides[seat].get(p.r);
	if (what === "h") give(side, chainsOf(g, p.r), "m", mine.hands[seat].length);
	side.a += what;
	g.since = Date.now();
	duel.settle(g, true);
}

// --- the other's part -------------------------------------------------------------------
// A message is a player's side of this round and the last, with the score before them.

const scoreIn = (d) => {
	const w = Array.isArray(d.w) && d.w.length === 2 && d.w.every((n) => Number.isInteger(n) && n >= 0 && n < WINS) ? d.w : [0, 0];
	return { x: w[0], o: w[1] };
};

function take(g, seat, d, from, fresh) {
	const p = progress(g);
	// somebody new to it, or who missed too much of it, picks it up from here
	if (fresh || (!mySeat(g) && d.r > p.r && !g.sides[seat].has(p.r))) {
		g.base = d.r;
		g.baseScore = scoreIn(d);
	}
	let news = false;
	d.p.forEach((wire, i) => {
		const r = d.r + i;
		if (r < g.base || r > Math.max(p.r, g.base) + 1 || r > ROUND_MAX) return;
		const side = sideOf(g, seat, r);
		if (!merge(side, wire, { g: g.g, r, pk: from })) return;
		g.sides[seat].set(r, side);
		news = true;
	});
	return news;
}

// --- the sounds of it ---------------------------------------------------------------------

const NOTHING = { r: -1, over: false };

// what is on the table now against what was: cards that have come, cards that have turned
// over, somebody standing or going over, the round, the game
function changed(g, p, { seat, over, winner }) {
	const { r, v } = onTable(g, p, true);
	const was = g.heard || (g.back ? null : NOTHING);
	const now = { r, over, done: v.phase === "done", bust: v.bust, stood: { ...v.stood }, cards: {}, faces: {}, full: {} };
	for (const s of ["x", "o"]) {
		now.cards[s] = v.hands[s].length;
		now.faces[s] = v.hands[s].filter((c) => c !== null).length;
		now.full[s] = now.cards[s] > 0 && now.faces[s] === now.cards[s] && total(v.hands[s]) === 21;
	}
	g.heard = now;
	// one thing after another, however fast the messages come
	let at = Math.max(0, ((g.soundTill || 0) - Date.now()) / 1000);
	const say = (name, takes) => {
		playGameSound(name, { wait: at });
		at += takes;
	};
	if (was) {
		const same = was.r === r;
		const had = (what, s) => (same ? was[what][s] : 0);
		const sum = (f) => f("x") + f("o");
		const dealt = sum((s) => Math.max(0, now.cards[s] - had("cards", s)));
		for (let i = 0; i < dealt; i++) say("card", DEAL_STEP_MS / 1000);
		if (dealt) at += 0.2;
		if (same && sum((s) => now.faces[s] - was.faces[s]) > dealt) say("flip", 0.25);
		const news = (what, s) => now[what][s] && !had(what, s);
		if (v.phase === "play" && ["x", "o"].some((s) => news("stood", s))) say("stand", 0.35);
		if (now.bust && !(same && was.bust)) say("bust", 0.6);
		else if (["x", "o"].some((s) => news("full", s))) say("full", 0.6);
		if (over && !was.over) say(winner === seat ? "win" : "lose", 1);
		else if (now.done && !(same && was.done)) say(!v.win ? "even" : v.win === seat ? "took" : "gave", 0.6);
	}
	const turn = r === p.r ? p.turn : "";
	// the words cross the table for the first turn of a round. After that it goes back and
	// forth too fast for them, and there are cards to look at.
	if (turn === seat && g.calledFor !== r) {
		g.calledFor = r;
		g.calling = (g.turns || 0) + (g.toldTurn === turn ? 0 : 1);
	}
	if (announceTurn(g, turn, seat, over, at)) at += 0.35;
	g.soundTill = Date.now() + at * 1000;
	if (now.done) g.toldTurn = ""; // a new round is a new turn, even for the same player
}

// --- the table -------------------------------------------------------------------------------------

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
// drawn, not typed: as characters these come out as emoji on some phones
const SUITS = [
	"M12 2C9 7 3 10 3 15a4.6 4.6 0 0 0 8 3l-1.6 4h5.2L13 18a4.6 4.6 0 0 0 8-3c0-5-6-8-9-13z",
	"M12 21C6 16 2 12.500 2 8a5 5 0 0 1 10-1.600A5 5 0 0 1 22 8c0 4.500-4 8-10 13z",
	"M12 2l8 10-8 10-8-10z",
	"M12 2a4.600 4.600 0 0 0-3.900 7.100A4.600 4.600 0 1 0 11 16.500L9.400 22h5.200L13 16.500a4.600 4.600 0 1 0 2.900-7.400A4.600 4.600 0 0 0 12 2z",
];
const suitSvg = (s) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${SUITS[s]}"/></svg>`;
const DEAL_MS = 420;
const DEAL_STEP_MS = 130;

// A card arrives, and later may turn over. When each happened is kept, so a redraw in the
// middle carries the movement on instead of cutting it off or starting it again.
function motion(g, key, face, order) {
	const now = Date.now();
	let m = g.seen.get(key);
	if (!m) {
		g.seen.set(key, (m = { face, at: now + order * DEAL_STEP_MS, how: "Deal" }));
	} else if (m.face !== face) {
		m.face = face;
		m.at = Math.max(now, m.at + DEAL_MS);
		m.how = "Flip";
	}
	const delay = m.at - now;
	return delay > -DEAL_MS ? { cls: ` t21${m.how}`, style: `animation-delay:${Math.round(delay)}ms` } : { cls: "", style: "" };
}

function cardHtml(g, key, card, { peek = false, order = 0 } = {}) {
	const mv = motion(g, key, card !== null, order);
	const style = mv.style ? ` style="${mv.style}"` : "";
	if (card === null) return `<span class="t21Card t21Back${mv.cls}"${style}></span>`;
	const suit = Math.floor(card / 13);
	const rank = RANKS[card % 13];
	return (
		`<span class="t21Card${suit === 1 || suit === 2 ? " t21Red" : ""}${peek ? " t21Peek" : ""}${mv.cls}"${style}>` +
		`<span class="t21Rank">${rank}</span><span class="t21Suit">${suitSvg(suit)}</span></span>`
	);
}

function seatHtml(g, seat, r, v, score, { mine, ink, top, turn, out, dim, call }) {
	const pk = pkOf(g, seat);
	const cards = v.hands[seat];
	const hidden = cards.length > 0 && cards[0] === null;
	const sum = total(cards);
	// the peek is my own to know: everybody else's client has a blank there
	const peek = mine && !sideOf(g, seat, r).h.length;
	const hand = cards
		.map((c, i) => cardHtml(g, `${r}:${seat}:${i}`, c, { peek: peek && !i, order: i < 2 ? i * 2 + (top ? 0 : 1) : 0 }))
		.join("");
	let sumText = "";
	if (cards.length && (sum || !hidden)) sumText = hidden ? `${sum}+?` : String(sum);
	const bust = v.bust === seat || (!hidden && sum > 21);
	const won = v.phase === "done" && v.win === seat;
	const pips = Array.from({ length: WINS }, (_, i) => `<i${i < score[seat] ? ' class="on"' : ""}></i>`).join("");
	const who =
		`<span class="t21Who"><span class="t21Name">${pk ? gameWhoHtml(pk) : escapeHtml(t("game.seat_open"))}</span>` +
		`<span class="t21Pips">${pips}</span>` +
		(v.stood[seat] && v.phase === "play" ? `<span class="t21Did">${escapeHtml(t("game.t21_stands"))}</span>` : "") +
		(bust ? `<span class="t21Did t21Over">${escapeHtml(t("game.t21_bust"))}</span>` : "") +
		`<span class="t21Sum">${sumText}</span></span>`;
	const cls =
		"t21Seat" + (top ? " t21Top" : "") + (turn ? " t21Turn" : "") + (won ? " t21Won" : "") + (bust ? " t21Bust" : "") +
		(!hidden && sum === 21 ? " t21Full" : "") + (out ? " t21Out" : "");
	const heat = Math.max(0, Math.min(1, (sum - 8) / 13)).toFixed(2);
	return (
		`<span class="${cls}" style="--ink:${ink || "var(--muted)"};--heat:${heat}">` +
		(top ? who : "") + `<span class="t21Lay${dim.cls}"${dim.style}><span class="t21Hand" style="--n:${Math.max(2, cards.length)}">${hand}</span>${call}</span>` + (top ? "" : who) +
		`</span>`
	);
}

// which round is on the table: the last one stays until the next is dealt
function onTable(g, p, seated) {
	const waiting = p.v.phase === "promise" || p.v.phase === "deal";
	const r = p.last >= 0 && (Date.now() < g.rest || (waiting && p.r !== p.last)) ? p.last : p.r;
	return { r, v: seated ? roundOf(g, r, true) : nobody };
}

function table(g, p, { seat, seated, over, winner, keys }) {
	const { r, v } = onTable(g, p, seated);
	const ink = gameColors(g);
	const turn = r === p.r && !over && seated ? p.turn : "";
	const low = seat || "x"; // my own hand is the near one; watching, the host's is
	const row = (s) =>
		seatHtml(g, s, r, v, p.score, {
			mine: s === seat, ink: ink[s], top: s !== low, out: g.left === s || g.left === "both", turn: turn === s,
			dim: dimmed(g, seat && s === seat && turn && turn !== seat),
			call: seat && s !== seat && turn === seat && g.calling === g.turns ? callHtml(g) : "",
		});

	let note = t("game.t21_round", { n: r + 1 });
	if (!seated) note = t("game.t21_rules");
	else if (v.phase === "done") {
		const pk = v.win && pkOf(g, v.win);
		note = !v.win ? t("game.t21_even") : pk === me() ? t("game.t21_you_took") : t("game.t21_took", { name: shortWho(pk, ink[v.win]) });
	}

	let mid = `<span class="t21Mid"><span>${note}</span></span>`;
	if (seat && seated) {
		let news = t("game.t21_round", { n: r + 1 });
		if (over) news = v.phase === "done" ? note : news;
		else if (turn === seat && v.stood[other(seat)]) news = `${shortWho(pkOf(g, other(seat)), ink[other(seat)])} ${t("game.t21_stands")}`;
		const say = over || turn ? "" : v.phase === "done" ? note : t("game.t21_dealing");
		mid = bannerHtml(g, { seat, over, winner, turn, ink, say, news });
	}

	let controls = "";
	if (seat && seated && !over) {
		const mine = turn === seat && v.phase === "play";
		controls = duelButton(g, "stand", t("game.t21_stand"), mine) + duelButton(g, "hit", t("game.t21_hit"), mine);
	} else if (!seated && canSit(g)) controls = duelButton(g, "sit", t("game.duel_sit"));
	else controls = keys;

	return (
		`<span class="t21Table${over ? " t21Ended" : ""}${seat && turn === seat ? " duelGo" : ""}">` +
		row(other(low)) + mid + row(low) +
		clockHtml(g, turn, ink[turn]) +
		(controls ? `<span class="duelKeys">${controls}</span>` : "") +
		`</span>`
	);
}

const nobody = { phase: "promise", hands: { x: [], o: [] }, stood: {}, bust: "", win: null };

// --- the game, as duel.js wants it -------------------------------------------------------------------

const turnOf = (p) => (p.v.phase === "play" && !p.v.drawing ? p.v.turn : "");

const duel = createDuel({
	type: "t21",
	blank(g) {
		g.base = 0; // where this client's view of it begins, and the score there
		g.baseScore = { x: 0, o: 0 };
		g.sides = { x: new Map(), o: new Map() }; // seat -> round -> side
		g.chains = new Map();
		g.restFor = -1;
		g.seen = new Map();
	},
	begin(g, seat) {
		const side = emptySide();
		side.k = promises(chainsOf(g, 0));
		g.sides[seat].set(0, side);
	},
	began: (g, seat) => g.sides[seat].size > 0,
	look(g) {
		const p = progress(g);
		return { ...p, turn: turnOf(p), need: p.v.need, key: p.r };
	},
	doMyPart,
	body(g, seat) {
		const p = progress(g);
		const r = Math.max(g.base, p.r - 1);
		return { r, w: p.before.get(r), p: [r, r + 1].map((n) => g.sides[seat].get(n)).filter(Boolean).map(pack) };
	},
	valid: (d) => Number.isInteger(d.r) && d.r >= 0 && d.r <= ROUND_MAX && Array.isArray(d.p) && d.p.length > 0 && d.p.length <= 2,
	late: (d) => d.r > 0 || d.p[0]?.m?.[0] > 0,
	take,
	forget(g, seat) {
		g.sides[seat].clear();
		g.chains.clear();
	},
	save(g) {
		const sides = (seat) => [...g.sides[seat]].map(([r, side]) => [r, pack(side)]);
		return { restFor: g.restFor, sx: sides("x"), so: sides("o") };
	},
	load(g, s) {
		g.restFor = s.restFor;
		g.back = true;
		for (const [seat, list] of [["x", s.sx], ["o", s.so]]) {
			for (const [r, wire] of list) {
				const side = emptySide();
				if (merge(side, wire, { g: g.g, r, pk: pkOf(g, seat) })) g.sides[seat].set(r, side);
			}
		}
	},
	tap(g, what) {
		if (what === "hit") playGameSound("place");
		act(g, what === "hit" ? "h" : "s");
	},
	botMs: 900,
	think(g, seat) {
		const { hands, stood } = roundOf(g, progress(g).r, true);
		act(g, think21(hands[seat], hands[other(seat)], stood[other(seat)]));
	},
	changed,
	busy: () => t("game.t21_dealing"),
	table,
});
