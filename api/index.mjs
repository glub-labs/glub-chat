import "dotenv/config";
import express from "express";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "path";
import { fileURLToPath } from "url";
import { openStore } from "./store.mjs";
import { createAggregator } from "./aggregator.mjs";
import { createWhitelist } from "./whitelist.mjs";
import { createMeshBridge } from "./meshbridge.mjs";
import { createHazards } from "./hazards.mjs";
import { createBot } from "./bot.mjs";
import { createProfiles } from "./profiles.mjs";
import { fetchAuthorNotes } from "./authornotes.mjs";
import { proxyAvatar } from "./avatar.mjs";
import { translateConfigured, translateText, translateCacheStats } from "./translate.mjs";
import { geocode } from "./geocode.mjs";
import { fetchPreview } from "./preview.mjs";
import { createLightning } from "./lightning.mjs";
import { createCashu } from "./cashu.mjs";
import { createPatrons } from "./patrons.mjs";
import { createAdmin, attachConsole } from "./admin.mjs";
import { createBotKeys } from "./botkeys.mjs";
import { verifyNip98 } from "./nip98.mjs";
import { addWords, censorWordCount } from "../public/js/censor.js";
import { setBlockedRelays, blockedRelays, relayKey } from "../public/js/nostr/relayblock.js";
import { readFileSync, writeFileSync } from "node:fs";
import { createFaultGuard } from "./faults.mjs";
import { createFeedMode } from "./feedmode.mjs";
import { createChannelGate } from "./channelgate.mjs";
import { channelKeyOf, getGeohash } from "./nostr.mjs";
import { cellForIp, cellReasonForIp, ipcellStats } from "./ipcell.mjs";

// The optional "server assist" API. Deliberately separate from the static file
// server (server/index.mjs) so its failure modes - a wedged relay pool, a full
// disk, a crash - can never stop the pure client from loading. It is read-only:
// it ingests signed events from relays into a store and serves history + a live
// stream. It never holds keys, never sends messages, and the client works fully
// without it.

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Installed FIRST, before anything below can throw - see faults.mjs for why a boot
// failure stays fatal while a fault mid-service does not.
const faults = createFaultGuard().install();

const PORT = process.env.API_PORT || 3001;
const DB_PATH = process.env.API_DB || path.join(__dirname, "glub-history.db");
const DEFAULT_LIMIT = 200;
const HEARTBEAT_MS = 25_000; // SSE keep-alive comment, under common proxy idle timeouts
// history buffer bounds. instead of one global newest-N (which let a busy
// channel evict quiet ones), the prune is two-tier: each channel keeps its
// newest PER_CHANNEL_MAX events (fair depth), and only the MAX_CHANNELS
// most-recently-active geohashes are retained (bounded breadth). total rows are
// capped at PER_CHANNEL_MAX * MAX_CHANNELS - events are tiny, so ~120k rows is a
// few tens of MB on disk. Tune via env.
const PER_CHANNEL_MAX = Number(process.env.API_PER_CHANNEL_MAX) || 120;
const MAX_CHANNELS = Number(process.env.API_MAX_CHANNELS) || 1000;
const PRUNE_INTERVAL_MS = 60_000;

// --- this api does not host media ------------------------------------------
// It used to: uploads landed in a 24h store here and were served back off this
// origin. Hosting other people's pictures turned out to mean hosting whatever
// they send and answering for it, so the client uploads to nostr.build instead
// (public/js/nostr/nip96.js) - an established host with a moderation apparatus
// and an abuse process - and the store, the routes and the upload audit trail
// are gone rather than switched off. There is no flag to bring them back.
//
// What remains is api/glub-medialog.db, the audit trail of the uploads that DID
// happen here, frozen exactly as it was: nothing writes it now, and the hourly
// sweep that used to age its rows out at 14 days is gone with the writer, which
// is deliberate - rows under a preservation obligation must not delete
// themselves on a timer. Read it with `npm run medialog` (read-only, and it
// documents its own schema and blind spots).

// --- patronage -------------------------------------------------------------
// A lightning donation buys a NIP-05 identity under NIP05_DOMAIN. All of it is
// off unless LNBITS_URL + LNBITS_INVOICE_KEY are set: with no backend the bot
// simply doesn't offer the commands, rather than offering them and failing.
const PATRON_DB = process.env.PATRON_DB || path.join(__dirname, "glub-patrons.db");
// A FIXED sat amount, not a live peg, so it drifts with the price and wants an
// occasional nudge. 7760 was $5.00 at $64,424/BTC on 2026-08-06 - the date is here
// so the staleness is visible rather than something to re-derive.
const PATRON_SATS = Number(process.env.PATRON_SATS) || 7760;
// An hour is long enough to find a wallet and short enough that the one-open-
// invoice-per-pubkey rule doesn't strand anyone who wandered off mid-payment.
const PATRON_INVOICE_TTL_SEC = Number(process.env.PATRON_INVOICE_TTL_SEC) || 3600;
const PATRON_RENAME_COOLDOWN_SEC = Number(process.env.PATRON_RENAME_COOLDOWN_SEC) || 7 * 24 * 3600;
const PATRON_SWEEP_MS = Number(process.env.PATRON_SWEEP_MS) || 20_000;
const NIP05_DOMAIN = process.env.NIP05_DOMAIN || "glub.chat";
// cashu: the ecash the bot holds is a bearer token, so the default posture is not to
// hold it. Above the threshold the vault is emptied to PATRON_PAYOUT_ADDRESS without
// anyone being awake; with no address set it accumulates and waits for a manual
// sweep through /api/admin/vault (it used to be a bot command, which put a balance
// readout and a "move the money" verb in a public channel behind nothing but a
// gate - the wrong place for either, however well gated).
const PATRON_PAYOUT_ADDRESS = process.env.PATRON_PAYOUT_ADDRESS || "";
const PATRON_SWEEP_THRESHOLD_SATS = Number(process.env.PATRON_SWEEP_THRESHOLD_SATS) || 10_000;
const PATRON_PROOFS = process.env.PATRON_PROOFS || path.join(__dirname, "glub-proofs.json");
// Admin authorisation. The rotating code is printed on every console line and
// redeemed in chat with !auth; GLUB_ADMIN_PUBKEYS is the optional permanent list for
// operators who shouldn't have to redeem anything.
const admin = createAdmin({
	statePath: process.env.ADMIN_STATE || path.join(__dirname, "glub-admin.json"),
	envPubkeys: (process.env.GLUB_ADMIN_PUBKEYS || "").split(","),
	codeTtlSec: Number(process.env.ADMIN_CODE_TTL_SEC) || 420,
	botName: process.env.GLUB_BOT_NAME || "glub.bot",
	// a new admin goes onto the default whitelist the moment they exist. Deferred a
	// tick: the whitelist is created further down, and this can fire during startup.
	onChange: () => setTimeout(syncAdminWhitelist, 0),
});
// installed immediately, so every line from here on carries the code
attachConsole(admin);
console.log(`[admin] code is the prefix on every line. !auth <code> in any channel`);

// A cashu mint and LNbits present the same two methods, so picking between them is
// just which one is configured. The mint wins if both are: it's the one that needs no
// account anywhere, and running both at once would split donations across two ledgers.
function chooseBackend() {
	if (process.env.CASHU_MINT_URL) {
		return createCashu({
			mintUrl: process.env.CASHU_MINT_URL,
			proofsPath: PATRON_PROOFS,
			payout: PATRON_PAYOUT_ADDRESS,
			sweepThresholdSats: PATRON_SWEEP_THRESHOLD_SATS,
		});
	}
	return createLightning({ url: process.env.LNBITS_URL, invoiceKey: process.env.LNBITS_INVOICE_KEY });
}

const store = openStore(DB_PATH);

// keep the buffer fairly bounded (per-channel depth + channel-count breadth)
const pruneHistory = () => {
	store.prune({ perChannelMax: PER_CHANNEL_MAX, maxChannels: MAX_CHANNELS });
	store.pruneSide(); // the side channel is a catch-up buffer, not a record
};
pruneHistory();
setInterval(pruneHistory, PRUNE_INTERVAL_MS).unref();

// live SSE subscribers; each may scope to a single geohash
const subscribers = new Set(); // { res, geo }

// `relay` is where we read this copy from, and it goes out BESIDE the event rather
// than inside it: an extra top-level field on the json, not a tag and not part of
// what was signed, so the id and the signature a client re-verifies are computed
// over exactly the same six fields they always were. A client that does not know
// the field ignores it; one that does reads it and drops it before keeping the
// event. Omitted when we have nothing recorded, so absent means absent.
function broadcast(ev, geo, relay = "") {
	if (subscribers.size === 0) return;
	const line = `data: ${JSON.stringify(relay ? { ...ev, relay } : ev)}\n\n`;
	for (const sub of subscribers) {
		if (!sub.geo || sub.geo === geo) sub.res.write(line);
	}
}

// --- the busy switch: the global feed or a page of channels (see feedmode.mjs) ----
// Decided here for every reader. The verdict goes out as a named "feedmode" event: to
// each tab as it connects, to all of them the moment it changes, and every few seconds
// while the channels page is up (with the rows it lists). A quiet once-a-minute repeat
// otherwise, so a tab can tell a live verdict from a stale one.
const FEEDMODE_TICK_MS = 5_000;
const FEEDMODE_IDLE_EVERY = 12; // ticks: once a minute while the feed is on
function feedModeLine(state = feedMode.state()) {
	return `event: feedmode\ndata: ${JSON.stringify(state)}\n\n`;
}
function pushFeedMode() {
	if (subscribers.size === 0) return;
	const line = feedModeLine();
	for (const sub of subscribers) sub.res.write(line);
}
const feedMode = createFeedMode({
	statePath: process.env.FEEDMODE_STATE || path.join(__dirname, "glub-feedmode.json"),
	// list only channels that open onto a history: what /api/history would hand a
	// reader who taps the row (the store's pruning and eviction can leave nothing)
	hasHistory: (geo) => store.hasHistory(geo),
	onChange: (mode) => {
		console.log(`[feedmode] global feed -> ${mode}`);
		pushFeedMode();
	},
});
{
	let ticks = 0;
	setInterval(() => {
		feedMode.tick();
		ticks++;
		if (feedMode.mode() === "channels" || ticks % FEEDMODE_IDLE_EVERY === 0) pushFeedMode();
	}, FEEDMODE_TICK_MS).unref();
}

// --- the channel gate: how many channels we carry at once (see channelgate.mjs) ------
// Past CHANNEL_GATE_MAX channels active inside CHANNEL_GATE_IDLE_MIN minutes, a new
// channel is refused before its signature is checked. Tunable without a commit.
const channelGate = createChannelGate({
	max: Number(process.env.CHANNEL_GATE_MAX) || 500,
	idleMs: (Number(process.env.CHANNEL_GATE_IDLE_MIN) || 15) * 60_000,
	onChange: (full, n) =>
		console.log(full ? `[gate] full at ${n} channels: refusing new channels` : `[gate] room again (${n} channels): accepting new channels`),
});

