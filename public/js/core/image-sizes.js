// The sizes of pictures seen before, so a line can hold their place while they load.

// --- reserving space for pictures ------------------------------------------------
//
// An <img> with no dimensions occupies NO height until its bytes arrive, then jumps
// to full size. Scrolling a backlog of them is a stream of those jumps, each one
// moving everything below it - and each one needing a scroll correction that, on a
// phone, kills the flick that is in progress. The cure is upstream of both: give the
// row its final height before the picture arrives, so nothing moves and there is
// nothing to correct.
//
// Remote images don't announce their size, so it's learned on first sight and
// remembered. Width/height ATTRIBUTES rather than a forced box: they give the
// browser the intrinsic ratio to reserve, while max-width/max-height keep doing the
// sizing, so a small picture is still drawn small. Nothing about how it looks
// changes - only when its space is claimed.
const IMG_SIZE_KEY = "glub_img_sizes_v1";
const IMG_SIZE_MAX = 400;
// what to reserve for a picture never seen before. Wrong for any given image, but
// wrong by a fraction of a screen instead of by its entire height.
const IMG_PLACEHOLDER_RATIO = 4 / 3;

export const imageSizes = (() => {
	try {
		const raw = JSON.parse(localStorage.getItem(IMG_SIZE_KEY) || "{}");
		return new Map(Object.entries(raw).filter(([, v]) => Array.isArray(v) && v.length === 2));
	} catch {
		return new Map();
	}
})();

let imageSizesDirty = false;

export function rememberImageSize(url, w, h) {
	if (!url || !(w > 0) || !(h > 0)) return;
	if (imageSizes.has(url)) return;
	imageSizes.set(url, [w, h]);
	// oldest out first - a Map iterates in insertion order
	while (imageSizes.size > IMG_SIZE_MAX) imageSizes.delete(imageSizes.keys().next().value);
	if (imageSizesDirty) return;
	imageSizesDirty = true;
	// batched: a screenful of pictures landing together shouldn't be a screenful of
	// synchronous localStorage writes during a scroll.
	setTimeout(() => {
		imageSizesDirty = false;
		try {
			localStorage.setItem(IMG_SIZE_KEY, JSON.stringify(Object.fromEntries([...imageSizes].filter(([u]) => !u.startsWith("blob:")))));
		} catch {} // quota: the in-memory map still does the job this session
	}, 1000);
}

// the width/height attributes for a url, so the box is claimed before it loads
export function imageSizeAttrs(url) {
	const known = imageSizes.get(url);
	if (known) return ` width="${known[0]}" height="${known[1]}"`;
	// unseen: reserve a plausible box at the widest we'd ever draw one
	return ` width="420" height="${Math.round(420 / IMG_PLACEHOLDER_RATIO)}" data-img-guess="1"`;
}
