import { subscribeFilter } from "./protocol.js";
import { relayKey } from "./relayblock.js";
import { PUBLISH_NEAREST as CHANNEL_RELAYS } from "../core/relay-geo.js";

const MAX_BACKOFF_MS = 60_000;

export class RelayPool {
	constructor({
		onEvent,
		onStatusChange,
		targetCount = 12,
		maxCandidates = 40,
		expandAfterMs = 3000,
		globalMaxCount = 200,
		broadcastCount = 5,
	} = {}) {
		this.sockets = new Map(); // url -> WebSocket
		this.onEvent = onEvent || (() => {});
		this.onStatusChange = onStatusChange || (() => {});
		this.subId = "glub-web";
		// Extra, caller-owned subscriptions riding the SAME sockets - what /live
		// uses to watch kinds the chat feed never asks for, and to run a one-off
		// query, without opening a single new connection. subId -> { filter, onEvent }.
		this.subs = new Map();

		this.targetCount = targetCount;
		this.maxCandidates = maxCandidates;
		this.expandAfterMs = expandAfterMs;
		this.globalMaxCount = globalMaxCount;
		this.broadcastCount = broadcastCount;

		// when false (broadcast-only mode), connections stay open for sending but
		// never REQ-subscribe - used when the history api supplies the live feed,
		// so the client isn't pulling the firehose from hundreds of relays.
		this.readMode = true;

		// The reader's own relays (see core/my-relays.js): held whatever the channel, and
		// beside the target rather than counted in it.
		this.pinned = []; // urls
		this.pinnedKeys = new Set();
		this.failed = new Set(); // pinned urls whose last attempt came to nothing
		this.candidates = []; // urls for the current channel, nearest first
		this.cursor = 0; // candidates already attempted
		this.activeTarget = targetCount; // how many open connections we aim to hold
		this.gen = 0; // bumped on every channel switch; stale sockets/timers no-op
		this.expandTimer = null;
	}

	get total() {
		return this.sockets.size;
	}

	get connectedCount() {
		let n = 0;
		for (const ws of this.sockets.values()) {
			if (ws.readyState === WebSocket.OPEN) n++;
		}
		return n;
	}

	// what was picked for the channel, without the reader's own
	get pickedTotal() {
		return [...this.sockets.keys()].filter((url) => !this.isPinned(url)).length;
	}

	get _pickedConnected() {
		return [...this.sockets].filter(([url, ws]) => !this.isPinned(url) && ws.readyState === WebSocket.OPEN).length;
	}

	isPinned(url) {
		return this.pinnedKeys.size > 0 && this.pinnedKeys.has(relayKey(url));
	}

	// Takes effect at the next connect*, which every caller follows this with.
	setPinned(urls) {
		this.pinned = [...urls];
		this.pinnedKeys = new Set(urls.map(relayKey));
	}

	// "on" | "trying" | "down", for a relay of the reader's own
	pinnedState(url) {
		const held = [...this.sockets].find(([u]) => relayKey(u) === relayKey(url))?.[1];
		if (held?.readyState === WebSocket.OPEN) return "on";
		return this.failed.has(relayKey(url)) ? "down" : "trying";
	}

