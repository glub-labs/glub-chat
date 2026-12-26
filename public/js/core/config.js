// Where the api is, and how often and how long things happen.

// the optional "server assist" history API. Same-origin "/api" by default
// (reverse-proxy it next to the static files); point window.GLUB_API_BASE at a
// separately-hosted instance to override. When assist is on and the api is
// healthy the client mirrors the api's buffer + live stream and uses relays for
// sending only; otherwise it runs as a pure client on direct relay subscriptions.
export const API_BASE = (typeof window !== "undefined" && window.GLUB_API_BASE ? String(window.GLUB_API_BASE) : "").replace(/\/+$/, "");
// HOW MUCH OF THE API'S HISTORY THE CLIENT TAKES.
//
// These used to be 600 and 600, which meant the client showed a fraction of what the
// api was already holding for it - and the gap was worst exactly where it was most
// visible. The api keeps at least API_PER_CHANNEL_MAX (120) messages PER CHANNEL, but the
// client only ever asked for the GLOBAL page, and a global page is deliberately
// balanced: no channel may be more than GLOBAL_CHANNEL_SHARE (a quarter) of it, so a
// room's depth is spread thin by design. Walking into a channel showed whatever slice
// of it had survived that balancing, while the full run sat on the server unasked for.
//
// So there are two numbers now, and the second one is the fix: a channel you FOCUS
// gets its own fetch (see mirrorChannel). The api holds a busy channel's whole day,
// which is more than anybody walking in wants to wait for, so it comes a page at a time:
// the newest on entry, the rest as you scroll up to it (see loadOlderChannel).
export const BUFFER_FETCH = 2000; // the global page mirrored on connect
export const CHANNEL_FETCH = 200; // one page of a focused channel's own history
export const ASSIST_FALLBACK_MS = 12_000; // grace period before a dead stream falls back to relays
export const ASSIST_MAINTAIN_MS = 30_000; // health re-check cadence (status freshness + recovery)
export const ASSIST_HEALTH_TIMEOUT_MS = 8_000; // a health probe must resolve so it can't hang init/the count
export const ACK_TIMEOUT_MS = 15_000; // wait this long for an echo before rebroadcasting
export const MAX_SEND_ATTEMPTS = 3; // initial broadcast + up to 2 quick automatic rebroadcasts
export const UNVERIFIED_RETRY_MIN_MS = 10_000; // once the quick attempts are spent, keep rechecking on a slower cadence
export const UNVERIFIED_RETRY_MAX_MS = 30_000;
export const ACK_LATENCY_TTL_MS = 4_000; // show the confirmed round-trip briefly, then let it fade away
export const PRESENCE_FRESH_MS = 5 * 60_000; // a user counts as "present" within this window (fresh message or presence)
export const PRESENCE_TICK_MS = 30_000; // re-evaluate presence/count on this cadence so stale users drop off without new activity
// how often WE announce our own presence in the channel we're viewing. a semi-
// random interval (per bitchat) so clients don't all heartbeat in lockstep.
export const PRESENCE_BROADCAST_MIN_MS = 47_000;
export const PRESENCE_BROADCAST_MAX_MS = 60_000;
export const MEDIA_MAX_MB = 10; // our own cap on a chat image; uploads in general allow 20 (see blossom.js)
export const MEDIA_MAX_DIMENSION = 2048; // static images are downscaled to fit this before upload
export const SYSTEM_TTL_MS = 7_000; // default lifetime of an ephemeral status notice before it fades
export const SYSTEM_TTL_SHORT_MS = 1_800; // a blink of feedback that erases itself fast (e.g. panic)
export const SYSTEM_TTL_LONG_MS = 30_000; // for notices worth reading unrushed (e.g. /help output)
// ...and longer again, for a notice that is a LIST you are meant to act on rather than a
// message you are meant to read. /help is a page you can re-summon in a keystroke; your
// censor list can run to CENSOR_LOCAL_MAX terms, and it is printed precisely so you can
// scan it for the one you want to remove and then type that. Thirty seconds is not long
// enough to read five hundred words, let alone decide about one of them. Still
// ephemeral - this is a status notice, not a message - just not rushed.
export const SYSTEM_TTL_REVIEW_MS = 180_000;
// How long a "* censored message *" placeholder stays before it fades out.
//
// It is a marker, not content: it exists so the room does not appear to have been
// silently edited - somebody said something, and you can see that a line was there.
// Once that has been seen it is clutter, and a filtered channel would otherwise fill
// with rows nobody can read.
//
// Ten seconds, down from forty-five. Long enough to register that a line was there and
// to tap it open if you want it, short enough that a filtered room reads as conversation
// rather than as a column of tombstones.
//
// The forty-five was set when placeholders appeared in the global feed as well - every
// channel at once, several filtered rooms stacking up - which is what made it feel
// permanent. Only a focused channel draws them now, so there is room to be more generous
// again; ten is kept because a marker that outlives what it marks is the failure mode
// worth avoiding, not the other one.
// Overridable so a test can watch the whole life of a censored line without waiting
// out forty-five seconds of it. Only read here, so the app has one value and a test
// has a faster one - a test that instead reached in and called dismissEntry would be
// checking that dismissEntry works, which was never in doubt.
export const CENSORED_TTL_MS = Number(window.GLUB_CENSOR_TTL_MS) > 0 ? Number(window.GLUB_CENSOR_TTL_MS) : 10_000;
export const SYSTEM_FADE_MS = 300; // fade-out duration before the faded line is removed (matches css)
