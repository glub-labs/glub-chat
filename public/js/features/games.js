// Games and polls on the side channel: noughts and crosses, connect four, dots and boxes,
// sudoku.

import { getGeohash, verifyEvent } from "../nostr/protocol.js";
import { t } from "../i18n/index.js";
import { EDIT_TYPE, SIDE_KIND, decodeSide, targetOf } from "../nostr/sidechannel.js";
import * as TTT from "../tictactoe.js";
import * as C4 from "../connectfour.js";
import * as DB from "../dotsboxes.js";
import * as SU from "../sudoku.js";
import { thinkC4, thinkDb, thinkTtt } from "../game-bots.js";
import { MAX_FUTURE_SECS } from "../core/limits.js";
import { clipText, escapeHtml } from "../core/text.js";
import { entries, profileCache } from "../core/state.js";
import { displayNameForPubkey } from "../core/names.js";
import { isBlocked } from "../core/blocks.js";
import { COLOR_MIN_DISTANCE, nudgeAway, rgbDistance, standApart } from "../core/colors.js";
import {
	POLL_MAX,
	POLL_MAX_OPTIONS,
	POLL_OPT_MAX,
	POLL_PENDING_MAX,
	POLL_Q_MAX,
	POLL_TTL_MS,
	claimWins,
	parseParenGroups,
	pollCounts,
	pollPending,
	polls,
} from "../core/polls.js";
import { seen } from "../core/seen.js";
import { chatLimiter } from "../core/send-limits.js";
import { dispatchSide, onSide } from "../core/side-bus.js";
import { focusedGeo, focusedGuild, identity, name } from "../core/session.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let appendSystem, avatarSrc, dismissEntry, faceAttrs, fetchProfile, handleHtml, isOwnEvent, profilesActive, pubkeyColor, pubkeyRgb, pushSystem, rerenderEntryEl, sendSide, sideTarget;
export function wireGames(app) {
	({
		appendSystem,
		avatarSrc,
		dismissEntry,
		faceAttrs,
		fetchProfile,
		handleHtml,
		isOwnEvent,
		profilesActive,
		pubkeyColor,
		pubkeyRgb,
		pushSystem,
		rerenderEntryEl,
		sendSide,
		sideTarget,
	} = app);
	setTimeout(resumeBotGames, 0); // once everything else has started
}

// --- board games on the side channel (tic-tac-toe, connect four, dots and boxes) ---
//
// The second thing built on the side channel, and the one that shows what it is
// actually FOR. A reaction decorates a message that already exists; a game has no
// message at all. There is nothing in chat this is attached to - the board IS the
// payload. To a native bitchat client, a game being played in the channel is not a
// wall of noise it has to ignore: it is nothing, because the relay never sends it
// kind 20002.
//
// --- one machine, two games ---------------------------------------------------
//
// Almost none of what follows is about noughts and crosses or about connect four.
// Who may take a seat, how a state is checked against whoever sent it, what happens
// when two people claim at once, how a board gets on screen and stays at the bottom
// of it - all of that is the same game to game, and it is the subtle half. Written
// out twice it would drift, and only one copy would get the next fix.
//
// So the rules live in their own modules (tictactoe.js, connectfour.js), both
// answering to the same handful of names, and a GAME KIND is a rules namespace plus
// the one thing that genuinely differs: how to draw a board and what a tap on it
// means. Adding a third game is a rules module, a renderer, and a row in the table.
//
// --- who is allowed to move -------------------------------------------------------
//
// Anybody can broadcast one of these envelopes, and there is no server to arbitrate,
// so every client validates independently and they all have to reach the same
// verdict. A state is accepted only if it is a LEGAL SUCCESSOR of the one we already
// hold: exactly one new mark, in a square the rules allow, by whoever's turn it was,
// sent by that same player. The board half is legalNext in the rules module, where
// it is tested without a browser; the identity half is here, because only this side
// knows who sent anything.
//
// The seat is claimed by playing. An open game starts with O empty; the first person
// who is not the host to make a move takes it, and after that a state from anyone
// else is refused. Two people can tap in the same instant, and each client will
// believe whichever it saw first - a real split. So the HOST is the tiebreak: a state
// from the host may set O to anybody, a state from anyone else may only set it to
// themselves and only while it is still empty. The move after O's opening is always
// X's, so everyone converges on the host's choice within one move, and the loser of
// the race sees their move undone - which is the truth of what happened.
//
// Naming an opponent up front (gameStart's "@bob" argument) is the same game with O filled in
// from the start. No second code path: the seat was always a field that could be set,
// and every rule above already reads it.
//
// --- why the board moves down the log -----------------------------------------------
//
// Every new state dismisses the previous board and pushes a fresh one, so the game is
// always the most recent thing in the log rather than something you scroll back to
// find and then lose again. It is also why a board is a system entry: nobody SENT it,
// it has no author, and it should not be something you can reply to, react to, or
// open a profile card from.

// A board with no moves in it eventually fades like any other notice. This doubles as
// the game's own expiry: there is no "resign", and an abandoned board that stayed on
// screen forever would be worse than one that quietly ends.
const GAME_TTL_MS = 8 * 60 * 1000;
const GAME_MAX = 6; // a memory bound; the oldest board goes when a newer one arrives
export const SIDE_NAME_MAX = 24; // a handle declared in a side-channel envelope
const games = new Map(); // "type:id" -> { type, g, b, x, o, scope, entry }
const gameKinds = new Map(); // side-channel type -> kind

// Who a pubkey is, learned from the game itself.
//
// displayNameForPubkey works by scanning back through what people have SAID, and at
// the moment a game starts nobody has necessarily said anything - so both players
// rendered as "anon" until one of them happened to type in the channel, which made
// the board unreadable exactly when it mattered. Every state therefore carries its
// sender's handle, the same way a chat event carries one: self-declared, clipped, and
// no more trustworthy than any other name in this protocol - which is the point,
// because it is the same trust the rest of the client already extends.
export const sideNames = new Map(); // pubkey -> handle, learned from any side-channel envelope they sent

// --- somebody to play when nobody is around ---------------------------------------------
//
// A bot is a player like any other to everything that draws or checks a game: it has a
// key, for a color and a name to hang on, that nobody holds the other half of. A game
// against one is only on this device. Nothing about it is sent, once whoever was offered
// the open seat has been told that it is gone.
const bots = new Set(); // their pubkeys

export function newBot(botName) {
	const pk = Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) => v.toString(16).padStart(2, "0")).join("");
	knowBot(pk, botName);
	return pk;
}
export function knowBot(pk, botName) {
	bots.add(pk);
	sideNames.set(pk, botName);
}
export const isBot = (pk) => bots.has(pk);
export const BOT_NAME = "glubbot";

// short, unguessable enough that two games started in the same second in the same
// channel do not collide. Not a secret: it names a game, it does not protect one.
// Lives here rather than in a rules module because an id is a property of a SESSION,
// and the rules modules deliberately know nothing about sessions.
export function newGameId() {
	const bytes = new Uint8Array(4);
	if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
	else for (let i = 0; i < bytes.length; i++) bytes[i] = (Math.random() * 256) | 0;
	return Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).join("");
}

// where a game lives, as something sendSide can address. A game answers into the room
// it is being played in, not into whatever room the reader has since wandered off to
// - otherwise moving in a game you started in one channel would broadcast into
// another.
export function gameScopeTo(scope) {
	if (!scope) return null;
	if (scope.guild) return { guild: scope.guild };
	if (scope.dm) return { dm: scope.dm };
	if (scope.geo || scope.geo === "") return { geo: scope.geo };
	return null;
}

