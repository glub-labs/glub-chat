// The side channel's front door: who handles which kind of message.

// --- the side channel: routing --------------------------------------------------
//
// sidechannel.js owns the envelope; this owns WHERE it goes and where an arriving
// one is handed to. Three transports, one shape:
//
//   public  kind 20002 with a "g" geohash tag, sent on the same relays as chat
//   guild   the guild's own sealed kind, with the envelope under payload.s
//   dm      a nip-17 wrap whose rumor content IS the envelope
//
// A feature calls sendSide(type, data) and never learns which of those carried
// it. That is the whole design goal: reactions written for public chat work in a
// sealed guild without a line of transport-aware code, because the transport is
// picked here from where the user currently is.
//
// The guild case is not a second implementation - it reuses the guild's existing
// sealing wholesale and only adds a field to the payload it was already sending.
// A side channel message in a guild is exactly as private as a message in that
// guild, for free, because it IS a guild message with a different field set.

const sideHandlers = new Map(); // type -> Set<fn>

// Register a handler for one envelope type. Returns an unsubscribe function.
// Many handlers per type is allowed: a feature and a debug logger can both watch
// the same traffic without knowing about each other.
export function onSide(type, fn) {
	let set = sideHandlers.get(type);
	if (!set) sideHandlers.set(type, (set = new Set()));
	set.add(fn);
	return () => set.delete(fn);
}

// Hand a decoded envelope to whoever registered for its type.
//
// An unknown type is dropped in silence and on purpose: that is what lets a newer
// client introduce one without every older client logging noise about traffic it
// was never meant to understand.
export function dispatchSide(env, meta) {
	const set = sideHandlers.get(env.t);
	if (!set || !set.size) return;
	for (const fn of set) {
		try {
			fn(env.d, meta);
		} catch {} // one broken handler must not stop the others
	}
}