// the global bot rides the aggregator: it observes every live chat event and
// fans its command replies back out through the aggregator's relay connections.
// declared before the aggregator so onChat can reach it, wired to broadcast after.
let bot;
const aggregator = createAggregator(store, {
	onStored: broadcast,
	onChat: (ev, geo, source) => {
		bot?.observe(ev, geo, source);
		// LAST SEEN, for the instance's default whitelist. This is the only place with
		// the right signal: by the time onChat fires the aggregator has verified the
		// signature and accepted the event, so a stamp cannot be forged by anyone not
		// holding the key. Recorded in memory and written down on a timer - see
		// whitelist.mjs, which also explains why it stamps listed keys only.
		whitelist.touch(ev.pubkey);
	},
	onLive: (ev, geo) => feedMode.noteLive(ev, geo),
	// a channel dropped as the flood is not read at all (see feedmode.mjs)
	dropChannel: (geo) => feedMode.isDropped(geo),
	gate: channelGate,
});
// declared after the aggregator and before the bot: the sweep announces a settled
// donation through the bot, and the bot serves the commands that create one.
const patronBackend = chooseBackend();
const patrons = createPatrons({
	dbPath: PATRON_DB,
	backend: patronBackend,
	amountSats: PATRON_SATS,
	invoiceTtlSec: PATRON_INVOICE_TTL_SEC,
	renameCooldownSec: PATRON_RENAME_COOLDOWN_SEC,
	domain: NIP05_DOMAIN,
	// The document people actually resolve against - whatever is serving
	// /.well-known/nostr.json for this domain, which is not necessarily this
	// process: an operator's hand-added entry, or a static file in front of us,
	// is invisible to the patrons table but perfectly visible here.
	//
	// The default is computed HERE rather than in patrons.mjs, deliberately. That
	// module defaults it off, so a test constructing createPatrons directly stays
	// offline; only the real server, which knows its own domain, turns it on. The
	// comment that used to sit here claimed patrons.mjs defaulted it - it did not,
	// so the check silently never ran and the buying path offered an invoice to people who
	// were already listed.
	nip05Url: process.env.PATRON_NIP05_URL || `https://${NIP05_DOMAIN}/.well-known/nostr.json`,
	onSettled: (patron, invoice) => bot?.announcePatron(patron, invoice),
});

if (patrons.configured) {
	const sweep = async () => {
		try {
			const { settled, collected } = await patrons.sweep();
			if (settled) console.log(`[patrons] ${settled} donation(s) settled`);
			if (collected) console.log(`[patrons] ${collected} donation(s) collected into the vault`);
			// Emptying the vault is separate from filling it: a mint that can issue may
			// still be unable to pay out, and a failed sweep must not roll back a
			// collection that already succeeded.
			if (patronBackend.sweepToPayout) {
				const out = await patronBackend.sweepToPayout();
				if (out?.status === "sent") console.log(`[patrons] auto-swept ${out.amount} sats to payout`);
			}
		} catch (e) {
			console.error("[patrons] sweep failed:", e.message);
		}
	};
	setInterval(sweep, PATRON_SWEEP_MS).unref();
	sweep(); // a restart shouldn't leave a donation paid while we were down unnoticed

	// Prove the backend actually works, at BOOT, rather than letting the first
	// /donate be the thing that discovers it doesn't. The reply for a failed
	// donation is deliberately generic ("couldn't reach the lightning node") because
	// a public channel is the wrong place for internals - but that means a missing
	// dependency, an unreachable mint and a wrong url all look identical to the one
	// person who can fix them. This is where they stop looking identical.
	if (patronBackend.ready) {
		patronBackend
			.ready()
			.then(() => console.log(`[patrons] backend ok: ${patronBackend.stats?.().mint || "configured"}`))
			.catch((e) => {
				console.error(`[patrons] BACKEND UNUSABLE - /donate will fail: ${e.message}`);
				if (/Cannot find package|ERR_MODULE_NOT_FOUND/.test(e.message)) {
					console.error("[patrons] the cashu client isn't installed here. run: npm install");
				} else {
					console.error(`[patrons] check CASHU_MINT_URL (${process.env.CASHU_MINT_URL || "unset"}) is reachable from this host`);
				}
			});
	}
	console.log(
		`patrons: ${PATRON_SATS} sats -> nip-05 on ${NIP05_DOMAIN} (via ${patronBackend.kind || "lnbits"})` +
			(PATRON_PAYOUT_ADDRESS ? `, auto-sweep over ${PATRON_SWEEP_THRESHOLD_SATS} sats` : ""),
	);
	if (patronBackend.kind === "cashu" && !PATRON_PAYOUT_ADDRESS) {
		console.warn(
			"[patrons] no PATRON_PAYOUT_ADDRESS: donations will accumulate as ecash on this box. " +
				`That file is the money - set a payout address or sweep it regularly (${PATRON_PROOFS})`,
		);
	}
} else {
	console.log("patrons: disabled (set CASHU_MINT_URL, or LNBITS_URL + LNBITS_INVOICE_KEY, to enable)");
}

// declared before the bot, which now asks it who wrote a pulled nostr note.
// It has no dependency of its own, so the only thing the old ordering bought was
// the bot having to grow a second, worse kind-0 fetcher.
const profiles = createProfiles();
// The commit this process is running, short form - the same value and the same way the
// static server derives it for the page's build stamp.
//
// The bot needs it because its messages carry `client: glub.chat`, and a reader now
// asks anything making that claim which build wrote it. Unstamped, the bot would be
// dropped by every client on the network while behaving perfectly - the worst shape a
// bug can have, because nothing anywhere reports an error.
//
// It is THIS process's commit, not the web server's, and the two are separate
// processes restarted on their own schedules. On a normal deploy - pull, restart both
// - they are the same. Between them, or after restarting only one, the bot is a
// different build and readers will correctly ignore it until the other catches up.
const BUILD = (() => {
	try {
		return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
			cwd: path.join(__dirname, ".."),
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return "";
	}
})();

// The roster of keys the bot has worn, which /api/botkeys serves and clients judge
// impersonation against. Beside the admin state and for the same reason: it has to
// survive the restart on every deploy (see botkeys.mjs).
const botKeys = createBotKeys({
	statePath: process.env.BOT_KEYS_STATE || path.join(__dirname, "glub-botkeys.json"),
	maxAgeMs: Number(process.env.GLUB_BOT_KEYS_MAX_AGE_MS) || undefined,
});

bot = createBot({
	store,
	build: BUILD,
	botKeys,
	broadcast: (ev, geo) => aggregator.broadcast(ev, geo),
	patrons,
	admin,
	nip05Domain: NIP05_DOMAIN,
	// The instance's own whitelist, for the two things that are not free to offer the
	// open network: the model costs money per question, and a shout reaches rooms nobody
	// opted into. Everything else the bot does stays open to everybody.
	isWhitelisted: (pk) => whitelist.has(pk),
	// !whitelist / !blacklist edit the same file the /api/whitelist route does, by the
	// same rules - see editWhitelist below. A function so the bot need not know the file.
	editWhitelist: (action, pk, by) => editWhitelist(action, pk, by),
	// !busy: pin the global feed to the channels page, to the feed, or back to the meter
	feedMode,
	channelGate,
	onActivity: (geo) => hazards?.noteActivity(geo),
	hazardList: () => hazards?.pending() || [],
	hazardSources: () => hazards?.sources() || [],
	// !notes @name / !notes npub: that person's notes, fetched from general relays
	authorNotes: (pk) => fetchAuthorNotes(pk, 100),
	profileName: async (pk) => (await profiles.get(pk))?.name || "",
});

// --- hazard alerts (see hazards.mjs): quakes, cyclones, floods, eruptions, wildfires
// and US time-critical warnings, posted by the bot into active channels nearby, once
// per event per channel. ON by default; GLUB_HAZARDS=0 turns it off.
var hazards = null;
if (process.env.GLUB_HAZARDS !== "0") {
	hazards = createHazards({
		announce: (text, geo) => bot.announce(text, geo),
		statePath: process.env.HAZARDS_STATE || path.join(__dirname, "glub-hazards.json"),
		urls: { usgs: process.env.HAZARDS_USGS_URL, gdacs: process.env.HAZARDS_GDACS_URL, nws: process.env.HAZARDS_NWS_URL },
	});
	hazards.start({ firstDelayMs: Number(process.env.HAZARDS_FIRST_DELAY_MS) || undefined });
}
const app = express();

// the static server proxies /api -> here from loopback and appends the real
// client to x-forwarded-for; trusting loopback makes req.ip resolve to that
// client, so the per-IP rate buckets below see individual users.
app.set("trust proxy", "loopback");

// --- publishing is whitelisted -------------------------------------------------------
//
// ON, BUT ONLY FOR KEYS ON THE INSTANCE WHITELIST.
//
// This was off entirely, and the reason it was off is worth keeping in view: a route
// that accepts a signed event from ANYONE and fans it out is an open relay run for
// somebody else's benefit, and during the incident that is exactly what it was being
// used as. What has changed is not the risk assessment - it is who can reach it.
//
// The gate is the event's OWN SIGNATURE, which is why this works without any session,
// token or header. An event carries a pubkey and a signature over its own id; verifying
// it proves the author holds that key. So "only whitelisted keys may publish" needs
// nothing more than the list plus the verification the aggregator already does.
//
// ORDER MATTERS, and it is the same lesson the verify budget taught: the whitelist
// lookup is a Set hit and the signature check is 2-10ms of schnorr, so the cheap one
// goes first. We never spend crypto on a pubkey that is not allowed to publish. An
// attacker who reads the whitelist (it is a public file) can still force verification
// by claiming a listed key - the per-IP bucket in front is what bounds that.
//
// GLUB_PUBLISH_ENABLED=0 still closes it completely. That is the incident lever and it
// stays: a whitelist is a smaller door, not the absence of one.
//
// FIRST in the middleware chain, deliberately, and this is the part that is about cpu
// rather than about correctness. Registered where the route lives it would still be
// found - but only after express had walked every layer in front of it, and after the
// cors middleware had built and set three headers for a request that is about to be
// refused. Here it is one string comparison and out.
//
// It also reads no body. A publish is up to 32kb of json, and parsing it to decide
// nothing is the most expensive thing this server could do with a request it has
// already rejected. Not consuming it is why the connection is closed rather than kept
// alive: an unread body on a reused connection is the next request's problem.
//
// This is still not free - the tls handshake happened before nginx could read the
// request line, and that is where the cpu actually went during the incident. The line
// that makes it free is in nginx: `location = /api/publish { return 410; }`, which
// answers without ever waking this process. This is the backstop for when it does.
const PUBLISH_PATH = (() => {
	const raw = String(process.env.GLUB_PUBLISH_PATH || "").trim();
	// a path, and only a path: this string is routed on, and an operator typing a
	// full url or a regex here should get the default rather than a strange route
	return /^\/[A-Za-z0-9._~\-\/]{1,120}$/.test(raw) ? raw : "/api/publish";
})();
const PUBLISH_MOVED = PUBLISH_PATH !== "/api/publish";
// what the old door has caught since the move: the tripwire, and the only way to know
// whether the script has noticed yet
const decoy = { hits: 0, since: Date.now() };

