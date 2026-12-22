// What a channel's traffic says about it: established or a doorway, flooded or quiet, and
// whether a message is one of many the same.

import { SPAM_FLOOD_PER_KEY, SPAM_SIG_MIN, SPAM_SPRAY_MIN_SIG, SPAM_SPRAY_TOTAL } from "./limits.js";
import { getPowFilter } from "./prefs.js";

// true if entry clears the active proof-of-work bar (android's semantics: a
// nonce must be present AND its committed difficulty AND the delivered id must
// both reach the bar). your own messages always pass.
export function entryPassesPow(entry) {
	const required = getPowFilter();
	if (!required || entry.mine) return true;
	if (entry.guild) return true; // guild messages aren't mined - membership is the gate
	return entry.powCommitted >= required && entry.pow >= required;
}

// content signature for spam grouping: letters only (case-folded, width/accent
// normalized), urls stripped so a rotating link slug can't split a cluster. "" for
// anything too short to be a meaningful signature (bare reactions / punctuation).
export function messageSignature(text) {
	const sig = String(text || "")
		.toLowerCase()
		.normalize("NFKC")
		.replace(/https?:\/\/\S+/g, " ")
		.replace(/[^\p{L}]+/gu, " ")
		.trim();
	return sig.length >= SPAM_SIG_MIN ? sig : "";
}

// per-signature, per-key counts over the current buffer - the basis for global
// broadcast-spam suppression, maintained incrementally as entries enter/leave.
const sigStats = new Map(); // sig -> Map<pubkey, count>
export const flaggedSpamSigs = new Set(); // signatures already swept from the global feed (avoids re-sweeping)
export function sigBump(entry, delta) {
	const s = entry && entry.sig;
	if (!s) return;
	const pk = entry.pubkey || "";
	let byKey = sigStats.get(s);
	if (!byKey) {
		if (delta <= 0) return;
		sigStats.set(s, (byKey = new Map()));
	}
	const n = (byKey.get(pk) || 0) + delta;
	if (n <= 0) byKey.delete(pk);
	else byKey.set(pk, n);
	if (byKey.size === 0) sigStats.delete(s);
}
// a signature reads as a broadcast (not chat) when either one key floods it, or a
// long distinctive line is sprayed across many keys.
export function isGlobalSpam(entry) {
	if (!entry.sig) return false;
	const byKey = sigStats.get(entry.sig);
	if (!byKey) return false;
	let total = 0,
		max = 0;
	for (const n of byKey.values()) {
		total += n;
		if (n > max) max = n;
	}
	if (max >= SPAM_FLOOD_PER_KEY) return true; // one key hammering the same line (any length)
	return total >= SPAM_SPRAY_TOTAL && entry.sig.length >= SPAM_SPRAY_MIN_SIG; // distinctive line across many keys
}

