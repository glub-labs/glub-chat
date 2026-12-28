// Conquest: the lands, the rules, and what the players' clients say to each other. Nothing
// about screens or relays.
//
// Two to four players take turns: put down new armies, attack as often as you like, move
// once. Whoever holds everything wins; so does whoever still holds HOLD lands when their
// next turn comes round; and from PEACE_FROM on, any turn may turn out to have been the
// last, and then it is whoever has most.
//
// --- dice nobody can load -----------------------------------------------------------------
//
// There is no server to roll them. So every player has a chain of secrets, each the hash of
// the next, and promises the end of it before the game begins. A roll is made of two: the
// attacker's next secret, sent along with the attack, and a witness's, sent once the attack
// is known - the defender's, or that of the next player round if the land is nobody's.
// Neither can pick theirs, and neither knows the other's in time for it to be any use.
//
// If the first witness does not answer (a locked phone) the next one stands in. Whoever acts
// next says whose secret the last roll used, so everybody counts the same one.
//
// --- what is sent ---------------------------------------------------------------------------
//
// Each player's own side of the whole game: what they did, in order, and the newest secret
// they have shown. It only ever grows, and everybody works the board out from all the sides
// alike - so a message lost, doubled or late costs nothing.
//
// A thing done is a few letters: whose secret the last roll used (0-3, or - for no roll),
// then
//   p<land><country>      claim a land; the country is whose flag it is, the first time
//   r<land><n>...         put down new armies
//   a<from><to>[n]        attack with n armies, to the end; without a number, with all but one
//   m<from><to>[n]        move n to any land joined to it by your own, which ends the turn
//   e                     end the turn
//   q                     give up
// with lands as letters, a to t, and numbers in base 36.

export const LANDS = [
	"canada", "united states", "central america", "andes", "brazil", "southern cone", "western europe",
	"northern europe", "eastern europe", "north africa", "west africa", "east africa", "southern africa",
	"russia", "middle east", "central asia", "south asia", "east asia", "southeast asia", "australia",
];
export const CONTINENTS = [
	{ name: "north america", lands: [0, 1, 2], bonus: 2 },
	{ name: "south america", lands: [3, 4, 5], bonus: 2 },
	{ name: "europe", lands: [6, 7, 8], bonus: 3 },
	{ name: "africa", lands: [9, 10, 11, 12], bonus: 3 },
	{ name: "asia", lands: [13, 14, 15, 16, 17], bonus: 4 },
	{ name: "oceania", lands: [18, 19], bonus: 1 },
];
export const continentOf = (land) => CONTINENTS.find((c) => c.lands.includes(land));

// the countries of each land, the largest first
export const FLAGS = [
	"ca gl",
	"us",
	"mx cu ni hn gt pa cr do bs ht sv bz jm pr",
	"pe co bo ve ec gy sr gf tt",
	"br",
	"ar cl py uy",
	"fr it gb es de at ie pt nl ch be lu",
	"no se fi is lv dk lt ee",
	"ua pl by ro gr hr hu cz bg rs sk md ba al si mk me xk",
	"dz ma ly sd eg eh tn",
	"ml ne td mr ng cf cm cg bf gn ci ga gh sn bj lr sl tg gw gq gm",
	"cd et so tz ss ke er ug bi rw dj",
	"za mz na ao zm mg bw zw mw ls sz",
	"ru",
	"sa ir tr iq om ye sy az ge jo ae am il kw cy lb qa ps",
	"kz uz af tm kg tj",
	"in pk np bd lk bt",
	"cn mn jp kp kr tw",
	"id mm th ph pg my vn la kh tl bn",
	"au nz sb nc fj vu",
].map((l) => l.split(" "));

const LINKS =
	"0-1 1-2 2-3 3-4 3-5 4-5 0-7 6-7 6-8 7-8 4-10 6-9 9-10 9-11 10-11 11-12 5-12 1-13 7-13 8-13 8-14 9-14 11-14 13-15 13-17 14-15 14-16 15-16 15-17 16-17 16-18 17-18 18-19";
export const NEAR = LANDS.map(() => []);
for (const link of LINKS.split(" ")) {
	const [a, b] = link.split("-").map(Number);
	NEAR[a].push(b);
	NEAR[b].push(a);
}
// borders that cross open water, which the map has to draw
export const SEA_ROUTES = [[0, 7], [4, 10], [5, 12], [18, 19]];

export const SEATS_MAX = 4;
const PICKS = { 2: 4, 3: 4, 4: 3 };
const ARMIES = 3; // on a land that is claimed, and one more for each border over three
const NEUTRAL = 2;
export const HOLD = 14;
export const ROUNDS = 12;
export const PEACE_FROM = 6;
export const CHAIN = 420; // rolls there are secrets for: several times what a game needs

