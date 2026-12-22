import "dotenv/config";
import express from "express";
import http from "node:http";
import path from "path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "url";
import { createModuleMap } from "./modules.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3000;
// Optional: when the history api runs alongside the static site, forward /api/*
// to it so the client reaches it same-origin (no CORS, no per-deploy config).
// This is a transparent passthrough only - the api stays its own process, holds
// the keys/logic, and the static server keeps serving files even if it's down.
const API_ORIGIN = process.env.API_ORIGIN || (process.env.API_PORT ? `http://127.0.0.1:${process.env.API_PORT}` : "");

const app = express();

// Whoever this process is entitled to call the client, for the api's benefit.
//
// This used to be flatly `req.socket.remoteAddress` on the reasoning that this
// proxy is the only hop the api trusts, so anything a client sent in
// x-forwarded-for was a lie and appending to it would let people mint fresh rate
// buckets by rotating fake addresses. Both halves of that are true, and the
// conclusion was still wrong: in production this process is NOT the edge. A tls
// terminator sits in front of it and connects over loopback, so remoteAddress is
// 127.0.0.1 and the header it took the trouble to set was being thrown away.
//
// The cost was not theoretical. Every per-IP token bucket in the api collapsed
// into one shared bucket - so a single heavy client could rate-limit the entire
// user base off /api/translate - and the media audit log recorded eight straight
// days of uploads with no client address on any of them, which is precisely the
// column it exists to have when somebody has to answer for what was hosted.
//
// So the header is trusted exactly when it can be: the peer being on loopback
// means the connection came from the terminator on this box rather than off the
// internet. Reached directly, this process IS the edge again, and an inbound
// x-forwarded-for is attacker-supplied and gets replaced - which keeps the
// original defence intact for the case it was actually written for.
//
// This depends on the terminator setting the header authoritatively. For nginx
// that is `proxy_set_header X-Forwarded-For $remote_addr;` - note $remote_addr
// and NOT $proxy_add_x_forwarded_for, which appends to whatever the client sent
// and hands the api a list with attacker-chosen entries at the front.
function clientAddress(req) {
	const peer = req.socket.remoteAddress || "";
	const loopback = peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
	const forwarded = req.headers["x-forwarded-for"];
	if (!loopback || !forwarded) return peer;
	// a list means something upstream appended rather than set; the address the
	// nearest trusted hop added is the last one, and everything before it came
	// from further out and cannot be trusted
	const chain = String(forwarded).split(",");
	return chain[chain.length - 1].trim() || peer;
}

if (API_ORIGIN) {
	const target = new URL(API_ORIGIN);
	const passthrough = (req, res) => {
		const proxyReq = http.request(
			{
				host: target.hostname,
				port: target.port,
				path: req.originalUrl, // includes /api/... and the query string
				method: req.method,
				headers: {
					...req.headers,
					// The upstream is addressed by its own host, as it must be...
					host: target.host,
					"x-forwarded-for": clientAddress(req),
					// ...but the ORIGINAL host has to survive the hop, because something
					// upstream needs to know what url the client actually asked for.
					//
					// NIP-98 signs the url. Rewriting Host to localhost:3001 and stopping
					// there meant the api rebuilt the request as
					// http://localhost:3001/api/censor while the browser had signed
					// https://glub.chat/api/censor - so every signed request failed
					// verification, on a proxy hop nobody was looking at, for a reason
					// that reads as "denied".
					"x-forwarded-host": req.headers["x-forwarded-host"] || req.headers.host || "",
					"x-forwarded-proto": req.headers["x-forwarded-proto"] || (req.socket.encrypted ? "https" : "http"),
				},
			},
			(proxyRes) => {
				// stream the response straight through - keeps SSE (/api/stream) live
				res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
				proxyRes.pipe(res);
			}
		);
		proxyReq.on("error", () => {
			if (!res.headersSent) res.status(502).end();
		});
		req.pipe(proxyReq);
	};

	app.use("/api", passthrough);
	// NIP-05 is resolved from the ROOT domain by every client that checks it
	// (https://glub.chat/.well-known/nostr.json?name=…), so this one path has to be
	// answered here even though the api owns the data. Mounted with app.get on the
	// exact path rather than app.use on the directory: nothing else under
	// /.well-known is ours to forward.
	app.get("/.well-known/nostr.json", passthrough);
	console.log(`proxying /api + /.well-known/nostr.json -> ${API_ORIGIN}`);
}

// The commit this process is actually running, short form, for the build stamp on
// the name gate.
//
// Read once at startup, which is exactly right here: the deploy loop pulls and
// restarts on every push, so the process and the commit it reports are the same
// thing by construction. Nothing is invented - if git is not there, or this is not
// a checkout, the stamp is simply absent rather than made up, and the gate reads
// "glub.chat // nostr client" with nothing after it.
const BUILD = (() => {
	try {
		return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
			cwd: path.join(__dirname, ".."),
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return "";
	}
})();

// index.html is served by hand rather than by express.static so the stamp can be
// substituted into it. The marker now sits in an ATTRIBUTE (data-build on the name
// gate's title) rather than in text, so it is ALWAYS substituted - with the empty
// string when there is no sha to hand. Left in place it would be a literal
// "<!--build-->" on screen, which is the one outcome worse than no stamp; the css
// draws nothing when the attribute is empty.
const INDEX = path.join(__dirname, "..", "public", "index.html");

