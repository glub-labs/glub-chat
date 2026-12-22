// Polls: limits, reading a question and its options, and counting votes.

// --- polls --------------------------------------------------------------------
//
// The second thing built on the side channel, and deliberately a DIFFERENT shape
// of thing from the games, because it needs a weaker kind of agreement and the
// difference is the interesting part.
//
// A game state is only accepted as the legal successor of the one being held: the
// whole board arrives, it is checked against the previous board, and a state that
// could not have followed is refused. That is what makes two clients agree about a
// position with no server to ask.
//
// A vote needs none of that. It is not a successor to anything - it is one person
// signing one sentence about themselves ("I choose option 2"), and two votes from
// two people are independent facts that can arrive in any order, twice, or not at
// all, and still add up to the same tally. So there is no consensus problem here
// to solve, only a set to accumulate: one entry per pubkey, and the count is how
// many entries name each option. Order stops mattering entirely.
//
// The one place order DOES matter is a person changing their mind, which is the
// same pubkey speaking twice. That resolves by timestamp, with the event id as the
// tiebreak so two clients holding the same pair of votes always pick the same one.
export const POLL_TTL_MS = 30 * 60 * 1000; // a poll is asked to be answered, so it outlives a board
export const POLL_MAX = 4; // open polls kept on screen at once
export const POLL_MAX_OPTIONS = 10; // a phone renders about this many rows before it is a wall
export const POLL_Q_MAX = 140;
export const POLL_OPT_MAX = 48;
export const POLL_PENDING_MAX = 24; // polls we are holding stray votes for

export const polls = new Map(); // id -> { id, q, o, by, scope, entry, votes }
// Votes for a poll we have not seen yet.
//
// Not a theoretical case: the assist catch-up buffer and a relay replay both hand
// over history in whatever order they like, and newest-first is common - which
// delivers every vote before the question they answer. Dropping those would show a
// poll with a tally quietly missing its early votes, which is worse than showing no
// poll at all, because it looks right.
export const pollPending = new Map(); // poll id -> Map<pubkey, vote>

// "(question) (one) (two)" -> ["question", "one", "two"].
//
// No nesting: an option containing its own ")" ends early, which is a real limit
// and an acceptable one - the alternative is a quoting scheme to explain in a help
// line that has to fit on a phone.
export function parseParenGroups(raw) {
	const out = [];
	const re = /\(([^)]*)\)/g;
	let m;
	while ((m = re.exec(String(raw || "")))) {
		const s = m[1].replace(/\s+/g, " ").trim();
		if (s) out.push(s);
	}
	return out;
}

// Which of two claims about the same thing stands.
//
// The timestamp first, then the event id, because a timestamp alone is not a total
// order - two claims in the same second would otherwise resolve differently on
// different clients, and the two would disagree about a real person's answer.
//
// Shared by the polls below (one claim per pubkey) and by sudoku (one per cell).
// Both are the same problem: a set of independent signed assertions that can arrive
// in any order, where the only thing needing resolution is one writer speaking
// twice about the same slot.
export function claimWins(next, prev) {
	if (!prev) return true;
	if (next.at !== prev.at) return next.at > prev.at;
	return String(next.id) > String(prev.id);
}

export function pollCounts(poll) {
	const counts = new Array(poll.o.length).fill(0);
	for (const v of poll.votes.values()) {
		if (v.i >= 0 && v.i < counts.length) counts[v.i]++;
	}
	return counts;
}