// Resolve "@name" (or "@name#abcd") to the pubkey of somebody who has actually spoken
// in the room the game is about to be played in.
//
// Scoped to the room ON PURPOSE. A game is sent to one place, so an opponent named out
// of some other channel could never answer it - the board would just sit there
// unplayable, which is a worse outcome than being told the name is not here.
//
// Handles in this protocol are self-declared and not unique, which is why the ui
// prints them as @name#abcd everywhere. Two people called "bob" is a normal state, not
// an error, so a bare "@bob" that matches both is refused rather than guessed at -
// picking one at random would tie the game to the wrong person half the time, and the
// invitation is the one thing here that cannot be taken back.
export function gameResolveOpponent(raw) {
	const arg = String(raw || "").trim().replace(/^@/, "");
	if (!arg) return { error: "usage" };
	const m = arg.match(/^(.*?)(?:#([0-9a-f]{4}))?$/i);
	const wantName = (m[1] || "").toLowerCase();
	const wantTag = (m[2] || "").toLowerCase();
	if (!wantName) return { error: "usage", who: arg };
	const me = String(identity.pk || "").toLowerCase();
	// Yourself, checked HERE rather than after the search, because the search only
	// finds people who have SPOKEN - and the host of a game very often has not said
	// anything yet. Left until afterwards, naming yourself ("@<your own name>") answered "that
	// name has not spoken here", which is technically true and completely unhelpful. A
	// tag that is not yours still falls through, so somebody who happens to share your
	// handle is reachable.
	if (wantName === String(name || "").toLowerCase() && (!wantTag || me.endsWith(wantTag))) return { error: "self", who: wantName };
	const found = new Map(); // pubkey -> handle, newest first
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i];
		if (e.system || !e.pubkey) continue;
		// the same room the game will be sent to
		if (focusedGuild) {
			if (e.guild !== focusedGuild.freq) continue;
		} else if (e.guild) continue;
		else if (focusedGeo && e.geo !== focusedGeo) continue;
		const pk = e.pubkey.toLowerCase();
		if (String(e.who || "").toLowerCase() !== wantName) continue;
		if (wantTag && !pk.endsWith(wantTag)) continue;
		if (!found.has(pk)) found.set(pk, e.who);
	}
	if (!found.size) return { error: "unknown", who: wantName };
	if (found.size > 1) return { error: "ambiguous", who: wantName };
	const pk = found.keys().next().value;
	return { pk, who: found.get(pk) };
}

// "x" / "o" if I hold a seat, "?" if the second seat is open and I could take it, ""
// if I am watching somebody else's game.
function gameMyMark(game) {
	const me = String(identity.pk || "").toLowerCase();
	if (me === game.x) return "x";
	if (game.o && me === game.o) return "o";
	if (!game.o) return "?";
	return "";
}

// A player, as the reader should see them.
//
// `self` is what decides whether you are "you" or your own handle, and the two halves
// of the header want different answers. The identifying half - "@ana vs @ben" - is
// about telling one board from another, and it has to read the same on everybody's
// screen, so it always uses handles: "you vs @ben" identifies the game only for the
// one person who does not need the help. The actionable half - "you to play" - is
// answering a question the reader is asking about themselves, and a handle there just
// makes them match it against their own.
export function gameWhoHtml(pk, { self = false } = {}) {
	if (self && pk && pk === String(identity.pk || "").toLowerCase()) return escapeHtml(t("game.you"));
	if (bots.has(pk)) return `@${escapeHtml(sideNames.get(pk))}`; // nobody to look up
	// what they called themselves in the game first, then whatever they have said in
	// chat, then anon
	return handleHtml(sideNames.get(pk) || displayNameForPubkey(pk), pk);
}

// The line above the board. One shape for every state of every game:
//
//     <game> - <player> vs <player> - <what is happening>
//
// It used to say only the last part, and named a player only when there was one to
// name - so a finished game read "tic-tac-toe - you win" and a running one
// "tic-tac-toe - @ben to play". Fine when it is the only board on screen, useless
// in the global view, where several channels' games are stacked on top of each other
// and every one of them is somebody's turn. Who is playing is not a detail of the
// state, it is what tells two boards apart, so it is always there now - including
// the empty seat, which reads as an invitation rather than as a missing name.
//
// The last part still says "you" where it is you. That half is the actionable one -
// "you to play" is answering a question the reader is actually asking - and the
// identifying half above it already spells out both handles, so nothing is lost by
// keeping it personal.
function gameHeadHtml(kind, game) {
	const R = kind.rules;
	const win = R.winnerOf(game.b);
	const turn = R.turnOf(game.b);
	const me = String(identity.pk || "").toLowerCase();
	const winner = win ? (win.mark === "x" ? game.x : game.o) : "";
	let state;
	if (win) state = winner === me ? t("game.you_win") : t("game.win", { name: gameWhoHtml(winner) });
	else if (R.isOver(game.b)) state = t("game.draw");
	// an open seat is only ever O's to take, so the invitation belongs on O's turn -
	// before that it is still the host's move and saying so is more useful
	else if (!game.o && turn === "o") state = t("game.join");
	else state = t("game.turn", { name: gameWhoHtml(turn === "x" ? game.x : game.o, { self: true }) });
	return t("game.head", {
		game: t(`game.${kind.type}`),
		a: gameWhoHtml(game.x),
		b: game.o ? gameWhoHtml(game.o) : escapeHtml(t("game.seat_open")),
		state,
	});
}

// The two players' colors, guaranteed to be distinguishable.
//
// Which one moves is decided from the READER's seat, and deliberately not agreed
// between clients: you always see yourself in your own color, and it is the person
// across the board who shifts. Both players therefore keep the color they know
// themselves by, and both see two different colors - which is the whole point, and
// is only possible because nobody has to agree. Nothing here is sent anywhere.
//
// A spectator is nobody's seat, so it falls back to a fixed rule - the host keeps
// theirs - which at least has every spectator seeing the same board as every other.
//
// Applied whether or not the discs are carrying profile photos. A photo does
// distinguish two players, but the color is still doing work underneath it: the rim
// around the picture, the swatches in the dots score, and the disc itself for the
// whole time an image has not loaded or never will.
export function gameColors(game) {
	const x = pubkeyRgb(game.x);
	const o = game.o ? pubkeyRgb(game.o) : null;
	const rgb = (c) => `rgb(${c.r}, ${c.g}, ${c.b})`;
	if (!o || rgbDistance(x, o) >= COLOR_MIN_DISTANCE) {
		return { x: rgb(x), o: o ? rgb(o) : "" };
	}
	const me = String(identity.pk || "").toLowerCase();
	// keep mine, move theirs; and if neither is mine, keep the host's
	if (me === game.o) return { x: rgb(nudgeAway(x, o)), o: rgb(o) };
	return { x: rgb(x), o: rgb(nudgeAway(o, x)) };
}

// The same for a game of more than two: everybody keeps their color except where it is too
// close to somebody's before them, and the reader comes before everybody.
export function playerColors(pks) {
	const me = String(identity.pk || "").toLowerCase();
	const taken = [];
	const out = [];
	for (const pk of [...pks].sort((a, b) => (b === me) - (a === me))) {
		const c = standApart(pubkeyRgb(pk), taken);
		taken.push(c);
		out[pks.indexOf(pk)] = `rgb(${c.r}, ${c.g}, ${c.b})`;
	}
	return out;
}

// Is it my move? "?" is a seat-claim, which is only ever O's to make.
function gameMyTurn(kind, game) {
	const mine = gameMyMark(game);
	const turn = kind.rules.turnOf(game.b);
	return mine === "?" ? turn === "o" : !!mine && turn === mine;
}

// The channel chip is NOT built in here. It rides on the entry as geoPrefix, which
// means it follows the same rule a message's does - shown in the global view, where
// several channels are stacked and it is the only thing telling two boards apart,
// and left off inside a focused channel, where it would be naming the room the
// reader is already standing in.
function gameHeadLine(kind, game) {
	return `<span class="ts">* ${gameHeadHtml(kind, game)} *</span>`;
}

function gameHtml(kind, game) {
	return `${gameHeadLine(kind, game)}\n${kind.boardHtml(game, gameMyTurn(kind, game))}${botKeysHtml(kind, game)}`;
}

// under my own board: a bot while nobody has sat down, another game once one is over
function botKeysHtml(kind, game) {
	const over = kind.rules.isOver(game.b);
	const what = game.bot && over ? "again" : !game.o && !over && gameMyMark(game) === "x" ? "play" : "";
	if (!what) return "";
	return `<span class="duelKeys gameKeys"><button class="duelBtn" type="button" data-game="${kind.type}" data-game-id="${escapeHtml(game.g)}" data-game-at="bot">${escapeHtml(t(`game.bot_${what}`))}</button></span>`;
}

// What a board shows in the global feed - its own head line, and nothing else.
//
// Empty means "no short form": draw it whole. A FINISHED game gets that, and
// deliberately. The result is the part worth seeing without having to go and look for
// it, and it is also the last thing that board will ever say - there is no "step into
// the channel for the rest" left to offer, because there is no more of it coming.
function gameBriefHtml(kind, game) {
	return kind.rules.isOver(game.b) ? "" : gameHeadLine(kind, game);
}

