// Reading somebody's profile, from the api or straight from relays.

import { fetchProfileBatched } from "../nostr/profileEdit.js";
import { API_BASE } from "./config.js";

// `undefined` means "couldn't tell" and `null` means "looked, nobody home" -
// they are different answers and only the second is worth caching as a result.
export async function profileFromApi(pubkey, force) {
	const url = `${API_BASE}/api/profile?pubkey=${pubkey}${force ? "&force=1" : ""}`;
	const res = await fetch(url, { cache: "no-store" });
	if (!res.ok) return undefined;
	const data = await res.json();
	return data.profile || null;
}

// The same answers, for everybody asked about in the same moment, in one request: a feed
// or a chat being drawn names dozens of people at once, and a request each kept the ones
// on screen waiting behind the rest. Each answer is handed over as its line arrives.
const ASK_WAIT_MS = 20;
const ASK_MAX = 50; // what /api/profiles takes at a time
const ASK_TIMEOUT_MS = 15_000; // well past the server's own limit: a dead connection, not a slow one
let asking = new Map(); // pubkey -> resolve
let askTimer = null;

export function profileFromApiSoon(pubkey) {
	return new Promise((resolve) => {
		asking.set(pubkey, resolve);
		if (asking.size >= ASK_MAX) sendAsk();
		else askTimer ||= setTimeout(sendAsk, ASK_WAIT_MS);
	});
}

async function sendAsk() {
	clearTimeout(askTimer);
	askTimer = null;
	const want = asking;
	asking = new Map();
	const take = (line) => {
		if (!line) return;
		const got = JSON.parse(line);
		const resolve = want.get(got.pubkey);
		want.delete(got.pubkey);
		resolve?.(got.unsure ? undefined : got.profile || null);
	};
	try {
		const res = await fetch(`${API_BASE}/api/profiles?pubkeys=${[...want.keys()].join(",")}`, { cache: "no-store", signal: AbortSignal.timeout?.(ASK_TIMEOUT_MS) });
		if (res.ok) {
			const reader = res.body.getReader();
			const text = new TextDecoder();
			let rest = "";
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				const lines = (rest + text.decode(value, { stream: true })).split("\n");
				rest = lines.pop();
				lines.forEach(take);
			}
			take(rest);
		}
	} catch {}
	for (const resolve of want.values()) resolve(undefined); // no word on these: couldn't tell
}

// The same kind-0 the api would have fetched, read from the profile relays directly.
// Shaped to match the api's response so nothing downstream can tell which path it came
// from - plus `picture` and `banner`, which the api's shape does not carry because it
// serves those through its own proxy instead.
//
// PICTURES ON THE PURE-CLIENT PATH, and the trade is worth stating because it used to
// be declined. /api/avatar existed so the reader's browser never connected to whatever
// host somebody put in their profile; with no api there is no proxy, so loading a
// picture means this browser making a request to a stranger's cdn, which hands that
// cdn an ip and lets a per-viewer url act as a read receipt.
//
// That is real and it is not fixable client-side. What IS done about it:
//
//   http(s) only        a profile field is attacker-controlled text and it ends up in
//                       an <img src>. safeProfileUrl refuses everything else.
//   no referrer         referrerpolicy on every one of these images, so the host
//                       learns an ip but not which channel is being read.
//   lazy               the request happens when the picture is drawn, so a name in the
//                       feed does not fetch a face nobody looked at.
//   one switch          "nostr profiles" off means no fetch and no <img> at all.
//
// A kind-0 is an ordinary signed event and the text half always worked here; pictures
// were the one piece held back, and holding them back is what made off-assist profiles
// feel broken rather than private.
function safeProfileUrl(raw, max = 512) {
	const v = typeof raw === "string" ? raw.trim().slice(0, max) : "";
	if (!/^https?:\/\//i.test(v)) return "";
	try {
		return new URL(v).toString();
	} catch {
		return "";
	}
}

export async function profileFromRelays(pubkey) {
	const { content, updated, reached } = await fetchProfileBatched(pubkey);
	if (!reached) return undefined; // nobody answered: ask again another time
	const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
	const name = str(content.display_name || content.displayName || content.name, 64);
	const about = str(content.about, 2000);
	const nip05 = str(content.nip05, 128);
	const website = str(content.website, 256);
	const lud16 = str(content.lud16, 128);
	const picture = safeProfileUrl(content.picture);
	const banner = safeProfileUrl(content.banner);
	// nothing at all came back: either they have no profile or no relay answered.
	// Reported as "no profile", which is what the card already renders as nothing.
	if (!updated && !name && !about && !nip05 && !website && !lud16 && !picture && !banner) return null;
	// hasAvatar/hasBanner stay the flags every consumer already reads (the users list
	// reserves its avatar column from them, the card decides its layout from them), so
	// they are derived here rather than adding a second way to ask the same question.
	return { name, about, nip05, website, lud16, picture, banner, hasAvatar: !!picture, hasBanner: !!banner, updated };
}

// did a background refresh actually change what we'd render? `prev === undefined`
// means this is the first load (callers handle that render themselves), so it's
// not a "change". otherwise the profile's revision token (kind-0 created_at) is
// the canonical signal - it bumps on every edit - plus any null<->profile flip.
export function profileChanged(prev, next) {
	if (prev === undefined) return false;
	if (!prev !== !next) return true; // gained or lost a profile entirely
	if (!prev && !next) return false;
	return (prev.updated || 0) !== (next.updated || 0);
}
