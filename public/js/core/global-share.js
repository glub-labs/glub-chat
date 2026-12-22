// Fair shares of the global feed: how many of its lines one channel may hold.

import { channelLife, channelPools, ratioWindowSec } from "./channel-traffic.js";

// THE GLOBAL FEED IS A SAMPLE, NOT A TRANSCRIPT.
//
// What used to be here was a pile of detectors, each shaped around one attack that
// had already happened: hundreds of burner keys posting once each, then two keys
// pasting a novel at 26 messages a minute. Every one of them worked exactly once.
// The next flood was a shape none of them described, it walked straight through,
// and the answer was always going to be another constant tuned to the last thing
// that got past - a permanent losing race against whoever is bored that week.
//
// So stop describing attackers. The global view exists to let you SAMPLE the
// network and decide where you want to be; it was never meant to be a faithful
// 1:1 merge of every channel. Nothing about it needs every message. What it needs
// is that no single channel can spend everyone else's screen - and that is a
// property of the FEED, which we control, not of the traffic, which we don't.
//
// The rule, and it is the whole rule: any one channel may occupy at most
// GLOBAL_SHARE_CAP lines of the global feed per minute. Under that, a channel is
// passed through untouched - which is nearly all of them, nearly all the time.
// Over it, the extra messages are simply not drawn, and the next line that IS
// drawn carries a "+N" so the volume stays legible instead of just vanishing.
//
// This does not care what the messages contain, who sent them, how many keys were
// used, how long they are, or whether they are spam at all. A flood and a genuinely
// busy room are the same thing from the feed's point of view - too loud for a
// sampler - and both want the same treatment. That is why it cannot be evaded:
// there is no pattern to avoid matching, only a rate, and the rate is the attack.
//
// Nothing is censored. Open the channel and every message is there, in full - the
// cap applies only to the aggregated view, and only while the channel is loud.
//
// Accounted in MINUTES OF MESSAGE TIME, and that word "message" is the whole of it:
// the bucket a line falls in is floor(its own created_at / 60), so it does not depend
// on when we heard it, on what else we had heard by then, or on what order any of it
// arrived in. Each (channel, minute) admits at most GLOBAL_SHARE_CAP lines, whichever
// ones happen to reach us first.
//
// This was a BACKWARD-LOOKING SLIDING WINDOW, and the comment here claimed it was
// order-independent for exactly that reason. It is not, and the exception is not
// exotic: it counted the channel's already-drawn lines between t-60 and t, so a burst
// arriving NEWEST FIRST found nothing behind each message - every previously drawn line
// sat in its future - and the whole burst walked through untouched. Newest-first is the
// order /api/history answers in, and assist is on by default. Measured on the reader's
// own sample: fifteen lines from one channel over fifty-two seconds, of which the cap
// stopped seven when they arrived oldest-first and NONE when they arrived newest-first.
//
// What a single grid of buckets gives up is the smooth edge, and it gives up more of it
// than is comfortable: eight lines either side of a boundary is sixteen in a moment. On
// a thirty-six second burst - which is the size of the sample that started this - that
// was fourteen of fifteen lines through, measured, not reasoned about.
//
// So TWO grids, offset by half a bucket, and a line has to fit in both. Their boundaries
// alternate every thirty seconds, so any span shorter than that contains a boundary of
// at most one of them - and the other grid therefore holds the whole span in a single
// bucket. The guarantee that buys is the one worth stating: AT MOST GLOBAL_SHARE_CAP
// LINES FROM ONE CHANNEL IN ANY THIRTY SECONDS, plus the per-minute cap on each grid for
// sustained traffic. Both are pure functions of the message's own timestamp, so both
// survive any arrival order.
export const GLOBAL_SHARE_WINDOW_SEC = 60;
export const GLOBAL_SHARE_OFFSET_SEC = 30; // the second grid's phase; half a window, by construction
// 8 a minute is one line every 7-8 seconds from any single room. A quiet channel
// never comes close; a lively one is thinned rather than silenced; a firehose at
// 26/mpm ends up at roughly one line in three. Because the window slides, short
// flurries pass in full - five things said in ten seconds are all under the cap,
// and it only bites on sustained volume.
export const GLOBAL_SHARE_CAP = 8;
// ...and a second, different limit, because a rate cap alone does not buy DIVERSITY.
//
// Eight lines a minute from one room, with nothing else between them, is still the
// whole screen - which is what the global view exists not to be. So a channel may also
// take at most this many CONSECUTIVE lines of the feed before something else has to
// speak. Four is enough to follow an exchange and short enough that no room owns the
// view.
//
// Only while there IS something else to make room for. On a network where one channel
// is the only thing talking, holding its lines back would leave the feed showing nothing
// at all and teach the reader that the app is broken - so the run cap stands down unless
// some OTHER channel has traffic in the ratio window, and the rate cap above carries the
// whole load there.
export const GLOBAL_RUN_CAP = 4;