// Draw the game where it is now, and take the previous board out of the log.
//
// This is the "one game, always at the bottom" rule, and doing it by dismiss-then-push
// rather than by rewriting the existing row in place is deliberate: a state change is
// a THING THAT HAPPENED, and in a chat log things that happen arrive at the bottom.
// Rewriting in place would leave the board wherever it was, which for anything but a
// completely idle channel means losing it up the scrollback.
function gameRender(kind, game) {
	// Against a bot it stays where it is: nobody else is talking over it, and the moves
	// come too fast for one board to be fading out under the next.
	if (game.bot && entries.includes(game.entry) && Date.now() - game.drawnAt < GAME_TTL_MS / 2) {
		gameRepaint(kind, game);
		botsMove(kind, game);
		return;
	}
	game.drawnAt = Date.now();
	if (game.entry) dismissEntry(game.entry);
	// the room goes in with the row: a board is filtered like a message rather than
	// following the reader into channels it has nothing to do with (see pushSystem)
	game.entry = pushSystem(gameHtml(kind, game), GAME_TTL_MS, game.scope, gameBriefHtml(kind, game));
	// anything the board wanted and did not have yet - a player's picture, say. Runs
	// after the render, so the board is on screen either way and only improves.
	if (kind.warm) kind.warm(game);
	botsMove(kind, game);
}

// Redraw a board WHERE IT IS.
//
// gameRender re-pushes to the bottom because a move is a thing that happened and
// belongs in the log at the moment it happens. Some changes to a board are not
// that: highlighting the dot you just picked is something only you did, it is not
// an event anybody else can even see, and re-pushing for it would send the board
// leaping to the bottom of the channel every time you touched it.
function gameRepaint(kind, game) {
	if (!game.entry) return;
	game.entry.html = gameHtml(kind, game);
	game.entry.brief = gameBriefHtml(kind, game);
	rerenderEntryEl(game.entry);
}

// --- a game against a bot ---

const BOT_MS = 650; // to be seen to think

// What I do and what it does go through the same checks as a stranger's would.
function here(kind, game, b, pk) {
	applyGameState(kind, { g: game.g, b, x: game.x, o: game.o }, { pubkey: pk, scope: game.scope, here: true });
	keepBotGame(kind, game);
}

function botsMove(kind, game) {
	const turn = kind.rules.turnOf(game.b);
	if (!game.bot || !turn || game[turn] !== game.bot) return;
	clearTimeout(game.botTimer);
	const was = game.b;
	game.botTimer = setTimeout(() => {
		if (games.get(`${kind.type}:${game.g}`) !== game || game.b !== was) return;
		here(kind, game, kind.rules.place(was, kind.think(was, turn), turn), game.bot);
	}, BOT_MS);
}

const withdraw = (game) => sendSide(game.type, { g: game.g, x: game.x, off: 1 }, gameScopeTo(game.scope));

export function gameBot(type, gameId) {
	const kind = gameKinds.get(type);
	const game = kind && games.get(`${type}:${gameId}`);
	const me = String(identity.pk || "").toLowerCase();
	if (!game) return;
	if (game.bot) {
		// again, and whoever went second goes first
		if (!kind.rules.isOver(game.b)) return;
		if (game.entry) dismissEntry(game.entry);
		games.delete(`${type}:${gameId}`);
		const [x, o] = [game.o, game.x];
		const next = { type, g: newGameId(), scope: game.scope, entry: null, last: -1, b: kind.rules.EMPTY_BOARD, x, o, bot: game.bot };
		gameRemember(next);
		keepBotGame(kind, next);
		gameRender(kind, next);
	} else if (!game.o && game.x === me && !kind.rules.isOver(game.b)) {
		withdraw(game);
		game.o = game.bot = newBot(BOT_NAME);
		sideNames.set(me, clipText(String(name || ""), SIDE_NAME_MAX));
		keepBotGame(kind, game);
		gameRender(kind, game);
	}
}

// Nobody can say a game again that is only here, so this tab keeps it for a reload.
const botKey = (type, g) => `glub_bot_${type}_${g}`;
function keepBotGame(kind, game) {
	try {
		if (kind.rules.isOver(game.b)) sessionStorage.removeItem(botKey(game.type, game.g));
		else sessionStorage.setItem(botKey(game.type, game.g), JSON.stringify({ type: game.type, g: game.g, scope: game.scope, last: game.last, b: game.b, x: game.x, o: game.o, bot: game.bot }));
	} catch {}
}
function resumeBotGames() {
	try {
		const me = String(identity.pk || "").toLowerCase();
		for (const key of Object.keys(sessionStorage).filter((k) => k.startsWith(botKey("", "").slice(0, -1)))) {
			const s = JSON.parse(sessionStorage.getItem(key));
			const kind = gameKinds.get(s?.type);
			if (!kind || !kind.rules.isReachable(s.b) || (s.x !== me && s.o !== me)) continue;
			knowBot(s.bot, BOT_NAME);
			sideNames.set(me, clipText(String(name || ""), SIDE_NAME_MAX));
			const game = { ...s, entry: null };
			gameRemember(game);
			gameRender(kind, game);
		}
	} catch {}
}

function gameRemember(game) {
	games.set(`${game.type}:${game.g}`, game);
	while (games.size > GAME_MAX) {
		const oldest = games.keys().next().value;
		const dead = games.get(oldest);
		games.delete(oldest);
		if (dead && dead.entry) dismissEntry(dead.entry);
	}
}

// One arriving state. Everything in `d` is attacker-supplied, so this is shape first,
// then identity, then the rules.
// The one cell that differs between two boards, or -1 if it was not exactly one.
//
// Not exactly one covers two real cases, and -1 is the right answer to both. A
// board we have never seen before has nothing to compare against, so we cannot
// know what was last played and should not guess. And a forward jump (the resync
// path below) moves several cells at once, where there IS no single last move -
// pointing at whichever one happened to come first in the string would be
// inventing a fact about the game.
//
// Shared rather than per-game: a board is a string of cells in both of them, so
// this is the same question with the same answer whatever is being played.
function boardDiff(prev, next) {
	if (typeof prev !== "string" || typeof next !== "string" || prev.length !== next.length) return -1;
	let at = -1;
	for (let i = 0; i < next.length; i++) {
		if (prev[i] === next[i]) continue;
		if (at !== -1) return -1;
		at = i;
	}
	return at;
}

