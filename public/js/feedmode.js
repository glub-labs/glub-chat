// The global feed's busy switch: the noise meter that decides when the feed becomes a
// list of channels, and the per-channel tally the list is made of.
//
// Shared, and that is the point of it being its own file: the api runs this over
// everything its aggregator hears and is the AUTHORITY - its verdict is written into
// the html the page arrives in and pushed down the stream to open tabs - and the
// client runs the same code over its own view only as the FALLBACK, for a reader with
// server assist off or an api that cannot be reached. One implementation, so the two
// can never disagree about what "too noisy" means.
//
// No dom and no clock of its own: every function takes `now`, so tests can drive it.

// Measured as EXPOSURE, not as a count. Every line the feed could not show adds one to
// a meter that drains with a half-life, so traffic that starts and stops still
// accumulates - a flood cannot slip under it by coming in bursts. Two ways in:
//   - sustained: rateTrigger noise lines a minute held for sustainMs;
//   - accumulated: the meter past meterTrigger, however it got there.
// One way out: the meter under `calm`, kept there for a cooldown that DOUBLES with each
// re-trigger inside the hour (5, 10, 20, 40 min... capped at 2 h). A real surge clears
// in minutes; a stop-start flood only makes the list stickier.
export const NOISE_DEFAULTS = Object.freeze({
	halfLifeMs: 10 * 60_000,
	rateTrigger: 100,
	sustainMs: 2 * 60_000,
	meterTrigger: 300,
	calm: 30,
	cooldownBaseMs: 5 * 60_000,
	cooldownMaxMs: 2 * 3600_000,
	triggerMemoryMs: 3600_000,
});

export function createNoiseMeter(options = {}) {
	const o = { ...NOISE_DEFAULTS, ...options };
	let meter = 0;
	let meterAt = 0;
	const times = []; // ms of noise lines in the last minute
	let overSince = 0; // when the rate last crossed the trigger, 0 while under it
	let calmSince = 0; // when the meter last fell under `calm` while on
	const triggers = []; // ms of each entry, for the cooldown
	let on = false;

	const decayed = (now) => (meterAt ? meter * Math.pow(0.5, (now - meterAt) / o.halfLifeMs) : 0);
	const rate = (now) => {
		while (times.length && now - times[0] > 60_000) times.shift();
		return times.length;
	};
	const cooldownMs = (now) => {
		const recent = triggers.filter((t) => now - t < o.triggerMemoryMs).length;
		return Math.min(o.cooldownMaxMs, o.cooldownBaseMs * 2 ** Math.max(0, recent - 1));
	};
	function enter(now) {
		on = true;
		calmSince = 0;
		triggers.push(now);
		while (triggers.length && now - triggers[0] > o.triggerMemoryMs) triggers.shift();
	}

	return {
		get on() {
			return on;
		},
		// one line the feed could not show. true when it tipped the meter over
		note(now = Date.now()) {
			meter = decayed(now) + 1;
			meterAt = now;
			times.push(now);
			if (times.length > 4 * o.rateTrigger) times.splice(0, times.length - 4 * o.rateTrigger);
			if (!on && meter >= o.meterTrigger) {
				enter(now);
				return true;
			}
			return false;
		},
		// the periodic look. true when the state changed
		evaluate(now = Date.now()) {
			const r = rate(now);
			const m = decayed(now);
			if (r >= o.rateTrigger) overSince = overSince || now;
			else overSince = 0;
			if (!on) {
				if ((overSince && now - overSince >= o.sustainMs) || m >= o.meterTrigger) {
					enter(now);
					return true;
				}
				return false;
			}
			if (m < o.calm && r < o.rateTrigger) {
				calmSince = calmSince || now;
				if (now - calmSince >= cooldownMs(now)) {
					on = false;
					calmSince = 0;
					return true;
				}
			} else calmSince = 0; // noisy again: the calm starts over
			return false;
		},
		// Take a verdict from elsewhere (the client, adopting the api's). Turning on this
		// way counts as a trigger, so a fallback that takes over keeps the same cooldown.
		set(value, now = Date.now()) {
			if (value && !on) enter(now);
			else if (!value) {
				on = false;
				calmSince = 0;
			}
		},
		// nothing left to watch: a caller's ticker can stop
		idle(now = Date.now()) {
			return !on && decayed(now) < 1 && rate(now) === 0;
		},
		stats(now = Date.now()) {
			return {
				on,
				meter: Math.round(decayed(now)),
				perMin: rate(now),
				cooldownMs: cooldownMs(now),
				calmForMs: on && calmSince ? now - calmSince : 0,
			};
		},
	};
}

