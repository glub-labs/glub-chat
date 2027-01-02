// The npub on a profile card as a QR code, over the card's top right corner.
//
// It takes the room there is above the bio and no more: big on a card with a banner or a
// picture, and on one with neither the bio steps down a little rather than be covered.

const card = document.getElementById("profileCard");
const box = document.getElementById("profileQr");
const room = document.getElementById("profileQrRoom"); // what pushes the bio down
const BELOW = ["profileAbout", "profileSite", "profileNotes", "profileNpub"].map((id) => document.getElementById(id));
const BESIDE = [card.querySelector(".profileHead"), document.getElementById("profileIdent"), document.getElementById("profileZaps")];

const INSET = 12; // from the card's own edges
const GAP = 10;
const MIN = 108; // smaller is hard for a camera
const MAX = 144;

function place() {
	for (const el of BESIDE) el.style.paddingInlineEnd = "";
	room.style.height = "";
	if (box.hidden) return;
	const next = BELOW.find((el) => el.offsetHeight);
	const fits = () => next.offsetTop - room.offsetHeight - INSET - GAP;
	let size = Math.max(MIN, Math.min(MAX, next ? fits() : MAX));
	// a long name wraps beside it, which can only make more room
	const beside = BESIDE.filter((el) => el.offsetHeight && el.offsetTop < INSET + size + 4);
	for (const el of beside) el.style.paddingInlineEnd = `${size - 4 + GAP}px`;
	if (next) room.style.height = `${Math.max(0, size - fits())}px`;
	box.style.width = box.style.height = `${size}px`;
}

// a picture landing, or a name, changes how much room there is
const watch = new ResizeObserver(() => place());

export async function showNpubCode(npub, stillWanted) {
	const { default: qrcode } = await import("https://esm.sh/qrcode-generator@1.4.4");
	// the lowest correction: this is a screen, nothing on it gets torn or smudged, and it
	// makes every square a tenth bigger
	const qr = qrcode(0, "L");
	qr.addData(`nostr:${npub}`);
	qr.make();
	if (!stillWanted()) return;
	box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
	box.hidden = false;
	place();
	for (const el of [card.querySelector(".profileBannerBox"), card.querySelector(".profileAvatarBox"), ...BESIDE, ...BELOW]) watch.observe(el);
	card.scrollTo({ top: 0, behavior: "smooth" });
}

export function hideNpubCode() {
	watch.disconnect();
	box.hidden = true;
	place();
}
