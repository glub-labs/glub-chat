// Twenty-one, as a duel: the cards and the rules, and nothing about screens or relays.
//
// --- nobody is the dealer ---------------------------------------------------------
//
// The other games are played in the open, so a move can simply be checked. Cards are
// secret, there is no server to shuffle, and whoever dealt could cheat. So every card is
// made by BOTH players: each holds a secret for every place a card can land, promised
// (hashed) before the round begins, and the card is the hash of the two secrets
// together. Neither can choose it or know it before the other has shown their half, and
// neither can change their half afterwards, because it has to match the promise.
//
//   a card face up    both halves are shown, so everybody can work it out
//   the hole card     the other player shows their half, its owner keeps their own back
//                     until the end - so only the owner knows it, and at the end
//                     everybody can check it was that card all along
//
// Drawn from an endless shoe: a card already on the table can come again. Keeping them
// apart would mean telling somebody about a card they are not supposed to know of.
//
// --- what is sent -------------------------------------------------------------------
//
// Not moves but each player's own side of the round so far: promises, halves shown,
// hits and stands. It only ever grows, and the table is worked out from the two sides by
// everyone alike - so a message lost, doubled or late costs nothing: the next one says
// it all again.
//
// The halves come off hash chains (each is the hash of the next), so showing the newest
// one shows every earlier one too, and a promise is one hash however many cards it
// covers. Per player and round there are three: the half of their own hole card, of the
// rest of their own hand, and of the other player's whole hand.

export const HAND_MAX = 8; // more cards than anybody sane; standing is automatic there
export const WINS = 3; // best of five
export const other = (seat) => (seat === "x" ? "o" : "x");

const HEX = /^[0-9a-f]{64}$/;
const PARTS = { h: 1, m: HAND_MAX - 1, t: HAND_MAX }; // hole, mine, theirs: chain lengths

// sha256 of a string as hex, handed over by whoever loads this
let hash = null;
export function useHash(fn) {
	hash = fn;
}

// --- one player's side of one round -------------------------------------------------

const link = (at, part, v) => hash(`glub21|${at.g}|${at.r}|${at.pk}|${part}|${v}`);

export const emptySide = () => ({ k: null, h: [], m: [], t: [], a: "" });

// my chains for a round, out of a seed only this device has: [promise, half 1, half 2...]
export function chainsFor(at, seed) {
	const out = {};
	for (const part of Object.keys(PARTS)) {
		const chain = [hash(`${seed}|${at.r}|${part}`)];
		for (let i = 0; i < PARTS[part]; i++) chain.unshift(link(at, part, chain[0]));
		out[part] = chain;
	}
	return out;
}

export const promises = (chains) => [chains.h[0], chains.m[0], chains.t[0]];

export function pack(side) {
	const last = (list) => [list.length, list[list.length - 1] || ""];
	return { k: side.k, h: last(side.h), m: last(side.m), t: last(side.t), a: side.a };
}

// Take in what a player says their side is. Only ever adds: a promise once made stands,
// a half has to hash back to it, and actions can only be continued. True when something
// new came of it.
export function merge(side, wire, at) {
	if (!wire || typeof wire !== "object" || !Array.isArray(wire.k) || wire.k.length !== 3) return false;
	if (!wire.k.every((v) => typeof v === "string" && HEX.test(v))) return false;
	if (side.k && side.k.some((v, i) => v !== wire.k[i])) return false;
	let news = false;
	if (!side.k) {
		side.k = [...wire.k];
		news = true;
	}
	Object.keys(PARTS).forEach((part, i) => {
		const [n, v] = Array.isArray(wire[part]) ? wire[part] : [];
		const have = side[part];
		if (!Number.isInteger(n) || n <= have.length || n > PARTS[part] || typeof v !== "string" || !HEX.test(v)) return;
		const add = [v];
		while (add.length < n - have.length) add.unshift(link(at, part, add[0]));
		if (link(at, part, add[0]) !== (have.length ? have[have.length - 1] : side.k[i])) return;
		have.push(...add);
		news = true;
	});
	if (typeof wire.a === "string" && /^h{0,8}s?$/.test(wire.a) && wire.a.length > side.a.length && wire.a.startsWith(side.a)) {
		side.a = wire.a;
		news = true;
	}
	return news;
}

