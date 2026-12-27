// Twenty-one: a duel, best of five, played on a table in the log.
//
// The cards, the rules and why nobody can cheat are in twentyone.js. This is the rest:
// who is sitting down, keeping both players' clients in step, the clock, and the table.
//
// It does not use the board games' machine (games.js). There, a message is the whole
// board and is checked against the last one; here each player only ever speaks for their
// own side, and the two sides are worked out together. So a client's part of the deal
// (showing its half of a card, turning the hole card at the end) happens by itself, and
// a player only sees hit and stand.

import { sha256 } from "https://esm.sh/@noble/hashes@2.0.1/sha2";
import { t } from "../i18n/index.js";
import { onSide } from "../core/side-bus.js";
import { displayNameForPubkey } from "../core/names.js";
import { entries } from "../core/state.js";
import { identity, name } from "../core/session.js";
import { clipText, escapeHtml } from "../core/text.js";
import { SIDE_NAME_MAX, gameColors, gameResolveOpponent, gameScopeTo, gameWhoHtml, newGameId, sideNames } from "./games.js";
import { WINS, chainsFor, emptySide, firstOf, merge, other, pack, playRound, promises, total, useHash } from "../twentyone.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let appendSystem, dismissEntry, pushSystem, rerenderEntryEl, sendSide, sideTarget;
export function wireTwentyOne(app) {
	({ appendSystem, dismissEntry, pushSystem, rerenderEntryEl, sendSide, sideTarget } = app);
}

const utf8 = new TextEncoder();
useHash((s) => Array.from(sha256(utf8.encode(s)), (b) => b.toString(16).padStart(2, "0")).join(""));

const TYPE = "t21";
const TABLE_TTL_MS = 8 * 60_000; // as long as any board stays (see games.js)
const REDRAW_MS = 4 * 60_000; // ...so a long game is put up again before that
const TABLES_MAX = 4;
const TURN_MS = 90_000; // to act; then the seat is lost
const GRACE_MS = 8000; // everybody else gives it this much longer, for a move on its way
const REST_MS = 5000; // the end of a round is looked at before the next is dealt
const SEND_GAP_MS = 700; // readers only take about one a second from anybody
const REPEAT_MS = [2500, 5000, 10_000]; // said again while the other side stays quiet
const ANSWER_MS = 20_000; // for the host to say yes to somebody sitting down
const ROUND_MAX = 60;

const tables = new Map(); // id -> table
let ticker = 0;

const me = () => String(identity.pk || "").toLowerCase();
const isKey = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const pkOf = (g, seat) => (seat === "x" ? g.x : g.o);
// the seat this client is playing. The seed is what says so: without it (another tab,
// another device) there is nothing to play with, and it is a table being watched.
const mySeat = (g) => (!g.seed ? "" : me() === g.x ? "x" : me() === g.o ? "o" : "");

function newTable(id, x, o, scope) {
	return {
		g: id, x, o, scope,
		sure: false, // the host has said who the other seat is
		asked: 0, // when I asked for it, while they have not
		base: 0, baseScore: { x: 0, o: 0 }, // where this client's view of it begins
		sides: { x: new Map(), o: new Map() }, // seat -> round -> side
		seed: "", chains: new Map(),
		since: Date.now(), rest: 0, restFor: -1, left: "",
		sentAt: 0, sendTimer: 0, repeats: 0, entry: null, drawnAt: 0, seen: new Map(), bumpKey: "",
	};
}

function remember(g) {
	tables.set(g.g, g);
	while (tables.size > TABLES_MAX) {
		// the oldest nobody here is playing; failing that the oldest
		const dead = [...tables.values()].find((x) => x !== g && !mySeat(x)) || tables.values().next().value;
		tables.delete(dead.g);
		clearTimeout(dead.sendTimer);
		takeDown(dead);
	}
}

// --- where a game has got to ----------------------------------------------------------

const sideOf = (g, seat, r) => g.sides[seat].get(r) || emptySide();

