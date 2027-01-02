// Recording a voice note and sending it.

import { t } from "../i18n/index.js";
import { fmtRecTime, pickRecordMime } from "../core/upload-files.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let appendSystem, attachNoteMedia, currentSendTarget, maxUploadMb, uploadAndQueue, uploadFailText;
export function wireVoiceNotes(app) {
	({ appendSystem, attachNoteMedia, currentSendTarget, maxUploadMb, uploadAndQueue, uploadFailText } = app);
}

export const mediaMenu = document.getElementById("mediaMenu");
export const inputbar = document.getElementById("inputbar");
export const recordBar = document.getElementById("recordBar");
const recTime = document.getElementById("recTime");
export const dmInputbar = document.getElementById("dmInputbar");

// --- voice notes (assist-only, recorded in-browser) --------------------------
// One recording at a time. Audio is captured fresh from the mic (MediaRecorder),
// so unlike an uploaded file it carries no EXIF/GPS/metadata to strip. The
// finished blob uploads like an image and queues "[voice] {url}", rendered as an
// inline <audio> player by other glub clients (native bitchat just sees the
// "[voice]" text + link).
let mediaRecorder = null;
let recStream = null;
let recChunks = [];
let recTimer = null;
let recStartMs = 0;
let recTarget = null;
let recToNotes = false; // this recording belongs to the note composer, not to chat
let recSend = false; // stopVoiceRecording() sets this so onstop knows upload vs discard
const REC_MAX_MS = 5 * 60_000; // hard cap so a forgotten recording can't run forever
// In a dm or a guild the recording travels inside the chat and has to fit there: speech
// at this rate is clear, and five minutes of it fit. A browser that records at a rate of
// its own gets as long as that rate allows.
const SMALL_BITS = 24_000;
let recMaxMs = REC_MAX_MS;

// swap the compose row for the recording row (and back). Which row it replaces
// follows wherever mountMediaUi() last put the bar, so stopping restores the same
// composer that started - even if you've since moved.
// The row the bar is currently standing in for. Normally chat's or the dm's, but a
// recording started from the notes panel has to put its bar INSIDE that panel: the
// panel covers the chat composer, so a bar left down there is one the person cannot
// see and therefore cannot stop - a recording running with no way to end it.
let recReplaces = null;

function showRecordBar(on) {
	const row = recReplaces || (recordBar.classList.contains("inDm") ? dmInputbar : inputbar);
	recordBar.hidden = !on;
	row.hidden = on;
}

// `toNotes` sends the finished recording into the note being composed rather than
// into chat. The recorder itself does not change - what changes is where the url
// ends up, and that is bound HERE, at the start, for the same reason the chat target
// is: by the time it uploads, the panel may be closed or showing somewhere else.
export async function startVoiceRecording({ toNotes = false } = {}) {
	const mime = pickRecordMime();
	if (mime === null || !navigator.mediaDevices?.getUserMedia) {
		appendSystem(t("system.voice_unsupported"));
		return;
	}
	recTarget = currentSendTarget(); // bind destination before the permission prompt (see uploadAndQueue)
	try {
		recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
	} catch {
		appendSystem(t("system.voice_denied"));
		return;
	}
	recToNotes = toNotes;
	if (toNotes) {
		const row = document.querySelector(".notesInputRow");
		if (row) {
			if (recordBar.parentNode !== row.parentNode) row.after(recordBar);
			recordBar.classList.remove("inDm");
			recReplaces = row;
		}
	} else {
		recReplaces = null; // mountMediaUi has already parked it on the right composer
	}
	recChunks = [];
	recSend = false;
	try {
		const maxMb = toNotes ? Infinity : maxUploadMb(recTarget);
		const opts = mime ? { mimeType: mime } : {};
		if (maxMb <= 1) opts.audioBitsPerSecond = SMALL_BITS;
		mediaRecorder = new MediaRecorder(recStream, opts);
		const bits = Math.max(SMALL_BITS, mediaRecorder.audioBitsPerSecond || 128_000);
		recMaxMs = maxMb <= 1 ? Math.min(REC_MAX_MS, ((maxMb * 1024 * 1024 * 8) / bits) * 850) : REC_MAX_MS;
	} catch {
		stopRecStream();
		appendSystem(t("system.voice_unsupported"));
		return;
	}
	mediaRecorder.ondataavailable = (e) => {
		if (e.data && e.data.size) recChunks.push(e.data);
	};
	mediaRecorder.onstop = onRecordingStop;
	mediaRecorder.start();
	recStartMs = Date.now();
	recTime.textContent = "0:00";
	showRecordBar(true);
	recTimer = setInterval(() => {
		const elapsed = Date.now() - recStartMs;
		recTime.textContent = fmtRecTime(elapsed);
		if (elapsed >= recMaxMs) stopVoiceRecording(true); // auto-send at the cap
	}, 250);
}

// stop the recorder; `send` tells onstop whether to upload or discard.
export function stopVoiceRecording(send) {
	if (!mediaRecorder) return;
	recSend = send;
	clearInterval(recTimer);
	recTimer = null;
	showRecordBar(false);
	try {
		mediaRecorder.stop();
	} catch {
		onRecordingStop();
	}
}

function onRecordingStop() {
	const type = String((mediaRecorder && mediaRecorder.mimeType) || (recChunks[0] && recChunks[0].type) || "audio/webm").split(";")[0];
	const chunks = recChunks;
	const send = recSend;
	const target = recTarget;
	const toNotes = recToNotes;
	recToNotes = false;
	recReplaces = null;
	// tear down before the async upload so a new recording can start immediately
	stopRecStream();
	mediaRecorder = null;
	recChunks = [];
	if (!send || !chunks.length) return; // cancelled, or nothing captured
	const blob = new Blob(chunks, { type });
	const maxMb = maxUploadMb(toNotes ? null : target);
	if (blob.size > maxMb * 1024 * 1024) {
		appendSystem(t("system.upload_too_large", { max: maxMb }));
		return;
	}
	if (toNotes) {
		// a note is text, so the recording joins it as a url the way an image does -
		// wrapped in a File so the upload names it with the right extension
		attachNoteMedia(new File([blob], "voice", { type }), "audio");
		return;
	}
	uploadAndQueue(blob, "[voice]", target).catch((err) => {
		console.error("[media] voice upload failed:", err);
		appendSystem(err && err.status === 413 ? t("system.upload_too_large", { max: maxMb }) : uploadFailText("system.upload_failed", err));
	});
}

function stopRecStream() {
	if (recStream) {
		for (const tr of recStream.getTracks()) tr.stop(); // releases the mic (drops the OS indicator)
		recStream = null;
	}
}

// the "+" opens a small upload / gallery menu (reusing the map-menu look). Every
// row in it works off relays alone now that uploads go straight to the upload host, so
// there is nothing left here to gate on assist mode.
export function toggleMediaMenu(show) {
	const on = show !== undefined ? show : mediaMenu.hidden;
	mediaMenu.hidden = !on;
}
