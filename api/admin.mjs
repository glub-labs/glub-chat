// Admin authorisation, ported from the standalone bitbot.
//
// The shape is: a short code rotates on a timer and is printed on EVERY console
// line, so an operator with terminal access can always read it off the last line
// rather than hunting back through scrollback for the one message that carried it.
// Redeeming it in chat adds your pubkey to a persisted allow-list, and redemption
// immediately rotates the code - so a code that ends up in a public channel, a
// screenshot, or a log someone pasted is already dead by the time anyone reads it.
//
// Terminal access is the root credential, which is the point: it needs no shared
// secret in .env, nothing to keep in sync, and nothing that survives being seen.
// GLUB_ADMIN_PUBKEYS still works for permanent admins who never redeem anything.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// No I, O, 0 or 1: the code gets read off a terminal and typed into a phone, and
// those four are exactly where that goes wrong.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LEN = 5;
const HEX64 = /^[0-9a-f]{64}$/;

// A failed redemption never rotates the code - otherwise anyone could force
// rotation on demand and keep the operator's copy permanently stale. Instead
// failures are counted globally and throttled, which also stops the log filling
// with guesses. 32^5 is 33.5M codes against a 7 minute window, so this is
// belt-and-braces rather than the actual defence.
const FAIL_WINDOW_MS = 60_000;
const FAIL_MAX = 10;

const nowSec = () => Math.floor(Date.now() / 1000);

function genCode() {
	let out = "";
	for (let i = 0; i < CODE_LEN; i++) out += ALPHABET[crypto.randomInt(ALPHABET.length)];
	return out;
}

