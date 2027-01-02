// A search box that floats over the top of a list: it tucks away as you scroll down and
// comes back as you scroll up, or reach the top, so it costs no room while you read.
//
// Only a scroll the reader made counts: the list also moves itself (new rows arriving, an
// anchor being restored), and that must not make the box blink in and out.
//
// Judged by how far it has gone since it last turned, not by one event's step: a slow
// drag moves a pixel or two at a time and still means what it says. And a scroll goes on
// being the reader's for as long as it coasts, however long ago the finger left.
const SHOW_PX = 6;
const TUCK_PX = 12;
const USER_SCROLL_MS = 500;

export function tuckOnScroll({ list, box, input }) {
	let lastTop = 0;
	let run = 0; // px since the last change of direction, down is positive
	let userAt = 0;
	for (const ev of ["wheel", "touchmove", "keydown", "mousedown"]) list.addEventListener(ev, () => (userAt = Date.now()), { passive: true });
	list.addEventListener(
		"scroll",
		() => {
			// inside the real range: iOS reports the bounce past either end, and springing back
			// from the bottom is not scrolling up
			const top = Math.max(0, Math.min(list.scrollTop, list.scrollHeight - list.clientHeight));
			const d = top - lastTop;
			lastTop = top;
			if (box.hidden) return;
			if (top <= 8) {
				run = 0;
				return void box.classList.remove("tucked");
			}
			const now = Date.now();
			if (now - userAt > USER_SCROLL_MS) return void (run = 0);
			userAt = now;
			if (!d) return;
			run = Math.sign(d) === Math.sign(run) ? run + d : d;
			if (run <= -SHOW_PX) box.classList.remove("tucked");
			else if (run >= TUCK_PX && document.activeElement !== input) box.classList.add("tucked");
		},
		{ passive: true },
	);
	return {
		// the list moved itself: start measuring from where it is now
		moved() {
			lastTop = list.scrollTop;
		},
		// asked for by a tap: a fling still coasting downward must not tuck it straight away again
		show() {
			userAt = 0;
			box.classList.remove("tucked");
		},
	};
}