// Inverted from "=== 1". The default is now open-to-the-whitelist rather than shut,
// and the env var is the way to shut it rather than the way to open it.
const PUBLISH_ENABLED = process.env.GLUB_PUBLISH_ENABLED !== "0";
const closedPublishes = { hits: 0, since: Date.now() };

if (!PUBLISH_ENABLED) {
	// Both names: the default one an attacker has, and wherever GLUB_PUBLISH_PATH
	// moved it to. Covering only the default would leave a moved endpoint live behind
	// a switch that says publishing is off, which is the worst of both.
	app.post([...new Set(["/api/publish", PUBLISH_PATH])], (req, res) => {
		closedPublishes.hits++;
		// 410, not 404: "this is turned off" is the true answer, and a real client that
		// somehow reached here learns to send for itself rather than hunt for a path it
		// thinks it mistyped. No body, no headers beyond the status line.
		res.set("Connection", "close");
		res.status(410).end();
	});
}

// read-only public data, so any origin may read it (a client may point at this
// api from a different host).
app.use((req, res, next) => {
	res.set("Access-Control-Allow-Origin", "*");
	res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
	// Authorization is on the list because /api/patron/nip05 carries a NIP-98 proof in
	// it, and a header the preflight does not name is one the browser refuses to send.
	// A client pointed at this api from another host - which GLUB_API_BASE exists for -
	// would otherwise see the rename fail with nothing on the wire to explain it.
	//
	// Allowing it costs nothing that "*" has not already given away: the header is not
	// a cookie or an ambient credential, it is a one-off signature the page had to
	// construct on purpose, so no third-party site gains anything by being able to send
	// one it cannot produce.
	res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
	if (req.method === "OPTIONS") return res.sendStatus(204);
	next();
});

// per-IP token-bucket middleware for the abusable write/compute endpoints.
// generous enough that no human ever notices; a script hammering an endpoint
// gets 429s instead of burning relays, disk, or the translation budget.
const IP_BUCKET_MAX = 10_000; // addresses tracked before one is evicted
const IP_EVICT_SCAN = 64; // how far into the oldest end we look for something harmless

function ipBucket({ capacity, refillPerSec }) {
	// Map iterates in insertion order, and re-inserting on every hit keeps that order
	// equal to least-recently-seen first - which is all the bookkeeping the eviction
	// below needs.
	const buckets = new Map(); // ip -> { tokens, last }, oldest first
	return (req, res, next) => {
		const now = Date.now();
		let b = buckets.get(req.ip);
		if (b) {
			buckets.delete(req.ip); // ...and re-added below, which moves it to the end
		} else {
			b = { tokens: capacity, last: now };
		}
		buckets.set(req.ip, b);

		// --- what to throw away when the map is full ---------------------------------
		//
		// It used to be `if (size > 10_000) buckets.clear()`, which is a bypass wearing
		// the costume of a bound: an attacker with enough addresses pushes the map past
		// the cap, every bucket is wiped, and theirs comes back full along with
		// everyone else's. Churn was the thing the cap was meant to survive and was
		// instead the way through it.
		//
		// A plain LRU is not the answer either, and the test caught me shipping one: an
		// address that has been throttled and is waiting is by definition NOT recently
		// used, so the oldest entry is precisely the attacker's exhausted bucket.
		// Evicting it hands them a full one - the same bypass, at the price of rotating
		// through ten thousand addresses between hits, which is what a script does
		// anyway.
		//
		// So evict by how much a bucket has left to say. A bucket at full capacity is
		// carrying no information: forgetting it and remaking it are the same thing.
		// An EMPTY bucket is the entire product of the limiter, and is the last thing
		// to drop. Approximated over a short window from the oldest end, so this stays
		// a handful of comparisons rather than a sort.
		if (buckets.size > IP_BUCKET_MAX) {
			let victim = null;
			let most = -Infinity;
			let scanned = 0;
			for (const [ip, entry] of buckets) {
				if (ip === req.ip) continue; // never the caller we just admitted
				// what it WOULD hold now; a stale entry has been refilling since we saw it
				const tokens = Math.min(capacity, entry.tokens + ((now - entry.last) / 1000) * refillPerSec);
				if (tokens > most) {
					most = tokens;
					victim = ip;
				}
				if (++scanned >= IP_EVICT_SCAN) break;
			}
			if (victim !== null) buckets.delete(victim);
		}

		b.tokens = Math.min(capacity, b.tokens + ((now - b.last) / 1000) * refillPerSec);
		b.last = now;
		if (b.tokens < 1) {
			res.status(429).json({ ok: false, error: "rate limited" });
			return;
		}
		b.tokens -= 1;
		next();
	};
}

// liveness + how much history we hold + how many relays we're watching; the
// client pings this to decide whether to lean on the api or fall back to relays,
// and to render the assist status indicator.
// --- which region am i in? ------------------------------------------------------------
//
// A precision-2 geohash worked out from the caller's own IP - bitchat's "region" tier,
// roughly 1250km x 625km. The client asks once on launch and opens straight into that
// channel, so a new reader lands somewhere with people in it instead of in the global
// feed deciding what to type.
//
// FROM THE IP RATHER THAN THE BROWSER, because navigator.geolocation raises a permission
// prompt that cannot be suppressed, and "this site wants to know your location" is a
// heavier thing to put in front of somebody than a chat room is worth. Deciding which
// 1250km cell you are in needs continent accuracy, not metres; an IP gives that during
// page load and asks nobody anything. The client's own location services setting is a
// separate, opt-in thing and is not touched by this.
//
// `trust proxy` is set to loopback above, so req.ip is the real client rather than the
// static server in front of us.
//
// NOT AN ERROR WHEN IT CANNOT TELL. IPv6-only carriers, unallocated space, a private
// address in development: all answer `{ cell: null }` with a 200, because the client has
// a perfectly good fallback - the global feed, exactly as before - and a 500 would only
// teach it to retry something that cannot succeed.
app.get("/api/cell", ipBucket({ capacity: 30, refillPerSec: 2 }), (req, res) => {
	const cell = cellForIp(req.ip);
	res.set("cache-control", "no-store"); // a per-caller answer must never land in a shared cache
	// `source` names the REASON, not just success or failure. All four failures look
	// identical to a reader - they land in the global feed - and want different fixes:
	//
	//   private     req.ip arrived as loopback or rfc1918. In production that means the
	//               tls terminator is not setting X-Forwarded-For, so the api is seeing
	//               the proxy instead of the caller. nginx wants
	//               `proxy_set_header X-Forwarded-For $remote_addr;`
	//   not-ipv4    an IPv6 caller. The free DB-IP tier is v4-only; this is a known gap.
	//   unlocated   a real v4 address the database has no coordinate for.
	//   no-table    the data file is missing from the deploy - see /api/health's ipcell.
	//
	// Safe to return: it describes the caller's own address back to the caller, and
	// names no address at all.
	res.json({ ok: true, cell, source: cellReasonForIp(req.ip) });
});

app.get("/api/health", (req, res) => {
	// deliberately no admin code here: /api/health is public, and the code's whole
	// security model is that reading it requires terminal access
	res.json({
		ok: true,
		...store.stats(),
		// where to POST a signed event. Sent rather than compiled into the client so
		// the path can move without a deploy - see the note above PUBLISH_PATH.
		publish: PUBLISH_PATH,
		// only once the door has actually moved; on a default install there is no old
		// path to have caught anything, and a permanent zero is just noise
		...(PUBLISH_MOVED ? { decoy: { hits: decoy.hits, sinceMs: Date.now() - decoy.since } } : {}),
		// so an operator can see whether anything still expects to publish through us
		// what is still knocking on a door that is shut, so an operator can tell whether
		// anything - a stale client, a script - still expects to publish through us
		...(PUBLISH_ENABLED ? {} : { publishClosed: { hits: closedPublishes.hits, sinceMs: Date.now() - closedPublishes.since } }),
		// how long this process has been up, which is the first question when the api
		// "went dead": a small number means something restarted it, and a large one
		// means it never died and the problem is in front of it (nginx, dns, tls).
		uptimeSec: Math.round(process.uptime()),
		// Only when there has been one. A permanent zero teaches everybody to skip the
		// field, and then the one time it is not zero nobody is reading.
		...(faults.stats() ? { faults: faults.stats() } : {}),
		// where every client's opening channel comes from, so `loaded:false` is visible
		// to an operator rather than showing up as everybody landing in the global feed
		ipcell: ipcellStats(),
		relays: aggregator.stats(),
		gate: channelGate.stats(),
		bot: bot.stats(),
		...(meshBridge ? { mesh: meshBridge.stats() } : {}),
		...(hazards ? { hazards: hazards.stats() } : {}),
		patrons: patrons.stats(),
		admin: admin.stats(),
		translate: translateCacheStats(),
	});
});

// NIP-05 resolution: `?name=<local>` -> { names: { local: pubkey } }. Clients fetch
// this from the ROOT domain, not from /api, so the static server forwards this one
// path here (server/index.mjs) - the api owns the data, the domain owns the name.
//
// A miss is a 200 with an empty map, not a 404: NIP-05 says an unknown name simply
// isn't there, and a 404 makes clients report the whole domain as broken instead of
// the one name as unverified.
app.get("/.well-known/nostr.json", ipBucket({ capacity: 60, refillPerSec: 5 }), (req, res) => {
	const name = typeof req.query.name === "string" ? req.query.name : "";
	// no-store: a cached miss outlives the donation that fixes it, and a patron
	// watching their new identity fail to verify has no way to know why.
	res.set("Cache-Control", "no-store");
	res.json({ names: patrons.names(name) });
});

