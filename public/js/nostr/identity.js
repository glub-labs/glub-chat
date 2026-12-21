import { getPublicKey, nip19 } from "https://esm.sh/nostr-tools@2";

const STORAGE_NAME_KEY = "glub_name";
const STORAGE_SK_KEY = "glub_sk";

function randomHex(len) {
	const bytes = new Uint8Array(len / 2);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
	return Uint8Array.from(hex.match(/.{1,2}/g).map((h) => parseInt(h, 16)));
}

function bytesToHex(bytes) {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// secret key never leaves the browser — generated, stored, and used here only.
export function loadOrCreateIdentity() {
	let skHex = localStorage.getItem(STORAGE_SK_KEY);

	if (!/^[0-9a-f]{64}$/.test(skHex || "")) {
		skHex = randomHex(64);
		localStorage.setItem(STORAGE_SK_KEY, skHex);
	}

	const sk = hexToBytes(skHex);
	const pk = getPublicKey(sk);

	return { sk, pk };
}

// throw away the current keypair and mint a fresh one (a brand new identity).
// stored in place of the old, so it persists like any other.
export function regenerateIdentity() {
	const skHex = randomHex(64);
	localStorage.setItem(STORAGE_SK_KEY, skHex);
	const sk = hexToBytes(skHex);
	const pk = getPublicKey(sk);
	return { sk, pk };
}

// a candidate keypair that is NOT persisted - used to brute-force a vanity pubkey
// suffix; only the winner gets adopted via adoptIdentity.
export function candidateKeypair() {
	const skHex = randomHex(64);
	return { skHex, pk: getPublicKey(hexToBytes(skHex)) };
}

// A ONE-SHOT KEYPAIR, generated here and never written down - not to localStorage, not
// onto `identity`, not anywhere a later call could find it again. The caller signs one
// event with it and drops it on the floor.
//
// That is the entire feature (see /echo): a message nobody can tie to you, and one you
// cannot take back or rewrite either, because thirty seconds later the only copy of the
// key that could have done so is gone. Those two properties are the same property, and
// the second is not a limitation to be worked around - a burner you can still edit is
// a burner that is still linked to whoever is doing the editing.
//
// Returns the sk as BYTES, unlike candidateKeypair's hex: a hex string would sit around
// in whatever variable the caller left it in, and this one exists to be handed straight
// to finalizeEvent and forgotten.
export function burnerKeypair() {
	const sk = hexToBytes(randomHex(64));
	return { sk, pk: getPublicKey(sk) };
}

// persist a specific secret key (hex) as the identity. returns { sk, pk }.
export function adoptIdentity(skHex) {
	if (!/^[0-9a-f]{64}$/.test(skHex)) throw new Error("bad secret key");
	localStorage.setItem(STORAGE_SK_KEY, skHex);
	const sk = hexToBytes(skHex);
	return { sk, pk: getPublicKey(sk) };
}

// decode a bech32 nsec into a 64-char hex secret key (throws if not an nsec).
export function skHexFromNsec(nsec) {
	const { type, data } = nip19.decode(String(nsec).trim());
	if (type !== "nsec") throw new Error("not an nsec");
	return bytesToHex(data);
}

// encode a secret key (Uint8Array) as a bech32 nsec, for backup/export.
export function skToNsec(sk) {
	return nip19.nsecEncode(sk);
}

// encode a public key (hex) as a bech32 npub - the shareable form people paste
// into other nostr clients to find a profile.
export function pkToNpub(pk) {
	return nip19.npubEncode(pk);
}

// The other direction: whatever somebody pastes when they mean "this person",
// down to a 64-char hex pubkey. "" if it isn't one of those.
//
// It takes more than an npub because more than an npub gets pasted. An nprofile
// is an npub with relay hints wrapped around it - still an identity, and what
// several clients hand you when you copy somebody - and a bare hex pubkey is what
// a debug view or a raw event shows. All three name the same thing, so all three
// are accepted; the relay hints inside an nprofile are dropped, since this client
// reads profiles from the relay set it is already on.
//
// Unlike skHexFromNsec this answers rather than throwing: that one guards an
// identity import, where a typo must stop everything, and this one backs a chat
// command, where a typo deserves one line saying so.
export function pkHexFromKey(input) {
	const raw = String(input || "")
		.trim()
		// "nostr:npub1..." is a perfectly good paste - it's the nip-21 uri scheme,
		// and it's what you get from copying a link on most clients
		.replace(/^nostr:/i, "");
	if (/^[0-9a-f]{64}$/i.test(raw)) return raw.toLowerCase();
	try {
		const { type, data } = nip19.decode(raw);
		if (type === "npub") return String(data).toLowerCase();
		if (type === "nprofile") return String(data.pubkey || "").toLowerCase();
	} catch {}
	return "";
}

export function getStoredName() {
	return localStorage.getItem(STORAGE_NAME_KEY);
}

export function setStoredName(name) {
	localStorage.setItem(STORAGE_NAME_KEY, name);
}
