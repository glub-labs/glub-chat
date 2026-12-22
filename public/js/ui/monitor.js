// THE MONITOR: a small desktop tile that says how the network is doing - messages a
// minute over the last half hour, the busiest channels, and how many relays answer.
// It only reads what the client already holds; it opens no socket and asks for nothing.
//
// Hooks for themes: .deskMonitor, .monSpark (its bars are fill: currentColor), .monRow,
// .monDot (.on), and the panel tokens in css/desktop.css.

const EVERY_MS = 5000;
const DOTS_MAX = 60; // past this many relays one dot each is a smear: a bar says it better

// read() -> { minutes: [count, oldest first], rate, channels: [{ geo, label, detail, loud }],
//             relays: { up, total, list?: [{ name, on }] } }
// text(key) gives this tile's words: title, exit, rate, busiest, empty, relays
export function createMonitor({ read, text, onChannel, onRelays, onClose }) {
	const el = document.createElement("section");
	el.id = "deskMonitor";
	el.className = "deskMonitor";
	el.hidden = true; // by attribute: a phone never loads the sheet that would hide it
	el.innerHTML =
		'<div class="usersHeader"><strong class="monTitle"></strong><button type="button" class="usersExit monExit"></button></div>' +
		'<div class="monBody">' +
		'<div class="monHead"><span class="monRateLabel"></span><b class="monRate"></b></div>' +
		'<svg class="monSpark" preserveAspectRatio="none" aria-hidden="true"></svg>' +
		'<div class="monHead monBusiest"></div><div class="monList"></div>' +
		'<button type="button" class="monRelays"><span class="monHead"><span class="monRelaysLabel"></span><b class="monRelaysN"></b></span><span class="monDots" aria-hidden="true"></span></button>' +
		"</div>";
	const $ = (c) => el.querySelector(c);
	const put = (c, s) => {
		if ($(c).textContent !== s) $(c).textContent = s;
	};
	$(".monExit").addEventListener("click", onClose);
	$(".monRelays").addEventListener("click", onRelays);
	const list = $(".monList");
	list.addEventListener("click", (e) => {
		const row = e.target.closest("[data-mon-geo]");
		if (row) onChannel(row.dataset.monGeo);
	});

	let timer = null;
	let drawn = "";
	function drawList(rows) {
		// a list that reshuffles under the pointer sends you to the wrong channel
		if (list.matches(":hover") || list.contains(document.activeElement)) return;
		const sig = JSON.stringify(rows);
		if (sig === drawn) return;
		drawn = sig;
		list.replaceChildren(
			...rows.map((r) => {
				const b = document.createElement("button");
				b.type = "button";
				b.className = `monRow${r.loud ? " loud" : ""}`;
				b.dataset.monGeo = r.geo;
				const name = document.createElement("span");
				name.className = "monGeo";
				name.textContent = r.label;
				const detail = document.createElement("span");
				detail.textContent = r.detail;
				b.append(name, detail);
				return b;
			}),
		);
		if (!rows.length) list.textContent = text("empty");
	}

	function draw() {
		if (!timer || document.hidden) return;
		const d = read();
		put(".monTitle", text("title"));
		put(".monExit", text("exit"));
		put(".monRateLabel", text("rate"));
		put(".monBusiest", text("busiest"));
		put(".monRelaysLabel", text("relays"));
		put(".monRate", String(d.rate));
		const n = d.minutes.length;
		const max = Math.max(4, ...d.minutes); // a lone message is a small bar, not a full one
		const svg = $(".monSpark");
		svg.setAttribute("viewBox", `0 0 ${n * 4} 100`);
		svg.innerHTML = d.minutes
			.map((c, i) => {
				const h = c ? Math.max(6, (c / max) * 100) : 2;
				return `<rect x="${i * 4}" y="${100 - h}" width="3" height="${h}"${c ? "" : ' class="none"'}/>`;
			})
			.join("");
		drawList(d.channels);
		// a percentage, to go with the bar; the count itself is on the chat's bar, and on
		// hover here. 100 only when it is all of them, 0 only when it is none.
		const { up, total } = d.relays;
		const pct = !total || !up ? 0 : up >= total ? 100 : Math.max(1, Math.floor((up / total) * 100));
		put(".monRelaysN", total ? `${pct}%` : "--");
		$(".monRelays").title = total ? `${up}/${total}` : "";
		const dots = $(".monDots");
		const each = d.relays.list && d.relays.list.length <= DOTS_MAX ? d.relays.list : null;
		dots.classList.toggle("bar", !each);
		const html = each
			? each.map((r) => `<i class="monDot${r.on ? " on" : ""}"></i>`).join("")
			: `<i style="width:${pct}%"></i>`;
		if (dots.dataset.html !== html) {
			dots.dataset.html = html;
			dots.innerHTML = html;
			// which one is down, for whoever wants to know
			if (each) each.forEach((r, i) => (dots.children[i].title = r.name));
		}
	}
	document.addEventListener("visibilitychange", draw);

	return {
		el,
		open() {
			el.hidden = false;
			el.classList.add("show");
			timer ||= setInterval(draw, EVERY_MS);
			draw();
		},
		close() {
			el.hidden = true;
			el.classList.remove("show");
			clearInterval(timer);
			timer = null;
		},
	};
}
