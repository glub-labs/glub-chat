// Links that are pictures, video, voice notes or YouTube, found in a message's text.

import { MAX_IMAGES_PER_MESSAGE } from "./limits.js";

export function extractUrls(text) {
	return String(text || "").match(/\bhttps?:\/\/[^\s<]+/gi) || [];
}

// the path, without the query or fragment - what the extension has to be read off
function urlPath(url) {
	return String(url).split("?")[0].split("#")[0].toLowerCase();
}

function isDirectImageUrl(url) {
	return /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(urlPath(url));
}

// direct image links in a message's content, capped against link-spam
export function extractImageUrls(text) {
	return extractUrls(text).filter(isDirectImageUrl).slice(0, MAX_IMAGES_PER_MESSAGE);
}

// what "save" keeps from a message: its pictures and its videos (voice notes stay out -
// the gallery is a wall of things to look at)
export function savableMediaUrls(text) {
	return [...new Set([...extractImageUrls(text), ...extractVideoUrls(text)])];
}

// a saved url that is a video, by its file extension (the gallery stores both kinds as
// "image" items - one list, one marker on the way out - and tells them apart on sight)
export function isGalleryVideo(url) {
	return VIDEO_EXT.test(urlPath(String(url || "")).toLowerCase());
}

// --- link previews ---------------------------------------------------------------
// A bare url tells you nothing about where it goes, which is both unhelpful and a
// small phishing surface. Two sources fill that in, and they are deliberately not
// the same source:
//
//   * YouTube is unfurled ENTIRELY client-side, because its thumbnail is derivable
//     from the video id - no metadata request, no server, nothing learns you opened
//     it. That covers the single most-linked host for free.
//   * everything else needs a page fetched and parsed, which a browser is not allowed
//     to do cross-origin, so it goes through the api - and therefore only happens
//     when server assist is already on. That's a real cost stated plainly rather than
//     hidden: the api learns which links get posted. It's the same boundary the
//     translate action already crosses, with less crossing it.
const YT_RE = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/i;

export function youtubeId(url) {
	const m = String(url).match(YT_RE);
	return m ? m[1] : "";
}

// Every url in a message worth unfurling, in the order they appear: not ones we
// already render as media (that would show the same picture twice), deduped so a
// link posted twice draws one card, and capped.
//
// It used to be only the FIRST, to stop a link dump becoming a wall of cards. That
// was the wrong lever: the messages with many links are usually the ones where the
// links are the content - !news posts eight headlines and unfurled one of them -
// and a genuine dump is already collapsed behind the more/less toggle before any
// of this runs (see looksLikeWall). So the cap is the guard now, not the "one".
export const MAX_LINK_PREVIEWS = 10;

export function previewUrls(text) {
	const out = [];
	const seen = new Set();
	for (const url of extractUrls(text)) {
		if (isDirectMediaUrl(url)) continue;
		if (seen.has(url)) continue;
		seen.add(url);
		out.push(url);
		if (out.length >= MAX_LINK_PREVIEWS) break;
	}
	return out;
}

// --- typing a media link -----------------------------------------------------
//
// This used to be one regex of audio extensions, on the reasoning that any
// audio-extension url renders a player so "[voice] {url}" just works. That held
// exactly as long as we named the files ourselves: the api's media store wrote
// the extension from the mime type, so a voice note was always a ".m4a".
//
// Uploads go to the upload host now, and it names files by container. audio/mp4 and
// video/mp4 ARE the same container, so a voice note comes back as ".mp4" - which
// matched nothing here, rendered no player, and left a bare link. The lesson is
// not that the regex needed one more entry: it is that an extension stopped being
// a reliable type signal the moment somebody else started choosing it.
//
// So there are two signals now, in order of how much they can be trusted:
//
//   1. the "[voice]" marker, which WE write, immediately before the url it
//      describes. It survives the host renaming the file, and it is already in
//      every voice note ever sent.
//   2. the extension, for everything else - a pasted ".mp3" is still a player, and
//      a native bitchat client that knows no markers is unaffected.
//
// Only the ambiguous containers actually need the marker. Everything below is
// unambiguous in practice and typed by extension alone.
const AUDIO_ONLY_EXT = /\.(m4a|mp3|wav|aac|opus|oga|ogg)$/;
// Deliberately not every video container: a <video> pointed at something the
// browser cannot decode is a broken player, which is worse than the plain link it
// replaced. These are the ones that actually play. ".mp4" and ".webm" are the
// ambiguous pair - video unless a marker says otherwise, because a bare pasted one
// is overwhelmingly more likely to be a video than somebody's audio file.
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)$/;

// Anything we would draw as media rather than leave as a link. Extension-only, and
// that is fine for the callers: they only ask "is this already drawn as media",
// and the marker only ever moves a url between two kinds of media, never in or out.
export function isDirectMediaUrl(url) {
	const clean = urlPath(url);
	return isDirectImageUrl(url) || AUDIO_ONLY_EXT.test(clean) || VIDEO_EXT.test(clean);
}

// urls this message explicitly labelled as a voice note
const VOICE_MARK_RE = /\[voice\]\s*(https?:\/\/[^\s<]+)/gi;
function voiceMarkedUrls(text) {
	const out = new Set();
	VOICE_MARK_RE.lastIndex = 0; // a /g regex carries state between calls
	let m;
	while ((m = VOICE_MARK_RE.exec(String(text || "")))) out.add(m[1]);
	return out;
}

// every playable url in a message, split by what it is. One pass, because the
// marker set is shared and the two lists are always wanted together.
export function splitPlayableUrls(text) {
	const marked = voiceMarkedUrls(text);
	const audio = [];
	const video = [];
	for (const url of extractUrls(text)) {
		const clean = urlPath(url);
		// the marker wins: a ".mp4" that this message called a voice note is a voice
		// note, whatever the upload host decided to call the file
		if (marked.has(url) || AUDIO_ONLY_EXT.test(clean)) audio.push(url);
		else if (VIDEO_EXT.test(clean)) video.push(url);
	}
	// same spam cap the images get
	return { audio: audio.slice(0, MAX_IMAGES_PER_MESSAGE), video: video.slice(0, MAX_IMAGES_PER_MESSAGE) };
}

export function extractAudioUrls(text) {
	return splitPlayableUrls(text).audio;
}

export function extractVideoUrls(text) {
	return splitPlayableUrls(text).video;
}
