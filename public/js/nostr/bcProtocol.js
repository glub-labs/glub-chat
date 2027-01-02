// bitchat's private groups, byte for byte: identity, friend links, group state, messages.
//
// Interop target is native bitchat (Services/FriendInvite.swift, Services/Groups/
// GroupProtocol.swift and GroupCrypto.swift). Everything here is pure: bytes in, bytes
// out, nothing stored and nothing sent - that is nostr/bcGroups.js.
//
// A bitchat person is THREE keys: a nostr key (how glub knows everybody), an X25519 key
// whose SHA-256 is their "fingerprint" (how a group names its members), and an Ed25519
// key that signs what they say in a group. Glub has only the nostr key, so the other two
// are derived from it: the same nsec is the same bitchat person on every device, and
// there is nothing extra to back up.

import { nip19 } from "https://esm.sh/nostr-tools@2";
import { schnorr } from "https://esm.sh/@noble/curves@2.0.1/secp256k1";
import { ed25519, x25519 } from "https://esm.sh/@noble/curves@2.0.1/ed25519";
import { hkdf } from "https://esm.sh/@noble/hashes@2.0.1/hkdf";
import { sha256 } from "https://esm.sh/@noble/hashes@2.0.1/sha2";
import { chacha20poly1305 } from "https://esm.sh/@noble/ciphers@2.1.1/chacha";

export const GROUP_MAX_MEMBERS = 64;
export const GROUP_MAX_NAME = 40;
export const GROUP_MAX_NAME_BYTES = 160;
export const GROUP_MAX_EPOCH = 0xfffffffe;
export const GROUP_MAX_EPOCH_STEP = 1024;
const MAX_NICK_BYTES = 64;
const INVITE_NICK_CHARS = 32;

// --- bytes ---------------------------------------------------------------------------

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true }); // swift refuses bad utf-8, so do we

export const utf8 = (s) => enc.encode(String(s));
export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));
const isHex32 = (h) => typeof h === "string" && /^[0-9a-f]{64}$/.test(h);

