// Edits, remembered apart from the messages they rewrite.
//
// A message can be read again - from a relay, the api, this device - and it comes back as
// it was first signed. Its edit is a separate event that most of those places have let go
// of, so without this an edited line went back to its first wording on the next load. Kept
// here, it is put back on whenever the message is (insertEntry), and an edit that gets
// here before its message waits for it.

const STORAGE_KEY = "glub_edits_v1";
const MAX_HELD = 1000;
const MAX_DISK_CHARS = 300_000; // newest first, until this is used up

const held = new Map(); // "<message id>|<signer>" -> { b: new text, t: signed at, d: goes on disk }
const keyOf = (id, by) => `${id}|${String(by || "").toLowerCase()}`;

try {
	for (const [k, b, t] of JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]")) {
		if (typeof k === "string" && typeof b === "string") held.set(k, { b, t: Number(t) || 0, d: true });
	}
} catch {}

// Keyed by who signed it, so nobody can leave one lying in wait on another's message.
export function holdEdit(id, body, by, at) {
	const k = keyOf(id, by);
	const was = held.get(k);
	if (was && was.t >= at) return;
	held.delete(k); // to the back: the front is what goes first
	held.set(k, { b: body, t: at, d: false });
	if (held.size > MAX_HELD) held.delete(held.keys().next().value);
}

export const heldEdit = (id, by) => held.get(keyOf(id, by)) || null;

// It is on a message we have, by the person who wrote it: worth keeping for the next
// visit. Not a guild's, whose words are never written down in the clear.
let timer = null;
export function keepEditOnDisk(id, by) {
	const edit = held.get(keyOf(id, by));
	if (!edit || edit.d) return;
	edit.d = true;
	clearTimeout(timer);
	timer = setTimeout(() => {
		const out = [];
		let room = MAX_DISK_CHARS;
		for (const [k, e] of [...held].reverse()) {
			if (!e.d) continue;
			room -= k.length + e.b.length;
			if (room < 0) break;
			out.unshift([k, e.b, e.t]);
		}
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
		} catch {} // full or private: held for this session all the same
	}, 800);
}
