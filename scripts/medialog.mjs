// Read the upload audit trail from the command line. Run: npm run medialog -- <query>
//
// THE ONLY DOOR, now. This api used to host media at /api/media and wrote a row
// here for every upload; that whole path is gone (see the note near the top of
// api/index.mjs), and so are the writer and the http lookups that went with it.
// What is left is one frozen sqlite file recording the uploads that did happen,
// and this script.
//
// Frozen is the word: nothing appends to it, and the hourly sweep that used to
// age rows out at 14 days went with the writer. That is deliberate rather than
// incidental - a record under a preservation obligation must not delete itself on
// a timer - but it also means the file no longer forgets IP addresses on its own.
// Whoever holds it decides when it has served its purpose.
//
// Opened READ-ONLY, always. This file is evidence, so a tool that reads it must
// not be able to change it.
//
// What the log CANNOT see, stated plainly because a log you misread is worse than
// none:
//   - DM images. NIP-17 gift-wraps the content, so no event the api ever saw
//     names the url. Those upload rows stand alone, with no pubkey attached.
//   - Note/geotag images, and everything uploaded after the switch to nostr.build
//     - they never touched this origin, so there is no upload row at all, only
//     the signed event if it happened to be one the api cached.
//   - Anyone who took a url and re-posted it somewhere the api does not read.
// The upload row is the reliable half; the event join is enrichment.
//
// A .db written in WAL mode is only half the story - recent writes live in the
// sidecar -wal file until a checkpoint folds them in. So a snapshot is the three
// files together, named <name>.db, <name>.db-wal, <name>.db-shm. Copy only the
// .db and you silently read a stale database with no error to tell you so; this
// script says when the sidecar is missing rather than letting that pass.
//
// Queries, mirroring the ways an incident actually reaches you:
//   summary            what is in this file at all - volume, days, clients, spread
//   recent [n]         the last n uploads
//   file <name>        ONE upload and every event that published it (the report shape)
//   hash <sha256>      by content, either side of the rebuild - for a hash from a
//                      match service, which will have hashed what we SERVE
//   ip <addr>          everything from one address
//   pubkey <hex>       everything one identity published
//   event <id>         what a single signed event carried
//   spread             files published by more than one identity
//   preserve <name>    lift one incident into a standalone json extract you can
//                      keep, mail, or hand over without shipping the whole db
//   trace <name>       recover the client address from nginx's log, for the rows
//                      written while this db was recording loopback for everybody
// Add --json for the raw rows, --db <path> for a file that isn't the default.
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB = process.env.API_MEDIA_LOG_DB || path.join(__dirname, "..", "api", "glub-medialog.db");

const argv = process.argv.slice(2);
const flag = (name) => {
	const i = argv.indexOf(name);
	if (i === -1) return null;
	const v = argv[i + 1];
	argv.splice(i, v == null ? 1 : 2);
	return v ?? "";
};
const asJson = argv.includes("--json") && (argv.splice(argv.indexOf("--json"), 1), true);
const dbPath = flag("--db") || DEFAULT_DB;
const outFile = flag("--out");
const accessLog = flag("--access-log");
const traceWindow = flag("--window");
const [cmd = "summary", ...rest] = argv;

