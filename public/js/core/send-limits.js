// How fast this client may send, and how much spam it has turned away.

import { createMessageRateLimiter, createPresenceRateLimiter } from "../ratelimit.js";

// inbound anti-spam (see ratelimit.js): iOS bitchat's dual token buckets on
// chat, a looser sender-only bucket on presence. our own events always pass -
// filtering must never eat the echo that confirms a send. stats surface via
// the glubSpamStats() console helper.
export const chatLimiter = createMessageRateLimiter();
export const presenceLimiter = createPresenceRateLimiter();
export const spamStats = { mined: 0, presenceDrops: 0, powDrops: 0, blockedRelay: 0, geoDrops: 0 };
window.glubSpamStats = () => ({ ...chatLimiter.stats, ...spamStats });