	// --- switching what we are connected to ------------------------------------
	//
	// RETARGET, do not restart. Every one of these used to begin by closing every
	// socket and dialling the new set from nothing, so walking into a channel meant
	// going briefly deaf: the local relays are, by definition, ones the global set
	// already had open, and they were being hung up on only to be redialled a
	// moment later. A channel switch is not a new connection problem, it is a
	// smaller one - the answer is to drop what is no longer wanted and keep the
	// rest running.
	//
	// What makes this safe is that the SUBSCRIPTION does not depend on the channel.
	// subscribeFilter() asks for kinds and a limit and nothing else - geohash
	// filtering happens client-side on the way in - so a socket that was already
	// reading is already reading the right thing. Nothing has to be re-REQed, which
	// is also why this is not just faster but quieter: no backlog replay from
	// relays that never went away.
	_retarget(urls, { readMode, cap, target, lead = 0 }) {
		this.gen++;
		this.readMode = readMode;
		// a relay in both lists is one connection, and it is the reader's
		this.candidates = urls.filter((url) => !this.isPinned(url)).slice(0, cap);
		this.cursor = 0;
		this.activeTarget = target === "all" ? this.candidates.length : target;

		// Which held sockets to keep, walked in the new order so the ones kept are the
		// NEAREST ones - and only up to the target, because coming from the global set
		// every local candidate is already open and keeping them all would leave a
		// channel quietly holding forty subscribed relays where it asked for twelve.
		// Anything past that is surplus and gets hung up like the rest.
		//
		// The first `lead` are held whether or not they were open: they are where a
		// channel's people are, and where what is said in it is sent. Room is left for the
		// ones still to dial - filling up on what happened to be open from the global feed
		// left a channel with one of its five.
		const wanted = new Set();
		const room = this.activeTarget - this.candidates.slice(0, Math.min(lead, this.activeTarget)).filter((url) => !this.sockets.has(url)).length;
		for (const url of this.candidates) {
			if (wanted.size >= room) break;
			if (this.sockets.has(url)) wanted.add(url);
		}
		const held = new Set(); // one each, should two spellings of it be open
		for (const url of this.sockets.keys()) {
			if (!this.isPinned(url) || held.has(relayKey(url))) continue;
			held.add(relayKey(url));
			wanted.add(url);
		}
		clearTimeout(this.expandTimer);
		for (const [url, ws] of [...this.sockets]) {
			if (wanted.has(url)) {
				// Kept. Its generation is stamped forward so its own close handler
				// still counts as current - without this a retained socket survives
				// the switch but quietly loses its right to reconnect, and the pool
				// bleeds relays every time you change channel.
				ws._gen = this.gen;
				this._syncSub(ws);
				continue;
			}
			// no longer wanted: its close handler sees a stale gen and does not retry
			this.sockets.delete(url);
			try {
				ws.close();
			} catch {}
		}

		// TOP UP, not open-a-target-from-scratch. The retained sockets already count
		// toward the target, and asking for a full target of new ones walked straight
		// past them into the relays that had just been dropped - redialling the very
		// connections the retarget had decided it no longer wanted.
		for (const url of this.pinned) if (!held.has(relayKey(url))) this._connect(url);
		this._expand(Math.max(0, this.activeTarget - this.pickedTotal));
		if (target !== "all") this._scheduleExpandCheck();
		this.onStatusChange();
	}

	// sortedUrls: relay urls ordered nearest-first to the active channel's geohash center.
	// `limit` (the reader's "relays only" count, see the server-assist popup) replaces
	// the default target; the candidate list widens to hold it.
	connectNearest(sortedUrls, limit = 0) {
		const target = limit > 0 ? limit : this.targetCount;
		this._retarget(sortedUrls, { readMode: true, cap: Math.max(this.maxCandidates, target), target, lead: CHANNEL_RELAYS });
	}

	// urls: relay list for global (unfocused) view - connect to as many as
	// possible, capped at globalMaxCount so we don't open thousands of sockets.
	// With a `limit`, that many instead, topped up from the rest when some fail.
	connectAll(urls, limit = 0) {
		if (limit > 0) {
			this._retarget(urls, { readMode: true, cap: Math.max(this.globalMaxCount, limit), target: limit });
			return;
		}
		this._retarget(urls, { readMode: true, cap: this.globalMaxCount, target: "all" });
	}

	// broadcast-only: hold ~broadcastCount relays open purely for sending. No REQ
	// subscription, so no inbound firehose (the api's stream supplies reads). We
	// keep a wider candidate pool than the target so the set self-heals - if some
	// relays refuse or drop, _maybeExpand pulls in the next ones to stay covered.
	connectBroadcast(sortedUrls) {
		this._retarget(sortedUrls, { readMode: false, cap: this.maxCandidates, target: this.broadcastCount, lead: CHANNEL_RELAYS });
	}

