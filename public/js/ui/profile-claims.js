// Whether what a profile says about somewhere else checks out: the tick, the cross, and
// its website line.

import { t } from "../i18n/index.js";

const profileSite = document.getElementById("profileSite");

// --- checking what a profile claims about the outside world ------------------
// A kind-0 is self-signed, so `nip05` and `lud16` are assertions. Printing them
// bare (which this card used to do) is how a client launders a claim into an
// endorsement - nothing stops anyone putting frankie@google.com in their profile.
//
// Only the bad news gets words. A pass is a bare check - a card that spells out
// "verified" beside every field it looked at reads as clutter, and clutter is how
// people stop reading the one line that mattered. What a pass actually MEANT still
// has to be available, so it moves to the tooltip rather than disappearing: that
// is where nip-05's "verified" and a lightning address's weaker "resolves, which
// is not proof of ownership" are spelled out.
//
// "Checking" is deliberately NOT silent, though. An empty slot next to an address
// is indistinguishable from a pass, and a slow domain would then read as a good
// answer for as long as it took to fail.

// The whole of a passing verdict. Not translated: it's a glyph, and the sentence
// it stands for lives in the tooltip, which is.
export const CLAIM_TICK = "✓";
export const CLAIM_CROSS = "✕";

export function setClaimState(el, state, text, title = "") {
	el.dataset.state = state; // pending | ok | bad | unknown
	el.textContent = text;
	// the tooltip carries the full sentence for the states that don't spell it out;
	// aria-label so it isn't sighted-mouse-only
	if (title) {
		el.title = title;
		el.setAttribute("aria-label", title);
	} else {
		el.removeAttribute("title");
		el.removeAttribute("aria-label");
	}
}

// A settled verdict is a glyph and nothing else - tick or cross, with the sentence
// in the tooltip. A cross also strikes the address through (see the css), so a
// failure reads at a glance without a word of explanation next to it.
export function markOk(mark, title) {
	setClaimState(mark, "ok", CLAIM_TICK, title);
}
export function markBad(mark, title) {
	setClaimState(mark, "bad", CLAIM_CROSS, title);
}
export function markUnknown(mark) {
	// NOT a failure, so it must not look like one: no cross, no strike-through.
	// A muted "?" says we never got an answer, which is a third thing.
	setClaimState(mark, "unknown", "?", t("profile.claim_unknown"));
}

// the website, on the line under the bio. Its scheme is chrome, not information,
// so only the host and path are shown - the whole thing is still the href.
export function renderSite(profile) {
	profileSite.textContent = "";
	const site = /^https?:\/\//i.test(profile?.website || "") ? profile.website : "";
	profileSite.hidden = !site;
	if (!site) return;
	const a = document.createElement("a");
	a.className = "profileLink";
	a.href = site;
	a.target = "_blank";
	a.rel = "noopener noreferrer";
	a.textContent = site.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
	profileSite.append(a);
}
