// What to call somebody: their chat name, their profile's, or whatever is known.

import { conversations, entries, profileCache } from "./state.js";

// The last name this pubkey used in chat, or "" - without the "anon" fallback
// displayNameForPubkey applies, since "anon" is not a name anybody is impersonating.
export function chatNameFor(pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i];
		if (!e.system && e.pubkey && e.pubkey.toLowerCase() === pk) return e.who || "";
	}
	return conversations.get(pk)?.name || "";
}

// Names are compared the way a READER compares them, because that is who is being
// fooled. Case folds, width folds (so a fullwidth "ａlice" is "alice"), surrounding
// whitespace goes, and runs of inner whitespace collapse - all of which are the
// cheap tricks for making two names look identical in a chat line.
//
// It is deliberately not cleverer than that. Homoglyph folding (an "а" from
// Cyrillic) belongs here eventually, but a half-done version that catches some
// scripts and not others is worse than an honest exact match: it would say "verified
// different person" about a name it simply failed to fold.
export function normalizeName(name) {
	return String(name || "")
		.normalize("NFKC")
		.trim()
		.replace(/\s+/g, " ")
		.toLowerCase();
}

// Deliberately NOT displayNameForPubkey: that answers "what shall I call this
// person on screen" and falls back to "anon", which is exactly the wrong answer
// here. A mention either names somebody or admits it cannot.
export function knownMentionName(pk) {
	const cached = profileCache.get(pk);
	if (cached?.name) return cached.name;
	const chat = chatNameFor(pk);
	if (chat) return chat;
	const conv = conversations.get(pk);
	return conv?.name || "";
}

// Who wrote this note.
//
// The note's own name tag first, because that is what the author signed onto THIS
// post and no general answer about the person beats it. Everything after that is
// the general question, which displayNameForPubkey already answers - and answering
// it the same way is the point: the sheet's heading resolves a name the same way,
// so a row deciding differently would contradict the title above it, which is the
// bug this was written for.
export function noteAuthorName(n) {
	return (n.name || "").trim() || displayNameForPubkey(String(n.pubkey || ""));
}

// Best display name we know for a pubkey: their most recent chat handle, else a
// name we've stored on the conversation, else their nostr profile name, else "anon".
//
// The profile step was missing and it kept surfacing as the same bug in different
// clothes - "anon's favorites" over a list belonging to somebody the card had just
// named, a wall of "anon" under a notes sheet headed with a real name. All of it
// the same cause: this only knew people who had SPOKEN here, and somebody with a
// nostr profile who has never typed in this client is a stranger to it.
//
// Order matters and this one is deliberate. The chat handle wins because it is what
// this person is called HERE, and it is what the profile card leads with (see
// openProfileCard, which falls back to the profile only when there is no chat
// handle) - flipping them would make a title and the rows under it disagree, which
// is the thing being fixed. The profile is the fallback, not the answer.
//
// "anon" survives at the end because it is honest: burner keys are how bitchat
// works and plenty of people genuinely have no name anywhere.
export function displayNameForPubkey(pubkey) {
	const pk = pubkey.toLowerCase();
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i];
		if (!e.system && e.pubkey && e.pubkey.toLowerCase() === pk) return e.who;
	}
	const conv = conversations.get(pk);
	if (conv && conv.name) return conv.name;
	return (profileCache.get(pk)?.name || "").trim() || "anon";
}
