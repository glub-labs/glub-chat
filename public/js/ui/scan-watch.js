// Asking for the picture check as a picture nears the screen, and holding it back while a
// stream plays.

import { t } from "../i18n/index.js";
import { requestScan, scannerEnabled, setScanPaused, verdictFor } from "../imagescan.js";

// --- the on-device check for strangers' pictures (imagescan.js) ---------------------
//
// A stranger's picture is drawn blurred, saying "[checking]". Once it is near the
// screen the scanner looks at it on this device; safe, and it clears where it is.
// Flagged, it stays blurred and says so. A picture it cannot judge (a host that does
// not let a page read it, a device that cannot run the model) stays blurred behind
// the old tap-to-reveal. Videos are not checked: they stay behind the tap.
export function scanOverlayText(url) {
	if (!scannerEnabled()) return t("message.reveal"); // the check is off here: the tap it is
	const v = verdictFor(url);
	return t(v === "flagged" ? "message.flagged" : v === "unknown" ? "message.reveal" : "message.checking");
}

const scanSeen =
	typeof IntersectionObserver === "function"
		? new IntersectionObserver(
				(seen) => {
					for (const en of seen) {
						if (!en.isIntersecting) continue;
						scanSeen.unobserve(en.target);
						const url = en.target.getAttribute("data-scan-url");
						if (url) requestScan(url);
					}
				},
				{ rootMargin: "600px 0px" },
			)
		: null;
if (scanSeen && typeof MutationObserver === "function") {
	new MutationObserver((muts) => {
		for (const m of muts) {
			for (const n of m.addedNodes) {
				if (n.nodeType !== 1) continue;
				if (n.hasAttribute?.("data-scan-url")) scanSeen.observe(n);
				for (const el of n.querySelectorAll?.("[data-scan-url]") || []) scanSeen.observe(el);
			}
		}
	}).observe(document.documentElement, { childList: true, subtree: true });
}

// A stream playing holds the picture check (see setScanPaused): the two together are
// what stalls a phone. Media events do not bubble, so they are caught on the way down.
export function syncScanForStream() {
	const v = document.querySelector("#livePlayerBox video, #livePreview video");
	setScanPaused(!!v && !v.paused && !v.ended);
}
// A start counts only from a stream's own player; any video stopping is worth a look,
// since a player already taken off the page can no longer say where it was.
for (const ev of ["play", "playing"]) {
	document.addEventListener(ev, (e) => e.target instanceof HTMLVideoElement && e.target.closest("#livePlayerBox, #livePreview") && syncScanForStream(), true);
}
for (const ev of ["pause", "ended", "emptied"]) {
	document.addEventListener(ev, (e) => e.target instanceof HTMLVideoElement && setTimeout(syncScanForStream, 0), true);
}