function chainsOf(g, r) {
	if (!g.chains.has(r)) g.chains.set(r, chainsFor({ g: g.g, r, pk: me() }, g.seed));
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

const seated = (g) => !!g.o && !g.asked && g.sides.o.size > 0;
const isOver = (g, p) => !!p.champ || !!g.left;

// the seats everything is waiting for, whether for a decision or for their client
function waitedOn(g, p) {
	if (!seated(g) || isOver(g, p)) return [];
	return p.v.phase === "play" && !p.v.drawing ? [p.v.turn] : p.v.need;
}

// --- my own part ------------------------------------------------------------------------

// show my halves up to and including number `n` of a chain
function give(side, chains, part, n) {
	if (side[part].length >= n) return;
	side[part] = chains[part].slice(1, n + 1);
}

// Everything my client owes without being asked: promises, halves of cards, the hole card
// once it is all over, and standing on 21. True when there is something to send.
function doMyPart(g) {
	const seat = mySeat(g);
	if (!seat || !g.sides[seat].size || g.left) return false;
	let news = false;
	for (let guard = 0; guard < 24; guard++) {
		const p = progress(g);
		if (p.last > g.restFor) {
			g.restFor = p.last;
			g.rest = Date.now() + REST_MS;
			if (!p.champ) setTimeout(() => settle(g), REST_MS + 30);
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
	if (!seat || isOver(g, p) || g.asked) return;
	if (p.v.phase !== "play" || p.v.drawing || p.v.turn !== seat) return;
	const mine = roundOf(g, p.r, true);
	if (mine.phase !== "play") return;
	const side = g.sides[seat].get(p.r);
	if (what === "h") give(side, chainsOf(g, p.r), "m", mine.hands[seat].length);
	side.a += what;
	g.since = Date.now();
	settle(g, true);
}

// after anything has changed
function settle(g, mustSend = false) {
	if (tables.get(g.g) !== g) return;
	if (doMyPart(g)) {
		g.since = Date.now();
		mustSend = true;
	}
	if (mustSend) {
		g.repeats = 0;
		send(g);
	}
	keep(g);
	draw(g);
	if (!ticker) ticker = setInterval(tick, 1000);
}

// --- sending ------------------------------------------------------------------------------
// My whole side of this round and the last, every time (see twentyone.js for why).

function send(g) {
	if (g.sendTimer) return;
	g.sendTimer = setTimeout(() => {
		g.sendTimer = 0;
		const seat = mySeat(g);
		if (!seat) return;
		const p = progress(g);
		const r = Math.max(g.base, p.r - 1);
		const sides = [r, r + 1].map((n) => g.sides[seat].get(n)).filter(Boolean);
		g.sentAt = Date.now();
		sendSide(TYPE, { g: g.g, x: g.x, o: g.o, n: name, r, w: p.before.get(r), p: sides.map(pack) }, gameScopeTo(g.scope));
	}, Math.max(0, g.sentAt + SEND_GAP_MS - Date.now()));
}

function repeat(g) {
	if (Date.now() - g.sentAt < REPEAT_MS[Math.min(g.repeats, REPEAT_MS.length - 1)]) return;
	g.repeats++;
	send(g);
}

// --- hearing the others ---------------------------------------------------------------------

function apply(d, meta) {
	const from = String(meta.pubkey || "").toLowerCase();
	if (meta.mine || from === me()) return; // what I do is done here before it is sent
	const id = typeof d.g === "string" && /^[0-9a-f]{4,16}$/.test(d.g) ? d.g : "";
	const o = d.o || "";
	if (!id || !isKey(d.x) || (o && !isKey(o)) || o === d.x || (from !== d.x && from !== o)) return;
	if (!Number.isInteger(d.r) || d.r < 0 || d.r > ROUND_MAX || !Array.isArray(d.p) || !d.p.length || d.p.length > 2) return;
	const at = Number(meta.createdAt);
	if (at > 0 && Date.now() / 1000 - at > TABLE_TTL_MS / 1000) return; // history, not a game
	if (typeof d.n === "string" && d.n.trim()) sideNames.set(from, clipText(d.n.trim(), SIDE_NAME_MAX));
	const score = Array.isArray(d.w) && d.w.length === 2 && d.w.every((n) => Number.isInteger(n) && n >= 0 && n < WINS) ? d.w : [0, 0];

	let g = tables.get(id) || revive(id);
	if (!g) {
		// a game of mine that this tab knows nothing about is one it cannot play
		if (d.x === me() || (o === me() && (d.r > 0 || d.p[0]?.m?.[0] > 0))) return;
		g = newTable(id, d.x, o, meta.scope || null);
		g.base = d.r;
		g.baseScore = { x: score[0], o: score[1] };
	}
	if (d.x !== g.x) return;

	let news = !tables.has(id);
	let answer = false;
	if (from === g.x) {
		// only the host says who the other player is, and says it once
		if (o && o !== g.o) {
			if (g.sure) return;
			if (g.asked) lostSeat(g);
			g.o = o;
			g.sides.o.clear();
			news = true;
		}
		if (o) {
			if (g.asked) news = true;
			g.sure = true;
			g.asked = 0;
		}
	} else if (!g.o) {
		if (g.x !== me()) return; // somebody asking to sit down; the host will say
		g.o = from;
		g.sure = answer = news = true;
	} else if (g.o !== from) return;

	const seat = from === g.x ? "x" : "o";
	const p = progress(g);
	// a watcher who missed too much picks it up from here
	if (!mySeat(g) && d.r > p.r && !g.sides[seat].has(p.r)) {
		g.base = d.r;
		g.baseScore = { x: score[0], o: score[1] };
	}
	d.p.forEach((wire, i) => {
		const r = d.r + i;
		if (r < g.base || r > Math.max(p.r, g.base) + 1 || r > ROUND_MAX) return;
		const side = sideOf(g, seat, r);
		if (!merge(side, wire, { g: id, r, pk: from })) return;
		g.sides[seat].set(r, side);
		news = true;
	});
	if (!news) {
		// they are repeating themselves, so they are waiting for something they have not
		// heard - unless I am the one waiting
		if (mySeat(g) && !waitedOn(g, p).includes(seat) && Date.now() - g.sentAt > 2000) send(g);
		return;
	}
	if (g.left) return;
	g.since = Date.now();
	if (!tables.has(id)) remember(g);
	settle(g, answer);
}
onSide(TYPE, apply);

function lostSeat(g) {
	g.asked = 0;
	g.seed = "";
	g.chains.clear();
}

// --- time ----------------------------------------------------------------------------------
// Nobody's clock is the right one, so each client keeps its own: a seat that has been
// waited on too long is lost. The player it is about is the first to be told.

function tick() {
	let live = false;
	const now = Date.now();
	for (const g of tables.values()) {
		const p = progress(g);
		if (isOver(g, p)) continue;
		if (g.asked) {
			live = true;
			if (now - g.asked > ANSWER_MS) {
				lostSeat(g);
				g.o = "";
				g.sides.o.clear();
				appendSystem(t("game.t21_nohost"));
				draw(g);
			} else repeat(g);
			continue;
		}
		const waited = waitedOn(g, p);
		if (!waited.length) continue;
		live = true;
		const seat = mySeat(g);
		const myTurn = p.v.phase === "play" && !p.v.drawing && p.v.turn === seat;
		const late = waited.filter((s) => s !== seat || myTurn);
		const elapsed = now - Math.max(g.since, g.rest);
		if (late.length && elapsed > TURN_MS + (late[0] === seat ? 0 : GRACE_MS)) {
			g.left = late.length > 1 ? "both" : late[0];
			keep(g);
			draw(g);
			continue;
		}
		if (seat && late.length && !myTurn) repeat(g);
		if (now - g.drawnAt > REDRAW_MS) draw(g, true);
		else if (g.entry) g.entry.html = tableHtml(g); // where the clock is, for the next redraw
	}
	if (!live) {
		clearInterval(ticker);
		ticker = 0;
	}
}

// --- a reload in the middle of a game ----------------------------------------------------------
// This tab's own, so two tabs never play the same hand differently. It comes back when the
// other player is next heard from, which is within ten seconds while they wait.

const keepKey = (id) => `glub_t21_${id}`;

function keep(g) {
	if (!mySeat(g)) return;
	try {
		if (isOver(g, progress(g))) {
			sessionStorage.removeItem(keepKey(g.g));
			return;
		}
		const sides = (seat) => [...g.sides[seat]].map(([r, side]) => [r, pack(side)]);
		sessionStorage.setItem(
			keepKey(g.g),
			JSON.stringify({ x: g.x, o: g.o, scope: g.scope, seed: g.seed, sure: g.sure, asked: g.asked, restFor: g.restFor, sx: sides("x"), so: sides("o") }),
		);
	} catch {}
}

function revive(id) {
	try {
		const s = JSON.parse(sessionStorage.getItem(keepKey(id)) || "null");
		if (!s || (s.x !== me() && s.o !== me())) return null;
		signIn();
		const g = newTable(id, s.x, s.o, s.scope);
		Object.assign(g, { seed: s.seed, sure: s.sure, asked: s.asked, restFor: s.restFor });
		for (const [seat, list] of [["x", s.sx], ["o", s.so]]) {
			for (const [r, wire] of list) {
				const side = emptySide();
				if (merge(side, wire, { g: id, r, pk: pkOf(g, seat) })) g.sides[seat].set(r, side);
			}
		}
		return g;
	} catch {
		return null;
	}
}

// --- sitting down --------------------------------------------------------------------------------

// my own handle at the table, which nobody else is going to tell me
const signIn = () => sideNames.set(me(), clipText(String(name || ""), SIDE_NAME_MAX));

function newSeed() {
	return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
}

// down with a secret of my own and the first round promised, which is what tells the rest
function takeSeat(g, seat) {
	g.seed = newSeed();
	const side = emptySide();
	side.k = promises(chainsOf(g, 0));
	g.sides[seat].set(0, side);
	g.since = Date.now();
	settle(g, true);
}

export function twentyOneStart(arg = "") {
	const scope = sideTarget(null);
	if (!scope) {
		appendSystem(t("game.nowhere"));
		return;
	}
	let o = "";
	if (arg.trim()) {
		const found = gameResolveOpponent(arg);
		if (found.error) {
			appendSystem(t(`game.${found.error}`, { name: clipText(found.who || "", SIDE_NAME_MAX) }));
			return;
		}
		o = found.pk;
	}
	signIn();
	const g = newTable(newGameId(), me(), o, scope);
	g.sure = !!o;
	remember(g);
	takeSeat(g, "x");
}

function sitDown(g) {
	if (g.x === me() || mySeat(g) || seated(g) || (g.o && g.o !== me())) return;
	signIn();
	if (!g.o) g.asked = Date.now();
	g.o = me();
	takeSeat(g, "o");
}

export function twentyOneTap(id, what) {
	const g = tables.get(id);
	if (!g) return;
	if (what === "sit") sitDown(g);
	else act(g, what === "hit" ? "h" : "s");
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

function seatHtml(g, seat, r, v, score, { mine, ink, top, turn, out }) {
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
		(top ? who : "") + `<span class="t21Hand" style="--n:${Math.max(2, cards.length)}">${hand}</span>` + (top ? "" : who) +
		`</span>`
	);
}

// just the name, for the line between the hands: both players are there in full above and
// below it, and it is the name that gives way when there is no room, not the news
const shortWho = (pk, ink) =>
	`<span class="t21Short" style="color:${ink}">@${escapeHtml(sideNames.get(pk) || displayNameForPubkey(pk))}</span>`;

const nobody = { phase: "promise", hands: { x: [], o: [] }, stood: {}, bust: "", win: null };

// which round is on the table: the last one stays until the next is dealt
function onTable(g, p) {
	const waiting = p.v.phase === "promise" || p.v.phase === "deal";
	const r = p.last >= 0 && (Date.now() < g.rest || (waiting && p.r !== p.last)) ? p.last : p.r;
	return { r, v: seated(g) ? roundOf(g, r, true) : nobody };
}

function stateText(g, p) {
	const winner = g.left && g.left !== "both" ? other(g.left) : p.champ;
	if (g.left === "both") return t("game.t21_empty");
	if (winner) {
		const won = pkOf(g, winner) === me() ? t("game.you_win") : t("game.win", { name: gameWhoHtml(pkOf(g, winner)) });
		return g.left ? `${t("game.t21_left", { name: gameWhoHtml(pkOf(g, g.left), { self: true }) })}, ${won}` : won;
	}
	if (g.asked) return t("game.t21_asking");
	if (!seated(g)) return g.o ? t("game.t21_waiting", { name: gameWhoHtml(g.o, { self: true }) }) : t("game.t21_open");
	if (p.v.phase === "play" && !p.v.drawing) return t("game.turn", { name: gameWhoHtml(pkOf(g, p.v.turn), { self: true }) });
	return t("game.t21_dealing");
}

function headHtml(g, p) {
	const head = t("game.head", {
		game: t("game.t21"),
		a: gameWhoHtml(g.x),
		b: g.o ? gameWhoHtml(g.o) : escapeHtml(t("game.seat_open")),
		state: stateText(g, p),
	});
	return `<span class="ts">* ${head} *</span>`;
}

function tableHtml(g) {
	const p = progress(g);
	const seat = mySeat(g);
	const { r, v } = onTable(g, p);
	const ink = gameColors(g);
	const over = isOver(g, p);
	const live = r === p.r && p.v.phase === "play" && !over;
	const low = seat || "x"; // my own hand is the near one; watching, the host's is
	const button = (what, label, on = true) =>
		`<button class="t21Btn t21-${what}" type="button" data-game="${TYPE}" data-game-id="${escapeHtml(g.g)}" data-game-at="${what}"${on ? "" : " disabled"}>${escapeHtml(label)}</button>`;

	// the round being looked at has been counted only once it is over
	const row = (s) =>
		seatHtml(g, s, r, v, p.score, {
			mine: s === seat, ink: ink[s], top: s !== low, out: g.left === s || g.left === "both",
			turn: live && !p.v.drawing && p.v.turn === s,
		});

	let note = t("game.t21_round", { n: r + 1 });
	if (!seated(g)) note = t("game.t21_rules");
	else if (v.phase === "done") {
		const pk = v.win && pkOf(g, v.win);
		note = !v.win ? t("game.t21_even") : pk === me() ? t("game.t21_you_took") : t("game.t21_took", { name: shortWho(pk, ink[v.win]) });
	}

	let controls = "";
	if (seat && seated(g) && !over) {
		const mine = live && !p.v.drawing && p.v.turn === seat && v.phase === "play";
		controls = button("stand", t("game.t21_stand"), mine) + button("hit", t("game.t21_hit"), mine);
	} else if (!seated(g) && !seat && (!g.o || g.o === me())) controls = button("sit", t("game.t21_sit"));

	let clock = "";
	if (live && !p.v.drawing) {
		const spent = Math.min(TURN_MS, Date.now() - Math.max(g.since, g.rest));
		clock = `<span style="animation-duration:${TURN_MS}ms;animation-delay:${-Math.round(spent)}ms;background:${ink[p.v.turn] || "var(--accent)"}"></span>`;
	}
	return (
		`${headHtml(g, p)}\n<span class="t21Table${over ? " t21Ended" : ""}">` +
		row(other(low)) + `<span class="t21Mid"><span>${note}</span></span>` + row(low) +
		`<span class="t21Clock">${clock}</span>` +
		(controls ? `<span class="t21Keys">${controls}</span>` : "") +
		`</span>`
	);
}

function takeDown(g) {
	if (!g.entry) return;
	const el = g.entry.el;
	dismissEntry(g.entry);
	el?.remove(); // its replacement is already on its way: two tables fading past each other is a mess
	g.entry = null;
}

// Redrawn where it is for everything the clients do between themselves, and brought down
// to the bottom of the log for what a person would want to see: a turn, a new round, the end.
function draw(g, again = false) {
	const p = progress(g);
	const html = tableHtml(g);
	const over = isOver(g, p);
	const brief = over ? "" : headHtml(g, p);
	const key = [seated(g), p.r, p.v.phase === "play" && !p.v.drawing ? p.v.turn : "", over].join();
	const up = g.entry && entries.includes(g.entry);
	const last = up && entries[entries.length - 1] === g.entry;
	if (up && !again && (last || key === g.bumpKey)) {
		g.entry.html = html;
		g.entry.brief = brief;
		rerenderEntryEl(g.entry);
	} else {
		takeDown(g);
		g.entry = pushSystem(html, TABLE_TTL_MS, g.scope, brief);
		g.drawnAt = Date.now();
	}
	g.bumpKey = key;
	// the same table with its cards at rest, for whenever the log is next redrawn whole
	clearTimeout(g.calmTimer);
	g.calmTimer = setTimeout(() => {
		if (g.entry) g.entry.html = tableHtml(g);
	}, DEAL_MS + DEAL_STEP_MS * 4 + 100);
}