// --- established channels vs. doorways -------------------------------------------
//
// The fair-share cap below answers "one channel is too loud". This answers the shape
// that gets around it: one or two messages each across an endless supply of freshly
// invented geohashes. Every one of those channels is quiet, so every one of them is
// under its share, and the sampler dutifully shows all of them.
//
// The cap could not have caught it, and no amount of tightening would: the cap is
// per channel, and the attack's whole trick is to never be the same channel twice.
//
// What it costs to invent a geohash is nothing. What it costs to have been TALKING in
// one for a while is real - you have to still be there, saying things, minutes later.
// So the axis is not "is this message spam", which is a losing arms race, but "is this
// channel a conversation or a doorway", which the traffic answers by itself.
//
// Two numbers per channel decide it, and they are deliberately different questions:
//
//   depth       how much has been said here at all. A doorway has one to three lines.
//   persistence how many distinct stretches of time it has been said ACROSS.
//
// Persistence is the one that matters and the reason this is not just "old enough".
// A channel holding one message from an hour ago and one from just now has age and no
// life: two buckets, and that is exactly the "dead one-off with a stale message in it"
// case. Requiring three means the room has to have been active in three separate
// stretches, which a single burst - however backdated - cannot manufacture in one go.
const CHANNEL_BUCKET_SEC = 300; // 5 minutes: the grain persistence is measured in
const ESTABLISHED_MIN_MSGS = 4;
const ESTABLISHED_MIN_BUCKETS = 3; // 2 would pass "one old message plus one new one"
const CHANNEL_BUCKETS_KEPT = 24; // ~2h of grain per channel; bounds the set
// Forget a channel entirely after this long silent. Deliberately much longer than the
// ratio window below, and they are not the same clock: the window decides who is
// COUNTED right now, this decides how long we remember what a room is. Cut this to the
// window and every real channel would arrive back at "brand new" a minute after it last
// spoke, having lost the history that made it established - which is the flood rule
// pointed at the wrong people.
export const CHANNEL_IDLE_SEC = 30 * 60;
// How far back a message may be stamped and still be a message about NOW.
//
// Not the ratio window. This one answers "is this line rendering into the past", and
// backlog replay is full of lines that are: they arrive whenever a relay feels like
// sending them, and hushing an hours-old message would be filtering history rather than
// filtering a flood. Kept generous on purpose - shrinking it to the ratio window would
// hand a spammer a bypass, since anything backdated past it is exempt from hushing.
export const STALE_MSG_SEC = 30 * 60;
// The rolling window the ratio is measured over: a channel counts toward EITHER pool
// only if it has said something within this long. Outside it a channel is neither
// established nor a doorway - it is simply not a channel that is happening, and it
// should pull the ratio in no direction at all.
//
// Short on purpose. The question the gate asks is "what is going on RIGHT NOW", and a
// wide window answers a different one: at half an hour, a room that went quiet twenty
// minutes ago was still propping up the "established" side against doorways being
// invented this second, so a flood had to out-produce half an hour of accumulated
// history before it registered. A minute compares live traffic with live traffic.
//
// A window set by the old /ratio command is still honoured if one is stored.
const RATIO_WINDOW_SEC = 60;
const RATIO_WINDOW_MIN = 5; // below this the pools are mostly empty and the ratio is noise
const RATIO_WINDOW_MAX = 60 * 60;
const STORAGE_RATIO_WINDOW_KEY = "glub_ratio_window";

export let ratioWindowSec = RATIO_WINDOW_SEC;
try {
	const raw = Number(localStorage.getItem(STORAGE_RATIO_WINDOW_KEY));
	if (Number.isFinite(raw) && raw >= RATIO_WINDOW_MIN && raw <= RATIO_WINDOW_MAX) ratioWindowSec = Math.floor(raw);
} catch {}

// Future-dated events do not get to buy persistence. Backdated ones can - and that is
// left deliberately open, because backlog replay is indistinguishable from it and
// backlog is precisely what tells a client which channels were real before it
// connected. The trade is a good one: a message backdated far enough to look
// established sorts into the past of a timestamp-ordered feed, which is not where a
// spammer wants to be, and the fair-share cap still bounds whatever they do land.
const CHANNEL_FUTURE_SKEW_SEC = 120;

export const channelLife = new Map(); // geo -> { msgs, buckets: Set<number>, last }