// Carto's raster basemaps want a key since 2026 - without one every tile comes back
// watermarked (see map.js). The key is free and tied to whoever deployed this, so it
// belongs in the environment rather than in a file that is committed and served.
//
// Sanitised on the way through because it lands inside an html attribute: anything
// that is not key-shaped could close the attribute and inject markup, and a typo in an
// env var must not be able to do that. Carto's keys are hex-ish tokens; this accepts
// the characters a url-safe token can have and nothing else.
const TILE_KEY = String(process.env.GLUB_TILE_KEY || "")
	.trim()
	.replace(/[^A-Za-z0-9._~-]/g, "")
	.slice(0, 128);

// THE BUSY SWITCH, in the html itself. The api decides whether the global feed is a
// feed or a page of channels (api/feedmode.mjs); asking it here means the page arrives
// already in the right state - the channels page from the first frame, no flash of a
// feed that is about to be taken away. Asked over loopback, held for a few seconds so
// a burst of page loads is one question, and given up on quickly: the api being slow
// or down must never hold up the page, which then simply arrives with no verdict and
// lets the client judge for itself.
// PAUSED with the client's FLOOD_PAGE_PAUSED (app.js): while the flood page does not
// take over on its own, the html must not ask for it in the first frame either. The
// lookup is skipped and every page arrives with no verdict. Flip back with the client's.
const FEED_IN_HTML_PAUSED = false;
const FEED_CACHE_MS = 3000;
const FEED_TIMEOUT_MS = 300;
let feedCache = { at: 0, mode: "", seed: "" };

async function feedVerdict() {
	if (!API_ORIGIN || FEED_IN_HTML_PAUSED) return feedCache;
	if (Date.now() - feedCache.at < FEED_CACHE_MS) return feedCache;
	let mode = "";
	let seed = "";
	try {
		const r = await fetch(`${API_ORIGIN}/api/feedmode`, { signal: AbortSignal.timeout(FEED_TIMEOUT_MS) });
		if (r.ok) {
			const state = await r.json();
			if (state && (state.mode === "channels" || state.mode === "feed")) {
				mode = state.mode;
				// the rows ride along so the list can draw before the stream connects.
				// Inside a <script type="application/json">: every "<" escaped, so no
				// value in it can close the tag
				if (mode === "channels" && Array.isArray(state.rows)) seed = JSON.stringify(state.rows.slice(0, 60)).replace(/</g, "\\u003c");
			}
		}
	} catch {}
	feedCache = { at: Date.now(), mode, seed };
	return feedCache;
}

const modules = createModuleMap(path.join(__dirname, "..", "public"));

function sendIndex(_req, res) {
	fs.readFile(INDEX, "utf8", async (err, html) => {
		if (err) return res.status(500).type("text/plain").send("index unavailable");
		const [feed, mods] = await Promise.all([feedVerdict(), modules.tags()]);
		res.set("Cache-Control", "no-cache"); // same policy express.static applies below
		res.type("html").send(
			html
				.replace("<!--build-->", BUILD || "")
				.replace("<!--modules-->", () => mods.head)
				.replace(/\/js\/app\.js\?v=\d+(?=")/, (plain) => mods.entry || plain)
				.replace("<!--tilekey-->", TILE_KEY)
				.replace("<!--feedmode-->", feed.mode)
				.replace("<!--feedseed-->", feed.seed || "[]"),
		);
	});
}

app.get("/", sendIndex);
app.get("/index.html", sendIndex);
// glub.chat/guild#name - a guild invite. The page is the same app; the name rides in
// the fragment, which the browser never sends, so it never reaches this server or its
// logs (see guildInviteFromUrl in app.js).
app.get(["/guild", "/guild/"], sendIndex);
// glub.chat/about - the plain page that says what glub is (public/about.html). Its own
// clean address because that is the one search results and links show; the .html
// name still works through express.static below.
app.get(["/about", "/about/"], (_req, res) => {
	res.set("Cache-Control", "no-cache");
	res.sendFile(path.join(__dirname, "..", "public", "about.html"));
});

// A module asked for by its fingerprinted address (see modules.mjs) never changes, so the
// browser may keep it. Everything else falls through to the revalidating handler below.
app.get("/js/*", async (req, res, next) => {
	if (!req.query.h || !req.acceptsEncodings("gzip")) return next();
	const body = await modules.gzipped(req.path, String(req.query.h));
	if (!body) return next();
	res.set({ "Cache-Control": "public, max-age=31536000, immutable", "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
	res.type("js").send(body);
});

// html/js/css: no-cache means "revalidate every load" (cheap 304s via etag),
// never heuristic freshness - without this, browsers may serve a stale app.js
// for days after a deploy (ios standalone is especially sticky about it).
// images and other heavy assets can stay heuristically cached.
app.use(
	express.static(path.join(__dirname, "..", "public"), {
		setHeaders(res, filePath) {
			if (/\.(html|js|mjs|css)$/.test(filePath)) res.set("Cache-Control", "no-cache");
		},
	})
);

app.listen(PORT, () => {
	console.log(`glub-chat running on http://localhost:${PORT}${BUILD ? ` (build ${BUILD})` : ""}`);
});
