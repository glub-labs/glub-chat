// How much of anything: message lengths, how many lines are kept and drawn, and the
// thresholds the spam rules use.

// The buffer bound. Raised with the fetches above, and still a bound rather than
// none: every entry the current view shows also holds a DOM node, so an unbounded
// buffer is a tab that grows for as long as it is left open. Sized to carry the whole
// global mirror plus several channels' full depth on top of it, which is what the
// two fetch sizes above can actually deliver.
// Halved from 3000. The buffer is walked for a good many per-message questions (who
// is this, is their text held back, what is the oldest thing to evict), so its length
// is a cost paid on every arrival - and on a phone, three thousand lines of scrollback
// in a feed nobody reads back that far was the wrong side of that trade.
export const MAX_LINES = 1500;
// The channel you are in is counted apart, up to this many, so scrolling back through its
// day does not have to be paid for by every other channel (see trimBuffer).
export const CHANNEL_LINES = 2000;
// ...and how many of those are DRAWN at once. The rest stay in the buffer and are drawn
// a page at a time when the reader scrolls up to them (see renderOlderRows). Every row
// in the document is laid out, styled and hit-tested whether or not it is on screen, so
// this - not the buffer - is what a scroll or a view change actually pays for.
export const RENDER_MAX = 300;
export const RENDER_PAGE = 150;
export const NEAR_BOTTOM_PX = 60;
export const MAX_GEO_LEN = 12; // geohash precision tops out here; clip the prefix so a huge "g" tag can't flood a line
export const MAX_CHANNEL_LEN = 64; // /join accepts arbitrary channel strings; cap the length defensively
export const MAX_NAME_LEN = 22; // collapse longer names behind a "more" toggle
// Two different numbers, which used to be one and should never have been.
//
// MAX_MSG_LEN is the THRESHOLD: how long a message has to be before it collapses at
// all. Sized to agree with WALL_MAX_LINES - 15 lines at the ~40 columns a phone
// shows is ~600 characters - so the two caps describe the same message rather than
// contradicting each other.
//
// MSG_CLIP_LEN is how much of it you then SEE, and it is much smaller. Using one
// number for both meant a message that tripped the toggle still occupied the entire
// budget on the way to being collapsed: the "more" saved you nothing until the
// message was far past the limit, so a fifteen-line message and a fifty-line one
// both ate fifteen lines of screen. Now anything over the threshold shrinks to about
// six lines with a toggle, which is what a collapse is for.
export const MAX_MSG_LEN = 600;
export const MSG_CLIP_LEN = 240; // ~6 lines at 40 columns
export const MSG_CLIP_LINES = 6; // ...and 6 lines outright, for messages that are tall rather than long
export const HARD_MAX_MSG_LEN = 8000; // absolute ceiling, even when expanded, to bound DOM/memory
export const MAX_IMAGES_PER_MESSAGE = 6; // anti-flood: cap how many previews one message can spam in
export const MAX_FUTURE_SECS = 120; // drop events timestamped more than this far ahead (skewed/forged clocks)
// broadcast-spam suppression, GLOBAL feed only: a message present in the buffer
// as a big cluster of one content signature reads as a broadcast, not chat, so
// it's omitted from the aggregated global view (entering its channel still shows
// every copy - we just don't let the firehose be flooded). counted over the whole
// buffer with NO time window, so even a slow drip accumulates into a flag. two
// shapes, distinguished by tracking counts PER KEY:
//   flood - one key repeating the same message (any length): "still here" x30.
//   spray - a distinctive long message across many burner keys: temu copypasta.
export const SPAM_FLOOD_PER_KEY = 4; // one key sending the same signature this many times = flood (length-agnostic)
export const SPAM_SPRAY_TOTAL = 5; // the same signature across keys this many times = spray
export const SPAM_SPRAY_MIN_SIG = 24; // ...but the spray rule only fires on messages this long, so common short lines said by many people aren't caught
export const SPAM_SIG_MIN = 3; // ignore signatures shorter than this entirely (bare reactions / "gm" / punctuation)
