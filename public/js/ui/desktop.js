// THE DESKTOP: glub laid out as tiles on a screen with room for them.
//
//   +--------+------------------+----------+
//   |  map   |       chat       |   pane   |
//   |        |                  | (feed, DMs, settings, ...)
//   +--------+------------------+----------+
//   | [map] [view feed] [messages] ...  clock |
//   +---------------------------------------+
//
// There is no second app here. The chat is the same #app column a phone gets, given
// side padding; the map and every other panel are the same .gate elements, pinned by
// css/desktop.css into the space that padding leaves. This file decides only WHICH
// tiles are up and which panel is on top in the right-hand one, and draws the bar.
//
// The two gaps beside the chat drag to resize; a double click puts a width back.
// alt+1..7 (ctrl on a mac) press the bar's buttons, and alt+0 goes to the chat box.
//
// Tiles, not floating windows: nothing overlaps, nothing is lost off the edge, and
// there is no drag or stacking code running while you read.
//
// On or off is the `desk` class on <html>, set before first paint by the script at the
// top of <body> (so the chat never jumps) and kept true here as the window resizes.
//
// Hooks for themes (see the tokens at the top of css/desktop.css): .deskFrame,
// .deskPane, .deskSplit, .deskBar, .deskTask, .deskReadout, .deskClock.

const STORAGE_PANELS = "glub_desk_panels"; // { map: bool, feed: bool } - what to reopen
const STORAGE_WIDTHS = "glub_desk_widths"; // { map?: px, side?: px } - only what was dragged
const MIN = { map: 280, side: 320, chat: 380 }; // the narrowest each still works at
const MAC = /Mac/.test(navigator.platform || "");
const FEED_BY_DEFAULT_MIN = 1360; // narrower than this, a first visit gets map and chat

function readWidths() {
	const out = {};
	try {
		const v = JSON.parse(localStorage.getItem(STORAGE_WIDTHS) || "null") || {};
		for (const k of ["map", "side"]) if (Number.isFinite(v[k]) && v[k] > 0) out[k] = v[k];
	} catch {}
	return out;
}

function readPanels() {
	try {
		const v = JSON.parse(localStorage.getItem(STORAGE_PANELS) || "null");
		if (v && typeof v === "object") return { map: v.map !== false, feed: v.feed !== false };
	} catch {}
	return { map: true, feed: window.innerWidth >= FEED_BY_DEFAULT_MIN };
}

