// THE DESKTOP: glub laid out as tiles on a screen with room for them.
//
//   +--------+------------------+----------+
//   |  map   |       chat       |   feed   |
//   |        |                  +----------+   settings, wallet and the rest take the
//   +--------+                  |  a DM or |   whole right-hand column while they are up
//   | monitor|                  | a stream |
//   +--------+------------------+----------+
//   | [map] [view feed] [messages] ...  clock |
//   +---------------------------------------+
//
// There is no second app here. The chat is the same #app column a phone gets, given
// side padding; the map and every other panel are the same .gate elements, pinned by
// css/desktop.css into the space that padding leaves. This file decides only WHICH
// tiles are up and which panel is on top in the right-hand one, and draws the bar.
//
// Every gap between tiles drags to resize; a double click puts it back.
// alt+1..8 (ctrl on a mac) press the bar's buttons, and alt+0 goes to the chat box.
//
// Tiles, not floating windows: nothing overlaps, nothing is lost off the edge, and
// there is no drag or stacking code running while you read.
//
// On or off is the `desk` class on <html>, set before first paint by the script at the
// top of <body> (so the chat never jumps) and kept true here as the window resizes.
//
// Hooks for themes (see the tokens at the top of css/desktop.css): .deskFrame,
// .deskPane, .deskSplit, .deskBar, .deskTask, .deskReadout, .deskClock.

const STORAGE_PANELS = "glub_desk_panels"; // { map, feed, monitor: bool } - what to reopen
const STORAGE_SIZES = "glub_desk_widths"; // { map?, side?, mon?, low?: px } - only what was dragged
const EDGES = ["map", "side", "mon", "low"]; // two widths, then two heights
const isRow = (k) => k === "mon" || k === "low";
// the smallest each still works at; `over` is whatever sits above a lower tile
const MIN = { map: 280, side: 320, chat: 380, mon: 130, low: 200, over: 200 };
const MAC = /Mac/.test(navigator.platform || "");
const FEED_BY_DEFAULT_MIN = 1360; // narrower than this, a first visit gets map and chat
const MONITOR_BY_DEFAULT_MIN = 800; // shorter than this, the map keeps its column

function readSizes() {
	const out = {};
	try {
		const v = JSON.parse(localStorage.getItem(STORAGE_SIZES) || "null") || {};
		for (const k of EDGES) if (Number.isFinite(v[k]) && v[k] > 0) out[k] = v[k];
	} catch {}
	return out;
}

function readPanels() {
	const tall = window.innerHeight >= MONITOR_BY_DEFAULT_MIN;
	try {
		const v = JSON.parse(localStorage.getItem(STORAGE_PANELS) || "null");
		if (v && typeof v === "object") {
			// somebody who arranged this before the monitor existed, and shut the map, meant
			// for that column to be gone
			return { map: v.map !== false, feed: v.feed !== false, monitor: v.monitor ?? (v.map !== false && tall) };
		}
	} catch {}
	return { map: true, feed: window.innerWidth >= FEED_BY_DEFAULT_MIN, monitor: tall };
}

