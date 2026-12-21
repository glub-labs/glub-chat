// The Meshtastic bridge: what people say on LoRa mesh radios, heard in the geohash
// channel where they are. ONE WAY. Nothing is ever sent back to the mesh - no MQTT
// publish, no downlink - and that is a design decision, not a missing feature: radio
// airtime is scarce and shared, and a busy geohash channel pointed at it would flood a
// region's mesh for the people relying on it off-grid.
//
// ON by default in the api; GLUB_MESH_BRIDGE=0 turns it off.
//
// --- where the mesh traffic comes from ----------------------------------------------
//
// Meshtastic gateways (a radio with an internet connection and its MQTT module on)
// uplink what they hear to an MQTT broker, by default the public mqtt.meshtastic.org.
// Topics are msh/<region>[/...]/2/e/<channel>/<gateway node id>, each message a
// ServiceEnvelope protobuf around one MeshPacket. On the default channels (LongFast and
// the other presets) the packet is encrypted with a key everybody knows, which is what
// makes it readable here; anything on a private channel is not, and is not attempted.
//
// Every wire detail below was read from the Meshtastic source, not recalled:
// protobufs/meshtastic/{mqtt,mesh,portnums}.proto for the field numbers, and
// firmware src/mesh/CryptoEngine.cpp + Channels.cpp for the cipher, nonce and key.
//
// --- what gets through ---------------------------------------------------------------
//
//   CONSENT   the sender's "OK to MQTT" bit (Data.bitfield bit 0), the same rule the
//             firmware applies before uplinking somebody else's packet - including its
//             one exemption, the gateway's own traffic (whoever runs a gateway turned
//             the uplink on). No bit, nothing used: not the text, not the position,
//             not the name.
//   RADIO     packets that arrived at the gateway over the air. via_mqtt is something
//             another bridge put on the mesh, and repeating it would be an echo.
//   PUBLIC    broadcast text only. A packet addressed to one node is a direct message
//             and is never bridged, readable or not.
//   PLACED    a text needs a recent position from the same node (POSITION_APP), turned
//             into the geohash that best matches the precision the node chose to share
//             (see geohashLength) - the default channels send 13 bits, about 6 km, which
//             lands in a 5-character cell; a node sharing full gps lands in a
//             7-character block. A node that shares no position is not bridged: there
//             is nowhere honest to put it.
//
// --- who it is -------------------------------------------------------------------------
//
// Every mesh node gets ITS OWN nostr key, derived from a bridge secret and the node id,
// so it is the same identity every time, on every restart, and each one can be blocked,
// whitelisted or muted on its own - blocking one radio does not block the bridge. The
// events say what they are: a NIP-48 proxy tag naming the node and "meshtastic", and a
// client tag - and every name ends in ".mesh", because those tags are invisible in
// bitchat and the name is not: it is the only way a bitchat reader can tell this is a
// read-only window onto a radio and not a person who will see a reply. Node ids can be spoofed on MQTT, so an identity here means "this node id",
// not "this person" - the same caveat as the names, which are self-chosen.
//
// The secret is generated on first run and kept in the state file with the last known
// positions and names. Lose it and every mesh identity changes, which is why it lives in
// a file rather than in memory.