// --- a patron's own nip-05, over http ---------------------------------------------
//
// The same rename !nip05 does, for people who would rather not type a bot command into
// a public channel to change their own identity. patrons.rename is the single
// implementation; both of these are doors onto it, and neither can do anything the
// other cannot.
//
// The lookup is deliberately unauthenticated. /.well-known/nostr.json already serves
// the entire name -> pubkey map to anyone who asks - that is what nip-05 IS - so the
// reverse direction is not a secret this could leak. `renamed_at` is not returned:
// nothing on screen needs it, and when a cooldown does apply the rename below says so
// with the time remaining.
app.get("/api/patron", ipBucket({ capacity: 30, refillPerSec: 2 }), (req, res) => {
	const pubkey = typeof req.query.pubkey === "string" ? req.query.pubkey.trim().toLowerCase() : "";
	res.set("Cache-Control", "no-store"); // see the well-known handler: a cached miss outlives the fix
	if (!/^[0-9a-f]{64}$/.test(pubkey)) {
		res.status(400).json({ ok: false, error: "bad pubkey" });
		return;
	}
	const patron = patrons.patronOf(pubkey);
	res.json({ ok: true, domain: NIP05_DOMAIN, patron: !!patron, name: patron ? patron.name : "" });
});

// Ask for an invoice. The web client's /donate, and the only door to one.
//
// This used to be !donate on the global bot, reachable from any client on the network.
// That was a quiet way to take somebody's money for nothing: a patron identity is
// bound to the PUBKEY that paid for it, and native bitchat mints a fresh burner key
// and throws the old one away - so the identity outlived the only key that could ever
// prove ownership of it, and the buyer had no nsec to import anywhere. The command was
// available exactly where it could not safely be used.
//
// So it moved to a client that has a key you can keep. Authorised by NIP-98 for the
// same reason the rename below is: the request proves its own author, and the pubkey
// that signs it is the one the identity is issued to. That is not just authentication
// here, it is the correctness condition - an invoice attributed to a key its holder
// cannot produce a signature for would be the original bug wearing a different hat.
app.post(
	"/api/patron/invoice",
	// Deliberately tighter than the rename bucket. A rename is trial and error against
	// "taken" and "invalid"; asking for an invoice is not something anybody needs to do
	// repeatedly, and each one can reach a lightning node.
	ipBucket({ capacity: 6, refillPerSec: 1 / 10 }),
	express.json({ limit: "2kb", verify: (req, _res, buf) => (req.rawBody = buf) }),
	async (req, res) => {
		res.set("Cache-Control", "no-store");
		const auth = verifyNip98(req, { body: req.rawBody || Buffer.alloc(0) });
		if (!auth.ok) {
			res.status(401).json({ ok: false, status: "unauthorized", error: auth.error });
			return;
		}
		const name = typeof req.body?.name === "string" ? req.body.name.slice(0, 64) : "";
		const geo = typeof req.body?.geo === "string" ? req.body.geo.slice(0, 32) : "";
		let out;
		try {
			out = await patrons.requestInvoice({ pubkey: auth.pubkey, name, geo });
		} catch (e) {
			console.error("[patrons] http invoice failed:", e.message);
			res.status(503).json({ ok: false, status: "error" });
			return;
		}
		// patrons.requestInvoice's own vocabulary, unchanged, so this door and the
		// sweep that settles the payment cannot drift apart. "already" and "identified"
		// are not failures - they are the answer that you have nothing to buy - so they
		// come back 200 with the status saying which.
		res.json({
			ok: out.status === "created" || out.status === "reused",
			status: out.status,
			domain: NIP05_DOMAIN,
			...(out.invoice ? { invoice: { bolt11: out.invoice.bolt11, amount_sats: out.invoice.amount_sats, expires_at: out.invoice.expires_at } } : {}),
			...(out.patron ? { name: out.patron.name } : out.name ? { name: out.name } : {}),
		});
	},
);

// The write side. Authorised by NIP-98 rather than by a session, so this endpoint holds
// no state about who anyone is: the request proves its own author, exactly the way a
// chat event proves the author of a !nip05.
//
// `express.json`'s verify hook keeps the raw bytes, because the signature covers a hash
// of the body and re-serialising the parsed object would hash something subtly
// different from what was sent.
app.post(
	"/api/patron/nip05",
	// Not the real limit - patrons.rename's per-pubkey cooldown is, and it is the one
	// that decides how often a name may actually change. This exists only so an
	// unauthenticated flood cannot make us verify signatures all day, and each of those
	// costs microseconds, so the ceiling can be generous.
	//
	// Generous on purpose: somebody picking a name will bounce off "taken" and
	// "invalid" several times before one sticks, and every bounce spends a token. A
	// bucket tight enough to catch that turns an ordinary bit of trial and error into a
	// lockout with a confusing message.
	ipBucket({ capacity: 20, refillPerSec: 1 / 3 }),
	express.json({ limit: "4kb", verify: (req, _res, buf) => (req.rawBody = buf) }),
	async (req, res) => {
		res.set("Cache-Control", "no-store");
		const auth = verifyNip98(req, { body: req.rawBody || Buffer.alloc(0) });
		if (!auth.ok) {
			res.status(401).json({ ok: false, status: "unauthorized", error: auth.error });
			return;
		}
		const requested = typeof req.body?.name === "string" ? req.body.name : "";
		if (!requested.trim()) {
			res.status(400).json({ ok: false, status: "invalid" });
			return;
		}
		let out;
		try {
			out = await patrons.rename(auth.pubkey, requested);
		} catch (e) {
			console.error("[patrons] http rename failed:", e.message);
			res.status(503).json({ ok: false, status: "error" });
			return;
		}
		// The status vocabulary is patrons.rename's, unchanged, so the two doors cannot
		// drift apart. Only the http shell differs: `ok` is whether the name is now what
		// was asked for, which "unchanged" also satisfies - asking for the name you
		// already have is not a failure, and reporting it as one would send the reader
		// hunting for a problem that does not exist.
		const settled = out.status === "ok" || out.status === "unchanged";
		res.status(settled ? 200 : 409).json({
			ok: settled,
			status: out.status,
			domain: NIP05_DOMAIN,
			name: out.patron ? out.patron.name : out.name || "",
			previous: out.previous || "",
			...(out.retryAfter ? { retryAfter: out.retryAfter } : {}),
		});
	},
);

// publish a client-signed event: the api fans it out across the relays it
// already has open (so the client doesn't open its own), stores it, and streams
// it back. The client signs locally - we only ever receive a signed event, never
// a key. Re-verified before anything happens to it.
// burst of 12 then ~1 every 2s - matches the client-side sender bucket's
// spirit while leaving room for rebroadcast retries and presence heartbeats
// --- where publishing lives ---------------------------------------------------------
//
// Assist-mode clients send through here, because in that mode they hold no relay
// sockets of their own. It is unauthenticated by necessity - there is no account to
// authenticate - so what stands between it and being an open spam relay is the
// metering, not a credential.
//
// The PATH is movable, and it is worth being precise about what that buys, because it
// is easy to mistake for security. It is not a secret: the client has to know it, the
// client is public, and anyone can read it out of /api/health or the js bundle in
// about ten seconds. A bearer token shipped in the same bundle would be exactly as
// weak, which is why there isn't one - it would look like authentication while being
// the same obscurity wearing a better name.
//
// What it does buy is real anyway: an attacker running a FIXED script is knocking on
// a door that has moved, and moving it again costs one env var and a restart while
// costing them a fresh look at the bundle every time. Against a script nobody is
// watching, that is the whole fight. Against somebody paying attention it buys hours,
// which is what the metering and the proof-of-work are for.
//
// Clients are told the path by /api/health rather than having it compiled in, so
// rotating it needs no deploy, no commit, and leaves the live value out of a public
// repo.

// The live handler. Registered ONLY when publishing is enabled - not merely shadowed
// by the guard above, so when it is off there is no route here at all and no body
// parser attached to anything. Kept whole so the switch is all it takes to restore.
if (PUBLISH_ENABLED)
app.post(PUBLISH_PATH, ipBucket({ capacity: 12, refillPerSec: 0.5 }), express.json({ limit: "32kb" }), (req, res) => {
	// OPEN TO ANY KEY. The whitelist gate that stood here is gone: this route is part of
	// server assist, and assist is offered to whoever loads the page.
	//
	// What actually bounds the cost is below and unchanged, which is why the gate was
	// affordable to remove rather than load-bearing: a per-IP bucket on this route (12
	// burst, one per two seconds), a 32kb body, a signature verified before anything is
	// fanned out, GLUB_PUBLISH_MIN_POW on every chat event, a kind whitelist and a
	// geohash length cap. The list bounded WHO could try; those bound what trying costs.
	//
	// The shape is still checked first, and separately, because a malformed body should
	// be a 400 rather than travelling further in to be refused for a vaguer reason.
	const claimed = typeof req.body?.pubkey === "string" ? req.body.pubkey.toLowerCase() : "";
	if (!/^[0-9a-f]{64}$/.test(claimed)) {
		res.status(400).json({ ok: false, error: "invalid event" });
		return;
	}
	const relays = aggregator.publish(req.body);
	// Throttled is not malformed, and answering 400 for it would tell a real client
	// its event was bad and tell a script nothing it did not already know. 429 is the
	// one a client can act on by waiting.
	if (relays === -2) {
		res.status(429).json({ ok: false, error: "rate limited" });
		return;
	}
	// Named, not lumped in with "invalid event": a client that can mine can act on
	// this, and an operator reading logs during an incident wants the two apart.
	if (relays === -3) {
		res.status(400).json({ ok: false, error: "proof of work required" });
		return;
	}
	if (relays < 0) {
		res.status(400).json({ ok: false, error: "invalid event" });
		return;
	}
	res.json({ ok: true, relays });
});

// The door that moved, left in place on purpose rather than deleted.
//
// Deleted, it would 404 through the normal express miss - which is fine, but tells us
// nothing. Here it is counted, so /api/health answers the question that actually
// matters during an incident: is the script still hammering the old path, or has it
// read the bundle and followed us? The first is the quiet we hoped for; the second is
// the signal to stop relying on this and lean on the metering.
//
// Deliberately the cheapest handler in the file: no body parser, no bucket map, no
// json serialization. Whatever it costs to refuse, we pay it per attempt.
if (PUBLISH_MOVED) {
	app.post("/api/publish", (req, res) => {
		decoy.hits++;
		res.status(404).end();
	});
}

// translate a message into the viewer's ui language via the configured provider
// (see translate.mjs). the client sends the text (not an event id) so it can
// translate anything on screen - others' messages, replies, even DMs. 503 when
// no provider key is set, so the client can hide the action gracefully.
// Only used by readers who switched "on-device translation" off; everyone else
// translates in the browser and never calls this.
// translation spends a metered provider budget: burst of 5, then ~4/minute
app.post("/api/translate", ipBucket({ capacity: 5, refillPerSec: 1 / 15 }), express.json({ limit: "16kb" }), async (req, res) => {
	const text = String(req.body?.text || "").trim();
	const target = String(req.body?.target || "en");
	if (!text) {
		res.status(400).json({ ok: false, error: "empty" });
		return;
	}
	if (!translateConfigured()) {
		res.status(503).json({ ok: false, error: "not configured" });
		return;
	}
	try {
		// The caller says whether this may be remembered. Only an explicit `false`
		// opts out, so a client that doesn't know about the flag keeps the old
		// behaviour - and the one caller that DOES send it (dm translation) is
		// asking for its content not to be held here.
		const out = await translateText(text, target, { cacheable: req.body?.cache !== false });
		// `cached` is reported so the saving is observable rather than a claim
		res.json({ ok: true, text: out.text, detected: out.detected, cached: !!out.cached });
	} catch {
		res.status(502).json({ ok: false, error: "translate failed" });
	}
});

