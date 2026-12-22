// Direct messages remembered on this device: whose requests you accepted and which
// threads you deleted.

// ===========================================================================
// Direct messages (bitchat NIP-17 gift wraps). E2E-encrypted with the local
// key, so this rides its own always-on relay client independent of assist mode.
// See nostr/dm.js for the wire protocol.
// ===========================================================================

// The third way in, and the only one that costs a single tap: you said yes.
//
// Replying is consent but it is expensive consent - it means composing something to
// each of eleven people before you can tell which ones you wanted. Accepting is the
// same decision without the sentence, so the usable gesture is "keep these three,
// wipe the rest" rather than "answer everything now or lose it".
//
// Local and SILENT, deliberately. It is not a follow (that is a public kind 3, far
// too heavy a thing to mean "I'll read this") and it sends nothing, so a stranger
// cannot learn whether they got through. Read receipts still wait for a real reply -
// see markConversationRead.
//
// Declared HERE, at the top of the DM section rather than beside isKnownSender where
// it is read, because loadDmHistory() below renders the inbox during module init -
// which reaches isKnownSender before a `const` further down the file has been
// evaluated, and throws "Cannot access 'acceptedDms' before initialization" on every
// reload that had a stored conversation.
const STORAGE_DM_ACCEPTED_KEY = "glub_dm_accepted";
const DM_ACCEPTED_MAX = 500; // bounded; oldest accepted keys fall off first
export const acceptedDms = new Set(loadAcceptedDms());

function loadAcceptedDms() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_DM_ACCEPTED_KEY) || "[]");
		return Array.isArray(raw) ? raw.filter((pk) => /^[0-9a-f]{64}$/.test(pk)) : [];
	} catch {
		return [];
	}
}

export function saveAcceptedDms() {
	try {
		localStorage.setItem(STORAGE_DM_ACCEPTED_KEY, JSON.stringify([...acceptedDms].slice(-DM_ACCEPTED_MAX)));
	} catch {
		/* out of quota - the accept still holds for this session */
	}
}

// The same line, drawn per person, for a conversation you deleted outright.
//
// The requests clear could get away with one number because it dismisses everything
// at once. A deletion is about one thread, and the rest of the inbox has to be left
// alone - so this is pubkey -> the timestamp deleted up to. Still one number each, and
// still a WATERLINE rather than a list of message ids: it cannot grow with the size of
// the thread, and it says the right thing when they write to you again.
const STORAGE_DM_DELETED_KEY = "glub_dm_deleted";
const DM_DELETED_MAX = 200; // bounded; the oldest deletions fall off first
export const deletedDms = new Map(loadDeletedDms());

function loadDeletedDms() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_DM_DELETED_KEY) || "[]");
		if (!Array.isArray(raw)) return [];
		return raw.filter((e) => Array.isArray(e) && /^[0-9a-f]{64}$/.test(e[0]) && Number.isFinite(Number(e[1])));
	} catch {
		return [];
	}
}

export function saveDeletedDms() {
	try {
		localStorage.setItem(STORAGE_DM_DELETED_KEY, JSON.stringify([...deletedDms].slice(-DM_DELETED_MAX)));
	} catch {
		/* out of quota - the delete still holds for this session */
	}
}
