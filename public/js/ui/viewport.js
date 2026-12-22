// Keeping the field you are typing in clear of the keyboard.

// resolves env(safe-area-inset-*) to real pixels (getComputedStyle resolves env
// in computed padding) - the viewport probes below use it to catch ios lying
// about the bottom inset.
const insetProbe = document.createElement("div");
insetProbe.style.cssText =
	"position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
	"padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);";
document.body.appendChild(insetProbe);

export function measuredInsets() {
	const ps = getComputedStyle(insetProbe);
	return { top: parseFloat(ps.paddingTop) || 0, bottom: parseFloat(ps.paddingBottom) || 0 };
}

// --- keeping a focused field off the keyboard --------------------------------
//
// Every other input in this app is anchored to the bottom of a box that fitViewport
// resizes - the composer, the DM thread - so shrinking the app to the visible area
// is by itself enough to lift them clear of the keyboard. The settings fields are
// not. They sit part-way down a scrolling list, and shrinking that list moves its
// bottom edge UP past them instead of moving them: measured at 400x780 with the
// format box focused and the visible area dropped to 350, the list's box became
// 142-334 while the field stayed at 435-470 - a hundred pixels behind the keyboard.
//
// iOS does try to help, by panning the whole page to reveal a focused input. But
// fitViewport deliberately undoes that pan (the scrollTo(0, 0) below), because for a
// bottom-anchored composer the pan is the thing that breaks it. So this is the
// replacement for the pan, aimed at the scroller that actually needs it.
const FIELD_MARGIN = 12; // breathing room, so a field never sits flush to the edge

// the nearest ancestor that can actually scroll. Found by asking rather than by
// naming the panels, so a field added to some future scrolling sheet is covered by
// the same code that covers this one.
function scrollingAncestor(el) {
	for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
		const oy = getComputedStyle(p).overflowY;
		if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 1) return p;
	}
	return null;
}

export function keepFieldInView(el) {
	if (!el) return;
	const box = scrollingAncestor(el);
	if (!box) return;
	const b = box.getBoundingClientRect();
	const room = b.height - FIELD_MARGIN * 2;
	// The format editor is a preview, a box and a hint, and the reason to open it at
	// all is to watch the preview move as you type - so when the whole group fits in
	// what the keyboard has left, bring the group rather than the field. A box pinned
	// above the keyboard with its own preview scrolled off the top would satisfy the
	// letter of "visible" and none of the point. Groups too tall to fit (the nostr
	// profile editor, which is a banner and an avatar and five fields) fall back to
	// the field, which is all that can be shown anyway.
	const group = el.closest(".settingSub") || el;
	const target = group.getBoundingClientRect().height <= room ? group : el;
	const e = target.getBoundingClientRect();
	// Already comfortably inside is the common case and does nothing, which is what
	// makes this safe to call on every viewport event while a keyboard animates open.
	if (e.height > room) box.scrollTop += e.top - b.top - FIELD_MARGIN; // taller than the room: show its top, where the caret is
	else if (e.bottom > b.bottom - FIELD_MARGIN) box.scrollTop += e.bottom - b.bottom + FIELD_MARGIN;
	else if (e.top < b.top + FIELD_MARGIN) box.scrollTop -= b.top + FIELD_MARGIN - e.top;
}
