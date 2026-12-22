// Notes known to be deleted or expired.

// --- notes that are GONE, and the replies that went with them ----------------------
//
// A note with a NIP-40 expiry is dropped when it lapses - but its replies used to stay,
// each standing alone under a "replying to..." card for a note that no longer exists.
// A reply answers its note; when the note dies the reply has nothing left to say.
//
// So this remembers which notes have expired (from the notes client as it drops them,
// across reloads, for a while), and a reply whose parent or thread root is among them
// is gone too - and remembered as gone itself, so a reply to IT goes in turn. Our own
// replies already die on time: they carry their parent's expiry (see submitNote).
const STORAGE_GONE_NOTES_KEY = "glub_gone_notes_v1";
const GONE_NOTES_KEEP_SEC = 30 * 86400;
const GONE_NOTES_MAX = 3000;
export const goneNotes = (() => {
	const out = new Map(); // id -> second it was recorded
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_GONE_NOTES_KEY) || "{}");
		const floor = Math.floor(Date.now() / 1000) - GONE_NOTES_KEEP_SEC;
		for (const [id, at] of Object.entries(raw)) if (/^[0-9a-f]{64}$/.test(id) && Number(at) > floor) out.set(id, Number(at));
	} catch {}
	return out;
})();
let goneNotesSaveTimer = null;
export function markNoteGone(id) {
	if (!id || goneNotes.has(id)) return;
	goneNotes.set(id, Math.floor(Date.now() / 1000));
	if (goneNotes.size > GONE_NOTES_MAX) goneNotes.delete(goneNotes.keys().next().value);
	clearTimeout(goneNotesSaveTimer);
	goneNotesSaveTimer = setTimeout(() => {
		try {
			localStorage.setItem(STORAGE_GONE_NOTES_KEY, JSON.stringify(Object.fromEntries(goneNotes)));
		} catch {}
	}, 1000);
}