// reverse-geocode a geohash channel to a place name, precision-scoped to the
// geohash length (see geocode.mjs). heavily cached; the light per-IP bucket is
// really just a courtesy cap since cached hits don't hit the provider.
app.get("/api/geocode", ipBucket({ capacity: 20, refillPerSec: 1 }), async (req, res) => {
	const geo = String(req.query.geo || "");
	if (!geo || !/^[0-9a-z]{1,12}$/i.test(geo)) {
		res.status(400).json({ ok: false, error: "bad geohash" });
		return;
	}
	const place = await geocode(geo);
	res.set("Cache-Control", "public, max-age=86400");
	res.json({ ok: true, place });
});

// unfurl a link into an OpenGraph card. Rate-limited harder than geocode because
// every miss is an outbound fetch to a stranger's server, not a lookup in a table -
// and see preview.mjs for why that fetch is fenced in as carefully as it is.
//
// The burst allows one whole message's worth of links (the client caps a message at
// 10 cards) plus room to scroll past a few more. It was 10/0.5, sized for the days
// when only the FIRST link in a message was unfurled - a single !news, which posts
// eight headlines, would have spent the entire budget and 429'd the rest of the
// screen. The refill is what actually bounds sustained outbound traffic; the
// capacity only decides how much of a screenful resolves at once, and the 6h cache
// in preview.mjs means a re-read of the same links costs no fetches at all.
app.get("/api/preview", ipBucket({ capacity: 30, refillPerSec: 1.5 }), async (req, res) => {
	const url = String(req.query.url || "");
	if (!url || url.length > 2048 || !/^https?:\/\//i.test(url)) {
		res.status(400).json({ ok: false, error: "bad url" });
		return;
	}
	try {
		const data = await fetchPreview(url);
		res.set("Cache-Control", "public, max-age=21600");
		res.json({ ok: true, preview: data });
	} catch (err) {
		// 404, not 5xx: "this link has no card" is a complete answer to a valid
		// question, and the client caches it rather than asking again forever. 5xx is
		// reserved for our own trouble, which IS worth retrying.
		//
		// Deliberately vague about the reason - distinguishing "no such host" from
		// "that host is on my private network" would turn this into a scanner.
		res.status(404).json({ ok: false, error: "no preview" });
	}
});

// --- who the bot is, right now ----------------------------------------------------
//
// The name it is answering to, and the keys it has worn lately. Together these are what
// lets a client tell our bot from somebody wearing its name: anything using that name
// from a key not on this list is not us. See botkeys.mjs for why the roster exists and
// why it is pruned.
//
// THE NAME COMES FROM THE RUNNING BOT, not from GLUB_BOT_NAME. `!name` renames it for
// the life of the process, and a route that answered with the environment variable
// would tell every client to police a name the bot had stopped using - marking the real
// bot as an impostor and letting the actual impersonation through, which is both
// failures at once.
//
// Public and unauthenticated, like /api/health beside it: a roster of public keys and
// the display name they post under is not a secret. It is exactly what is already on
// every message the bot sends.
app.get("/api/botkeys", ipBucket({ capacity: 30, refillPerSec: 2 }), (req, res) => {
	const { name } = bot.stats();
	// Briefly cacheable rather than no-store. A rotation makes this answer stale, and a
	// stale answer's only effect is that a client does not yet recognise the newest key
	// - so it under-marks for a minute, which is the direction to be wrong in. The
	// alternative, no caching at all, puts every client on the origin every refresh.
	res.set("Cache-Control", "public, max-age=60");
	res.json({ ok: true, name, keys: botKeys.list(), ...botKeys.stats() });
});

// live presences for a channel (kind-20001 heartbeats the api has seen recently).
// The client merges this with its own talking list to show who's lurking. Requires
// `?geo=` - presence is meaningless without a channel.
app.get("/api/presence", (req, res) => {
	const geo = typeof req.query.geo === "string" ? req.query.geo : "";
	res.json({ users: geo && !feedMode.isDropped(geo) ? aggregator.presenceFor(geo) : [] });
});

// a pubkey's nostr profile metadata (kind 0), fetched from profile relays and
// cached. the raw picture url stays server-side (the browser fetches the image
// via /api/avatar so its IP never reaches the image host); we only report whether
// an avatar exists. null when no profile is found.
app.get("/api/profile", async (req, res) => {
	const pubkey = String(req.query.pubkey || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(pubkey)) {
		res.status(400).json({ error: "bad pubkey" });
		return;
	}
	const force = req.query.force === "1";
	const profile = await profiles.get(pubkey, { force });
	res.set("Cache-Control", force ? "no-store" : "public, max-age=60");
	res.json({
		profile: profile
			? {
					name: profile.name,
					about: profile.about,
					nip05: profile.nip05,
					website: profile.website,
					lud16: profile.lud16,
					hasAvatar: !!profile.picture,
					hasBanner: !!profile.banner,
					updated: profile.updated, // revision token; the client appends it to image urls to bust stale avatars/banners
			  }
			: null,
	});
});

// proxy a profile image (avatar or banner) by pubkey (privacy: keeps the
// viewer's IP off the image host). The url is looked up server-side from the
// cached profile and SSRF-guarded; the raw url never reaches the client.
async function serveProfileImage(req, res, field) {
	const pubkey = String(req.query.pubkey || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(pubkey)) {
		res.status(400).end();
		return;
	}
	const profile = await profiles.get(pubkey);
	if (!profile || !profile[field]) {
		res.status(404).end();
		return;
	}
	await proxyAvatar(profile[field], res);
}

app.get("/api/avatar", (req, res) => serveProfileImage(req, res, "picture"));
app.get("/api/banner", (req, res) => serveProfileImage(req, res, "banner"));

// --- operator-only endpoints -------------------------------------------------
// Gated on the rotating admin code, which is the same credential !auth redeems and
// carries the same claim: you can read this server's terminal. Nothing here is ever
// reachable from a browser on another origin: the CORS header is dropped and the
// code travels in a header, so a cross-origin read fails preflight before it is
// ever sent.
// --- the censor list ------------------------------------------------------------------
//
// The vendored list lives in public/js/censor.js and is not edited at runtime. This
// file holds the ADDITIONS /censor makes, kept apart for two reasons: the vendored one
// is a file we took wholesale and want to be able to re-take, and a json array is a
// thing a program can append to safely where a js source file is string surgery.
//
// It is served statically like any other asset, so a client picks it up on load. That
// is the whole distribution model, and it is deliberately not more than that: a term
// added now reaches a session that starts later. Everyone already connected keeps the
// list they booted with until they reload, which the operator asking for this knew and
// accepted - a filter that has to be live is a different feature with a different cost.
const CENSOR_EXTRA = process.env.CENSOR_EXTRA || path.join(__dirname, "..", "public", "data", "censor-extra.json");

function readCensorExtra() {
	try {
		const raw = JSON.parse(readFileSync(CENSOR_EXTRA, "utf8"));
		return Array.isArray(raw) ? raw.filter((w) => typeof w === "string") : [];
	} catch {
		return []; // absent or malformed: the vendored list still stands on its own
	}
}

// this process gets the additions too - echo.mjs filters with the same matcher.
// `derive` because these are the operator's own terms: somebody who wrote "f*u.ck"
// means the word, not that arrangement of asterisks. The vendored list is not derived
// from - see addWords for why.
addWords(readCensorExtra(), { derive: true });

const adminBucket = ipBucket({ capacity: 20, refillPerSec: 0.2 });

function adminCodeOk(req) {
	const given = String(
		req.get("x-admin-code") || (req.get("authorization") || "").replace(/^Bearer\s+/i, "") || "",
	)
		.trim()
		.toUpperCase();
	const want = admin.code;
	// equal lengths first: timingSafeEqual throws on a mismatch, and the length of a
	// fixed-format code is not the secret
	if (given.length !== want.length) return false;
	return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want));
}

// The vault, for an operator: balance, sweep, reconcile. Behind the rotating code,
// which means terminal access, because it is both an answer nobody but the operator
// should have and a verb that moves money.
// Add a term to the censor list. Admin only, and additions only.
//
// No listing and no removal, on purpose: both are a text editor's job on a file the
// operator already has, and offering them here would mean an endpoint that can empty
// the filter. Append is the one operation worth having in the moment - somebody is
// saying something now - and it is the one that cannot do damage if it goes wrong.
//
// Authorised by NIP-98 against the admin allow-list rather than by the terminal-only
// code the vault route uses: this is reached from the web client by a person who is
// already an admin there, and the signature proves the key without asking them to go
// and find a code.
app.post(
	"/api/censor",
	adminBucket,
	express.json({ limit: "2kb", verify: (req, _res, buf) => (req.rawBody = buf) }),
	(req, res) => {
		res.set("Cache-Control", "no-store");
		const auth = verifyNip98(req, { body: req.rawBody || Buffer.alloc(0) });
		if (!auth.ok) {
			res.status(401).json({ ok: false, status: "unauthorized" });
			return;
		}
		if (!admin.isAdmin(auth.pubkey)) {
			console.log(`[censor] denied from ${auth.pubkey}`);
			// The key we JUDGED comes back with the refusal. "You are not an admin" is a
			// true statement that answers the wrong question when two keys are involved:
			// somebody who redeemed !auth from a different client, or against a second
			// bot process with its own allow-list, reads it as the allow-list being
			// broken rather than as a key mismatch. Echoing it reveals nothing - the
			// caller signed the request with it - and turns "why won't it let me in"
			// into a comparison anyone can make.
			// The key we judged AND how big the list we judged it against is. Those two
			// numbers separate the only two things this can be, without anyone leaving
			// the chat window: a list with nothing in it means the api is not reading
			// the file that was edited (wrong path, wrong checkout, never restarted);
			// a list with entries means the key is simply not one of them. A count
			// gives that away and leaks nothing - not the path, not who is on it.
			const who = admin.stats();
			res.status(403).json({
				ok: false,
				status: "forbidden",
				pubkey: auth.pubkey,
				authorized: who.authorized + who.permanent,
			});
			return;
		}
		// `exact` comes from a quoted /censor argument and means the term is a phrase
		// whose whitespace is part of it. Tidying it here would undo the quoting at the
		// last hop, and the file - which is what every client reads on its next load -
		// would hold the tidied version rather than the one that was asked for.
		const exact = req.body?.exact === true;
		const raw = String(req.body?.term || "");
		const term = (exact ? raw : raw.trim().replace(/\s+/g, " ")).toLowerCase().slice(0, 64);
		// nothing but whitespace matches every message that has a space in it, which is
		// every message; the way back would be editing this file by hand
		if (!term.trim()) {
			res.status(400).json({ ok: false, status: "empty" });
			return;
		}
		// Re-read before writing rather than trusting what we loaded at boot. The file
		// is one an operator edits by hand - that is the stated way to remove things -
		// so the copy in memory can be older than the one on disk, and writing from it
		// would silently undo an edit made since.
		const current = readCensorExtra();
		// compared as stored, not as trimmed: " - " and "-" are different terms now, and
		// collapsing them here would refuse the phrase as a duplicate of the word
		if (current.some((w) => String(w).toLowerCase() === term)) {
			res.json({ ok: true, status: "known", term, count: censorWordCount() });
			return;
		}
		const next = [...current, term];
		try {
			writeFileSync(CENSOR_EXTRA, JSON.stringify(next, null, "\t") + "\n");
		} catch (e) {
			console.error("[censor] write failed:", e.message);
			res.status(503).json({ ok: false, status: "error" });
			return;
		}
		addWords([term], { derive: true }); // live in THIS process immediately; everyone else on next load
		console.log(`[censor] +${JSON.stringify(term)} by ${auth.pubkey.slice(0, 8)} (${next.length} added terms)`);
		res.json({ ok: true, status: "added", term, count: censorWordCount() });
	},
);