export function noteChannelTraffic(geo, tsSec) {
	if (!geo || geo === "?") return;
	const nowSec = Math.floor(Date.now() / 1000);
	if (tsSec > nowSec + CHANNEL_FUTURE_SKEW_SEC) return; // a clock ahead of ours buys nothing
	let rec = channelLife.get(geo);
	if (!rec) channelLife.set(geo, (rec = { msgs: 0, buckets: new Set(), last: 0 }));
	// Which pool this channel is in, BEFORE the message lands. Compared against the same
	// reading afterwards, so the cached counts are dropped exactly when this message
	// moved the channel between pools - or into or out of the window - and not
	// otherwise. See the note on poolCache: a cache that outlives the numbers it
	// summarises is a gate answering about a network that is no longer there.
	const wasEstablished = recEstablished(rec);
	const wasCounted = rec.last >= nowSec - ratioWindowSec;
	rec.msgs++;
	// The MESSAGE's own time, not the time it happened to reach us - and this was the
	// bug that kept the bar up forever. Relays replay hours of backlog on every connect,
	// so with receive time every long-dead channel in that backlog was stamped "active
	// now": hundreds of one-message rooms landed in the doorway pool at once, the ratio
	// tipped, and it never untipped because the next reconnect refreshed them all again.
	// Read off the event, a dead room is plainly dead however recently it was handed to
	// us, and it falls out of both pools where it belongs.
	rec.last = Math.max(rec.last, tsSec);
	rec.buckets.add(Math.floor(tsSec / CHANNEL_BUCKET_SEC));
	if (rec.buckets.size > CHANNEL_BUCKETS_KEPT) {
		// keep the most recent grain; a channel that has been alive for a day does not
		// need every bucket of it remembered to stay established
		const keep = [...rec.buckets].sort((a, b) => b - a).slice(0, CHANNEL_BUCKETS_KEPT);
		rec.buckets = new Set(keep);
	}
	if (wasEstablished !== recEstablished(rec) || wasCounted !== (rec.last >= nowSec - ratioWindowSec)) poolCache.at = 0;
}

// One definition of "established", read from the record. Both the per-channel question
// and the pool count go through it, so they cannot answer differently.
function recEstablished(rec) {
	return !!rec && rec.msgs >= ESTABLISHED_MIN_MSGS && rec.buckets.size >= ESTABLISHED_MIN_BUCKETS;
}

export function isEstablishedChannel(geo) {
	return recEstablished(channelLife.get(geo));
}

// The two pools, counted over what is actually going on right now rather than over
// everything ever seen - a channel that died an hour ago is not part of either.
//
// Cached for a second: this runs per arriving message, and during exactly the flood it
// exists to detect that is a lot of messages.
export let poolCache = { at: 0, established: 0, fresh: 0 };
export function channelPools() {
	const nowMs = Date.now();
	if (nowMs - poolCache.at < 1000) return poolCache;
	const floor = Math.floor(nowMs / 1000) - ratioWindowSec;
	let established = 0;
	let fresh = 0;
	for (const rec of channelLife.values()) {
		if (rec.last < floor) continue;
		if (recEstablished(rec)) established++;
		else fresh++;
	}
	poolCache = { at: nowMs, established, fresh };
	return poolCache;
}

// Below these, on EITHER side, the answer is always no - whatever the ratio says.
//
// Two floors rather than one, because the two sides are guarding different things.
//
// A handful of new rooms on a quiet network is a quiet network, not an attack, and
// "hello, anyone here?" in a channel nobody has used yet is the single most important
// message the global view can show: it is how a channel starts. RATIO_MIN_DOORWAYS is
// what protects that, and it is the higher of the two.
//
// RATIO_MIN_ACTIVE says something different: there has to be real conversation on the
// network before it is worth filtering anything to protect it. It sat at the same
// height as the doorway floor and did not need to - three rooms talking in the last
// minute is a network with something going on in it, and holding out for six meant a
// small live network watched a flood arrive with the gate still down. One or two rooms
// still show a flood in full, held back only by the per-channel fair-share cap.
//
// Written as `<` against the number a side must REACH, so each constant is the
// threshold it names rather than one below it.
const RATIO_MIN_ACTIVE = 3; // rooms really talking, before filtering is worth doing
const RATIO_MIN_DOORWAYS = 6; // brand-new rooms, before it is a flood rather than a hello

// One predicate for the gate (and anything that ever wants to report on it), so a debug
// view can never disagree with the thing it is reporting on.
export function floodRuleOn({ established, fresh }) {
	if (fresh < RATIO_MIN_DOORWAYS || established < RATIO_MIN_ACTIVE) return false;
	return fresh > established;
}
