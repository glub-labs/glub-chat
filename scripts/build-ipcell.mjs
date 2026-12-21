#!/usr/bin/env node
// BUILD THE IP -> CELL TABLE.
//
// The client never asks the browser where it is. It gets its cell from the server,
// resolved off the request's own IP, so there is no permission prompt and nothing to
// grant or deny. That works because a precision-2 cell is roughly 1250km x 625km:
// deciding which one you are in needs continent-scale accuracy, not metres, and an IP
// gives that comfortably.
//
// The input is DB-IP's free city database (the same one permissionlesstech/georelays
// uses to place relays, so both halves of this product agree about where things are).
// It is 3.6 MILLION rows of city-level ranges, which is absurd for the question being
// asked - at this precision the whole planet has only 1024 possible answers, and the
// populated part has a couple of hundred.
//
// So this collapses it: every row becomes a cell, and consecutive ranges landing in the
// SAME cell merge into one run. That takes 3.59M rows to 1.46M runs.
//
// It is worth writing down why it is only 2.5x, because the obvious next move is wrong.
// Neighbouring IP ranges do NOT reliably share a region - DB-IP interleaves cities
// heavily, and 82% of the runs are under 1024 addresses. Absorbing those small runs into
// their neighbours compresses enormously (6x) and was measured before being rejected:
// it lands 6.3% of the address space in a DIFFERENT cell. One user in sixteen in the
// wrong room is not a rounding error, it is the product failing quietly for people who
// have no way to tell. So the table stays exact and pays for it in bytes instead.
//
// The bytes are then handled properly rather than approximately. JSON of this is 23MB;
// the same data as a delta-varint index plus a byte per run is a fraction of that, loads
// with no parsing, and answers in ~21 comparisons. Starts ascend, so their deltas are
// small and pack into one or two bytes each.
//
// Gaps in the source (unallocated or unlocated space) are preserved as explicit nulls
// rather than silently inheriting the previous row's cell. "I do not know where this
// IP is" is a real answer and the client has to be able to receive it.
//
//   node scripts/build-ipcell.mjs <dbip-city-ipv4-num.csv.gz> [out.bin]
//
// Re-run it when the database is refreshed. The output is committed, so a deploy does
// not need the 50MB source or a network fetch to boot.
import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createGunzip, gzipSync } from "node:zlib";
import { createInterface } from "node:readline";
import { latLonToGeohash } from "../api/geo.mjs";

const PRECISION = 2;

const [, , input, output = "api/data/ipcell.bin"] = process.argv;
if (!input) {
	console.error("usage: node scripts/build-ipcell.mjs <dbip-city-ipv4-num.csv.gz> [out.bin]");
	process.exit(1);
}

// starts[i] is the first address of a run, cells[i] the cell that run resolves to (or
// null for "unlocated"). A run ends where the next one begins, so only the starts are
// stored - half the table, and exactly what a binary search wants.
const starts = [];
const cells = [];
let rows = 0;
let skipped = 0;
let expected = 0; // the next address we expect a row to begin at, so gaps are visible

function push(start, cell) {
	// merging IS the compression: a row that resolves to the cell already running is
	// not a new entry, it is the same entry continuing.
	if (cells.length && cells[cells.length - 1] === cell) return;
	starts.push(start);
	cells.push(cell);
}

const rl = createInterface({
	input: createReadStream(input).pipe(createGunzip()),
	crlfDelay: Infinity,
});

for await (const line of rl) {
	if (!line) continue;
	// start,end,country,region,,city,,lat,lon,
	const f = line.split(",");
	if (f.length < 9) { skipped++; continue; }
	const start = Number(f[0]);
	const end = Number(f[1]);
	const lat = Number(f[7]);
	const lon = Number(f[8]);
	if (!Number.isFinite(start) || !Number.isFinite(end)) { skipped++; continue; }

	// A row with no usable coordinate is a HOLE, not an error: the range exists and is
	// allocated, we simply cannot place it. Recording it as null keeps it from being
	// swallowed by whichever located range happens to sit next to it.
	const located = Number.isFinite(lat) && Number.isFinite(lon)
		&& lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;

	if (start > expected) push(expected, null); // unallocated space between rows
	push(start, located ? latLonToGeohash(lat, lon, PRECISION) : null);
	expected = end + 1;
	rows++;
	if (rows % 500_000 === 0) console.error(`  ${rows.toLocaleString()} rows -> ${starts.length.toLocaleString()} runs`);
}
push(expected, null); // everything above the last row is unknown

// --- pack ---------------------------------------------------------------------------
//
// The cell strings repeat across a million runs, so they are dictionaried once and each
// run keeps an index into that dictionary. Index 0 is reserved for "unlocated", which is
// why the lookup can return null without a second structure to consult.
//
// Two bytes, not one. A byte was tried first on the reasoning that the planet has 1024
// possible precision-2 cells and land uses a fraction of them - this database uses 409,
// which overflows a byte immediately. The ceiling is asserted rather than assumed so a
// future database that grows past the format fails the build instead of the lookup.
const dict = [...new Set(cells.filter(Boolean))].sort();
if (dict.length > 0xffff) throw new Error(`${dict.length} distinct cells will not fit a 16-bit index`);
const dictIndex = new Map(dict.map((c, i) => [c, i + 1]));

const idx = Buffer.alloc(starts.length * 2);
for (let i = 0; i < cells.length; i++) {
	idx.writeUInt16LE(cells[i] === null ? 0 : dictIndex.get(cells[i]), i * 2);
}

// Deltas, LEB128. starts ascend, so almost every gap is small enough for one or two
// bytes where the absolute value would always have taken four.
const deltas = Buffer.alloc(starts.length * 5);
let dp = 0;
let prev = 0;
for (const s of starts) {
	let d = s - prev;
	prev = s;
	while (d >= 0x80) { deltas[dp++] = (d & 0x7f) | 0x80; d >>>= 7; }
	deltas[dp++] = d;
}

const header = Buffer.from(JSON.stringify({
	precision: PRECISION,
	built: new Date().toISOString().slice(0, 10),
	runs: starts.length,
	dict,
}) + "\n");
const lead = Buffer.alloc(4);
lead.writeUInt32LE(header.length, 0);
const packed = Buffer.concat([lead, header, deltas.subarray(0, dp), idx]);
await writeFile(output, packed);
await writeFile(`${output}.gz`, gzipSync(packed, { level: 9 }));

console.error(`\nrows read      ${rows.toLocaleString()}${skipped ? ` (${skipped} unparseable)` : ""}`);
console.error(`runs emitted   ${starts.length.toLocaleString()}  (${(rows / starts.length).toFixed(1)}x collapse, exact)`);
console.error(`distinct cells ${dict.length}`);
console.error(`packed         ${(packed.length / 1e6).toFixed(1)}MB  (${(dp / 1e6).toFixed(1)}MB deltas + ${(idx.length / 1e6).toFixed(1)}MB indices)`);
console.error(`gzipped        ${((await import("node:fs")).statSync(`${output}.gz`).size / 1e6).toFixed(1)}MB`);
console.error(`written        ${output}`);