// --- cards ----------------------------------------------------------------------------

// 0..51: suit * 13 + rank, rank 0 the ace. Null while a half is missing.
export function cardAt(g, r, seat, slot, sides) {
	const own = slot ? sides[seat].m[slot - 1] : sides[seat].h[0];
	const theirs = sides[other(seat)].t[slot];
	if (!own || !theirs) return null;
	const [x, o] = seat === "x" ? [own, theirs] : [theirs, own];
	return parseInt(hash(`glub21|card|${g}|${r}|${seat}|${slot}|${x}|${o}`).slice(0, 12), 16) % 52;
}

// what a hand counts as: aces are eleven until that would be too much. Unknown cards
// (null) count for nothing.
export function total(cards) {
	let sum = 0;
	let aces = 0;
	for (const c of cards) {
		if (c === null) continue;
		const rank = c % 13;
		sum += rank === 0 ? 11 : Math.min(rank + 1, 10);
		if (!rank) aces++;
	}
	while (sum > 21 && aces--) sum -= 10;
	return sum;
}

// --- a round ----------------------------------------------------------------------------
//
// phase  "promise"  somebody's promises are missing
//        "deal"     promised, cards on their way
//        "play"     `turn` is to hit or stand, or a hit is waiting for its card
//        "show"     over, hole cards still to be turned
//        "done"     `win` is "x", "o" or "" for even
// need   the seats whose CLIENT owes something, as against `turn`, whose player does
//
// Turns alternate, a player who stands drops out, and the first to go over loses - so a
// hole card that was over all along is found out when it is turned, wherever it happened.
export function playRound(g, r, sides, first) {
	const hands = { x: [], o: [] };
	const stood = { x: false, o: false };
	const out = { phase: "promise", hands, stood, bust: "", turn: "", need: [], drawing: "", win: null };
	const seats = ["x", "o"];
	out.need = seats.filter((s) => !sides[s].k);
	if (out.need.length) return out;

	out.phase = "deal";
	for (const s of seats) for (const slot of [0, 1]) hands[s].push(cardAt(g, r, s, slot, sides));
	out.need = seats.filter((s) => !sides[s].m.length || sides[s].t.length < 2);
	if (out.need.length) return out;

	const at = { x: 0, o: 0 };
	let turn = first;
	while (!(stood.x && stood.o) && !out.bust) {
		if (stood[turn]) turn = other(turn);
		const act = sides[turn].a[at[turn]++];
		if (!act) return { ...out, phase: "play", turn };
		if (act === "s") stood[turn] = true;
		else {
			const slot = hands[turn].length;
			const card = cardAt(g, r, turn, slot, sides);
			if (card === null) {
				const need = sides[turn].m.length < slot ? [turn] : [];
				if (sides[other(turn)].t.length <= slot) need.push(other(turn));
				return { ...out, phase: "play", drawing: turn, need };
			}
			hands[turn].push(card);
			if (total(hands[turn]) > 21) out.bust = turn;
			else if (hands[turn].length === HAND_MAX) stood[turn] = true;
		}
		turn = other(turn);
	}
	out.phase = "show";
	out.need = seats.filter((s) => !sides[s].h.length);
	if (out.need.length) return out;
	out.phase = "done";
	const [x, o] = [total(hands.x), total(hands.o)];
	out.win = out.bust ? other(out.bust) : x === o ? "" : x > o ? "x" : "o";
	return out;
}

// who begins alternates, because going second is worth something
export const firstOf = (r) => (r % 2 ? "o" : "x");
