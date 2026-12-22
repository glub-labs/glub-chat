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
// Tiles, not floating windows: nothing overlaps, nothing is lost off the edge, and
// there is no drag or stacking code running while you read.
//
// On or off is the `desk` class on <html>, set before first paint by the script at the
// top of <body> (so the chat never jumps) and kept true here as the window resizes.
//
// Hooks for themes (see the tokens at the top of css/desktop.css): .deskFrame,
// .deskPane, .deskBar, .deskTask, .deskReadout, .deskClock.

const STORAGE_PANELS = "glub_desk_panels"; // { map: bool, feed: bool } - what to reopen
const FEED_BY_DEFAULT_MIN = 1360; // narrower than this, a first visit gets map and chat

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
export function createDesktop({ app, map, feed, panes, tasks, clear, enabled, readout, onEnter, onLeave }) {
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

	const buttons = tasks.map((task) => {
		const b = document.createElement("button");
		b.type = "button";
		b.className = "deskTask";
		b.dataset.task = task.key;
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
		if (!task.gates.includes(map.gate)) {
			clear();
			for (const other of tasks) {
				if (other !== task && !other.gates.includes(map.gate) && !other.gates.includes(feed.gate) && other.gates.some(shown)) other.close();
			}
		}
		if (up.length) for (const g of up) raise(g);
		else task.open();
		sync();
	}

	function sync() {
		root.classList.toggle("deskMap", on && shown(map.gate));
		root.classList.toggle("deskSide", on && panes.some(shown));
		if (!on) return;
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
		// called once the app has finished opening whatever the url asked for
		start() {
			if (on) open();
			started = true;
			sync();
			tick();
		},
	};
}