// SPREAD, NOT VOLUME. The meter is for NETWORK-WIDE floods - many channels, many burner
// keys, spam outnumbering the real network - and a loud room or three is not that: the
// feed's per-channel share already holds each one to a few lines and stacks the rest
// ("#dr +34"), which is the feed working, not failing. So noise only counts toward the
// lockdown when it comes from OUTSIDE the `ignoreTop` noisiest channels of the last
// minute. One, two or three rooms flooding move the meter not at all; a fourth starts to;
// a spray across hundreds of rooms counts in full.
//
// The top set is recomputed at most every `refreshMs` - a random-channel spray means
// thousands of channels, and ranking them on every line would be the flood's own cost
// paid again.
export function createSpreadFilter({ ignoreTop = 3, windowMs = 60_000, refreshMs = 1000, maxChannels = 5000 } = {}) {
	const byGeo = new Map(); // geo -> [ms of noise lines in the window]
	let top = new Set();
	let topMin = 0; // the smallest count inside the top set
	let rankedAt = 0;
	function rank(now) {
		rankedAt = now;
		const counts = [];
		for (const [geo, times] of byGeo) {
			while (times.length && now - times[0] > windowMs) times.shift();
			if (!times.length) byGeo.delete(geo);
			else counts.push([geo, times.length]);
		}
		counts.sort((a, b) => b[1] - a[1]);
		const head = counts.slice(0, ignoreTop);
		top = new Set(head.map((c) => c[0]));
		topMin = head.length < ignoreTop ? 0 : head[head.length - 1][1];
	}
	return {
		// one noise line from `geo`: true when it counts toward the lockdown
		counts(geo, now = Date.now()) {
			let times = byGeo.get(geo);
			if (!times) {
				if (byGeo.size >= maxChannels) rank(now); // prunes the quiet ones
				byGeo.set(geo, (times = []));
			}
			times.push(now);
			if (times.length > 2000) times.splice(0, times.length - 2000);
			// re-ranked on a timer, and AT ONCE when this channel has just overtaken the top
			// set - so a room that bursts is recognised on its first loud lines, not a second
			// later. A spray never trips this: each of its rooms has one line.
			if (now - rankedAt > refreshMs || (!top.has(geo) && times.length > topMin && times.length > 1)) rank(now);
			return !top.has(geo);
		},
		// Is this one of the rooms the feed is holding back the most right now? The list
		// uses it to rank such a room LAST and dimmed: a channel flooding hard enough to
		// lead the noise is not where anyone should be sent first, however many keys it
		// has. Needs real volume (minNoise in the window) so a quiet network's "top three"
		// - a line or two each - is not marked.
		isLoud(geo, now = Date.now(), minNoise = 20) {
			if (now - rankedAt > refreshMs) rank(now);
			const times = byGeo.get(geo);
			return !!times && top.has(geo) && times.length >= minNoise;
		},
	};
}

