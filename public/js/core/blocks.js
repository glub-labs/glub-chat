// People you have blocked: kept on this device, with the name they had at the time.

import { clipText } from "./text.js";
import { displayNameForPubkey } from "./names.js";

// client-only block list (lowercased pubkeys), persisted to localStorage so a
// block survives a reload - having to re-block the same account every visit was
// worse than the cost of storing it. blocked = their messages are filtered out of
// the feed + roster locally; nothing is sent, they aren't told. Bounded, and the
// stored list is validated on load so hand-edited junk can't poison the filter.
const STORAGE_BLOCKS_KEY = "glub_blocks";
const BLOCKS_MAX = 500;

function loadBlocks() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_BLOCKS_KEY) || "[]");
		if (!Array.isArray(raw)) return [];
		return raw.filter((p) => typeof p === "string" && /^[0-9a-f]{64}$/.test(p)).slice(0, BLOCKS_MAX);
	} catch {
		return [];
	}
}

export const blockedPubkeys = new Set(loadBlocks());

export function saveBlocks() {
	try {
		localStorage.setItem(STORAGE_BLOCKS_KEY, JSON.stringify([...blockedPubkeys].slice(0, BLOCKS_MAX)));
	} catch {} // quota/private-mode: the in-memory set still works for this session
}

// The last-known name of each blocked pubkey, deliberately in a SEPARATE key from
// the block list. Names are what make "/unblock @frankie" possible - the feed only
// remembers who someone was while their messages are still in the buffer, which a
// reload wipes - but they're decoration, where the block list is the part that must
// never break. Keeping the list at its exact array-of-pubkeys shape means junk here
// degrades to "anon" instead of dropping a block, and an older build still reads
// the blocks fine.
const STORAGE_BLOCK_NAMES_KEY = "glub_block_names";

function loadBlockNames() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_BLOCK_NAMES_KEY) || "{}");
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
		return Object.entries(raw).filter(([pk, n]) => /^[0-9a-f]{64}$/.test(pk) && typeof n === "string" && n);
	} catch {
		return [];
	}
}

export const blockedNames = new Map(loadBlockNames());

export function saveBlockNames() {
	try {
		// only names for pubkeys still blocked, so unblocking forgets the name with it
		const obj = {};
		for (const pk of blockedPubkeys) if (blockedNames.has(pk)) obj[pk] = blockedNames.get(pk);
		localStorage.setItem(STORAGE_BLOCK_NAMES_KEY, JSON.stringify(obj));
	} catch {}
}

// what to call a blocked pubkey: who they were when you blocked them, else whatever
// the feed still knows, else "anon".
export function blockedName(pubkey) {
	const pk = pubkey.toLowerCase();
	return clipText(blockedNames.get(pk) || displayNameForPubkey(pk), 24);
}

// more than one blocked user answers to the typed name - the caller has to ask for
// a #tag instead. A sentinel rather than null so "ambiguous" and "no such person"
// can say different things.
export const AMBIGUOUS = Symbol("ambiguous");

// Resolve whatever the user typed at /unblock to a blocked pubkey. Accepts every
// shape a blocked user is ever DISPLAYED as - a bare tag, "#tag", a name, "@name",
// or the full "@name#tag" handle - because the whole point of the rewrite is that
// you can retype what you just read instead of extracting an identifier from it.
export function resolveBlocked(raw) {
	const s = String(raw || "").trim().toLowerCase().replace(/^@/, "");
	if (!s) return null;
	const cut = s.lastIndexOf("#");
	const namePart = cut >= 0 ? s.slice(0, cut) : s;
	const tagPart = cut >= 0 ? s.slice(cut + 1) : "";

	// an explicit #tag is exact, and settles it even when a name rides in front
	if (tagPart) return [...blockedPubkeys].find((p) => p.endsWith(tagPart)) || null;
	// a bare token shaped like a tag is tried as one first - that's the identifier
	// every handle ends in - but falls through to a name match, so someone actually
	// called "beef" is still reachable by name.
	if (/^[0-9a-f]{1,4}$/.test(namePart)) {
		const byTag = [...blockedPubkeys].find((p) => p.endsWith(namePart));
		if (byTag) return byTag;
	}
	const byName = [...blockedPubkeys].filter((p) => blockedName(p).toLowerCase() === namePart);
	if (byName.length > 1) return AMBIGUOUS;
	return byName[0] || null;
}

export function isBlocked(pubkey) {
	return !!pubkey && blockedPubkeys.has(pubkey.toLowerCase());
}
