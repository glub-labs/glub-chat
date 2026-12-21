#!/usr/bin/env node
// glub-cli - read and write glub.chat / bitchat geohash channels from a terminal.
//
//   npm run cli                    the global feed (every channel at once)
//   npm run cli -- dr5r            one channel
//   node scripts/glub-cli.mjs --help
//
// Built to be run ON the box that hosts the api, over ssh: it talks to the api over
// plain http (127.0.0.1:3001 by default), so it needs nothing the api does not already
// have - node, and the repo's own nostr-tools. Point it elsewhere with --api.
//
// WHAT IT IS: the bare minimum. Messages in, messages out, switching channel. None of
// the web client's furniture - formatting, flair, reactions, games, the whitelist, the
// geofilter - and nothing it does is glub-specific on the wire: a kind-20000 with a
// geohash and a name, which is what every bitchat client reads.
//
//   reading    /api/history for the backlog, then /api/stream (server-sent events) for
//              what arrives after. Every event's signature is checked here, so a
//              compromised api cannot put words in anybody's mouth.
//   writing    signed here, with the NIP-13 proof of work the api's publish route
//              requires (GLUB_PUBLISH_MIN_POW, 12 bits by default), then POSTed to the
//              path /api/health names. The key never leaves this process.
//
// IDENTITY: a key of its own, created on first run and kept in ~/.config/glub/cli.json
// (mode 600), so the cli is somebody consistent rather than a new stranger every time.
// Use --nsec or GLUB_NSEC to be somebody else - for example your own browser identity,
// exported from settings. The name is remembered with it; /name changes it.

import { createInterface } from "node:readline";
import { readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

// NODE 18 OR NEWER, checked before anything else loads. fetch, web streams and the
// webcrypto the signing library needs are all built in from 18; on anything older the
// first symptom is "fetch is not defined", which reads like the api being down. The
// usual cause is an nvm-managed node that this shell is not actually using - `sudo`
// drops nvm's PATH, and `nvm use` only affects the shell it was typed in.
const NODE_MAJOR = Number(process.versions.node.split(".")[0]);
if (NODE_MAJOR < 18 || typeof fetch !== "function") {
	console.error(`glub-cli: needs node 18 or newer, but this is node ${process.versions.node} (${process.execPath}).
  with nvm:  nvm use 22   then   npm run cli      (two commands)
        or:  nvm exec 22 npm run cli
  not under sudo - it drops nvm's PATH and falls back to the system node.`);
	process.exit(1);
}

const { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, nip19 } = await import("nostr-tools");
const { minePow } = await import("nostr-tools/nip13");

const CHAT_KIND = 20000;
const POW_BITS = Number(process.env.GLUB_CLI_POW ?? 12);
const MAX_LEN = 255; // what the web client's composer allows
// a secret key never goes out as a message, however it got into the line - the same
// rule the web client's transmit() enforces
const NSEC_RE = /nsec1[0-9a-z]{20,}/i;
const GEOHASH_RE = /^[0-9bcdefghjkmnpqrstuvwxyz]{1,12}$/;

// --- arguments ----------------------------------------------------------------------

function usage() {
	return `glub-cli - chat on glub.chat / bitchat geohash channels from a terminal

usage: node scripts/glub-cli.mjs [options] [geohash]

  geohash           channel to open (e.g. dr5r). Omit for the global feed.

options:
  --api <url>       the api to talk to (default $GLUB_API or http://127.0.0.1:3001)
  --name <name>     your display name (remembered)
  --nsec <nsec>     use this key instead of the cli's own (or set $GLUB_NSEC)
  --history <n>     backlog lines to show on opening a channel (default 30)
  --send <text>     send one message and exit (needs a geohash)
  --help            this

in the chat:
  <text>            send to the current channel
  /join <geohash>   switch channel        /global   the global feed
  /name <name>      change your name      /whoami   your npub and key file
  /nsec             your key: show it, import one, or make a new one
                    (asks for the nsec at a hidden prompt - never type it after /nsec)
  /help             commands              /quit     leave (or ctrl-d)`;
}

function parseArgs(argv) {
	const out = { api: process.env.GLUB_API || "http://127.0.0.1:3001", history: 30 };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => {
			if (i + 1 >= argv.length) fail(`${a} needs a value`);
			return argv[++i];
		};
		if (a === "--help" || a === "-h") out.help = true;
		else if (a === "--api") out.api = next();
		else if (a === "--name") out.name = next();
		else if (a === "--nsec") out.nsec = next();
		else if (a === "--history") out.history = Math.max(0, Math.min(200, Number(next()) || 0));
		else if (a === "--send") out.send = next();
		else if (a.startsWith("-")) fail(`unknown option ${a} (try --help)`);
		else out.geo = a;
	}
	out.api = out.api.replace(/\/+$/, "");
	return out;
}

