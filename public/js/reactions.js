// Message reactions: the bookkeeping, with no DOM and no network in it.
//
// Reactions arrive over the side channel as independent little facts - "this
// pubkey is/isn't reacting to this message with this emoji" - from several
// people, out of order, possibly more than once, and possibly replayed by a
// relay long after the fact. Turning that into "👍 3" is the whole job here, and
// it is all about what NOT to count.
//
// Three rules, each earning its keep:
//
//   1. Counted per PUBKEY, not per event. Somebody whose client sends the same
//      reaction twice (a retry, a reconnect replay) still counts once, because
//      the second event overwrites the first rather than adding to it. A naive
//      tally makes double-tapping look like two people.
//
//   2. Last write wins, BY TIMESTAMP, not by arrival. This is what makes
//      withdrawal survive the network: relays replay backlogs, so the "react"
//      you sent a minute ago can easily arrive AFTER the "unreact" you sent a
//      second ago. Ordering by arrival would silently resurrect it.
//
//   3. A withdrawal is stored, not deleted. It has to be, for rule 2 - an
//      absent entry cannot out-rank a stale react arriving later. So "off" is a
//      recorded state, and the count is the number of pubkeys currently "on".

// A hard ceiling on how many DIFFERENT things one message can carry. Nine is a
// product decision, not a memory one: past that a message is wearing a collage
// rather than a reaction, and the row stops being readable at a glance.
//
// The COUNT is not capped - twenty people on the same emoji is fine and is what
// the tally is for. MAX_REACTORS_PER_EMOJI is only a memory bound against a peer
// inventing pubkeys, far above any real room.
const MAX_EMOJI_PER_MESSAGE = 9;
const MAX_REACTORS_PER_EMOJI = 500;
// how many messages we keep reaction state for at all
const MAX_MESSAGES = 3000;