// `map`, `feed` and `monitor` are { gate, open, close }; `tasks` are the bar's buttons in order:
// { key, label(), gates: [elements], open(), close(), badge?(), low? } - `low` for a
// conversation, which opens under the feed instead of over it. `panes` is every gate
// that lives in the right-hand tile, whether or not it has a button; `clear` closes the
// ones that have none (a card, the user list) and were only passing through.
export function createDesktop({ app, map, monitor, feed, panes, tasks, clear, enabled, readout, focusChat, onEnter, onLeave }) {
	const root = document.documentElement;
	const query = window.matchMedia(window.GLUB_DESK_QUERY || "not all");
	const shown = (g) => g.classList.contains("show");
	// the left-hand column: the map and the monitor. Everything else is the right's.
	const left = [map.gate, monitor.gate];
	const leftUp = () => left.some(shown);
	const isLeft = (task) => left.includes(task.gates[0]);
	const lows = tasks.filter((task) => task.low).flatMap((task) => task.gates);
	const stacked = () => shown(feed.gate) && lows.some(shown);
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
	app.append(frame, bar, monitor.gate);
	for (const g of lows) g.classList.add("deskLow");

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

	// --- sizes ----------------------------------------------------------------------
	//
	// Four edges drag: the two columns beside the chat, and inside each the line between
	// its upper tile and its lower one (map over monitor, feed over a conversation).
	//
	// `wanted` is what the reader dragged to, and is never changed by anything else. What
	// is applied is that, fitted to the window as it is now: the chat keeps a usable
	// column, so a width chosen on a big monitor gives way on a small one and comes back.
	const wanted = readSizes();
	const probes = {};
	const splits = {};
	const applied = {};
	for (const k of EDGES) {
		probes[k] = document.createElement("i");
		probes[k].className = "deskProbe";
		probes[k].style.width = `var(--desk-${k}-w)`;
		const s = (splits[k] = document.createElement("div"));
		s.className = "deskSplit";
		s.dataset.side = k;
		s.tabIndex = 0;
		s.setAttribute("role", "separator");
		s.setAttribute("aria-orientation", isRow(k) ? "horizontal" : "vertical");
		wireSplit(s, k);
		probes[k].hidden = s.hidden = true;
		app.append(probes[k], s);
	}

	const gapPx = () => parseFloat(getComputedStyle(bar).paddingLeft) || 8; // the bar is inset by --desk-gap
	// how much there is to share out: across, what the chat can spare; down, a column
	const roomAcross = () =>
		// the window's width, not #app's: tiles too wide for it stretch #app itself
		root.clientWidth - MIN.chat - gapPx() * (2 + (leftUp() ? 1 : 0) + (panes.some(shown) ? 1 : 0));
	// (the window's height for the same reason: #app is sized after this runs)
	const roomDown = () => root.clientHeight - bar.offsetHeight - 3 * gapPx();
	const maxOf = (k) => {
		if (k === "mon") return roomDown() - MIN.over;
		if (k === "low") return roomDown() - MIN.over;
		const other = k === "map" ? "side" : "map";
		const otherUp = other === "map" ? leftUp() : panes.some(shown);
		return roomAcross() - (otherUp ? applied[other] : 0);
	};

	function fit() {
		if (!on) return;
		const up = { map: leftUp(), side: panes.some(shown) };
		const room = roomAcross();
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
		const half = { mon: probes.mon.offsetWidth, low: Math.round(roomDown() * 0.55) };
		for (const k of ["mon", "low"]) w[k] = Math.max(MIN[k], Math.min(Math.round(wanted[k] ?? half[k]), maxOf(k)));
		for (const k of EDGES) {
			if (applied[k] === w[k]) continue;
			applied[k] = w[k];
			root.style.setProperty(`--desk-${k}-now`, `${w[k]}px`);
			splits[k].setAttribute("aria-valuenow", String(w[k]));
		}
	}

	// The edge being moved stops where a neighbour would get too small, rather than
	// pushing the tile beyond it: only the thing under your hand moves.
	function setSize(k, px) {
		fit();
		wanted[k] = Math.round(Math.max(MIN[k], Math.min(px, maxOf(k))));
		fit();
	}
	// the chat's own column changed width without the window doing so
	const settle = () => window.dispatchEvent(new Event("resize"));
	function saveSizes() {
		try {
			localStorage.setItem(STORAGE_SIZES, JSON.stringify(wanted));
		} catch {}
		settle();
	}

	function wireSplit(s, k) {
		const dir = k === "map" ? 1 : -1; // every other tile grows left, or up
		const at = (e) => (isRow(k) ? e.clientY : e.clientX);
		let drag = null;
		let raf = 0;
		const move = () => {
			raf = 0;
			if (drag) setSize(k, drag.size + (drag.now - drag.from) * dir);
		};
		s.addEventListener("pointerdown", (e) => {
			if (e.button !== 0) return;
			e.preventDefault(); // keeps the text box you were in focused, too
			s.setPointerCapture(e.pointerId);
			drag = { from: at(e), now: at(e), size: applied[k] };
			s.classList.add("dragging");
			root.classList.add("deskSizing");
		});
		s.addEventListener("pointermove", (e) => {
			if (!drag) return;
			drag.now = at(e);
			raf ||= requestAnimationFrame(move); // one layout a frame, however fast the mouse reports
		});
		s.addEventListener("lostpointercapture", () => {
			if (!drag) return;
			cancelAnimationFrame(raf);
			const moved = drag.now !== drag.from;
			if (moved) move();
			raf = 0;
			drag = null;
			s.classList.remove("dragging");
			root.classList.remove("deskSizing");
			if (moved) saveSizes();
		});
		s.addEventListener("dblclick", () => {
			delete wanted[k];
			fit();
			saveSizes();
		});
		s.addEventListener("keydown", (e) => {
			const step = (isRow(k) ? { ArrowUp: -16, ArrowDown: 16 } : { ArrowLeft: -16, ArrowRight: 16 })[e.key];
			if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
			e.preventDefault();
			setSize(k, applied[k] + step * dir);
			saveSizes();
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
		if (!on || !shown(g)) return;
		g.style.zIndex = String(100 + ++order);
		hideCovered();
	};

	// what the reader can actually see in the right-hand column: the top pane, or the feed
	// and the conversation under it
	const inView = () => {
		const t = top();
		if (!stacked() || (t !== feed.gate && !lows.includes(t))) return [t];
		return [feed.gate, ...lows.filter(shown)];
	};

	// A pane with another right on top of it is not drawn at all: tiles are glass in some
	// themes, and what is behind one would show through the words on it. It stays open,
	// scrolled where it was.
	function hideCovered() {
		const view = inView();
		const low = lows.filter((g) => view.includes(g)).sort((a, b) => b.style.zIndex - a.style.zIndex)[0];
		for (const g of panes) g.toggleAttribute("data-covered", on && shown(g) && !(view.includes(g) && (!lows.includes(g) || g === low)));
	}

	// A button brings its panel up, or puts it away if it is already the one you see.
	// The feed is the resting layer of that tile: other panels open over it and closing
	// them comes back to it, while two of the others never pile up on each other.
	function press(task) {
		const up = task.gates.filter(shown);
		if (up.length && (isLeft(task) || up.some((g) => inView().includes(g)))) {
			task.close();
			return;
		}
		if (!isLeft(task)) makeRoom(task);
		if (up.length) for (const g of up) raise(g);
		else task.open();
		sync();
	}

	// put away whatever else is in the side tile, bar the feed, which stays underneath -
	// or a conversation, when it is the feed that is coming: those two share the column
	function makeRoom(task) {
		clear();
		for (const other of tasks) {
			if (other === task || isLeft(other) || other.gates.includes(feed.gate)) continue;
			if (other.low && task.gates.includes(feed.gate)) continue;
			if (other.gates.some(shown)) other.close();
		}
	}

	function sync() {
		const was = root.className;
		root.classList.toggle("deskLeft", on && leftUp());
		root.classList.toggle("deskMon", on && left.every(shown));
		root.classList.toggle("deskStack", on && stacked());
		root.classList.toggle("deskSide", on && panes.some(shown));
		hideCovered();
		if (!on) return;
		if (root.className !== was) {
			fit();
			settle();
		}
		if (!top()) order = 0;
		const view = inView();
		for (const { task, b } of buttons) {
			const open = task.gates.some(shown);
			b.classList.toggle("open", open);
			b.classList.toggle("front", open && (isLeft(task) || task.gates.some((g) => view.includes(g))));
			b.setAttribute("aria-pressed", String(open));
		}
		if (started) {
			try {
				localStorage.setItem(STORAGE_PANELS, JSON.stringify({ map: shown(map.gate), feed: shown(feed.gate), monitor: shown(monitor.gate) }));
			} catch {}
		}
	}

	// Panels are opened and closed from all over the app, so the layout follows the one
	// thing they have in common - the `show` class - instead of asking each to report.
	const watcher = new MutationObserver((records) => {
		for (const r of records) {
			const g = r.target;
			const was = ` ${r.oldValue || ""} `.includes(" show ");
			if (!left.includes(g) && shown(g) && !was) raise(g);
			else if (!shown(g)) g.style.zIndex = "";
		}
		sync();
	});
	for (const g of [...left, ...panes]) watcher.observe(g, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });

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
		if (want.monitor) monitor.open();
		if (want.feed && !panes.some(shown)) feed.open();
	}

	// the window crossed the size a desktop needs, or the setting changed
	function apply() {
		const next = enabled() && query.matches;
		root.classList.toggle("desk", next);
		frame.hidden = bar.hidden = !next;
		for (const k of EDGES) probes[k].hidden = splits[k].hidden = !next;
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
			monitor.close();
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