// CHANNEL CHURN: how many channels are being created a minute. Real rooms appear a few at
// a time; a random-channel spray (random geohash, random name, burner key) is thousands.
// The FIRST line of a channel nobody has used lately, while the creation rate is over
// `base`, is noise - which is how a spray that never puts two lines in one room still
// registers, and why a new room that turns out loud is not counted line after line (its
// later lines are the spread filter's to judge).
//
// Warm-up: for `warmupMs` (default: memoryMs) after it starts, every channel is "new" to
// this meter - a server restarting into a busy network is not a creation spree - so
// nothing counts. A browser, which starts out knowing no channels at all, uses a shorter
// one: it has the server's verdict for the first minutes when the api is there, and is
// on its own (and should notice a flood already under way) when it is not.
export function createChurnMeter({ base = 30, windowMs = 60_000, memoryMs = 10 * 60_000, warmupMs = memoryMs, maxChannels = 50_000 } = {}) {
	const firstSeen = new Map(); // geo -> ms
	const created = []; // ms of each first sighting in the window
	let sweptAt = 0;
	let startedAt = 0;
	return {
		// one live line in `geo`: true when it is a new channel during abnormal churn
		isNoise(geo, now = Date.now()) {
			startedAt ||= now;
			if (now - sweptAt > 30_000) {
				sweptAt = now;
				for (const [g, t] of firstSeen) if (now - t > memoryMs) firstSeen.delete(g);
			}
			while (created.length && now - created[0] > windowMs) created.shift();
			const seen = firstSeen.get(geo);
			if (seen === undefined) {
				if (firstSeen.size >= maxChannels) firstSeen.delete(firstSeen.keys().next().value);
				firstSeen.set(geo, now);
				created.push(now);
				return now - startedAt >= warmupMs && created.length > base;
			}
			firstSeen.set(geo, Math.max(seen, now - memoryMs / 2)); // still in use: remembered
			return false;
		},
		perMin(now = Date.now()) {
			while (created.length && now - created[0] > windowMs) created.shift();
			return created.length;
		},
	};
}

// The share a channel gets of the feed: `cap` lines a minute (by message time). Past
// it a line is not shown, and so it is noise. The client's own feed has finer rules
// (two offset grids, runs, doorways); this is the plain version of the same budget for
// the api, which has no feed to draw but has to judge what one would have held back.
export function createShareCounter({ cap = 8, windowSec = 60, maxChannels = 2000 } = {}) {
	const byGeo = new Map(); // geo -> { bucket, n }
	return {
		// true when this line is over the channel's share
		over(geo, tsSec) {
			const bucket = Math.floor(Number(tsSec) / windowSec);
			let rec = byGeo.get(geo);
			if (!rec) {
				if (byGeo.size >= maxChannels) byGeo.delete(byGeo.keys().next().value);
				byGeo.set(geo, (rec = { bucket, n: 0 }));
			}
			if (bucket > rec.bucket) {
				rec.bucket = bucket;
				rec.n = 0;
			} else if (bucket < rec.bucket) return false; // a late line from a past minute
			rec.n++;
			return rec.n > cap;
		},
	};
}

// Who is talking where, for the list. Bounded every way it can grow: channels tracked,
// stamps per channel, senders per channel (a sybil flood is thousands of fresh keys
// into one room - past the cap the longest-quiet go), and rooms silent for the whole
// window are swept rather than left to the cap.
// While the busy verdict is in force, a channel this crowded is not a channel, it is
// the flood: the api stops reading it altogether (see api/feedmode.mjs) and neither side
// lists it. Real rooms are nowhere near this; a sybil swarm reaches it in a minute.
export const FLOOD_DROP_USERS = 100;

export const ACTIVITY_DEFAULTS = Object.freeze({
	windowSec: 5 * 60,
	maxChannels: 400,
	maxTimes: 600,
	maxSenders: 1000,
});

