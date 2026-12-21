// NIP-98: an HTTP request that proves who made it.
//
// A one-off kind-27235 event naming the exact url, the method, and a hash of the body,
// signed with the user's own key and sent as `Authorization: Nostr <base64(json)>`.
// Nothing is stored on either side - there is no session, no token and nothing to
// revoke - and because the url and the payload are inside the signature, a header
// captured in flight cannot be pointed at a different endpoint or a different body.
//
// Its callers are the requests signed against our own api (renaming a patron's
// nip-05 and the like). Media uploads used to be one too, via nostr.build; they go to
// Blossom now, which has its own auth kind (see blossom.js).
import { finalizeEvent } from "https://esm.sh/nostr-tools@2";

const AUTH_KIND = 27235;

const bytesToHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

// `bytes` is what the request will actually send: the file for an upload, the encoded
// json for a post, or nothing at all for a GET. Hashed here rather than by the caller
// so the two can never disagree about what "the body" was.
export async function nip98Header({ url, method, bytes = null, sk }) {
	const tags = [
		["u", url],
		["method", String(method || "GET").toUpperCase()],
	];
	if (bytes && bytes.byteLength !== undefined) {
		const digest = await crypto.subtle.digest("SHA-256", bytes);
		tags.push(["payload", bytesToHex(new Uint8Array(digest))]);
	}
	const auth = finalizeEvent({ kind: AUTH_KIND, created_at: Math.floor(Date.now() / 1000), tags, content: "" }, sk);
	// The signed event is pure ASCII - hex keys and signature, a url, a method, a hex
	// digest - so btoa is safe on it. It would NOT be if `content` ever carried
	// anything; it deliberately does not.
	return "Nostr " + btoa(JSON.stringify(auth));
}
