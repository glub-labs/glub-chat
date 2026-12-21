// bitchat - behaviour (see the theme module contract at the top of js/themes.js).
//
// The classic terminal, touched lightly: the one thing it does is let the connection
// dot answer the room - a short pulse each time a line arrives live, so the dot reads
// as a heartbeat as well as a status. css: "the pulse".
//
// The class goes on #status rather than on the dot: the dot is redrawn whenever the
// status text changes, and a class on the old element would be dropped mid-pulse.

const PULSE_MS = 650;
let timer = 0;

function pulse() {
	const status = document.getElementById("status");
	if (!status || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	status.classList.remove("bcPing");
	void status.offsetWidth; // restart the animation if it is mid-pulse
	status.classList.add("bcPing");
	clearTimeout(timer);
	timer = setTimeout(() => status.classList.remove("bcPing"), PULSE_MS);
}

export function on(event) {
	if (event === "message") pulse();
}

export function leave() {
	clearTimeout(timer);
	document.getElementById("status")?.classList.remove("bcPing");
}