export function createChannelActivity(options = {}) {
	const o = { ...ACTIVITY_DEFAULTS, ...options };
	const byGeo = new Map(); // geo -> { senders: Map pk -> sec, times: [sec], last }
	let sweptAt = 0;

	function sweep(nowSec) {
		sweptAt = nowSec;
		const floor = nowSec - o.windowSec;
		for (const [geo, rec] of byGeo) {
			if (rec.last < floor) {
				byGeo.delete(geo);
				continue;
			}
			for (const [pk, t] of rec.senders) if (t < floor) rec.senders.delete(pk);
		}
	}

	return {
		get size() {
			return byGeo.size;
		},
		note(geo, pubkey, sec, nowSec = Math.floor(Date.now() / 1000)) {
			if (!geo || geo === "?") return;
			const t = Number(sec) || nowSec;
			let rec = byGeo.get(geo);
			if (!rec) {
				// Full: the LEAST VALUABLE room goes - fewest people first, the stalest of
				// those. Evicting by age alone let a random-channel spray (hundreds of fresh
				// one-line rooms) push every real conversation out of the tracker.
				if (byGeo.size >= o.maxChannels) {
					let worst = null;
					let worstN = Infinity;
					for (const [g, r] of byGeo) {
						const n = r.senders.size;
						if (n < worstN || (n === worstN && r.last < worst[1].last)) {
							worst = [g, r];
							worstN = n;
						}
					}
					if (worst) byGeo.delete(worst[0]);
				}
				byGeo.set(geo, (rec = { senders: new Map(), times: [], last: 0 }));
			}
			const pk = String(pubkey || "").toLowerCase();
			if (pk) {
				// re-inserted so the map stays in last-spoke order, oldest first
				const had = rec.senders.get(pk) || 0;
				rec.senders.delete(pk);
				rec.senders.set(pk, Math.max(had, t));
				if (rec.senders.size > o.maxSenders) rec.senders.delete(rec.senders.keys().next().value);
			}
			rec.times.push(t);
			if (rec.times.length > o.maxTimes) rec.times.splice(0, rec.times.length - o.maxTimes);
			rec.last = Math.max(rec.last, t);
			if (nowSec - sweptAt > 30) sweep(nowSec);
		},
		// distinct senders in the window, for one channel
		people(geo, nowSec = Math.floor(Date.now() / 1000)) {
			const rec = byGeo.get(geo);
			if (!rec) return 0;
			const floor = nowSec - o.windowSec;
			let n = 0;
			for (const t of rec.senders.values()) if (t >= floor) n++;
			return n;
		},
		forget(geo) {
			byGeo.delete(geo);
		},
		// [{ geo, people, perMin, last, loud }], ranked by PEOPLE first so a room one key
		// is shouting into cannot top the list by volume; rate breaks ties. Lots of
		// traffic from very few people is what a flood looks like: listed, but last.
		list({ nowSec = Math.floor(Date.now() / 1000), limit = 60, skip = null, blocked = null, extraPeople = null } = {}) {
			const floor = nowSec - o.windowSec;
			const out = [];
			for (const [geo, rec] of byGeo) {
				if (rec.last < floor) continue;
				if (skip && skip(geo)) continue;
				const people = new Set();
				for (const [pk, t] of rec.senders) if (t >= floor && !(blocked && blocked(pk))) people.add(pk);
				if (extraPeople) for (const pk of extraPeople(geo) || []) people.add(String(pk).toLowerCase());
				let perMin = 0;
				for (let i = rec.times.length - 1; i >= 0 && rec.times[i] >= nowSec - 60; i--) perMin++;
				const loud = perMin >= 20 && perMin / Math.max(1, people.size) > 10;
				out.push({ geo, people: people.size, perMin, last: rec.last, loud });
			}
			out.sort((a, b) => a.loud - b.loud || b.people - a.people || b.perMin - a.perMin || b.last - a.last);
			return out.slice(0, limit);
		},
	};
}

// Is this a channel the busy list and the global feed carry? A geohash (its alphabet:
// base32 without a, i, l, o) or a "%named" channel. Anything else - "#bitchat",
// "#hello" - names no place and no named room, so neither lists it; it can still be
// opened by typing it.
const GEOHASH_RE = /^[0-9bcdefghjkmnpqrstuvwxyz]{1,12}$/i;
export function isListableChannel(geo) {
	const g = String(geo || "");
	return g.startsWith("%") ? g.length > 1 : GEOHASH_RE.test(g);
}

// A row that came from somewhere else (the api's stream, the html seed) made safe to
// draw: a channel key of channel characters, numbers that are numbers.
export function cleanRow(r) {
	if (!r || typeof r !== "object") return null;
	const geo = String(r.geo || "");
	if (!/^%?[^\s<>"'&\\]{1,64}$/u.test(geo)) return null;
	const n = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
	return { geo, people: n(r.people), perMin: n(r.perMin), last: n(r.last), loud: !!r.loud };
}
