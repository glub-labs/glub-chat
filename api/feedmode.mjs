// The api's half of the busy switch (see public/js/feedmode.js for the meter itself).
//
// The aggregator hears every channel, so this is where "is the global feed drowning"
// is decided for everybody: one verdict from the whole network, instead of each tab
// judging from whatever its own relays happened to bring it. The verdict reaches
// readers two ways - written into the html a page arrives in (server/index.mjs asks
// /api/feedmode), and pushed down /api/stream to tabs already open.
//
// DROPPED CHANNELS. While the verdict is "channels", a channel that reaches
// FLOOD_DROP_USERS distinct senders in the window is treated as the flood itself and
// stops existing for this api: the aggregator refuses its events before verifying a
// single signature (no store, no stream, no bot, no tally), its stored history and
// presence are withheld, and it leaves the list. Once dropped it stays dropped until the
// verdict lifts - judging it again would mean reading it again, which is the thing
// being refused - and then every drop is forgiven at once.
//
// An admin can pin it: "on" (the channels page, whatever the meter says), "off" (the
// feed, whatever the meter says) or "auto". The pin survives a restart.
import { readFileSync, writeFileSync } from "node:fs";
import { isCoded } from "../public/js/core/coded.js";
import { createNoiseMeter, createShareCounter, createChannelActivity, createSpreadFilter, createChurnMeter, FLOOD_DROP_USERS, isListableChannel } from "../public/js/feedmode.js";

const OVERRIDES = new Set(["auto", "on", "off"]);
// a line older than this when it arrives is a replay, not traffic anyone is reading
const STALE_SEC = 120;
const ROWS = 60;

// `hasHistory(geo)`: whether opening the channel would show anything. A row for a room
// whose stored history has been pruned or evicted opens onto an empty page, so it is not
// listed - and is forgotten, so it comes back only with fresh activity.
//
// What the meter is fed, and why it is not simply "lines over a channel's share": that is
// VOLUME, and one loud room has plenty of it while the feed copes fine. The lockdown is
// for a NETWORK-WIDE flood, so it is fed SPREAD - see createSpreadFilter (a line counts
// only from outside the few noisiest channels) and createChurnMeter (lines in brand-new
// channels while channels are being created far faster than a network makes them).
// FLOOD_IGNORE_TOP and FLOOD_NEW_CHANNELS_PER_MIN tune the two.
export function createFeedMode({ statePath, onChange = () => {}, now = () => Date.now(), meterOptions, hasHistory = () => true } = {}) {
	const meter = createNoiseMeter(meterOptions);
	const spread = createSpreadFilter({ ignoreTop: Number(process.env.FLOOD_IGNORE_TOP) || 3 });
	const churn = createChurnMeter({ base: Number(process.env.FLOOD_NEW_CHANNELS_PER_MIN) || 30 });
	const share = createShareCounter();
	const activity = createChannelActivity();
	let override = "auto";
	try {
		const saved = JSON.parse(readFileSync(statePath, "utf8"));
		if (OVERRIDES.has(saved?.override)) override = saved.override;
	} catch {}

	const dropped = new Set();
	const mode = () => (override === "on" ? "channels" : override === "off" ? "feed" : meter.on ? "channels" : "feed");
	let lastMode = mode();
	const changed = () => {
		const m = mode();
		if (m === lastMode) return;
		lastMode = m;
		if (m === "feed" && dropped.size) {
			console.log(`[feedmode] flood over: reading ${dropped.size} dropped channel(s) again`);
			dropped.clear();
		}
		onChange(m);
	};

	return {
		// every fresh, live chat line the aggregator accepted (either transport)
		noteLive(ev, geo) {
			const t = now();
			const nowSec = Math.floor(t / 1000);
			if (!geo || !ev || isCoded(ev.content) || nowSec - Number(ev.created_at) > STALE_SEC) return;
			activity.note(geo, ev.pubkey, ev.created_at, nowSec);
			// noise: a brand-new channel in a creation spree, or a line over its channel's
			// share from outside the noisiest few - either way, spread across the network
			const newSpree = churn.isNoise(geo, t);
			const overShare = share.over(geo, ev.created_at);
			if ((newSpree || (overShare && spread.counts(geo, t))) && meter.note(t)) changed();
			if (mode() === "channels" && activity.people(geo, nowSec) >= FLOOD_DROP_USERS) {
				dropped.add(geo);
				activity.forget(geo);
				console.log(`[feedmode] dropping ${geo}: ${FLOOD_DROP_USERS}+ users during a flood`);
			}
		},
		tick() {
			meter.evaluate(now());
			changed();
		},
		mode,
		// is this channel the flood? (see DROPPED CHANNELS above)
		isDropped(geo) {
			return dropped.size > 0 && mode() === "channels" && dropped.has(geo);
		},
		get override() {
			return override;
		},
		setOverride(value) {
			if (!OVERRIDES.has(value)) return false;
			override = value;
			try {
				writeFileSync(statePath, JSON.stringify({ override }));
			} catch {}
			changed();
			return true;
		},
		rows() {
			const out = [];
			// geohashes and %named channels only: anything else names no place (see
			// isListableChannel) - still stored and streamed, just never listed
			const t = now();
			// during a flood, one-person rooms are not listed (a spray is one burner line per
			// room - see floodTrimmed in app.js, which applies the same rule)
			const flooding = mode() === "channels";
			const listed = activity
				.list({ nowSec: Math.floor(t / 1000), limit: Infinity, skip: (g) => !isListableChannel(g) })
				.filter((r) => !flooding || r.people >= 2);
			// a room leading the noise is flagged loud: listed, but last (see isLoud)
			for (const r of listed) if (spread.isLoud(r.geo, t)) r.loud = true;
			listed.sort((a, b) => a.loud - b.loud);
			for (const r of listed) {
				if (out.length >= ROWS) break;
				if (hasHistory(r.geo)) out.push(r);
				else activity.forget(r.geo); // nothing to open onto: gone until it talks again
			}
			return out;
		},
		// what /api/feedmode and the stream send. Rows only while they are wanted.
		state({ rows = mode() === "channels" } = {}) {
			return { mode: mode(), override, ...(rows ? { rows: this.rows() } : {}) };
		},
		stats() {
			return { ...meter.stats(now()), override, mode: mode(), channels: activity.size, dropped: dropped.size, newPerMin: churn.perMin(now()) };
		},
	};
}
