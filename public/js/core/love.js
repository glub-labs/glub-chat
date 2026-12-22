// /love: two names, one number.

// FNV-1a over the sorted pair, then murmur3's finalizer. The finalizer is the part
// that matters: two pubkeys differing in one character are adjacent inputs, and
// without an avalanche step they would land on adjacent percentages - so the two
// halves of a vanity-mined pair would read as suspiciously alike.
// `salt` gives one pair several independent draws (the number, then the sentence).
export function loveHash(a, b, salt) {
	const seed = salt + ":" + [String(a).toLowerCase(), String(b).toLowerCase()].sort().join(":");
	let h = 2166136261 >>> 0;
	for (let i = 0; i < seed.length; i++) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 16777619) >>> 0;
	}
	h ^= h >>> 16;
	h = Math.imul(h, 2246822507) >>> 0;
	h ^= h >>> 13;
	h = Math.imul(h, 3266489909) >>> 0;
	h ^= h >>> 16;
	return h >>> 0;
}

// 0-100 inclusive. 101 buckets, so a flat 100% turns up about once in a hundred
// pairs - rare enough to be worth screenshotting, which is the point of curating a
// separate pool for it.
export function lovePercent(a, b) {
	return loveHash(a, b, "pct") % 101;
}

// which pool answers, by band. The bands are what let the wording disagree with the
// number in the right direction ("only 62%" is funnier than "62%!"), so they are
// deliberately uneven: 0 and 100 are their own events.
export function lovePool(pct) {
	if (pct === 100) return "love_perfect";
	if (pct === 0) return "love_zero";
	if (pct >= 80) return "love_hot";
	if (pct >= 50) return "love_high";
	if (pct >= 25) return "love_mid";
	return "love_low";
}
