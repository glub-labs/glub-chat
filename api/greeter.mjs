// Somebody says hello into an empty room, waits, and leaves. This is the bot answering that
// one message: not with company, which it is not, but with where the company is.
//
//   hello @ana#1f4c! it's quiet in here, but people are chatting in #9q right now
//
// Nobody asked it to speak, so nearly all of this is reasons not to:
//
//   - only a message that is a greeting and nothing else
//   - only if the room was quiet, and stays quiet for WAIT_MS: a person's answer is better
//   - only towards a room with a real conversation in it, in the greeting's own language.
//     No such room, no message. A wrong turn is worse than none
//   - once a day per person, once per ROOM_MS per room, and a few an hour everywhere
//
// It owns no clock, socket or text of its own beyond the lines below: bot.mjs feeds it what
// it sees and is handed what to say, which is also what lets a day of real traffic be
// replayed through it.

import { isProfane } from "../public/js/censor.js";
import { isReaction } from "./tally.mjs";

const MIN = 60_000;
const WAIT_MS = 75_000; // how long people get to answer first
const QUIET_MS = 10 * MIN; // nobody else has spoken here in this long
const PERSON_MS = 24 * 60 * MIN;
const ROOM_MS = 60 * MIN;
const GAP_MS = 60_000; // between any two, anywhere
const HOURLY_MAX = 20;
const HOPPER_ROOMS = 3; // greeting this many rooms in QUIET_MS is a script, or needs no help

// what makes a room worth sending somebody to
const TALK_MS = 15 * MIN; // looked at over this
const FRESH_MS = 5 * MIN; // and still going within this
const TALK_PEOPLE = 3;
const TALK_LINES = 5;
const TALK_SHARE = 0.7; // one voice with more of it than this is a monologue
const LANG_MS = 60 * MIN; // its language is read over longer than its liveliness,
const LANG_LINES = 4; // from this many lines that could be told at all,
const LANG_SHARE = 0.7; // and only when this much of them agree: a mixed room is nobody's
const LANG_EACH = 3; // lines of any one person's: a relay bot posts more than the room does
const FOUL_SHARE = 0.15; // a newcomer is not sent into more slurs than this
const TARGET_MAX_LEN = 5; // a region or a city. Strangers are not sent to somebody's street
const GEOHASH_RE = /^[0-9b-hjkmnp-z]{2,12}$/;

const LINES_KEPT = 80; // per room
const MEMORY_MAX = 5000; // people, and rooms, remembered at once

// --- what a greeting is, and whose -----------------------------------------------------