function fail(msg) {
	console.error(`glub-cli: ${msg}`);
	process.exit(1);
}

// --- identity -----------------------------------------------------------------------

const CONFIG_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "glub");
const CONFIG_FILE = path.join(CONFIG_DIR, "cli.json");

function readConfig() {
	try {
		return JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
	} catch {
		return {};
	}
}

function writeConfig(cfg) {
	mkdirSync(CONFIG_DIR, { recursive: true });
	writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
	chmodSync(CONFIG_FILE, 0o600); // an existing file keeps its old mode otherwise
}

const hex = (bytes) => Buffer.from(bytes).toString("hex");
const unhex = (s) => Uint8Array.from(Buffer.from(s, "hex"));

function skFromNsec(nsec) {
	try {
		const d = nip19.decode(String(nsec).trim());
		if (d.type === "nsec") return d.data;
	} catch {}
	fail("that is not an nsec");
}

function loadIdentity(args) {
	const cfg = readConfig();
	const given = args.nsec || process.env.GLUB_NSEC;
	let sk;
	if (given) sk = skFromNsec(given);
	else if (/^[0-9a-f]{64}$/.test(cfg.sk || "")) sk = unhex(cfg.sk);
	else {
		sk = generateSecretKey();
		cfg.sk = hex(sk);
	}
	if (args.name) cfg.name = args.name;
	if (!cfg.name) cfg.name = `cli${Math.floor(1000 + Math.random() * 9000)}`;
	writeConfig(cfg);
	return { sk, pk: getPublicKey(sk), cfg };
}

// --- talking to the api -------------------------------------------------------------

async function getJson(url) {
	const res = await fetch(url, { headers: { accept: "application/json" } });
	if (!res.ok) throw new Error(`${url} -> http ${res.status}`);
	return res.json();
}

const geoOf = (ev) => (ev.tags || []).find((t) => t[0] === "g")?.[1] || "";
const nameOf = (ev) => String((ev.tags || []).find((t) => t[0] === "n")?.[1] || "anon").replace(/[\x00-\x1f\x7f]/g, "").slice(0, 24);

// The api's stream adds a `relay` field beside the event; it is not signed, so it is
// dropped before the signature is checked.
function cleanEvent(raw) {
	if (!raw || typeof raw !== "object") return null;
	const { relay, ...ev } = raw;
	return ev;
}

// Server-sent events over fetch: frames are separated by a blank line, and only
// `data:` lines carry anything. Reconnects with a short backoff when the api restarts.
async function stream(api, geo, onEvent, signal) {
	let wait = 1000;
	while (!signal.aborted) {
		try {
			const res = await fetch(`${api}/api/stream${geo ? `?geo=${encodeURIComponent(geo)}` : ""}`, { signal });
			if (!res.ok || !res.body) throw new Error(`http ${res.status}`);
			wait = 1000;
			const decoder = new TextDecoder();
			let buf = "";
			for await (const chunk of res.body) {
				buf += decoder.decode(chunk, { stream: true });
				let cut;
				while ((cut = buf.indexOf("\n\n")) >= 0) {
					const frame = buf.slice(0, cut);
					buf = buf.slice(cut + 2);
					const data = frame.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
					if (!data) continue;
					try {
						onEvent(JSON.parse(data));
					} catch {}
				}
			}
		} catch (e) {
			if (signal.aborted) return;
		}
		await new Promise((r) => setTimeout(r, wait));
		wait = Math.min(wait * 2, 15000);
	}
}

