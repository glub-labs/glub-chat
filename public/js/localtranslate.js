// TRANSLATION - Opus-MT models running in the browser. The only way glub translates.
//
// Nothing you translate leaves the device: the models are downloaded from Hugging
// Face once (they see that a model was downloaded, never any text), kept in the
// browser's cache, and run in a worker (translate-worker.js). Hosting them costs us
// nothing, and there is no server translation path at all.
//
// --- which models -------------------------------------------------------------------
//
// Opus-MT is a family of small models, one per language pair, ~110 MB each quantized.
// There is no single small any-to-any model worth running on a phone, so a message is
// routed through english when it has to be:
//
//   into english     one model. "Many languages -> english" (mul-en) covers most of
//                    the world; japanese, korean and chinese get their own, because
//                    mul-en handles those three badly.
//   into anything    the same first step, then "english -> your language": a pair of
//   else             its own where Opus-MT has one, or the "english -> many" model
//                    with a language token where it does not. Two models, ~220 MB.
//
// The SOURCE language is guessed from the script (hangul, kana, han) only for the
// three that need their own model; everything else goes to mul-en, which works out
// the language itself. Korean is the one reader language with no english -> korean
// model at all, so it is reported as unsupported rather than faked.

const WORKER_URL = new URL("./translate-worker.js", import.meta.url);
// Give the model's memory back 15 seconds after the last translation, by ending the
// worker (a WebAssembly heap never shrinks; only ending the thread frees it). A loaded
// model holds several hundred MB, and on an iPhone keeping that for minutes while the
// reader carries on scrolling pictures was enough for iOS to kill the tab. The cost is
// a reload of the model from the browser cache (a second or so) on the next tap.
const IDLE_MS = 15_000;

export const CACHE_NAME = "transformers-cache"; // transformers.js's own cache

const MUL_EN = "Xenova/opus-mt-mul-en";
const TO_EN = { ja: "Xenova/opus-mt-ja-en", ko: "Xenova/opus-mt-ko-en", zh: "Xenova/opus-mt-zh-en" };
// english -> X, where a dedicated pair exists
const FROM_EN = {
	ar: "Xenova/opus-mt-en-ar",
	cs: "Xenova/opus-mt-en-cs",
	de: "Xenova/opus-mt-en-de",
	es: "Xenova/opus-mt-en-es",
	fr: "Xenova/opus-mt-en-fr",
	hi: "Xenova/opus-mt-en-hi",
	id: "Xenova/opus-mt-en-id",
	it: "Xenova/opus-mt-en-it",
	ja: "Xenova/opus-mt-en-jap",
	nl: "Xenova/opus-mt-en-nl",
	ro: "Xenova/opus-mt-en-ro",
	ru: "Xenova/opus-mt-en-ru",
	sv: "Xenova/opus-mt-en-sv",
	uk: "Xenova/opus-mt-en-uk",
	vi: "Xenova/opus-mt-en-vi",
	zh: "Xenova/opus-mt-en-zh",
};
// ...and the rest through "english -> many", which needs the target named in a token.
// Only tokens checked present in that model's vocabulary (there is no korean one).
const EN_MUL = "Xenova/opus-mt-en-mul";
const EN_MUL_TOKEN = {
	bg: "bul", bn: "ben", da: "dan", el: "ell", fa: "pes", fi: "fin", he: "heb", hu: "hun",
	nb: "nob", no: "nob", pl: "pol", pt: "por", ta: "tam", th: "tha", tr: "tur", ur: "urd",
};

// --- routing --------------------------------------------------------------------------

const count = (text, re) => (String(text).match(re) || []).length;

// the script a message is mostly written in, as far as routing cares
export function scriptOf(text) {
	const s = String(text || "");
	const hangul = count(s, /[가-힯ᄀ-ᇿ㄰-㆏]/g);
	const kana = count(s, /[぀-ヿ]/g);
	const han = count(s, /[一-鿿㐀-䶿]/g);
	const cyr = count(s, /[Ѐ-ӿ]/g);
	const arab = count(s, /[؀-ۿ]/g);
	const deva = count(s, /[ऀ-ॿ]/g);
	const best = Object.entries({ hangul, kana, han, cyr, arab, deva }).sort((a, b) => b[1] - a[1])[0];
	if (!best || best[1] === 0) return "other";
	// japanese mixes kana and han; a single kana character is enough to say japanese
	if ((best[0] === "han" || best[0] === "kana") && kana > 0) return "kana";
	return best[0];
}