// --- the relay blocklist -----------------------------------------------------------
//
// Relays this deployment will not read from. A STATIC FILE, the same distribution
// model the censor additions and the whitelist already use: written here, served from
// /data/relay-blacklist.json, picked up by whoever loads next - which means it reaches
// clients with server assist switched OFF too, and those are precisely the clients
// holding their own fifty sockets and most exposed to a relay that accepts anything.
//
// Removal EXISTS here, unlike /api/censor, and the difference is not an oversight.
// A censored word costs nothing if it stays: the way back is a text editor on a file
// nobody is in a hurry about. A blocked relay costs REACH for as long as it is listed -
// every message that only lived there is one this instance now cannot see - so the way
// back has to be reachable by the person who typed the block, in the moment they
// realise they were wrong about it, without shell access to the box.
//
// AND EVERY BLOCK EXPIRES, after RELAY_BLACKLIST_TTL_DAYS (7 by default). A block is a
// response to something arriving NOW - a flood, a relay accepting anything - and the
// cost above is paid for as long as it stands, long after anybody remembers why it was
// typed. Re-blocking a relay that is still a problem is one command; a forgotten block
// is lost reach nobody is looking for.
//
// The file keeps the shape clients already read - { relays: [...] } - and adds
// `added`, key -> the ms it was blocked. Clients never see an expired entry: the file
// is rewritten without them (see sweepRelayBlacklist), so nothing changes client-side.
// An entry with no stamp - hand-edited in, or written before this existed - is stamped
// the first time it is read, so it gets its full seven days rather than expiring on
// the spot.
const RELAY_BLACKLIST_FILE =
	process.env.RELAY_BLACKLIST_FILE || path.join(__dirname, "..", "public", "data", "relay-blacklist.json");
const RELAY_BLACKLIST_MAX = Number(process.env.RELAY_BLACKLIST_MAX) || 500;
const RELAY_BLACKLIST_TTL_MS = (Number(process.env.RELAY_BLACKLIST_TTL_DAYS) || 7) * 24 * 3600_000;
const RELAY_BLACKLIST_SWEEP_MS = 60 * 60_000;

// -> { relays: [key...], added: Map(key -> ms), expired: [key...], stamped: bool }
function readRelayBlacklistFile(nowMs = Date.now()) {
	let raw = null;
	try {
		raw = JSON.parse(readFileSync(RELAY_BLACKLIST_FILE, "utf8"));
	} catch {
		// absent or malformed: block nothing, which is the safe direction
	}
	const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.relays) ? raw.relays : [];
	const stamps = raw && raw.added && typeof raw.added === "object" && !Array.isArray(raw.added) ? raw.added : {};
	const relays = [];
	const added = new Map();
	const expired = [];
	let stamped = false;
	for (const r of list) {
		if (typeof r !== "string") continue;
		let at = Number(stamps[r]);
		if (!Number.isFinite(at) || at <= 0 || at > nowMs) {
			at = nowMs;
			stamped = true;
		}
		if (nowMs - at >= RELAY_BLACKLIST_TTL_MS) {
			expired.push(r);
			continue;
		}
		relays.push(r);
		added.set(r, at);
	}
	return { relays, added, expired, stamped };
}

function readRelayBlacklist() {
	return readRelayBlacklistFile().relays;
}

// Drop what has expired, from the file and from this process, and dial those relays
// again. Run at boot and hourly; also the reason an add or remove never sees a stale
// entry, since both read through readRelayBlacklistFile.
function sweepRelayBlacklist() {
	const { relays, added, expired, stamped } = readRelayBlacklistFile();
	if (expired.length || stamped) {
		try {
			persistRelayBlacklist(relays, added);
		} catch (e) {
			console.error("[relayblacklist] sweep write failed:", e.message);
		}
	}
	setBlockedRelays(relays);
	if (expired.length) {
		console.log(`[relayblacklist] expired ${expired.join(", ")} (${relays.length} still blocked)`);
		aggregator?.refreshRelays();
	}
}

function persistRelayBlacklist(relays, added) {
	const stamps = {};
	for (const r of relays) stamps[r] = added.get(r) || Date.now();
	writeFileSync(RELAY_BLACKLIST_FILE, JSON.stringify({ relays, added: stamps }, null, "\t") + "\n");
}

// Load into THIS process at boot. The aggregator reads the same module, so a relay on
// the list is one it never opens a socket to - see loadAndConnect.
setBlockedRelays(readRelayBlacklist());
setTimeout(sweepRelayBlacklist, 0); // after `aggregator` exists, for the reconnect
setInterval(sweepRelayBlacklist, RELAY_BLACKLIST_SWEEP_MS).unref();

app.post(
	"/api/relayblacklist",
	adminBucket,
	express.json({ limit: "4kb", verify: (req, _res, buf) => (req.rawBody = buf) }),
	(req, res) => {
		res.set("Cache-Control", "no-store");
		const auth = verifyNip98(req, { body: req.rawBody || Buffer.alloc(0) });
		if (!auth.ok) {
			res.status(401).json({ ok: false, status: "unauthorized" });
			return;
		}
		if (!admin.isAdmin(auth.pubkey)) {
			// the same refusal shape /api/censor and /api/whitelist give, for the same
			// reason: the key we JUDGED plus the size of the list we judged it against
			console.log(`[relayblacklist] denied from ${auth.pubkey}`);
			const who = admin.stats();
			res.status(403).json({ ok: false, status: "forbidden", pubkey: auth.pubkey, authorized: who.authorized + who.permanent });
			return;
		}
		const action = String(req.body?.action || "add").toLowerCase();
		// re-read before every decision rather than trusting what we loaded at boot: the
		// file is one an operator may also edit by hand, and writing from a stale copy
		// would silently undo that edit
		const file = readRelayBlacklistFile();
		const current = file.relays;
		if (action === "list") {
			// when each block lapses, for an operator with curl - nothing in the client
			// asks, but "why is this relay back" should be answerable from outside the box
			const expires = Object.fromEntries(current.map((r) => [r, new Date(file.added.get(r) + RELAY_BLACKLIST_TTL_MS).toISOString()]));
			res.json({ ok: true, status: "list", relays: current, expires, count: current.length, ttlDays: Math.round(RELAY_BLACKLIST_TTL_MS / 86400000) });
			return;
		}
		// everything at once - /unblacklist all. Reconnected the same way a single
		// removal is, through loadAndConnect.
		if (action === "clear") {
			if (!writeRelayBlacklist([], new Map(), res)) return;
			if (current.length) aggregator.refreshRelays();
			console.log(`[relayblacklist] cleared ${current.length} by ${auth.pubkey.slice(0, 8)}`);
			res.json({ ok: true, status: "cleared", cleared: current.length, count: 0 });
			return;
		}
		// Whatever was typed, stored as the KEY it will be matched by - host only, no
		// scheme, no trailing slash, lowercased (see relayKey). Storing the raw spelling
		// would leave a file whose entries do not obviously correspond to what is
		// enforced, and an operator comparing the two would be right to be confused.
		const relay = relayKey(req.body?.relay);
		if (!relay) {
			res.status(400).json({ ok: false, status: "empty" });
			return;
		}
		// The api's own markers are not relays and blocking one would silence either the
		// instance's bot or every assist client. relayKey lets them through unchanged so
		// this can name them rather than quietly accepting a rule that does nothing.
		if (relay.startsWith("api:")) {
			res.status(400).json({ ok: false, status: "notarelay", relay });
			return;
		}
		const has = current.some((r) => relayKey(r) === relay);
		if (action === "remove") {
			if (!has) {
				res.json({ ok: true, status: "absent", relay, count: current.length });
				return;
			}
			const next = current.filter((r) => relayKey(r) !== relay);
			if (!writeRelayBlacklist(next, file.added, res)) return;
			// ...and connect to it again NOW.
			//
			// Through loadAndConnect, which is the same path that brought it in at boot
			// and is documented as safe to call repeatedly - one way in, rather than a
			// second one that could disagree with it. Not awaited: it re-fetches the relay
			// csv, and an admin who typed "unblock" should get their answer back rather
			// than hold the request open for a network fetch that cannot fail usefully.
			//
			// Left to the daily refresh sweep instead, an unblock would take up to a day
			// to mean anything - which for the one operation whose whole purpose is
			// undoing a mistake is no way back at all.
			aggregator.refreshRelays();
			console.log(`[relayblacklist] -${relay} by ${auth.pubkey.slice(0, 8)} (${next.length} blocked)`);
			res.json({ ok: true, status: "removed", relay, count: next.length });
			return;
		}
		if (action !== "add") {
			res.status(400).json({ ok: false, status: "badaction" });
			return;
		}
		if (has) {
			// blocking it again RENEWS it: whoever typed this has just seen it still be a
			// problem, which is exactly the evidence the expiry exists to wait for
			const key = current.find((r) => relayKey(r) === relay);
			file.added.set(key, Date.now());
			if (!writeRelayBlacklist(current, file.added, res)) return;
			res.json({ ok: true, status: "known", relay, count: current.length, renewed: true });
			return;
		}
		if (current.length >= RELAY_BLACKLIST_MAX) {
			res.status(413).json({ ok: false, status: "full", max: RELAY_BLACKLIST_MAX });
			return;
		}
		const next = [...current, relay];
		file.added.set(relay, Date.now());
		if (!writeRelayBlacklist(next, file.added, res)) return;
		// ...and hang up on it now, rather than at the next daily sweep. The whole point
		// of typing this is that something is arriving right now.
		const dropped = aggregator.dropRelay(relay);
		console.log(`[relayblacklist] +${relay} by ${auth.pubkey.slice(0, 8)} (${next.length} blocked, ${dropped} socket(s) closed)`);
		res.json({ ok: true, status: "added", relay, count: next.length, dropped });
	},
);

