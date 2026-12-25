// Posts made to be found by every search, which is all they are for.
//
// A search asks the relays for everybody's posts with a tag in them, so a post carrying
// hundreds of tags turns up whatever you look for. Counted across 7,200 posts on a dozen
// popular tags (Dec 2026): two in a hundred real ones had more than 15 tags, photo
// challenges and the like reached the high twenties, and past 30 it was nearly all link
// farms and worse. Damus has the same rule, at 3 unless you change it, which would hide
// nearly half of the honest posts in that count.

export const MAX_TAGS = 30;
export const MAX_LINKS = 25; // the same farms, on the days they leave the tags off

const TAG = /(?:^|[\s#])#([\p{L}\p{N}_]+)/gu;
const LINK = /https?:\/\/\S+/gi;
const MEDIA = /\.(?:jpe?g|png|gif|webp|avif|heic|svg|mp4|mov|webm|m4v|mp3|m4a|ogg|wav)\b/i; // an album is not a link farm

// Tags are counted both where relays look (the t tags) and in the words, since some
// posts put them in only one of the two.
export function isTagSpam(ev) {
	const text = String(ev?.content || "");
	const tags = new Set();
	for (const x of ev?.tags || []) if (x?.[0] === "t" && x[1]) tags.add(String(x[1]).toLowerCase());
	for (const m of text.matchAll(TAG)) tags.add(m[1].toLowerCase());
	if (tags.size > MAX_TAGS) return true;
	let links = 0;
	for (const [url] of text.matchAll(LINK)) if (!MEDIA.test(url) && ++links > MAX_LINKS) return true;
	return false;
}
