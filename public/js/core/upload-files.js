// Getting a file ready to upload: photos re-encoded without their metadata, names that
// match the bytes, audio types.

import { MEDIA_MAX_DIMENSION, MEDIA_MAX_MB } from "./config.js";

// clean-slate a static image client-side: repaint onto a canvas and export fresh
// bytes. EXIF/GPS never even leaves the device, which is the whole point: this is
// now the ONLY place metadata gets stripped, since the api that used to rebuild
// uploads server-side no longer handles them. GIFs skip it - a canvas would drop
// the animation - so a gif goes up as it arrived, metadata and all.
export async function cleanEncodeImage(file) {
	if (file.type === "image/gif") return file;
	const bitmap = await createImageBitmap(file); // throws on formats the browser can't decode (e.g. heic off-safari)
	const scale = Math.min(1, MEDIA_MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(bitmap.width * scale));
	canvas.height = Math.max(1, Math.round(bitmap.height * scale));
	canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();
	const toBlob = (type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
	// png stays png (screenshots/text stay crisp); everything else becomes jpeg
	let blob = await toBlob(file.type === "image/png" ? "image/png" : "image/jpeg");
	if (!blob) throw new Error("canvas encode failed");
	// a *photographic* png re-encodes lossless and can blow past the host's size
	// cap - fall back to jpeg (dramatically smaller for photos) instead of letting
	// the upload fail. screenshots/line art usually stay comfortably under the cap.
	if (blob.type === "image/png" && blob.size > MEDIA_MAX_MB * 1024 * 1024) {
		const jpeg = await toBlob("image/jpeg");
		if (jpeg) blob = jpeg;
	}
	return blob;
}

// A photo small enough to go inside encrypted messages (see nostr/sealedFile.js): sharp
// enough for a phone held up to somebody, and a dozen pieces at most. A picture that is
// already small goes as it is, a screenshot's png included.
const SMALL_BYTES = 180 * 1024;
export async function shrinkImage(file) {
	const clean = await cleanEncodeImage(file);
	if (clean.type === "image/gif" || clean.size <= SMALL_BYTES) return clean;
	const bitmap = await createImageBitmap(clean);
	const canvas = document.createElement("canvas");
	const g = canvas.getContext("2d");
	let blob = clean;
	for (const [side, quality] of [[1600, 0.8], [1440, 0.7], [1280, 0.6], [1024, 0.55], [800, 0.5]]) {
		const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		g.fillStyle = "#fff"; // jpeg has no transparency
		g.fillRect(0, 0, canvas.width, canvas.height);
		g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		const next = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
		if (next) blob = next;
		if (blob.size <= SMALL_BYTES) break;
	}
	bitmap.close();
	return blob;
}

// A canvas re-encode and a MediaRecorder both produce a nameless Blob, but the
// upload form wants a filename with a plausible extension - the upload host infers
// the stored type from it, so getting this wrong stores an m4a as a .bin.
const UPLOAD_EXT = {
	"image/png": "png",
	"image/gif": "gif",
	"image/jpeg": "jpg",
	// what MediaRecorder produces...
	"audio/mp4": "m4a",
	"audio/webm": "webm",
	"audio/ogg": "ogg",
	// ...and what somebody UPLOADS, which is a different and much wider set. Missing
	// from here, an mp3 was stored as a .bin - the upload host infers the type it serves
	// from the extension, so that is a file that plays nowhere, for the same reason
	// the video line below exists.
	"audio/mpeg": "mp3",
	"audio/mp3": "mp3",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
	"audio/flac": "flac",
	"audio/x-flac": "flac",
	"audio/aac": "aac",
	"audio/x-m4a": "m4a",
	"audio/opus": "opus",
	"audio/3gpp": "3gp",
	"audio/amr": "amr",
	// video keeps its own container: an mp4 stored as .bin plays nowhere
	"video/mp4": "mp4",
	"video/quicktime": "mov",
	"video/webm": "webm",
	"video/ogg": "ogv",
	"video/x-matroska": "mkv",
};
export function namedUploadFile(blob, original) {
	// a recording's type carries codec params ("audio/webm;codecs=opus"); the table
	// is keyed on the bare container type
	const type = String(blob.type || "").split(";")[0];
	// The TABLE first and the filename second, never the other way round. The table
	// describes the bytes we are actually sending, and for an image those are not the
	// bytes that were picked - a photo is decoded and re-encoded through a canvas on
	// the way in, so a .heic that left here as a png must not keep its old extension.
	// The original's extension is the fallback for a type the table has never heard
	// of, which for an uploaded file beats inventing ".bin".
	const fromName = /\.([a-z0-9]{1,5})$/i.exec(String((original && original.name) || ""))?.[1];
	const ext = UPLOAD_EXT[type] || (fromName ? fromName.toLowerCase() : "bin");
	const fallback = type.startsWith("audio/") ? "recording" : "image";
	const stem = String((original && original.name) || fallback).replace(/\.[^.]*$/, "").slice(0, 60) || fallback;
	return new File([blob], `${stem}.${ext}`, { type });
}

// Audio, as a FILE rather than as a recording.
//
// The two end up in the same place and are not the same act, which is why the menu
// offers both rather than one doing double duty. A recording is made here, now, from
// the microphone: the blob MediaRecorder hands over carries nothing but the audio.
// A file was made somewhere else by something else, and audio containers carry tags -
// id3 on an mp3, atoms in an m4a - which routinely hold a title, an artist, the
// software that wrote it and sometimes the date and place it was recorded. None of
// that survives a re-encode and none of it can be stripped in a browser without
// shipping one, so it goes up as it sits on disk. Same honesty as the video path, and
// the same notice.
//
// It goes out under "[voice]", the marker the recorder uses, and that is deliberate
// rather than convenient: splitPlayableUrls lets the marker beat the extension, so an
// .mp3 announced as a voice note renders as an inline player in glub and reads as a
// voice note to native bitchat, which knows [voice] and would make nothing of a bare
// link.
// An audio file as the browser handed it over, with its type put right when the
// browser got it wrong. The type comes from the operating system's file registry, and
// for .m4a that registry is unreliable: blank on some systems, "video/mp4" on others
// (an m4a IS an mp4 container), "application/octet-stream" on a few. Any of those
// failed the audio check and the file was refused. So a known audio extension
// decides it - the bytes are the same either way; this is only the label.
const AUDIO_EXT_TYPE = { m4a: "audio/mp4", mp3: "audio/mpeg", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", flac: "audio/flac" };
export function asAudioFile(file) {
	if (!file) return null;
	const type = String(file.type || "");
	if (type.startsWith("audio/")) return file;
	const ext = (/\.([a-z0-9]{1,5})$/i.exec(String(file.name || ""))?.[1] || "").toLowerCase();
	const fixed = AUDIO_EXT_TYPE[ext];
	return fixed ? new File([file], file.name, { type: fixed }) : file;
}

// the most broadly-playable recording type the browser supports: mp4/aac plays on
// the widest set of recipients (incl. safari), webm/opus is the chrome/firefox
// fallback. null = MediaRecorder missing entirely; "" = supported, use its default.
export function pickRecordMime() {
	if (typeof MediaRecorder === "undefined") return null;
	for (const m of ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]) {
		try {
			if (MediaRecorder.isTypeSupported(m)) return m;
		} catch {}
	}
	return "";
}

// A recording as a plain wav, for bitchat on an iphone, which cannot play what Firefox
// records. Speech quality, and small enough to send: null when it is too long even so.
export async function toWav(bytes, maxBytes) {
	const probe = new OfflineAudioContext(1, 1, 16000);
	const heard = await probe.decodeAudioData(bytes.slice().buffer);
	const rate = [16000, 8000].find((r) => 44 + Math.ceil(heard.duration * r) * 2 <= maxBytes);
	if (!rate || !heard.length) return null;
	const ctx = new OfflineAudioContext(1, Math.ceil(heard.duration * rate), rate);
	const src = ctx.createBufferSource();
	src.buffer = heard;
	src.connect(ctx.destination);
	src.start();
	const pcm = (await ctx.startRendering()).getChannelData(0);
	const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
	const word = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
	word(0, "RIFF");
	out.setUint32(4, 36 + pcm.length * 2, true);
	word(8, "WAVEfmt ");
	out.setUint32(16, 16, true);
	out.setUint16(20, 1, true); // pcm
	out.setUint16(22, 1, true); // mono
	out.setUint32(24, rate, true);
	out.setUint32(28, rate * 2, true);
	out.setUint16(32, 2, true);
	out.setUint16(34, 16, true);
	word(36, "data");
	out.setUint32(40, pcm.length * 2, true);
	pcm.forEach((v, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
	return new Uint8Array(out.buffer);
}

export function fmtRecTime(ms) {
	const s = Math.floor(ms / 1000);
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