// one writer, so the file and this process's live set can never be updated apart
function writeRelayBlacklist(next, added, res) {
	try {
		persistRelayBlacklist(next, added);
	} catch (e) {
		console.error("[relayblacklist] write failed:", e.message);
		res.status(503).json({ ok: false, status: "error" });
		return false;
	}
	setBlockedRelays(next);
	return true;
}

// --- the deployment's default whitelist -------------------------------------------
//
// A focused channel shows a whitelist and nothing else (see nostr/whitelist.js in the
// client). That would leave a new reader's first channel empty, so the instance
// publishes a starting list, and this is where an admin edits it.
//
// A STATIC FILE, exactly like the censor additions this is modelled on: written here,
// served from /data/whitelist.json, picked up by whoever loads next. The consequence
// worth knowing is that it reaches clients with server assist switched off too - the
// same way the censor list and the nip-05 registry already do - because it is a file on
// the origin rather than an api call.
//
// It is a DEFAULT, never an override: a reader's own list wins in both directions, so
// nothing here can force somebody into a channel that its owner has removed them from.
// That asymmetry is the client's, and it is the reason this can be an ordinary list
// with no notion of who is allowed to disagree with it.
const WHITELIST_FILE = process.env.WHITELIST_FILE || path.join(__dirname, "..", "public", "data", "whitelist.json");
const WHITELIST_MAX = Number(process.env.WHITELIST_MAX) || 5000;
// ...and how many one request may add. A bulk grant is the one shape of call here that
// can vouch for a crowd on a typo, so it is bounded well below the list's own cap - a
// sample is a roomful, not a database.
const WHITELIST_BULK_MAX = Number(process.env.WHITELIST_BULK_MAX) || 250;
// How long a listed key may go unseen before the list forgets it. Thirty days by
// default; see api/whitelist.mjs for what "seen" means and why pruning refuses to run
// on a file it could not read.
const WHITELIST_MAX_AGE_MS = (Number(process.env.WHITELIST_MAX_AGE_DAYS) || 30) * 24 * 3600_000;

const whitelist = createWhitelist({
	file: WHITELIST_FILE,
	maxAgeMs: WHITELIST_MAX_AGE_MS,
	max: WHITELIST_MAX,
	// EVERY ADMIN IS ON IT. The people who curate the instance's list are the first
	// people a new reader of it should hear, and an admin missing from it - or pruned
	// from it for a quiet month - is the deployment not vouching for its own operators.
	pinned: () => [...admin.permanent(), ...admin.authorized()],
});
whitelist.start();

function syncAdminWhitelist() {
	const r = whitelist.ensurePinned();
	if (r.added.length) console.log(`[whitelist] added admin(s) ${r.added.map((k) => k.slice(0, 8)).join(", ")}`);
}
syncAdminWhitelist();
// ...and on a timer, for the admin file edited by hand: nothing else notices that until
// somebody's admin status is next asked about
setInterval(() => {
	admin.refresh();
	syncAdminWhitelist();
}, 60_000).unref();


// One key on or off the instance whitelist, for the bot's admin commands: the "add" and
// "remove" verbs of the route below, with the same rules - the stamps beside the keys
// carried through the write, an added key stamped now, the cap, and an admin never
// taken off (they would be pinned straight back). Returns { status, count }.
function editWhitelist(action, pubkey, by = "") {
	const pk = String(pubkey || "").trim().toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(pk)) return { status: "badkey" };
	const snap = whitelist.snapshot();
	const current = snap.keys;
	let next;
	if (action === "add") {
		if (current.includes(pk)) return { status: "known", count: current.length };
		if (current.length >= WHITELIST_MAX) return { status: "full", count: current.length };
		next = [...current, pk];
		snap.seen.set(pk, Math.floor(Date.now() / 1000));
	} else if (action === "remove") {
		if (!current.includes(pk)) return { status: "absent", count: current.length };
		if (whitelist.isPinned(pk)) return { status: "admin", count: current.length };
		next = current.filter((k) => k !== pk);
	} else return { status: "badaction" };
	try {
		whitelist.write(next, snap.seen);
	} catch (e) {
		console.error("[whitelist] write failed:", e.message);
		return { status: "error" };
	}
	console.log(`[whitelist] ${action} ${pk.slice(0, 8)} by ${String(by).slice(0, 8)} via the bot (${next.length} keys)`);
	return { status: action === "add" ? "added" : "removed", count: next.length };
}

app.post(
	"/api/whitelist",
	adminBucket,
	// 32kb, not 4: "addmany" carries up to WHITELIST_BULK_MAX keys at 66 bytes of json
	// each, so the old limit rejected a full sample as a malformed body - which reads
	// from the client as the whole feature being broken rather than as one number.
	express.json({ limit: "32kb", verify: (req, _res, buf) => (req.rawBody = buf) }),
	(req, res) => {
		res.set("Cache-Control", "no-store");
		const auth = verifyNip98(req, { body: req.rawBody || Buffer.alloc(0) });
		if (!auth.ok) {
			res.status(401).json({ ok: false, status: "unauthorized" });
			return;
		}
		if (!admin.isAdmin(auth.pubkey)) {
			// the same refusal shape /api/censor gives, and for the same reason: the key
			// we JUDGED plus how big the list we judged it against, which is what tells
			// "wrong key" apart from "the api is not reading the file that was edited"
			console.log(`[whitelist] denied from ${auth.pubkey}`);
			const who = admin.stats();
			res.status(403).json({ ok: false, status: "forbidden", pubkey: auth.pubkey, authorized: who.authorized + who.permanent });
			return;
		}
		const action = String(req.body?.action || "").toLowerCase();
		const pubkey = String(req.body?.pubkey || "").trim().toLowerCase();
		// re-read: the file is one an operator may edit by hand, and the stamps beside the
		// keys have to be carried through this write rather than rebuilt from nothing
		const snap = whitelist.snapshot();
		const current = snap.keys;
		if (action === "list") {
			// the stamps come with it. Nothing in the client asks for this - the list
			// verb has no button - but it is the one place the last-seen data is
			// readable from outside the box, and an operator with curl is exactly who
			// wants it.
			res.json({
				ok: true,
				status: "list",
				keys: current,
				seen: Object.fromEntries(snap.seen),
				count: current.length,
				maxAgeDays: Math.round(WHITELIST_MAX_AGE_MS / 86400000),
			});
			return;
		}
		// MANY AT ONCE, which is its own verb rather than the client looping on "add".
		// A loop would be one nip-98 signature and one read-modify-write of the file per
		// key, through a rate limiter built for occasional admin calls - so a sample of
		// forty people would be forty signed requests, most of them throttled, and a file
		// rewritten forty times. One request, one write, and the whole set lands or none
		// of it does.
		if (action === "addmany") {
			const raw = Array.isArray(req.body?.pubkeys) ? req.body.pubkeys : null;
			if (!raw) {
				res.status(400).json({ ok: false, status: "badaction" });
				return;
			}
			if (raw.length > WHITELIST_BULK_MAX) {
				res.status(413).json({ ok: false, status: "toomany", max: WHITELIST_BULK_MAX, got: raw.length });
				return;
			}
			const want = [];
			for (const k of raw) {
				const pk = String(k || "").trim().toLowerCase();
				// junk is DROPPED rather than failing the batch. The caller is sampling a
				// live buffer, and one unparseable key should not cost the other thirty
				// nine - the count that comes back says how many actually landed.
				if (/^[0-9a-f]{64}$/.test(pk) && !want.includes(pk) && !current.includes(pk)) want.push(pk);
			}
			const room = Math.max(0, WHITELIST_MAX - current.length);
			const added = want.slice(0, room);
			if (!added.length) {
				res.json({ ok: true, status: "addedmany", added: 0, known: raw.length, count: current.length, full: room === 0 });
				return;
			}
			const at = Math.floor(Date.now() / 1000);
			for (const pk of added) snap.seen.set(pk, at); // vouched for now, so seen now
			try {
				whitelist.write([...current, ...added], snap.seen);
			} catch (e) {
				console.error("[whitelist] bulk write failed:", e.message);
				res.status(503).json({ ok: false, status: "error" });
				return;
			}
			console.log(`[whitelist] +${added.length} by ${auth.pubkey.slice(0, 8)} (${current.length + added.length} keys)`);
			res.json({
				ok: true,
				status: "addedmany",
				added: added.length,
				skipped: raw.length - added.length,
				count: current.length + added.length,
				full: added.length < want.length,
			});
			return;
		}
		if (!/^[0-9a-f]{64}$/.test(pubkey)) {
			res.status(400).json({ ok: false, status: "badkey" });
			return;
		}
		let next;
		if (action === "add") {
			if (current.includes(pubkey)) {
				res.json({ ok: true, status: "known", pubkey, count: current.length });
				return;
			}
			if (current.length >= WHITELIST_MAX) {
				res.status(409).json({ ok: false, status: "full", count: current.length });
				return;
			}
			next = [...current, pubkey];
		} else if (action === "remove") {
			if (!current.includes(pubkey)) {
				res.json({ ok: true, status: "absent", pubkey, count: current.length });
				return;
			}
			// an admin cannot be taken off: they would be put straight back on, and a
			// "removed" that undoes itself a minute later is worse than a refusal
			if (whitelist.isPinned(pubkey)) {
				res.status(409).json({ ok: false, status: "admin", pubkey, count: current.length });
				return;
			}
			next = current.filter((k) => k !== pubkey);
		} else {
			res.status(400).json({ ok: false, status: "badaction" });
			return;
		}
		try {
			// Through the module, so the last-seen stamps beside the keys survive the
			// write - a plain `{ keys: next }` here would drop every one of them and
			// hand the whole list a fresh thirty days on the next flush.
			//
			// An ADDED key is stamped now rather than left bare. It has never been seen,
			// and the prune reads an unstamped key as "no evidence either way"; starting
			// its window at the moment an admin vouched for it is the only reading that
			// does not delete somebody before they have said a word.
			const seen = snap.seen;
			if (action === "add") seen.set(pubkey, Math.floor(Date.now() / 1000));
			whitelist.write(next, seen);
		} catch (e) {
			console.error("[whitelist] write failed:", e.message);
			res.status(503).json({ ok: false, status: "error" });
			return;
		}
		console.log(`[whitelist] ${action} ${pubkey.slice(0, 12)} by ${auth.pubkey.slice(0, 8)} (${next.length} keys)`);
		res.json({ ok: true, status: action === "add" ? "added" : "removed", pubkey, count: next.length });
	},
);

