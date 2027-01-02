// Blossom (BUD-01/02) uploads - the ONLY upload path. Chat images, voice notes,
// videos, guild photos, profile pictures and location-note photos all go here.
//
// It used to be nostr.build, and that was dropped on purpose. Its free tier's terms
// let it show free uploads in public galleries, describe and index them with AI for
// search and a public GIF library, and keep an upload log tying every file to the
// uploader's ip and key indefinitely - which made a photo sent in a DM something a
// stranger could come across. Primal's Blossom server makes no such claims: a blob is
// reachable by its url (the sha256 of its bytes, unguessable), and listing someone's
// uploads takes that person's own signature (checked: /list without one is refused).
//
// What it does have, and callers should know: the free tier holds 1 GB per key and
// deletes the OLDEST uploads past that, and caps one file at 100 MB. It also stores
// exactly the bytes it is given - nothing is stripped or converted there, so cleaning
// a photo is our job (cleanEncodeImage) and a video's metadata goes out as recorded.
//
// The exact-bytes property is also why it is bitchat-compatible: bitchat 2.0 verifies
// a note photo by hashing what it downloads against the imeta `x` tag, and
// blossom.primal.net is bitchat's own default host.
//
// Authorization is a kind-24242 event naming the blob's hash, signed with the user's
// own key and sent as `Authorization: Nostr <base64(json)>` - the same shape bitchat
// builds (BlossomMediaService.uploadImage). No filename is sent, only the bytes.
import { finalizeEvent } from "https://esm.sh/nostr-tools@2";

export const BLOSSOM_SERVER = "https://blossom.primal.net";
// Our own per-file cap: the host allows 100 MB, but the free tier is 1 GB in all and
// evicts the oldest past that, so one upload should not be a fifth of somebody's
// history.
export const UPLOAD_MAX_MB = 20;
export const UPLOAD_MAX_BYTES = UPLOAD_MAX_MB * 1024 * 1024;
const REASON_MAX = 140;

// A served url with no extension (the host leaves one off for some types - audio/mp4
// comes back bare) gets one: Blossom serves a blob at any extension, and this client
// and others decide "is this a player / a picture" from the url's name.
const EXT_FOR_TYPE = {
	"image/jpeg": "jpg",
	"image/png": "png",
	"image/gif": "gif",
	"image/webp": "webp",
	"audio/mp4": "m4a",
	"audio/x-m4a": "m4a",
	"audio/mpeg": "mp3",
	"audio/webm": "webm",
	"audio/ogg": "ogg",
	"audio/wav": "wav",
	"video/mp4": "mp4",
	"video/webm": "webm",
	"video/quicktime": "mov",
};
function withExtension(url, type) {
	const path = url.split(/[?#]/)[0];
	if (/\.[a-z0-9]{2,5}$/i.test(path.split("/").pop() || "")) return url;
	const ext = EXT_FOR_TYPE[String(type || "").split(";")[0].toLowerCase()];
	return ext ? `${path}.${ext}` : url;
}
const AUTH_KIND = 24242;
const AUTH_TTL_SECS = 5 * 60;

const bytesToHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256Hex(buf) {
	return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", buf)));
}

function blossomError(message, status = 0, reason = "") {
	const err = new Error(reason ? `${message}: ${reason}` : message);
	err.status = status;
	err.reason = reason;
	err.uploadFailed = true; // this came from here, not some unrelated throw (see uploadReason)
	return err;
}

// Upload a Blob. Resolves { url, sha256, size, type } or throws. The hash is ours,
// computed over the exact bytes sent, and a server that reports a different one is
// refused - a mismatch here is a picture bitchat would refuse to show later.
export async function uploadToBlossom(blob, { sk }, server = BLOSSOM_SERVER, { timeoutMs = 0 } = {}) {
	const buf = await blob.arrayBuffer();
	const hash = await sha256Hex(buf);
	const now = Math.floor(Date.now() / 1000);
	const auth = finalizeEvent(
		{
			kind: AUTH_KIND,
			created_at: now,
			tags: [
				["t", "upload"],
				["x", hash],
				["expiration", String(now + AUTH_TTL_SECS)],
			],
			content: "Upload blob",
		},
		sk,
	);
	const type = blob.type || "application/octet-stream";
	let res;
	try {
		res = await fetch(`${server.replace(/\/+$/, "")}/upload`, {
			method: "PUT",
			headers: {
				Authorization: "Nostr " + btoa(JSON.stringify(auth)),
				"Content-Type": type,
				"X-SHA-256": hash,
			},
			body: buf,
			...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
		});
	} catch (e) {
		throw blossomError("upload failed", 0, e?.message || "network error");
	}
	if (!res.ok) {
		// BUD-01 puts the reason in a header; some servers put it in the body instead
		let reason = res.headers.get("X-Reason") || "";
		if (!reason) {
			try {
				reason = (await res.text()).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
			} catch {}
		}
		throw blossomError(`upload failed (http ${res.status})`, res.status, reason || `http ${res.status}`);
	}
	let data = null;
	try {
		data = await res.json();
	} catch {
		throw blossomError("upload failed", res.status, "the host's reply was not readable");
	}
	const raw = typeof data?.url === "string" ? data.url : "";
	if (!/^https:\/\//i.test(raw)) throw blossomError("upload failed", res.status, "the host returned no url");
	const returned = String(data?.sha256 || hash).toLowerCase();
	if (returned !== hash) throw blossomError("upload failed", res.status, "the host changed the file");
	return { url: withExtension(raw, type), sha256: hash, size: buf.byteLength, type };
}

// What to show a person about a failed upload: the host's own words when there were
// any, with the status code alongside so a report has something to quote. "" when
// there is nothing to add, and the caller falls back to its plain message.
export function uploadReason(err) {
	if (!err) return "";
	const reason = String(err.reason || "").trim().slice(0, REASON_MAX);
	const status = Number(err.status) || 0;
	if (!reason) return err.uploadFailed ? "" : String(err.message || "").trim().slice(0, REASON_MAX);
	if (!status || reason.includes(String(status))) return reason;
	return `${reason} (http ${status})`;
}