// Sign, mine and hand to the api. The publish path comes from /api/health, which is
// how the api lets it move without a deploy.
async function publish(api, id, geo, text) {
	const health = await getJson(`${api}/api/health`);
	if (!health.publish) throw new Error("this api does not accept publishing (publish route is off)");
	const tags = [["g", geo], ["t", "teleport"], ["n", id.cfg.name], ["client", "glub.chat"]];
	let unsigned = { kind: CHAT_KIND, created_at: Math.floor(Date.now() / 1000), tags, content: text, pubkey: id.pk };
	if (POW_BITS > 0) unsigned = minePow(unsigned, POW_BITS);
	const ev = finalizeEvent(unsigned, id.sk);
	const res = await fetch(`${api}${health.publish}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(ev),
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok || !body.ok) throw new Error(body.error || `http ${res.status}`);
	return ev;
}

// --- the terminal -------------------------------------------------------------------

const tty = process.stdout.isTTY;
const paint = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
// a colour per pubkey, from the six that read on any terminal background
const COLOURS = [31, 32, 33, 34, 35, 36];
const colourOf = (pk) => COLOURS[parseInt(pk.slice(-2), 16) % COLOURS.length];

function line(ev, { showGeo }) {
	const at = new Date(ev.created_at * 1000).toTimeString().slice(0, 8);
	const geo = showGeo ? paint(2, `#${geoOf(ev)} `) : "";
	const who = paint(colourOf(ev.pubkey), `<@${nameOf(ev)}#${ev.pubkey.slice(-4)}>`);
	// control characters out, so a message cannot move the cursor or recolour the screen
	const text = String(ev.content || "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").slice(0, 2000);
	return `${paint(2, `[${at}]`)} ${geo}${who} ${text}`;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	if (args.help) return void console.log(usage());
	if (args.geo) {
		args.geo = args.geo.replace(/^#/, "").toLowerCase();
		if (!GEOHASH_RE.test(args.geo)) fail(`"${args.geo}" is not a geohash`);
	}
	const id = loadIdentity(args);

	try {
		await getJson(`${args.api}/api/health`);
	} catch (e) {
		fail(`cannot reach the api at ${args.api} (${e.message}). is it running? try --api`);
	}

	// one-shot: send and exit, for scripts and cron
	if (args.send !== undefined) {
		if (!args.geo) fail("--send needs a geohash to send to");
		const text = args.send.trim().slice(0, MAX_LEN);
		if (!text) fail("nothing to send");
		if (NSEC_RE.test(text)) fail("not sent: that contains an nsec - a secret key never goes in a message");
		try {
			await publish(args.api, id, args.geo, text);
			console.log(`sent to #${args.geo} as ${id.cfg.name}`);
		} catch (e) {
			fail(`not sent: ${e.message}`);
		}
		return;
	}

	let geo = args.geo || "";
	const seen = new Set();
	const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: tty });
	const prompt = () => {
		rl.setPrompt(`${geo ? `#${geo}` : "global"}> `);
		rl.prompt(true);
	};
	// print ABOVE the line being typed, then put the prompt and the half-typed text back
	// While /nsec is asking something, nothing else may print: a message landing would
	// redraw the prompt and could scroll a hidden answer's context away. Held, then let
	// through when the menu closes.
	let menuOpen = false;
	const held = [];
	const say = (text) => {
		if (menuOpen) return void held.push(text);
		if (tty) {
			process.stdout.write("\r\x1b[2K");
			console.log(text);
			rl.prompt(true);
		} else console.log(text);
	};
	const sys = (text) => say(paint(2, `* ${text} *`));
	const show = (raw, live) => {
		const ev = cleanEvent(raw);
		if (!ev || ev.kind !== CHAT_KIND || !ev.id || seen.has(ev.id)) return;
		if (geo && geoOf(ev) !== geo) return;
		if (!verifyEvent(ev)) return;
		seen.add(ev.id);
		if (seen.size > 5000) seen.delete(seen.values().next().value);
		(live ? say : console.log)(line(ev, { showGeo: !geo }));
	};

	let streamStop = null;
	async function open(next) {
		streamStop?.abort();
		geo = next;
		seen.clear();
		console.log(paint(2, `--- ${geo ? `#${geo}` : "global feed"} - you are ${id.cfg.name}#${id.pk.slice(-4)} ---`));
		try {
			const { events = [] } = await getJson(`${args.api}/api/history?limit=${args.history}${geo ? `&geo=${geo}` : ""}`);
			for (const ev of events.filter((e) => e.kind === CHAT_KIND).reverse()) show(ev, false);
		} catch (e) {
			sys(`could not load history: ${e.message}`);
		}
		if (!geo) sys("global feed - read only. /join <geohash> to talk");
		streamStop = new AbortController();
		stream(args.api, geo, (ev) => show(ev, true), streamStop.signal);
		prompt();
	}

	const commands = {
		join(arg) {
			const g = String(arg || "").replace(/^#/, "").toLowerCase();
			if (!GEOHASH_RE.test(g)) return sys("usage: /join <geohash>, e.g. /join dr5r");
			return open(g);
		},
		global: () => open(""),
		name(arg) {
			const n = String(arg || "").trim().slice(0, 24);
			if (!n) return sys(`you are ${id.cfg.name}. /name <name> to change it`);
			id.cfg.name = n;
			writeConfig(id.cfg);
			sys(`you are now ${n}`);
		},
		whoami: () => sys(`${id.cfg.name}#${id.pk.slice(-4)}  ${nip19.npubEncode(id.pk)}  (key in ${CONFIG_FILE})`),
		async nsec(arg) {
			// A key typed after the command is already on the screen and in the line
			// history. It is not used, and the history entry is dropped.
			if (arg) {
				if (rl.history?.length) rl.history.shift();
				sys("ignored what you typed after /nsec - run /nsec alone and paste the key at the hidden prompt");
				if (NSEC_RE.test(arg)) sys("that looked like a real key and it is now on your screen - clear it (ctrl-l) if anyone can see it");
				return;
			}
			await nsecMenu();
		},
		help: () => console.log(usage().split("in the chat:\n")[1]),
		quit: () => rl.close(),
	};

	// --- asking a question inside the chat ------------------------------------------
	//
	// The next line typed answers it instead of being sent. `hidden` stops it being
	// echoed and keeps it out of the line history, which is how the nsec goes in.
	let pending = null;
	let muted = false;
	const writeOut = rl._writeToOutput?.bind(rl);
	if (writeOut) rl._writeToOutput = (s) => (muted ? undefined : writeOut(s));
	function ask(question, { hidden = false } = {}) {
		return new Promise((resolve) => {
			process.stdout.write(question);
			muted = hidden;
			pending = (answer) => {
				muted = false;
				if (hidden) {
					if (rl.history?.length) rl.history.shift();
					if (tty) process.stdout.write("\n");
				}
				resolve(answer.trim());
			};
			rl.setPrompt("");
			rl.prompt(true);
		});
	}

	async function nsecMenu() {
		menuOpen = true;
		try {
			console.log(paint(2, `--- your key: ${id.cfg.name}#${id.pk.slice(-4)}  ${nip19.npubEncode(id.pk)} ---`));
			console.log("  1  show my nsec\n  2  import an nsec\n  3  make a new identity\n  4  cancel");
			const pick = await ask("choose 1-4: ");
			if (pick === "1") {
				const sure = await ask("your nsec is your whole identity - anyone who sees it can post as you. show it? (y/N) ");
				if (/^y(es)?$/i.test(sure)) {
					console.log(`  ${nip19.nsecEncode(id.sk)}`);
					console.log(paint(2, "  (ctrl-l clears the screen when you are done)"));
				} else console.log(paint(2, "  not shown"));
			} else if (pick === "2") {
				const raw = await ask("paste your nsec (hidden, enter to cancel): ", { hidden: true });
				if (!raw) return void console.log(paint(2, "  cancelled"));
				let sk;
				try {
					const d = nip19.decode(raw);
					if (d.type === "nsec") sk = d.data;
				} catch {}
				if (!sk) return void console.log(paint(2, "  that is not an nsec - nothing changed"));
				const was = id.pk;
				setIdentity(sk);
				console.log(id.pk === was
					? paint(2, "  that is the key you already had - nothing changed")
					: paint(2, `  imported - you are now ${id.cfg.name}#${id.pk.slice(-4)}  ${nip19.npubEncode(id.pk)}`));
			} else if (pick === "3") {
				console.log("  this replaces your key in " + CONFIG_FILE + ". the old one is gone unless you saved it (option 1).");
				const sure = await ask("type 'new' to make a new identity: ");
				if (sure !== "new") return void console.log(paint(2, "  cancelled - nothing changed"));
				setIdentity(generateSecretKey());
				console.log(paint(2, `  new identity - you are now ${id.cfg.name}#${id.pk.slice(-4)}  ${nip19.npubEncode(id.pk)}`));
			} else console.log(paint(2, "  cancelled"));
		} finally {
			menuOpen = false;
			for (const text of held.splice(0)) say(text);
		}
	}

	// Switch to `sk` for this session and the next ones. Your name stays yours.
	function setIdentity(sk) {
		id.sk = sk;
		id.pk = getPublicKey(sk);
		id.cfg.sk = hex(sk);
		writeConfig(id.cfg);
	}

	rl.on("line", async (input) => {
		if (pending) {
			const answer = pending;
			pending = null;
			return answer(input);
		}
		const text = input.trim();
		if (!text) return prompt();
		if (text.startsWith("/")) {
			const [cmd, ...rest] = text.slice(1).split(/\s+/);
			const fn = commands[cmd.toLowerCase()] || (cmd === "exit" || cmd === "q" ? commands.quit : null);
			if (!fn) sys(`unknown command /${cmd} - /help`);
			else await fn(rest.join(" "));
			return prompt();
		}
		if (!geo) {
			sys("the global feed is read only - /join <geohash> first");
			return prompt();
		}
		if (NSEC_RE.test(text)) {
			if (rl.history?.length) rl.history.shift();
			sys("not sent - that contains an nsec, and a secret key never goes in a message. /nsec imports one safely");
			return prompt();
		}
		if (text.length > MAX_LEN) sys(`trimmed to ${MAX_LEN} characters`);
		try {
			const ev = await publish(args.api, id, geo, text.slice(0, MAX_LEN));
			show(ev, true); // shown now; the stream's copy is the same id and is skipped
		} catch (e) {
			sys(`not sent: ${e.message}`);
		}
		prompt();
	});
	rl.on("close", () => {
		streamStop?.abort();
		if (tty) process.stdout.write("\n");
		process.exit(0);
	});

	await open(geo);
}

main().catch((e) => fail(e.message));