// --- fair-share sampling of the global feed (see GLOBAL_SHARE_* above) -------
// Per channel, the event-times of the messages we actually DREW into the global
// feed, plus how many we've passed over since the last one we drew.
export const shareLog = new Map(); // geo -> { a, b: Map<bucket, drawn> (two offset grids), skipped }

// The channel of the last line the global feed DREW, and how many in a row it has had.
//
// Kept apart from shareLog because it is a fact about the FEED rather than about any
// one channel: the question it answers is "has anybody else had a turn", and no
// per-channel record can see that. Updated only when a line actually takes a seat -
// a line we hushed did not have a turn and must not end anybody's run.
export let runGeo = "";
export let runLength = 0;

// Does this message get one of its channel's seats in the global feed?
//
// Asked once, at arrival, and the answer is then baked onto the entry - never
// re-derived on redraw. A seat is spent when it's taken, so asking twice would
// charge one message twice; and a decision that changed under a redraw would make
// rows appear and disappear as you scrolled, which is worse than either answer.
//
// Returns the number of messages skipped since this channel was last drawn, or -1
// for "no seat". The count rides along on the line that does get drawn.
// Is anybody OTHER THAN THIS CHANNEL using this screen? See GLOBAL_RUN_CAP: the run
// limit is about making room, and on a network with one room talking there is no room to
// make.
//
// "Other than this channel" rather than "at least two channels", which is what this
// asked first and is not the same question. The two part company exactly when the loud
// channel's own traffic is too old to count as current - a backdated flood - and there
// the sloppy version reads its way to "only one channel is active" while a perfectly
// live second channel sits there wanting the feed.
//
// Counted over channels with traffic in the ratio window INCLUDING ones we are hushing.
// That is the point: a channel being held back is still a channel that wants the feed.
export function otherChannelTalking(geo) {
	const { established, fresh } = channelPools();
	const total = established + fresh;
	if (!total) return false;
	const self = channelLife.get(geo);
	const counted = !!self && self.last >= Math.floor(Date.now() / 1000) - ratioWindowSec;
	return total - (counted ? 1 : 0) >= 1;
}

export function globalSeat(geo, tsSec) {
	if (!geo || geo === "?") return 0;
	let rec = shareLog.get(geo);
	if (!rec) shareLog.set(geo, (rec = { a: new Map(), b: new Map(), skipped: 0 }));

	// Which minute of MESSAGE time this line belongs to, on each of the two offset
	// grids. Pure functions of the message's own timestamp, which is the whole of what
	// makes this order-independent: the same set of messages fills the same buckets
	// whatever sequence we happen to see them in.
	const ba = Math.floor(tsSec / GLOBAL_SHARE_WINDOW_SEC);
	const bb = Math.floor((tsSec + GLOBAL_SHARE_OFFSET_SEC) / GLOBAL_SHARE_WINDOW_SEC);
	const da = rec.a.get(ba) || 0;
	const db = rec.b.get(bb) || 0;

	// TOO LOUD: full on EITHER grid is full. It has to fit in both, which is what turns
	// two per-minute caps into a real thirty-second guarantee (see the note above).
	if (da >= GLOBAL_SHARE_CAP || db >= GLOBAL_SHARE_CAP) {
		rec.skipped++;
		return -1;
	}
	// TOO GREEDY: it has had the last GLOBAL_RUN_CAP lines of the feed to itself and
	// somebody else is waiting. Checked second because it is the rarer and softer of the
	// two - one line from any other channel clears it.
	if (geo === runGeo && runLength >= GLOBAL_RUN_CAP && otherChannelTalking(geo)) {
		rec.skipped++;
		return -1;
	}

	rec.a.set(ba, da + 1);
	rec.b.set(bb, db + 1);
	// a few minutes of grain is all either grid is ever asked about; the rest is history
	// the idle sweep below would drop anyway
	for (const grid of [rec.a, rec.b]) {
		if (grid.size > 4) {
			for (const k of [...grid.keys()].sort((x, y) => x - y).slice(0, grid.size - 4)) grid.delete(k);
		}
	}
	// the run is only extended by a line that was actually DRAWN
	if (geo === runGeo) runLength++;
	else {
		runGeo = geo;
		runLength = 1;
	}
	const skipped = rec.skipped;
	rec.skipped = 0;
	return skipped;
}

// drop idle channels so shareLog can't grow across a long session
setInterval(() => {
	const floor = Math.floor(Math.floor(Date.now() / 1000) / GLOBAL_SHARE_WINDOW_SEC) - 5;
	for (const [g, rec] of shareLog) {
		for (const grid of [rec.a, rec.b]) for (const k of grid.keys()) if (k < floor) grid.delete(k);
		if (!rec.a.size && !rec.b.size && !rec.skipped) shareLog.delete(g);
	}
}, GLOBAL_SHARE_WINDOW_SEC * 1000);
