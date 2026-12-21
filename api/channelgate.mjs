// THE CHANNEL GATE: a ceiling on how many channels this api aggregates at once.
//
// The attack this answers does not need to be clever about any one channel. Random
// geohash, random name, random words, a fresh key per message: every event is a new
// channel, and every one of them costs a signature check, a write, a stream fan-out and
// a row in every per-channel table we keep. Native bitchat never notices - it only
// listens to the channel you are in - but anything that aggregates the whole network
// pays for all of it, and that is the lag.
//
// What it cannot hide is the one thing it is made of: TOO MANY CHANNELS. A real network
// has a few hundred rooms talking at once; this has thousands a minute. So the api
// keeps a set of the channels it is currently carrying, and when the set is full a
// channel that is not already in it is simply not there - refused BEFORE its signature
// is checked, so turning it away costs a map lookup and nothing else. The channels
// already being carried are untouched: whatever the flood does, a room that was talking
// before it started keeps talking.
//
// Two details that keep it from being turned against us:
//   - a slot is TAKEN only by an event that passed verification (admit() runs after the
//     signature), so forged events cannot fill the set for free;
//   - a slot is HELD only while the channel is in use: a channel quiet for idleMs gives
//     its slot back. Junk that talks once leaves on its own; the set refills from
//     whatever arrives next, which in a flood is mostly more junk - and that is the
//     trade: while the network is being flooded, new channels wait for room.
//
// The numbers come from the environment (CHANNEL_GATE_MAX, CHANNEL_GATE_IDLE_MIN) so
// the live ones are the operator's, not the repository's.

export function createChannelGate({ max = 500, idleMs = 15 * 60_000, now = () => Date.now(), onChange = () => {} } = {}) {
	const carried = new Map(); // channel -> last accepted event (ms)
	let refused = 0;
	let refusedSince = 0; // first refusal of the current full spell, 0 while there is room
	let sweptAt = 0;

	function sweep(t = now()) {
		sweptAt = t;
		for (const [geo, last] of carried) if (t - last > idleMs) carried.delete(geo);
		if (refusedSince && carried.size < max) {
			onChange(false, carried.size);
			refusedSince = 0;
		}
	}

	return {
		// called BEFORE the signature: true = turn this event away without looking further
		refuses(geo) {
			const t = now();
			if (t - sweptAt > 30_000) sweep(t);
			if (carried.has(geo)) return false;
			if (carried.size < max) return false;
			refused++;
			if (!refusedSince) {
				refusedSince = t;
				onChange(true, carried.size);
			}
			return true;
		},
		// called once the event is verified and accepted: the channel holds (or keeps) a slot
		admit(geo) {
			carried.set(geo, now());
		},
		stats() {
			return { channels: carried.size, max, refused, full: carried.size >= max, fullSinceMs: refusedSince ? now() - refusedSince : 0 };
		},
	};
}
