// The curated list of people, read from the curators and kept for a while.

import * as FOLLOW from "../nostr/contacts.js";
import { CURATORS } from "../curated.js";

// --- the curated list (see curated.js) -------------------------------------------------
//
// What "curated" means on the live streams page, and who the explore switch on your own
// feed reads: the curator accounts' follows (and, for live, yours).
const STORAGE_CURATED = "glub_explore_curated_v2"; // the key keeps its old name: a cache already filled is reused
const CURATED_FRESH_MS = 24 * 3600_000; // the list changes rarely; re-read daily

let curatedList = null; // [pubkey...] once known
let curatedLoading = null;

function readCuratedCache() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_CURATED) || "null");
		if (raw && Array.isArray(raw.keys) && raw.keys.length) return raw;
	} catch {}
	return null;
}

// The curators' follow lists, merged: from cache when fresh, otherwise from the index
// relays. A failed read keeps whatever was cached, however old - an empty curated feed
// because a relay blinked would look like the feature had broken.
export function loadCuratedAuthors() {
	if (curatedLoading) return curatedList ? Promise.resolve(curatedList) : curatedLoading;
	const cached = readCuratedCache();
	if (cached && !curatedList) curatedList = cached.keys;
	if (cached && Date.now() - (cached.at || 0) < CURATED_FRESH_MS) return Promise.resolve(curatedList);
	// window.GLUB_EXPLORE_CURATOR: a test pointing the list at a key it can sign for,
	// the same kind of hook GLUB_PROFILE_RELAYS is
	const curators = /^[0-9a-f]{64}$/.test(window.GLUB_EXPLORE_CURATOR || "") ? [window.GLUB_EXPLORE_CURATOR] : CURATORS;
	curatedLoading = Promise.all(curators.map((c) => FOLLOW.fetchContactList(c).then((r) => FOLLOW.follows(r.tags)).catch(() => [])))
		.then((lists) => {
			const keys = [...new Set(lists.flat())];
			if (keys.length) {
				curatedList = keys;
				try {
					localStorage.setItem(STORAGE_CURATED, JSON.stringify({ keys, at: Date.now() }));
				} catch {}
			}
			return curatedList;
		})
		.catch(() => curatedList)
		.finally(() => {
			curatedLoading = null;
		});
	// a list from the other day will do while it is read again
	return curatedList ? Promise.resolve(curatedList) : curatedLoading;
}