// the reader's language as a bare code: "pt-BR" -> "pt"
export const baseLang = (code) => String(code || "en").toLowerCase().split(/[-_]/)[0];

// A message already in the reader's script needs no model to know it: a russian reader
// does not need russian translated. Only for scripts that belong to one language (or
// one family) - latin is shared by too many to tell.
const OWN_SCRIPT = { ko: "hangul", ja: "kana", zh: "han", ru: "cyr", uk: "cyr", bg: "cyr", ar: "arab", fa: "arab", ur: "arab", hi: "deva" };

// -> { steps, detected } | { same: true } | { unsupported: true }
export function planTranslation(text, target) {
	const to = baseLang(target);
	const script = scriptOf(text);
	if (OWN_SCRIPT[to] && OWN_SCRIPT[to] === script) return { same: true };
	const src = script === "hangul" ? "ko" : script === "kana" ? "ja" : script === "han" ? "zh" : "";
	const steps = [{ model: TO_EN[src] || MUL_EN }];
	if (to !== "en") {
		if (FROM_EN[to]) steps.push({ model: FROM_EN[to] });
		else if (EN_MUL_TOKEN[to]) steps.push({ model: EN_MUL, prefix: `>>${EN_MUL_TOKEN[to]}<< ` });
		else return { unsupported: true };
	}
	return { steps, detected: src };
}

// --- the worker ---------------------------------------------------------------------

let worker = null;
let idleTimer = null;
let nextId = 1;
const pending = new Map(); // id -> { resolve, reject, onProgress, files: Map }

function stopWorker() {
	clearTimeout(idleTimer);
	idleTimer = null;
	worker?.terminate();
	worker = null;
	for (const p of pending.values()) p.reject(new Error("stopped"));
	pending.clear();
}

function getWorker() {
	clearTimeout(idleTimer);
	if (worker) return worker;
	worker = new Worker(WORKER_URL, { type: "module" });
	worker.onmessage = ({ data }) => {
		const p = pending.get(data?.id);
		if (!p) return;
		if (data.type === "progress") {
			// one model is several files; the total is what every file reported so far
			p.files.set(`${data.model}/${data.file}`, [data.loaded, data.total]);
			let got = 0;
			let all = 0;
			for (const [l, tt] of p.files.values()) (got += l), (all += tt);
			if (all > 0) p.onProgress?.(Math.min(99, Math.floor((got / all) * 100)));
			return;
		}
		pending.delete(data.id);
		if (data.type === "done") p.resolve(data.lines);
		else p.reject(new Error(data.error || "failed"));
		if (!pending.size) idleTimer = setTimeout(stopWorker, IDLE_MS);
	};
	// a worker that cannot even start (the runtime failed to download, say) fails every
	// request it holds rather than leaving them hanging
	worker.onerror = (e) => {
		e.preventDefault?.();
		const err = new Error(e.message || "worker failed");
		for (const p of pending.values()) p.reject(err);
		pending.clear();
		worker?.terminate();
		worker = null;
	};
	return worker;
}

// "on-device translation" switched off: stop the worker and delete the downloaded models,
// so the space a reader gave this comes back the moment they take it away.
export async function forgetOnDeviceModels() {
	stopWorker();
	try {
		if (typeof caches !== "undefined") await caches.delete(CACHE_NAME);
	} catch {}
}

// -> { text, detected } | { same: true } | { unsupported: true }; throws on failure.
// onProgress(pct) fires while models download (only the first time each is used).
export async function translateOnDevice(text, target, onProgress) {
	const plan = planTranslation(text, target);
	if (!plan.steps) return plan;
	const id = nextId++;
	const lines = String(text).split("\n");
	const out = await new Promise((resolve, reject) => {
		pending.set(id, { resolve, reject, onProgress, files: new Map() });
		getWorker().postMessage({ id, steps: plan.steps, lines });
	});
	return { text: out.join("\n").trim(), detected: plan.detected };
}