// `map` and `feed` are { gate, open, close }; `tasks` are the bar's buttons in order:
// { key, label(), gates: [elements], open(), close(), badge?() }. `panes` is every gate
// that lives in the right-hand tile, whether or not it has a button; `clear` closes the
// ones that have none (a card, the user list) and were only passing through.
export function createDesktop({ app, map, feed, panes, tasks, clear, enabled, readout, focusChat, onEnter, onLeave }) {
	const root = document.documentElement;
	const query = window.matchMedia(window.GLUB_DESK_QUERY || "not all");
	const shown = (g) => g.classList.contains("show");
	let started = false;
	let on = false;
	let order = 0; // counts up as panes open: the last one opened is the one on top

	const frame = document.createElement("div");
	frame.className = "deskFrame";
	frame.setAttribute("aria-hidden", "true");
	const bar = document.createElement("nav");
	bar.className = "deskBar";
	const list = document.createElement("div");
	list.className = "deskTasks";
	const status = document.createElement("span");
	status.className = "deskReadout";
	const clock = document.createElement("time");
	clock.className = "deskClock";
	bar.append(list, status, clock);
	// hidden by attribute, not by desktop.css: a phone never loads that sheet
	frame.hidden = bar.hidden = true;
	app.append(frame, bar);

	const buttons = tasks.map((task, i) => {
		const b = document.createElement("button");
		b.type = "button";
		b.className = "deskTask";
		b.dataset.task = task.key;
		b.title = `${MAC ? "ctrl" : "alt"}+${i + 1}`;
		const label = document.createElement("span");
		const badge = document.createElement("span");
		badge.className = "deskBadge";
		badge.hidden = true;
		b.append(label, badge);
		b.addEventListener("click", () => press(task));
		list.append(b);
		return { task, b, label, badge };
	});

	for (const g of panes) {
		g.classList.add("deskPane");
		// On a phone a tap on the backdrop closes a panel. In a tile that same strip is
		// just the panel's own margin, so a click there must do nothing.
		g.addEventListener("click", (e) => on && e.target === g && e.stopImmediatePropagation(), true);
	}
	map.gate.addEventListener("click", (e) => on && e.target === map.gate && e.stopImmediatePropagation(), true);

	// --- widths ---------------------------------------------------------------------
	//
	// `wanted` is what the reader dragged to, and is never changed by anything else. What
	// is applied is that, fitted to the window as it is now: the chat keeps a usable
	// column, so a width chosen on a big monitor gives way on a small one and comes back.
	const wanted = readWidths();
	const probes = {};
	const splits = {};
	const applied = {};
	for (const k of ["map", "side"]) {
		probes[k] = document.createElement("i");
		probes[k].className = "deskProbe";
		probes[k].style.width = `var(--desk-${k}-w)`;
		const s = (splits[k] = document.createElement("div"));
		s.className = "deskSplit";
		s.dataset.side = k;
		s.tabIndex = 0;
		s.setAttribute("role", "separator");
		s.setAttribute("aria-orientation", "vertical");
		wireSplit(s, k);
		app.append(probes[k], s);
	}

	function fit() {
		if (!on) return;
		const up = { map: shown(map.gate), side: panes.some(shown) };
		const gap = parseFloat(getComputedStyle(bar).paddingLeft) || 8; // the bar is inset by --desk-gap
		// the window's width, not #app's: tiles too wide for it stretch #app itself
		const room = root.clientWidth - MIN.chat - gap * (2 + (up.map ? 1 : 0) + (up.side ? 1 : 0));
		const w = {};
		for (const k of ["map", "side"]) w[k] = Math.max(MIN[k], Math.round(wanted[k] ?? probes[k].offsetWidth));
		// too much for this window: the wider side gives first, never past its minimum
		if (up.map && up.side) {
			let over = w.map + w.side - room;
			for (const k of w.map > w.side ? ["map", "side"] : ["side", "map"]) {
				if (over <= 0) break;
				const give = Math.min(over, w[k] - MIN[k]);
				w[k] -= give;
				over -= give;
			}
		} else {
			for (const k of ["map", "side"]) if (up[k]) w[k] = Math.max(MIN[k], Math.min(w[k], room));
		}
		for (const k of ["map", "side"]) {
			if (applied[k] === w[k]) continue;
			applied[k] = w[k];
			root.style.setProperty(`--desk-${k}-now`, `${w[k]}px`);
			splits[k].setAttribute("aria-valuenow", String(w[k]));
		}
		return { up, room };
	}

	// The edge being moved stops where the chat would get too narrow, rather than pushing
	// the tile on the far side: only the thing under your hand moves.
	function setWidth(k, px) {
		const other = k === "map" ? "side" : "map";
		const { up, room } = fit();
		const max = room - (up[other] ? applied[other] : 0);
		wanted[k] = Math.round(Math.max(MIN[k], Math.min(px, max)));
		fit();
	}
	// the chat's own column changed width without the window doing so
	const settle = () => window.dispatchEvent(new Event("resize"));
	function saveWidths() {
		try {
			localStorage.setItem(STORAGE_WIDTHS, JSON.stringify(wanted));
		} catch {}
		settle();
	}

	function wireSplit(s, k) {
		const dir = k === "map" ? 1 : -1; // the right-hand tile grows leftwards
		let drag = null;
		let raf = 0;
		const move = () => {
			raf = 0;
			if (drag) setWidth(k, drag.w + (drag.x - drag.from) * dir);
		};
		s.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			e.preventDefault(); // keeps the text box you were in focused, too
			s.setPointerCapture(e.pointerId);
			drag = { from: e.clientX, x: e.clientX, w: applied[k], before: wanted[k] };
			s.classList.add("dragging");
			root.classList.add("deskSizing");
		});
		s.addEventListener("pointermove", (e) => {
			if (!drag) return;
			drag.x = e.clientX;
			raf ||= requestAnimationFrame(move); // one layout a frame, however fast the mouse reports
		});
		s.addEventListener("lostpointercapture", () => {
			if (!drag) return;
			cancelAnimationFrame(raf);
			const moved = drag.x !== drag.from;
			if (moved) move();
			raf = 0;
			drag = null;
			s.classList.remove("dragging");
			root.classList.remove("deskSizing");
			if (moved) saveWidths();
		});
		s.addEventListener("dblclick", () => {
			delete wanted[k];
			fit();
			saveWidths();
		});
		s.addEventListener("keydown", (e) => {
			const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
			if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
			e.preventDefault();
			setWidth(k, applied[k] + step * dir);
			saveWidths();
		});
	}
	window.addEventListener("resize", fit);

	// --- keys -----------------------------------------------------------------------
	// Ctrl on a mac, where option+digit types characters people need ([ and | on many
	// layouts); alt elsewhere, and never AltGr, for the same reason. By physical key, so
	// it is the number row on every layout.
	document.addEventListener("keydown", (e) => {
		if (!on || !started || e.repeat || e.shiftKey || e.metaKey || e.getModifierState?.("AltGraph")) return;
		if (MAC ? !e.ctrlKey || e.altKey : !e.altKey || e.ctrlKey) return;
		const n = /^Digit([0-9])$/.exec(e.code)?.[1];
		if (n === undefined || (n !== "0" && !tasks[n - 1])) return;
		e.preventDefault(); // some browsers switch tabs with these
		// a popup over the whole window is asking something: answer that first
		if ([...app.querySelectorAll(".gate.show")].some((g) => g !== map.gate && !panes.includes(g))) return;
		if (n === "0") focusChat();
		else press(tasks[n - 1]);
	});

	const top = () => panes.filter(shown).sort((a, b) => (Number(b.style.zIndex) || 0) - (Number(a.style.zIndex) || 0))[0] || null;
	const raise = (g) => {
		if (on && shown(g)) g.style.zIndex = String(100 + ++order);
	};

	// A button brings its panel up, or puts it away if it is already the one you see.
	// The feed is the resting layer of that tile: other panels open over it and closing
	// them comes back to it, while two of the others never pile up on each other.
	function press(task) {
		const up = task.gates.filter(shown);
		if (up.length && (task.gates.includes(map.gate) || up.includes(top()))) {
			task.close();
			return;
		}
		if (!task.gates.includes(map.gate)) makeRoom(task);
		if (up.length) for (const g of up) raise(g);
		else task.open();
		sync();
	}

	// put away whatever else is in the side tile, bar the feed underneath
	function makeRoom(task) {
		clear();
		for (const other of tasks) {
			if (other !== task && !other.gates.includes(map.gate) && !other.gates.includes(feed.gate) && other.gates.some(shown)) other.close();
		}
	}

	function sync() {
		const was = root.className;
		root.classList.toggle("deskMap", on && shown(map.gate));
		root.classList.toggle("deskSide", on && panes.some(shown));
		if (!on) return;
		if (root.className !== was) {
			fit();
			settle();
		}
		const front = top();
		if (!front) order = 0;
		for (const { task, b } of buttons) {
			const open = task.gates.some(shown);
			b.classList.toggle("open", open);
			b.classList.toggle("front", open && (task.gates.includes(map.gate) || task.gates.includes(front)));
			b.setAttribute("aria-pressed", String(open));
		}
		if (started) {
			try {
				localStorage.setItem(STORAGE_PANELS, JSON.stringify({ map: shown(map.gate), feed: shown(feed.gate) }));
			} catch {}
		}
	}

	// Panels are opened and closed from all over the app, so the layout follows the one
	// thing they have in common - the `show` class - instead of asking each to report.
	const watcher = new MutationObserver((records) => {
		for (const r of records) {
			const g = r.target;
			const was = ` ${r.oldValue || ""} `.includes(" show ");
			if (g !== map.gate && shown(g) && !was) raise(g);
			else if (!shown(g)) g.style.zIndex = "";
		}
		sync();
	});
	for (const g of [map.gate, ...panes]) watcher.observe(g, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });

	const put = (el, text) => {
		if (el.textContent !== text) el.textContent = text;
	};
	function tick() {
		if (!on || !started || document.hidden) return; // the app is still loading until start()
		put(clock, new Date().toLocaleTimeString([], { hour12: false }));
		put(status, readout());
		for (const { task, label, badge } of buttons) {
			put(label, task.label()); // read each time: the language can change under us
			const n = task.badge ? task.badge() : 0;
			badge.hidden = !n;
			if (n) put(badge, n > 99 ? "99+" : String(n));
		}
	}
	setInterval(tick, 1000);
	document.addEventListener("visibilitychange", tick);

	function open() {
		const want = readPanels();
		if (want.map && !shown(map.gate)) map.open();
		if (want.feed && !panes.some(shown)) feed.open();
	}

	// the window crossed the size a desktop needs, or the setting changed
	function apply() {
		const next = enabled() && query.matches;
		root.classList.toggle("desk", next);
		frame.hidden = bar.hidden = !next;
		if (next === on) return;
		const wasStarted = started;
		started = false; // what follows is us moving things, not the reader choosing
		on = next;
		if (on) {
			for (const g of panes) raise(g);
			onEnter();
			if (wasStarted) open();
		} else {
			// the tiles would become full-screen panels stacked over the chat
			map.close();
			for (const task of tasks) if (task.gates.some(shown)) task.close();
			for (const g of panes) g.style.zIndex = "";
			onLeave();
		}
		sync();
		started = wasStarted;
		tick();
		window.dispatchEvent(new Event("resize"));
	}
	query.addEventListener("change", apply);
	apply();

	return {
		get on() {
			return on;
		},
		possible: () => query.matches,
		apply,
		raise,
		// about to open something in the side tile that belongs to this button
		makeRoom: (key) => makeRoom(tasks.find((task) => task.key === key)),
		// called once the app has finished opening whatever the url asked for
		start() {
			if (on) open();
			started = true;
			sync();
			tick();
		},
	};
}