export function concat(...parts) {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

export function sameBytes(a, b) {
	if (!a || !b || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

// a sorts before b - what settles two rotations to the same epoch
export function bytesBefore(a, b) {
	for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i];
	return a.length < b.length;
}

export function toB64url(bytes) {
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

export function fromB64url(s) {
	try {
		const t = String(s).replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
		return Uint8Array.from(atob(t + "=".repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
}

function u32(n) {
	const out = new Uint8Array(4);
	new DataView(out.buffer).setUint32(0, n);
	return out;
}

function u64(n) {
	const out = new Uint8Array(8);
	new DataView(out.buffer).setBigUint64(0, BigInt(Math.max(0, Math.floor(n))));
	return out;
}

const readU32 = (b) => (b.length === 4 ? new DataView(b.buffer, b.byteOffset, 4).getUint32(0) : null);
const readU64 = (b) => (b.length === 8 ? Number(new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0)) : null);

const text = (b) => {
	try {
		return dec.decode(b);
	} catch {
		return null;
	}
};

// cut to a byte budget on whole characters: half a character would make the roster
// unreadable to everybody it was sent to
const segmenter = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter() : null;
const chars = (s) => (segmenter ? Array.from(segmenter.segment(s), (x) => x.segment) : Array.from(s));
function clipBytes(s, max) {
	const list = chars(String(s || ""));
	while (utf8(list.join("")).length > max) list.pop();
	return list.join("");
}

export function groupNameOk(name) {
	const n = String(name || "").trim();
	return !!n && chars(n).length <= GROUP_MAX_NAME && utf8(name).length <= GROUP_MAX_NAME_BYTES;
}

// type(1) length(2, big endian) value
function tlv(...pairs) {
	const parts = [];
	for (const [type, value] of pairs) {
		if (value.length > 0xffff) throw new Error("value too long");
		parts.push(Uint8Array.of(type, value.length >> 8, value.length & 0xff), value);
	}
	return concat(...parts);
}

function readTlv(data) {
	const out = [];
	let o = 0;
	while (o < data.length) {
		if (data.length - o < 3) return null;
		const len = (data[o + 1] << 8) | data[o + 2];
		if (data.length - o - 3 < len) return null;
		out.push([data[o], data.slice(o + 3, o + 3 + len)]);
		o += 3 + len;
	}
	return out;
}

function edVerify(sig, msg, pub) {
	try {
		return ed25519.verify(sig, msg, pub);
	} catch {
		return false;
	}
}

function schnorrVerify(sig, msg, pub) {
	try {
		return schnorr.verify(sig, msg, pub);
	} catch {
		return false;
	}
}

// --- who you are to bitchat ------------------------------------------------------------

let idCache = null; // one identity at a time; deriving is cheap but not free

// { noisePub, signSk, signPub, fp, peerId, pk, sk }
export function bitchatIdentity({ sk, pk }) {
	if (idCache && idCache.pk === pk) return idCache;
	const derive = (label) => hkdf(sha256, sk, utf8("glub-bitchat"), utf8(label), 32);
	const noisePub = x25519.getPublicKey(derive("noise-static-v1"));
	const signSk = derive("signing-v1");
	const fp = toHex(sha256(noisePub));
	idCache = { sk, pk, noisePub, signSk, signPub: ed25519.getPublicKey(signSk), fp, peerId: fp.slice(0, 16) };
	return idCache;
}

const inviteDigest = (noise, sign) => sha256(concat(utf8("bitchat-invite-v1"), noise, sign));
const inviteEdDigest = (noise, sign, pk) => sha256(concat(utf8("bitchat-invite-ed25519-v1"), noise, sign, fromHex(pk)));

function inviteSigs(id) {
	return {
		b: schnorr.sign(inviteDigest(id.noisePub, id.signPub), id.sk),
		e: ed25519.sign(inviteEdDigest(id.noisePub, id.signPub, id.pk), id.signSk),
	};
}

// `app`: the bitchat:// form, for a QR code. The https one carries the keys after "#",
// which a browser never sends to bitchat's server.
export function friendLink(id, nickname, { app = false } = {}) {
	const { b, e } = inviteSigs(id);
	const nick = chars(String(nickname || "").replace(/[\u0000-\u001f\u007f]/g, "").trim()).slice(0, INVITE_NICK_CHARS).join("");
	const q = [
		["v", "1"], ["n", nick], ["k", toB64url(id.noisePub)], ["s", toB64url(id.signPub)],
		["p", nip19.npubEncode(id.pk)], ["b", toB64url(b)], ["e", toB64url(e)],
	].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
	return app ? `bitchat://invite?${q}` : `https://bitchat.free/invite#${q}`;
}

function checkedContact({ k, s, npub, b, e, name }) {
	const noise = fromB64url(k);
	const sign = fromB64url(s);
	const sig = fromB64url(b);
	let pk = "";
	try {
		const d = nip19.decode(String(npub).trim().toLowerCase());
		if (d.type === "npub") pk = d.data;
	} catch {}
	if (noise?.length !== 32 || sign?.length !== 32 || sig?.length !== 64 || !isHex32(pk)) return null;
	// their nostr key vouches for the other two...
	if (!schnorrVerify(sig, inviteDigest(noise, sign), fromHex(pk))) return null;
	// ...and, when the link says so, the signing key vouches back. A bad one is a no.
	let mutual = false;
	if (e != null) {
		const edSig = fromB64url(e);
		if (edSig?.length !== 64 || !edVerify(edSig, inviteEdDigest(noise, sign, pk), sign)) return null;
		mutual = true;
	}
	return { fp: toHex(sha256(noise)), noise: toHex(noise), sign: toHex(sign), pk, name: chars(String(name || "").trim()).slice(0, INVITE_NICK_CHARS).join(""), mutual };
}

export const FRIEND_LINK_RE = /(?:https:\/\/(?:www\.)?bitchat\.free\/invite\/?[?#]|bitchat:\/\/invite\/?\?)[^\s<>"']+/i;

// a link, or a pasted message with one in it -> { fp, noise, sign, pk, name } or null
export function parseFriendLink(raw) {
	const m = FRIEND_LINK_RE.exec(String(raw || ""));
	if (!m) return null;
	const url = m[0].replace(/[.,;!?()[\]]+$/, "");
	const read = (s) => new URLSearchParams(String(s || "").replace(/\+/g, "%2B"));
	const hash = url.indexOf("#") < 0 ? "" : url.slice(url.indexOf("#") + 1);
	const query = (url.split("#")[0].split("?")[1]) || "";
	let p = read(hash);
	if (!p.get("b")) p = read(query);
	if (p.has("v") && p.get("v") !== "1") return null;
	return checkedContact({ k: p.get("k"), s: p.get("s"), npub: p.get("p"), b: p.get("b"), e: p.get("e"), name: p.get("n") });
}

// what bitchat sends the owner of a link that was just used, so both sides know each
// other. `mutual` is whether their link carried the second signature (older apps' did not,
// and cannot read a message with it).
export function acceptanceText(id, { mutual = true } = {}) {
	const { b, e } = inviteSigs(id);
	return `[FAVORITED]:${nip19.npubEncode(id.pk)}:${toB64url(id.noisePub)}:${toB64url(id.signPub)}:${toB64url(b)}` + (mutual ? `:ed25519=${toB64url(e)}` : "");
}

// "[FAVORITED]..." / "[UNFAVORITED]...": bitchat's own machine messages, never a line
export const isFavoriteNotice = (s) => /^\[(UN)?FAVORITED\](:|$)/.test(String(s || ""));

export function parseAcceptance(content, senderPk, name) {
	const s = String(content || "");
	if (!s.startsWith("[FAVORITED]:")) return null;
	const parts = s.split(":");
	if (parts.length < 5) return null;
	const extra = parts.slice(5).filter((x) => x.startsWith("ed25519="));
	if (extra.length > 1) return null;
	const c = checkedContact({ npub: parts[1], k: parts[2], s: parts[3], b: parts[4], e: extra.length ? extra[0].slice(8) : null, name });
	return c && c.pk === String(senderPk).toLowerCase() ? c : null;
}

// --- group state: an invitation, or a new key ------------------------------------------
//
// state = { gid, name, key, epoch, members: [{ fp, sign, nick, pk }], creator, admins,
//           signer, crew }      gid/key/sign as bytes, fingerprints and pk as hex

function encodeRoster(members) {
	if (!members.length || members.length > GROUP_MAX_MEMBERS) throw new Error("bad roster");
	const parts = [Uint8Array.of(members.length)];
	for (const m of members) {
		const nick = utf8(clipBytes(m.nick, MAX_NICK_BYTES));
		parts.push(fromHex(m.fp), m.sign, Uint8Array.of(nick.length), nick);
	}
	return concat(...parts);
}

function decodeRoster(b) {
	if (!b.length || b[0] > GROUP_MAX_MEMBERS) return null;
	const members = [];
	const fps = new Set();
	const signs = new Set();
	let o = 1;
	for (let i = 0; i < b[0]; i++) {
		if (b.length - o < 65) return null;
		const fp = toHex(b.slice(o, o + 32));
		const sign = b.slice(o + 32, o + 64);
		const n = b[o + 64];
		o += 65;
		if (b.length - o < n || fps.has(fp) || signs.has(toHex(sign))) return null;
		fps.add(fp);
		signs.add(toHex(sign));
		const nick = text(b.slice(o, o + n));
		if (nick === null) return null;
		o += n;
		members.push({ fp, sign, nick, pk: "" });
	}
	return o === b.length ? members : null;
}

// which nostr key reaches which member, in roster order; empty when none is known
function encodeRouting(members) {
	const list = members.filter((m) => isHex32(m.pk));
	if (!list.length) return null;
	return concat(Uint8Array.of(list.length), ...list.flatMap((m) => [fromHex(m.fp), fromHex(m.pk)]));
}

function decodePairs(b, size) {
	if (!b.length || !b[0] || b[0] > GROUP_MAX_MEMBERS || b.length !== 1 + b[0] * size) return null;
	const out = [];
	for (let o = 1; o < b.length; o += size) out.push(toHex(b.slice(o, o + size)));
	return out;
}

const signedByMany = (s) => s.signer !== s.creator || s.crew || s.admins.length !== 1 || s.admins[0] !== s.creator;
const h = (s) => sha256(utf8(s));

function stateCore(domain, s, roster) {
	return concat(utf8(domain), s.gid, u32(s.epoch), sha256(s.key), sha256(roster), h(s.name));
}
const adminsHash = (s) => h([...s.admins].sort().join(","));
const crewByte = (s) => Uint8Array.of(s.crew ? 1 : 0);

function legacyContent(s, roster) {
	if (!signedByMany(s)) return stateCore("bitchat-group-v1", s, roster);
	return concat(stateCore("bitchat-group-v2", s, roster), adminsHash(s), h(s.signer), crewByte(s));
}
function v3Content(s, roster, routing) {
	return concat(stateCore("bitchat-group-v3", s, roster), h(s.creator), adminsHash(s), h(s.signer), crewByte(s), sha256(routing || new Uint8Array(0)));
}

export function encodeState(state, signSk) {
	const s = state;
	const roster = encodeRoster(s.members);
	const routing = encodeRouting(s.members);
	const fields = [
		[0x01, s.gid], [0x02, utf8(s.name)], [0x03, s.key], [0x04, u32(s.epoch)], [0x05, roster],
		[0x06, fromHex(s.creator)], [0x07, ed25519.sign(legacyContent(s, roster), signSk)],
	];
	if (routing) fields.push([0x08, routing]);
	if (signedByMany(s)) {
		fields.push([0x09, concat(Uint8Array.of(s.admins.length), ...s.admins.map(fromHex))], [0x0a, fromHex(s.signer)], [0x0b, crewByte(s)]);
	}
	fields.push([0x0c, ed25519.sign(v3Content(s, roster, routing), signSk)]);
	return tlv(...fields);
}

const STATE_SIZES = { 0x01: 16, 0x03: 32, 0x04: 4, 0x06: 32, 0x07: 64, 0x0a: 32, 0x0b: 1, 0x0c: 64 };

// bytes -> state (with its signatures still to be checked) or null
export function decodeState(data) {
	const list = readTlv(data);
	if (!list) return null;
	const f = {};
	for (const [type, value] of list) {
		if (type < 0x01 || type > 0x0c) continue; // newer fields: not ours to judge
		if (f[type]) return null;
		if (STATE_SIZES[type] && value.length !== STATE_SIZES[type]) return null;
		f[type] = value;
	}
	if (!f[1] || !f[2] || !f[3] || !f[4] || !f[5] || !f[6] || !f[7]) return null;
	const name = text(f[2]);
	const epoch = readU32(f[4]);
	const members = decodeRoster(f[5]);
	if (name === null || epoch < 1 || epoch > GROUP_MAX_EPOCH || !members || !members.length) return null;
	const creator = toHex(f[6]);
	let admins = [creator];
	if (f[9]) {
		admins = decodePairs(f[9], 32);
		if (!admins || new Set(admins).size !== admins.length) return null;
	}
	if (f[0x0b] && f[0x0b][0] > 1) return null;
	if (!members.some((m) => m.fp === creator) || !admins.includes(creator)) return null;
	if (f[8]) {
		const pairs = decodePairs(f[8], 64);
		if (!pairs) return null;
		// routing without the newest signature came from an app that did not sign it:
		// the rest of the state still stands, the routing does not
		if (f[0x0c]) {
			for (const pair of pairs) {
				const m = members.find((x) => x.fp === pair.slice(0, 64));
				if (m) m.pk = pair.slice(64);
			}
			if (!sameBytes(encodeRouting(members), f[8])) return null;
		}
	}
	return {
		gid: f[1], name, key: f[3], epoch, members, creator, admins,
		signer: f[0x0a] ? toHex(f[0x0a]) : creator, crew: !!f[0x0b]?.[0], sig: f[7], sig3: f[0x0c] || null,
	};
}

// Signed by an admin? `known` is the group already held, whose admins and keys are the
// ones that count; without it the state can only vouch for itself, so the caller must
// also know that the sender IS the signer.
export function stateSigned(s, known = null) {
	const signer = s.members.find((m) => m.fp === s.signer);
	if (!signer) return false;
	if (known) {
		const pinned = known.members.find((m) => m.fp === s.signer);
		if (!pinned || !sameBytes(pinned.sign, signer.sign)) return false;
		if (s.signer !== known.creator && !known.admins.includes(s.signer)) return false;
	} else if (!s.admins.includes(s.signer)) return false;
	const roster = encodeRoster(s.members);
	const routing = encodeRouting(s.members);
	if (!edVerify(s.sig, legacyContent(s, roster), signer.sign)) return false;
	if (!s.sig3) return !routing && (!!known || (s.admins.length === 1 && s.signer === s.creator));
	return edVerify(s.sig3, v3Content(s, roster, routing), signer.sign);
}

// what a removed member is sent in place of the new key
export const REMOVED_KEY = new Uint8Array(32).fill(0xff);

// --- group messages ----------------------------------------------------------------------

const bindContent = (sign, pk) => concat(utf8("bitchat-group-nostr-bind-v1"), sign, fromHex(pk));
const msgV1 = (gid, epoch, id, ts, body) => concat(utf8("bitchat-group-msg-v1"), gid, u32(epoch), utf8(id), u64(ts), utf8(body));
const sized = (s) => {
	const b = utf8(s);
	return concat(u32(b.length), b);
};
const msgV2 = (gid, epoch, id, nick, ts, body) => concat(utf8("bitchat-group-msg-v2"), gid, u32(epoch), sized(id), sized(nick), u64(ts), sized(body));

// Glub's own extras (formatting and flair) ride in two fields bitchat does not know and
// skips. Signed like everything else, or any member could redecorate another's words.
const GLUB_EXTRA = 0xe0;
const GLUB_EXTRA_SIG = 0xe1;
const extraContent = (gid, epoch, id, blob) => concat(utf8("glub-group-extra-v1"), gid, u32(epoch), sized(id), blob);

let bindCache = null;
function nostrBinding(id) {
	if (bindCache && bindCache.pk === id.pk) return bindCache;
	const content = bindContent(id.signPub, id.pk);
	bindCache = { pk: id.pk, ed: ed25519.sign(content, id.signSk), sch: schnorr.sign(sha256(content), id.sk) };
	return bindCache;
}

// -> the packet payload that goes to every member
export function sealGroupMessage(id, group, { messageID, nick, ts, body, extra = null }) {
	const { gid, epoch, key } = group;
	const bind = nostrBinding(id);
	const fields = [
		[0x01, utf8(messageID)], [0x02, id.signPub], [0x03, utf8(nick)], [0x04, u64(ts)], [0x05, utf8(body)],
		[0x06, ed25519.sign(msgV1(gid, epoch, messageID, ts, body), id.signSk)],
		[0x0d, ed25519.sign(msgV2(gid, epoch, messageID, nick, ts, body), id.signSk)],
		[0x07, fromHex(id.pk)], [0x08, bind.ed], [0x09, bind.sch],
	];
	if (extra) {
		const blob = utf8(JSON.stringify(extra));
		fields.push([GLUB_EXTRA, blob], [GLUB_EXTRA_SIG, ed25519.sign(extraContent(gid, epoch, messageID, blob), id.signSk)]);
	}
	const nonce = crypto.getRandomValues(new Uint8Array(12));
	const sealed = chacha20poly1305(key, nonce, concat(gid, u32(epoch))).encrypt(tlv(...fields));
	return tlv([0x01, gid], [0x02, u32(epoch)], [0x03, nonce], [0x04, sealed]);
}

// the outside of a message: which group and which key
export function readEnvelope(data) {
	const list = readTlv(data);
	if (!list) return null;
	const f = {};
	for (const [type, value] of list) f[type] = value;
	if (f[1]?.length !== 16 || f[2]?.length !== 4 || f[3]?.length !== 12 || !(f[4]?.length > 16)) return null;
	return { gid: f[1], epoch: readU32(f[2]), nonce: f[3], sealed: f[4] };
}

// -> { messageID, sign, nick, ts, body, pk, extra }; "locked" when the key does not open
// it, null when it opens and is not to be believed
export function openGroupMessage(env, key) {
	const { gid, epoch } = env;
	let inner;
	try {
		inner = chacha20poly1305(key, env.nonce, concat(gid, u32(epoch))).decrypt(env.sealed);
	} catch {
		return "locked";
	}
	const list = readTlv(inner);
	if (!list) return null;
	const f = {};
	for (const [type, value] of list) f[type] = value;
	const need = (type, size) => f[type]?.length === size;
	if (!f[1] || !need(2, 32) || !f[3] || !need(4, 8) || !f[5] || !need(6, 64) || !need(0x0d, 64)) return null;
	const messageID = text(f[1]);
	const nick = text(f[3]);
	const body = text(f[5]);
	const ts = readU64(f[4]);
	if (!messageID || /[\u0000-\u001f\u007f]/.test(messageID) || messageID.length > 128 || nick === null || body === null) return null;
	if (!edVerify(f[6], msgV1(gid, epoch, messageID, ts, body), f[2])) return null;
	if (!edVerify(f[0x0d], msgV2(gid, epoch, messageID, nick, ts, body), f[2])) return null;
	let pk = "";
	if (need(7, 32) && need(8, 64) && need(9, 64)) {
		const claimed = toHex(f[7]);
		const content = bindContent(f[2], claimed);
		if (edVerify(f[8], content, f[2]) && schnorrVerify(f[9], sha256(content), f[7])) pk = claimed;
	}
	let extra = null;
	if (f[GLUB_EXTRA] && need(GLUB_EXTRA_SIG, 64) && edVerify(f[GLUB_EXTRA_SIG], extraContent(gid, epoch, messageID, f[GLUB_EXTRA]), f[2])) {
		try {
			extra = JSON.parse(text(f[GLUB_EXTRA]));
		} catch {}
	}
	return { messageID, sign: f[2], nick, ts, body, pk, extra: extra && typeof extra === "object" ? extra : null };
}

// --- "send me the key again" ---------------------------------------------------------------

const SYNC_MAGIC = utf8("BCKS1\0");
const syncContent = (r) => concat(utf8("bitchat-group-keysync-v1"), r.gid, u32(r.have), u32(r.seen), fromHex(r.fp), u64(r.ts));

export const isKeyRequest = (data) => sameBytes(data.slice(0, 6), SYNC_MAGIC);

export function encodeKeyRequest(id, { gid, have, seen, ts }) {
	const r = { gid, have, seen, ts, fp: id.fp };
	return concat(SYNC_MAGIC, tlv([1, gid], [2, u32(have)], [3, u32(seen)], [4, fromHex(id.fp)], [5, u64(ts)], [6, ed25519.sign(syncContent(r), id.signSk)]));
}

export function decodeKeyRequest(data) {
	if (!isKeyRequest(data)) return null;
	const list = readTlv(data.slice(6));
	if (!list) return null;
	const f = {};
	for (const [type, value] of list) f[type] = value;
	if (f[1]?.length !== 16 || f[2]?.length !== 4 || f[3]?.length !== 4 || f[4]?.length !== 32 || f[5]?.length !== 8 || f[6]?.length !== 64) return null;
	return { gid: f[1], have: readU32(f[2]), seen: readU32(f[3]), fp: toHex(f[4]), ts: readU64(f[5]), sig: f[6] };
}

export const keyRequestSigned = (r, sign) => edVerify(r.sig, syncContent(r), sign);
