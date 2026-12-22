// How many nearby relays a channel uses.

// THE FILTER, and it is OFF unless somebody sets it.
//
// Off by default for two reasons that are both about being wrong in public. The first
// is that nobody has seen the histogram yet. The second is nearer home: this client
// publishes to relays chosen by connection order rather than by geography, so until
// that is fixed (see deliver) a glub message can legitimately arrive from a relay this
// rule would refuse - and a filter whose first victim is its own users' messages is
// worse than no filter.
//
// The value is a RANK CEILING: 0 is off, otherwise an event whose source relay ranks
// worse than this against its own channel is dropped.
const STORAGE_RELAY_GEO_KEY = "glub_relaygeo";

// bitchat's own number: TransportConfig.nostrGeoRelayCount, the count it passes to
// GeoRelayDirectory.closestRelays for every geohash subscribe AND every geohash
// publish. Read from the source, not remembered. It is also what WE publish to now -
// see PUBLISH_NEAREST - because a client that posts to more relays than the reference
// implementation is a client whose own traffic needs a looser filter than the network
// does, and that is a cost paid by everybody to buy redundancy for us.
const RELAY_GEO_NATIVE = 5;

// How many relays a geohash message is published to: bitchat's number, deliberately.
//
// This was twelve, for redundancy, and twelve was the wrong trade once the proximity
// filter existed. Every extra relay we publish to is a rank a reader's ceiling has to
// tolerate - measured, publishing to twelve needs a ceiling around thirty where
// publishing to five needs twenty - so the redundancy was not free, it was charged to
// everybody else's filter. And it bought little: the people in a geohash channel
// subscribe to exactly the five nearest it (GeohashSubscriptionManager), so the sixth
// relay onwards reaches nobody who was not already reached.
//
// Declared HERE rather than beside deliver(), where it is used: it is derived from the
// constant above, and `const` has no hoisted initialiser - reading it earlier in the
// file threw on load and took the whole client down with it.
export const PUBLISH_NEAREST = RELAY_GEO_NATIVE;

// ...and the ceiling to actually set, which is NOT five, because five is what a
// publisher with OUR EXACT relay list would produce and nobody has our exact list.
//
// The directory refreshes daily on both sides from the same url, so the two snapshots
// differ by whatever was added since the publisher last opened their app. Only one
// direction of that drift matters: relays WE have and THEY do not, each of which is a
// nearer option they did not take and so pushes their choice one place down our
// ranking. (The other direction cannot hurt - a relay we lack ranks nothing, and
// "unknown relay" always passes.)
//
// Measured against the real list, 14 channels x 40 seeded trials, worst case seen:
//
//   publisher stale by     2%    5%   10%   20%   35%
//   nearest-5 ranks up to   7     8    10    10    17
//
// Twenty clears the worst of that with room, and still refuses ranks 21-441 - which is
// where the traffic this exists to stop actually sits. For scale: bitchat's own
// fallback relays (damus, nos.lol, primal, used only when its directory fails to load)
// rank 77-369 depending on the channel, and the relay nearest Sydney ranks 438 against
// a New York channel.
export const RELAY_GEO_RECOMMENDED = 20;

// The floor, and it exists to stop somebody setting a ceiling that refuses ordinary
// drift. Ten is already tight enough to bite a publisher a fortnight behind on their
// relay list; below it the filter is mostly measuring how stale other people's app
// installs are.
export const RELAY_GEO_MIN = 10;
export const RELAY_GEO_MAX = 400;

// ON by default, at RELAY_GEO_RECOMMENDED.
//
// THIS WAS TURNED OFF ONCE, ON A BAD MEASUREMENT, AND THE NOTE STAYS because the way it
// went wrong is easy to repeat.
//
// The measurement was "89% of the assist feed dropped at ceiling 20, and 85% of the
// pubkeys it dropped were pubkeys it also KEPT" - read as a rule that could not tell
// spammers from people. Both numbers were real. The conclusion was wrong, because the
// sample was 77% one flooding relay: I measured the attack and reported it as the
// baseline. The pubkey overlap was 17 spam keys that also occasionally landed on a
// near relay, not readers being caught.
//
// Broken down BY RELAY instead of in aggregate, the same traffic is cleanly bimodal:
//
//   islandarea 89% far / lightning.pub 91% / artio 95% / tagomago + soloco 100%
//   yakihonne 0% far / laantungir 0% / thebiglake 0% / azzamo 0% / guggero 0%
//
//   false positives on relays that are NOT flooding:  0 of 121
//
// The rule does not find "everybody". It finds SOURCES, and the sources it finds are
// the ones publishing the same keys into channels on four continents.
//
// THE CEILING, swept on that traffic - caught from floods vs cost to clean relays:
//
//   5    95%  /  1%      tighter, and it starts costing real messages
//   10   90%  /  0%
//   20   90%  /  0%      <- here; 10 through 30 are indistinguishable on this sample
//   50   69%  /  0%      loose enough to let a third of the flood back in
//
// So 20 is not a guess between two bad options, it is the middle of a flat optimum.
// /geofilter 10 is available and costs nothing measurable; it catches the marginal
// case of a relay that is genuinely 13th-nearest to a sparse region (a Los Angeles
// relay posting into Colorado) which 20 lets through.
//
// What remains TRUE from the original worry: the evidence is one relay per event, the
// first of the api's sockets to answer, which is the fastest carrier and not
// necessarily the nearest one the publisher chose. That is why the ceiling sits at 20
// rather than at 5 - it is the room left for being wrong about a single observation.
//
// The stored value is read as a STRING first, and that is not fussiness: getItem returns
// null for a key nobody has written, Number(null) is 0, and 0 is what "I turned this
// off" is stored as. Read through Number alone, those two are the same value and a
// reader who switched the filter off would have it switched back on for them on the next
// load - the one behaviour a settings toggle must never have.
//
//   absent      nobody has chosen -> the default
//   "0"         chosen: off       -> off, and it stays off
//   a number    chosen: that ceiling, clamped to the allowed range
//   anything else  unreadable, so nobody has meaningfully chosen -> the default
//
// Kept as its own constant rather than reusing RELAY_GEO_RECOMMENDED, because "what an
// untouched profile gets" and "what /geofilter on turns on" are two different questions
// even when the answer is the same number. Conflating them is what made the default
// silently follow a change that was only meant to move the recommendation.
const RELAY_GEO_DEFAULT = RELAY_GEO_RECOMMENDED;

export function getRelayGeoLimit() {
	const stored = localStorage.getItem(STORAGE_RELAY_GEO_KEY);
	if (stored === null) return RELAY_GEO_DEFAULT;
	const raw = Number(stored);
	if (!Number.isFinite(raw)) return RELAY_GEO_DEFAULT;
	if (raw <= 0) return 0; // an explicit off
	return Math.min(RELAY_GEO_MAX, Math.max(RELAY_GEO_MIN, Math.floor(raw)));
}

export function setRelayGeoLimit(n) {
	const v = Number(n);
	if (!Number.isFinite(v)) return null;
	const limit = v <= 0 ? 0 : Math.min(RELAY_GEO_MAX, Math.max(RELAY_GEO_MIN, Math.floor(v)));
	try {
		localStorage.setItem(STORAGE_RELAY_GEO_KEY, String(limit));
	} catch {}
	return limit;
}
