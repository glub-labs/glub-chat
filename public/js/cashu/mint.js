// Talking to a mint. Step 1 asks it one question - NUT-07's "is this spent?" - and only
// ever when the reader has opened a token to look at it, never for a chip merely drawn
// in the feed: asking tells the mint this browser's address and that somebody looked.
//
// Straight from the browser, never through our api. A token is bearer money; anything
// that relays one could keep it, and that is not a thing our server should be able to
// do even by accident.

import { proofY } from "./crypto.js";
import { normalizeMint } from "./token.js";

const TIMEOUT_MS = 12_000;

// -> "unclaimed" | "claimed" | "partly" | "pending" | "unknown"
//    unclaimed  every proof UNSPENT: whoever claims it first gets it
//    claimed    every proof SPENT
//    partly     some of each - part of it has gone
//    pending    any PENDING (in the middle of being spent)
//    unknown    the mint could not be asked, or answered something else
export async function tokenState(token) {
	const Ys = token.proofs.map(proofY);
	if (!Ys.length || Ys.some((y) => !y)) return "unknown";
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
	try {
		const res = await fetch(`${normalizeMint(token.mint)}/v1/checkstate`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ Ys }),
			signal: ctl.signal,
			// a mint is somebody else's server: nothing of ours goes with the request
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
		if (!res.ok) return "unknown";
		const body = await res.json();
		const states = Array.isArray(body?.states) ? body.states.map((s) => String(s?.state || "").toUpperCase()) : [];
		if (states.length !== Ys.length) return "unknown";
		if (states.includes("PENDING")) return "pending";
		const spent = states.filter((s) => s === "SPENT").length;
		const unspent = states.filter((s) => s === "UNSPENT").length;
		if (unspent === states.length) return "unclaimed";
		if (spent === states.length) return "claimed";
		if (spent + unspent === states.length) return "partly";
		return "unknown";
	} catch {
		return "unknown";
	} finally {
		clearTimeout(timer);
	}
}
