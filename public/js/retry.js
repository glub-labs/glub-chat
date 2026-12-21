// Small helpers for "it came back empty, try again" - used by the live streams page,
// written to be picked up by anything else that fetches once on open.
//
// The failure they exist for: a page opened right after launch asks the relays before
// any socket is open, hears nothing, and then waits a full refresh cycle (or forever,
// if a step it awaits never settles) before asking again.

// Resolve true as soon as `test()` is truthy, or false after `timeoutMs`.
export function waitFor(test, { timeoutMs = 5000, stepMs = 200 } = {}) {
	return new Promise((resolve) => {
		const t0 = Date.now();
		const tick = () => {
			let ok = false;
			try {
				ok = !!test();
			} catch {}
			if (ok) return resolve(true);
			if (Date.now() - t0 >= timeoutMs) return resolve(false);
			setTimeout(tick, stepMs);
		};
		tick();
	});
}

// A promise that settles within `ms` no matter what: with `fallback` if the original
// is slower, or rejects. A step that can hang must not hold up everything after it.
export function withTimeout(promise, ms, fallback) {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(fallback), ms);
		Promise.resolve(promise).then(
			(v) => {
				clearTimeout(timer);
				resolve(v);
			},
			() => {
				clearTimeout(timer);
				resolve(fallback);
			},
		);
	});
}

// Quick retries after an empty answer, backing off: 2s, 4s, 8s, 15s, 30s, then it
// stops and leaves the caller's normal cadence to it. `after(true)` (an answer worth
// having) resets it; `after(false)` books the next try. `start` on open, `stop` on
// close, so nothing fires into a page that is gone.
export function createRetry(run, { delays = [2000, 4000, 8000, 15000, 30000] } = {}) {
	let step = 0;
	let timer = null;
	let live = false;
	const clear = () => {
		clearTimeout(timer);
		timer = null;
	};
	return {
		start() {
			live = true;
			step = 0;
			clear();
		},
		stop() {
			live = false;
			clear();
		},
		after(ok) {
			clear();
			if (!live) return;
			if (ok) {
				step = 0;
				return;
			}
			if (step >= delays.length) return; // out of quick tries: the normal cadence carries on
			timer = setTimeout(() => {
				timer = null;
				if (live) run();
			}, delays[step++]);
		},
		// a quick retry is booked
		get pending() {
			return !!timer;
		},
	};
}
