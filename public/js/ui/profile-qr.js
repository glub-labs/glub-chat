// The npub on a profile card as a QR code, in the card's top right corner: a small icon
// until it is tapped, and a tap on the code puts it away again.
//
// The code takes the room there is above the bio and no more: big on a card with a banner or a
// picture, and on one with neither the bio steps down a little rather than be covered.

const card = document.getElementById("profileCard");
const box = document.getElementById("profileQr");
const icon = document.getElementById("profileCode");
const room = document.getElementById("profileQrRoom"); // what pushes the bio down
const BELOW = ["profileAbout", "profileSite", "profileNotes", "profileNpub"].map((id) => document.getElementById(id));
const BESIDE = [card.querySelector(".profileHead"), document.getElementById("profileIdent"), document.getElementById("profileZaps")];

const INSET = 12; // from the card's own edges
const GAP = 10;
const MIN = 108; // smaller is hard for a camera
const MAX = 144;
const ICON = 40; // of the card's corner, while it is only the icon

function place() {
	for (const el of BESIDE) el.style.paddingInlineEnd = "";
	room.style.height = "";
	// a long name wraps beside what is in the corner rather than run under it
	const clear = (bottom, width) => {
		for (const el of BESIDE) if (el.offsetHeight && el.offsetTop < bottom) el.style.paddingInlineEnd = `${width}px`;
	};
	if (box.hidden) return clear(ICON, ICON - 8);
	const next = BELOW.find((el) => el.offsetHeight);
	const fits = () => next.offsetTop - room.offsetHeight - INSET - GAP;
	const size = Math.max(MIN, Math.min(MAX, next ? fits() : MAX));
	clear(INSET + size + 4, size - 4 + GAP); // which can only make more room
	if (next) room.style.height = `${Math.max(0, size - fits())}px`;
	box.style.width = box.style.height = `${size}px`;
}

// a picture landing, or a name, changes how much room there is
const watch = new ResizeObserver(() => place());
for (const el of [card.querySelector(".profileBannerBox"), card.querySelector(".profileAvatarBox"), ...BESIDE, ...BELOW]) watch.observe(el);

export async function showNpubCode(npub, stillWanted) {
	const { default: qrcode } = await import("https://esm.sh/qrcode-generator@1.4.4");
	// the lowest correction: this is a screen, nothing on it gets torn or smudged, and it
	// makes every square a tenth bigger
	const qr = qrcode(0, "L");
	qr.addData(`nostr:${npub}`);
	qr.make();
	if (!stillWanted()) return;
	box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
	swap(true);
	place();
	card.scrollTo({ top: 0, behavior: "smooth" });
}

export function hideNpubCode() {
	swap(false);
	place();
}

// one or the other is in the corner; the keyboard goes with whichever it is
function swap(code) {
	const held = document.activeElement === icon || document.activeElement === box;
	box.hidden = !code;
	icon.hidden = code;
	if (held) (code ? box : icon).focus({ preventScroll: true });
}
box.addEventListener("click", hideNpubCode);
