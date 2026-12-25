// A new version, picked up by itself.
//
// Added to a home screen, glub is never closed, only put away - and a page that is never
// loaded again runs the version it was opened with for days. So coming back after a while
// asks whether there is a newer one, and starts it, if that costs nothing: `busy()` says
// when it would (something open, half a message typed, something playing). Then it waits
// for another time.

const AWAY_MS = 5 * 60_000;
const SEEN_KEY = "glub_update_v";

// the server stamps every file's hash into the page (see server/modules.mjs)
const version = (doc) => (doc.querySelector('script[type="importmap"]')?.textContent || "") + (doc.querySelector('link[href*="/style.css"]')?.getAttribute("href") || "");

export function watchForUpdate({ busy, reload = () => location.reload() }) {
	let hiddenAt = 0;
	document.addEventListener("visibilitychange", async () => {
		if (document.hidden) return void (hiddenAt = Date.now());
		const away = hiddenAt ? Date.now() - hiddenAt : 0;
		hiddenAt = 0;
		if (away < AWAY_MS || busy()) return;
		try {
			const res = await fetch("/", { cache: "no-cache", signal: AbortSignal.timeout(4000) });
			if (!res.ok) return;
			const next = version(new DOMParser().parseFromString(await res.text(), "text/html"));
			// once for each version: a stale copy somewhere in between must not become a loop
			if (!next || next === version(document) || sessionStorage.getItem(SEEN_KEY) === next) return;
			if (document.hidden || busy()) return; // a lot can happen while it was asking
			sessionStorage.setItem(SEEN_KEY, next);
			reload();
		} catch {} // offline, or the server is restarting: next time
	});
}