if (!existsSync(dbPath)) {
	console.error(`no such db: ${dbPath}\n(use --db <path>, or set API_MEDIA_LOG_DB)`);
	process.exit(1);
}
// Loud, because the failure it prevents is silent: an un-checkpointed db reads
// clean and just answers with less than it holds.
if (!existsSync(`${dbPath}-wal`)) {
	console.error(`note: no ${path.basename(dbPath)}-wal alongside this file.`);
	console.error("      if this is a copy, the sidecar may have been left behind and recent rows with it.\n");
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const all = (sql, ...a) => db.prepare(sql).all(...a);
const one = (sql, ...a) => db.prepare(sql).get(...a);

const iso = (t) => (t ? new Date(Number(t) * 1000).toISOString().replace("T", " ").slice(0, 19) : "-");
const kb = (n) => `${Math.round((Number(n) || 0) / 1024)}kb`;
const out = (obj) => console.log(JSON.stringify(obj, null, 2));
const rule = (s) => console.log(`\n${s}\n${"-".repeat(s.length)}`);

// Every upload row carries an ip and a user agent, so nothing here prints one
// unless it was asked for by name. A summary is for "how much and from where",
// and it should not be a way to skim identifying data you had no question about.
function summary() {
	const u = one("SELECT COUNT(*) AS n, SUM(ok) AS stored, MIN(at) AS lo, MAX(at) AS hi FROM uploads");
	const p = one("SELECT COUNT(*) AS n, COUNT(DISTINCT pubkey) AS people, COUNT(DISTINCT file) AS files FROM publications");
	if (asJson) return out({ uploads: u, publications: p });
	rule("summary");
	console.log(`  db          ${dbPath}`);
	console.log(`  uploads     ${u.n} (${u.stored} stored, ${u.n - u.stored} refused)`);
	console.log(`  window      ${iso(u.lo)} .. ${iso(u.hi)}`);
	console.log(`  published   ${p.n} events by ${p.people} identities, covering ${p.files} of ${u.stored} stored files`);

	rule("by day");
	for (const r of all("SELECT date(at,'unixepoch') AS d, COUNT(*) AS n, SUM(ok) AS ok FROM uploads GROUP BY d ORDER BY d")) {
		console.log(`  ${r.d}  ${String(r.n).padStart(5)} posts  ${String(r.ok).padStart(5)} stored`);
	}
	rule("by type");
	for (const r of all("SELECT mime, COUNT(*) AS n, SUM(bytes_out) AS b FROM uploads WHERE ok=1 GROUP BY mime ORDER BY n DESC")) {
		console.log(`  ${String(r.mime).padEnd(14)} ${String(r.n).padStart(5)}  ${((r.b || 0) / 1e6).toFixed(1)}mb served`);
	}
	rule("by client");
	for (const r of all("SELECT device, COUNT(*) AS n FROM uploads GROUP BY device ORDER BY n DESC")) {
		console.log(`  ${String(r.device || "(none)").padEnd(18)} ${r.n}`);
	}
	rule("distinct source addresses");
	// The number, not the list. If this says 1 on a public deployment, the proxy in
	// front is not passing the client through and every per-IP answer in this file
	// is one bucket - worth seeing at a glance rather than discovering mid-incident.
	const ips = one("SELECT COUNT(DISTINCT ip) AS n FROM uploads");
	console.log(`  ${ips.n}${ips.n === 1 ? "  <- every row shares one address; check the proxy's x-forwarded-for" : ""}`);

	rule("refusals");
	const bad = all("SELECT reason, COUNT(*) AS n FROM uploads WHERE ok=0 GROUP BY reason ORDER BY n DESC");
	if (!bad.length) console.log("  none");
	for (const r of bad) console.log(`  ${String(r.reason).padEnd(24)} ${r.n}`);

	rule("where it was published");
	for (const r of all("SELECT geohash, COUNT(*) AS n FROM publications GROUP BY geohash ORDER BY n DESC LIMIT 15")) {
		console.log(`  #${String(r.geohash || "(none)").padEnd(16)} ${r.n}`);
	}
}

// The shape a takedown or a police request is actually written from: what was
// uploaded, by what client, and every separate act of publishing it.
function forFile(file) {
	const upload = one("SELECT * FROM uploads WHERE file = ?", String(file));
	if (!upload) {
		// A url can name a file we never issued, or one already pruned. Those are
		// different answers and the second is the one worth saying out loud.
		const span = one("SELECT MIN(at) AS lo FROM uploads");
		console.log(`no upload row for ${file}.`);
		console.log(`this log starts at ${iso(span.lo)} - if the file predates that, the row has aged out.`);
		return;
	}
	const pubs = all("SELECT * FROM publications WHERE file = ? ORDER BY at ASC", upload.file);
	if (asJson) return out({ upload, publications: pubs.map((p) => ({ ...p, json: JSON.parse(p.json) })) });
	rule(`upload ${upload.file}`);
	console.log(`  received    ${iso(upload.at)}`);
	console.log(`  type        ${upload.mime}   ${kb(upload.bytes_in)} in -> ${kb(upload.bytes_out)} served`);
	console.log(`  sha256 in   ${upload.sha256_in}`);
	console.log(`  sha256 out  ${upload.sha256_out}   <- what a hash-matching service would have`);
	console.log(`  address     ${upload.ip}${upload.forwarded && upload.forwarded !== upload.ip ? `   (x-forwarded-for: ${upload.forwarded})` : ""}`);
	console.log(`  client      ${upload.device}   ${upload.lang || "(no accept-language)"}`);
	console.log(`  user agent  ${upload.ua}`);
	console.log(`  origin      ${upload.origin || "(none)"}`);
	rule(`published ${pubs.length} time${pubs.length === 1 ? "" : "s"}`);
	if (!pubs.length) {
		// Not "nobody saw it": DM images are gift-wrapped and never name their url in
		// anything this api can read, so an unpublished row is also what a DM looks like.
		console.log("  no event we saw carried this url. it may have gone out in a DM, which is opaque to us.");
	}
	for (const p of pubs) {
		const ev = JSON.parse(p.json);
		const name = (ev.tags || []).find((t) => t[0] === "n")?.[1] || "";
		console.log(`  ${iso(p.at)}  kind ${p.kind}  #${p.geohash || "-"}  ${p.pubkey}${name ? `  (calling themselves "${name}")` : ""}`);
		console.log(`    event ${p.event_id}`);
	}
	if (pubs.length) console.log(`\n  the signed events are stored verbatim - '--json' prints them for independent verification.`);
}

function byHash(h) {
	const hash = String(h).toLowerCase();
	const rows = all("SELECT * FROM uploads WHERE sha256_out = ? OR sha256_in = ? ORDER BY at DESC", hash, hash);
	if (asJson) return out(rows);
	rule(`${rows.length} upload${rows.length === 1 ? "" : "s"} matching ${hash.slice(0, 16)}...`);
	for (const r of rows) {
		const side = r.sha256_out === hash ? "as served" : "as sent";
		console.log(`  ${iso(r.at)}  ${r.file || `(refused: ${r.reason})`}  ${r.mime}  ${side}  ${r.ip}  ${r.device}`);
	}
	if (rows.length > 1) console.log(`\n  the same bytes uploaded ${rows.length} times - each got its own filename and its own row.`);
}

function byIp(ip, limit) {
	const rows = all("SELECT * FROM uploads WHERE ip = ? ORDER BY at DESC LIMIT ?", String(ip), limit);
	if (asJson) return out(rows);
	rule(`${rows.length} upload${rows.length === 1 ? "" : "s"} from ${ip}`);
	for (const r of rows) console.log(`  ${iso(r.at)}  ${String(r.file || `(refused: ${r.reason})`).padEnd(26)} ${String(r.mime).padEnd(12)} ${kb(r.bytes_out || r.bytes_in).padStart(8)}  ${r.device}`);
}

function byPubkey(pk, limit) {
	const rows = all("SELECT * FROM publications WHERE pubkey = ? ORDER BY at DESC LIMIT ?", String(pk).toLowerCase(), limit);
	if (asJson) return out(rows.map((r) => ({ ...r, json: JSON.parse(r.json) })));
	rule(`${rows.length} publication${rows.length === 1 ? "" : "s"} by ${pk}`);
	for (const r of rows) console.log(`  ${iso(r.at)}  ${r.file}  kind ${r.kind}  #${r.geohash || "-"}  event ${r.event_id.slice(0, 16)}...`);
	// The identity published these; it did not necessarily upload them. Saying so
	// here rather than leaving it to be assumed, because the two get conflated and
	// the difference is the whole point of keeping the tables apart.
	if (rows.length) console.log(`\n  note: this is who PUBLISHED the url. cross-check 'file <name>' for who uploaded it.`);
}

function byEvent(id) {
	const rows = all("SELECT * FROM publications WHERE event_id = ?", String(id).toLowerCase());
	if (asJson) return out(rows.map((r) => ({ ...r, json: JSON.parse(r.json) })));
	rule(`event ${id}`);
	if (!rows.length) return void console.log("  no media we issued was carried by this event.");
	for (const r of rows) console.log(`  ${iso(r.at)}  ${r.file}  by ${r.pubkey}  #${r.geohash || "-"}`);
}

// One file, several identities. Either a repost, or the same person on more than
// one key - and it is the shape a thing being deliberately spread looks like.
function spread() {
	const rows = all(`
		SELECT file, COUNT(*) AS events, COUNT(DISTINCT pubkey) AS people, MIN(at) AS lo, MAX(at) AS hi
		FROM publications GROUP BY file HAVING people > 1 ORDER BY people DESC, events DESC`);
	if (asJson) return out(rows);
	rule(`${rows.length} file${rows.length === 1 ? "" : "s"} published by more than one identity`);
	for (const r of rows) console.log(`  ${r.file}  ${String(r.people).padStart(3)} identities  ${String(r.events).padStart(3)} events  ${iso(r.lo)} .. ${iso(r.hi)}`);
}

// Lift one incident out of the rotation.
//
// The retention sweep is a feature - this log holds addresses and user agents, and
// keeping those past the window in which they are useful is its own harm. But it
// does not know the difference between a fortnight of ordinary uploads and the one
// record somebody will be asked for under oath, and it will delete both. So when an
// incident is live, its rows have to leave the db.
//
// Written as one self-contained json file: the upload, every other upload of the
// same bytes, every event that published any of them, and everything else those
// identities published. That last hop is deliberately included - the question after
// "who posted this" is always "what else did they post", and by the time it gets
// asked the rows are gone.
//
// The signed events go in verbatim, exactly as they arrived, because a re-serialized
// copy is no longer the thing whose signature verifies. Anyone can check them
// against the pubkey without trusting this file or us.
//
// What it deliberately does NOT contain is the media. The file expired on its own
// 24h clock and this tool would not copy it if it were still there: a hash and a
// signed event can be mailed to anybody, and the thing itself cannot.
function preserve(file, outPath) {
	const seed = one("SELECT * FROM uploads WHERE file = ?", String(file));
	if (!seed) return void console.error(`no upload row for ${file} - nothing to preserve.`);

	// same bytes, any filename: one image re-uploaded is one incident, not three
	const uploads = seed.sha256_out
		? all("SELECT * FROM uploads WHERE sha256_out = ? OR sha256_in = ? ORDER BY at", seed.sha256_out, seed.sha256_out)
		: [seed];
	const files = [...new Set(uploads.map((u) => u.file).filter(Boolean))];
	const pubs = files.flatMap((f) => all("SELECT * FROM publications WHERE file = ? ORDER BY at", f));
	const pubkeys = [...new Set(pubs.map((p) => p.pubkey))];
	const alsoBy = pubkeys.flatMap((pk) =>
		all("SELECT * FROM publications WHERE pubkey = ? AND file NOT IN (SELECT value FROM json_each(?)) ORDER BY at", pk, JSON.stringify(files)),
	);

	const bundle = {
		preserved_at: new Date().toISOString(),
		source_db: path.resolve(dbPath),
		note: "Upload audit records exported from glub.chat. Media not included - it expired on a 24h clock. Events are verbatim as received and independently verifiable against their pubkey.",
		subject: { file: seed.file, sha256_in: seed.sha256_in, sha256_out: seed.sha256_out },
		uploads,
		publications: pubs.map((p) => ({ ...p, json: JSON.parse(p.json) })),
		same_identities_other_media: alsoBy.map((p) => ({ ...p, json: JSON.parse(p.json) })),
	};

	const out = outPath || `medialog-${seed.file || "incident"}-${new Date().toISOString().slice(0, 10)}.json`;
	writeFileSync(out, JSON.stringify(bundle, null, 2));
	rule(`preserved ${seed.file}`);
	console.log(`  ${uploads.length} upload row(s) - the same bytes under ${files.length} filename(s)`);
	console.log(`  ${pubs.length} publication(s) by ${pubkeys.length} identit${pubkeys.length === 1 ? "y" : "ies"}`);
	console.log(`  ${alsoBy.length} other publication(s) by those same identities`);
	console.log(`\n  -> ${path.resolve(out)}`);
	console.log(`\n  this file is now outside the retention sweep. the rows still in the db are not:`);
	console.log(`  they age out on their own timestamp, so copy the db's three files too if you want the original.`);
}

// --- recovering an address the api never saw ---------------------------------
//
// For a long time every row in this db recorded 127.0.0.1 as the client, because
// the static server overwrote x-forwarded-for with the address of whoever
// connected to IT - which in production is nginx, on loopback. That is fixed, but
// it cannot be fixed retroactively: those rows have no address in them and never
// will.
//
// The address was not lost, though, only never passed along. nginx terminates the
// connection, so it always knew, and its access log records $remote_addr on every
// line. This joins the two: take the timestamp and user agent of an upload we DO
// have, and find the request in nginx's log that must have carried it.
//
// The match is deliberately over-determined. A second-precision timestamp alone
// could land on a neighbouring request on a busy host, so a candidate has to agree
// on the method and path as well, and the user agent and byte count are reported
// for every hit so a human can see how well it lines up before relying on it. This
// prints candidates; it does not conclude.
//
// nginx's "combined" format, which is the default:
//   $remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent
//   "$http_referer" "$http_user_agent"
const NGINX_RE =
	/^(\S+) \S+ \S+ \[([^\]]+)\] "([A-Z]+) ([^ "]*)[^"]*" (\d{3}) (\d+|-) "([^"]*)" "([^"]*)"/;
const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

// "15/Aug/2026:20:49:27 +0000" -> unix seconds. The offset is part of the stamp,
// so a box that is not on UTC still lines up without anyone having to know that.
function nginxTime(s) {
	const m = /^(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(String(s).trim());
	if (!m) return NaN;
	const [, d, mon, y, hh, mm, ss, sign, oh, om] = m;
	const utc = Date.UTC(+y, MONTHS[mon], +d, +hh, +mm, +ss) / 1000;
	const offset = (sign === "-" ? -1 : 1) * (+oh * 3600 + +om * 60);
	return utc - offset;
}

function readLog(file) {
	const buf = readFileSync(file);
	// rotated logs are gzipped, and those are exactly the ones an old incident needs
	const text = (file.endsWith(".gz") ? zlib.gunzipSync(buf) : buf).toString("utf8");
	return text.split("\n");
}

function trace(file, logPaths, windowSec) {
	const upload = one("SELECT * FROM uploads WHERE file = ?", String(file));
	if (!upload) return void console.error(`no upload row for ${file}.`);
	const logs = String(logPaths).split(",").map((s) => s.trim()).filter(Boolean);
	const missing = logs.filter((l) => !existsSync(l));
	if (missing.length) return void console.error(`no such log: ${missing.join(", ")}`);

	let hits = [];
	for (const lp of logs) {
		let lines;
		try {
			lines = readLog(lp);
		} catch (e) {
			console.error(`could not read ${lp}: ${e.message}`);
			continue;
		}
		for (const line of lines) {
			const m = NGINX_RE.exec(line);
			if (!m) continue;
			const [, ip, stamp, method, url, status, bytes, referer, ua] = m;
			const at = nginxTime(stamp);
			if (!Number.isFinite(at) || Math.abs(at - upload.at) > windowSec) continue;
			// the upload is a POST to the media endpoint; a GET of the file is somebody
			// viewing it later, which is a different question
			if (method !== "POST" || !/\/api\/media\b/.test(url)) continue;
			hits.push({ log: path.basename(lp), ip, at, drift: at - upload.at, status, bytes, referer, ua, uaMatch: ua === upload.ua });
		}
	}
	// Overlapping logs are the normal thing to pass - "access.log,access.log.1.gz"
	// covers the boundary without having to know which side of a rotation an
	// incident fell on - and the overlap means the same request is read twice.
	// Counting it twice would turn one clean answer into a warning that two requests
	// match equally well, which is the opposite of what the extra file was for.
	const seen = new Map();
	for (const h of hits) {
		const key = `${h.ip}|${h.at}|${h.status}|${h.bytes}|${h.ua}`;
		if (seen.has(key)) seen.get(key).logs.push(h.log);
		else seen.set(key, { ...h, logs: [h.log] });
	}
	hits = [...seen.values()];
	hits.sort((a, b) => Number(b.uaMatch) - Number(a.uaMatch) || Math.abs(a.drift) - Math.abs(b.drift));

	if (asJson) return out({ upload, window: windowSec, candidates: hits });
	rule(`upload ${upload.file}`);
	console.log(`  received   ${iso(upload.at)} utc  (epoch ${upload.at})`);
	console.log(`  recorded   ${upload.ip}${/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(upload.ip) ? "   <- loopback: the api never saw the client" : ""}`);
	console.log(`  bytes      ${upload.bytes_in} on the wire`);
	console.log(`  agent      ${upload.ua}`);
	rule(`${hits.length} candidate request${hits.length === 1 ? "" : "s"} in the access log (+/- ${windowSec}s)`);
	if (!hits.length) {
		console.log("  nothing matched. the log may be rotated away, on a different clock, or in a");
		console.log("  format this does not parse (it expects nginx 'combined'). widen with --window.");
		return;
	}
	for (const h of hits) {
		console.log(`  ${h.ip.padEnd(40)} ${iso(h.at)}  ${h.drift >= 0 ? "+" : ""}${h.drift}s  http ${h.status}  ${h.bytes} bytes  ${h.uaMatch ? "AGENT MATCHES" : "agent differs"}`);
		if (!h.uaMatch) console.log(`      its agent: ${h.ua}`);
	}
	const strong = hits.filter((h) => h.uaMatch);
	console.log("");
	if (strong.length === 1) {
		console.log(`  one request agrees on time, method, path and user agent: ${strong[0].ip}`);
		console.log("  that is the address nginx accepted the upload from. It is the connecting");
		console.log("  address only - a vpn, a relay or carrier nat would all look like this - which");
		console.log("  is a question for whoever can compel the answer, not one this can settle.");
	} else if (strong.length > 1) {
		console.log(`  ${strong.length} requests agree on everything checked. Narrow with --window before relying on any of them.`);
	} else {
		console.log("  no candidate matched on user agent. Treat these as leads, not as an answer.");
	}
}

function recent(n) {
	const rows = all("SELECT * FROM uploads ORDER BY at DESC LIMIT ?", n);
	if (asJson) return out(rows);
	rule(`last ${rows.length} uploads`);
	for (const r of rows) console.log(`  ${iso(r.at)}  ${String(r.file || `(refused: ${r.reason})`).padEnd(26)} ${String(r.mime).padEnd(12)} ${kb(r.bytes_out || r.bytes_in).padStart(8)}  ${r.device}`);
}

const limit = Math.min(1000, Math.max(1, Number(rest[1]) || 100));
switch (cmd) {
	case "summary": summary(); break;
	case "recent": recent(Math.min(1000, Math.max(1, Number(rest[0]) || 20))); break;
	case "file": rest[0] ? forFile(rest[0]) : console.error("usage: file <name.ext>"); break;
	case "hash": rest[0] ? byHash(rest[0]) : console.error("usage: hash <sha256>"); break;
	case "ip": rest[0] ? byIp(rest[0], limit) : console.error("usage: ip <address>"); break;
	case "pubkey": rest[0] ? byPubkey(rest[0], limit) : console.error("usage: pubkey <hex>"); break;
	case "event": rest[0] ? byEvent(rest[0]) : console.error("usage: event <id>"); break;
	case "spread": spread(); break;
	case "preserve": rest[0] ? preserve(rest[0], outFile) : console.error("usage: preserve <name.ext> [--out <path.json>]"); break;
	case "trace":
		if (!rest[0] || !accessLog) console.error("usage: trace <name.ext> --access-log <path[,path...]> [--window <seconds>]");
		else trace(rest[0], accessLog, Math.min(3600, Math.max(0, Number(traceWindow) || 2)));
		break;
	default:
		console.error(`unknown query: ${cmd}`);
		console.error("try: summary | recent [n] | file <name> | hash <sha> | ip <addr> | pubkey <hex> | event <id> | spread | preserve <name> | trace <name>");
		process.exit(1);
}
db.close();
