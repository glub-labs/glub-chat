// The npub on a profile card as a QR code, in the card's top right corner: a small icon
// until it is tapped, and a tap on the code puts it away again.
//
// The code takes the room there is above the bio and no more: big on a card with a banner or a
// picture, and on one with neither the bio steps down a little rather than be covered. With
// no bio either, the notes and npub rows move up beside the code, into what would be a hole.

const card = document.getElementById("profileCard");
const wrap = card.parentElement;
const box = document.getElementById("profileQr");
const icon = document.getElementById("profileCode");
const room = document.getElementById("profileQrRoom"); // what pushes the bio down
const BELOW = ["profileAbout", "profileSite", "profileNotes", "profileNpub"].map((id) => document.getElementById(id));
const BESIDE = [card.querySelector(".profileHead"), document.getElementById("profileIdent"), document.getElementById("profileZaps")];

const ROWS = BELOW.slice(2);
const key = document.getElementById("profileNpubKey");

const INSET = 12; // from the card's own edges
const GAP = 10;
const ROW_GAP = 6; // a little less, so the npub can stay as long as it was
const MIN = 108; // smaller is hard for a camera
const MAX = 144;
const ICON = 40; // of the card's corner, while it is only the icon

function place() {
	for (const el of BESIDE) el.style.paddingInlineEnd = "";
	room.style.height = wrap.style.top = "";
	for (const el of ROWS) el.style.paddingInlineEnd = el.style.marginBottom = "";
	shorten(...NPUB[0]);
	// a long name wraps beside what is in the corner rather than run under it
	const clear = (bottom, width) => {
		for (const el of BESIDE) if (el.offsetHeight && el.offsetTop < bottom) el.style.paddingInlineEnd = `${width}px`;
	};
	clear(ICON, ICON - 8);
	if (box.hidden) return;
	const top = wrap.offsetTop; // where the card is without the code
	const next = BELOW.find((el) => el.offsetHeight);
	const fits = () => next.offsetTop - room.offsetHeight - INSET - GAP;
	const size = Math.max(MIN, Math.min(MAX, next ? fits() : MAX));
	clear(INSET + size + 4, size - 4 + GAP); // which can only make more room
	if (ROWS.includes(next) && fits() < MIN && tuck(size)) {
		// they stay where they were; what is left beside the code goes below them
		const foot = ROWS[1].offsetTop + ROWS[1].offsetHeight;
		ROWS[1].style.marginBottom = `${Math.max(0, INSET + size - foot)}px`;
	} else if (next) room.style.height = `${Math.max(0, size - fits())}px`;
	box.style.width = box.style.height = `${size}px`;
	// A centred card that grows moves up by half of that. It is put back, so that only what
	// is under the code moves - as far as the screen has room for it.
	const below = wrap.parentElement.clientHeight - wrap.offsetTop - wrap.offsetHeight - INSET;
	wrap.style.top = `${Math.max(0, Math.min(top - wrap.offsetTop, below))}px`;
}

// How much of each end of the npub is shown: less where there is less room.
const NPUB = [[12, 8], [10, 6], [8, 4], [5, 4]];
function shorten(head, tail) {
	const npub = ROWS[1].dataset.npub || "";
	const text = npub && `${npub.slice(0, head)}...${npub.slice(-tail)}`;
	if (key.textContent !== text) key.textContent = text;
}

// The two rows beside the code; false (and as they were) when even the shortest npub
// would not stay on one line there.
function tuck(size) {
	const line = ROWS[1].offsetHeight;
	for (const el of ROWS) el.style.paddingInlineEnd = `${size - 4 + ROW_GAP}px`;
	for (const form of NPUB) {
		shorten(...form);
		if (ROWS[1].offsetHeight <= line && ROWS[1].scrollWidth <= ROWS[1].clientWidth) return true;
	}
	for (const el of ROWS) el.style.paddingInlineEnd = "";
	shorten(...NPUB[0]);
	return false;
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
