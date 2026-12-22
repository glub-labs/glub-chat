// NOTICES: small cards in the corner of the chat for something that happened somewhere
// you are not looking - a DM, a mention in another channel. Desktop only: a phone has no
// corner to spare, and says the same things with its pills and a line in the feed.
//
// One card per source. A second message from the same person counts up on the card that
// is already there instead of adding another, and only a few are ever up at once, so a
// busy room cannot cover the chat. What is allowed to announce itself at all is decided
// by the callers in app.js, which already ration it.
//
// Hooks for themes: .deskNote (with data-kind "dm" | "request" | "ping"), .deskNoteFrom,
// .deskNoteText, and the --desk-note-* tokens in css/desktop.css.

const MAX = 3;
const STAY_MS = 8000;

// `closeLabel()` names the dismiss button in the current language.
export function createNotices({ host, closeLabel }) {
	const notes = new Map(); // key -> { el, count, left, since, timer, open }
	const box = document.createElement("div");
	box.className = "deskNotes";
	box.setAttribute("role", "status");
	box.hidden = true;
	host.append(box);
	let hover = false;

	const running = () => !hover && !document.hidden;
	function hold(n) {
		if (!n.timer) return;
		clearTimeout(n.timer);
		n.timer = null;
		n.left -= Date.now() - n.since;
	}
	function run(key, n) {
		if (n.timer || !running()) return;
		n.since = Date.now();
		n.timer = setTimeout(() => dismiss(key), Math.max(1500, n.left));
	}
	// the clock stops while they are being read, and while the tab is in the background:
	// one that came and went unseen would have told you nothing
	const sync = () => {
		for (const [key, n] of notes) running() ? run(key, n) : hold(n);
	};
	const setHover = (v) => {
		hover = v;
		sync();
	};
	box.addEventListener("pointerenter", () => setHover(true));
	box.addEventListener("pointerleave", () => setHover(false));
	document.addEventListener("visibilitychange", sync);

	function dismiss(key) {
		const n = notes.get(key);
		if (!n) return;
		clearTimeout(n.timer);
		notes.delete(key);
		n.el.remove();
		// a card taken from under the pointer never reports it leaving
		if (!notes.size) {
			hover = false;
			box.hidden = true;
		}
	}

	// `from` is html the caller has already escaped (a name in its colours); `text` is
	// what they wrote, and is only ever set as text.
	function show({ key, kind, from, text, open }) {
		let n = notes.get(key);
		if (!n) {
			const el = document.createElement("div");
			el.className = "deskNote";
			el.innerHTML =
				'<button type="button" class="deskNoteGo"><span class="deskNoteFrom"></span><span class="deskNoteText"></span></button>' +
				'<button type="button" class="deskNoteX">×</button>';
			n = { el, count: 0, timer: null };
			el.querySelector(".deskNoteGo").addEventListener("click", () => {
				const go = n.open;
				dismiss(key);
				go();
			});
			el.querySelector(".deskNoteX").addEventListener("click", () => dismiss(key));
			notes.set(key, n);
			box.hidden = false;
			box.append(el);
			if (notes.size > MAX) dismiss(notes.keys().next().value);
		}
		hold(n);
		n.count += 1;
		n.open = open;
		n.left = STAY_MS;
		n.el.dataset.kind = kind;
		n.el.querySelector(".deskNoteFrom").innerHTML = from + (n.count > 1 ? ` <b class="deskNoteCount">${n.count}</b>` : "");
		n.el.querySelector(".deskNoteText").textContent = text;
		n.el.querySelector(".deskNoteX").setAttribute("aria-label", closeLabel());
		run(key, n);
	}

	return {
		show,
		dismiss,
		has: (key) => notes.has(key),
		clear: () => [...notes.keys()].forEach(dismiss),
	};
}
