// Client-side profanity list + matcher for the /censor text feature. Vendored
// verbatim from the supplied list (deduped, case-insensitively). This is public
// in the bundle by nature - it's a filter, not a secret.
//
// Matching is boolean "does this text contain a listed term". ASCII terms use a
// word-boundary test (so "class" isn't flagged for "ass", etc.); non-ASCII terms
// (CJK, Cyrillic, which have no ASCII word boundaries) match as plain substrings.
// Obfuscated variants (n1gg3r, sh1t, ...) are in the list explicitly, so we match
// the lowercased text as-is rather than trying to de-leet.

const WORDS = [
	"1488",
	"8=D",
	"A55hole",
	"abortion",
	"ahole",
	"AIDS",
	"ainujin",
	"ainuzin",
	"akimekura",
	"Anal",
	"anus",
	"anuses",
	"Anushead",
	"anuslick",
	"anuss",
	"aokan",
	"Arsch",
	"Arschloch",
	"arse",
	"arsed",
	"arsehole",
	"arseholed",
	"arseholes",
	"arseholing",
	"arselicker",
	"arses",
	"Ass",
	"asshat",
	"asshole",
	"assholed",
	"assholes",
	"assholing",
	"asslick",
	"asslicker",
	"asses",
	"Auschwitz",
	"b00bs",
	"b00bz",
	"b1tc",
	"Baise",
	"bakachon",
	"bakatyon",
	"Ballsack",
	"Ballzack",
	"BAMF",
	"Bastard",
	"Beaner",
	"Beeatch",
	"beeeyotch",
	"beefwhistle",
	"beeotch",
	"Beetch",
	"beeyotch",
	"Bellend",
	"bestiality",
	"beyitch",
	"beyotch",
	"Biach",
	"bin laden",
	"binladen",
	"biotch",
	"bitch",
	"bitches",
	"Bitching",
	"blad",
	"bladt",
	"blowjob",
	"blow job",
	"blowme",
	"blow me",
	"blyad",
	"blyadt",
	"bon3r",
	"boner",
	"boobs",
	"boobz",
	"Btch",
	"Bukakke",
	"Bullshit",
	"bung",
	"butagorosi",
	"butthead",
	"Butthole",
	"Buttplug",
	"c0ck",
	"Cabron",
	"Cacca",
	"Cadela",
	"Cagada",
	"Cameljockey",
	"Caralho",
	"castrate",
	"Cazzo",
	"ceemen",
	"ch1nk",
	"chankoro",
	"chieokure",
	"chikusatsu",
	"Ching chong",
	"Chinga",
	"Chingada Madre",
	"Chingado",
	"Chingate",
	"chink",
	"chinpo",
	"Chlamydia",
	"choad",
	"chode",
	"chonga",
	"chonko",
	"chonkoro",
	"chourimbo",
	"chourinbo",
	"chourippo",
	"chuurembo",
	"chuurenbo",
	"circlejerk",
	"cl1t",
	"cli7",
	"clit",
	"clitoris",
	"cocain",
	"Cocaine",
	"cock",
	"Cocksucker",
	"Coglione",
	"Coglioni",
	"coitus",
	"coituss",
	"cojelon",
	"cojones",
	"condom",
	"coon",
	"coon hunt",
	"coon kill",
	"coonhunt",
	"coonkill",
	"Cooter",
	"cotton pic",
	"cotton pik",
	"cottonpic",
	"cottonpik",
	"Crackhead",
	"CSAM",
	"Culear",
	"Culero",
	"Culo",
	"Cum",
	"cun7",
	"cunt",
	"cvn7",
	"cvnt",
	"cyka",
	"d1kc",
	"d4go",
	"dago",
	"Darkie",
	"Deez Nuts",
	"Deez Nutz",
	"deeznut",
	"deeznuts",
	"deeznutz",
	"Dickhead",
	"dikc",
	"dildo",
	"Dio Bestia",
	"dong",
	"dongs",
	"douche",
	"Downie",
	"Dumass",
	"Dumbass",
	"Durka durka",
	"Dyke",
	"Ejaculate",
	"Encule",
	"enjokousai",
	"enzyokousai",
	"etahinin",
	"etambo",
	"etanbo",
	"f0ck",
	"f0kc",
	"f3lch",
	"facking",
	"fag",
	"faggot",
	"fags",
	"faggots",
	"Fanculo",
	"Fanny",
	"fatass",
	"fck",
	"Fckn",
	"fcuk",
	"fcuuk",
	"felch",
	"Fetish",
	"Fgt",
	"FiCKDiCH",
	"Figlio di Puttana",
	"fku",
	"fock",
	"fokc",
	"foreskin",
	"Fotze",
	"Foutre",
	"fucc",
	"fuck",
	"fuckd",
	"fucked",
	"fucker",
	"fucking",
	"fuckr",
	"fuct",
	"fujinoyamai",
	"fukashokumin",
	"Fupa",
	"fuuck",
	"fuuckd",
	"fuucked",
	"fuucker",
	"fuucking",
	"fuuckr",
	"fuuuck",
	"fuuuckd",
	"fuuucked",
	"fuuucker",
	"fuuucking",
	"fuuuckr",
	"fuuuuck",
	"fuuuuckd",
	"fuuuucked",
	"fuuuucker",
	"fuuuucking",
	"fuuuuckr",
	"fuuuuuck",
	"fuuuuuckd",
	"fuuuuucked",
	"fuuuuucker",
	"fuuuuucking",
	"fuuuuuckr",
	"fuuuuuuck",
	"fuuuuuuckd",
	"fuuuuuucked",
	"fuuuuuucker",
	"fuuuuuucking",
	"fuuuuuuckr",
	"fuuuuuuuck",
	"fuuuuuuuckd",
	"fuuuuuuucked",
	"fuuuuuuucker",
	"fuuuuuuucking",
	"fuuuuuuuckr",
	"fuuuuuuuuck",
	"fuuuuuuuuckd",
	"fuuuuuuuucked",
	"fuuuuuuuucker",
	"fuuuuuuuucking",
	"fuuuuuuuuckr",
	"fuuuuuuuuuck",
	"fuuuuuuuuuckd",
	"fuuuuuuuuucked",
	"fuuuuuuuuucker",
	"fuuuuuuuuucking",
	"fuuuuuuuuuckr",
	"fuuuuuuuuuu",
	"fvck",
	"fxck",
	"fxuxcxk",
	"g000k",
	"g00k",
	"g0ok",
	"gestapo",
	"go0k",
	"god damn",
	"goddamn",
	"goldenshowers",
	"golliwogg",
	"gollywog",
	"Gooch",
	"gook",
	"goook",
	"Gyp",
	"h0m0",
	"h0mo",
	"h1tl3",
	"h1tle",
	"hairpie",
	"hakujakusha",
	"hakuroubyo",
	"hakuzyakusya",
	"hantoujin",
	"hantouzin",
	"head cut off",
	"Herpes",
	"hitl3r",
	"hitler",
	"hitlr",
	"holocaust",
	"hom0",
	"homo",
	"honky",
	"Hooker",
	"hor3",
	"hore",
	"hukasyokumin",
	"Hure",
	"Hurensohn",
	"huzinoyamai",
	"hymen",
	"inc3st",
	"incest",
	"Inculato",
	"Injun",
	"intercourse",
	"inugoroshi",
	"inugorosi",
	"j1g4b0",
	"j1g4bo",
	"j1gab0",
	"j1gabo",
	"Jack Off",
	"jackass",
	"jap",
	"JerkOff",
	"jig4b0",
	"jig4bo",
	"jigabo",
	"Jigaboo",
	"jiggaboo",
	"jizz",
	"Joder",
	"Joto",
	"Jungle Bunny",
	"junglebunny",
	"k k k",
	"k1k3",
	"kichigai",
	"kik3",
	"Kike",
	"kikeiji",
	"kikeizi",
	"Kilurself",
	"kitigai",
	"kkk",
	"klu klux",
	"Klu Klux Klan",
	"kluklux",
	"knobhead",
	"koon hunt",
	"koon kill",
	"koonhunt",
	"koonkill",
	"koroshiteyaru",
	"koumoujin",
	"koumouzin",
	"ku klux klan",
	"kun7",
	"kurombo",
	"Kurva",
	"Kurwa",
	"kxkxk",
	"l3sb0",
	"lesbo",
	"lezbo",
	"lezzie",
	"m07th3rfukr",
	"m0th3rfvk3r",
	"m0th3rfvker",
	"Madonna Puttana",
	"manberries",
	"manko",
	"manshaft",
	"Maricon",
	"Masterbat",
	"masterbate",
	"Masturbacion",
	"masturbait",
	"Masturbare",
	"Masturbate",
	"Masturbazione",
	"Merda",
	"Merde",
	"Meth",
	"Mierda",
	"milf",
	"Minge",
	"Miststück",
	"mitsukuchi",
	"mitukuti",
	"Molest",
	"molester",
	"molestor",
	"Mong",
	"Moon Cricket",
	"moth3rfucer",
	"moth3rfvk3r",
	"moth3rfvker",
	"motherfucker",
	"Mulatto",
	"n1663r",
	"n1664",
	"n166a",
	"n166er",
	"n1g3r",
	"n1German",
	"n1gg3r",
	"n1gGerman",
	"n3gro",
	"n4g3r",
	"n4gg3r",
	"n4gGerman",
	"n4z1",
	"nag3r",
	"nagg3r",
	"nagGerman",
	"natzi",
	"naz1",
	"nazi",
	"nazl",
	"neGerman",
	"ngGerman",
	"nggr",
	"NhigGerman",
	"ni666",
	"ni66a",
	"ni66er",
	"ni66g",
	"ni6g",
	"ni6g6",
	"ni6gg",
	"Nig",
	"nig66",
	"nig6g",
	"nigar",
	"niGerman",
	"nigg3",
	"nigg6",
	"nigga",
	"niggaz",
	"nigGerman",
	"nigger",
	"nigglet",
	"niggr",
	"nigguh",
	"niggur",
	"niggy",
	"niglet",
	"Nignog",
	"nimpinin",
	"ninpinin",
	"Nipples",
	"niqqa",
	"niqqer",
	"Nonce",
	"nugga",
	"Nutsack",
	"Nutted",
	"nygGerman",
	"omeko",
	"Orgy",
	"p3n15",
	"p3n1s",
	"p3ni5",
	"p3nis",
	"p3nl5",
	"p3nls",
	"Paki",
	"Panties",
	"Pedo",
	"pedoph",
	"pedophile",
	"pen15",
	"pen1s",
	"Pendejo",
	"peni5",
	"penile",
	"penis",
	"penl5",
	"penls",
	"penus",
	"Perra",
	"phag",
	"phaggot",
	"phagot",
	"phuck",
	"Pikey",
	"Pinche",
	"Pizda",
	"Polla",
	"Porca Madonna",
	"Porch monkey",
	"Porn",
	"Pornhub",
	"Porra",
	"pr1ck",
	"preteen",
	"prick",
	"pu555y",
	"pu55y",
	"pub1c",
	"Pube",
	"pubic",
	"pun4ni",
	"pun4nl",
	"Punal",
	"punan1",
	"punani",
	"punanl",
	"puss1",
	"puss3",
	"puss5",
	"pusse",
	"pussi",
	"pussy",
	"pussys",
	"Pussies",
	"pusss1",
	"pussse",
	"pusssi",
	"pusssl",
	"pusssy",
	"Puta",
	"Putain",
	"Pute",
	"Puto",
	"Puttana",
	"Puttane",
	"Puttaniere",
	"puzzy",
	"pvssy",
	"queef",
	"r3c7um",
	"r4p15t",
	"r4p1st",
	"r4p3",
	"r4pi5t",
	"r4pist",
	"raape",
	"raghead",
	"raibyo",
	"Raip",
	"rap15t",
	"rap1st",
	"Rapage",
	"rape",
	"Raped",
	"rapi5t",
	"Raping",
	"rapist",
	"rectum",
	"Red Tube",
	"Reggin",
	"reipu",
	"retard",
	"Ricchione",
	"rimjob",
	"rizzape",
	"rompari",
	"Salaud",
	"Salope",
	"sangokujin",
	"sangokuzin",
	"santorum",
	"Scheiße",
	"Schlampe",
	"schlong",
	"Schwuchtel",
	"Scrote",
	"secks",
	"seishinhakujaku",
	"seishinijo",
	"seisinhakuzyaku",
	"seisinizyo",
	"Semen",
	"semushiotoko",
	"semusiotoko",
	"sh|t",
	"sh|thead",
	"sh|tstain",
	"sh17",
	"sh17head",
	"sh17stain",
	"sh1t",
	"sh1thead",
	"sh1tstain",
	"Shat",
	"Shemale",
	"shi7",
	"shi7head",
	"shi7stain",
	"shinajin",
	"shinheimin",
	"shirakko",
	"shit",
	"shithead",
	"shitstain",
	"Shitty",
	"shokubutsuningen",
	"sinazin",
	"sinheimin",
	"Skank",
	"SMD",
	"Sodom",
	"sofa king",
	"sofaking",
	"Spanishick",
	"Spanishook",
	"Spanishunk",
	"Stabbed to death",
	"STD",
	"STDs",
	"Succhia Cazzi",
	"suck my",
	"suckmy",
	"syokubutuningen",
	"Taint",
	"Tapatte",
	"Tapette",
	"Tarlouse",
	"tea bag",
	"teabag",
	"teebag",
	"teensex",
	"teino",
	"Testa di Cazzo",
	"Testicles",
	"Thot",
	"tieokure",
	"tinpo",
	"Tits",
	"Titz",
	"titties",
	"tittiez",
	"tokushugakkyu",
	"tokusyugakkyu",
	"torukoburo",
	"torukojo",
	"torukozyo",
	"tosatsu",
	"tosatu",
	"towelhead",
	"Trannie",
	"Tranny",
	"tunbo",
	"tw47",
	"tw4t",
	"twat",
	"tyankoro",
	"tyonga",
	"tyonko",
	"tyonkoro",
	"tyourinbo",
	"tyourippo",
	"tyurenbo",
	"ushigoroshi",
	"usigorosi",
	"v461n4",
	"v461na",
	"v46in4",
	"v46ina",
	"v4g1n4",
	"v4g1na",
	"v4gin4",
	"v4gina",
	"va61n4",
	"va61na",
	"va6in4",
	"va6ina",
	"Vaccagare",
	"Vaffanculo",
	"Vag",
	"vag1n4",
	"vag1na",
	"vagin4",
	"vagina",
	"VateFaire",
	"vvhitepower",
	"w3tb4ck",
	"w3tback",
	"Wank",
	"wanker",
	"wetb4ck",
	"wetback",
	"wh0r3",
	"wh0re",
	"white power",
	"whitepower",
	"whor3",
	"whore",
	"Wog",
	"Wop",
	"x8lp3t",
	"xbl pet",
	"XBLPET",
	"XBLRewards",
	"Xl3LPET",
	"yabunirami",
	"Zipperhead",
	"Блядь",
	"сука",
	"アオカン",
	"あおかん",
	"イヌゴロシ",
	"いぬごろし",
	"インバイ",
	"いんばい",
	"オナニー",
	"おなにー",
	"オメコ",
	"カワラコジキ",
	"かわらこじき",
	"カワラモノ",
	"かわらもの",
	"キケイジ",
	"きけいじ",
	"キチガイ",
	"きちがい",
	"キンタマ",
	"きんたま",
	"クロンボ",
	"くろんぼ",
	"コロシテヤル",
	"ころしてやる",
	"シナジン",
	"しなじん",
	"タチンボ",
	"たちんぼ",
	"チョンコウ",
	"ちょんこう",
	"チョンコロ",
	"ちょんころ",
	"ちょん公",
	"チンポ",
	"ちんぽ",
	"ツンボ",
	"つんぼ",
	"とるこじょう",
	"とるこぶろ",
	"トルコ嬢",
	"トルコ風呂",
	"ニガー",
	"ニグロ",
	"にんぴにん",
	"はんとうじん",
	"マンコ",
	"まんこ",
	"レイプ",
	"れいぷ",
	"低能",
	"屠殺",
	"強姦",
	"援交",
	"支那人",
	"精薄",
	"精薄者",
	"輪姦",
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// --- reading the way a READER reads ------------------------------------------------
//
// The matcher compares bytes; a person compares shapes. Everything below closes that
// gap, because the gap is the whole evasion:
//
//     "fu﻿ckі​ng"
//
// is nine codepoints that no listed term can match and seven letters that every reader
// sees as one word - a zero-width no-break space wedged after "fu", a CYRILLIC і where
// the latin i belongs, and a zero-width space before "ng". Adding that string to the
// list is not a fix: the attacker picks different invisibles and a different lookalike
// next time, and the list grows forever while never catching up. The fix is to stop
// comparing what was typed and start comparing what is seen.
//
// FOUR STEPS, AND THEY ARE ORDERED.
//
//   NFKC          folds the compatibility forms outright: the mathematical alphabets
//                 (𝓓𝓮𝓶𝓸𝓷 -> Demon, which is the same message's display name),
//                 fullwidth, circled, superscript, ligatures. This one line covers the
//                 largest family of lookalikes and costs nothing to maintain.
//   invisibles    zero-width spaces and joiners, the bidi controls, the soft hyphen,
//                 variation selectors. Characters with no glyph, whose only effect on
//                 a chat line is to break a word in half for a machine and not for a
//                 person.
//   marks         combining diacritics, after decomposing. Catches "fúck" and the
//                 strike-through/overlay padding built out of combining characters.
//   confusables   the letters left over, which are not compatibility-equivalent to
//                 anything and have to be mapped by hand - Cyrillic а е о р с, Greek
//                 α ο ρ, the small-capital block.
//
// WHAT THIS DELIBERATELY DOES NOT DO. It does not strip visible separators, so
// "f.u.c.k" and "f u c k" still pass. That is a real evasion and a much more dangerous
// rule: punctuation and spaces carry meaning, and a filter that ignores them starts
// finding terms across word boundaries in innocent text. Left for a decision with
// evidence behind it rather than guessed at now.
//
// AND IT IS ONE OF TWO PASSES, never a replacement for matching the raw text. Folding
// Cyrillic onto Latin would take the list's own Cyrillic terms ("сука", "Блядь") apart;
// the raw pass is what keeps them working. See isProfane.

// Characters that render as nothing. Splitting a word with one of these is invisible to
// a reader and decisive for a matcher, which is exactly what makes it the first thing an
// evader reaches for.
const INVISIBLE_RE =
	/[­͏؜ᅟᅠ឴឵᠋-᠎​-‏‪-‮⁠-⁤⁪-⁯ㅤ︀-️﻿ﾠ]|[\u{E0100}-\u{E01EF}]/gu;

// Hand-mapped lookalikes: the ones NFKC leaves alone because they are genuinely
// different letters that merely happen to be drawn the same.
//
// A CURATED SET, not Unicode's full confusables table. The full table is enormous and
// mostly pairs nobody types by accident or on purpose; every entry here is a character
// that reads as its latin twin at chat size in an ordinary font. Font-dependent pairs
// are left out on purpose - Cyrillic г for r and п for n look alike in some faces and
// nothing like each other in others, and a fold that is only sometimes true is a false
// positive waiting for the wrong typeface.
//
// Lowercase keys only: the skeleton lowercases before it gets here.
const CONFUSABLES = {
	// cyrillic
	"а": "a", "в": "b", "е": "e", "ѕ": "s", "і": "i", "ј": "j", "к": "k", "м": "m",
	"н": "h", "о": "o", "р": "p", "с": "c", "т": "t", "у": "y", "х": "x", "ԁ": "d",
	"ԛ": "q", "ԝ": "w", "ѵ": "v",
	// greek
	"α": "a", "β": "b", "ε": "e", "η": "n", "ι": "i", "κ": "k", "ν": "v", "ο": "o",
	"ρ": "p", "τ": "t", "υ": "u", "χ": "x", "ϲ": "c", "γ": "y",
	// latin letters with strokes or missing dots, which NFKC keeps distinct
	"ı": "i", "ł": "l", "ø": "o", "đ": "d", "ƒ": "f", "ȷ": "j",
	// the small-capital block - a full alternative alphabet NFKC does not touch
	"ᴀ": "a", "ʙ": "b", "ᴄ": "c", "ᴅ": "d", "ᴇ": "e", "ꜰ": "f", "ɢ": "g", "ʜ": "h",
	"ɪ": "i", "ᴊ": "j", "ᴋ": "k", "ʟ": "l", "ᴍ": "m", "ɴ": "n", "ᴏ": "o", "ᴘ": "p",
	"ʀ": "r", "ꜱ": "s", "ᴛ": "t", "ᴜ": "u", "ᴠ": "v", "ᴡ": "w", "ʏ": "y", "ᴢ": "z",
};
const CONFUSABLE_RE = new RegExp(`[${Object.keys(CONFUSABLES).join("")}]`, "gu");

// What a reader sees, as a string a matcher can compare.
//
// Exported because the two things that must agree about it are in different files: a
// term is skeletonized when it is added (see addWords) and text is skeletonized when it
// is tested, and a second copy of these four steps is a second chance for them to drift.
export function censorSkeleton(text) {
	return stripInvisible(String(text || "").normalize("NFKC").toLowerCase())
		.normalize("NFD")
		.replace(/\p{M}+/gu, "")
		.replace(CONFUSABLE_RE, (ch) => CONFUSABLES[ch]);
}

// The first two steps on their own: word broken up, letters left alone.
//
// This is what the non-latin terms are read against. Folding is the step that would
// destroy them - "сука" becomes "cyka" and "Блядь" stops being a word in any language -
// but a zero-width space wedged into "с​ука" is the same trick played on a different
// alphabet, and nothing about removing it threatens the term.
const stripInvisible = (s) => s.replace(INVISIBLE_RE, "");

// The compiled matcher, rebuilt whenever terms are added.
//
// It used to be four `const`s built once at module load, which was right while the
// list could only come from the array above. It can now also come from
// public/data/censor-extra.json - what /censor writes to - and that arrives after this
// module has already been evaluated, in the browser because it is fetched and in the
// api because it is read off disk. So the terms are mutable state and the regexes are
// derived from them, rather than the other way round.
const seen = new Set();
const asciiTerms = [];
const otherTerms = [];
const PLAIN_WORD = /^[a-z0-9]+$/;
let plainWords = new Set();
let ASCII_RE = null; // the ascii terms that are not one plain word
let OTHER_RE = null;

// does lowercased, folded text hold a listed ascii term?
function hitsAscii(s) {
	const words = s.match(/[a-z0-9]+/g);
	if (words) for (const w of words) if (plainWords.has(w)) return true;
	return !!ASCII_RE && ASCII_RE.test(s);
}

// One ascii term's pattern, with a word boundary on each END THAT HAS ONE.
//
// The boundary is what keeps "ass" out of "class", and it has to be there. But it was
// applied to every term unconditionally, and for a term that does not begin or end
// with a letter that is not a boundary - it is a requirement the term can never meet.
// " - " could not match "hello - world": the rule demanded a non-alphanumeric
// immediately BEFORE the leading space, and there was an "o" there. A phrase anchored
// on punctuation or space was silently unmatchable, however carefully it was added.
//
// So each side is fenced only where the term actually has a word edge to fence. Every
// ordinary term - which is every term in the vendored list - gets exactly the pattern
// it had before.
function asciiPattern(t) {
	// the leading fence CONSUMES a character rather than looking behind, because
	// lookbehind is a syntax error on safari before 16.4 and this module is compiled at
	// import time: a throw here would take the whole app down on those devices, not
	// merely the filter.
	const pre = /^[a-z0-9]/.test(t) ? "(?:^|[^a-z0-9])" : "";
	const post = /[a-z0-9]$/.test(t) ? "(?![a-z0-9])" : "";
	return pre + escapeRe(t) + post;
}

function compile() {
	// ascii: alternation of per-term patterns, each fenced where it has a word edge
	// (an ASCII-safe word boundary that also works for terms containing symbols like
	// "8=D" or "sh|t", and now for ones that BEGIN or END with one).
	//
	// A term that is one plain word needs no pattern at all: fenced on both sides, it can
	// only ever match a whole run of letters and digits, so those are looked up in a set
	// (see hitsAscii). That is nearly the whole list, and as one alternation it was tried
	// term by term at every position of every message - the largest single cost of
	// opening the app on a phone.
	plainWords = new Set(asciiTerms.filter((t) => PLAIN_WORD.test(t)));
	const rest = asciiTerms.filter((t) => !PLAIN_WORD.test(t));
	ASCII_RE = rest.length ? new RegExp(rest.map(asciiPattern).join("|")) : null;
	// non-ascii: plain substring alternation (CJK/Cyrillic have no ascii boundaries)
	OTHER_RE = otherTerms.length ? new RegExp(otherTerms.map(escapeRe).join("|")) : null;
}

// Take terms into the matcher. Returns how many were actually new.
//
// Deduped against everything already held, so re-reading the extra list - which both
// consumers do on every start - cannot grow the alternation without bound, and a term
// somebody adds that is already vendored above is quietly a no-op rather than a second
// copy in the regex.
// Terms are taken VERBATIM apart from case, and the missing .trim() is the point.
//
// A phrase can be anchored on whitespace - `/censor " - "` means the spaces as much as
// the dash - so the stored form has to be the authoritative one. Trimming here would
// have made the round trip lossy in the least visible way possible: the term works in
// the session that added it, is written to the file with its spaces intact, and comes
// back a different term on the next load.
//
// Nothing in the vendored list has edge whitespace (checked), so this changes no
// existing term. What it does mean is that whitespace in the operator-edited extra
// file is now significant - which is the same rule the command follows, rather than a
// second one.
//
// A term with no non-whitespace character at all is refused outright. `/censor " "`
// would flag every message containing a space, which is every message, and the only
// way back would be editing a file on the server.
// --- text that has been broken up on purpose ---------------------------------------
//
// The other half of "read what is seen". The skeleton above folds characters that LOOK
// like letters; this folds the characters wedged BETWEEN them:
//
//     F'uc·k    fu*c.k    pu's!.sy    fu!c*k    s.'hi't-eating    4sshole
//
// all from two real messages, all of them read as one word and none of them matching
// anything. A reader's eye skips the punctuation; the matcher cannot.
//
// THE DANGER IS THE OBVIOUS FIX. Stripping every non-letter from the whole string and
// looking for terms in the result finds "ass" in "the class assembled", "cum" in
// "vacuum, cleaner", and a hundred more - it deletes exactly the boundaries the word
// fence depends on. Three things keep that from happening here.
//
// PER RUN. The squeeze never crosses whitespace or a hyphen, so two adjacent words can
// never be welded into a term. A hyphen is a word separator in English, not noise, and
// treating it as one is also what catches "s.'hi't-eating": split there, the first run
// squeezes to exactly "shit" instead of to "shiteating", where the fence would refuse
// it. (Ordinary "shit-eating" already matches - the hyphen is a boundary to the fence.)
//
// THE FENCE STILL APPLIES, and it is the fence rather than anything new here that stops
// the Scunthorpe problem. The squeezed run is matched by the same fenced patterns as
// every other form of the text, so a term revealed in the middle of a longer run is
// still refused: "l'assemblee" squeezes to "lassemblee", where "ass" is preceded by an
// "l" and does not match, and would not match even if the squeeze were far more eager.
//
// TWO GAPS, NOT ONE, and this one is honestly a COST rule more than a safety rule. One
// gap is how people write - don't, e.g., example.com, Ph.D. - and squeezing all of them
// finds nothing extra in a corpus of ordinary text, it just does the work. Two is how
// nobody writes and how every example above does, so the threshold is what keeps the
// pass rare: plain prose contains no such run and never builds this form at all.
//
// Digits are folded only where one sits against a letter - "4sshole" yes, "455" and
// "3 apples" no. THIS one has teeth: 4-5-5 folds to a term letter for letter, so a rule
// that folded bare numbers would redact a flight number, an invoice total and a room.
//
// Note what this pass canNOT do: it runs only after the ordinary matcher has already
// said no, so it can add a match and never take one away. The list's own numeric term
// is found by the pass before this one and is never put at risk by the fold.
const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s" };
// `@` and `$` are folded rather than dropped: they are used as letters far more often
// than as punctuation inside a word ("@sshole", "$hit"), and a character cannot be both
// in one pass.
const LEET_RE = /[013457@$]/g;
const LEET_NEXT_TO_LETTER = /[a-z][013457@$]|[013457@$][a-z]/;
// A gap: an alphanumeric, then punctuation, then an alphanumeric ahead. The leading
// character is consumed rather than looked behind, because lookbehind is a syntax error
// on safari before 16.4 and this module is compiled at import time - see asciiPattern.
const GAP_RE = /[a-z0-9][^a-z0-9]+(?=[a-z0-9])/g;
// whitespace and every dash, which are separators rather than noise
const RUN_SPLIT = /[\s\u2010-\u2015-]+/;

// -> the de-obfuscated text, or null when there was nothing to de-obfuscate. Null
// rather than the string unchanged, so the caller can skip a regex pass it does not
// need: the answer for ordinary text has already been decided by then.
export function deobfuscate(s) {
	let touched = false;
	const runs = String(s || "").split(RUN_SPLIT).map((run) => {
		if (run.length < 3) return run;
		const leet = LEET_NEXT_TO_LETTER.test(run);
		if (!leet && (run.match(GAP_RE) || []).length < 2) return run;
		let out = run.replace(/[^a-z0-9@$]+/g, "");
		if (leet) out = out.replace(LEET_RE, (c) => LEET[c]);
		else out = out.replace(/[@$]/g, "");
		if (out !== run) touched = true;
		return out;
	});
	return touched ? runs.join(" ") : null;
}

// `derive` also stores the term with its punctuation squeezed out and its leetspeak
// folded back - so `/censor "f*u.ck"` blocks the word, and not only that one
// arrangement of asterisks. Somebody typing an obfuscated spelling means the word;
// they are describing what they saw, not defining a literal.
//
// OFF FOR THE VENDORED LIST, and that is not an oversight - nor, now, an accident of
// layout. deobfuscate used to be declared BELOW this function, so `addWords(WORDS)` at
// module scope could not have derived even if asked: the consts it reads were still in
// their temporal dead zone and the call threw. A hard crash is a loud failure and the
// exemption held, but it held for a reason nobody wrote down and that a later edit
// moving one line would have silently removed.
//
// That list already carries every leet spelling its author wanted - sixty-odd
// variations of one word - which makes what it leaves OUT a decision rather than a
// gap. Deriving from it overrides those decisions, and two of the fourteen forms it
// would produce show exactly why: "n1g3r" would yield "niger", which is a country and
// a river, and "n3gro" would yield "negro", which is an ordinary word in Spanish and
// Portuguese. Neither is in the list. Somebody chose that.
//
// An operator's own /censor entries carry no such curation, so deriving there is
// reading them the way they were meant. It is also their own instance to answer for.
export function addWords(list, { derive = false } = {}) {
	let added = 0;
	const take = (t) => {
		if (!t || !t.trim() || seen.has(t)) return;
		seen.add(t);
		(/^[\x00-\x7f]+$/.test(t) ? asciiTerms : otherTerms).push(t);
		added++;
	};
	for (const raw of Array.isArray(list) ? list : []) {
		const t = String(raw || "").toLowerCase();
		take(t);
		// ...and the term as a reader would SEE it, when that differs. The skeleton pass
		// in isProfane compares folded text against the term list, so a term that is
		// itself written with a diacritic or a lookalike ("fúck") would never be found
		// there - the text folds toward it and it does not fold back. Storing both ends
		// makes the two passes symmetric. Deduped like everything else, so for the
		// vendored list, which is already plain, this adds nothing at all.
		const folded = censorSkeleton(t);
		take(folded);
		// A quoted phrase is safe here: `/censor " - "` has no run long enough to squeeze,
		// so deobfuscate returns null and the phrase keeps its spacing untouched.
		if (derive) take(deobfuscate(folded));
	}
	if (added) compile();
	return added;
}

// --- THE READER'S OWN LIST ------------------------------------------------------
//
// A second layer, held apart from everything above, and the separation is the whole
// design. The list above is append-only on purpose - a command that can empty the
// instance's filter is a command somebody will empty it with - but a list that is only
// YOURS has to be removable, or /censor becomes a decision you cannot take back.
//
// So the personal terms live in their own set with their own compiled pair, and
// setLocalWords REPLACES it wholesale. There is no removeWord: the client holds the
// authoritative array in localStorage and hands the whole thing down again after every
// edit, which means add, remove and wipe are one code path and cannot drift.
//
// MATCHING IS IDENTICAL, deliberately: same asciiPattern fencing, same ascii/non-ascii
// split, same skeleton-and-deobfuscate storage. A personal list that matched by
// slightly different rules than the real one would be the kind of difference nobody
// finds until it matters.
//
// The api imports this module too (api/index.mjs, api/bot.mjs) and never calls this,
// so over there the layer stays empty and every regex below is null - which costs a
// null check per message and changes nothing else. A reader's list is theirs alone; it
// is not something the server should be able to hold, let alone apply to anybody else.
const localSeen = new Set();
let LOCAL_ASCII_RE = null;
let LOCAL_OTHER_RE = null;

export function setLocalWords(list) {
	localSeen.clear();
	const ascii = [];
	const other = [];
	const take = (t) => {
		if (!t || !t.trim() || localSeen.has(t)) return;
		localSeen.add(t);
		(/^[\x00-\x7f]+$/.test(t) ? ascii : other).push(t);
	};
	for (const raw of Array.isArray(list) ? list : []) {
		const t = String(raw || "").toLowerCase();
		take(t);
		const folded = censorSkeleton(t);
		take(folded);
		// Derived, like an operator's own /censor entries and for the same reason: these
		// are somebody reading their OWN list the way they meant it. The vendored list
		// is the only one that is not derived from, because its omissions are curated.
		take(deobfuscate(folded));
	}
	LOCAL_ASCII_RE = ascii.length ? new RegExp(ascii.map(asciiPattern).join("|")) : null;
	LOCAL_OTHER_RE = other.length ? new RegExp(other.map(escapeRe).join("|")) : null;
	return localSeen.size;
}

// Does the reader's own list catch this? Asked separately from isProfane so a caller
// can tell the two apart - which the digest and the settings readout both want, since
// "the instance filtered this" and "you filtered this" are different facts.
export function isLocallyCensored(text) {
	if (!LOCAL_ASCII_RE && !LOCAL_OTHER_RE) return false;
	const s = String(text || "").toLowerCase();
	if (!s) return false;
	if (LOCAL_OTHER_RE && LOCAL_OTHER_RE.test(stripInvisible(s))) return true;
	const folded = censorSkeleton(s);
	if (LOCAL_ASCII_RE && LOCAL_ASCII_RE.test(folded)) return true;
	const plain = deobfuscate(folded);
	return Boolean(plain !== null && LOCAL_ASCII_RE && LOCAL_ASCII_RE.test(plain));
}

// What an obfuscated term will ALSO match, or "" when it is already plain. Exported so
// the command that adds one can say so rather than doing it silently - an operator who
// types `/censor "z*o.rb"` has just blocked "zorb" and deserves to be told.
export function derivedForm(term) {
	const t = censorSkeleton(String(term || "").toLowerCase());
	const d = deobfuscate(t);
	return d && d !== t ? d : "";
}

addWords(WORDS);

// true if the text contains any listed term.
//
// EACH HALF OF THE LIST READS ITS OWN FORM OF THE TEXT, and that is what keeps this at
// one run of each regex rather than two.
//
// The latin terms are read from the fully folded text, because folding only ever turns
// non-ascii into ascii or removes something - it cannot hide a latin term that was
// already there, and it reveals every one that was dressed up.
//
// The non-latin terms are read from the unfolded text, and the reason is narrower than
// it first looks. Folding turns "сука" into "cyka" - but addWords stores that skeleton
// too, so the term would still be found. What would NOT survive is its matching rule: a
// non-latin term matches as a plain substring, because Cyrillic and CJK have no ascii
// word boundaries to fence with, while its ascii skeleton is fenced like any latin term.
// Read off the folded text these terms would quietly narrow to whole words only.
// They still get the invisibles taken out, since splitting a Cyrillic word with a
// zero-width space is the same trick on a different keyboard.
//
// A THIRD form exists for text that was deliberately broken up (see deobfuscate), and
// it is built only when something was actually broken up - so an ordinary sentence
// still costs one run of each regex, as before.
export function isProfane(text) {
	const s = String(text || "").toLowerCase();
	if (!s) return false;
	if (OTHER_RE && OTHER_RE.test(stripInvisible(s))) return true;
	const folded = censorSkeleton(s);
	if (hitsAscii(folded)) return true;
	// ...and the third form, which is not built at all for text nobody broke up
	const plain = deobfuscate(folded);
	return plain !== null && hitsAscii(plain);
}

// How many terms are live, INCLUDING anything added since load - a count taken from
// WORDS.length would have gone stale the moment the extra list landed.
export function censorWordCount() {
	return seen.size;
}