// `hidden(pubkey)` says whose reactions to leave out of what is drawn - blocked
// people. Asked at read time rather than at apply time, so their state is still
// tracked and an unblock brings their reactions straight back.
export function createReactionStore({ hidden = () => false } = {}) {
	// msgId -> Map<emoji, { firstTs, reactors: Map<pubkey, { on, ts }> }>
	//
	// firstTs is the earliest timestamp ever seen for that emoji on that message,
	// and summary() sorts by it. Insertion order would have been simpler but is
	// ARRIVAL order, which differs per client - so two people looking at the same
	// message could see the same pills in different sequences, and a burst sent as
	// one batch could land shuffled. Sorting by a stamp the sender chose makes the
	// row identical everywhere and preserves the order a batch was typed in.
	//
	// It is the earliest EVER, not the earliest currently-on, so a pill does not
	// jump position when the first person to use it withdraws.
	const byMessage = new Map();

	// Returns true if this changed anything - the caller repaints on true, and a
	// duplicate or stale event repaints nothing.
	function apply({ messageId, emoji, pubkey, on, ts }) {
		const id = String(messageId || "");
		const key = String(emoji || "");
		const pk = String(pubkey || "").toLowerCase();
		const at = Number(ts) || 0;
		if (!id || !key || !pk) return false;

		let emojis = byMessage.get(id);
		if (!emojis) {
			if (byMessage.size >= MAX_MESSAGES) byMessage.delete(byMessage.keys().next().value);
			byMessage.set(id, (emojis = new Map()));
		}
		let slot = emojis.get(key);
		if (!slot) {
			// a NEW emoji on a full message is dropped rather than evicting one
			// somebody is already using: the cap is there to bound a flood, and a
			// flood should cost the flooder, not the people who reacted first.
			if (emojis.size >= MAX_EMOJI_PER_MESSAGE) return false;
			emojis.set(key, (slot = { firstTs: at, reactors: new Map() }));
		} else if (at < slot.firstTs) {
			slot.firstTs = at; // an earlier one arriving late still owns the position
		}
		const reactors = slot.reactors;
		const prev = reactors.get(pk);
		// strictly older loses. Equal timestamps keep the newer arrival, which only
		// matters for a same-second flip and is the friendlier of the two guesses.
		if (prev && prev.ts > at) return false;
		if (prev && prev.on === !!on && prev.ts === at) return false;
		if (!prev && reactors.size >= MAX_REACTORS_PER_EMOJI) return false;
		reactors.set(pk, { on: !!on, ts: at });
		return !prev || prev.on !== !!on;
	}

	// What to draw for a message: one entry per emoji that still has at least one
	// live reactor, in first-seen order. `mine` drives the highlighted state.
	function summary(messageId, selfPubkey) {
		const emojis = byMessage.get(String(messageId || ""));
		if (!emojis) return [];
		const me = String(selfPubkey || "").toLowerCase();
		const out = [];
		for (const [emoji, slot] of emojis) {
			let count = 0;
			let mine = false;
			for (const [pk, state] of slot.reactors) {
				if (!state.on || hidden(pk)) continue;
				count++;
				if (pk === me) mine = true;
			}
			// an emoji everybody has since withdrawn leaves no pill behind
			if (count > 0) out.push({ emoji, count, mine, firstTs: slot.firstTs });
		}
		// by when each emoji first appeared, so every client draws the same row in
		// the same order. The emoji itself breaks a tie, so even identical stamps
		// are resolved the same way everywhere rather than by arrival.
		out.sort((a, b) => a.firstTs - b.firstTs || (a.emoji < b.emoji ? -1 : a.emoji > b.emoji ? 1 : 0));
		return out.map(({ emoji, count, mine }) => ({ emoji, count, mine }));
	}

	// Who reacted with what, and when: [{ emoji, pubkey, at }] oldest first, `at` in
	// unix seconds. For the "..." list.
	function log(messageId) {
		const emojis = byMessage.get(String(messageId || ""));
		if (!emojis) return [];
		const out = [];
		for (const [emoji, slot] of emojis) {
			for (const [pubkey, st] of slot.reactors) if (st.on && !hidden(pubkey)) out.push({ emoji, pubkey, at: Math.floor(st.ts / 1000) });
		}
		return out.sort((a, b) => a.at - b.at);
	}

	// whether WE are currently reacting with this emoji - what the pill tap needs
	// to know to decide between reacting and withdrawing
	function mine(messageId, emoji, selfPubkey) {
		const emojis = byMessage.get(String(messageId || ""));
		const slot = emojis && emojis.get(String(emoji || ""));
		const state = slot && slot.reactors.get(String(selfPubkey || "").toLowerCase());
		return !!(state && state.on);
	}

	function has(messageId) {
		const emojis = byMessage.get(String(messageId || ""));
		if (!emojis) return false;
		for (const slot of emojis.values()) {
			for (const [pk, state] of slot.reactors) if (state.on && !hidden(pk)) return true;
		}
		return false;
	}

	// how many DIFFERENT emoji a message already carries, live or withdrawn. The
	// cap counts slots rather than visible pills, so a withdrawn one still holds
	// its place and re-reacting with it cannot be refused for being "new".
	function emojiCount(messageId) {
		const emojis = byMessage.get(String(messageId || ""));
		return emojis ? emojis.size : 0;
	}

	function clear() {
		byMessage.clear();
	}

	// --- persistence ------------------------------------------------------------
	//
	// Side channel events ride an EPHEMERAL kind, which means relays are not asked
	// to keep them and a reload has nothing to re-fetch. Without a local copy, a
	// refresh silently wipes every reaction on screen - including your own, which
	// you would then have to send again to get back.
	//
	// Worth being clear about what this does and does not restore: it brings back
	// what THIS client already knew. Reactions other people sent while you were
	// away are gone regardless, because nothing stored them anywhere. That is a
	// property of the ephemeral kind, not of this cache - but "keeps what you saw"
	// is still strictly better than "loses everything".
	//
	// `limit` keeps the newest messages by most recent activity rather than by
	// first-seen: what you were just looking at is what you want back.
	function snapshot({ limit = 400, maxAgeMs = 7 * 24 * 60 * 60 * 1000 } = {}) {
		const cutoff = Date.now() - maxAgeMs;
		const rows = [];
		for (const [id, emojis] of byMessage) {
			const out = {};
			let newest = 0;
			for (const [emoji, slot] of emojis) {
				const packed = {};
				for (const [pk, state] of slot.reactors) {
					if (state.ts < cutoff) continue;
					packed[pk] = [state.on ? 1 : 0, state.ts];
					if (state.ts > newest) newest = state.ts;
				}
				if (Object.keys(packed).length) out[emoji] = packed;
			}
			if (newest) rows.push([newest, id, out]);
		}
		rows.sort((a, b) => b[0] - a[0]);
		const m = {};
		for (const [, id, out] of rows.slice(0, limit)) m[id] = out;
		return { v: 1, m };
	}

	// Fed straight back through apply(), so a hand-edited file gets exactly the
	// same validation and the same last-write-wins ordering that live events do -
	// there is no second, laxer path into this state.
	function restore(raw) {
		if (!raw || typeof raw !== "object" || raw.v !== 1) return 0;
		const m = raw.m;
		if (!m || typeof m !== "object") return 0;
		let n = 0;
		for (const [messageId, emojis] of Object.entries(m)) {
			if (!emojis || typeof emojis !== "object") continue;
			for (const [emoji, reactors] of Object.entries(emojis)) {
				if (!reactors || typeof reactors !== "object") continue;
				for (const [pubkey, packed] of Object.entries(reactors)) {
					if (!Array.isArray(packed) || packed.length !== 2) continue;
					if (apply({ messageId, emoji, pubkey, on: packed[0] === 1, ts: Number(packed[1]) || 0 })) n++;
				}
			}
		}
		return n;
	}

	return { apply, summary, log, mine, has, emojiCount, clear, snapshot, restore, MAX_EMOJI_PER_MESSAGE };
}