function applyGameState(kind, d, meta) {
	const R = kind.rules;
	const g = typeof d.g === "string" ? d.g : "";
	const b = typeof d.b === "string" ? d.b : "";
	const x = typeof d.x === "string" ? d.x.toLowerCase() : "";
	const o = typeof d.o === "string" ? d.o.toLowerCase() : "";
	if (!/^[0-9a-f]{4,16}$/.test(g)) return;
	const held = games.get(`${kind.type}:${g}`);
	if (d.off) {
		// the host is not waiting for anybody after all
		if (meta.mine) return; // me saying so, which comes back here like everything I send
		if (!held || held.bot || held.x !== String(meta.pubkey || "").toLowerCase() || R.isOver(held.b)) return;
		if (held.entry) dismissEntry(held.entry);
		games.delete(`${kind.type}:${g}`);
		if (gameMyMark(held) === "o") appendSystem(t("game.duel_nohost"));
		return;
	}
	if (held?.bot && !meta.here) {
		if (!meta.mine) withdraw(held); // somebody who has not heard
		return;
	}
	if (!R.isReachable(b)) return;
	if (!/^[0-9a-f]{64}$/.test(x)) return;
	if (o && !/^[0-9a-f]{64}$/.test(o)) return;
	if (o && o === x) return; // one person cannot hold both seats

	// A state older than a board's own lifetime is HISTORY, not a game.
	//
	// The side channel has a catch-up buffer so a reload does not lose your reactions
	// (see mirrorSideChannel), and it holds a day of traffic. Reactions want that:
	// they decorate messages that are still on screen and still true. A game does not
	// - it is a live thing whose board fades after GAME_TTL_MS anyway - so replaying
	// one put finished games back up hours later, several at once, each inviting a
	// move in a game that ended before lunch. Guild games came back for the same
	// reason from the other direction: kind 2002 is a STORED kind, so a relay hands a
	// room's whole history over on join.
	//
	// Dropped outright rather than recorded-but-hidden. A game this old is not going
	// to get another move, so keeping it would only spend one of the few slots a live
	// board might want. Nothing live is affected: a real move is recent by
	// definition, and the window is four times the two minutes of clock skew this
	// client already refuses to tolerate in the other direction (MAX_FUTURE_SECS).
	const at = Number(meta.createdAt);
	if (Number.isFinite(at) && at > 0 && Date.now() / 1000 - at > GAME_TTL_MS / 1000) return;

	const from = String(meta.pubkey || "").toLowerCase();
	// recorded before any of the rules below can reject the state: a name is not a
	// claim about the game, so learning one from a move we refuse costs nothing and
	// means a spectator still knows who is playing.
	if (typeof d.n === "string" && d.n.trim()) sideNames.set(from, clipText(d.n.trim(), SIDE_NAME_MAX));

	const prev = games.get(`${kind.type}:${g}`);
	if (!prev) {
		// Nothing to check it against. The board still has to be a position two people
		// could have reached (isReachable), and the sender still has to be one of the two
		// seats - so a bystander cannot conjure a game into somebody's log, and a player
		// cannot conjure one they are not in. A seated player CAN post a board that never
		// happened, which is the same power they already have to type anything they like
		// into the channel, and their opponent is watching.
		if (from !== x && (!o || from !== o)) return;
	} else {
		if (prev.x !== x) return; // the host never changes
		if (prev.o !== o) {
			// an open seat is claimed by the claimant; a set one is only ever changed by the
			// host, which is the race tiebreak described at the top
			const claiming = !prev.o && o && o === from && from !== x;
			if (!claiming && from !== x) return;
		}
		const played = R.legalNext(prev.b, b);
		if (played) {
			const mover = played === "x" ? x : o;
			if (!mover || from !== mover) return; // somebody else's move to make
		} else if (R.filled(b) > R.filled(prev.b) + 1 && (from === x || (o && from === o))) {
			// A FORWARD JUMP, accepted as a resync rather than refused.
			//
			// These events are ephemeral: nothing stores them and nothing retransmits, so a
			// client that was mid-reconnect when a move went past has no way to ever get it.
			// Held strictly, that client's board freezes for the rest of the game and there
			// is no recovery - which is a far worse failure than the one this opens up,
			// since the only people who can do it are the two already playing, and each of
			// them is watching the other's board.
		} else {
			return; // not a move, a replay, or an out-of-order straggler
		}
	}

	const game = prev || { type: kind.type, g, scope: meta.scope || null, entry: null };
	// Which cell just moved, worked out while we still hold the board it moved from.
	// A state arrives as a whole board rather than as a move (see gamePlay), so the
	// only place the answer exists is in the difference between the two - and after
	// the line below, one of them is gone.
	game.last = prev ? boardDiff(prev.b, b) : -1;
	game.b = b;
	game.x = x;
	game.o = o;
	if (!prev) game.scope = meta.scope || null;
	gameRemember(game);
	gameRender(kind, game);
}

// Take a turn. Builds the move locally, checks it against the same rules everyone else
// will check it against, and broadcasts the resulting STATE rather than the move - so a
// client that missed the last one still gets a whole board it can verify, instead of an
// instruction that only means something in a context it does not have.
//
// `at` is whatever the game's renderer put on the button: a cell for noughts and
// crosses, a column for connect four. The rules module is the only thing that has to
// know which.
export function gamePlay(type, gameId, at) {
	const kind = gameKinds.get(type);
	const game = kind && games.get(`${type}:${gameId}`);
	if (!kind || !game) return;
	const mine = gameMyMark(game);
	if (!mine) return;
	// Some games' controls are not moves. Dots and boxes is played by naming the two
	// dots a line runs between, so its first tap selects and only its second one
	// plays - and the kind gets to say which of those just happened rather than this
	// function having to know the game.
	if (kind.onTap) {
		const res = kind.onTap(game, at);
		if (!res) return;
		if (res.repaint) {
			gameRepaint(kind, game);
			return;
		}
		at = res.move;
	}
	const mark = mine === "?" ? "o" : mine;
	const next = kind.rules.place(game.b, at, mark);
	if (!next) return;
	if (game.bot) {
		here(kind, game, next, String(identity.pk).toLowerCase());
		return;
	}
	const o = mine === "?" ? String(identity.pk).toLowerCase() : game.o;
	if (!sendSide(type, { g: game.g, b: next, x: game.x, o, n: name }, gameScopeTo(game.scope))) {
		appendSystem(t("game.nowhere"));
	}
	// nothing is applied here: sendSide echoes our own envelope back through
	// applyGameState, so our move goes through exactly the same validation everyone
	// else's does. A local shortcut would be the one code path nobody ever tests.
}

// Start one. Shared by every game's command, because none of this is game-specific:
// the room check, the opponent, and the opening broadcast are the same either way.
export function gameStart(type, arg) {
	const kind = gameKinds.get(type);
	if (!kind) return;
	// sendSide answers "is there a room to send into", and the global view is not one -
	// a game there would address nobody. Asked BEFORE anything else, so a failed start
	// leaves no half-game in the map.
	if (!sideTarget(null)) {
		appendSystem(t("game.nowhere"));
		return;
	}
	let o = "";
	if (arg && arg.trim()) {
		const found = gameResolveOpponent(arg);
		if (found.error) {
			// the parsed name, not the raw argument: the argument still has its "@" on it,
			// and the messages add their own - which read as "@@ben"
			appendSystem(t(`game.${found.error}`, { name: clipText(found.who || "", SIDE_NAME_MAX) }));
			return;
		}
		o = found.pk;
	}
	// The host is X and moves first. Broadcast rather than rendered locally - our own
	// envelope comes back through applyGameState, so the board that appears is one that
	// passed the same validation everyone else's copy will.
	sendSide(type, { g: newGameId(), b: kind.rules.EMPTY_BOARD, x: String(identity.pk).toLowerCase(), o, n: name });
}

function registerGame(kind) {
	gameKinds.set(kind.type, kind);
	onSide(kind.type, (d, meta) => applyGameState(kind, d, meta));
}

// --- noughts and crosses ----------------------------------------------------------
// Nine buttons. A cell is only a real control when it is your turn and it is empty;
// everything else is disabled, so a spectator's board is inert rather than
// clickable-but-ignored.
registerGame({
	type: "ttt",
	rules: TTT,
	think: thinkTtt,
	boardHtml(game, myTurn) {
		const win = TTT.winnerOf(game.b);
		// every line, flattened - the move that finishes a fork completes two of them,
		// and lighting only the first leaves half the winning shape dark
		const winSet = new Set(win ? win.lines.flat() : []);
		const ink = gameColors(game);
		let cells = "";
		for (let i = 0; i < 9; i++) {
			const c = game.b[i];
			// a mark wears its player's color, the same way their handle and their message
			// body do - the board should read at a glance as "mine vs theirs"
			const style = c === "x" || c === "o" ? ` style="color:${ink[c]}"` : "";
			const open = myTurn && c === ".";
			cells +=
				`<button class="tttCell${open ? " tttOpen" : ""}${winSet.has(i) ? " tttWin" : ""}" type="button"` +
				` data-game="ttt" data-game-id="${escapeHtml(game.g)}" data-game-at="${i}"${open ? "" : " disabled"}${style}>` +
				(c === "." ? "" : c.toUpperCase()) +
				`</button>`;
		}
		return `<span class="tttBoard">${cells}</span>`;
	},
});

