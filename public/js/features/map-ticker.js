// The stream's chat, going by over the top of the globe one message after another, like
// talk on a radio (see map-tour.js). Above the logo, clear of the corner a trip lands in.

const CROSS_MS = 11_000; // for the width of the frame
const GAP = 0.07; // between one and the next, in parts of it
const WAITING = 10; // more than this behind and the oldest are let go

export function createTicker(stage) {
	const box = document.createElement("div");
	box.className = "mapTicker";
	box.setAttribute("aria-hidden", "true");
	stage.append(box);
	let queue = [];
	let busy = false;

	function next() {
		const msg = queue.shift();
		if (!msg) return void (busy = false);
		busy = true;
		const line = document.createElement("div");
		line.className = "mapTick";
		line.dataset.from = msg.name.toLowerCase();
		const who = document.createElement("b");
		who.textContent = msg.name;
		line.append(who, msg.text);
		box.append(line);
		const w = box.clientWidth || 1;
		const own = line.offsetWidth;
		const speed = w / CROSS_MS;
		const run = line.animate([{ transform: `translateX(${w}px)` }, { transform: `translateX(${-own}px)` }], { duration: (w + own) / speed });
		run.onfinish = () => line.remove();
		setTimeout(next, (own + w * GAP) / speed);
	}

	return {
		say(msg) {
			queue.push(msg);
			queue = queue.slice(-WAITING);
			if (!busy) next();
		},
		// everything, or everything from one name, off the air this moment
		hush(name = "") {
			queue = name ? queue.filter((m) => m.name.toLowerCase() !== name) : [];
			for (const el of [...box.children]) if (!name || el.dataset.from === name) el.remove();
		},
	};
}
