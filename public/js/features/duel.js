// Two people at a table: what twenty-one and sea battle have in common.
//
// Both are games with secrets, and neither uses the board games' machine (games.js).
// There, a message is the whole board and is checked against the last one; here each
// player only ever speaks for their own side, which only grows, and the two sides are
// worked out together. So a message lost, doubled or late costs nothing, and what a
// player's client owes the other (its half of a card, the answer to a shot) is given
// without the player having to do anything.
//
// This is who is sitting down, keeping both clients in step, the clock, a reload in the
// middle, and where the table is in the log. A game brings the rest:
//
//   type                its name on the wire, and in the i18n `game` block
//   blank(g)            its own state on a new table
//   prepare(g)          optional: something to do before sitting down (placing ships)
//   begin(g, seat)      my first promise, made as I sit down
//   began(g, seat)      whether that seat has made theirs
//   look(g)             { champ, turn, need, foul } - who has won; whose PLAYER is waited
//                       for; whose CLIENTS are
//   doMyPart(g, seat)   what my client owes; true if that was anything
//   body(g, seat)       my side, to send
//   valid(d), late(d)   whether a message is one, and whether its game is under way
//   take(g, seat, d, from, fresh)   take that seat's side in; true if there was news
//   forget(g, seat)     somebody else has that seat now
//   save(g), load(g, s) for a reload
//   tap(g, what)        a button on the table that is not about sitting down
//   changed(g, look, at)  optional: something may have happened in a game I am playing, and
//                       is about to be drawn: the sounds of it, and announceTurn
//   table(g, look, at)  the table's html, and `busy(g, look)` a word for between turns

import { sha256 } from "https://esm.sh/@noble/hashes@2.0.1/sha2";
import { t } from "../i18n/index.js";
import { onSide } from "../core/side-bus.js";
import { displayNameForPubkey } from "../core/names.js";
import { entries } from "../core/state.js";
import { identity, name } from "../core/session.js";
import { clipText, escapeHtml } from "../core/text.js";
import { gameSoundOn, gameSoundWanted, playGameSound, setGameSound, wakeGameSound } from "./game-sounds.js";
import { BOT_NAME, SIDE_NAME_MAX, gameResolveOpponent, gameScopeTo, gameWhoHtml, knowBot, newBot, newGameId, sideNames } from "./games.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
export let appendSystem, dismissEntry, pushSystem, rerenderEntryEl, sendSide, sideTarget, stayAtBottom;
export function wireDuels(app) {
	({ appendSystem, dismissEntry, pushSystem, rerenderEntryEl, sendSide, sideTarget, stayAtBottom } = app);
	// once everything else has started: games that are only on this device
	setTimeout(() => duels.forEach((d) => d.resume?.()), 0);
}

const utf8 = new TextEncoder();
export const sha = (s) => Array.from(sha256(utf8.encode(s)), (b) => b.toString(16).padStart(2, "0")).join("");

export const TABLE_TTL_MS = 8 * 60_000; // as long as any board stays (see games.js)
const REDRAW_MS = 4 * 60_000; // ...so a long game is put up again before that
const TABLES_MAX = 4; // of each game
export const TURN_MS = 90_000; // to act; then the seat is lost
const GRACE_MS = 8000; // everybody else gives it this much longer, for a move on its way
export const SEND_GAP_MS = 700; // readers only take about one a second from anybody
export const REPEAT_MS = [2500, 5000, 10_000]; // said again while the other side stays quiet
export const ANSWER_MS = 20_000; // for the host to say yes to somebody sitting down

const duels = new Map(); // type -> duel
let ticker = 0;

export const me = () => String(identity.pk || "").toLowerCase();
export const isKey = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
export const other = (seat) => (seat === "x" ? "o" : "x");
export const pkOf = (g, seat) => (seat === "x" ? g.x : g.o);
// the seat this client is playing. The seed is what says so: without it (another tab,
// another device) there is nothing to play with, and it is a table being watched.
export const mySeat = (g) => (!g.seed ? "" : playerOf(g) === g.x ? "x" : playerOf(g) === g.o ? "o" : "");
// who a table is being played by here: me, or a bot at its own copy of it (see playBot)
export const playerOf = (g) => g.as || me();
export const canSit = (g) => g.x !== me() && !mySeat(g) && !g.placing && (!g.o || g.o === me());

