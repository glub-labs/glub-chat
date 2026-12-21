// STAYING UP, AND SAYING WHY WHEN IT DOESN'T.
//
// Nothing was listening for these, and node's default for both is to print something
// and exit. So one stray rejection anywhere - a background refresh, a relay handler, a
// promise nobody awaited - took down assist, the bot and history together, and left no
// record of which one. "the api returns dead and I'm not sure why" is that gap.
//
// TWO PHASES, because a failure to boot and a failure while serving deserve opposite
// answers.
//
//   before listening   fatal. A process that cannot finish starting should die loudly
//                      so a supervisor restarts it and the reason is the last line in
//                      the log. Limping on half-initialised is worse than being down,
//                      and it is the state in which a "working" api serves nonsense.
//
//   after listening    logged, counted, and survived. This is the tradeoff usually
//                      argued the other way, and that argument is right in general: an
//                      uncaught exception means an invariant did not hold and the
//                      process state is now suspect. What is on the other side of the
//                      scale here is every reader's feed and the bot going dark for
//                      everybody, on a box nobody is watching at 3am, for what is
//                      usually one request's worth of damage. Degraded and noisy beats
//                      absent and silent.
//
// It is made VISIBLE rather than swallowed: the count and the last one go on
// /api/health, so a wounded process can be seen from outside without shell access and
// "it has been throwing every four seconds since Tuesday" becomes answerable. A
// process that survives faults without reporting them is the worse half of both
// options - still lying, just more slowly.

export function createFaultGuard({
	// injected so the behaviour can be tested without killing the test runner
	exit = (code) => process.exit(code),
	log = (msg) => console.error(msg),
	now = () => Date.now(),
} = {}) {
	const state = { uncaught: 0, rejections: 0, last: null, lastAt: 0 };
	let listening = false;

	function record(kind, err) {
		const at = now();
		if (kind === "uncaughtException") state.uncaught++;
		else state.rejections++;
		// message + stack, never the raw value: this is read back out over http, and an
		// error carrying a request, a socket or a config object would serialise far
		// more than anybody meant to publish. Bounded for the same reason.
		state.last = `${kind}: ${err instanceof Error ? err.stack || err.message : String(err)}`.slice(0, 2000);
		state.lastAt = at;
		log(`[fault] ${new Date(at).toISOString()} ${state.last}`);
		if (!listening) {
			log("[fault] ...before the server was listening, so this is fatal - exiting for the supervisor");
			exit(1);
			return false;
		}
		return true;
	}

	return {
		install() {
			process.on("uncaughtException", (err) => record("uncaughtException", err));
			process.on("unhandledRejection", (err) => record("unhandledRejection", err));
			return this;
		},
		// Called from the listen CALLBACK, not beside it: this has to mean "the socket
		// is actually bound". Set too early, a port already in use is a fault that gets
		// shrugged off instead of exiting, and the process stays up serving nothing.
		markListening() {
			listening = true;
		},
		get listening() {
			return listening;
		},
		record, // exported for tests; nothing else should call it
		// What /api/health publishes. Null when nothing has gone wrong, so the caller
		// can leave the key out entirely - a permanent zero teaches everybody to skip
		// the field, and then the one time it is not zero nobody is reading.
		stats() {
			if (!state.uncaught && !state.rejections) return null;
			return {
				...state,
				lastAgoSec: state.lastAt ? Math.round((now() - state.lastAt) / 1000) : null,
			};
		},
	};
}
