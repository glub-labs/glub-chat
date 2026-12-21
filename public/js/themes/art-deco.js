// art-deco - behaviour (see the theme module contract at the top of js/themes.js):
// the street behind the feed.
//
// Three photographs of 1950s main streets at night (themes/art-deco/street-N.webp),
// one picked at random each launch and held for the session. The last pick is
// remembered and skipped, so every reload is a walk to another corner - a plain
// random pick repeats a third of the time, which reads as "it never changes". The css frames it, keeps it drifting very slowly, and frosts a
// panel under every line so the conversation reads over the neon.

const STREETS = [
	// [file, where to anchor the crop - a phone shows a narrow slice of a wide photo,
	// so each one is held on its brightest stretch of signs]
	["street-1.webp", "38% 50%"],
	["street-2.webp", "30% 50%"],
	["street-3.webp", "34% 50%"],
];

const LAST = "glub_adstreet";
let street = null;
let pick = -1;

function choose() {
	let last = -1;
	try { last = Number(localStorage.getItem(LAST) ?? -1); } catch {}
	let n = Math.floor(Math.random() * (STREETS.length - 1));
	if (last >= 0 && last < STREETS.length && n >= last) n++;
	else if (!(last >= 0 && last < STREETS.length)) n = Math.floor(Math.random() * STREETS.length);
	try { localStorage.setItem(LAST, String(n)); } catch {}
	return n;
}

function mount() {
	if (street) return;
	if (pick < 0) pick = choose();
	const [file, focus] = STREETS[pick];
	street = document.createElement("div");
	street.id = "adStreet";
	street.setAttribute("aria-hidden", "true");
	street.innerHTML = `<div class="adPhoto" style="background-image:url('/themes/art-deco/${file}');background-position:${focus}"></div><div class="adVeil"></div>`;
	document.body.prepend(street);
}

export function enter() {
	mount();
}

export function leave() {
	street?.remove();
	street = null;
}
