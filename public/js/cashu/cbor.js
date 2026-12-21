// A minimal CBOR DECODER (RFC 8949) - exactly what a cashuB token needs and nothing
// more: unsigned and negative integers, byte strings, text strings, arrays, maps,
// tagged items (the tag is dropped, the value kept), floats and the simple values.
// Definite and indefinite lengths both.
//
// And an ENCODER beside it, for the tokens the wallet sends: the same subset - unsigned
// integers, byte strings, text, arrays and maps with string keys.
//
// Untrusted input by definition - a token is a string somebody pasted into a chat - so
// every length is checked against what is left, nesting is capped, and anything
// malformed throws rather than returning half a value.

const MAX_DEPTH = 32;
const MAX_ITEMS = 100_000; // a token with more entries than this is not a token

export function decodeCbor(bytes) {
	const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	let pos = 0;
	let items = 0;
	const text = new TextDecoder("utf-8", { fatal: true });

	const need = (n) => {
		if (n < 0 || pos + n > buf.length) throw new Error("cbor: truncated");
	};

	function readLength(info) {
		if (info < 24) return info;
		if (info === 24) {
			need(1);
			return buf[pos++];
		}
		if (info === 25) {
			need(2);
			const v = view.getUint16(pos);
			pos += 2;
			return v;
		}
		if (info === 26) {
			need(4);
			const v = view.getUint32(pos);
			pos += 4;
			return v;
		}
		if (info === 27) {
			need(8);
			const v = view.getBigUint64(pos);
			pos += 8;
			if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("cbor: integer too large");
			return Number(v);
		}
		if (info === 31) return -1; // indefinite
		throw new Error("cbor: bad length");
	}

	function readChunks(major, info) {
		const len = readLength(info);
		if (len >= 0) {
			need(len);
			const out = buf.subarray(pos, pos + len);
			pos += len;
			return out;
		}
		// indefinite: definite chunks of the same major type until the break byte
		const parts = [];
		for (;;) {
			need(1);
			if (buf[pos] === 0xff) {
				pos++;
				break;
			}
			const b = buf[pos++];
			if (b >> 5 !== major || (b & 31) === 31) throw new Error("cbor: bad chunk");
			parts.push(readChunks(major, b & 31));
		}
		const total = parts.reduce((n, p) => n + p.length, 0);
		const out = new Uint8Array(total);
		let o = 0;
		for (const p of parts) {
			out.set(p, o);
			o += p.length;
		}
		return out;
	}

	function item(depth) {
		if (depth > MAX_DEPTH) throw new Error("cbor: too deep");
		if (++items > MAX_ITEMS) throw new Error("cbor: too many items");
		need(1);
		const b = buf[pos++];
		const major = b >> 5;
		const info = b & 31;
		switch (major) {
			case 0:
				return readLength(info);
			case 1:
				return -1 - readLength(info);
			case 2:
				return readChunks(2, info);
			case 3:
				return text.decode(readChunks(3, info));
			case 4: {
				const len = readLength(info);
				const out = [];
				if (len >= 0) for (let i = 0; i < len; i++) out.push(item(depth + 1));
				else
					for (;;) {
						need(1);
						if (buf[pos] === 0xff) {
							pos++;
							break;
						}
						out.push(item(depth + 1));
					}
				return out;
			}
			case 5: {
				const len = readLength(info);
				// a null-prototype object: keys come from the token, and "__proto__" as a
				// key must stay a key
				const out = Object.create(null);
				const one = () => {
					const k = item(depth + 1);
					if (typeof k !== "string" && typeof k !== "number") throw new Error("cbor: bad map key");
					out[k] = item(depth + 1);
				};
				if (len >= 0) for (let i = 0; i < len; i++) one();
				else
					for (;;) {
						need(1);
						if (buf[pos] === 0xff) {
							pos++;
							break;
						}
						one();
					}
				return out;
			}
			case 6:
				readLength(info); // the tag number - not needed for a token
				return item(depth + 1);
			case 7:
				if (info === 20) return false;
				if (info === 21) return true;
				if (info === 22 || info === 23) return null;
				if (info === 25) {
					need(2);
					const h = view.getUint16(pos);
					pos += 2;
					return halfToFloat(h);
				}
				if (info === 26) {
					need(4);
					const v = view.getFloat32(pos);
					pos += 4;
					return v;
				}
				if (info === 27) {
					need(8);
					const v = view.getFloat64(pos);
					pos += 8;
					return v;
				}
				throw new Error("cbor: bad simple value");
		}
		throw new Error("cbor: unreachable");
	}

	const value = item(0);
	if (pos !== buf.length) throw new Error("cbor: trailing bytes");
	return value;
}

function halfToFloat(h) {
	const s = h & 0x8000 ? -1 : 1;
	const e = (h >> 10) & 0x1f;
	const f = h & 0x3ff;
	if (e === 0) return s * 2 ** -14 * (f / 1024);
	if (e === 31) return f ? NaN : s * Infinity;
	return s * 2 ** (e - 15) * (1 + f / 1024);
}

export function encodeCbor(value) {
	const out = [];
	const head = (major, n) => {
		if (!Number.isSafeInteger(n) || n < 0) throw new Error("cbor: bad length");
		if (n < 24) out.push((major << 5) | n);
		else if (n < 0x100) out.push((major << 5) | 24, n);
		else if (n < 0x10000) out.push((major << 5) | 25, n >> 8, n & 0xff);
		else if (n < 0x100000000) out.push((major << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
		else throw new Error("cbor: too large");
	};
	const enc = (v) => {
		if (typeof v === "number") return head(0, v);
		if (typeof v === "string") {
			const b = new TextEncoder().encode(v);
			head(3, b.length);
			for (const x of b) out.push(x);
			return;
		}
		if (v instanceof Uint8Array) {
			head(2, v.length);
			for (const x of v) out.push(x);
			return;
		}
		if (Array.isArray(v)) {
			head(4, v.length);
			for (const x of v) enc(x);
			return;
		}
		if (v && typeof v === "object") {
			const e = Object.entries(v).filter(([, x]) => x !== undefined);
			head(5, e.length);
			for (const [k, x] of e) {
				enc(k);
				enc(x);
			}
			return;
		}
		throw new Error("cbor: unsupported value");
	};
	enc(value);
	return new Uint8Array(out);
}