// my own handle at the table, which nobody else is going to tell me
export const signIn = () => sideNames.set(me(), clipText(String(name || ""), SIDE_NAME_MAX));

// just the name, for a line with little room: it is the name that gives way there, not
// the news. The players are on the table in full anyway.
export const shortWho = (pk, ink) =>
	`<span class="duelShort" style="color:${ink}">@${escapeHtml(sideNames.get(pk) || displayNameForPubkey(pk))}</span>`;

export const duelButton = (g, what, label, on = true) =>
	`<button class="duelBtn duel-${what}" type="button" data-game="${g.type}" data-game-id="${escapeHtml(g.g)}" data-game-at="${what}"${on ? "" : " disabled"}>${escapeHtml(label)}</button>`;

export function clockHtml(g, turn, ink) {
	if (!turn || g.bot) return `<span class="duelClock"></span>`;
	const spent = Math.min(TURN_MS, Date.now() - Math.max(g.since, g.rest));
	return `<span class="duelClock"><span style="animation-duration:${TURN_MS}ms;animation-delay:${-Math.round(spent)}ms;background:${ink || "var(--accent)"}"></span></span>`;
}

// --- whose turn, said so it cannot be missed ------------------------------------------------
// A banner that fills in when it is yours and is an empty frame when it is not, words that
// cross the table as it arrives, what is not for you to touch gone dim, and a sound.

const CALL_MS = 1700;
const DIM_MS = 400;
export const BEAT_MS = 1400;

// Told by a game's `changed` whenever it is somebody's turn; `turn` is empty while the
// clients are busy, which does not count as it having gone. `wait`: seconds until whatever
// led to it has been seen and heard. True if I was told.
export function announceTurn(g, turn, seat, over, wait = 0) {
	if (over) g.toldTurn = "";
	if (over || !turn || turn === g.toldTurn) return false;
	g.toldTurn = turn;
	g.turns = (g.turns || 0) + 1;
	g.callWait = wait * 1000;
	if (turn !== seat) return false;
	playGameSound("turn", { wait, away: true });
	callBack();
	return true;
}

// a tab in the background says so where it can be seen
let title = "";
function callBack() {
	if (!document.hidden || title) return;
	title = document.title;
	document.title = `● ${t("game.duel_yours")}`;
}
document.addEventListener("visibilitychange", () => {
	if (document.hidden || !title) return;
	document.title = title;
	title = "";
});

export function callHtml(g, more = "") {
	const style = movement(g, `call:${g.turns}`, CALL_MS, g.callWait);
	return style ? `<span class="duelCall" style="${style}">${t("game.duel_yours")}${more && `<small>${more}</small>`}</span>` : "";
}

export function dimmed(g, on) {
	const style = on ? movement(g, `dim:${g.turns}`, DIM_MS, 900) : "";
	return { cls: on ? ` duelWait${style ? " duelDimming" : ""}` : "", style: style ? ` style="${style}"` : "" };
}

