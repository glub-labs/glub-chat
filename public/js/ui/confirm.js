// The "are you sure" box.

const confirmGate = document.getElementById("confirmGate");
const confirmTitle = document.getElementById("confirmTitle");
const confirmPreview = document.getElementById("confirmPreview");
const confirmOk = document.getElementById("confirmOk");
const confirmCancel = document.getElementById("confirmCancel");

// Ask before doing something that cannot be taken back.
//
// Resolves true only on a deliberate press of the confirm button. Every other
// way out - cancel, the scrim, a second confirm opening over this one - resolves
// false, so a caller that forgets a case fails closed and the destructive thing
// simply doesn't happen.
//
// `preview` is what you are about to act ON, shown verbatim (clamped by css). A
// confirm without it can only ask "are you sure", which the reader cannot answer
// when the button they hit sits in a list of identical-looking rows.
let confirmResolve = null;
export function askConfirm({ title, preview = "", ok }) {
	// a pending question resolves false rather than being left dangling: whoever
	// asked it is no longer the one on screen
	settleConfirm(false);
	confirmTitle.textContent = title;
	confirmPreview.textContent = preview;
	confirmPreview.hidden = !preview;
	confirmOk.textContent = ok;
	confirmGate.classList.add("show");
	return new Promise((resolve) => {
		confirmResolve = resolve;
	});
}

function settleConfirm(answer) {
	confirmGate.classList.remove("show");
	const resolve = confirmResolve;
	confirmResolve = null;
	if (resolve) resolve(answer);
}

confirmOk.addEventListener("click", () => settleConfirm(true));
confirmCancel.addEventListener("click", () => settleConfirm(false));
confirmGate.addEventListener("click", (e) => {
	if (e.target === confirmGate) settleConfirm(false);
});