	// Bring one socket's subscription into line with the current readMode.
	//
	// Only ever needed on a RETAINED socket, and only when the mode flipped: going
	// read -> broadcast has to actually stop the firehose, or an assist-mode client
	// would keep pulling events it asked the api for instead. A fresh socket
	// subscribes in its open handler.
	_syncSub(ws) {
		if (ws.readyState !== WebSocket.OPEN) return;
		try {
			if (this.readMode && !ws._subbed) {
				ws.send(JSON.stringify(["REQ", this.subId, subscribeFilter()]));
				ws._subbed = true;
			} else if (!this.readMode && ws._subbed) {
				ws.send(JSON.stringify(["CLOSE", this.subId]));
				ws._subbed = false;
				ws._eosed = false;
			}
		} catch {} // a socket that dies mid-send is handled by its close handler
	}

	// close every connection and stop reconnecting (used in assist mode, where the
	// client holds no relay sockets - reads come from the api stream, sends go
	// through the api's /api/publish).
	disconnect() {
		this.gen++;
		this._closeAll();
		this.candidates = [];
		this.cursor = 0;
		this.onStatusChange();
	}

	_closeAll() {
		clearTimeout(this.expandTimer);
		for (const ws of this.sockets.values()) ws.close();
		this.sockets.clear();
	}

	// Open `count` MORE connections, walking the candidate list. Urls we already hold
	// are stepped over rather than counted or redialled: after a retarget the retained
	// relays are usually the first entries in the new list, and dialling them again
	// would replace a working socket with a fresh one - the exact churn this is here
	// to avoid.
	_expand(count) {
		let opened = 0;
		while (opened < count && this.cursor < this.candidates.length) {
			const url = this.candidates[this.cursor++];
			if (this.sockets.has(url)) continue;
			this._connect(url);
			opened++;
		}
	}

	_maybeExpand() {
		if (this._pickedConnected >= this.activeTarget) return;
		if (this.cursor >= this.candidates.length) return;
		this._expand(this.activeTarget - this._pickedConnected);
	}

	_scheduleExpandCheck() {
		clearTimeout(this.expandTimer);
		const gen = this.gen;

		this.expandTimer = setTimeout(() => {
			if (gen !== this.gen) return;
			this._maybeExpand();
			if (this._pickedConnected < this.activeTarget && this.cursor < this.candidates.length) {
				this._scheduleExpandCheck();
			}
		}, this.expandAfterMs);
	}