// Case, accents, punctuation, emoji and stretched letters all go, on both sides: "Heyyy!!"
// and "hey" are the same word here.
const plain = (s) =>
	String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/['’`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").replace(/(\p{L})\1+/gu, "$1").trim();

const GREETINGS = {
	eng: "hi|hello|hlo|helow|hey|heya|hiya|hullo|yo|sup|wassup|whatsup|whats up|howdy|greetings|gm|good morning|good afternoon|good evening|anyone here|anybody here|is anyone here|is anybody here|anyone around|anyone alive|anyone online|anybody online|anyone awake",
	spa: "hola|holi|buenas|buen dia|buenos dias|buenas tardes|buenas noches|hay alguien|hay alguien aqui|alguien",
	por: "oi|ola|opa|eai|e ai|bom dia|boa tarde|boa noite|alguem|alguem ai|alguem aqui|tem alguem ai",
	fra: "salut|bonjour|bonsoir|coucou|slt|bjr|quelquun|il y a quelquun|ya quelquun",
	deu: "hallo|moin|servus|guten tag|guten morgen|guten abend|jemand da|ist jemand da|jemand hier",
	nld: "hoi|goedemorgen|goedemiddag|goedenavond|iemand hier",
	ita: "ciao|salve|buongiorno|buonasera|ce qualcuno",
	pol: "czesc|siema|dzien dobry|dobry wieczor|jest tu ktos",
	tur: "merhaba|selam|selamlar|gunaydin|iyi aksamlar|kimse var mi",
	rus: "привет|здравствуйте|здарова|хай|доброе утро|добрый день|добрый вечер|есть кто|есть кто живой",
	ukr: "привіт|вітаю|добрий день|добрий вечір|доброго ранку",
	arb: "الو|هاي|مرحبا|اهلا|هلا|السلام عليكم|سلام عليكم|صباح الخير|مساء الخير",
	pes: "سلام|درود",
	hin: "नमस्ते|नमस्कार",
	ind: "halo|selamat pagi|selamat siang|selamat malam",
	cmn: "你好|您好|大家好|嗨|有人吗",
	jpn: "こんにちは|こんばんは|おはよう|おはようございます",
	kor: "안녕|안녕하세요|안녕하십니까",
};
// who it is said to, which changes nothing
const TO_ALL =
	"all|everyone|everybody|every1|guys|there|people|peeps|folks|world|friends|friend|yall|again|chat|bitchat|room|from|todos|a todos|gente|amigos|pessoal|galera|tout le monde|a tous|les gens|zusammen|leute|a tutti|tutti|ragazzi|allemaal|herkese|всем|народ|ребята|усім|semua|大家|みなさん|여러분";
const FILLER = new Set(TO_ALL.split("|").flatMap((p) => plain(p).split(" ")));
const GREETING_OF = new Map();
for (const [lang, list] of Object.entries(GREETINGS)) for (const g of list.split("|")) if (!GREETING_OF.has(plain(g))) GREETING_OF.set(plain(g), lang);

// The language somebody said hello in, or "" when the message is anything more than that.
export function greetingIn(text) {
	if (String(text || "").length > 60) return "";
	let words = plain(text).split(" ").filter(Boolean);
	if (!words.length || words.length > 7) return "";
	// "hi hi hi", and "hi, anyone here?" are one greeting said twice
	let lang = "";
	while (words.length) {
		let n = Math.min(4, words.length);
		while (n && !GREETING_OF.has(words.slice(0, n).join(" "))) n--;
		if (n) {
			lang ||= GREETING_OF.get(words.slice(0, n).join(" "));
			words = words.slice(n);
		} else if (FILLER.has(words[0])) words = words.slice(1);
		else return "";
	}
	return lang;
}

// --- what language a line is in ------------------------------------------------------------
//
// By its little words, or its alphabet. franc, which !top uses, reads letter patterns and
// needs a paragraph for it: over a room's worth of "lol" and "kkkk" it called one Brazilian
// room Turkish, German and English within a morning. The words below are the ones a chat
// line can hardly do without, and a line that has none, or two languages' alike, says
// nothing and is not counted.
const LITTLE = {
	eng: "the|you|is|are|what|whats|and|to|of|how|do|dont|not|that|it|its|im|u|ur|your|this|have|has|was|with|for|from|my|we|they|he|she|can|just|but|why|where|who|yes|yeah|if|on|so|get|got|like|know|good|be|there|here|any|anyone|will|been|out|up|think|about|when|than|because|would|one|did|at|or|am",
	spa: "que|el|la|los|las|es|por|como|yo|tu|una|un|pero|de|y|en|con|para|si|esta|estoy|eres|soy|muy|donde|quien|bien|aqui|hay|al|del|le|lo|mi|se|jaja|jajaja|porque|cuando|tambien|nada|todo|hablar|espanol|no|quiero|quieres|hacer|tengo|tienes|ustedes",
	por: "que|nao|eu|voce|vc|vcs|voces|uma|um|com|pra|para|ta|tao|mas|isso|de|do|da|dos|das|em|no|na|e|o|os|as|muito|tudo|bem|aqui|sou|estou|to|tem|quem|onde|kkk|ai|ne|mano|cara|porque|foi|ser|esse|essa|meu|minha|sim|falar|por",
	fra: "je|tu|il|elle|vous|nous|est|et|le|la|les|des|un|une|de|du|que|qui|pas|c|cest|jai|suis|es|dans|pour|sur|avec|mais|ca|ce|oui|non|quoi|ou|comment|bien|moi|toi|mdr|ya|au|ta|ton|mon|ma|parle|francais",
	deu: "ich|du|er|sie|es|wir|ihr|ist|bin|bist|sind|und|der|die|das|den|dem|ein|eine|nicht|kein|was|wer|wo|wie|warum|ja|nein|auch|aber|mit|von|zu|auf|fur|mal|noch|hier|so|haben|hast|hat|dir|mir|mich|dich|im|deutsch",
	nld: "ik|jij|je|hij|zij|wij|het|een|en|de|van|niet|is|ben|bent|zijn|wat|wie|waar|hoe|ook|maar|met|voor|naar|op|ja|nee|dat|dit|hebben|heb|heeft|nog|wel|hier|mijn|nederlands",
	ita: "che|non|sono|sei|e|il|lo|la|gli|le|un|una|di|da|con|per|ma|io|tu|come|dove|chi|cosa|perche|si|anche|qui|ciao|bene|mi|ti|ho|hai|ha|del|della|questo|italiano",
	pol: "nie|tak|jest|jestem|sie|co|jak|gdzie|kto|to|ja|ty|na|do|ale|czy|tu|mam|masz|bo|dla|juz|tylko|po",
	tur: "bir|ve|bu|ben|sen|ne|var|yok|mi|mu|icin|ama|da|de|cok|evet|hayir|nasil|nerede|kim|degil|gibi|neden|iyi|burada",
	ind: "yang|dan|di|ini|itu|aku|saya|kamu|tidak|ga|gak|nggak|ada|apa|siapa|dari|untuk|dengan|bisa|mau|sudah|udah|lagi|aja|juga|banget|dimana|kalo|orang",
};
// (stretched letters are gone from a line by then, so they go from these too)
const LITTLE_SETS = Object.entries(LITTLE).map(([lang, list]) => [lang, new Set(list.split("|").map(plain))]);
export function languageOf(raw) {
	const has = (re) => (raw.match(re) || []).length;
	const letters = has(/\p{L}/gu);
	if (letters < 2) return "";
	if (has(/[\u3040-\u30ff]/g)) return "jpn";
	const most = (n) => n > letters / 2;
	if (most(has(/\p{Script=Han}/gu))) return "cmn";
	if (most(has(/\p{Script=Hangul}/gu))) return "kor";
	if (most(has(/\p{Script=Devanagari}/gu))) return "hin";
	if (most(has(/\p{Script=Cyrillic}/gu))) return /[іїєґ]/i.test(raw) ? "ukr" : "rus";
	if (most(has(/\p{Script=Arabic}/gu))) return /[ٹڈڑںے]/.test(raw) ? "" : /[پچژگکی]/.test(raw) ? "pes" : "arb"; // the first are urdu's
	const words = plain(raw).split(" ");
	const scores = LITTLE_SETS.map(([lang, set]) => [lang, words.filter((w) => set.has(w)).length]).sort((a, b) => b[1] - a[1]);
	return scores[0][1] && scores[0][1] > scores[1][1] ? scores[0][0] : "";
}
// What a room is speaking: one vote a line, and a clear majority or nothing.
function languageOfRoom(lines) {
	const votes = new Map();
	const cast = new Map();
	let n = 0;
	for (const l of lines.toReversed()) {
		const had = cast.get(l.who) || 0;
		if (!l.lang || had >= LANG_EACH) continue;
		cast.set(l.who, had + 1);
		votes.set(l.lang, (votes.get(l.lang) || 0) + 1);
		n++;
	}
	const [lang, most] = [...votes].sort((a, b) => b[1] - a[1])[0] || ["", 0];
	return n >= LANG_LINES && most / n >= LANG_SHARE ? lang : "";
}

// --- what it says -------------------------------------------------------------------------
// In the language they said it in. {who} and {room} are the only moving parts.
const SAY = {
	eng: "hello {who}! it's quiet in here, but people are chatting in {room} right now",
	spa: "¡hola {who}! por aquí está tranquilo, pero hay gente charlando en {room} ahora mismo",
	por: "olá {who}! aqui está quieto, mas tem gente conversando em {room} agora",
	fra: "salut {who} ! c'est calme ici, mais ça discute dans {room} en ce moment",
	deu: "hallo {who}! hier ist es gerade ruhig, aber in {room} wird geplaudert",
	nld: "hoi {who}! het is hier rustig, maar in {room} wordt nu gekletst",
	ita: "ciao {who}! qui è tranquillo, ma in {room} c'è gente che chiacchiera adesso",
	pol: "cześć {who}! tu jest cicho, ale na {room} właśnie trwa rozmowa",
	tur: "merhaba {who}! burası sessiz ama şu an {room} kanalında sohbet var",
	rus: "привет, {who}! здесь сейчас тихо, а в {room} общаются",
	ukr: "привіт, {who}! тут зараз тихо, а в {room} спілкуються",
	arb: "مرحبا {who}! المكان هادئ هنا، لكن هناك من يدردش الآن في {room}",
	pes: "سلام {who}! اینجا ساکته، ولی الان توی {room} دارن گپ می‌زنن",
	hin: "नमस्ते {who}! यहाँ अभी शांति है, लेकिन {room} में लोग बात कर रहे हैं",
	ind: "halo {who}! di sini lagi sepi, tapi di {room} sedang ramai ngobrol",
	cmn: "你好 {who}！这里现在很安静，不过 {room} 里有人在聊天",
	jpn: "こんにちは {who}！ここは静かですが、今 {room} で会話中です",
	kor: "안녕하세요 {who}! 여기는 조용하지만 지금 {room} 에서 대화 중이에요",
};

export function createGreeter({ say, now = () => Date.now(), enabled = () => true, allowed = () => true }) {
	const rooms = new Map(); // geo -> [{ at, who, text, lang, hello }], oldest first
	const waiting = new Map(); // geo -> { at, key, who, name, lang }
	const people = new Map(); // key or name -> when they were last pointed somewhere
	const greeted = new Map(); // geo -> when somebody last was, there
	const hops = new Map(); // key -> [[at, geo]]
	const sent = []; // { at, key, name, to, went }
	const total = { sent: 0, went: 0, answered: 0, nowhere: 0 };

	const cap = (m) => {
		while (m.size > MEMORY_MAX) m.delete(m.keys().next().value);
	};
	const recently = (m, k, ms) => m.has(k) && now() - m.get(k) < ms;

	// One real chat message, once: not a command, not the bot's own. `name` is what it was
	// signed with. One person is one NAME here as well as one key: scripts change keys.
	function observe(ev, geo, name) {
		const text = String(ev.content || "").trim();
		if (!text || isReaction(text)) return;
		const t = now();
		const who = plain(name) || ev.pubkey;
		const lang = greetingIn(text);

		// did anybody we pointed here turn up?
		for (const s of sent) if (!s.went && s.to === geo && (s.key === ev.pubkey || s.name === who)) (s.went = true), total.went++;

		let lines = rooms.get(geo);
		if (!lines) {
			rooms.set(geo, (lines = []));
			cap(rooms);
		}
		const quiet = !lines.some((l) => l.who !== who && t - l.at < QUIET_MS);
		lines.push({ at: t, who, text: plain(text), foul: isProfane(text), hello: !!lang, lang: lang === "eng" ? "" : lang || languageOf(text.replace(/\S*(?:https?:|nostr:|[@#])\S*/gu, " ")) }); // "hi" is said in every language
		if (lines.length > LINES_KEPT) lines.shift();

		const w = waiting.get(geo);
		if (w && w.who !== who) {
			waiting.delete(geo); // somebody else is here: they have each other
			total.answered++;
			return;
		}
		if (w && !lang) w.at = t; // still typing: give the next line its turn
		// they went on to say something: it is not only a hello any more, but they are still alone
		if (!lang || !enabled()) return;

		const seen = (hops.get(ev.pubkey) || []).filter(([at]) => t - at < QUIET_MS);
		seen.push([t, geo]);
		hops.set(ev.pubkey, seen);
		cap(hops);
		if (new Set(seen.map(([, g]) => g)).size >= HOPPER_ROOMS) {
			for (const [g, x] of waiting) if (x.key === ev.pubkey) waiting.delete(g);
			return;
		}
		if (w || !quiet || !allowed(geo) || recently(people, ev.pubkey, PERSON_MS) || recently(people, who, PERSON_MS) || recently(greeted, geo, ROOM_MS)) return;
		// it is about to be repeated in public, by us
		if (!name || name.length > 32 || isProfane(name) || /[\r\n#@]|https?:|www\./i.test(name)) return;
		waiting.set(geo, { at: t, key: ev.pubkey, who, name, lang });
		cap(waiting);
	}

	// The rooms with a conversation in them, most people first, and what it is in.
	function talking() {
		const t = now();
		const out = [];
		for (const [geo, all] of rooms) {
			if (geo.length > TARGET_MAX_LEN || !GEOHASH_RE.test(geo) || isProfane(geo) || !allowed(geo)) continue;
			const by = new Map();
			const texts = new Set(); // the same words from ten keys are one voice
			let last = 0;
			let foul = 0;
			for (const l of all) {
				if (t - l.at > TALK_MS || l.hello || !l.text || texts.has(l.text)) continue;
				texts.add(l.text);
				by.set(l.who, (by.get(l.who) || 0) + 1);
				last = l.at;
				if (l.foul) foul++;
			}
			const lines = texts.size;
			if (by.size < TALK_PEOPLE || lines < TALK_LINES || t - last > FRESH_MS || Math.max(...by.values()) / lines > TALK_SHARE || foul / lines > FOUL_SHARE) continue;
			out.push({ geo, people: by.size, lines, lang: languageOfRoom(all.filter((l) => t - l.at <= LANG_MS)) });
		}
		return out.sort((a, b) => b.people - a.people || b.lines - a.lines);
	}

	function tick() {
		const t = now();
		while (sent.length && t - sent[0].at > PERSON_MS) sent.shift();
		for (const [geo, lines] of rooms) if (t - lines[lines.length - 1].at > LANG_MS) rooms.delete(geo);
		let open = null;
		for (const [geo, w] of [...waiting]) {
			if (t - w.at < WAIT_MS) continue;
			waiting.delete(geo);
			if (!enabled()) continue;
			// too many at once: dropped, not queued. A hello answered ten minutes late is noise
			if (sent.length && t - sent[sent.length - 1].at < GAP_MS) continue;
			if (sent.filter((s) => t - s.at < 60 * MIN).length >= HOURLY_MAX) continue;
			open ||= talking();
			const to = open.find((r) => r.geo !== geo && r.lang === w.lang);
			if (!to) {
				total.nowhere++;
				continue;
			}
			for (const k of [w.key, w.who]) people.delete(k), people.set(k, t);
			greeted.delete(geo);
			greeted.set(geo, t);
			cap(people);
			cap(greeted);
			sent.push({ at: t, key: w.key, name: w.who, to: to.geo, went: false });
			total.sent++;
			// replaced by function: a name is somebody else's text, and "$&" means something to replace()
			say(SAY[w.lang].replace("{who}", () => `@${w.name}#${w.key.slice(-4)}`).replace("{room}", () => `#${to.geo}`), geo);
		}
	}

	// the bot has answered here itself (its ai does, now and then)
	const cancel = (geo) => waiting.delete(geo);

	return { observe, cancel, tick, talking, stats: () => ({ ...total, waiting: waiting.size }) };
}