// "Am I an admin?", asked by a signed key about ITSELF.
//
// The client needs this for one reason: /help. An admin's list has different members to
// everybody else's - the gated commands are hidden from a stranger and marked with a "*"
// for an admin, exactly as the bot's !help does it - and the client cannot draw that
// list without knowing which reader it is drawing it for. Nothing else on this side
// changes: every gated route still checks admin.isAdmin for itself, and this answer is a
// hint about what to DRAW, never a grant.
//
// It is an oracle only about the caller. NIP-98 means you have signed with the key you
// are asking about, so this tells nobody anything they could not already learn by
// POSTing to /api/censor and reading the refusal - it just says so without the write.
//
// A bad signature is 401 rather than `admin: false`, and those are genuinely different:
// "we could not tell who you are" is a problem the reader can fix (a clock, a stale
// tab), and answering it as a plain "no" would send them looking in the wrong place.
app.get("/api/admin/whoami", adminBucket, (req, res) => {
	res.set("Cache-Control", "no-store");
	const auth = verifyNip98(req);
	if (!auth.ok) {
		res.status(401).json({ ok: false, status: "unauthorized", error: auth.error });
		return;
	}
	res.json({ ok: true, pubkey: auth.pubkey, admin: admin.isAdmin(auth.pubkey) });
});

app.post("/api/admin/vault", adminBucket, express.json({ limit: "8kb" }), async (req, res) => {
	res.removeHeader("Access-Control-Allow-Origin");
	res.set("Cache-Control", "no-store");
	if (!adminCodeOk(req)) {
		console.log(`[vault] denied vault request from ${req.ip}`);
		res.status(401).json({ ok: false, error: "admin code required" });
		return;
	}
	if (!patronBackend?.sweepToPayout) {
		res.status(503).json({ ok: false, error: "no cashu vault on this instance" });
		return;
	}
	const action = String(req.body?.action || "balance").toLowerCase();
	try {
		if (action === "balance") {
			res.json({
				ok: true,
				sats: patronBackend.balanceSats?.() ?? 0,
				proofs: patronBackend.proofCount?.() ?? 0,
				uncollected: patrons.stats().uncollected,
				...(patronBackend.stats ? patronBackend.stats() : {}),
			});
			return;
		}
		if (action === "reconcile") {
			res.json({ ok: true, ...(await patronBackend.reconcile()) });
			return;
		}
		if (action === "sweep") {
			// checked here rather than left to the melt: resolving a payout for a zero
			// balance fails deep inside lnurl with "amount must be positive", which is a
			// true statement about the wrong thing
			if (!patronBackend.balanceSats()) {
				res.json({ ok: true, status: "empty" });
				return;
			}
			// a lightning address always contains "@" and a bolt11 never does, so that is
			// the test. Telling them apart by LENGTH would work until someone pasted a
			// short invoice, and then it would try to resolve it as a domain.
			const target = String(req.body?.to || "").trim();
			const out = !target
				? await patronBackend.sweepToPayout()
				: target.includes("@")
					? await patronBackend.sweepToAddress(target)
					: await patronBackend.meltTo(target);
			res.json({ ok: true, ...(out || { status: "failed" }) });
			return;
		}
		res.status(400).json({ ok: false, error: "action must be balance, sweep or reconcile" });
	} catch (e) {
		console.error(`[vault] ${action} failed:`, e.message);
		res.status(500).json({ ok: false, error: e.message });
	}
});

// newest-first history, optionally scoped to a geohash and paged with `before`.
app.get("/api/history", (req, res) => {
	const geo = typeof req.query.geo === "string" ? req.query.geo : "";
	const before = Number(req.query.before);
	const limit = Number(req.query.limit);
	// a channel dropped as the flood is empty, including what was stored before it was
	if (geo && feedMode.isDropped(geo)) return res.json({ events: [] });
	let events = store.history({
		geo,
		before: Number.isFinite(before) ? before : 0,
		limit: Number.isFinite(limit) ? limit : DEFAULT_LIMIT,
	});
	if (!geo) events = events.filter((ev) => !feedMode.isDropped(channelKeyOf(ev)));
	res.json({ events });
});

// The side channel's catch-up buffer (reactions and friends). These events are
// ephemeral - relays keep nothing - so without this a client that was not
// connected when one went past never learns of it, and somebody opening the app
// on a second device sees messages with no reactions on them.
//
// Exact geohash, not a prefix: they are addressed to the channel their message
// is in, and a neighbouring cell's reactions are not ours to merge.
app.get("/api/side", ipBucket({ capacity: 30, refillPerSec: 2 }), (req, res) => {
	// no geo = every channel, matching /api/history. The global view shows the
	// whole network's messages, so it needs the whole network's reactions or it
	// shows every one of them bare.
	const geo = String(req.query.geo || "").toLowerCase();
	if (geo && !/^[0-9a-z]{1,12}$/.test(geo)) {
		res.status(400).json({ ok: false, error: "bad geohash" });
		return;
	}
	const limit = Number(req.query.limit);
	res.set("Cache-Control", "no-store"); // a stale reaction list is worse than none
	if (geo && feedMode.isDropped(geo)) return res.json({ ok: true, events: [] });
	const side = store.sideByGeo(geo, { limit: Number.isFinite(limit) ? limit : 500 });
	res.json({ ok: true, events: geo ? side : side.filter((ev) => !feedMode.isDropped(getGeohash(ev))) });
});

// location notes for a channel + everything nested under it. `?geo=` is a geohash
// PREFIX: the server keeps a persistent cache of kind-1 geohash notes and answers
// with every cached note whose geohash starts with it (newest first, unexpired) -
// the prefix match relays can't do. This is the server-assist path for notes; the
// client re-verifies each returned event's signature.
// /history: everything this server holds by one key, newest first, a page at a time
// (?before=<unix seconds> for the next). Public data - all of it was read off public
// relays - but a scan per call, so rate limited like the other per-request queries.
app.get("/api/history", ipBucket({ capacity: 12, refillPerSec: 0.5 }), (req, res) => {
	const pubkey = String(req.query.pubkey || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(pubkey)) {
		res.status(400).json({ ok: false, error: "invalid pubkey" });
		return;
	}
	const before = Number(req.query.before) || 0;
	const limit = Number(req.query.limit) || 200;
	try {
		res.json({ ok: true, events: store.byAuthor({ pubkey, before, limit }) });
	} catch (e) {
		console.error("[history] query failed:", e.message);
		res.status(503).json({ ok: false, events: [] });
	}
});

app.get("/api/notes", ipBucket({ capacity: 20, refillPerSec: 1 }), (req, res) => {
	const geo = String(req.query.geo || "").toLowerCase();
	if (!/^[0-9a-z]{1,32}$/.test(geo)) {
		res.status(400).json({ ok: false, error: "invalid geohash" });
		return;
	}
	const limit = Number(req.query.limit);
	const notes = store.notesByPrefix(geo, Number.isFinite(limit) ? limit : DEFAULT_LIMIT);
	res.json({ notes });
});

// The busy switch's verdict, for anyone who asks - and in particular for the static
// server, which writes it into the html so the page is right from its first frame.
app.get("/api/feedmode", ipBucket({ capacity: 30, refillPerSec: 2 }), (req, res) => {
	res.set("Cache-Control", "no-store");
	res.json(feedMode.state());
});

// live event stream (SSE). A client with server-assist on listens here for new
// events instead of opening its own relay read-subscriptions. `?geo=` scopes the
// stream to one channel so a focused view doesn't receive every channel's chatter.
app.get("/api/stream", (req, res) => {
	res.set({
		"Content-Type": "text/event-stream",
		"Cache-Control": "no-cache",
		Connection: "keep-alive",
		"X-Accel-Buffering": "no", // tell nginx not to buffer the stream
	});
	res.flushHeaders();

	const geo = typeof req.query.geo === "string" && req.query.geo ? req.query.geo : "";
	const sub = { res, geo };
	subscribers.add(sub);
	res.write(": connected\n\n");
	// where the global feed stands, before anything else arrives
	res.write(feedModeLine());

	// A named event, not a ": ping" comment: a comment keeps a proxy awake but is
	// invisible to the page, and the page needs to SEE the heartbeat to notice a stream
	// that has silently died (a phone's half-open connection still reports OPEN).
	// Clients that do not listen for "ping" never see it - onmessage only gets "message".
	const heartbeat = setInterval(() => res.write("event: ping\ndata: 1\n\n"), HEARTBEAT_MS);
	req.on("close", () => {
		clearInterval(heartbeat);
		subscribers.delete(sub);
	});
});

app.listen(PORT, () => {
	// From here a fault is survivable rather than fatal - see recordFault. Set in the
	// callback and not beside it: the flag has to mean "the socket is actually bound",
	// or a port already in use would be caught and shrugged off instead of exiting.
	faults.markListening();
	console.log(`glub-chat api on http://localhost:${PORT} (db: ${DB_PATH})`);
});

aggregator.start();

// --- the meshtastic bridge, one way: mesh -> geohash channels (see meshbridge.mjs) ---
// PAUSED, indefinitely: nothing connects to the broker and no ".mesh" line is posted.
// The bridge itself is untouched - flip MESH_BRIDGE_PAUSED back to false and it runs
// as before (ON by default then, with GLUB_MESH_BRIDGE=0 still turning it off). The
// defaults read the public broker's default channels.
const MESH_BRIDGE_PAUSED = true;
var meshBridge = null;
if (!MESH_BRIDGE_PAUSED && process.env.GLUB_MESH_BRIDGE !== "0") {
	const list = (v, d) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : d);
	meshBridge = createMeshBridge({
		url: process.env.MESH_MQTT_URL || undefined,
		topics: list(process.env.MESH_TOPICS, undefined),
		channels: list(process.env.MESH_CHANNELS, undefined),
		statePath: process.env.MESH_STATE || path.join(__dirname, "glub-mesh.json"),
		geohashMax: Number(process.env.MESH_GEOHASH_MAX) || undefined,
		maxPerMin: Number(process.env.MESH_MAX_PER_MIN) || undefined,
		// to the relays nearest the cell, stored and streamed like the bot's lines, and
		// marked "api:mesh" so a reader's relay label says where it really came from
		publish: (ev, geo) => aggregator.broadcast(ev, geo, undefined, "api:mesh"),
	});
}
profiles.start();