export function createAdmin({ statePath, envPubkeys = [], codeTtlSec = 420, botName = "glub.bot", onChange = () => {} } = {}) {
	// told whenever the set of admins may have grown or shrunk at runtime - what keeps
	// the instance's default whitelist carrying every admin (see api/whitelist.mjs)
	const changed = () => {
		try {
			onChange();
		} catch (e) {
			console.error(`[admin] change hook failed: ${e.message}`);
		}
	};
	const file = statePath ? path.resolve(statePath) : "";
	// permanent admins from the environment; these never expire and never need a code
	const permanent = new Set(
		[...envPubkeys].map((s) => String(s).trim().toLowerCase()).filter((s) => HEX64.test(s)),
	);
	const authorized = new Set(); // redeemed at runtime, persisted
	// Operator switches live beside the allow-list because they have the same lifetime
	// and the same audience. This one has to persist: the deploy loop restarts the api
	// on every push, and a switch that reset there would quietly turn the AI back on
	// minutes after somebody turned it off - which is the one thing turning it off has
	// to be trusted not to do.
	let aiOff = false;
	// Who the AI answers while it is on: false = keys on the instance whitelist (and
	// admins), true = anyone. Persisted for the same reason as aiOff - a deploy must not
	// quietly close (or open) it again behind the operator's back.
	let aiOpen = false;
	let greetOff = false; // !greet: the bot pointing a lonely hello at a room with people in it
	let code = genCode();
	let expiresAt = nowSec() + codeTtlSec;
	let fails = [];
	let rotateTimer = null;

	// when the state file was last read, so a miss can tell "we are current" from
	// "somebody else has written since we looked"
	let loadedMtimeMs = 0;
	let lastStatMs = 0;

	function load() {
		if (!file) return;
		try {
			loadedMtimeMs = fs.statSync(file).mtimeMs;
		} catch {
			loadedMtimeMs = 0;
		}
		try {
			const raw = JSON.parse(fs.readFileSync(file, "utf8"));
			for (const pk of raw.authorized || []) {
				const s = String(pk).trim().toLowerCase();
				if (HEX64.test(s)) authorized.add(s);
			}
			aiOff = !!raw.aiOff;
			aiOpen = !!raw.aiOpen;
			greetOff = !!raw.greetOff;
		} catch {
			// first run, or a file we can't read. Either way an empty allow-list is the
			// safe default: the code is still on every log line, so an operator can
			// always let themselves back in.
		}
	}

	function save() {
		if (!file) return;
		try {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			const tmp = `${file}.tmp`;
			fs.writeFileSync(tmp, JSON.stringify({ authorized: [...authorized], aiOff, aiOpen, greetOff }, null, 2));
			fs.renameSync(tmp, file); // atomic: never a half-written allow-list
			// our own write is not a change to react to
			try {
				loadedMtimeMs = fs.statSync(file).mtimeMs;
			} catch {}
		} catch (e) {
			console.error(`[admin] could not persist authorized pubkeys: ${e.message}`);
		}
	}

	function setTerminalTitle() {
		if (!process.stdout.isTTY) return;
		process.stdout.write(`\x1b]0;${botName}  admin ${code}\x07`);
	}

	// The bot can be renamed at runtime (!name), and the title is the operator's own
	// window - it should not keep showing a name the bot stopped answering to.
	function setBotName(next) {
		const clean = String(next || "").trim();
		if (!clean) return botName;
		botName = clean;
		setTerminalTitle();
		return botName;
	}

	function rotate(reason = "timer") {
		code = genCode();
		expiresAt = nowSec() + codeTtlSec;
		setTerminalTitle();
		// the code itself is in the line prefix, so it is deliberately NOT repeated here
		console.log(`[admin] code rotated (${reason})`);
		return code;
	}

	// Lazily rotates when read past its expiry, so a bot that sat idle overnight
	// never serves a stale code that an old screenshot would still satisfy.
	function current() {
		if (!code || nowSec() >= expiresAt) rotate("expired");
		return code;
	}

	// Re-read the allow-list if something else has written it since we looked.
	//
	// The set was loaded once at startup and then trusted forever, which is fine while
	// this process is the only writer and is wrong in every case where it is not: a
	// second api process, a redemption that happened before this one was restarted, an
	// operator adding a pubkey to the json by hand. In all of those the file says yes
	// and memory says no, and the symptom is two checks on ONE allow-list disagreeing
	// about one person - !auth answering "already authorized" while an http route
	// answers "not an admin".
	//
	// Only consulted on a MISS, so the common answer costs nothing, and stat is
	// throttled so a flood of unauthorised requests cannot turn into a syscall per
	// request. Nothing is ever un-authorised by this: a key we already hold stays held.
	const RESTAT_MS = 1000;
	function refreshIfStale() {
		if (!file) return false;
		const now = Date.now();
		if (now - lastStatMs < RESTAT_MS) return false;
		lastStatMs = now;
		let mtime = 0;
		try {
			mtime = fs.statSync(file).mtimeMs;
		} catch {
			return false; // no file: nothing to be out of date with
		}
		if (mtime === loadedMtimeMs) return false;
		load();
		changed();
		return true;
	}

	function isAdmin(pubkey) {
		const pk = String(pubkey || "").toLowerCase();
		if (!pk) return false;
		if (permanent.has(pk) || authorized.has(pk)) return true;
		// memory says no, but memory can be behind the file
		return refreshIfStale() && authorized.has(pk);
	}

	function throttled() {
		const cutoff = Date.now() - FAIL_WINDOW_MS;
		fails = fails.filter((t) => t > cutoff);
		return fails.length >= FAIL_MAX;
	}

	// Single use: a correct code authorises the pubkey and immediately rotates, so
	// the code that just travelled through a public channel is spent.
	function redeem(attempt, pubkey) {
		const pk = String(pubkey || "").toLowerCase();
		if (!HEX64.test(pk)) return { status: "invalid" };
		if (isAdmin(pk)) return { status: "already" };
		if (throttled()) return { status: "throttled" };

		const given = String(attempt || "").trim().toUpperCase();
		if (!given || given !== current()) {
			fails.push(Date.now());
			console.log(`[admin] failed code from ${pk.slice(0, 12)}...`);
			return { status: "denied" };
		}

		authorized.add(pk);
		save();
		console.log(`[admin] authorized ${pk.slice(0, 12)}...`);
		rotate("used");
		changed();
		return { status: "ok" };
	}

	// The AI switch, read at boot and written whenever it changes. Kept here rather than
	// in ai.mjs because ai.mjs deliberately owns no disk and no config - it is the model
	// and the prompt, and where an operator's preference is stored is neither.
	function getAiOff() {
		return aiOff;
	}

	function setAiOff(off) {
		aiOff = !!off;
		save();
		return aiOff;
	}

	function getGreetOff() {
		return greetOff;
	}

	function setGreetOff(off) {
		greetOff = !!off;
		save();
		return greetOff;
	}

	function getAiOpen() {
		return aiOpen;
	}

	function setAiOpen(open) {
		aiOpen = !!open;
		save();
		return aiOpen;
	}

	function revoke(pubkey) {
		const pk = String(pubkey || "").toLowerCase();
		// permanent admins come from the environment, so revoking one here would be a
		// lie that reverts on the next restart
		if (permanent.has(pk)) return { status: "permanent" };
		if (!authorized.delete(pk)) return { status: "none" };
		save();
		return { status: "ok" };
	}

	function clear() {
		const n = authorized.size;
		authorized.clear();
		save();
		return n;
	}

	load();
	setTerminalTitle();
	// One line, with the PATH in it. It replaces two that reported counts only - and a
	// count cannot answer the question people actually arrive with, which is "I edited
	// the allow-list and it did not take". Nine times in ten the api is reading a
	// different file: another checkout, a different working directory, an ADMIN_STATE
	// pointing somewhere else. The absolute path beside the count settles that without
	// anyone having to guess.
	console.log(
		`[admin] allow-list ${file || "(not persisted)"} - ${authorized.size} authorized, ${permanent.size} from the environment`,
	);
	rotateTimer = setInterval(() => rotate("timer"), codeTtlSec * 1000);
	rotateTimer.unref?.();

	return {
		get code() {
			return current();
		},
		// The raw string, with no lazy rotation. attachConsole reads THIS: the getter
		// above can rotate, and rotating logs, and logging reads the code - a loop that
		// currently terminates only because rotate() assigns before it logs. Depending
		// on that ordering forever is how a future edit deadlocks the process.
		peek: () => code,
		isAdmin,
		// re-read the state file if it changed on disk (and fire onChange if so)
		refresh: refreshIfStale,
		redeem,
		revoke,
		clear,
		rotate,
		setBotName,
		getAiOff,
		setAiOff,
		getAiOpen,
		setAiOpen,
		getGreetOff,
		setGreetOff,
		authorized: () => [...authorized],
		permanent: () => [...permanent],
		stats: () => ({
			authorized: authorized.size,
			permanent: permanent.size,
			codeTtlSec,
			// The PATH, resolved. Every "why am I not an admin" ends up here: a file was
			// edited and the api was reading a different one - another checkout, another
			// working directory, an ADMIN_STATE pointing elsewhere. A count alone cannot
			// show that; a count beside the absolute path shows it at a glance, without
			// anyone having to reach for the logs.
			statePath: file || "(not persisted)",
		}),
		stop: () => clearInterval(rotateTimer),
	};
}

// Prefix every console line with the live admin code. This is a deliberate global
// patch rather than a log() helper each module imports: the point is that the code
// is on the LAST line of output whatever produced it - the aggregator, the mint,
// express - so an operator glancing at the terminal never has to search for it.
export function attachConsole(admin) {
	const wrap = (fn) =>
		(...args) =>
			fn(admin.peek(), ...args);
	console.log = wrap(console.log.bind(console));
	console.warn = wrap(console.warn.bind(console));
	console.error = wrap(console.error.bind(console));
}