export function soundButton(g) {
	const on = gameSoundOn();
	return (
		`<button class="duelSound" type="button" data-game="${g.type}" data-game-id="${escapeHtml(g.g)}" data-game-at="sound" aria-pressed="${on}" aria-label="${t("game.duel_sound")}">` +
		`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
		`<path d="M3 9v6h4l5 4V5L7 9z" fill="currentColor"/><path d="${on ? "M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" : "M16.5 9.5l5 5M21.5 9.5l-5 5"}"/></svg></button>`
	);
}

// `say` where a game has something better than whose turn it is; `news` is the line under it
export function bannerHtml(g, { seat, over, winner, turn, ink, say = "", news }) {
	const live = !over && turn === seat;
	const won = over && winner === seat;
	let text = say;
	if (over) text = t(!winner ? "game.duel_empty" : won ? "game.you_win" : "game.duel_lost");
	else if (!say) text = live ? t("game.duel_yours") : t("game.duel_theirs", { name: shortWho(pkOf(g, turn), ink[turn]) });
	return (
		`<span class="duelBanner${live ? " duelYours" : won ? " duelWon" : ""}" style="--beat:-${Date.now() % BEAT_MS}ms">` +
		`<span class="duelSay"><b>${text}</b><span class="duelNews">${news}</span></span>${soundButton(g)}</span>`
	);
}

export function newSeed() {
	return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function createDuel(kind) {
	const tables = new Map(); // id -> table

	function newTable(id, x, o, scope) {
		const g = {
			type: kind.type, g: id, x, o, scope,
			sure: false, // the host has said who the other seat is
			asked: 0, // when I asked for it, while they have not
			placing: null, // getting ready to sit down
			seed: "", since: Date.now(), rest: 0, left: "",
			sentAt: 0, sendTimer: 0, repeats: 0, entry: null, drawnAt: 0, bumpKey: "",
			as: "", bot: null, withBot: false, botTimer: 0, // playing a bot: its copy of the table
		};
		kind.blank(g);
		return g;
	}

	function remember(g) {
		tables.set(g.g, g);
		while (tables.size > TABLES_MAX) {
			// the oldest nobody here is playing; failing that the oldest
			const dead = [...tables.values()].find((x) => x !== g && !mySeat(x) && !x.placing) || tables.values().next().value;
			tables.delete(dead.g);
			clearTimeout(dead.sendTimer);
			clearTimeout(dead.botTimer);
			takeDown(dead);
		}
	}

	const seated = (g) => !!g.o && !g.asked && kind.began(g, "x") && kind.began(g, "o");
	const isOver = (g, p) => !!p.champ || !!g.left;
	const winnerOf = (g, p) => (g.left ? (g.left === "both" ? "" : other(g.left)) : p.champ);
	// how things stand, for the game to draw
	const standing = (g, p) => ({ seat: mySeat(g), seated: seated(g), over: isOver(g, p), winner: winnerOf(g, p), keys: botKeys(g, p) });
	// the seats everything is waiting for, whether for a decision or for their client
	const waitedOn = (g, p) => (!seated(g) || isOver(g, p) ? [] : p.turn ? [p.turn] : p.need);

	// after anything has changed
	function settle(g, mustSend = false) {
		if (tables.get(g.g) !== g) return;
		const seat = mySeat(g);
		if (seat && kind.began(g, seat) && !g.left && kind.doMyPart(g, seat)) {
			g.since = Date.now();
			mustSend = true;
		}
		if (mustSend) {
			g.repeats = 0;
			send(g);
		}
		botSoon(g);
		keep(g);
		draw(g);
		keepTime();
	}

	// --- sending ---------------------------------------------------------------------------

	function send(g) {
		if (g.sendTimer || g.bot || g.withBot) return;
		g.sendTimer = setTimeout(() => {
			g.sendTimer = 0;
			const seat = mySeat(g);
			if (!seat || g.bot) return;
			g.sentAt = Date.now();
			sendSide(kind.type, { g: g.g, x: g.x, o: g.o, n: name, ...kind.body(g, seat) }, gameScopeTo(g.scope));
		}, Math.max(0, g.sentAt + SEND_GAP_MS - Date.now()));
	}

	function repeat(g) {
		if (Date.now() - g.sentAt < REPEAT_MS[Math.min(g.repeats, REPEAT_MS.length - 1)]) return;
		g.repeats++;
		send(g);
	}

	// --- hearing the others -------------------------------------------------------------------

	function apply(d, meta) {
		const from = String(meta.pubkey || "").toLowerCase();
		if (meta.mine || from === me()) return; // what I do is done here before it is sent
		const id = typeof d.g === "string" && /^[0-9a-f]{4,16}$/.test(d.g) ? d.g : "";
		const o = d.o || "";
		const held = id && tables.get(id);
		if (held && d.off) {
			// the host is not waiting for anybody after all
			if (from !== held.x || held.bot || isOver(held, kind.look(held))) return;
			if (mySeat(held) || held.placing) appendSystem(t("game.duel_nohost"));
			drop(held);
			return;
		}
		if (held && held.bot) {
			withdraw(held); // somebody who has not heard
			return;
		}
		if (!id || !isKey(d.x) || (o && !isKey(o)) || o === d.x || (from !== d.x && from !== o)) return;
		if (!kind.valid(d)) return;
		const at = Number(meta.createdAt);
		if (at > 0 && Date.now() / 1000 - at > TABLE_TTL_MS / 1000) return; // history, not a game
		if (typeof d.n === "string" && d.n.trim()) sideNames.set(from, clipText(d.n.trim(), SIDE_NAME_MAX));

		let g = tables.get(id) || revive(id);
		const fresh = !g;
		if (!g) {
			// a game of mine that this tab knows nothing about is one it cannot play
			if (d.x === me() || (o === me() && kind.late(d))) return;
			g = newTable(id, d.x, o, meta.scope || null);
		}
		if (d.x !== g.x) return;

		let news = !tables.has(id);
		let answer = false;
		if (from === g.x) {
			// only the host says who the other player is, and says it once
			if (o && o !== g.o) {
				if (g.sure) return;
				if (g.asked) lostSeat(g);
				if (g.placing) {
					g.placing = null;
					appendSystem(t("game.duel_taken"));
				}
				g.o = o;
				kind.forget(g, "o");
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
		if (kind.take(g, seat, d, from, fresh)) news = true;
		if (!news) {
			// they are repeating themselves, so they are waiting for something they have not
			// heard - unless I am the one waiting
			if (mySeat(g) && !waitedOn(g, kind.look(g)).includes(seat) && Date.now() - g.sentAt > 2000) send(g);
			return;
		}
		if (g.left) return;
		g.since = Date.now();
		if (!tables.has(id)) remember(g);
		settle(g, answer);
	}
	onSide(kind.type, apply);

	function drop(g) {
		clearTimeout(g.sendTimer);
		clearTimeout(g.botTimer);
		tables.delete(g.g);
		takeDown(g);
	}

	// --- against a bot ------------------------------------------------------------------------
	// A bot sits at a table of its own, with its own secret, and the two tables tell each other
	// exactly what two clients would. So it knows of my hand or my ships what anybody else
	// would, and there is nothing here that has to remember not to look. None of it is sent.

	const HEARD_MS = 250; // for word to get across: a shot is in the air, a card on its way
	const withdraw = (g) => sendSide(kind.type, { g: g.g, x: g.x, off: 1 }, gameScopeTo(g.scope));

	function playBot(g) {
		if (g.x !== me() || !g.seed || g.o || g.bot) return;
		clearTimeout(g.sendTimer);
		g.sendTimer = 0;
		if (!g.withBot) withdraw(g);
		g.o = newBot(BOT_NAME);
		g.sure = true;
		const b = (g.bot = botTable(g));
		b.seed = newSeed();
		kind.prepare?.(b);
		kind.begin(b, "o");
		b.placing = null;
		g.since = Date.now();
		settle(g);
	}
	function botTable(g) {
		const b = newTable(g.g, g.x, g.o, g.scope);
		b.as = g.o;
		b.sure = true;
		return b;
	}
	function again(old) {
		if (!old.bot || !isOver(old, kind.look(old))) return;
		drop(old);
		const g = newTable(newGameId(), me(), "", old.scope);
		g.withBot = true;
		remember(g);
		comeToTable(g);
	}

	const tell = (from, to) => kind.take(to, mySeat(from), JSON.parse(JSON.stringify(kind.body(from, mySeat(from)))), playerOf(from), false);

	function botSoon(g, wait = HEARD_MS) {
		if (!g.bot || g.botTimer) return;
		g.botTimer = setTimeout(() => {
			g.botTimer = 0;
			if (tables.get(g.g) === g) botHears(g);
		}, wait);
	}
	function botHears(g) {
		const b = g.bot;
		const seat = mySeat(b);
		tell(g, b);
		while (kind.doMyPart(b, seat)); // whatever its client owes
		if (tell(b, g)) {
			g.since = Date.now();
			settle(g);
			return;
		}
		if (isOver(g, kind.look(g)) || kind.look(b).turn !== seat || g.rest > Date.now()) return;
		g.botTimer = setTimeout(() => {
			g.botTimer = 0;
			if (tables.get(g.g) !== g || kind.look(b).turn !== seat) return;
			kind.think(b, seat);
			botSoon(g, 0);
		}, kind.botMs);
	}

	// a bot while nobody has sat down, another game once one is over
	function botKeys(g, p) {
		const what = g.bot && isOver(g, p) ? "again" : g.x === me() && g.seed && !g.o && !g.withBot ? "play" : "";
		return what && duelButton(g, `bot${what}`, t(`game.bot_${what}`));
	}

	function lostSeat(g) {
		g.asked = 0;
		g.seed = "";
	}

	// --- time -----------------------------------------------------------------------------------
	// Nobody's clock is the right one, so each client keeps its own: a seat that has been
	// waited on too long is lost. The player it is about is the first to be told.

	// one second on; true while there is anything here to keep time for
	function second() {
		let live = false;
		const now = Date.now();
		for (const g of tables.values()) {
			const p = kind.look(g);
			if (isOver(g, p)) continue;
			if (g.bot) {
				// no clock; and kept in the log, but not for ever after somebody has walked away
				if (now - g.since > 30 * 60_000) continue;
				live = true;
				botSoon(g);
				if (now - g.drawnAt > REDRAW_MS) draw(g, true);
				continue;
			}
			if (g.asked) {
				live = true;
				if (now - g.asked > ANSWER_MS) {
					lostSeat(g);
					g.o = "";
					kind.forget(g, "o");
					appendSystem(t("game.duel_nohost"));
					draw(g);
				} else repeat(g);
				continue;
			}
			const waited = waitedOn(g, p);
			if (!waited.length) continue;
			live = true;
			const seat = mySeat(g);
			const myTurn = !!seat && p.turn === seat;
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
			else if (g.entry) g.entry.html = html(g); // where the clock is, for the next redraw
		}
		return live;
	}

	// --- a reload in the middle of a game ---------------------------------------------------------
	// This tab's own, so two tabs never play the same hand differently. It comes back when the
	// other player is next heard from, which is within ten seconds while they wait.

	const keepKey = (id) => `glub_${kind.type}_${id}`;

	function keep(g) {
		if (!mySeat(g)) return;
		try {
			if (isOver(g, kind.look(g))) sessionStorage.removeItem(keepKey(g.g));
			else {
				const { x, o, scope, seed, sure, asked } = g;
				sessionStorage.setItem(keepKey(g.g), JSON.stringify({ x, o, scope, seed, sure, asked, ...kind.save(g), bot: g.bot && { seed: g.bot.seed, ...kind.save(g.bot) } }));
			}
		} catch {}
	}

	function revive(id) {
		try {
			const s = JSON.parse(sessionStorage.getItem(keepKey(id)) || "null");
			if (!s || (s.x !== me() && s.o !== me())) return null;
			signIn();
			const g = newTable(id, s.x, s.o, s.scope);
			Object.assign(g, { seed: s.seed, sure: s.sure, asked: s.asked });
			kind.load(g, s);
			if (s.bot) {
				knowBot(g.o, BOT_NAME);
				g.bot = botTable(g);
				g.bot.seed = s.bot.seed;
				kind.load(g.bot, s.bot);
			}
			return g;
		} catch {
			return null;
		}
	}

	// Nobody will send word of a game that is only here, so after a reload it is looked for.
	function resume() {
		for (const key of Object.keys(sessionStorage)) {
			const id = key.startsWith(keepKey("")) ? key.slice(keepKey("").length) : "";
			if (!id || tables.has(id) || !/"bot":\{/.test(sessionStorage.getItem(key))) continue;
			const g = revive(id);
			if (!g?.bot) continue;
			remember(g);
			settle(g);
		}
	}

	// --- sitting down --------------------------------------------------------------------------------

	// down with a secret of my own and a first promise made, which is what tells the rest
	function sitDown(g) {
		const seat = g.x === me() ? "x" : "o";
		if (mySeat(g) || (seat === "o" && g.o && g.o !== me())) return;
		signIn();
		if (seat === "o" && !g.o) g.asked = Date.now();
		if (seat === "o") g.o = me();
		g.seed = newSeed();
		kind.begin(g, seat);
		g.placing = null;
		g.since = Date.now();
		settle(g, true);
		if (g.withBot) playBot(g);
	}

	// ...or first whatever the game wants done before that
	function comeToTable(g) {
		if (!kind.prepare) {
			sitDown(g);
			return;
		}
		signIn();
		kind.prepare(g);
		draw(g);
	}

	function start(arg = "") {
		wakeGameSound(); // a command typed is as good as a tap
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
		const g = newTable(newGameId(), me(), o, scope);
		g.sure = !!o;
		remember(g);
		comeToTable(g);
	}

	function tap(id, what) {
		const g = tables.get(id);
		if (!g) return;
		if (what === "sound") setGameSound(!gameSoundOn());
		wakeGameSound();
		if (what === "sound") {
			playGameSound("aim");
			draw(g);
		} else if (what === "sit") {
			if (canSit(g)) comeToTable(g);
		} else if (what === "ready") {
			if (g.placing) sitDown(g);
		} else if (what === "botplay") playBot(g);
		else if (what === "botagain") again(g);
		else kind.tap(g, what);
	}

	// --- the table in the log ----------------------------------------------------------------------------

	function stateText(g, p) {
		const winner = winnerOf(g, p);
		if (g.left === "both") return t("game.duel_empty");
		if (winner) {
			const won = pkOf(g, winner) === me() ? t("game.you_win") : t("game.win", { name: gameWhoHtml(pkOf(g, winner)) });
			return g.left ? `${t("game.duel_left", { name: gameWhoHtml(pkOf(g, g.left), { self: true }) })}, ${won}` : won;
		}
		if (g.placing) return t("game.duel_placing");
		if (g.asked) return t("game.duel_asking");
		if (!seated(g)) return g.o ? t("game.duel_waiting", { name: gameWhoHtml(g.o, { self: true }) }) : t("game.duel_open");
		if (p.turn) return t("game.turn", { name: gameWhoHtml(pkOf(g, p.turn), { self: true }) });
		return kind.busy(g, p);
	}

	function headHtml(g, p) {
		const head = t("game.head", {
			game: t(`game.${kind.type}`),
			a: gameWhoHtml(g.x),
			b: g.o ? gameWhoHtml(g.o) : escapeHtml(t("game.seat_open")),
			state: stateText(g, p),
		});
		return `<span class="ts">* ${head} *</span>`;
	}

	const html = (g, p = kind.look(g)) => `${headHtml(g, p)}\n${kind.table(g, p, standing(g, p))}`;

	function takeDown(g) {
		if (!g.entry) return;
		const el = g.entry.el;
		dismissEntry(g.entry);
		el?.remove(); // its replacement is already on its way: two tables fading past each other is a mess
		g.entry = null;
	}

	// Redrawn where it is for everything the clients do between themselves, and brought down
	// to the bottom of the log for what a person would want to see: a turn, the end.
	function draw(g, again = false) {
		const p = kind.look(g);
		const at = standing(g, p);
		// a game being watched is silent
		if (at.seat && at.seated) kind.changed?.(g, p, at);
		listenForTaps();
		const full = html(g, p);
		const over = isOver(g, p);
		const brief = over ? "" : headHtml(g, p);
		const key = [seated(g), p.key || "", p.turn, over].join();
		const up = g.entry && entries.includes(g.entry);
		const last = up && entries[entries.length - 1] === g.entry;
		if (up && !again && (last || key === g.bumpKey)) {
			g.entry.html = full;
			g.entry.brief = brief;
			rerenderEntryEl(g.entry);
			stayAtBottom(); // it may have grown: a table being set is smaller than one in play
		} else {
			takeDown(g);
			g.entry = pushSystem(full, TABLE_TTL_MS, g.scope, brief);
			g.drawnAt = Date.now();
		}
		g.bumpKey = key;
		// the same table with everything on it at rest, for whenever the log is next redrawn whole
		clearTimeout(g.calmTimer);
		g.calmTimer = setTimeout(() => {
			if (g.entry) g.entry.html = html(g);
		}, 1100);
	}

	const playing = () => [...tables.values()].some((g) => mySeat(g) && seated(g) && !isOver(g, kind.look(g)));
	const duel = { start, tap, settle, draw, second, playing, resume };
	addDuel(kind.type, duel);
	return duel;
}

// A game that seats people its own way (conquest.js) signs itself on with the same four:
// start(arg), tap(id, what), second() and playing(), and perhaps resume().
export const addDuel = (type, duel) => duels.set(type, duel);
export function keepTime() {
	if (!ticker) ticker = setInterval(tick, 1000);
}
export const listenForTaps = () => gameSoundWanted([...duels.values()].some((d) => d.playing()));

function tick() {
	const live = [...duels.values()].map((d) => d.second());
	if (live.some(Boolean)) return;
	clearInterval(ticker);
	ticker = 0;
}

export const isDuel = (type) => duels.has(type);
export const duelStart = (type, arg) => duels.get(type).start(arg);
export const duelTap = (type, id, what) => duels.get(type).tap(id, what);

// Something that moves when it first appears. When that was is kept, so a redraw in the
// middle carries the movement on instead of cutting it off or starting it again.
export function movement(g, key, ms, wait = 0) {
	const now = Date.now();
	if (!g.moves) g.moves = new Map();
	if (!g.moves.has(key)) g.moves.set(key, now + wait);
	const delay = g.moves.get(key) - now;
	return delay > -ms ? `animation-delay:${Math.round(delay)}ms` : "";
}
