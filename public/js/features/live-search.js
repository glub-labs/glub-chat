// Search on the streams page. The streams are all here already, so typing narrows the list
// in front of you at once: a word, a #tag, a @name. Pressing search goes further: every
// stream rather than only the ones you follow, and the relays are asked for more.

import { escapeHtml } from "../core/text.js";
import { LIVE_KIND } from "../nostr/live.js";
import { t } from "../i18n/index.js";
import { tuckOnScroll } from "../ui/search-tuck.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let app = null;
export function wireLiveSearch(fns) {
	app = fns;
}

const box = document.getElementById("liveSearch");
const input = document.getElementById("liveSearchInput");
const clear = document.getElementById("liveSearchClear");
const list = document.getElementById("liveList");

const TYPING_MS = 140;
const RELAY_LIMIT = 100;
const RELAY_SINCE_SEC = 24 * 3600; // an older announcement is of something long over

let query = "";
let asked = ""; // the question every stream was last searched for, "" while only the list is
let asking = 0;
let timer = 0;

const tuck = tuckOnScroll({ list, box, input });

export const liveSearching = () => !!query;
export const liveSearchWide = () => !!query && !!asked;
export const liveSearchBusy = () => asking > 0;

export function syncLiveSearch(shown) {
	box.hidden = !shown;
	clear.hidden = !input.value;
}

export function resetLiveSearch() {
	clearTimeout(timer);
	query = asked = input.value = "";
	clear.hidden = true;
	tuck.show();
}

function setQuery(value) {
	const next = value.trim();
	if (next === query) return;
	query = next;
	if (!query) asked = "";
	tuck.show();
	list.scrollTop = 0;
	app.render();
}

// every word of the question, in whichever of its places that word is about
export function liveMatches(s) {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	const text = `${s.title} ${s.summary}`.toLowerCase();
	const tags = s.hashtags.map((x) => x.toLowerCase().replace(/^#/, ""));
	// who it says is on: a stream can name anybody as a listener
	const who = [s.presenter, s.host, ...s.participants.filter((p) => /host|speaker/i.test(p.role)).map((p) => p.pubkey)]
		.map((pk) => app.nameOf(pk).toLowerCase());
	const named = (w) => who.some((n) => n.includes(w));
	return words.every((w) => {
		const rest = w.slice(1);
		if (w[0] === "#") return !rest || tags.some((x) => x.startsWith(rest)) || text.includes(w);
		if (w[0] === "@") return !rest || named(rest);
		return text.includes(w) || tags.some((x) => x.includes(w)) || named(w);
	});
}

// under the matches, or in place of them
export function liveSearchFootHtml(found) {
	if (!query) return "";
	const none = found ? "" : `<div class="liveEmpty">${escapeHtml(t(asking ? "live.empty_pending" : "live.search_none", { q: query }))}</div>`;
	const more = query === asked || asking ? "" : `<button type="button" class="idBtn liveSearchAll" data-live-search-all>${escapeHtml(t("live.search_all"))}</button>`;
	return none + more;
}

async function searchAll() {
	clearTimeout(timer);
	setQuery(input.value);
	if (!query || query === asked) return;
	asked = query;
	list.scrollTop = 0;
	const { tags, text } = app.parse(query);
	const since = Math.floor(Date.now() / 1000) - RELAY_SINCE_SEC;
	const filter = { kinds: [LIVE_KIND], since, limit: RELAY_LIMIT };
	// relays match a tag to the letter, and people write them every way
	if (tags.length) filter["#t"] = [...new Set(tags.flatMap((x) => [x, x.toLowerCase(), x.toUpperCase(), x[0].toUpperCase() + x.slice(1).toLowerCase()]))];
	if (text) filter.search = text;
	if (!tags.length && !text) return app.render(); // only a @name: no question for a relay
	asking++;
	app.render();
	try {
		await app.ask([filter], !!text);
	} catch {
		/* whatever is here already is the answer */
	} finally {
		asking--;
		app.render();
	}
}

input.addEventListener("input", () => {
	clear.hidden = !input.value;
	clearTimeout(timer);
	timer = setTimeout(() => setQuery(input.value), TYPING_MS);
});
input.addEventListener("keydown", (e) => {
	if (e.key === "Enter") {
		e.preventDefault();
		searchAll();
		input.blur(); // the keyboard goes, the results stay
	} else if (e.key === "Escape" && input.value) {
		e.stopPropagation();
		resetLiveSearch();
		app.render();
	}
});
clear.addEventListener("click", () => {
	resetLiveSearch();
	app.render();
});
list.addEventListener("click", (e) => e.target.closest("[data-live-search-all]") && searchAll());

// a tap on the bare space above the list brings a tucked box back, as on a feed
box.parentElement.addEventListener("click", (e) => {
	if (box.hidden || !box.classList.contains("tucked")) return;
	if (e.target.closest(".usersExit, .liveModeBtn")) return;
	if (e.target.closest(".usersHeader, .liveStatus") || (e.target === e.currentTarget && e.clientY < list.getBoundingClientRect().top)) tuck.show();
});
