// Which private chats are ephemeral: held in memory, never written to this device.
//
// The same thing native bitchat's "Ephemeral (don't save)" does, and like there it is a
// choice about YOUR copy. Nothing goes over the wire: the messages are the same messages,
// and the other person keeps or loses theirs by their own setting.
//
// Relays hand back the last day of messages on every load, so not saving is not enough:
// the ids of the ones already read are remembered (ids only, no text), and those stay
// gone. One that was never read is let back in - a refresh must not eat it.

const STORAGE_KEY = "glub_dm_ephemeral";
const PEOPLE_MAX = 200;
const IDS_MAX = 300; // per person; relays go back one day

const people = new Map(); // pubkey -> Set of message ids already read
const names = new Map(); // pubkey -> what to call them; the saved chat is where that usually lives
const offDisk = new Set(); // message ids and picture urls no other store may save either

const norm = (pubkey) => String(pubkey || "").toLowerCase();

function load() {
	people.clear();
	names.clear();
	try {
		for (const [pk, ids, name] of JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]")) {
			if (!/^[0-9a-f]{64}$/.test(pk) || !Array.isArray(ids)) continue;
			people.set(pk, new Set(ids.filter((x) => typeof x === "string")));
			if (name && typeof name === "string") names.set(pk, name);
		}
	} catch {
		/* unreadable: every chat reads as permanent, which loses nothing */
	}
	for (const ids of people.values()) for (const id of ids) offDisk.add(id);
}
load();

function save() {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify([...people].slice(-PEOPLE_MAX).map(([pk, ids]) => [pk, [...ids].slice(-IDS_MAX), names.get(pk) || ""])));
	} catch {
		/* out of quota - it still holds for this session */
	}
}

export const isEphemeralDm = (pubkey) => people.has(norm(pubkey));

export function setEphemeralDm(pubkey, on) {
	const pk = norm(pubkey);
	if (on === people.has(pk)) return;
	if (on) people.set(pk, new Set());
	else {
		people.delete(pk);
		names.delete(pk);
	}
	save();
}

export const ephemeralName = (pubkey) => names.get(norm(pubkey)) || "";
export function rememberName(pubkey, name) {
	const pk = norm(pubkey);
	if (!people.has(pk) || !name || name === "anon" || names.get(pk) === name) return;
	names.set(pk, name);
	save();
}

// read, so it does not come back
export function rememberRead(pubkey, ids) {
	const known = people.get(norm(pubkey));
	if (!known) return;
	const before = known.size;
	for (const id of ids) known.add(id);
	if (known.size !== before) save();
}

export const readIds = (pubkey) => [...(people.get(norm(pubkey)) || [])];
export const wasRead = (pubkey, id) => !!people.get(norm(pubkey))?.has(id);

// What a message would leave behind in the other stores: its id (reactions) and any
// address in it (the picture check's answers).
const traces = (m) => [m.id, ...(String(m.content || "").match(/https?:\/\/[^\s<>"')\]]+/g) || [])];
export function keepOffDisk(...messages) {
	for (const m of messages) for (const x of traces(m)) offDisk.add(x);
}
export function allowOnDisk(...messages) {
	for (const m of messages) for (const x of traces(m)) offDisk.delete(x);
}
export const isOffDisk = (idOrUrl) => offDisk.has(idOrUrl);

// another tab changed it: this one must stop saving that chat too
export function onEphemeralChange(fn) {
	window.addEventListener("storage", (e) => {
		if (e.key !== STORAGE_KEY) return;
		load();
		fn();
	});
}
