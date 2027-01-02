// The private groups you are in that bitchat can be in too: who is in them, their keys,
// what was said, and the rules for believing any of it. The bytes are bcProtocol.js; the
// relays are nostr/dm.js (every group message is a private message to each member).
//
// The rules are bitchat's own (ChatGroupCoordinator, GroupMessageInbox), because a group
// where two apps disagree about who was removed is not a private group:
//   - only an admin can change a group, and the admins are the ones already known
//   - nobody can take over a creator's place or swap another member's signing key
//   - every change to the members makes a new key, and the count of keys never goes back
//   - a message counts only when its signer is in the members list
//
// Kept per nostr key, in this browser only. There is no copy anywhere else.

import {
	bitchatIdentity, encodeState, decodeState, stateSigned, sealGroupMessage, readEnvelope, openGroupMessage,
	encodeKeyRequest, decodeKeyRequest, isKeyRequest, keyRequestSigned, groupNameOk, sameBytes, bytesBefore,
	toHex, fromHex, toB64url, fromB64url, REMOVED_KEY, GROUP_MAX_MEMBERS, GROUP_MAX_EPOCH_STEP,
} from "./bcProtocol.js";

const STORE = "glub_bcgroups_";
const MAX_GROUPS = 64;
const MAX_CONTACTS = 500;
const MAX_GONE = 1000; // people you removed
const MAX_MESSAGES = 300; // per group, on this device
const MAX_BODY_BYTES = 16_000;
const MAX_INVITES = 8; // waiting for an answer, from people you have not added
const MAX_INVITES_EACH = 2;
const MAX_WAITING = 300; // messages that arrived ahead of their key
const SYNC_COOLDOWN_MS = 5 * 60 * 1000;
const SYNC_MAX_AGE_MS = 25 * 60 * 60 * 1000; // relays are read a day back

// packet kinds on the wire: a state travels as an invitation or as an update
export const GROUP_INVITE = 0x06;
export const GROUP_UPDATE = 0x07;
export const GROUP_MESSAGE = 0x25;

const realName = (s) => (/^(?:[0-9a-f]{16}|[0-9a-f]{64})$/i.test(s || "") ? "" : s || "");