let hash = null; // sha256 of a string as hex, handed over by whoever loads this
export function useHash(fn) {
	hash = fn;
}

// --- one player's side ---------------------------------------------------------------------

const HEX = /^[0-9a-f]{64}$/;
const DEED = /^[-0-3](p[a-t][a-z]{2}|r([a-t][1-9a-z])+|[am][a-t]{2}[0-9a-z]{0,2}|e|q)$/;
const VOTE = /^[0-3]\.\d{1,4}$/;
const DEEDS_MAX = 600;
const VOTES_MAX = 60;

export const letter = (land) => String.fromCharCode(97 + land);
const landIn = (s, i) => s.charCodeAt(i) - 97;

const link = (at, v) => hash(`glubcq|${at.g}|${at.pk}|${v}`);

// out of a seed only this device has: [promise, secret 1, secret 2...]
export function chainFor(at, seed) {
	const out = [hash(`${seed}|cq`)];
	for (let i = 0; i < CHAIN; i++) out.push(link(at, out[i]));
	return out.reverse();
}

export const isPromise = (k) => typeof k === "string" && HEX.test(k);
export const emptySide = (k) => ({ k, links: [], a: [], v: [] });
export const sizeOf = (side) => side.links.length + side.a.length + side.v.length;
export const pack = (side) => ({ e: [side.links.length, side.links[side.links.length - 1] || ""], a: side.a.join(" "), v: side.v });

// Take in what a player says their side is. Only ever adds: a secret has to hash back to
// the promise, and what was done can only be continued. True when something new came of it.
export function merge(side, wire, at) {
	if (!wire || typeof wire !== "object") return false;
	let news = false;
	const [n, v] = Array.isArray(wire.e) ? wire.e : [];
	const have = side.links;
	if (Number.isInteger(n) && n > have.length && n <= CHAIN && isPromise(v)) {
		const add = [v];
		while (add.length < n - have.length) add.push(link(at, add[add.length - 1]));
		if (link(at, add[add.length - 1]) === (have.length ? have[have.length - 1] : side.k)) {
			have.push(...add.reverse());
			news = true;
		}
	}
	const deeds = typeof wire.a === "string" && wire.a ? wire.a.split(" ") : [];
	if (deeds.length > side.a.length && deeds.length <= DEEDS_MAX && side.a.every((d, i) => d === deeds[i]) && deeds.every((d) => DEED.test(d))) {
		side.a = deeds;
		news = true;
	}
	for (const vote of Array.isArray(wire.v) ? wire.v.slice(0, VOTES_MAX) : []) {
		if (typeof vote !== "string" || !VOTE.test(vote) || side.v.includes(vote) || side.v.length >= VOTES_MAX) continue;
		side.v.push(vote);
		news = true;
	}
	return news;
}

// --- the dice ------------------------------------------------------------------------------------

function diceFrom(seed) {
	let page = 0;
	let pool = [];
	const next = () => {
		for (;;) {
			if (!pool.length) pool = hash(`${seed}|${page++}`).match(/../g).map((x) => parseInt(x, 16));
			const b = pool.pop();
			if (b < 252) return b; // 252 is a multiple of six: no side comes up more than another
		}
	};
	return { die: () => 1 + (next() % 6), chance: () => ((next() * 252 + next()) * 252 + next()) / 252 ** 3 };
}

const down = (a, b) => b - a;

// up to three dice against two, highest against highest, a tie to the defender - again and
// again until the land falls or there is nobody left to send
function storm(attack, defend, dice) {
	const rolls = [];
	while (attack && defend) {
		const A = Array.from({ length: Math.min(3, attack) }, dice.die).sort(down);
		const D = Array.from({ length: Math.min(2, defend) }, dice.die).sort(down);
		for (let i = 0; i < Math.min(A.length, D.length); i++) A[i] > D[i] ? defend-- : attack--;
		rolls.push({ A, D, attack, defend });
	}
	return { attack, defend, rolls };
}

// The chance of all of that working out, exactly.
const exchange = new Map(); // "3v2" -> [[attackers lost, defenders lost, chance]]
function exchangeOf(a, d) {
	const key = a * 10 + d;
	if (!exchange.has(key)) {
		const count = new Map();
		const total = 6 ** (a + d);
		for (let i = 0; i < total; i++) {
			const all = Array.from({ length: a + d }, (_, j) => Math.floor(i / 6 ** j) % 6);
			const A = all.slice(0, a).sort(down);
			const D = all.slice(a).sort(down);
			let lost = 0;
			for (let j = 0; j < Math.min(a, d); j++) if (A[j] <= D[j]) lost++;
			count.set(lost, (count.get(lost) || 0) + 1);
		}
		exchange.set(key, [...count].map(([lost, n]) => [lost, Math.min(a, d) - lost, n / total]));
	}
	return exchange.get(key);
}
const known = new Map();
export function oddsOf(attack, defend) {
	if (!defend) return 1;
	if (!attack) return 0;
	const key = attack * 1000 + defend;
	if (!known.has(key)) {
		known.set(key, exchangeOf(Math.min(3, attack), Math.min(2, defend)).reduce((sum, [la, ld, p]) => sum + p * oddsOf(attack - la, defend - ld), 0));
	}
	return known.get(key);
}

