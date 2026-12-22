// Event ids already handled, in two halves that take turns so the list never grows.

// Event ids we have already taken in, so a copy from a second relay is not a second
// row. TWO GENERATIONS rather than one set with a wholesale clear().
//
// The clear() this replaces was a real defect, and the api had already been fixed for
// it (see markSeen in api/aggregator.mjs, whose comment says why): at the cap it forgot
// EVERYTHING at once, so every message still on screen became unknown again and the
// next relay to hand one over could draw it a second time. One set cannot be both
// bounded and able to remember the recent past; two can. When the young set fills it
// ages into the old one and a fresh young set starts, so nothing seen within the last
// SEEN_MAX distinct ids is ever forgotten.
//
// It matters more than it did. With server assist on, the api deduped across its own
// sockets and this client received one copy of anything; reading relays directly means
// seeing every relay's copy of everything, so the set fills several times faster.
const SEEN_MAX = 5000; // ids per generation - two of these are live at once
let seenYoung = new Set();
let seenOld = new Set();
export const seen = {
	has: (id) => seenYoung.has(id) || seenOld.has(id),
	add(id) {
		if (seenYoung.has(id) || seenOld.has(id)) return;
		seenYoung.add(id);
		if (seenYoung.size >= SEEN_MAX) {
			seenOld = seenYoung;
			seenYoung = new Set();
		}
	},
	// Forget one id - what eviction calls, so a message the buffer dropped can be
	// fetched and drawn again. This method was lost when the single Set became two
	// generations, and its absence was not cosmetic: insertEntry calls it in the
	// middle of evicting, so once the buffer reached MAX_LINES every arriving message
	// threw there - the oldest entry already spliced out with its row left on screen,
	// the new one never drawn. A long session's feed simply stopped.
	delete(id) {
		const a = seenYoung.delete(id);
		const b = seenOld.delete(id);
		return a || b;
	},
	get size() {
		return seenYoung.size + seenOld.size;
	},
};
