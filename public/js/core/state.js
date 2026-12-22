// The lists the whole app shares: the lines in the feed, who is around, what is waiting
// to send, profiles, conversations, and what the reader has revealed or hidden.

export const entries = []; // [{ ts, geo, system, pubkey, html, el }], ascending by ts - all received messages
export const revealedImages = new Set(); // "entryId:idx" keys for images tapped open
export const revealedMessages = new Set(); // entry ids of censored messages tapped open
// Entry ids you asked to hide yourself, from the action popup. The profanity list is
// a guess at what you'd rather not see; this is you saying so directly, so it applies
// to ANY message and not only a flagged one - including putting one back after you've
// revealed it, which reveal alone gave no way to undo.
export const hiddenMessages = new Set();

// pubkey -> { name, about, nip05, hasAvatar, updated } | null (null = looked up, none found)
export const profileCache = new Map();
export const profileFetchedAt = new Map(); // pubkey -> ms we last resolved it (drives stale-while-revalidate)
export const profileInflight = new Map(); // pubkey -> Promise (shared, so concurrent callers all get the result)

// presences we've detected from kind-20001 events on the relays we read (relay
// mode only - in assist mode the api tracks these and we fetch a snapshot).
// geo -> Map<pubkey, { name, teleport, createdAt, lastSeen }>. Used to list "lurkers" who
// announce their presence without sending a message.
export const presence = new Map();

// our own sent messages awaiting echo-back confirmation, keyed by event id:
// { event, firstSentAt, attempts, timer }. When a live source (the api stream or
// relays) replays the message we know it propagated; until then we rebroadcast
// the identical signed event (relays dedup by id) up to MAX_SEND_ATTEMPTS.
export const pending = new Map();
export const mutedChannels = new Set(); // /mute geohashes hidden from the global feed. session-only - never persisted, so a refresh clears them

// pubkey(lower) -> { pubkey, name, messages: [{ id, mine, content, ts, status }], unread, readSent:Set }
export const conversations = new Map();