import net from "node:net";
import tls from "node:tls";
import { createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { finalizeEvent, getPublicKey } from "nostr-tools";
import { minePow } from "nostr-tools/nip13";
import { encodeGeohash } from "../public/js/nostr/geohash.js";

const CHAT_KIND = 20000;
const BROADCAST = 0xffffffff;
const PORT_TEXT = 1;
const PORT_POSITION = 3;
const PORT_NODEINFO = 4;
const OK_TO_MQTT = 1; // BITFIELD_OK_TO_MQTT_MASK, firmware src/mesh/RadioInterface.h

// The default PSK (Channels.h `defaultpsk`). A one-byte channel psk N > 0 expands to
// this with its last byte bumped by N-1 (Channels.cpp), so the presets' "AQ==" is
// exactly this key.
const DEFAULT_KEY = Buffer.from("d4f1bb3a20290759f0bcffabcf4e6901", "hex");

// The modem-preset channel names, every one of which uses the default key out of the
// box. Anything else is somebody's own channel, and is left alone.
const DEFAULT_CHANNELS = ["LongFast", "LongSlow", "LongModerate", "LongTurbo", "MediumFast", "MediumSlow", "ShortFast", "ShortSlow", "ShortTurbo", "VeryLongSlow"];

// What gateways publish under: the firmware's default root is "msh/<region>" (AdminModule
// sets it to default_mqtt_root + "/" + the region's name), and these are the region
// names from config.proto's RegionCode. Subscribed one region at a time rather than as
// "msh/#", which the public broker accepts the login for and then never answers.
const REGIONS = ["US", "EU_433", "EU_868", "CN", "JP", "ANZ", "KR", "TW", "RU", "IN", "NZ_865", "TH", "LORA_24", "UA_433", "UA_868", "MY_433", "MY_919", "SG_923", "PH_433", "PH_868", "PH_915", "ANZ_433", "KZ_433", "KZ_863", "NP_865", "BR_902", "EU_866", "EU_874", "EU_917", "EU_N_868"];
export const REGION_TOPICS = REGIONS.map((r) => `msh/${r}/#`);

const POSITION_MAX_AGE_MS = 3 * 24 * 3600_000; // a node that has not said where it is in 3 days is not placed
const NODE_FORGET_MS = 14 * 24 * 3600_000;
const MAX_NODES = 20000;
const SEEN_MAX = 20000;
const MAX_PACKET = 64 * 1024;

// --- protobuf, the subset needed -------------------------------------------------------
//
// Hand-rolled rather than a dependency: four message types, read-only, and every value
// is checked by the caller anyway. Returns field number -> array of values (varints as
// numbers, fixed32 as unsigned numbers, length-delimited as Buffers), or null on any
// malformation - a packet decrypted with the wrong key is noise, and noise must fail
// here rather than produce a plausible-looking message.
function pbRead(buf) {
	const out = new Map();
	let i = 0;
	const varint = () => {
		let v = 0;
		let mul = 1;
		for (let n = 0; n < 10; n++) {
			if (i >= buf.length) throw 0;
			const b = buf[i++];
			v += (b & 0x7f) * mul;
			if (!(b & 0x80)) return v;
			mul *= 128;
		}
		throw 0;
	};
	try {
		while (i < buf.length) {
			const key = varint();
			const field = Math.floor(key / 8);
			const type = key & 7;
			if (field < 1) return null;
			let val;
			if (type === 0) val = varint();
			else if (type === 1) {
				if (i + 8 > buf.length) return null;
				val = buf.subarray(i, i + 8);
				i += 8;
			} else if (type === 2) {
				const len = varint();
				if (i + len > buf.length) return null;
				val = buf.subarray(i, i + len);
				i += len;
			} else if (type === 5) {
				if (i + 4 > buf.length) return null;
				val = buf.readUInt32LE(i);
				i += 4;
			} else return null;
			if (!out.has(field)) out.set(field, []);
			out.get(field).push(val);
		}
	} catch {
		return null;
	}
	return out;
}

const one = (m, f) => (m.get(f) || [])[0];
const str = (m, f) => {
	const v = one(m, f);
	return Buffer.isBuffer(v) ? v.toString("utf8") : "";
};
const int32 = (u) => (u > 0x7fffffff ? u - 0x100000000 : u); // an sfixed32 read as unsigned

// AES-CTR with the firmware's nonce: packet id as a little-endian uint64, then the
// sender's node number as a little-endian uint32, the rest zero (CryptoEngine::initNonce).
function decrypt(bytes, packetId, fromNode, key) {
	const iv = Buffer.alloc(16);
	iv.writeUInt32LE(packetId >>> 0, 0);
	iv.writeUInt32LE(fromNode >>> 0, 8);
	const d = createDecipheriv(key.length === 32 ? "aes-256-ctr" : "aes-128-ctr", key, iv);
	return Buffer.concat([d.update(bytes), d.final()]);
}

// --- MQTT 3.1.1, the subset needed -------------------------------------------------------
//
// Connect, subscribe at QoS 0, receive PUBLISH, ping. It never publishes - the
// one-way rule is enforced by there being no code here that could.
function mqttString(s) {
	const b = Buffer.from(s, "utf8");
	const len = Buffer.alloc(2);
	len.writeUInt16BE(b.length);
	return Buffer.concat([len, b]);
}

function mqttPacket(type, body) {
	const lenBytes = [];
	let n = body.length;
	do {
		let byte = n % 128;
		n = Math.floor(n / 128);
		if (n > 0) byte |= 0x80;
		lenBytes.push(byte);
	} while (n > 0);
	return Buffer.concat([Buffer.from([type, ...lenBytes]), body]);
}

function connectMqtt({ url, topics, clientId, onMessage, onState, log }) {
	// a log line names a few topics, not thirty
	const listTopics = (list) =>
		list.length === topics.length && list.length > 3
			? `all ${list.length} topics`
			: list.length > 5
				? `${list.slice(0, 5).join(", ")} and ${list.length - 5} more`
				: list.join(", ");
	const u = new URL(url);
	const secure = u.protocol === "mqtts:";
	const port = Number(u.port) || (secure ? 8883 : 1883);
	let sock = null;
	let buf = Buffer.alloc(0);
	let ping = null;
	let retry = 5000;
	let stopped = false;
	let failures = 0; // short-lived connections in a row, for the log
	// What happened on the current connection, so a drop can be explained in the log
	// rather than reported as a bare "disconnected" - which is all an operator had to
	// go on when the broker started hanging up on every attempt.
	let session = null;

	function open() {
		if (stopped) return;
		session = { at: Date.now(), connack: false, acked: new Map(), publishes: 0, error: "" };
		const opts = { host: u.hostname, port, servername: u.hostname };
		sock = secure ? tls.connect(opts) : net.connect(opts);
		sock.setNoDelay(true);
		sock.on(secure ? "secureConnect" : "connect", () => {
			const user = decodeURIComponent(u.username || "");
			const pass = decodeURIComponent(u.password || "");
			let flags = 0x02; // clean session
			if (user) flags |= 0x80;
			if (pass) flags |= 0x40;
			const body = Buffer.concat([
				mqttString("MQTT"),
				Buffer.from([4, flags, 0, 60]), // level 4, keepalive 60s
				mqttString(clientId),
				...(user ? [mqttString(user)] : []),
				...(pass ? [mqttString(pass)] : []),
			]);
			sock.write(mqttPacket(0x10, body));
		});
		sock.on("data", (chunk) => {
			buf = Buffer.concat([buf, chunk]);
			for (;;) {
				if (buf.length < 2) return;
				let len = 0;
				let mul = 1;
				let i = 1;
				for (;;) {
					if (i >= buf.length) return; // length not all here yet
					const b = buf[i++];
					len += (b & 0x7f) * mul;
					if (!(b & 0x80)) break;
					mul *= 128;
					if (i > 4) return void sock.destroy(); // malformed
				}
				if (len > MAX_PACKET) return void sock.destroy();
				if (buf.length < i + len) return;
				const type = buf[0];
				const body = buf.subarray(i, i + len);
				buf = buf.subarray(i + len);
				handle(type, body);
			}
		});
		// BACKOFF THAT A BROKER CAN SEE. It used to reset to one second whenever the
		// broker accepted the login, so a broker that accepted and then hung up got a
		// reconnect every second, indefinitely - on a shared public server, the kind of
		// client that gets its ip banned. It resets now only after a connection that
		// lasted, starts at 5s, and doubles to a 5 minute ceiling.
		const down = () => {
			clearInterval(ping);
			ping = null;
			buf = Buffer.alloc(0);
			onState(false);
			if (stopped) return;
			session.closed = true;
			const lasted = Date.now() - session.at;
			if (lasted >= 120_000) {
				retry = 5000;
				failures = 0;
			} else failures++;
			const s = session;
			const refused = topics.filter((t) => s.acked.get(t) >= 0x80);
			const unanswered = topics.filter((t) => !s.acked.has(t));
			const what = !s.connack
				? `before the broker accepted the login${s.error ? ` (${s.error})` : ""}`
				: refused.length
					? `after refusing the subscription to ${listTopics(refused)} - leave ${refused.length > 1 ? "them" : "it"} out of MESH_TOPICS`
					: `${Math.round(lasted / 1000)}s after connecting, ${s.publishes} packets received${unanswered.length ? `; never acknowledged: ${listTopics(unanswered)}` : ""}${s.error ? ` (${s.error})` : ""}`;
			log(`[mesh] mqtt dropped ${what}; retrying in ${Math.round(retry / 1000)}s${failures > 1 ? ` (${failures} short connections in a row)` : ""}`);
			setTimeout(open, retry);
			retry = Math.min(retry * 2, 300_000);
		};
		sock.on("error", (e) => {
			session.error = e.message;
			sock.destroy();
		});
		sock.on("close", down);
	}

	function handle(type, body) {
		const kind = type >> 4;
		if (kind === 2) {
			// CONNACK
			if (body[1] !== 0) {
				// 4 is a bad username or password, 5 is not authorised
				session.error = `refused the login, code ${body[1]}${body[1] === 4 || body[1] === 5 ? " - check the user and password in MESH_MQTT_URL" : ""}`;
				return void sock.destroy();
			}
			session.connack = true;
			// said once per run of good connections, not on every reconnect
			if (!failures) onState(true);
			else onState(true, true);
			// ONE SUBSCRIBE PER TOPIC, each with its own packet id, so each gets its own
			// answer. The public broker leaves a subscription it will not serve
			// unanswered (msh/# was: accepted login, then silence, then a drop ~9s later),
			// and with every topic in one request a single bad one made all of them look
			// refused and said nothing about which.
			topics.forEach((t, i) => {
				const id = Buffer.from([(i + 1) >> 8, (i + 1) & 0xff]);
				sock.write(mqttPacket(0x82, Buffer.concat([id, mqttString(t), Buffer.from([0])])));
			});
			// and say, once, which ones were never answered - for THIS connection: the
			// timer can outlive it, and must not report on whichever one came next
			const mine = session;
			setTimeout(() => {
				if (session !== mine || mine.closed || stopped) return;
				const silent = topics.filter((t) => !mine.acked.has(t));
				if (silent.length) log(`[mesh] no answer yet to the subscription to ${listTopics(silent)}`);
			}, 8000).unref?.();
			ping = setInterval(() => sock.write(Buffer.from([0xc0, 0])), 30_000);
			ping.unref?.();
		} else if (kind === 3) {
			// PUBLISH. QoS 0 is all we asked for; a broker that sends 1 anyway gets its
			// packet id skipped over, and no PUBACK - it will resend, and the dedupe
			// below absorbs that.
			const qos = (type >> 1) & 3;
			if (body.length < 2) return;
			const tlen = body.readUInt16BE(0);
			const topic = body.subarray(2, 2 + tlen).toString("utf8");
			const payload = body.subarray(2 + tlen + (qos ? 2 : 0));
			session.publishes++;
			onMessage(topic, payload);
		} else if (kind === 9) {
			// SUBACK: the packet id names which topic (one per request), then its return
			// code - 0x80 is a refusal
			const t = topics[body.readUInt16BE(0) - 1];
			if (t === undefined) return;
			session.acked.set(t, body[2]);
			if (body[2] >= 0x80) log(`[mesh] the broker refused the subscription to ${t}`);
		}
		// PINGRESP: nothing to do
	}

	open();
	return {
		stop() {
			stopped = true;
			clearInterval(ping);
			sock?.destroy();
		},
	};
}

// --- the bridge ---------------------------------------------------------------------------

// How long a geohash may be for a position shared at `bits` of precision. Meshtastic
// keeps the top `bits` of the int32 degrees*1e7, so the box is 2^(32-bits)*1e-7
// degrees; the geohash is the longest one whose cells are about that size or bigger.
//
// "About": a cell may be up to a fifth smaller than the box. Geohash sizes step by 4-8x,
// so a strict "never smaller" rule threw away almost all of it - the default channels'
// 13 bits is a 5.8 km box, a 5-character cell is 4.9 km, and the strict rule dropped
// those to a 20 km 4-character cell, four times vaguer than what the node said. The
// firmware reports the box's centre, so the closest-sized cell is the honest one.
//
// 0 or 32 bits means full precision, which gets `max`.
const latCellDeg = (len) => 180 / 2 ** Math.floor((5 * len) / 2);
export function geohashLength(bits, max) {
	if (!bits || bits >= 32) return max;
	const box = 2 ** (32 - bits) * 1e-7;
	let len = 1;
	for (let l = 1; l <= max; l++) if (latCellDeg(l) >= box * 0.8) len = l;
	return len;
}

export function createMeshBridge({
	url = "mqtt://meshdev:large4cats@mqtt.meshtastic.org:1883",
	topics = REGION_TOPICS,
	channels = DEFAULT_CHANNELS,
	statePath,
	publish, // (event, geohash) -> relays it went to
	// 7 is bitchat's finest level (a block, ~150 m): the most precise channel a bitchat
	// user can actually be standing in. Finer cells exist, but nobody would be in them.
	geohashMax = 7,
	maxPerMin = 30,
	perNodePerMin = 6,
	pow = 12,
	log = console.log,
} = {}) {
	const allowed = new Set(channels);
	const nodes = new Map(); // node hex -> { lat, lon, bits, posAt, long, short, seenAt }
	const seen = new Set(); // `${from}:${id}` - several gateways hear the same packet
	const stats = { connected: false, packets: 0, texts: 0, bridged: 0, positions: 0, names: 0, skipped: {} };
	const skip = (why) => {
		stats.skipped[why] = (stats.skipped[why] || 0) + 1;
	};
	let sent = []; // ms of recent bridged messages, for the bridge-wide cap
	const sentBy = new Map(); // node hex -> [ms]

	// --- state ----------------------------------------------------------------------
	let secret = null;
	let dirty = false;
	try {
		const raw = JSON.parse(readFileSync(statePath, "utf8"));
		if (/^[0-9a-f]{64}$/.test(raw.secret || "")) secret = Buffer.from(raw.secret, "hex");
		const now = Date.now();
		for (const [hex, n] of Object.entries(raw.nodes || {})) {
			if (/^[0-9a-f]{8}$/.test(hex) && n && now - (n.seenAt || 0) < NODE_FORGET_MS) nodes.set(hex, n);
		}
	} catch {}
	if (!secret) {
		secret = randomBytes(32);
		dirty = true;
	}
	function save() {
		if (!dirty || !statePath) return;
		dirty = false;
		const now = Date.now();
		for (const [hex, n] of nodes) if (now - (n.seenAt || 0) > NODE_FORGET_MS) nodes.delete(hex);
		const tmp = `${statePath}.tmp`;
		try {
			writeFileSync(tmp, JSON.stringify({ secret: secret.toString("hex"), nodes: Object.fromEntries(nodes) }), { mode: 0o600 });
			renameSync(tmp, statePath);
		} catch (e) {
			dirty = true;
			log(`[mesh] could not save state: ${e.message}`);
		}
	}
	save(); // the secret, before anything is signed with it
	// Written a few seconds after anything changes, not on a long timer: the api is
	// restarted on every deploy, and positions lost in a restart leave nodes with
	// nowhere to be placed until they next announce one, which can be hours.
	let saver = null;
	const changed = () => {
		dirty = true;
		if (saver) return;
		saver = setTimeout(() => {
			saver = null;
			save();
		}, 3000);
		saver.unref?.();
	};

	function node(hex) {
		let n = nodes.get(hex);
		if (!n) {
			if (nodes.size >= MAX_NODES) {
				const oldest = [...nodes.entries()].sort((a, b) => (a[1].seenAt || 0) - (b[1].seenAt || 0))[0];
				if (oldest) nodes.delete(oldest[0]);
			}
			n = {};
			nodes.set(hex, n);
		}
		n.seenAt = Date.now();
		changed();
		return n;
	}

	// One key per node, the same one forever (for as long as the secret is kept).
	const keys = new Map();
	function keyFor(hex) {
		let sk = keys.get(hex);
		if (sk) return sk;
		for (let n = 0; ; n++) {
			const cand = createHmac("sha256", secret).update(`meshtastic-node:${hex}:${n}`).digest();
			try {
				getPublicKey(cand); // throws for the ~2^-128 chance of an invalid scalar
				sk = new Uint8Array(cand);
				break;
			} catch {}
		}
		keys.set(hex, sk);
		return sk;
	}

	function rateOk(hex) {
		const now = Date.now();
		sent = sent.filter((t) => now - t < 60_000);
		if (sent.length >= maxPerMin) return false;
		const mine = (sentBy.get(hex) || []).filter((t) => now - t < 60_000);
		if (mine.length >= perNodePerMin) return false;
		sent.push(now);
		mine.push(now);
		sentBy.set(hex, mine);
		if (sentBy.size > 5000) sentBy.clear();
		return true;
	}

	const clean = (s, max) => String(s || "").replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, max);

	function onMessage(topic, payload) {
		stats.packets++;
		// msh/<region>[/...]/2/e/<channel>/<gateway> - the encrypted-envelope topics.
		// (2/json and 2/map are other formats, and are not read.)
		const parts = topic.split("/");
		const e = parts.lastIndexOf("e");
		if (e < 1 || parts[e - 1] !== "2" || parts.length !== e + 3) return skip("topic");
		const env = pbRead(payload);
		if (!env) return skip("malformed");
		const channel = str(env, 2) || parts[e + 1];
		if (!allowed.has(channel)) return skip("channel");
		const gateway = str(env, 3);
		const raw = one(env, 1);
		const pkt = Buffer.isBuffer(raw) ? pbRead(raw) : null;
		if (!pkt) return skip("malformed");

		const from = one(pkt, 1) >>> 0;
		const to = (one(pkt, 2) ?? BROADCAST) >>> 0;
		const id = (one(pkt, 6) ?? 0) >>> 0;
		if (!from || !id) return skip("malformed");
		if (one(pkt, 17)) return skip("pki"); // a direct message under a node's own key
		if (one(pkt, 14)) return skip("via_mqtt");
		const dedupe = `${from}:${id}`;
		if (seen.has(dedupe)) return skip("duplicate");
		seen.add(dedupe);
		if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);

		let dataBuf = one(pkt, 4);
		if (!Buffer.isBuffer(dataBuf)) {
			const enc = one(pkt, 5);
			if (!Buffer.isBuffer(enc)) return skip("malformed");
			dataBuf = decrypt(enc, id, from, DEFAULT_KEY);
		}
		const data = pbRead(dataBuf);
		const port = data && one(data, 1);
		if (!data || !Number.isInteger(port) || port < 1 || port > 1024) return skip("undecodable");

		const hex = from.toString(16).padStart(8, "0");
		const bitfield = one(data, 9);
		const fromGateway = gateway === `!${hex}`;
		if (!fromGateway && !(Number.isInteger(bitfield) && bitfield & OK_TO_MQTT)) return skip("no_consent");

		const body = one(data, 2);
		if (!Buffer.isBuffer(body)) return skip("malformed");

		if (port === PORT_POSITION) {
			const p = pbRead(body);
			const latU = p && one(p, 1);
			const lonU = p && one(p, 2);
			if (!Number.isInteger(latU) || !Number.isInteger(lonU)) return skip("position");
			const lat = int32(latU) / 1e7;
			const lon = int32(lonU) / 1e7;
			if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (lat === 0 && lon === 0)) return skip("position");
			const n = node(hex);
			Object.assign(n, { lat, lon, bits: Number(one(p, 23)) || 0, posAt: Date.now() });
			stats.positions++;
			return;
		}
		if (port === PORT_NODEINFO) {
			const user = pbRead(body);
			if (!user) return skip("nodeinfo");
			const n = node(hex);
			n.long = clean(str(user, 2), 40);
			n.short = clean(str(user, 3), 8);
			stats.names++;
			return;
		}
		if (port !== PORT_TEXT) return; // telemetry, routing, everything else: not chat

		stats.texts++;
		if (to !== BROADCAST) return skip("direct"); // a DM is never bridged
		if (one(data, 8)) return skip("reaction"); // an emoji tapback, not a line
		const text = clean(body.toString("utf8"), 500);
		if (!text) return skip("empty");
		const n = nodes.get(hex);
		if (!n || n.lat === undefined || Date.now() - (n.posAt || 0) > POSITION_MAX_AGE_MS) return skip("no_position");
		if (!rateOk(hex)) return skip("rate");

		const geohash = encodeGeohash(n.lat, n.lon, geohashLength(n.bits, geohashMax));
		// ".mesh" on every bridged name, the way ".bot" marks glub's command output. It is
		// the one signal every bitchat client shows (they render the name and the text,
		// nothing else), and it has to be there: a bridged node looks like somebody you
		// can talk to, and they cannot hear a word of it. A node that already ends its
		// name in ".mesh" is not given a second one.
		const base = n.long || n.short || `!${hex}`;
		const name = /\.mesh$/i.test(base) ? base : `${base}.mesh`;
		let unsigned = {
			kind: CHAT_KIND,
			created_at: Math.floor(Date.now() / 1000),
			tags: [["g", geohash], ["n", name], ["client", "meshtastic bridge via glub.chat"], ["proxy", `!${hex}`, "meshtastic"]],
			content: text,
		};
		if (pow > 0) unsigned = minePow({ ...unsigned, pubkey: getPublicKey(keyFor(hex)) }, pow);
		const ev = finalizeEvent(unsigned, keyFor(hex));
		node(hex); // seen
		publish(ev, geohash);
		stats.bridged++;
	}

	const client = connectMqtt({
		url,
		topics,
		clientId: `glub-bridge-${randomBytes(4).toString("hex")}`,
		onMessage: (topic, payload) => {
			try {
				onMessage(topic, payload);
			} catch (e) {
				skip("error");
			}
		},
		onState: (up, quiet = false) => {
			stats.connected = up;
			if (up) stats.connects = (stats.connects || 0) + 1;
			if (up && !quiet) log(`[mesh] connected to ${new URL(url).host}, reading ${topics.length > 3 ? `${topics.length} topics (${topics[0]}, ...)` : topics.join(", ")} (one-way: nothing is sent to the mesh)`);
		},
		log,
	});

	return {
		stats: () => ({ ...stats, nodes: nodes.size, placed: [...nodes.values()].filter((n) => n.lat !== undefined).length }),
		pubkeyFor: (nodeNum) => getPublicKey(keyFor((nodeNum >>> 0).toString(16).padStart(8, "0"))),
		stop() {
			client.stop();
			clearTimeout(saver);
			dirty = true;
			save();
		},
	};
}