// --- is this message in a language other than yours? (for auto-translate) ------------
//
// Two answers from two sources. A message in a script that belongs to a language or
// family - hangul, kana, han, cyrillic, arabic, devanagari - is decided by its script,
// which works on a single word. Latin script is shared by too many languages for
// that, so it goes to franc (the same detector the bot uses, the browser build),
// loaded only the first time it is needed and held to the latin-script languages the
// translator can route. franc wants some text to work with: under a dozen letters it
// answers "und", and an unknown is treated as "not foreign" - "lol" and "ok" are
// never worth a model run.
const FRANC_URL = "https://cdn.jsdelivr.net/npm/franc-min@6.2.0/+esm";
const LATIN_LANGS = {
	eng: "en", spa: "es", fra: "fr", deu: "de", ita: "it", por: "pt", nld: "nl", swe: "sv",
	pol: "pl", tur: "tr", vie: "vi", ind: "id", ces: "cs", ron: "ro", fin: "fi", dan: "da",
	nob: "nb", hun: "hu", tgl: "tl", cat: "ca",
};
const SCRIPT_LANG = { hangul: "ko", kana: "ja", han: "zh", cyr: "ru", arab: "ar", deva: "hi" };
let francPromise = null;
// Chat lines are short - "hola que tal" is ten letters - so the floor is low; below it
// is "ok", "lol", a name. LATIN_UNSURE_MAX: see the end of detectForeign.
const LATIN_MIN_LETTERS = 6;
const LATIN_UNSURE_MAX = 40;
const LATIN_LABEL_MIN = 20;
const LATIN_TIE = 0.9; // franc scores the winner 1 and the rest against it
// The english reader's cheap answer: a few hundred of the most common english words and
// chat slang, matched after taking off the usual endings ("grabbing" -> "grab"). A line
// that is at least half these is english enough to leave alone - which settles most of
// a busy english feed without loading the detector, and catches the short lines the
// detector gets wrong ("brb grabbing coffee" came back swedish).
const ENGLISH_COMMON = new Set("a about above afk after afternoon again against all almost also always am an and another any anyone anything are around as ask at away back bad be because been beer before being best better big bit both brb breakfast btw but buy by bye call came can cant car care channel chat check city coffee cold come cool could cut day did didnt different dinner dm dms do does doesnt doing done dont down drink eat else end enough even evening ever every everyone everything eye face fact far feel few find fine first food for found fr free friend from fun funny fyi game gave get gg give gm gn go god going gone good got grab great guy guys had haha hahaha hand happy hard has hate have he head hear hello help her here hey hi high him his hmm home hope hot house how i idk if ikr im imho imo in into irl is isnt it its ive job just keep kind know last late later least leave left less let lets life like line little live lmao lmfao lol long look lot love lunch made make man many may maybe me mean message might mind more morning most much music must my nah name nearby need never new next ngl nice night no nobody nope not nothing now np of off oh ok okay old omg on once one only or other our out over own people person phone pizza place play please pls plz point post pretty put quite rain read real really right rn rofl run said same saw say see seem seen send she should show side since sleep smh so some someone something soon sorry start still stop street stuff such sun sure take talk tbh tea tell than thank thanks that thats the their them then there these they thing things think this those though thought through thx time tired to today together told tomorrow tonight too took town try trying two ty u under until up ur us use very wait walk want warm was watch water way we weather week weekend well went were what whats when where which while who why will wish with without wonder wont word work world would wow wtf ya yall yeah year yep yes yet you your yours account already app battery beach believe birthday book boring bored bot bridge bro broken bus captain cheap child choose city class close cloud club code computer concert country crazy dark data dead dear dog door downtown dream drive driving early earth easy email event exactly fast favorite fight fire fix flight football forever forget freedom freezing full future girl gold guess half heart heavy history hour human hungry idea internet interesting join kid kitchen learn legit light listen local loud lost lucky luck map market matter meet minute miss moment money month moon mountain movie move music nearly network news noise north offline online open outage outside park party password peace phone photo picture plan police power price privacy problem protest question quick quiet radio ready relay remember rent respect river road room safe sad school screen sell send server service shop sick signal sleep slow sold someday song sound south space speak speed spot stack state station stay storm story strong stupid subway sunset support sweet team test text theme ticket traffic train travel tree true trust type underrated update vote wake wallet weird welcome west wifi wild wind windy winter word worry worst write wrong yesterday young".split(" "));
// Words that are also everyday words in spanish, french, italian, portuguese or german
// count for neither side: "no me gusta" is not two-thirds english.
const ENGLISH_NEUTRAL = new Set("a i no me so he in on is it be de la le se si o e un an am ok".split(" "));
function englishShare(text) {
	const toks = (String(text).toLowerCase().match(/[a-z']+/g) || []).filter((w) => !ENGLISH_NEUTRAL.has(w.replace(/'/g, "")));
	if (!toks.length) return 0;
	const known = (w) => {
		w = w.replace(/'/g, "");
		if (ENGLISH_COMMON.has(w)) return true;
		for (const [suf, add] of [["ing", ""], ["ing", "e"], ["ed", ""], ["ed", "e"], ["es", ""], ["s", ""], ["ly", ""]]) {
			if (w.length > suf.length + 2 && w.endsWith(suf)) {
				const stem = w.slice(0, -suf.length);
				// "grabbing" -> "grabb" -> "grab": a doubled last consonant goes too
				if (ENGLISH_COMMON.has(stem + add) || (stem.length > 3 && stem.at(-1) === stem.at(-2) && ENGLISH_COMMON.has(stem.slice(0, -1)))) return true;
			}
		}
		return false;
	};
	return toks.filter(known).length / toks.length;
}

function loadFranc() {
	if (!francPromise) {
		francPromise = import(FRANC_URL)
			.then((m) => m.francAll)
			.catch((e) => {
				francPromise = null; // try again next time rather than never
				throw e;
			});
	}
	return francPromise;
}

// -> { foreign: boolean, lang: "es" | "" }
export async function detectForeign(text, target) {
	const to = baseLang(target);
	// links, mentions and channel tags say nothing about the language around them
	const words = String(text || "").replace(/https?:\/\/\S+/g, " ").replace(/[@#]\S+/g, " ").trim();
	const script = scriptOf(words);
	if (script !== "other") {
		if (OWN_SCRIPT[to] === script) return { foreign: false, lang: "" };
		return { foreign: true, lang: SCRIPT_LANG[script] || "" };
	}
	const letters = (words.match(/\p{L}/gu) || []).length;
	if (letters < LATIN_MIN_LETTERS) return { foreign: false, lang: "" };
	// An english reader's cheapest answer: a line with a common english word in it is
	// english enough to leave alone, and most of a busy feed is decided here without
	// loading anything.
	if (to === "en" && englishShare(words) >= 0.5) return { foreign: false, lang: "" };
	const francAll = await loadFranc();
	const ranked = francAll(words, { minLength: LATIN_MIN_LETTERS, only: Object.keys(LATIN_LANGS) });
	const lang = LATIN_LANGS[ranked[0]?.[0]] || "";
	const reader = to === "no" ? "nb" : to; // "no" and "nb" are the same written norwegian
	// On a short line the top few guesses are nearly tied and the winner is close to
	// chance ("feliz cumpleaños hermano" can lose to portuguese by a hair). So the
	// reader's own language wins a near tie - except for english with an accent in it,
	// which is rarely english.
	if (lang && lang !== reader && letters < LATIN_UNSURE_MAX && !(to === "en" && /[^\x00-\x7f]/.test(words.replace(/[^\p{L}]/gu, "")))) {
		const own = ranked.find(([code]) => LATIN_LANGS[code] === reader);
		if (own && own[1] >= LATIN_TIE) return { foreign: false, lang: "" };
	}
	// The label ("translated from ES") only when the text was long enough for the guess
	// to mean something; a short line still translates, it just does not claim a source.
	if (lang) return { foreign: lang !== reader, lang: letters >= LATIN_LABEL_MIN ? lang : "" };
	// franc could not decide, which on chat-length text is most of the time. For a
	// SHORT line, try it anyway: the caller compares what comes back with what went in
	// and shows nothing when they match, so a wrong guess costs one model run and is
	// never seen. A long line franc still cannot place is not worth that.
	return { foreign: letters < LATIN_UNSURE_MAX, lang: "" };
}
