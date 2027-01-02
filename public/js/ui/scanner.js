// The camera, reading QR codes: the wallet's and the contacts page's. BarcodeDetector where
// the browser has one that works (Android, macOS); a small decoder from esm.sh where it does
// not (iOS, desktop Linux and Windows). Frames are read here and nowhere else - nothing from
// the camera leaves the page.

import { t } from "../i18n/index.js";

const DECODE_PX = 1024; // these codes are dense: keep the detail
const TICK_MS = 80;

async function nativeReader(video) {
	try {
		if (!(await BarcodeDetector.getSupportedFormats()).includes("qr_code")) return null;
		const bd = new BarcodeDetector({ formats: ["qr_code"] });
		return async () => (await bd.detect(video))[0]?.rawValue || "";
	} catch {
		return null; // not there, or there in name only
	}
}

async function ownReader(video) {
	const { default: jsQR } = await import("https://esm.sh/jsqr@1.4.0");
	const c = document.createElement("canvas");
	const ctx = c.getContext("2d", { willReadFrequently: true });
	let flip = true;
	return async () => {
		const side = Math.min(video.videoWidth, video.videoHeight);
		if (!side) return "";
		// the square in the middle, which is what the page shows
		const px = (c.width = c.height = Math.min(DECODE_PX, side));
		ctx.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, px, px);
		// light on dark every other frame: looking for both at once takes twice as long.
		// Inverted here because jsQR's own "onlyInvert" throws
		if ((flip = !flip)) {
			ctx.globalCompositeOperation = "difference";
			ctx.fillStyle = "#fff";
			ctx.fillRect(0, 0, px, px);
			ctx.globalCompositeOperation = "source-over";
		}
		return jsQR(ctx.getImageData(0, 0, px, px).data, px, px, { inversionAttempts: "dontInvert" })?.data || "";
	};
}

// `read(text)` is asked about every code seen: a function ends the scan and is then run, a
// string is a line to show under the picture while it goes on looking.
// `fail()` is for a camera that would not open.
export function createScanner({ box, video, hint, cancel, read, fail }) {
	let run = 0; // one per start; whatever belongs to an older one gives up
	let stream = null;
	let timer = 0;

	function stop() {
		run++;
		clearTimeout(timer);
		for (const tr of stream?.getTracks() || []) tr.stop();
		stream = null;
		video.srcObject = null;
		box.hidden = true;
	}

	async function start() {
		stop();
		const mine = run;
		let got;
		try {
			got = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
		} catch {
			if (mine === run) fail();
			return;
		}
		if (mine !== run) return void got.getTracks().forEach((tr) => tr.stop()); // closed while the browser was asking
		stream = got;
		hint.textContent = t("wallet.scan_hint");
		box.hidden = false;
		video.srcObject = got;
		video.play().catch(() => {});
		box.scrollIntoView({ block: "nearest", behavior: "smooth" });
		let look;
		try {
			look = (await nativeReader(video)) || (await ownReader(video));
		} catch {
			if (mine !== run) return;
			stop();
			return fail();
		}
		const tick = async () => {
			if (mine !== run) return;
			// the page it is on was closed, or the app left: no camera running behind that
			if (document.hidden || !box.getClientRects().length) return stop();
			let next = "";
			try {
				const text = await look();
				if (text && mine === run) next = await read(text);
			} catch {}
			if (mine !== run) return;
			if (typeof next === "function") {
				stop();
				return next();
			}
			if (next) hint.textContent = next;
			timer = setTimeout(tick, TICK_MS);
		};
		tick();
	}

	cancel.addEventListener("click", stop);
	return { start, stop, toggle: () => (stream ? stop() : start()) };
}
