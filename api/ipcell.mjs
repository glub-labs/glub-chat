// WHICH CELL IS THIS IP IN?
//
// The one server-side question the lite client asks. It exists so the browser never has
// to: `navigator.geolocation` costs a permission prompt that cannot be suppressed, and
// "this site wants to know your location" is a far heavier thing to put in front of
// someone than the product is asking for. A precision-2 cell is ~1250km x 625km. An IP
// answers that comfortably, and it answers it before the page has finished loading.
//
// The table is built by scripts/build-ipcell.mjs - see that file for why it is exact
// rather than compressed further. Here it is just: gunzip once, two typed arrays, and a
// binary search.
//
// THIS IS AN ESTIMATE AND THE CALLER MUST BE ABLE TO HEAR "I DO NOT KNOW". VPNs, proxies
// and Tor all resolve to somewhere that is not the reader, unallocated space resolves to
// nothing at all, and a reader near a cell boundary can land one cell over. None of
// those are failures of this lookup; they are what an IP is worth. `null` is a real
// answer and the route above turns it into a fallback rather than an error.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));

let starts = null; // Uint32Array, ascending - the first address of each run
let cellIdx = null; // Uint16Array - 0 = unlocated, else index+1 into `dict`
let dict = [];
let meta = { precision: 2, built: null, runs: 0 };
let loadError = null;

// Lazy and memoised: the first caller pays for it, and a server that never answers a
// /cell request never spends the 6MB. Failure is remembered too - a missing table
// should degrade to "I don't know" on every request, not re-read a missing file on
// every request.
function load() {
	if (starts || loadError) return;
	try {
		const path = join(HERE, "data", "ipcell.bin.gz");
		const raw = gunzipSync(readFileSync(path));
		const headerLen = raw.readUInt32LE(0);
		const header = JSON.parse(raw.subarray(4, 4 + headerLen).toString("utf8"));
		dict = header.dict;
		meta = { precision: header.precision, built: header.built, runs: header.runs };

		// deltas (LEB128) then one 16-bit index per run. The delta section's length is
		// not recorded: it ends where the fixed-width index section begins, counting
		// back from the end of the file.
		const idxBytes = header.runs * 2;
		const deltas = raw.subarray(4 + headerLen, raw.length - idxBytes);
		const idxBuf = raw.subarray(raw.length - idxBytes);

		starts = new Uint32Array(header.runs);
		let p = 0;
		let acc = 0;
		for (let i = 0; i < header.runs; i++) {
			let shift = 0;
			let value = 0;
			let byte;
			do {
				byte = deltas[p++];
				value |= (byte & 0x7f) << shift;
				shift += 7;
			} while (byte & 0x80);
			acc += value >>> 0;
			starts[i] = acc;
		}
		cellIdx = new Uint16Array(header.runs);
		for (let i = 0; i < header.runs; i++) cellIdx[i] = idxBuf.readUInt16LE(i * 2);
	} catch (err) {
		loadError = err;
		console.error(`[ipcell] no IP table, every lookup will answer "unknown": ${err.message}`);
	}
}

// "1.2.3.4" -> 16909060, or null. IPv6 returns null deliberately: the table is v4-only
// (as is DB-IP's free tier), and guessing at a v6 address would be worse than admitting
// there is no answer. An IPv4-mapped v6 address (::ffff:1.2.3.4) is unwrapped, because
// that is how node reports a v4 client on a dual-stack socket and it IS a v4 address.
export function ipToNumber(ip) {
	if (typeof ip !== "string") return null;
	let s = ip.trim();
	if (s.startsWith("::ffff:")) s = s.slice(7);
	const parts = s.split(".");
	if (parts.length !== 4) return null;
	let n = 0;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const b = Number(part);
		if (b > 255) return null;
		n = n * 256 + b;
	}
	return n >>> 0;
}

// Private, loopback and link-local space. Worth naming separately from "not in the
// table": in development every request comes from 127.0.0.1, and answering "unknown"
// for it is correct but looks like a broken table. The caller can tell them apart.
export function isPrivateIp(n) {
	if (n === null) return false;
	return (
		n >>> 24 === 10 || // 10/8
		n >>> 24 === 127 || // 127/8
		(n >>> 20) === 0xac1 || // 172.16/12
		(n >>> 16) === 0xc0a8 || // 192.168/16
		(n >>> 16) === 0xa9fe || // 169.254/16
		n >>> 24 === 0 // 0/8
	);
}

// WHY there is no answer, which is a different question from whether there is one.
//
// Every one of these reasons produces the same `cell: null` and the same reader landing
// in the global feed, and they want completely different fixes - a missing table is a
// deploy problem, a private address is an nginx problem, an unlocated range is nobody's
// problem at all. Told apart here so an operator can curl the route and know which,
// instead of inferring it from a symptom shared by four causes.
//
// This was added after exactly that confusion: the region channel was not opening in
// production, the table was loaded and healthy, and there was no way to see from outside
// that req.ip was arriving as 127.0.0.1.
export function cellReasonForIp(ip) {
	load();
	if (!starts) return "no-table";
	const n = ipToNumber(ip);
	// ipToNumber deliberately refuses IPv6 rather than guessing; the free DB-IP tier this
	// is built from is v4-only, so a v6 caller genuinely has no answer here
	if (n === null) return "not-ipv4";
	if (isPrivateIp(n)) return "private";
	return cellForIp(ip) ? "ip" : "unlocated";
}

export function cellForIp(ip) {
	load();
	if (!starts) return null;
	const n = ipToNumber(ip);
	if (n === null || isPrivateIp(n)) return null;

	// last run whose start is <= n
	let lo = 0;
	let hi = starts.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >>> 1;
		if (starts[mid] <= n) lo = mid;
		else hi = mid - 1;
	}
	const slot = cellIdx[lo];
	return slot === 0 ? null : dict[slot - 1];
}

export function ipcellStats() {
	load();
	return { ...meta, loaded: !!starts, error: loadError ? loadError.message : null };
}