// --- connect four ------------------------------------------------------------------
// Seven COLUMNS, each a single button holding six discs.
//
// The column is the control, not the disc, and that is the whole layout decision: you
// do not choose where a disc lands, so making individual cells clickable would offer a
// precision the game does not have. One button per column also means the tap target is
// the full height of the board - a 38px-wide strip 240px tall, which is a far easier
// thing to hit on a phone than any single cell would be - and hovering it lights the
// whole column, which no amount of per-cell styling can do.
registerGame({
	type: "c4",
	rules: C4,
	think: thinkC4,
	boardHtml(game, myTurn) {
		const win = C4.winnerOf(game.b);
		// every run of four, flattened - one move can finish two of them, and a run of
		// five is two overlapping fours whose middle disc belongs to both
		const winSet = new Set(win ? win.lines.flat() : []);
		// the disc that was just dropped, so a board you come back to still says what
		// the other player did rather than only what the position is
		const last = Number.isInteger(game.last) ? game.last : -1;
		let cols = "";
		// a player's own picture on their discs, when profiles are on and they have one
		const face = { x: avatarSrc(game.x), o: game.o ? avatarSrc(game.o) : "" };
		const ink = gameColors(game);
		for (let c = 0; c < C4.COLS; c++) {
			const open = myTurn && C4.landingRow(game.b, c) >= 0;
			let discs = "";
			for (let r = 0; r < C4.ROWS; r++) {
				const i = C4.idx(r, c);
				const v = game.b[i];
				const owner = v === "x" ? game.x : v === "o" ? game.o : "";
				const col = owner ? ink[v] : "";
				const src = owner ? face[v] : "";
				// The color stays either way. As a background it is what you see while
				// the image loads and what is left if it never does; as a rim around the
				// picture it is what still tells two players apart when their photos are
				// similar - or when only one of them has a photo at all.
				const style = col ? ` style="background:${col}${src ? `;border-color:${col}` : ""}"` : "";
				discs +=
					`<span class="c4Disc${v === "." ? "" : " c4Filled"}${src ? " c4Face" : ""}${i === last ? " c4Last" : ""}${winSet.has(i) ? " c4Win" : ""}"${style}>` +
					(src ? `<img class="c4Photo${faceAttrs(owner, src).cls}"${faceAttrs(owner, src).attr} src="${escapeHtml(src)}" alt="" loading="lazy" />` : "") +
					`</span>`;
			}
			cols +=
				`<button class="c4Col${open ? " c4Open" : ""}" type="button"` +
				` data-game="c4" data-game-id="${escapeHtml(game.g)}" data-game-at="${c}"${open ? "" : " disabled"}>` +
				discs +
				`</button>`;
		}
		return `<span class="c4Board">${cols}</span>`;
	},
	// Faces need a profile, and a game can easily start before either player's has
	// been resolved - nobody has to have spoken for a board to appear. So the board
	// draws with plain colored discs, asks for what it is missing, and redraws once.
	//
	// It cannot loop: the only thing that triggers a redraw is a profile arriving that
	// we did not have, and by then it is cached, so the second pass asks for nothing.
	// A profile with no picture redraws nothing at all - there would be no difference
	// to show.
	warm(game) {
		if (!profilesActive()) return;
		for (const pk of [game.x, game.o]) {
			if (!pk || isBot(pk) || profileCache.has(pk)) continue;
			fetchProfile(pk).then(() => {
				// still the same game, still on screen, and there is now a face to add
				if (games.get(`c4:${game.g}`) === game && avatarSrc(pk)) gameRender(gameKinds.get("c4"), game);
			});
		}
	},
});

function pollHtml(poll) {
	const me = String(identity.pk || "").toLowerCase();
	const mine = poll.votes.get(me);
	const counts = pollCounts(poll);
	const total = counts.reduce((a, b) => a + b, 0);
	const rows = poll.o
		.map((opt, i) => {
			const n = counts[i];
			// share of the vote, for the bar behind the row. Zero total means an empty
			// bar rather than a division by nothing.
			const pct = total ? Math.round((n / total) * 100) : 0;
			const picked = mine && mine.i === i;
			return (
				`<button class="pollOpt${picked ? " pollPicked" : ""}" type="button"` +
				` data-poll="${escapeHtml(poll.id)}" data-poll-at="${i}"` +
				` aria-pressed="${picked ? "true" : "false"}">` +
				`<span class="pollBar" style="width:${pct}%"></span>` +
				`<span class="pollLabel">${escapeHtml(opt)}</span>` +
				`<span class="pollCount">${n}</span>` +
				`</button>`
			);
		})
		.join("");
	const tally = total ? t("poll.votes", { count: total }) : t("poll.novotes");
	return (
		`<span class="ts">* ${t("poll.by", { name: gameWhoHtml(poll.by) })} *</span>\n` +
		`<span class="pollQ">${escapeHtml(poll.q)}</span>` +
		`<span class="pollOpts">${rows}</span>` +
		`<span class="ts pollTally">${escapeHtml(tally)}</span>`
	);
}

// Unlike a board, a poll is redrawn WHERE IT IS.
//
// A game re-pushes to the bottom on every state, because a move is a thing that
// happened and belongs in the log at the moment it happened. A vote is not: it
// changes a standing object without being an event anybody needs to see arrive, and
// re-pushing would send the poll leaping to the bottom of the channel once per
// voter. So the entry is rewritten in place and stays where it was asked.
function pollRender(poll) {
	const html = pollHtml(poll);
	if (poll.entry) {
		poll.entry.html = html;
		rerenderEntryEl(poll.entry);
		return;
	}
	poll.entry = pushSystem(html, POLL_TTL_MS, poll.scope);
}

function pollRemember(poll) {
	polls.set(poll.id, poll);
	while (polls.size > POLL_MAX) {
		const oldest = polls.keys().next().value;
		const dead = polls.get(oldest);
		polls.delete(oldest);
		if (dead && dead.entry) dismissEntry(dead.entry);
	}
}

// a stray vote held for a poll that had not arrived yet
function pollHoldVote(id, pubkey, vote) {
	let held = pollPending.get(id);
	if (!held) {
		pollPending.set(id, (held = new Map()));
		while (pollPending.size > POLL_PENDING_MAX) pollPending.delete(pollPending.keys().next().value);
	}
	if (claimWins(vote, held.get(pubkey))) held.set(pubkey, vote);
}

// One arriving poll. Everything in `d` is attacker-supplied.
function applyPoll(d, meta) {
	const id = typeof d.p === "string" ? d.p : "";
	const q = typeof d.q === "string" ? d.q.replace(/\s+/g, " ").trim() : "";
	const opts = Array.isArray(d.o) ? d.o : [];
	if (!/^[0-9a-f]{4,16}$/.test(id)) return;
	if (!q) return;
	if (opts.length < 2 || opts.length > POLL_MAX_OPTIONS) return;
	const o = opts.map((s) => (typeof s === "string" ? clipText(s.replace(/\s+/g, " ").trim(), POLL_OPT_MAX) : ""));
	if (o.some((s) => !s)) return;

	// the same age gate the boards use, for the same reason: the catch-up buffer
	// holds a day, and a poll that closed this morning should not come back at tea
	// time asking to be answered
	const at = Number(meta.createdAt);
	if (Number.isFinite(at) && at > 0 && Date.now() / 1000 - at > POLL_TTL_MS / 1000) return;

	const from = String(meta.pubkey || "").toLowerCase();
	if (typeof d.n === "string" && d.n.trim()) sideNames.set(from, clipText(d.n.trim(), SIDE_NAME_MAX));

	// A poll is asked once. A second envelope for the same id is a duplicate (our own
	// echo, a relay replay) and must not wipe the votes already counted against it.
	if (polls.has(id)) return;

	const poll = {
		id,
		q: clipText(q, POLL_Q_MAX),
		o,
		by: from,
		scope: meta.scope || null,
		entry: null,
		votes: new Map(),
	};
	// anything that arrived early, now that there is something for it to answer
	const held = pollPending.get(id);
	if (held) {
		for (const [pk, v] of held) {
			if (v.i < poll.o.length) poll.votes.set(pk, v);
		}
		pollPending.delete(id);
	}
	pollRemember(poll);
	pollRender(poll);
}

// One arriving vote. `i` of -1 is a withdrawal - the voter taking their answer back
// rather than moving it, which is a different thing from never having voted and is
// worth being able to say.
function applyVote(d, meta) {
	const id = typeof d.p === "string" ? d.p : "";
	const i = Number(d.i);
	if (!/^[0-9a-f]{4,16}$/.test(id)) return;
	if (!Number.isInteger(i) || i < -1 || i >= POLL_MAX_OPTIONS) return;
	const at = Number(meta.createdAt);
	if (Number.isFinite(at) && at > 0 && Date.now() / 1000 - at > POLL_TTL_MS / 1000) return;

	const from = String(meta.pubkey || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(from)) return;
	if (typeof d.n === "string" && d.n.trim()) sideNames.set(from, clipText(d.n.trim(), SIDE_NAME_MAX));

	const vote = { i, at: Number.isFinite(at) ? at : 0, id: String(meta.id || "") };
	const poll = polls.get(id);
	if (!poll) {
		pollHoldVote(id, from, vote);
		return;
	}
	if (i >= poll.o.length) return; // an option this poll does not have
	if (!claimWins(vote, poll.votes.get(from))) return; // an older answer than the one we hold
	if (i === -1) poll.votes.delete(from);
	else poll.votes.set(from, vote);
	pollRender(poll);
}