	_connect(url, attempt = 0) {
		const ws = new WebSocket(url);
		// Stamped ON THE SOCKET rather than captured in a closure, so a retarget can
		// carry a retained connection forward (see _retarget). A captured constant
		// could only ever go stale, which is right for a socket being dropped and
		// wrong for one being kept.
		ws._gen = this.gen;
		this.sockets.set(url, ws);

		ws.addEventListener("open", () => {
			this.failed.delete(relayKey(url));
			// broadcast-only sockets stay open for sending but never subscribe
			if (this.readMode) {
				ws.send(JSON.stringify(["REQ", this.subId, subscribeFilter()]));
				ws._subbed = true;
			}
			// a relay that joins mid-search still owes the search its results
			for (const [id, sub] of this.subs) {
				try {
					ws.send(JSON.stringify(["REQ", id, ...sub.filters]));
				} catch {}
			}
			this.onStatusChange();
		});

		ws.addEventListener("close", () => {
			// only forget this url if a newer socket hasn't already claimed it -
			// after a gen switch the same url is reconnected immediately, and an
			// old socket's late close event must not delete the fresh one.
			if (this.sockets.get(url) === ws) this.sockets.delete(url);
			if (ws._gen === this.gen && this.isPinned(url)) this.failed.add(relayKey(url));
			this.onStatusChange();
			if (ws._gen !== this.gen) return; // dropped by a retarget, or superseded

			const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt + 1, 6));
			setTimeout(() => {
				if (ws._gen !== this.gen) return;
				this._connect(url, attempt + 1);
			}, delay);

			// one of the reader's own going quiet is not a gap in the channel's set
			if (!this.isPinned(url)) this._maybeExpand();
		});

		ws.addEventListener("error", () => {});

		ws.addEventListener("message", (msg) => {
			ws._heard = Date.now();
			let frame;
			try {
				frame = JSON.parse(msg.data);
			} catch {
				return;
			}
			if (!Array.isArray(frame)) return;

			// An extra subscription's traffic goes to its owner and no further - it must
			// never reach the chat ingest, which would take a kind-1 media post for a
			// message. Checked before the main sub, since ids cannot collide anyway.
			const extra = this.subs.get(frame[1]);
			if (extra) {
				if (frame[0] === "EVENT" && frame[2]?.id) extra.onEvent(frame[2], url);
				else if (frame[0] === "EOSE") extra.onEose?.(url);
				else if (frame[0] === "CLOSED") extra.onClosed?.(url); // refused: no answer is coming
				return;
			}

			// relay rejected/ended our subscription - drop it, backoff/reconnect logic
			// in the close handler takes it from here.
			if (frame[0] === "CLOSED" && frame[1] === this.subId) {
				ws.close();
				return;
			}

			// end of this socket's stored backlog: everything after arrives live.
			// tracked per socket (a reconnect REQs again and replays a fresh
			// backlog), and surfaced so ingest can treat replayed history more
			// gently than live traffic (e.g. rate limiters only bite live events).
			if (frame[0] === "EOSE" && frame[1] === this.subId) {
				ws._eosed = true;
				return;
			}

			if (frame[0] !== "EVENT") return;

			const ev = frame[2];
			if (!ev?.id || !ev?.pubkey) return;

			this.onEvent(ev, url, !!ws._eosed);
		});

		this.onStatusChange();
	}

	// --- extra subscriptions ----------------------------------------------------
	//
	// Open one across every socket we already hold, and keep it on file so relays
	// that connect later get it too. The whole point is that a second view of the
	// network costs no second set of connections: the pool is already talking to
	// these relays, and a REQ on an open socket is a few hundred bytes.
	//
	// Returns how many sockets were asked, which is the honest answer to "how much
	// of the network is this actually covering".
	// `filter` may be one filter or an ARRAY of them: a REQ carries as many as you
	// like and the relay ORs them, which is how a query asks "tagged #x OR mentioning
	// x" in one round trip instead of two subscriptions raced against each other.
	openSub(subId, filter, onEvent, onEose, onClosed) {
		const filters = Array.isArray(filter) ? filter : [filter];
		this.subs.set(subId, { filters, onEvent, onEose, onClosed });
		let asked = 0;
		for (const ws of this.sockets.values()) {
			if (ws.readyState !== WebSocket.OPEN) continue;
			try {
				ws.send(JSON.stringify(["REQ", subId, ...filters]));
				asked++;
			} catch {}
		}
		return asked;
	}

	closeSub(subId) {
		if (!this.subs.delete(subId)) return;
		for (const ws of this.sockets.values()) {
			if (ws.readyState !== WebSocket.OPEN) continue;
			try {
				ws.send(JSON.stringify(["CLOSE", subId]));
			} catch {}
		}
	}

	// Swap a dead socket for a new one now. close() alone is not enough: on a connection
	// whose other end is gone it waits for a goodbye that never comes, a minute or more in
	// some browsers, and the relay stays unreachable for all of it.
	_replace(url, ws) {
		if (this.sockets.get(url) !== ws) return;
		ws._gen = -1; // its own late close event must not dial a second one
		this.sockets.delete(url);
		try {
			ws.close();
		} catch {}
		this._connect(url);
	}

	// Dial again every connection not heard from since `at`: for a caller that asked them
	// all then, and got next to nothing back.
	redialSilent(at) {
		for (const [url, ws] of [...this.sockets]) {
			if (ws.readyState !== WebSocket.CONNECTING && !(ws._heard >= at)) this._replace(url, ws);
		}
		this.onStatusChange();
	}

	// Which connections are still there? Asks each for next to nothing and replaces those
	// that stay silent. What resync() does for sockets that are read from, for the ones
	// only held for sending: they carry no subscription whose silence would show.
	checkAlive(answerMs = 4000) {
		const at = Date.now();
		const gen = this.gen;
		const id = "glub-alive";
		const held = [...this.sockets].filter(([, ws]) => ws.readyState !== WebSocket.CONNECTING);
		for (const [, ws] of held) {
			try {
				ws.send(JSON.stringify(["REQ", id, { kinds: [0], limit: 1 }]));
			} catch {}
		}
		setTimeout(() => {
			if (gen !== this.gen) return;
			for (const [url, ws] of held) {
				if (ws.readyState !== WebSocket.OPEN || !(ws._heard >= at)) this._replace(url, ws);
				else ws.send(JSON.stringify(["CLOSE", id]));
			}
			this.onStatusChange();
		}, answerMs);
	}

	// Re-ask every relay for its recent window. Called when the tab comes back
	// after being hidden, where messages go missing two different ways:
	//
	//   the socket SURVIVED. It only ever carries what arrives while it is open,
	//   so everything published while the tab was frozen was never sent to us and
	//   never will be. Re-REQing fixes this: the filter carries a limit, so the
	//   relay replays its recent window and ingest dedups what we already had.
	//
	//   the socket DIED and we were not told. A connection that goes away with the
	//   network - a laptop closing is the ordinary case - often does not fire
	//   "close" at all, so the pool sits holding a socket that still reports OPEN
	//   and delivers nothing, forever. Nothing on the reconnect path ever runs,
	//   which is why this survives until the page is reloaded. The watchdog below
	//   catches it: a socket that does not answer a fresh REQ is closed, which
	//   hands it to the normal backoff/reconnect logic.
	//
	// Returns how many sockets were asked.
	resync(answerMs = 4000) {
		if (!this.readMode) return 0; // broadcast-only: reads come from the api stream
		const gen = this.gen;
		let asked = 0;
		for (const [url, ws] of [...this.sockets]) {
			if (ws.readyState === WebSocket.CONNECTING) continue; // already on its way
			if (ws.readyState !== WebSocket.OPEN) {
				this._replace(url, ws);
				continue;
			}
			// The replay has to arrive as BACKLOG, not as live traffic. `live` is what
			// tells a ping it is news (see notePing), and re-announcing an hour of
			// mentions every time someone changes tab is worse than the missed message
			// this exists to fix.
			ws._eosed = false;
			try {
				// same subId: NIP-01 says a REQ reusing an id replaces that
				// subscription, so the relay replays its stored matches and EOSEs again
				ws.send(JSON.stringify(["REQ", this.subId, subscribeFilter()]));
				asked++;
			} catch {
				ws.close();
				continue;
			}
			setTimeout(() => {
				if (gen !== this.gen) return; // channel switched under us
				if (this.sockets.get(url) !== ws) return; // already replaced
				if (ws._eosed) return; // it answered; healthy
				this._replace(url, ws);
			}, answerMs);
		}
		// top up anything the pool has quietly lost rather than waiting out the
		// expand timer, which only runs while it still has candidates queued
		this._maybeExpand();
		this.onStatusChange();
		return asked;
	}

	// Returns how many sockets took it. Chat fires and forgets, but a geotag post
	// is a one-shot the user is waiting on, and it needs to know the difference
	// between "sent" and "there was nobody to send it to".
	// `only` is an optional Set of relay KEYS (see relayblock.relayKey) to send to -
	// the relays nearest the channel this event is for. Sockets outside it are skipped.
	//
	// Publishing to every socket we happen to hold was the old behaviour and it is the
	// wrong shape: which relays we are READING from is a fact about our screen, and it
	// decided where everybody's messages went. A message for a geohash belongs on the
	// relays near that geohash - that is where the people in it are listening, that is
	// what native bitchat does, and it is the assumption the proximity filter checks.
	// A client publishing somewhere its own filter would refuse is arguing with itself.
	//
	// Falls back to every socket when `only` is absent or matches nothing we hold: a
	// send with nowhere to go is worse than a send that went too wide, and a word
	// channel has no geography to aim at.
	broadcast(event, only = null) {
		const payload = JSON.stringify(["EVENT", event]);
		const open = [...this.sockets.entries()].filter(([, ws]) => ws.readyState === WebSocket.OPEN);
		const aimed = only ? open.filter(([url]) => only.has(relayKey(url))) : [];
		// the reader's own get everything they say, on top of wherever it is aimed
		const targets = aimed.length ? [...aimed, ...open.filter(([url]) => this.isPinned(url) && !only.has(relayKey(url)))] : open;
		for (const [, ws] of targets) ws.send(payload);
		return targets.length;
	}
}
