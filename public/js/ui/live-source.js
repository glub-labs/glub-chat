// Playing a stream's source, and noticing when it has stalled.

import { t } from "../i18n/index.js";
import { escapeHtml } from "../core/text.js";

// HLS, which browsers do not agree about.
//
// hls.js FIRST, wherever it can run, and the browser's own player only as the fallback.
// This used to be the other way round - Safari plays an .m3u8 from a plain <video src>,
// so ios never fetched hls.js - and Apple's player is what broke: zap.stream serves
// low-latency HLS, and on a "basic" (passthrough) stream the video comes in ten-second
// keyframe intervals cut into half-second parts. Safari's native player skips ahead
// every part and then stalls for good; the raw link does the same in a new tab.
// zap.stream's own site plays the very same urls through hls.js, which on ios 17.1+
// runs on ManagedMediaSource, and plays them fine. So do we now. Loaded on demand from
// the same cdn nostr-tools comes from, so the cost lands on whoever opened a stream.
export async function attachLiveSource(video, url) {
	if (!video) return;
	const native = video.canPlayType("application/vnd.apple.mpegurl") || video.canPlayType("application/x-mpegURL");
	const isHls = /\.m3u8(\?|$)/i.test(url);
	if (!isHls) {
		video.src = url;
		return;
	}
	try {
		const mod = await import("https://esm.sh/hls.js@1");
		const Hls = mod.default || mod.Hls;
		if (!video.isConnected) return; // torn down while we were fetching
		if (Hls && Hls.isSupported()) {
			// ManagedMediaSource (ios) refuses to play unless remote playback is either
			// off or given an AirPlay alternative; a stream here has no such alternative
			if (!window.MediaSource && window.ManagedMediaSource) video.disableRemotePlayback = true;
			const hls = new Hls({ maxBufferLength: 10, liveDurationInfinity: true });
			video._hls = hls;
			watchLiveHls(hls, Hls);
			hls.loadSource(url);
			hls.attachMedia(video);
			return;
		}
	} catch (err) {
		console.error("[live] hls player unavailable:", err);
	}
	if (native) {
		video.src = url; // no hls.js here: the browser's own player is still a player
		return;
	}
	// no player: the link out is already on screen and is now the whole answer
	const box = video.parentElement;
	video.remove();
	box?.insertAdjacentHTML("afterbegin", `<div class="liveEmpty">${escapeHtml(t("live.no_player"))}</div>`);
}

// A fatal hls.js error used to be the end of the stream until you tuned in again. The
// usual ones are recoverable: a network error (a playlist or segment that did not come)
// is a reload, a media error (the decoder choked on a part) is hls.js's own repair.
// Bounded, so a stream that really is gone stops retrying instead of spinning.
function watchLiveHls(hls, Hls) {
	let tries = 0;
	let calmTimer = null;
	hls.on(Hls.Events.FRAG_BUFFERED, () => {
		// playing again for a while: the budget comes back
		clearTimeout(calmTimer);
		calmTimer = setTimeout(() => (tries = 0), 30_000);
	});
	hls.on(Hls.Events.DESTROYING, () => clearTimeout(calmTimer));
	hls.on(Hls.Events.ERROR, (_e, data) => {
		if (!data?.fatal) return;
		if (++tries > 6) {
			console.warn("[live] giving up after repeated errors:", data.details);
			return;
		}
		try {
			if (data.type === Hls.ErrorTypes.NETWORK_ERROR) setTimeout(() => hls.startLoad(), 1000 * tries);
			else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
		} catch {}
	});
}