// Cast, change, or take back a vote. Tapping the option you already hold withdraws
// it, which is the only way back to having said nothing.
export function pollVote(id, at) {
	const poll = polls.get(id);
	if (!poll) return;
	const me = String(identity.pk || "").toLowerCase();
	const mine = poll.votes.get(me);
	const i = mine && mine.i === at ? -1 : at;
	if (!sendSide("vote", { p: poll.id, i, n: name }, gameScopeTo(poll.scope))) {
		appendSystem(t("game.nowhere"));
	}
	// nothing is applied here: our own envelope comes back through applyVote, so our
	// vote is counted by the same code that counts everyone else's
}

export function pollStart(arg) {
	if (!sideTarget(null)) {
		appendSystem(t("game.nowhere"));
		return;
	}
	const parts = parseParenGroups(arg);
	if (parts.length < 3) {
		appendSystem(t(parts.length ? "poll.few" : "poll.usage"));
		return;
	}
	const [q, ...opts] = parts;
	if (opts.length > POLL_MAX_OPTIONS) {
		appendSystem(t("poll.many", { max: POLL_MAX_OPTIONS }));
		return;
	}
	sendSide("poll", {
		p: newGameId(),
		q: clipText(q, POLL_Q_MAX),
		o: opts.map((s) => clipText(s, POLL_OPT_MAX)),
		n: name,
	});
}

onSide("poll", applyPoll);
onSide("vote", applyVote);

// --- dots and boxes ----------------------------------------------------------------
//
// A 9x9 css grid standing in for a 5x5 lattice of dots: even tracks are the dots,
// odd tracks are the gaps between them. So a cell is a dot, an edge or a box purely
// by which parities its row and column have, and the whole board is one flat list
// of spans in reading order.
//
// THE DOTS ARE THE CONTROLS, and the edges are drawn but inert.
//
// The edges were the controls first, which was the obvious reading of the game and
// the wrong one to build. An edge is a 4px line: even with its hit area grown
// perpendicular it is a small target sitting between three other small targets, and
// the cost of missing is not a wasted tap but a WRONG MOVE - a line you did not
// mean, in a game where handing the opponent a box decides it. A control you can
// miss is bad; a control whose miss silently plays something else is worse.
//
// Naming both ends of the line removes the guess entirely. Two taps, each on a
// large round target with nothing else near it, and the move is only made when the
// pair is unambiguous - adjacent dots with an undrawn edge between them. Anything
// else re-anchors instead of playing, so a stray tap costs a tap and never a move.
//
// The dots can afford to be big precisely because the edges gave up being
// interactive: a dot's hit area grows into the edge tracks around it, and there is
// no longer anything there to steal a tap from.
//
// The selection is local, unsent, and not part of the game state. Nobody else's
// board changes because you are thinking about a move.
let dbPick = { game: "", dot: -1 };

registerGame({
	type: "db",
	rules: DB,
	think: thinkDb,

	// One tap. Returns { move } to play, { repaint } if only the selection changed,
	// or null for a tap that means nothing.
	onTap(game, dot) {
		const key = `db:${game.g}`;
		const held = dbPick.game === key ? dbPick.dot : -1;
		// the same dot twice is a change of mind, not a move
		if (held === dot) {
			dbPick = { game: "", dot: -1 };
			return { repaint: true };
		}
		if (held >= 0) {
			const e = DB.edgeBetween(held, dot);
			// only an adjacent pair with nothing already drawn between them is a move.
			// A diagonal, a distant dot, or a line somebody has already drawn all fall
			// through to re-anchoring below rather than doing something unintended.
			if (e >= 0 && game.b[e] === ".") {
				dbPick = { game: "", dot: -1 };
				return { move: e };
			}
		}
		if (!DB.dotTargets(game.b, dot).length) return null; // nothing could be drawn from here
		dbPick = { game: key, dot };
		return { repaint: true };
	},

	boardHtml(game, myTurn) {
		const win = DB.winnerOf(game.b);
		const winSet = new Set(win ? win.line : []);
		const ink = gameColors(game);
		const colorOf = (v) => (v === "x" || v === "o" ? ink[v] : "");

		// The held dot, but only while it could still be acted on. A selection made
		// before the opponent moved can be left pointing at a dot with nothing open
		// around it any more, and a highlight on a dot that cannot start a line is the
		// board telling you something untrue.
		let anchor = -1;
		if (myTurn && dbPick.game === `db:${game.g}` && DB.dotTargets(game.b, dbPick.dot).length) anchor = dbPick.dot;
		const targets = anchor >= 0 ? new Set(DB.dotTargets(game.b, anchor)) : new Set();
		// the lines those pairs would draw, shown so the second tap is a choice
		// between visible options rather than a guess about what will happen
		const candidates = new Set([...targets].map((d) => DB.edgeBetween(anchor, d)));

		let cells = "";
		for (let gr = 0; gr <= DB.ROWS * 2; gr++) {
			for (let gc = 0; gc <= DB.COLS * 2; gc++) {
				const evenRow = gr % 2 === 0;
				const evenCol = gc % 2 === 0;

				if (evenRow && evenCol) {
					const d = DB.dotIdx(gr / 2, gc / 2);
					const live = myTurn && DB.dotTargets(game.b, d).length > 0;
					const isAnchor = d === anchor;
					const isTarget = targets.has(d);
					cells +=
						`<button class="dbDot${live ? " dbDotLive" : ""}${isAnchor ? " dbDotHeld" : ""}${isTarget ? " dbDotTarget" : ""}" type="button"` +
						` data-game="db" data-game-id="${escapeHtml(game.g)}" data-game-at="${d}"${live ? "" : " disabled"}></button>`;
					continue;
				}

				if (evenRow || evenCol) {
					const horiz = evenRow;
					const i = horiz ? DB.hIdx(gr / 2, (gc - 1) / 2) : DB.vIdx((gr - 1) / 2, gc / 2);
					const v = game.b[i];
					const drawn = v !== ".";
					const style = drawn && colorOf(v) ? ` style="background:${colorOf(v)}"` : "";
					// a span, not a button: the dots do the playing now
					cells +=
						`<span class="dbEdge ${horiz ? "dbH" : "dbV"}${drawn ? " dbDrawn" : ""}` +
						`${!drawn && candidates.has(i) ? " dbCand" : ""}"${style}></span>`;
					continue;
				}

				const bi = DB.boxIdx((gr - 1) / 2, (gc - 1) / 2);
				const v = game.b[bi];
				const c = colorOf(v);
				const style = c ? ` style="background:${c}"` : "";
				cells += `<span class="dbBox${v === "." ? "" : " dbOwned"}${winSet.has(bi) ? " dbWin" : ""}"${style}></span>`;
			}
		}

		// the score, which the shared header has no slot for - and which is the whole
		// state of this game that a glance at the grid cannot give you quickly
		const s = DB.score(game.b);
		const chip = (mark, n) =>
			`<span class="dbScore"><span class="dbSwatch" style="background:${ink[mark] || "transparent"}"></span>${n}</span>`;
		// ...and a word on how to play it, only while that is the question you have.
		// It goes away the moment you pick a dot, because by then you have worked it out.
		const hint = myTurn && anchor < 0 ? `<span class="ts dbHint">${escapeHtml(t("game.db_hint"))}</span>` : "";
		return (
			`<span class="dbBoard">${cells}</span>` +
			`<span class="dbScores">${chip("x", s.x)}${chip("o", s.o)}${hint}</span>`
		);
	},
});

// --- sudoku -------------------------------------------------------------------
//
// The third thing on the side channel, and it belongs with the poll rather than
// with the boards - which is the whole design decision, so it is worth saying why.
//
// The three games take turns. That is what lets a state be accepted only when it is
// the legal successor of the one being held: at any moment exactly one person may
// move, so there is never a conflict to resolve and every client walks the same
// sequence. Sudoku has no turns. Two people filling two different cells at the same
// instant are BOTH right, and a successor check would throw one of them away.
//
// So a move here is not a successor to anything. It is one person signing one
// sentence about one cell - "37 is a 5" - which is the same shape as a vote, and
// converges the same way: keep one entry per CELL instead of one per pubkey, and
// the grid is whatever those entries say. Order stops mattering, duplicates are
// harmless, and two people editing at once is the normal case rather than a race.
// Same tiebreak (claimWins) for the one thing that does need resolving: two people
// writing to the SAME cell.
//
// The rate limiter is the reason for the rest of the machinery here. Inbound side
// events are metered per sender at a burst of 5 and a refill of 1/s
// (ingestSideEvent), your OWN events skip it, and nothing throttles sending - so a
// fast solver would see a full grid while everyone else silently missed half of it,
// with no error anywhere and no retransmit to recover from. Hence: outgoing fills
// are queued and drained at just under the refill rate, and a periodic resync
// repairs anything that slipped through anyway.
const SUDO_TTL_MS = 30 * 60 * 1000; // a grid is a long sit-down, not a quick board
const SUDO_MAX = 2; // 81 cells is most of a screen; more than two is a wall
const SUDO_SEND_MS = 1100; // just under the limiter's 1/s refill
const SUDO_SYNC_MS = 20_000; // a full view, occasionally, to heal what was dropped