// createGroups({ getIdentity, getName, send, isBlocked, onChange, onMessage, onNotice })
//   send(kind, payload, toPk)      wrap and send one packet to one person
//   onChange()                     something a list shows is different
//   onMessage(group, message)      a new message, from you or anybody
//   onNotice(what, details)        "joined" | "invited" | "removed"
export function createGroups({ getIdentity, getName, send, isBlocked = () => false, onChange, onMessage, onNotice }) {
	let owner = "";
	let data = null; // { contacts: {fp}, groups: {gid}, invites: {gid}, left: {gid: epoch}, gone: {pk: when} }
	let waiting = []; // { env, from }
	let openGid = "";
	let saveTimer = null;
	let wiped = false;
	const asked = new Map(); // "gid|fp" -> when a key was last asked for

	const me = () => bitchatIdentity(getIdentity());

	function load() {
		const pk = getIdentity().pk;
		if (owner === pk && data) return data;
		if (saveTimer) save(); // the previous key's, before it is let go of
		owner = pk;
		waiting = [];
		openGid = "";
		asked.clear();
		let raw = null;
		try {
			raw = JSON.parse(localStorage.getItem(STORE + pk.slice(0, 16)) || "null");
		} catch {}
		const part = (k) => (raw && typeof raw[k] === "object" && raw[k] ? raw[k] : {});
		data = { contacts: part("contacts"), groups: part("groups"), invites: part("invites"), left: part("left"), gone: part("gone") };
		for (const g of Object.values(data.groups)) { // kept before a key in the name's place was spotted
			for (const m of g.members) m.nick = realName(m.nick);
			for (const m of g.msgs) m.nick = realName(m.nick);
		}
		return data;
	}

	function save() {
		clearTimeout(saveTimer);
		saveTimer = null;
		if (wiped || !data) return;
		const key = STORE + owner.slice(0, 16);
		const d = data;
		const empty = !["contacts", "groups", "invites", "left", "gone"].some((k) => Object.keys(d[k]).length);
		try {
			if (empty) localStorage.removeItem(key);
			else localStorage.setItem(key, JSON.stringify(d));
		} catch {
			// full: the keys matter more than the talk, so save with less of it
			try {
				const lean = { ...d, groups: Object.fromEntries(Object.entries(d.groups).map(([g, v]) => [g, { ...v, msgs: v.msgs.slice(-30) }])) };
				localStorage.setItem(key, JSON.stringify(lean));
			} catch {}
		}
	}
	// a change to the members or the key is saved on the spot; a message can wait a moment
	function changed({ now = false } = {}) {
		if (now) save();
		else if (!saveTimer && !wiped) saveTimer = setTimeout(save, 800);
		onChange?.();
	}

	// The bitchat app writes a person's KEY where their name goes when it adds somebody
	// who is not nearby on bluetooth (it only looks for names there). That is no name:
	// what we know them by instead, or nothing, which bitchat takes to mean "use the
	// name on their messages". Said in our own states too, so an admin here mends it.
	const nameFor = (m, old) => realName(m.nick) || (m.fp === me().fp ? getName() : "") || realName(old?.members.find((x) => x.fp === m.fp)?.nick) || data.contacts[m.fp]?.name || "";

	// stored group <-> the protocol's state (bytes)
	const toState = (g, signer) => ({
		gid: fromHex(g.gid), name: g.name, key: fromB64url(g.key), epoch: g.epoch,
		members: g.members.map((m) => ({ ...m, sign: fromHex(m.sign) })),
		creator: g.creator, admins: g.admins, signer, crew: !!g.crew,
	});
	const isAdmin = (g, fp = me().fp) => g.creator === fp || g.admins.includes(fp);
	const memberPk = (m) => m.pk || load().contacts[m.fp]?.pk || "";

	// --- people -------------------------------------------------------------------------

	// `added`: you opened their link, as against them opening yours
	function addContact(c, { added = false } = {}) {
		const d = load();
		if (!c || c.fp === me().fp || c.pk === owner) return null;
		// The relays go on handing out their "you were added" long after you removed them, so
		// only you can bring somebody back.
		if (d.gone[c.pk] && !added) return null;
		const old = d.contacts[c.fp];
		// one nostr key, one bitchat identity: a second claim on either changes nothing
		if (old && (old.pk !== c.pk || old.sign !== c.sign)) return null;
		if (!old && Object.values(d.contacts).some((x) => x.pk === c.pk)) return null;
		const fresh = !old;
		if (fresh && Object.keys(d.contacts).length >= MAX_CONTACTS) {
			if (!added) return null;
			const spare = Object.keys(d.contacts).find((fp) => !d.contacts[fp].added);
			if (!spare) return null;
			delete d.contacts[spare];
		}
		delete d.gone[c.pk];
		d.contacts[c.fp] = { pk: c.pk, sign: c.sign, name: c.name || old?.name || "", added: added || !!old?.added, at: old?.at || Date.now() };
		changed({ now: true });
		return { fresh, contact: { fp: c.fp, ...d.contacts[c.fp] } };
	}

	function removeContact(fp) {
		const c = load().contacts[fp];
		if (!c) return;
		delete data.contacts[fp];
		data.gone[c.pk] = Date.now();
		const all = Object.entries(data.gone);
		if (all.length > MAX_GONE) delete data.gone[all.sort((a, b) => a[1] - b[1])[0][0]];
		changed({ now: true });
	}

	const contacts = () => Object.entries(load().contacts).map(([fp, c]) => ({ fp, ...c })).filter((c) => !isBlocked(c.pk));

	// --- being told about a group ----------------------------------------------------------

	function keepState(s, old) {
		const d = load();
		const gid = toHex(s.gid);
		const g = {
			gid, name: s.name.trim(), key: toB64url(s.key), epoch: s.epoch, creator: s.creator, admins: s.admins, crew: s.crew,
			members: s.members.map((m) => ({
				fp: m.fp, sign: toHex(m.sign), nick: nameFor(m, old),
				pk: m.pk || old?.members.find((x) => x.fp === m.fp)?.pk || d.contacts[m.fp]?.pk || "",
			})),
			msgs: old?.msgs || [], unread: old?.unread || 0, at: old?.at || Date.now(),
		};
		d.groups[gid] = g;
		delete d.invites[gid];
		delete d.left[gid];
		return g;
	}

	function forget(gid, epoch) {
		const d = load();
		delete d.groups[gid];
		delete d.invites[gid];
		// relays hand back a day of messages on every visit: without this the same old
		// invitation would bring the group back
		d.left[gid] = Math.max(epoch, d.left[gid] || 0);
		const ids = Object.keys(d.left);
		if (ids.length > 200) delete d.left[ids[0]];
		if (openGid === gid) openGid = "";
	}

	function takeState(payload, from, { accepted = false } = {}) {
		const d = load();
		const s = decodeState(payload);
		if (!s || !groupNameOk(s.name)) return;
		const gid = toHex(s.gid);
		const old = d.groups[gid];
		const known = old && toState(old, old.creator);
		const signerFp = s.signer;
		// the sender has to BE the admin who signed it. Who an admin is on nostr comes
		// from what is already known, and only for a new group from the signed state.
		const signerPk = old
			? memberPk(old.members.find((m) => m.fp === signerFp) || { fp: signerFp })
			: d.contacts[signerFp]?.pk || s.members.find((m) => m.fp === signerFp)?.pk || "";
		if (!signerPk || signerPk !== from || isBlocked(from) || !stateSigned(s, known)) return;
		const removal = sameBytes(s.key, REMOVED_KEY);
		const mine = s.members.find((m) => m.fp === me().fp);

		if (old) {
			const was = old.members.find((m) => m.fp === old.creator);
			const now = s.members.find((m) => m.fp === s.creator);
			if (s.creator !== old.creator || !was || toHex(now.sign) !== was.sign) return;
			if (s.members.some((m) => old.members.some((o) => o.fp === m.fp && o.sign !== toHex(m.sign)))) return;
			if (s.epoch < old.epoch || s.epoch - old.epoch > GROUP_MAX_EPOCH_STEP) return;
			if (removal && mine) return;
			if (!removal && s.epoch === old.epoch) {
				if (toB64url(s.key) === old.key) return; // heard it already
				if (!bytesBefore(s.key, known.key)) return; // two changes at once: the lower key wins
			}
		} else {
			if (removal || s.epoch <= (d.left[gid] || 0)) return;
		}
		if (!mine) {
			if (!old) return;
			forget(gid, s.epoch);
			changed({ now: true });
			onNotice?.("removed", { group: old });
			return;
		}
		if (!sameBytes(mine.sign, me().signPub)) return;
		// the first time, from somebody you have not added yourself: it waits for a yes
		if (!old && !accepted && from !== owner && !d.contacts[signerFp]?.added) {
			const prev = d.invites[gid];
			if (prev && prev.epoch >= s.epoch) return;
			const all = Object.values(d.invites);
			if (!prev && (all.length >= MAX_INVITES || all.filter((i) => i.pk === from).length >= MAX_INVITES_EACH)) return;
			const by = s.members.find((m) => m.fp === signerFp);
			d.invites[gid] = { gid, name: s.name.trim(), epoch: s.epoch, pk: from, by: by ? nameFor(by) : "", count: s.members.length, state: toB64url(payload), at: prev?.at || Date.now() };
			changed({ now: true });
			if (!prev) onNotice?.("invited", { invite: d.invites[gid] });
			return;
		}
		if (!old && Object.keys(d.groups).length >= MAX_GROUPS) return;
		const g = keepState(s, old);
		changed({ now: true });
		if (!old) onNotice?.("joined", { group: g, by: g.members.find((m) => m.fp === signerFp)?.nick || "", mine: from === owner });
		drain(gid);
	}

	function drain(gid) {
		const ready = waiting.filter((w) => toHex(w.env.gid) === gid);
		waiting = waiting.filter((w) => toHex(w.env.gid) !== gid);
		for (const w of ready) takeMessage(w.env, { again: true });
	}

	function hold(env) {
		if (waiting.some((w) => sameBytes(w.env.nonce, env.nonce))) return;
		if (waiting.length >= MAX_WAITING) waiting.shift();
		waiting.push({ env });
	}

	// a message we have no key for yet: ask the admins, who answer with the current one
	function askForKey(g, seen) {
		const id = me();
		const now = Date.now();
		for (const fp of new Set([g.creator, ...g.admins])) {
			const pk = fp === id.fp ? "" : memberPk(g.members.find((m) => m.fp === fp) || { fp });
			const tag = `${g.gid}|${fp}`;
			if (!pk || now - (asked.get(tag) || 0) < SYNC_COOLDOWN_MS) continue;
			asked.set(tag, now);
			send(GROUP_UPDATE, encodeKeyRequest(id, { gid: fromHex(g.gid), have: g.epoch, seen, ts: now }), pk);
		}
	}

	function takeMessage(env, { again = false } = {}) {
		const d = load();
		const gid = toHex(env.gid);
		const g = d.groups[gid];
		if (!g) {
			if (env.epoch > (d.left[gid] || 0)) hold(env); // ahead of its invitation, or the invitation is unanswered
			return;
		}
		if (env.epoch < g.epoch) return;
		const p = env.epoch === g.epoch ? openGroupMessage(env, fromB64url(g.key)) : "locked";
		if (p === "locked") {
			hold(env);
			if (!again) askForKey(g, env.epoch);
			return;
		}
		if (!p) return;
		const sign = toHex(p.sign);
		const m = g.members.find((x) => x.sign === sign);
		if (!m) return;
		if (p.pk && p.pk !== m.pk && !g.members.some((x) => x !== m && memberPk(x) === p.pk)) {
			m.pk = p.pk; // signed both ways, so this is how to reach them
			changed();
		}
		const pk = memberPk(m) || m.fp;
		if (isBlocked(pk) || !p.body.trim() || p.body.length > MAX_BODY_BYTES) return;
		if (!m.nick && realName(p.nick)) {
			m.nick = p.nick;
			changed();
		}
		put(g, { id: p.messageID, pk, nick: m.nick || realName(p.nick), ts: Math.min(p.ts, Date.now()), body: p.body, x: p.extra || undefined });
	}

	function put(g, msg) {
		if (g.msgs.some((x) => x.id === msg.id)) return false;
		if (g.msgs.length >= MAX_MESSAGES && msg.ts < g.msgs[0].ts) return false; // older than what is kept
		g.msgs.push(msg);
		g.msgs.sort((a, b) => a.ts - b.ts);
		if (g.msgs.length > MAX_MESSAGES) g.msgs.splice(0, g.msgs.length - MAX_MESSAGES);
		if (msg.pk !== owner && openGid !== g.gid && !isReaction(msg.body)) g.unread = (g.unread || 0) + 1;
		changed();
		onMessage?.(g, msg);
		return true;
	}
	const isReaction = (body) => /^\[react:[^\]]+\]$/u.test(body.trim());

	function answerKeyRequest(payload, from) {
		const r = decodeKeyRequest(payload);
		const g = r && load().groups[toHex(r.gid)];
		if (!g || !isAdmin(g) || g.epoch < r.have || Math.abs(Date.now() - r.ts) > SYNC_MAX_AGE_MS) return;
		const m = g.members.find((x) => x.fp === r.fp);
		if (!m || memberPk(m) !== from || isBlocked(from) || !keyRequestSigned(r, fromHex(m.sign))) return;
		// every relay replays the same request on every visit: one answer is enough
		const tag = `answer|${g.gid}|${g.epoch}|${m.fp}`;
		if (Date.now() - (asked.get(tag) || 0) < SYNC_COOLDOWN_MS) return;
		asked.set(tag, Date.now());
		send(GROUP_UPDATE, encodeState(toState(g, me().fp), me().signSk), from);
	}

	// one packet off the relays; `from` is the sender the gift wrap proved
	function receive(kind, payload, from) {
		if (wiped) return;
		load();
		try {
			if (kind === GROUP_MESSAGE) {
				const env = readEnvelope(payload);
				if (env && !isBlocked(from)) takeMessage(env);
			} else if (kind === GROUP_UPDATE && isKeyRequest(payload)) answerKeyRequest(payload, from);
			else takeState(payload, from);
		} catch {
			/* malformed: from outside, so dropped */
		}
	}

	// --- doing things ------------------------------------------------------------------------

	function create(name) {
		const d = load();
		if (!groupNameOk(name) || Object.keys(d.groups).length >= MAX_GROUPS) return null;
		const id = me();
		const g = keepState({
			gid: crypto.getRandomValues(new Uint8Array(16)), name: name.trim(), key: crypto.getRandomValues(new Uint8Array(32)),
			epoch: 1, creator: id.fp, admins: [id.fp], crew: false, signer: id.fp,
			members: [{ fp: id.fp, sign: id.signPub, nick: getName(), pk: id.pk }],
		});
		send(GROUP_INVITE, encodeState(toState(g, id.fp), id.signSk), id.pk); // your other devices
		changed({ now: true });
		return g;
	}

	// new members list, new key, and word to everybody it concerns
	function rotate(g, members, { added = null, removed = null } = {}) {
		const id = me();
		g.members = members;
		g.epoch += 1;
		g.key = toB64url(crypto.getRandomValues(new Uint8Array(32)));
		changed({ now: true });
		const state = toState(g, id.fp);
		state.members.forEach((m, i) => (m.pk = memberPk(g.members[i])));
		const payload = encodeState(state, id.signSk);
		if (added) send(GROUP_INVITE, payload, memberPk(added)); // first, so their key is there before the talk
		for (const m of g.members) if (m !== added && memberPk(m)) send(GROUP_UPDATE, payload, memberPk(m));
		if (removed && memberPk(removed)) send(GROUP_UPDATE, encodeState({ ...state, key: REMOVED_KEY }, id.signSk), memberPk(removed));
	}

	function addMember(gid, fp) {
		const d = load();
		const g = d.groups[gid];
		const c = d.contacts[fp];
		if (!g || !c || !isAdmin(g) || g.members.length >= GROUP_MAX_MEMBERS || g.members.some((m) => m.fp === fp || m.sign === c.sign)) return false;
		const added = { fp, sign: c.sign, nick: c.name || "friend", pk: c.pk };
		rotate(g, [...g.members, added], { added });
		return true;
	}

	function removeMember(gid, fp) {
		const g = load().groups[gid];
		const removed = g?.members.find((m) => m.fp === fp);
		if (!removed || !isAdmin(g) || fp === me().fp || fp === g.creator) return false;
		g.admins = g.admins.filter((x) => x !== fp);
		rotate(g, g.members.filter((m) => m !== removed), { removed });
		return true;
	}

	// leaving is private to this device, as in bitchat: the others are not told
	function leave(gid) {
		const g = load().groups[gid];
		if (!g) return;
		forget(gid, g.epoch);
		changed({ now: true });
	}

	function answerInvite(gid, yes) {
		const i = load().invites[gid];
		if (!i) return;
		if (yes) takeState(fromB64url(i.state), i.pk, { accepted: true });
		else {
			forget(gid, i.epoch);
			changed({ now: true });
		}
	}

	// -> the message as kept, or null when it cannot be sent
	function say(gid, body, extra = null) {
		const g = load().groups[gid];
		if (!g || !body.trim() || body.length > MAX_BODY_BYTES) return null;
		const id = me();
		const nick = getName();
		const msg = { id: crypto.randomUUID().toUpperCase(), pk: owner, nick, ts: Date.now(), body, x: extra || undefined };
		const payload = sealGroupMessage(id, { ...g, gid: fromHex(gid), key: fromB64url(g.key) }, { messageID: msg.id, nick, ts: msg.ts, body, extra });
		for (const m of g.members) if (memberPk(m)) send(GROUP_MESSAGE, payload, memberPk(m)); // you included: your other devices
		put(g, msg);
		return msg;
	}

	return {
		receive, create, addMember, removeMember, leave, say, answerInvite, addContact, removeContact, contacts,
		myId: me,
		isContact: (pk) => Object.values(load().contacts).some((c) => c.pk === pk),
		list: () => Object.values(load().groups).sort((a, b) => (b.msgs.at(-1)?.ts || b.at) - (a.msgs.at(-1)?.ts || a.at)),
		get: (gid) => load().groups[gid] || null,
		invites: () => Object.values(load().invites).filter((i) => !isBlocked(i.pk)),
		isAdmin: (g) => isAdmin(g),
		isMe: (m) => m.fp === me().fp,
		unread: () => Object.values(load().groups).reduce((n, g) => n + (g.unread || 0), 0),
		// the one on screen: what arrives there is read
		open(gid) {
			openGid = gid || "";
			const g = load().groups[openGid];
			if (g?.unread) {
				g.unread = 0;
				changed();
			}
		},
		flush: () => saveTimer && save(),
		wipe() {
			wiped = true;
			clearTimeout(saveTimer);
		},
	};
}
