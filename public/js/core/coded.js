// Messages that are not written for people: one long run of base64, usually with a short
// label in front ("enc:", "RWP1:<id>:", "bitchat1c:<id>:3:14:"). Apps use a channel as a
// pipe for encrypted talk and for files that way. Kept apart from message-shape.js
// because the api asks the same question, and needs nothing else from there.

const SHAPE = /^((?:[A-Za-z][A-Za-z0-9]{1,15}:)?(?:[A-Za-z0-9]{1,16}:){0,4})([A-Za-z0-9+/_-]{40,})={0,2}$/;
// Without a label it has to be longer than any address somebody might paste.
const BARE_MIN = 120;
// Money and links look just like it, and are meant to be seen.
const MEANT = /^(?:cashu|creq|lightning|lnurl|ln(?:bc|tb)|bitcoin|ethereum|solana|monero|litecoin|ton|nostr|magnet|https?)/i;

export function isCoded(text) {
	const s = String(text || "").trim();
	if (s.length < 40 || MEANT.test(s)) return false;
	const m = SHAPE.exec(s);
	if (!m || (!m[1] && m[2].length < BARE_MIN)) return false;
	// ...and is not one key held down
	return new Set(m[2]).size >= 20 && /[a-z]/.test(m[2]) && /[A-Z]/.test(m[2]) && /[0-9]/.test(m[2]);
}