const sudokus = new Map(); // id -> puzzle
let sudoPick = { game: "", cell: -1 }; // the held cell. Local, unsent, nobody else's business.

// the grid as it stands: the givens, with everyone's claims written over the gaps
function sudoBoard(g) {
	const cells = g.puzzle.split("");
	for (const [i, claim] of g.cells) {
		if (g.puzzle[i] !== ".") continue; // a given is not anybody's to change
		if (claim.v > 0) cells[i] = String(claim.v);
	}
	return cells.join("");
}

function sudoRemember(g) {
	sudokus.set(g.id, g);
	while (sudokus.size > SUDO_MAX) {
		const oldest = sudokus.keys().next().value;
		const dead = sudokus.get(oldest);
		sudokus.delete(oldest);
		sudoStop(dead);
		if (dead && dead.entry) dismissEntry(dead.entry);
	}
}

function sudoStop(g) {
	if (!g) return;
	clearInterval(g.syncTimer);
	clearTimeout(g.drainTimer);
	g.syncTimer = null;
	g.drainTimer = null;
}

// --- sending, at a pace the receiver will actually accept ------------------------
//
// One cell per envelope, drained one at a time. Coalescing a burst into a single
// whole-board message is tempting and wrong: a board can only heal gaps (see the
// sync handler), so it cannot carry a CHANGE to a cell somebody else already has.
// The two messages do different jobs and neither substitutes for the other.
function sudoQueue(g, cell, v) {
	g.queue = g.queue.filter((q) => q.c !== cell); // a later answer for a cell replaces an unsent earlier one
	g.queue.push({ c: cell, v });
	sudoDrain(g);
}

function sudoDrain(g) {
	if (g.drainTimer || !g.queue.length) return;
	const wait = Math.max(0, g.lastSend + SUDO_SEND_MS - Date.now());
	g.drainTimer = setTimeout(() => {
		g.drainTimer = null;
		const next = g.queue.shift();
		if (next) {
			g.lastSend = Date.now();
			if (!sendSide("sfill", { g: g.id, c: next.c, v: next.v, n: name }, gameScopeTo(g.scope))) {
				appendSystem(t("game.nowhere"));
				g.queue.length = 0;
				return;
			}
		}
		sudoDrain(g);
	}, wait);
}

// Broadcast everything I hold, occasionally. Cheap (one envelope), and it is what
// gets a late arrival a filled grid at all on a pure relay, where nothing is stored
// and everything they missed is simply gone.
function sudoStartSync(g) {
	if (g.syncTimer) return;
	g.syncTimer = setInterval(() => {
		const board = sudoBoard(g);
		if (SU.filled(board) <= SU.filled(g.puzzle)) return; // nothing of ours to share
		sendSide("ssync", { g: g.id, b: board, n: name }, gameScopeTo(g.scope));
	}, SUDO_SYNC_MS);
	g.syncTimer.unref?.();
}

// --- receiving -------------------------------------------------------------------

function applySudoku(d, meta) {
	const id = typeof d.g === "string" ? d.g : "";
	const puzzle = typeof d.p === "string" ? d.p : "";
	if (!/^[0-9a-f]{4,16}$/.test(id)) return;
	if (!SU.isBoard(puzzle)) return;
	// a puzzle nobody could solve is not a puzzle; and one already full is not one either
	if (SU.conflictsOf(puzzle).size) return;
	if (SU.filled(puzzle) >= SU.CELLS) return;

	const at = Number(meta.createdAt);
	if (Number.isFinite(at) && at > 0 && Date.now() / 1000 - at > SUDO_TTL_MS / 1000) return;

	const from = String(meta.pubkey || "").toLowerCase();
	if (typeof d.n === "string" && d.n.trim()) sideNames.set(from, clipText(d.n.trim(), SIDE_NAME_MAX));
	if (sudokus.has(id)) return; // announced once; a repeat must not wipe the fills

	const g = {
		id,
		puzzle,
		solo: d.s === 1 || d.s === true,
		by: from,
		scope: meta.scope || null,
		entry: null,
		cells: new Map(),
		queue: [],
		lastSend: 0,
		drainTimer: null,
		syncTimer: null,
	};
	sudoRemember(g);
	sudoRender(g);
}

function applyFill(d, meta) {
	const id = typeof d.g === "string" ? d.g : "";
	const c = Number(d.c);
	const v = Number(d.v);
	if (!/^[0-9a-f]{4,16}$/.test(id)) return;
	if (!Number.isInteger(c) || c < 0 || c >= SU.CELLS) return;
	if (!Number.isInteger(v) || v < 0 || v > 9) return; // 0 is an erase, which is a real move

	const g = sudokus.get(id);
	if (!g) return; // a cell for a grid we have never seen answers nothing
	if (g.puzzle[c] !== ".") return; // a given is not anybody's to change

	const from = String(meta.pubkey || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(from)) return;
	// solo is the whole of its own rule: the grid is public to watch and private to play
	if (g.solo && from !== g.by) return;
	if (typeof d.n === "string" && d.n.trim()) sideNames.set(from, clipText(d.n.trim(), SIDE_NAME_MAX));

	const at = Number(meta.createdAt);
	const claim = { v, at: Number.isFinite(at) ? at : 0, id: String(meta.id || ""), by: from };
	if (!claimWins(claim, g.cells.get(c))) return;
	g.cells.set(c, claim);
	sudoRender(g);
}

// Somebody's whole view of the grid.
//
// GAPS ONLY, and that is the entire rule. A resync exists to repair a cell that was
// dropped on the way, and a dropped cell is one we have no entry for at all - so
// filling those loses nothing. Letting it overwrite would be far worse than the
// problem: every sync would stamp the sender's view over everyone else's newer work,
// and two clients syncing at each other would flap forever.
//
// An ERASE is why "no entry" and "empty" are not the same thing here. A cell
// somebody deliberately cleared holds a claim of 0, so it is not a gap, and a stale
// sync cannot resurrect what they just rubbed out.
function applySync(d, meta) {
	const id = typeof d.g === "string" ? d.g : "";
	const board = typeof d.b === "string" ? d.b : "";
	if (!/^[0-9a-f]{4,16}$/.test(id) || !SU.isBoard(board)) return;
	const g = sudokus.get(id);
	if (!g) return;
	const from = String(meta.pubkey || "").toLowerCase();
	if (g.solo && from !== g.by) return;
	// it has to be the same puzzle: every given must still be where it was
	for (let i = 0; i < SU.CELLS; i++) {
		if (g.puzzle[i] !== "." && board[i] !== g.puzzle[i]) return;
	}
	const at = Number(meta.createdAt);
	let gained = 0;
	for (let i = 0; i < SU.CELLS; i++) {
		if (g.puzzle[i] !== "." || board[i] === ".") continue;
		if (g.cells.has(i)) continue; // not a gap - somebody's answer already stands here
		g.cells.set(i, { v: board.charCodeAt(i) - 48, at: Number.isFinite(at) ? at : 0, id: String(meta.id || ""), by: from });
		gained++;
	}
	if (gained) sudoRender(g);
}

// --- playing ---------------------------------------------------------------------

function sudoMine(g) {
	return !g.solo || String(identity.pk || "").toLowerCase() === g.by;
}

// Any cell can be HELD, givens included. Holding one lights every other cell
// carrying that digit (see suSame), which is the question you are actually asking
// when you tap a 7: where else is there a 7. A given used to be untappable, so the
// numbers you most want to trace - the ones that were there from the start - were
// the only ones you could not.
// Filling is a separate question, and sudoTapDigit still refuses to write into a
// given; the picker below is disabled for one too, so the refusal is never reached
// by a tap that looked like it would work.
export function sudoTapCell(id, cell) {
	const g = sudokus.get(id);
	if (!g || !sudoMine(g)) return;
	const key = `su:${id}`;
	const held = sudoPick.game === key ? sudoPick.cell : -1;
	sudoPick = held === cell ? { game: "", cell: -1 } : { game: key, cell };
	sudoRepaint(g);
}

