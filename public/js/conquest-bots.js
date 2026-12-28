// Somebody to play conquest against when there is nobody around. Give it the game as
// everybody sees it (conquest.js, play) and it says what it would do next, in the same
// letters a player's own client uses. It sees the board and the odds and nothing else: the
// dice are as unknown to it as to anybody.

import { FLAGS, HOLD, NEAR, canAttack, continentOf, holds, landsOf, letter, oddsOf, reach } from "./conquest.js";

// What each is like. `nerve` is how poor a chance it still takes, `greed` what a continent of
// its own is worth to it, `spite` what taking somebody else's is, `reach` how many battles a
// turn it cares to fight.
export const BOTS = [
	{ name: "caesarbot", nerve: 0.56, greed: 1, spite: 1.5, reach: 7 },
	{ name: "cleobot", nerve: 0.68, greed: 1.6, spite: 0.8, reach: 5 },
	{ name: "napoleobot", nerve: 0.48, greed: 0.8, spite: 1, reach: 9 },
];

const most = (list, worth) => {
	let best = null;
	for (const x of list) {
		const w = worth(x);
		if (w !== null && (!best || w > best.w)) best = { x, w };
	}
	return best;
};

// the strongest army that could come at a land next turn
const threat = (s, land) => NEAR[land].reduce((top, x) => (s.own[x] >= 0 && s.own[x] !== s.seat ? Math.max(top, s.n[x] - 1) : top), 0);

// how much a land of mine wants more armies: what it would cost to lose it, times how likely
function need(s, bot, land) {
	const danger = threat(s, land);
	if (!danger) return 0;
	const whole = holds(s.own, s.seat, continentOf(land)) ? 1 + continentOf(land).bonus * bot.greed * 0.6 : 1;
	return whole * oddsOf(danger, s.n[land]);
}

// what taking a land would be worth
function prize(s, bot, land) {
	const { own, seat } = s;
	const c = continentOf(land);
	const have = c.lands.filter((x) => own[x] === seat).length;
	const owner = own[land];
	let worth = 1 + (have / c.lands.length) * bot.greed;
	if (have === c.lands.length - 1) worth += c.bonus * bot.greed;
	if (owner >= 0) {
		const theirs = landsOf(own, owner).length;
		if (holds(own, owner, c)) worth += c.bonus * bot.spite;
		if (theirs === 1) worth += 3;
		if (theirs >= HOLD - 3) worth += bot.spite;
		if (s.claim === owner) worth += 12; // or the game is over
	}
	// near the end it is lands that count
	return worth + (s.round >= 5 ? 1 : 0);
}

// the best attack there is, if so many more armies stood where it starts from
function attack(s, bot, extra = 0) {
	const all = landsOf(s.own, s.seat).flatMap((from) => NEAR[from].filter((to) => s.own[to] !== s.seat).map((to) => [from, to]));
	return most(all, ([from, to]) => {
		const armies = s.n[from] - 1 + extra;
		const chance = oddsOf(armies, s.n[to]);
		const urgent = s.claim >= 0 && s.own[to] === s.claim;
		if (armies < 1 || chance < (urgent ? 0.15 : bot.nerve)) return null;
		return prize(s, bot, to) * chance * chance - s.n[to] * 0.12;
	});
}

function pick(s, random) {
	const { own, seat } = s;
	const land = most(landsOf(own, -1), (x) => {
		const c = continentOf(x);
		const count = (who) => c.lands.filter((y) => own[y] === who).length;
		const rivals = c.lands.filter((y) => own[y] >= 0 && own[y] !== seat).length;
		const beside = NEAR[x].filter((y) => own[y] === seat).length;
		const spoils = s.alive.some((_, who) => who !== seat && count(who) === c.lands.length - 1) ? 2 : 0;
		return count(seat) * 2 - rivals * 0.8 + beside + c.bonus / c.lands.length + spoils + random() * 1.5;
	}).x;
	const flags = FLAGS[land].slice(0, 3);
	return `p${letter(land)}${s.flags[seat] || flags[Math.floor(random() * flags.length)]}`;
}

function place(s, bot) {
	const n = [...s.n];
	const now = { ...s, n };
	const mine = landsOf(s.own, s.seat);
	const aim = attack(now, bot, s.add);
	const put = new Map();
	const add = (land) => {
		put.set(land, (put.get(land) || 0) + 1);
		n[land]++;
	};
	for (let i = 0; i < s.add; i++) {
		// enough for the attack it has in mind, and the rest where it would hurt most
		if (aim && oddsOf(n[aim.x[0]] - 1, n[aim.x[1]]) < 0.9) add(aim.x[0]);
		else {
			const weak = most(mine, (land) => need(now, bot, land));
			add(weak.w > 0.35 || !aim ? weak.x : aim.x[0]);
		}
	}
	return `r${[...put].map(([land, c]) => letter(land) + c.toString(36)).join("")}`;
}

function go(s, bot) {
	const best = s.battles < bot.reach || s.claim >= 0 ? attack(s, bot) : null;
	if (best && best.w > 0.3) {
		const [from, to] = best.x;
		const all = s.n[from] - 1;
		// leave behind what it can spare, if there is somebody to leave it for
		let count = all;
		if (threat({ ...s, own: s.own.map((o, x) => (x === to ? s.seat : o)) }, from)) while (count > 1 && oddsOf(count - 1, s.n[to]) > 0.93) count--;
		return `a${letter(from)}${letter(to)}${count === all ? "" : count.toString(36)}`;
	}
	// up from where nobody can come at them to where somebody can
	const idle = most(landsOf(s.own, s.seat).filter((x) => s.n[x] > 1 && !canAttack(s, x)), (x) => s.n[x]);
	if (idle) {
		const front = most(reach(s.own, s.seat, idle.x).filter((x) => NEAR[x].some((y) => s.own[y] !== s.seat)), (x) => 0.1 + need(s, bot, x));
		if (front) return `m${letter(idle.x)}${letter(front.x)}`;
	}
	return "e";
}

export function think(s, bot, random = Math.random) {
	return s.phase === "pick" ? pick(s, random) : s.phase === "place" ? place(s, bot) : go(s, bot);
}