// --- the game ----------------------------------------------------------------------------------------

export const landsOf = (own, seat) => own.flatMap((o, land) => (o === seat ? [land] : []));
// the other lands `seat` can walk to from one of theirs without leaving their own
export function reach(own, seat, from) {
	const seen = [from];
	for (const land of seen) for (const x of NEAR[land] || []) if (own[x] === seat && !seen.includes(x)) seen.push(x);
	return seen.slice(1);
}
export const canAttack = (s, land) => s.own[land] === s.seat && s.n[land] > 1 && NEAR[land].some((x) => s.own[x] !== s.seat);
export const canMove = (s, land) => s.own[land] === s.seat && s.n[land] > 1 && NEAR[land].some((x) => s.own[x] === s.seat);
export const holds = (own, seat, c) => c.lands.every((land) => own[land] === seat);
export const incomeOf = (own, seat) =>
	Math.max(3, Math.floor(landsOf(own, seat).length / 2)) + CONTINENTS.reduce((sum, c) => sum + (holds(own, seat, c) ? c.bonus : 0), 0);

// Everything that has happened, from everybody's sides. `sides` is one per seat.
//
// phase  "pick", "place", "act"   `seat` is to do that
//        "roll"                   a roll wants a secret: number `e`, from any of `from`, whose
//                                 clients are asked in that order
//        "over"                   `winner` won, by `how`: "all", "held", "peace" or "last"
// pos    where in the game this is: what a vote that somebody has gone is about
// log    what there was to see, each with the board as it was afterwards
export function play(id, sides) {
	const P = sides.length;
	const own = Array(LANDS.length).fill(-1);
	const n = Array(LANDS.length).fill(NEUTRAL);
	const alive = Array(P).fill(true);
	const gone = Array(P).fill(false); // left, rather than beaten
	const flags = Array(P).fill("");
	const at = Array(P).fill(0);
	const log = [];
	const s = { phase: "pick", seat: 0, round: 0, turn: 0, battles: 0, add: 0, claim: -1, pos: 0, own, n, alive, gone, flags, log, winner: -1, how: "", from: [], e: 0, now: null };

	const saw = (t, more) => log.push({ t, ...more, own: [...own], n: [...n], alive: [...alive] });
	const living = () => alive.flatMap((a, seat) => (a ? [seat] : []));
	const after = (seat) => Array.from({ length: P - 1 }, (_, i) => (seat + 1 + i) % P).filter((x) => alive[x]);

	// most of the others who are left say so
	function votedOut(seat) {
		const others = living().filter((x) => x !== seat);
		const vote = `${seat}.${s.pos}`;
		return others.length > 0 && others.filter((x) => sides[x].v.includes(vote)).length > others.length / 2;
	}
	function leaves(seat) {
		alive[seat] = false;
		gone[seat] = true;
		for (const land of landsOf(own, seat)) own[land] = -1; // the armies stay, and are nobody's
		saw("left", { seat });
	}
	const upcoming = (seat) => sides[seat].a[at[seat]];
	function next(seat) {
		if (votedOut(seat)) {
			leaves(seat);
			return "gone";
		}
		const deed = upcoming(seat);
		if (!deed) return "";
		at[seat]++;
		s.pos++;
		if (deed[1] !== "q") return deed.slice(1);
		leaves(seat);
		return "gone";
	}
	const ended = (winner, how) => {
		Object.assign(s, { phase: "over", winner, how });
		saw("over", { seat: winner, how });
		return s;
	};
	const lastOne = () => (living().length === 1 ? ended(living()[0], "last") : null);

	// a roll by `seat`, where `teller` is whoever acts after it; null while it is not decided
	function roll(seat, first, teller) {
		const e = s.e + 1;
		const ask = [...new Set([first, ...after(seat)])].filter((x) => x >= 0 && x !== seat && alive[x]);
		while (ask.length && votedOut(ask[0])) leaves(ask.shift());
		if (!ask.length) return { alone: true };
		const said = Number(upcoming(teller)?.[0]); // NaN for "-"
		const witness = ask.includes(said) ? said : ask.find((x) => sides[x].links.length >= e);
		const mine = sides[seat].links[e - 1];
		const theirs = witness === undefined ? "" : sides[witness].links[e - 1];
		if (!mine || !theirs) {
			Object.assign(s, { phase: "roll", from: ask, need: e });
			return null;
		}
		s.e = e;
		s.pos++;
		s.last = witness;
		return diceFrom(hash(`glubcq|roll|${id}|${e}|${mine}|${theirs}`));
	}

	// claiming: there and back again round the table, so going first is not worth much
	for (let k = 0; k < PICKS[P] * P; k++) {
		const back = Math.floor(k / P) % 2;
		const seat = back ? P - 1 - (k % P) : k % P;
		while (alive[seat]) {
			Object.assign(s, { phase: "pick", seat, turn: k });
			const deed = next(seat);
			if (!deed) return s;
			if (deed === "gone") break;
			const land = landIn(deed, 1);
			const flag = deed.slice(2);
			if (deed[0] !== "p" || own[land] >= 0 || (!flags[seat] && !FLAGS[land].includes(flag))) continue;
			if (!flags[seat]) flags[seat] = flag;
			own[land] = seat;
			n[land] = ARMIES + Math.max(0, NEAR[land].length - 3) + (P === 2 && k === 1 ? 1 : 0); // second of two has one to make up
			saw("pick", { seat, land });
			break;
		}
		if (living().length < 2) return lastOne();
	}

	for (let round = 1; round <= ROUNDS; round++) {
		for (let seat = 0; seat < P; seat++) {
			if (!alive[seat]) continue;
			if (s.claim === seat && landsOf(own, seat).length >= HOLD) return ended(seat, "held");
			if (s.claim === seat) s.claim = -1;
			Object.assign(s, { phase: "place", seat, round, turn: s.turn + 1, battles: 0, add: incomeOf(own, seat) });
			saw("turn", { seat, round, add: s.add });

			let deed = "";
			while (alive[seat]) {
				deed = next(seat);
				if (!deed) return s;
				if (deed === "gone") break;
				const put = (deed[0] === "r" ? deed.slice(1).match(/../g) : []).map((x) => [landIn(x, 0), parseInt(x[1], 36)]);
				if (put.reduce((sum, [, c]) => sum + c, 0) !== s.add || put.some(([land]) => own[land] !== seat)) continue;
				for (const [land, c] of put) n[land] += c;
				saw("place", { seat, put });
				break;
			}

			let moving = alive[seat];
			while (moving) {
				Object.assign(s, { phase: "act", seat });
				deed = next(seat);
				if (!deed) return s;
				if (deed === "gone") break;
				const [from, to] = [landIn(deed, 1), landIn(deed, 2)];
				if (deed === "e") moving = false;
				const count = deed.length > 3 ? parseInt(deed.slice(3), 36) : n[from] - 1;
				if (!moving) break;
				if (own[from] !== seat || !(count >= 1 && count < n[from])) continue;
				if (deed[0] === "m" && reach(own, seat, from).includes(to)) {
					n[to] += count;
					n[from] -= count;
					saw("move", { seat, from, to, count });
					moving = false;
				} else if (deed[0] === "a" && own[to] !== seat && NEAR[from].includes(to) && s.e < CHAIN - 60) {
					s.now = { seat, from, to };
					const dice = roll(seat, own[to], seat);
					if (!dice) return s;
					if (dice.alone) return lastOne();
					s.now = null;
					s.battles++;
					const was = { a: count, d: n[to], def: own[to] };
					const r = storm(was.a, was.d, dice);
					const won = !r.defend;
					n[from] -= won ? count : count - r.attack;
					n[to] = won ? r.attack : r.defend;
					if (won) own[to] = seat;
					const beaten = won && was.def >= 0 && !own.includes(was.def) ? was.def : -1;
					if (beaten >= 0) alive[beaten] = false;
					saw("battle", { seat, from, to, ...was, rolls: r.rolls, won, beaten });
					if (living().length === 1) return ended(seat, "all");
				}
			}
			if (living().length < 2) return lastOne();
			if (!alive[seat]) continue;

			if (landsOf(own, seat).length >= HOLD) {
				s.claim = seat;
				saw("claim", { seat });
			}
			const [following] = after(seat);
			if (round >= PEACE_FROM && !(round === ROUNDS && following < seat)) {
				const dice = roll(seat, following, following);
				if (!dice) return s;
				if (dice.alone) return lastOne();
				if (dice.chance() < 0.5 / P) return ended(ahead(), "peace");
			}
		}
	}
	return ended(ahead(), "peace");

	// most lands; if that is even, most armies
	function ahead() {
		const worth = (seat) => own.reduce((sum, o, land) => sum + (o === seat ? 1000 + n[land] : 0), 0);
		return living().reduce((best, seat) => (worth(seat) > worth(best) ? seat : best));
	}
}