// A digit for the held cell. Writing the digit already there rubs it out, which is
// the only way back to empty without a separate control taking up a tenth of the row.
export function sudoTapDigit(id, digit) {
	const g = sudokus.get(id);
	if (!g || !sudoMine(g)) return;
	const key = `su:${id}`;
	if (sudoPick.game !== key || sudoPick.cell < 0) return;
	const cell = sudoPick.cell;
	if (g.puzzle[cell] !== ".") return;
	const held = g.cells.get(cell);
	const v = held && held.v === digit ? 0 : digit;
	// shown at once and sent at the queue's pace: the grid must answer the tap now,
	// and our own envelope coming back changes nothing we have not already drawn
	g.cells.set(cell, { v, at: Math.floor(Date.now() / 1000), id: "", by: String(identity.pk || "").toLowerCase() });
	if (v) sudoPick = { game: "", cell: -1 }; // filled, so let it go; an erase keeps the cell held
	sudoQueue(g, cell, v);
	sudoStartSync(g);
	sudoRender(g);
}

// --- drawing ---------------------------------------------------------------------

// The grid's own head line - who set it and how far along it is - which is also all
// it shows in the global feed. Counted from the live board rather than stored, so the
// short form is never a stale "31/81" beside a grid that has moved on.
function sudoHeadLine(g) {
	const board = sudoBoard(g);
	const solved = SU.isSolved(board);
	const key = solved ? "sudoku.solved" : g.solo ? "sudoku.solo" : "sudoku.by";
	return `<span class="ts">* ${t(key, { name: gameWhoHtml(g.by), done: SU.filled(board), total: SU.CELLS })} *</span>`;
}

// Empty means "no short form": a solved grid stays whole in the global feed, the same
// exception a finished board gets - it is the last thing this grid will say.
function sudoBriefHtml(g) {
	return SU.isSolved(sudoBoard(g)) ? "" : sudoHeadLine(g);
}

function sudoHtml(g) {
	const board = sudoBoard(g);
	const bad = SU.conflictsOf(board);
	const solved = SU.isSolved(board);
	const mine = sudoMine(g);
	const key = `su:${g.id}`;
	const held = mine && sudoPick.game === key ? sudoPick.cell : -1;
	const heldPeers = held >= 0 ? new Set(SU.peersOf(held)) : new Set();
	const heldDigit = held >= 0 ? board[held] : ".";

	let cells = "";
	for (let i = 0; i < SU.CELLS; i++) {
		const given = g.puzzle[i] !== ".";
		const ch = board[i];
		const claim = g.cells.get(i);
		// a filled cell wears whoever filled it, so a shared grid reads as shared
		const style = !given && ch !== "." && claim ? ` style="color:${pubkeyColor(claim.by)}"` : "";
		const cls =
			"suCell" +
			(given ? " suGiven" : "") +
			(i === held ? " suHeld" : "") +
			(heldPeers.has(i) ? " suPeer" : "") +
			// the same digit elsewhere, which is what you are looking for when you are
			// deciding where one can still go
			(heldDigit !== "." && ch === heldDigit && i !== held ? " suSame" : "") +
			(bad.has(i) ? " suBad" : "") +
			// the 3x3 edges, drawn as borders on the cells that sit on them
			(colOfCell(i) % 3 === 0 && colOfCell(i) ? " suEdgeL" : "") +
			(rowOfCell(i) % 3 === 0 && rowOfCell(i) ? " suEdgeT" : "");
		// clickable even when it is a given - see sudoTapCell
		const live = mine && !solved;
		cells +=
			`<button class="${cls}" type="button" data-sudo="${escapeHtml(g.id)}" data-sudo-at="${i}"${live ? "" : " disabled"}${style}>` +
			(ch === "." ? "" : ch) +
			`</button>`;
	}

	// the picker. Retired digits stay visible but dead - the grid should not change
	// shape as it fills, and "there are no more 4s" is worth showing.
	const spent = SU.exhausted(board);
	// a given is held for reading, not for writing: the digits go dead so the grid
	// says so before you tap one, rather than swallowing the tap afterwards
	const heldGiven = held >= 0 && g.puzzle[held] !== ".";
	let keys = "";
	if (mine && !solved) {
		for (let d = 1; d <= 9; d++) {
			const dead = spent.has(d) && String(d) !== heldDigit;
			keys +=
				`<button class="suKey${dead ? " suKeyDone" : ""}" type="button" data-sudo="${escapeHtml(g.id)}" data-sudo-digit="${d}"` +
				`${held < 0 || dead || heldGiven ? " disabled" : ""}>${d}</button>`;
		}
	}

	const hint = mine && !solved && held < 0 ? `<span class="ts suHint">${escapeHtml(t("sudoku.hint"))}</span>` : "";
	return (
		`${sudoHeadLine(g)}\n` +
		`<span class="suBoard${solved ? " suSolved" : ""}">${cells}</span>` +
		(keys ? `<span class="suKeys">${keys}</span>` : "") +
		hint
	);
}

const rowOfCell = (i) => Math.floor(i / 9);
const colOfCell = (i) => i % 9;

// A grid is a standing object, like a poll and unlike a board: a digit going in is
// not an event the channel needs to see arrive, and re-pushing would send 81 cells
// leaping to the bottom on every keystroke. So it is redrawn where it was started.
function sudoRender(g) {
	const html = sudoHtml(g);
	const brief = sudoBriefHtml(g);
	if (g.entry) {
		g.entry.html = html;
		g.entry.brief = brief;
		rerenderEntryEl(g.entry);
		return;
	}
	g.entry = pushSystem(html, SUDO_TTL_MS, g.scope, brief);
}

const sudoRepaint = sudoRender; // selection and state redraw the same way: in place

export function sudoStart(arg) {
	if (!sideTarget(null)) {
		appendSystem(t("game.nowhere"));
		return;
	}
	const solo = /^\s*solo\s*$/i.test(String(arg || ""));
	// crypto-backed, because a puzzle everybody could predict is a worse puzzle
	const rand = () => {
		const b = new Uint32Array(1);
		crypto.getRandomValues(b);
		return b[0] / 4294967296;
	};
	const { puzzle } = SU.generate(rand);
	sendSide("sudo", { g: newGameId(), p: puzzle, s: solo ? 1 : 0, n: name });
}

onSide("sudo", applySudoku);
onSide("sfill", applyFill);
onSide("ssync", applySync);

// The public ingest. Everything hostile arrives here, so the order matters:
// cheap structural checks, then who sent it, then the envelope itself.
export function ingestSideEvent(ev, live = true) {
	if (!ev || ev.kind !== SIDE_KIND) return;
	if (ev.created_at > Math.floor(Date.now() / 1000) + MAX_FUTURE_SECS) return;
	// THE SIGNATURE, CHECKED HERE AND NOT ASSUMED FROM ANYWHERE ELSE.
	//
	// `ev.pubkey` is a field in a json object a relay handed us. It is a CLAIM until
	// this line runs, and everything downstream reads it as an identity: a reaction is
	// attributed to it, and an edit is allowed or refused by comparing it against the
	// author of the message being edited. The live relay path does not verify - the
	// pool passes frames straight through, and the two api-sourced paths verify
	// themselves precisely because it does not - so an unsigned 20002 naming somebody
	// else's pubkey would otherwise arrive here indistinguishable from their own.
	//
	// Relays are supposed to check this. That is not the same as it having been
	// checked, and "the sender does not control the reader" cuts both ways: we do not
	// control the relay either.
	if (!verifyEvent(ev)) return;
	if (isBlocked(ev.pubkey)) return; // blocked means blocked on every channel, not just the visible one
	if (seen.has(ev.id)) return;
	seen.add(ev.id); // bounded by rotation, not by forgetting everything - see `seen`
	// metered like chat, and for the same reason: this is a cheaper thing to send
	// than a message, so it is a cheaper thing to flood with.
	if (live && !isOwnEvent(ev) && !chatLimiter.allow("side:" + ev.pubkey.toLowerCase(), ev.content)) return;
	const env = decodeSide(ev.content);
	if (!env) return;
	// Already dispatched locally when we sent it - except that an edit from before a reload
	// was dispatched to a page that is gone. One that did stick is refused as a repeat.
	const own = isOwnEvent(ev);
	if (own && env.t !== EDIT_TYPE) return;
	dispatchSide(env, {
		pubkey: ev.pubkey,
		id: ev.id,
		createdAt: ev.created_at,
		scope: { geo: getGeohash(ev) },
		mine: own,
		target: targetOf(ev),
	});
}
