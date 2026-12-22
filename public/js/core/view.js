// Two things about the view that several parts ask: whether the feed is following along at
// the bottom, and whether this reader is an admin here.

export let autoScroll = true; // stick to the bottom; false once the user scrolls up to read history
export let iAmAdmin = false;

// autoScroll is changed from outside only through this
export function setAutoScroll(value) {
	autoScroll = value;
}

// iAmAdmin is changed from outside only through this
export function setIAmAdmin(value) {
	iAmAdmin = value;
}
