// The photos and voice notes native bitchat puts in a channel: the file itself, as text.
//
//   bitchat1:<base64url>                        a whole file
//   bitchat1c:<id>:<piece>:<pieces>:<base64url> one piece of a larger one, each encoded
//                                               by itself
//
// What is encoded is a list of fields, [type 1][length 2, or 4 for the content][value],
// and the first is its name. A sealed private message starts with the same "bitchat1:"
// but is a packet, not a list of fields, so it does not read as a file here.

export const isBitchatFile = (text) => /^bitchat1c?:/.test(String(text || ""));
export const isFilePiece = (text) => String(text || "").startsWith("bitchat1c:");

const MAX_BYTES = 1024 * 1024; // bitchat's own ceiling
const MAX_PIECES = 200;
const PIECE_CHARS = 64 * 1024;
const FILE_SIZE = 2;
const CONTENT = 4;

function decode64(text) {
	try {
		const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, ""));
		return Uint8Array.from(bin, (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
}

// What it is, by its own first bytes and never by what the sender calls it. Anything
// else - a document, an svg - is not shown at all.
function kindOf(b) {
	const at = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ["image", "image/jpeg"];
	if (b[0] === 0x89 && at(1, "PNG\r\n\x1a\n")) return ["image", "image/png"];
	if (at(0, "GIF87a") || at(0, "GIF89a")) return ["image", "image/gif"];
	if (at(0, "RIFF") && at(8, "WEBP")) return ["image", "image/webp"];
	if (at(0, "RIFF") && at(8, "WAVE")) return ["voice", "audio/wav"];
	if (at(4, "ftyp")) return ["voice", "audio/mp4"];
	if (at(0, "OggS")) return ["voice", "audio/ogg"];
	if (at(0, "ID3")) return ["voice", "audio/mpeg"];
	if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return ["voice", "audio/aac"];
	if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return ["voice", "audio/mpeg"];
	return null;
}

// bytes -> { kind: "image" | "voice", mime, bytes }, or null
export function parseFile(b) {
	if (!b) return null;
	const num = (i, n) => b.subarray(i, i + n).reduce((v, x) => v * 256 + x, 0);
	let content = null;
	for (let i = 0; i < b.length; ) {
		const type = b[i++];
		let wide = type === CONTENT ? 4 : 2;
		if (type === CONTENT && i + 4 + num(i, 4) > b.length) wide = 2; // the older form
		const from = i + wide;
		const len = num(i, wide);
		if (from > b.length || from + len > b.length) return null;
		if (type === FILE_SIZE && len !== 4 && len !== 8) return null;
		if (type === CONTENT) {
			if (content) return null;
			content = b.subarray(from, from + len);
		}
		i = from + len;
	}
	if (!content || !content.length || content.length > MAX_BYTES) return null;
	const kind = kindOf(content);
	return kind && { kind: kind[0], mime: kind[1], bytes: content };
}

export function readFile(text) {
	const s = String(text || "").trim();
	if (!s.startsWith("bitchat1:") || s.length > MAX_BYTES * 1.5) return null;
	return parseFile(decode64(s.slice(9)));
}

// Pieces, put together as they come in. take() answers with the file once the last one
// is there. Anybody can send the first piece of a thousand files and no more, so what is
// waiting is bounded: in number, in size, per sender and in time.
export function createPieces({ now = () => Date.now(), maxFiles = 16, perSender = 3, waitMs = 5 * 60_000, maxChars = 8 * 1024 * 1024 } = {}) {
	const waiting = new Map(); // sender + room + id -> { from, at, total, parts, chars }, oldest first
	let chars = 0;
	const drop = (key) => {
		chars -= waiting.get(key)?.chars || 0;
		waiting.delete(key);
	};
	return {
		get size() {
			return waiting.size;
		},
		take(from, room, text) {
			const m = /^bitchat1c:([A-Za-z0-9]{1,32}):(\d{1,4}):(\d{1,4}):([A-Za-z0-9+/_=-]+)$/.exec(String(text || "").trim());
			if (!m) return null;
			const [piece, total, data] = [Number(m[2]), Number(m[3]), m[4]];
			if (total < 1 || total > MAX_PIECES || piece >= total || data.length > PIECE_CHARS) return null;
			for (const [key, f] of waiting) if (now() - f.at > waitMs) drop(key);
			const key = `${from} ${room} ${m[1]} ${total}`;
			let f = waiting.get(key);
			if (!f) {
				const theirs = [...waiting].filter(([, x]) => x.from === from);
				if (theirs.length >= perSender) drop(theirs[0][0]);
				waiting.set(key, (f = { from, at: now(), total, parts: new Map(), chars: 0 }));
			}
			if (f.parts.has(piece)) return null;
			f.parts.set(piece, data);
			f.chars += data.length;
			chars += data.length;
			if (f.chars > MAX_BYTES * 1.5) return void drop(key) || null;
			if (f.parts.size === total) {
				drop(key);
				const bytes = Array.from({ length: total }, (_, i) => decode64(f.parts.get(i)));
				if (bytes.some((b) => !b)) return null;
				const whole = new Uint8Array(bytes.reduce((n, b) => n + b.length, 0));
				let at = 0;
				for (const b of bytes) whole.set(b, at), (at += b.length);
				return parseFile(whole);
			}
			while (waiting.size > maxFiles || chars > maxChars) drop(waiting.keys().next().value);
			return null;
		},
	};
}
