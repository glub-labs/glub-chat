import { regenerateIdentity, candidateKeypair, adoptIdentity, skHexFromNsec, skToNsec, pkToNpub, pkHexFromKey, setStoredName } from "./nostr/identity.js";
import { collect } from "./nostr/sockets.js";
import { freshRelays, keptRelays, likelyFirst } from "./core/relay-source.js";
import { RelayPool } from "./nostr/relayPool.js";
import {
	buildChatEvent,
	buildNamedChatEvent,
	buildPresenceEvent,
	signEvent,
	makeContactsEvent,
	makeDeleteEvent,
	getGeohash,
	getName,
	getClient,
	glubTag,
	glubMeta,
	CHAT_KIND,
	PRESENCE_KIND,
	NAMED_KIND,
	NOTE_KIND,
	NOTE_MEDIA_MAX,
	sortRelaysByGeohash,
	geohashCell,
	encodeGeohash,
	verifyEvent,
	hasGlubTag,
	hasThreadTags,
	glubVersion,
	glubVersionOk,
} from "./nostr/protocol.js";
import { navigationFor, openNavigation } from "./ui/navigate.js";
import { mineNonceTag, POW_DIFFICULTY, idDifficulty, committedDifficulty, validatedDifficulty } from "./nostr/pow.js";
import { forgetOnDeviceModels } from "./localtranslate.js";
import {
	t,
	tList,
	fill,
	hasKey,
	formatAgo,
	formatIn,
	setLocale,
	detectLocale,
	onLocaleChange,
	getLocale,
	availableLocales,
	getLocaleOverride,
	setLocaleOverride,
	localeName,
} from "./i18n/index.js";
import { readExif, exifTimestamp, parseUtcOffset } from "./exif.js";
import { createSuggest } from "./ui/suggest.js";
import { createMap } from "./ui/map.js";
import {
	createCacheClient,
	fetchCacheLogs,
	parseCache,
	buildCache,
	buildFoundLog,
	buildLog,
	CACHE_KIND,
	FOUND_KIND,
	LOG_KIND,
} from "./nostr/geocache.js";
import { createDmClient, DM_MAX_CONTENT_BYTES, DM_RELAYS } from "./nostr/dm.js";
import { outbox, noteOutbox, reactionOutbox } from "./nostr/outbox.js";
import { formatAmount, bolt11Sats } from "./cashu/token.js";
import { createNotesClient, forgetNote, sealNote, isForgotten } from "./nostr/notes.js";
import { createGuildClient, pickGuildRelays, deriveGuild, normalizeGuildName, serializeGuild, deserializeGuild } from "./nostr/guild.js";
import { uploadToBlossom, uploadReason, UPLOAD_MAX_BYTES, UPLOAD_MAX_MB } from "./nostr/blossom.js";
import { profileRelayUrls } from "./nostr/profileEdit.js";
import {
	setBlockedRelays, isRelayBlocked, blockedRelays, withoutBlockedRelays, relayKey,
	addLocalRelayBlock, removeLocalRelayBlock, setLocalBlockedRelays, localBlockedRelays, isRelayBlockedLocally,
} from "./nostr/relayblock.js";
import { setRelayGeo, relayProximity, relayGeoReady, nearestRelayKeys } from "./nostr/relaygeo.js";
import { isGeohash } from "./nostr/geohash.js";
import { LIVE_KIND, createLiveStore, liveState, liveRunFor, LIVE_STALE_SEC, isNsfwStream } from "./nostr/live.js";
import { createLiveRoom, buildLiveChat, buildLiveSide } from "./nostr/livechat.js";
import * as FOLLOW from "./nostr/contacts.js";
import { pruneThumbs } from "./thumbs.js";
import { fetchNotesByAuthors, fetchNotesBySearch, SEARCH_RELAYS, fetchAuthorNotes, fetchEventById, publishToRelays, fetchNoteInteractions, noteFromEvent, geohashOf } from "./nostr/authorNotes.js";
import { normalizeReaction as normalizeNoteReaction, reactionTarget as noteReactionTarget, signEvent as signNostrEvent, videoPosters } from "./nostr/protocol.js";
import { findRefs } from "./nostr/refs.js";
import { clearVerifyCache, verifyNip05, verifyLightningAddress } from "./nostr/verify.js";
import { zapInvoice } from "./nostr/zap.js";
import { createDesktop } from "./ui/desktop.js";
import { createNotices } from "./ui/notices.js";
import { createMonitor } from "./ui/monitor.js";
import { fetchAuthorPage, describe as describeHistory, HISTORY_PAGE } from "./nostr/history.js";
import { parseZapReceipt, fetchZapReceipts, noteZapFilters, compactSats, ZAP_RECEIPT_KIND } from "./nostr/zapReceipts.js";
import { claimOwner, claimNameOf, loadCachedClaims, refreshClaims, flushClaims, REFRESH_MS as CLAIMS_REFRESH_MS } from "./nostr/nameclaim.js";
import { isBotKey, isKnownBotKey, isBotImposter, isBotName, loadCachedBotKeys, loadSeenBotKeys, refreshBotKeys, REFRESH_MS as BOTKEYS_REFRESH_MS } from "./nostr/botkeys.js";
import { setDirect as wotSetDirect, adopt as wotAdopt, pending as wotPending, isTrusted, trustSource, loadWot, saveWot, setOwner as wotSetOwner, wotStats } from "./nostr/wot.js";
import { isWhitelisted, whitelistSource, serverAllows, serverCount, localAllowCount, toggleWhitelist, setFavoriteSource, loadLocalWhitelist, loadCachedServerWhitelist, refreshServerWhitelist, SERVER_REFRESH_MS } from "./nostr/whitelist.js";
import { derivedForm } from "./censor.js";
import { fetchConditions, wmoDescribe, geocodePlace, parseLatLon } from "./weather.js";
import { THEMES, DEFAULT_THEME, themeNames, themeIsGated, activeTheme, applyTheme, persistTheme, initTheme, hexToRgb, themeReady, themeEvent, themeSoundOn, setThemeSound } from "./themes.js";
import { NAMED_PREFIX, isNamedChannel, namedNameOf } from "./channelkey.js";
import { stripFormat, hasFormat, renderFormat, renderRunSplittingEmoji, templatePaintsMsg } from "./format.js";
import { SIDE_KIND, encodeSide, decodeSide, buildSideEvent, targetTag, EDIT_TYPE, encodeEditData, decodeEditData } from "./nostr/sidechannel.js";
import { FLAIRS, flairName, flairIsGated, flairClass, flairLimit, flairAges, flairVars, flairHasFx, flairFxInner, flairOverlayInner } from "./flair.js";
import { nip98Header } from "./nostr/nip98.js";
import { CURATED_ALWAYS, CURATED_MAX, chunkAuthors } from "./curated.js";
import { waitFor, withTimeout, createRetry } from "./retry.js";
import { saveVerdicts, verdictFor, requestScan, onVerdict, scannerEnabled, setScannerEnabled, scannerCrashed } from "./imagescan.js";
import { createNoiseMeter, createChannelActivity, createSpreadFilter, createChurnMeter, cleanRow, FLOOD_DROP_USERS, isListableChannel } from "./feedmode.js";
import {
	ACK_LATENCY_TTL_MS,
	ACK_TIMEOUT_MS,
	API_BASE,
	ASSIST_FALLBACK_MS,
	ASSIST_HEALTH_TIMEOUT_MS,
	ASSIST_MAINTAIN_MS,
	BUFFER_FETCH,
	CENSORED_TTL_MS,
	CHANNEL_FETCH,
	MAX_SEND_ATTEMPTS,
	MEDIA_MAX_MB,
	PRESENCE_BROADCAST_MAX_MS,
	PRESENCE_BROADCAST_MIN_MS,
	PRESENCE_FRESH_MS,
	PRESENCE_TICK_MS,
	SYSTEM_FADE_MS,
	SYSTEM_TTL_LONG_MS,
	SYSTEM_TTL_MS,
	SYSTEM_TTL_REVIEW_MS,
	SYSTEM_TTL_SHORT_MS,
	UNVERIFIED_RETRY_MAX_MS,
	UNVERIFIED_RETRY_MIN_MS,
} from "./core/config.js";
import {
	HARD_MAX_MSG_LEN,
	MAX_CHANNEL_LEN,
	MAX_FUTURE_SECS,
	MAX_GEO_LEN,
	MAX_IMAGES_PER_MESSAGE,
	MAX_LINES,
	CHANNEL_LINES,
	MAX_MSG_LEN,
	MAX_NAME_LEN,
	MSG_CLIP_LEN,
	NEAR_BOTTOM_PX,
	RENDER_MAX,
	RENDER_PAGE,
} from "./core/limits.js";
import { mapGate, terminal } from "./ui/dom.js";
import { clipForCollapse, clipText, clipWithEllipsis, emojiScaleClass, escapeHtml, isActionMessage, parseReplyMessage, unescapeHtml } from "./core/text.js";
import {
	MAX_LINK_PREVIEWS,
	extractAudioUrls,
	extractImageUrls,
	extractUrls,
	extractVideoUrls,
	isDirectMediaUrl,
	isGalleryVideo,
	previewUrls,
	savableMediaUrls,
	splitPlayableUrls,
	youtubeId,
} from "./core/media-links.js";
import { MENTION_BOMB_MAX, WALL_CLIP_LEN, WALL_MAX_LINKS, countMentions, isMention, looksLikeArt, looksLikeWall } from "./core/message-shape.js";
import { formatTime, timeTag } from "./core/time.js";
import { gallery, galleryAddImage, galleryAddText, galleryKey, galleryRemove, isEphemeralMedia } from "./core/gallery-store.js";
import {
	CLIENT_TAG_MAX,
	STORAGE_DESKTOP_KEY,
	WL_MODES,
	censorMessages,
	getAssistEnabled,
	getClientTag,
	getClientTagEnabled,
	getDesktopEnabled,
	getDevMode,
	getHomeChannelEnabled,
	getLocalTagEnabled,
	getLocationServicesEnabled,
	getPowFilter,
	getPresenceEnabled,
	getProfilesEnabled,
	getSplashEnabled,
	getWotLabelsEnabled,
	mediaSettings,
	outgoingClient,
	sanitizeClientTag,
	setAssistEnabled,
	setCensorMedia,
	setCensorText,
	setClientTag,
	setClientTagEnabled,
	setDevMode,
	setHomeChannelEnabled,
	setLocalTagEnabled,
	setLocationServicesEnabled,
	setPowFilter,
	setPresenceEnabled,
	setProfilesEnabled,
	setSplashEnabled,
	setWlFilter,
	setWlPillEnabled,
	setWotLabelsEnabled,
	wlFilterFocused,
	wlFilterGlobal,
	wlPillEnabled,
} from "./core/prefs.js";
import { FMT_MAX, FORMAT_EXAMPLES, formatTagHtml, getFormatTemplate, renderFormatLine, sanitizeFormatTemplate, setFormatTemplate } from "./core/line-format.js";
import {
	STORAGE_TEXT_SCALE_KEY,
	TEXT_SCALES,
	getFlairFxEnabled,
	getFont,
	getTextScale,
	setFlairFxEnabled,
	setFont,
	syncFlairFx,
	syncFont,
	syncTextScale,
	textSizeDown,
	textSizeUp,
} from "./ui/look.js";
import "./ui/effects.js";
import {
	CHANNEL_IDLE_SEC,
	STALE_MSG_SEC,
	channelLife,
	channelPools,
	entryPassesPow,
	flaggedSpamSigs,
	floodRuleOn,
	isEstablishedChannel,
	isGlobalSpam,
	messageSignature,
	noteChannelTraffic,
	poolCache,
	sigBump,
} from "./core/channel-traffic.js";
import { channelFlag, fetchGeoPlace, flagEmoji, formatDistance } from "./core/places.js";
import {
	conversations,
	entries,
	hiddenMessages,
	mutedChannels,
	pending,
	presence,
	profileCache,
	profileFetchedAt,
	profileInflight,
	revealedImages,
	revealedMessages,
} from "./core/state.js";
import { chatNameFor, displayNameForPubkey, knownMentionName, normalizeName, noteAuthorName } from "./core/names.js";
import { AMBIGUOUS, blockedName, blockedNames, blockedPubkeys, isBlocked, resolveBlocked, saveBlockNames, saveBlocks } from "./core/blocks.js";
import { SELF_RGB, peerRgb } from "./core/colors.js";
import { PUBLISH_NEAREST, RELAY_GEO_MAX, RELAY_GEO_MIN, RELAY_GEO_RECOMMENDED, getRelayGeoLimit, setRelayGeoLimit } from "./core/relay-geo.js";
import { REGION_PRECISION, channelKeyOf, channelLabel, parseChannelArg, prefixLocality, readHome, relayHost, writeHome } from "./core/channels.js";
import {
	GLOBAL_RUN_CAP,
	GLOBAL_SHARE_CAP,
	GLOBAL_SHARE_OFFSET_SEC,
	GLOBAL_SHARE_WINDOW_SEC,
	globalSeat,
	otherChannelTalking,
	runGeo,
	runLength,
	shareLog,
} from "./core/global-share.js";
import {
	REACTION_TYPE,
	REACT_PINS_MAX,
	graphemes,
	isReactionEmoji,
	reactListOrdered,
	reactions,
	rememberReaction,
	scheduleSaveReactions,
} from "./core/reaction-store.js";
import { WIRE_PENDING_MAX, WIRE_REACT_MAX, WIRE_REACT_RE, parseWireReaction, wireMatches, wireOn, wirePending, wireToggles } from "./core/wire-reactions.js";
import { profileChanged, profileFromApi, profileFromApiSoon, profileFromRelays } from "./core/profile-fetch.js";
import { watchForUpdate } from "./features/self-update.js";
import { keepFeed, keptFeed, keepProfiles, loadKeptProfiles, stopKeeping } from "./core/keep.js";
import { imageSizeAttrs, imageSizes, rememberImageSize } from "./core/image-sizes.js";
import { scanOverlayText, syncScanForStream } from "./ui/scan-watch.js";
import { noteVideoPoster, posterByVideo, renderAudioPreviews, patchRows, setHtmlKeepingMedia, videoPlayerHtml } from "./ui/media-html.js";
import { payChipHtml, paymentTokens } from "./core/payment-text.js";
import { acceptedDms, deletedDms, saveAcceptedDms, saveDeletedDms } from "./core/dm-lists.js";
import { allowOnDisk, ephemeralName, isEphemeralDm, keepOffDisk, onEphemeralChange, readIds, rememberName, rememberRead, setEphemeralDm, wasRead } from "./core/dm-ephemeral.js";
import { allowDmNotify, allowRequestNotify } from "./core/dm-notify.js";
import { goneNotes, markNoteGone } from "./core/gone-notes.js";
import { asAudioFile, cleanEncodeImage, namedUploadFile } from "./core/upload-files.js";
import { channelFromUrl, guildInvite, guildInviteUrl } from "./core/guild-link.js";
import { loadCuratedAuthors } from "./core/curated-authors.js";
import { loveHash, lovePercent, lovePool } from "./core/love.js";
import { askConfirm } from "./ui/confirm.js";
import { showJsonView } from "./ui/json-view.js";
import { checkGalleryLinks, cssEscape, galleryGate, galleryGrid, renderGallery } from "./ui/gallery-grid.js";
import { attachLiveSource } from "./ui/live-source.js";
import { closeSettingHelp, markSettingNames, renderSettingHelp, settingsList } from "./ui/setting-help.js";
import { MAP_ONLY, MAP_ONLY_OPTS, mapConfig, mapLent, mapMenu, mapMenuBtn, renderMapMenu, saveMapConfig, toggleMapMenu } from "./ui/map-settings.js";
import { CLAIM_CROSS, CLAIM_TICK, markBad, markOk, markUnknown, renderSite, setClaimState } from "./ui/profile-claims.js";
import { keepFieldInView, measuredInsets } from "./ui/viewport.js";
import { seen } from "./core/seen.js";
import { chatLimiter, presenceLimiter, spamStats } from "./core/send-limits.js";
import { dispatchSide, onSide } from "./core/side-bus.js";
import {
	apiAvailable,
	apiHealth,
	focusedGeo,
	focusedGuild,
	identity,
	liveSource,
	name,
	nameWasInvented,
	randomAnonName,
	setApiAvailable,
	setApiHealth,
	setFocusedGeo,
	setFocusedGuild,
	setIdentity,
	setLiveSource,
	setName,
} from "./core/session.js";
import { autoScroll, iAmAdmin, setAutoScroll, setIAmAdmin } from "./core/view.js";
import {
	AUTO_TRANSLATE_ENABLED,
	STORAGE_TRANSLATE_OK_KEY,
	getLocalTranslateEnabled,
	localTranslateToggle,
	setLocalTranslateEnabled,
	settleTranslateDownload,
	translateAvailable,
	translateCrashed,
	translateFailNotice,
	translateNo,
	translateText,
	unwatchTranslateLine,
	watchTranslateLine,
	wireTranslate,
} from "./features/translate.js";
import { wireTranslateHover } from "./features/translate-hover.js";
import {
	CENSOR_LOCAL_MAX,
	addLocalCensor,
	censorEditsInstance,
	censorLocal,
	censorLocalPaused,
	censorPlaceholderShown,
	clearLocalCensor,
	inGlobalFeed,
	isMessageCensored,
	learnCensorWords,
	loadLocalCensor,
	localCensorSorted,
	pingListGate,
	recensorEverything,
	removeLocalCensor,
	setCensorLocalPaused,
	syncCensorLocalRow,
	textIsCensored,
	wireCensorList,
} from "./features/censor-list.js";
import {
	dmInputbar,
	inputbar,
	mediaMenu,
	recordBar,
	startVoiceRecording,
	stopVoiceRecording,
	toggleMediaMenu,
	wireVoiceNotes,
} from "./features/voice-notes.js";
import { closeSettingsChecked, loadedProfileContent, profileEditLoadedPk, syncProfileEditVisibility, wireProfileEdit } from "./features/profile-edit.js";
import { noteReactedByMe, openNoteReactPicker, openReactPicker, reactOnNote, wireReactionPicker } from "./features/reaction-picker.js";
import { gamePlay, gameStart, ingestSideEvent, pollStart, pollVote, sudoStart, sudoTapCell, sudoTapDigit, wireGames } from "./features/games.js";
import { startMapTour } from "./features/map-tour.js";
import { watchStreamHost } from "./features/stream-host.js";
import {
	closeWallet,
	openWallet,
	openZap,
	payTarget,
	walletGate,
	walletMod,
	walletModLoaded,
	walletRaw,
	walletTokenCopy,
	wireWallet,
} from "./features/wallet.js";
import { justArrived, syncFeedLive, wireFeedLive } from "./features/feed-live.js";

// Handing each feature the app functions it calls. First, so nothing runs without them.
wireTranslate({ appendSystem, entryVisible, rerenderEntryEl, scheduleStick });
wireCensorList({ entryVisible, renderPingList, rerenderTerminal, updatePingPill });
wireVoiceNotes({ appendSystem, attachNoteMedia, currentSendTarget, uploadAndQueue, uploadFailText });
wireProfileEdit({ bustSelfProfile, closeSettings, uploadFailText });
wireReactionPicker({ dropHighlight, messageAuthorPubkey, noteById, noteReactions, pubkeyColor, pubkeyTint, renderNotes, sendReaction });
wireGames({
	appendSystem,
	avatarSrc,
	dismissEntry,
	faceAttrs,
	fetchProfile,
	handleHtml,
	isOwnEvent,
	profilesActive,
	pubkeyColor,
	pubkeyRgb,
	pushSystem,
	rerenderEntryEl,
	sendSide,
	sideTarget,
});
wireWallet({ authorNotesRelays, guildSend, recheckNoteZaps, transmit });
wireFeedLive({
	authorNotesRelays,
	currentThread: () => notesThread,
	currentView: () => authorNotesView,
	fetchFeedProfiles,
	noteReplyDead,
	notesScrollInFlight: () => notesScrollInFlight(),
	notesSearchActive,
	renderNotes,
});

// Bring the theme's JS half into line with what the page is ALREADY painted in.
//
// It is no longer racing anything: the boot script in index.html put the attribute on
// <html> before the stylesheet loaded, so the colours were right on the first frame.
// This settles the part a stylesheet cannot express - which band user names hash into,
// and the reserved "you" colour.
//
// The comment that used to sit here said a module script runs before first paint, so a
// saved theme could not flash. It does not: this module waits on nostr-tools over the
// network, and the theme was measured landing 259ms after the page had been painted in
// somebody else's colours.
initTheme();

// THE BUILD THIS PAGE WAS SERVED FROM.
//
// The short sha of the commit the server is running, substituted into the name gate's
// title attribute at request time (see sendIndex in server/index.mjs). It is already
// on screen as the build stamp; this reads the same value rather than fetching one, so
// what a reader can see in the corner of the gate is exactly what their messages
// carry and exactly what they accept from other people.
//
// "" when the server had no sha to stamp - a checkout without git, or a host that
// serves the file as-is. Every gate below treats that as "unknown" rather than as a
// version that matches nothing.
const BUILD = document.querySelector(".gateTitle[data-build]")?.dataset.build || "";

// --- keeping a picture that was never meant to last -----------------------------
// Pull the bytes back off a url from the host we used to run and re-upload them to
// our upload host (Blossom), so what lands in the gallery is a url that outlives the
// chat it came from. Same upload path everything else uses, so it needs no new
// plumbing and no server help - the file goes straight from this device to the host
// under a one-off signed header.
//
// Resolves to the permanent url, or null if anything went wrong - which, now that
// the old host is gone entirely, is the usual outcome: the bytes are not there to
// fetch. The caller says so rather than saving a url it hasn't confirmed.
async function rehostForGallery(url) {
	try {
		const res = await fetch(url, { cache: "no-store" });
		if (!res.ok) return null;
		const blob = await res.blob();
		if (!blob.size || blob.size > UPLOAD_MAX_BYTES) return null;
		// keep the extension so the hosted url still looks like an image to anything
		// that sniffs by name rather than content-type
		const name = (url.split("/").pop() || "image").split("?")[0] || "image";
		const hosted = await uploadToBlossom(new File([blob], name, { type: blob.type || "image/jpeg" }), identity);
		return hosted && hosted.url ? hosted.url : null;
	} catch {
		return null;
	}
}

// How long a chat line keeps trying in the outbox (nostr/outbox.js). Chat is now: a
// message that finally gets out a day later is no longer part of the conversation it
// was written into. Up here so every sender can read it, however early it runs.
const CHAT_OUTBOX_TTL_MS = 24 * 60 * 60 * 1000;

// Everybody this client could name right now, as pubkey -> the name it would draw
// for them. Three sources, because "who do I know" has three honest answers and no
// single one of them is enough: people who have SPOKEN where you can see them, the
// people you have THREADS with, and the people you have ADDED.
//
// Deliberately not the profile cache: that fills with strangers as a side effect of
// scrolling, so resolving names against it would let anybody who ever crossed your
// screen answer to a name they picked.
function knownPeople() {
	const pool = new Map();
	const put = (pk, who) => {
		if (!pk) return;
		const k = pk.toLowerCase();
		if (!pool.has(k) || (!pool.get(k) && who)) pool.set(k, who || "");
	};
	// most recent first, so the freshest name a person used is the one that sticks
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i];
		if (!e.system && e.pubkey) put(e.pubkey, e.who || "");
	}
	for (const conv of conversations.values()) put(conv.pubkey, conv.name || "");
	for (const f of FOLLOW.followsFrom(contactTags)) {
		put(f.pubkey, f.petname || profileCache.get(f.pubkey)?.name || "");
	}
	return pool;
}

// Resolve whatever somebody typed at a command to a person. Accepts every shape a
// user is ever DISPLAYED as - "@name", "name", "@name#tag", a bare "#tag" - plus
// the shapes they are ever COPIED as: an npub, an nprofile, a "nostr:" uri, or raw
// hex. Returns a pubkey, AMBIGUOUS, or null.
//
// The two halves matter for different reasons. A handle is what you can retype from
// something on your screen; a key is what you can paste from somewhere else.
function resolvePerson(raw) {
	const trimmed = String(raw || "").trim();
	if (!trimmed) return null;
	// a key is unambiguous by construction, so it settles the question before any
	// name matching gets a chance to be clever about it
	const byKey = pkHexFromKey(trimmed);
	if (byKey) return byKey;

	const s = trimmed.toLowerCase().replace(/^@/, "");
	const cut = s.lastIndexOf("#");
	const namePart = cut >= 0 ? s.slice(0, cut) : s;
	const tagPart = cut >= 0 ? s.slice(cut + 1) : "";
	const pool = knownPeople();

	// an explicit #tag is exact and settles it even with a name in front - the same
	// rule /unblock uses, so what you read is what you can type either place
	if (tagPart) return [...pool.keys()].find((pk) => pk.endsWith(tagPart)) || null;
	// a bare token shaped like a tag is tried as one first, then falls through to a
	// name match - so somebody actually called "beef" is still reachable by name
	if (/^[0-9a-f]{1,4}$/.test(namePart)) {
		const byTag = [...pool.keys()].find((pk) => pk.endsWith(namePart));
		if (byTag) return byTag;
	}
	const want = normalizeName(namePart);
	if (!want) return null;
	const hits = [...pool].filter(([, who]) => normalizeName(who) === want).map(([pk]) => pk);
	if (hits.length > 1) return AMBIGUOUS;
	return hits[0] || null;
}

// --- added users -----------------------------------------------------------------
// The people you have added, which is a nostr follow list (NIP-02, kind 3) and
// deliberately nothing of our own invention. Two things fall out of that for free:
// somebody who imports an nsec arrives with everyone they already follow, and
// anything they add here shows up on every other client they use.
//
// It also means the list belongs to the KEY, not to this browser - so a !rotate,
// which mints a brand new identity, starts empty. That is the honest behaviour:
// re-publishing an identical follow list under a fresh key would tie the two
// together for anyone watching, which is most of what rotating is for.
//
// Held here as the raw tag list rather than as a set of pubkeys, because an edit has
// to give back everything it was given - see nostr/follows.js. The set is derived.
const STORAGE_CONTACTS_KEY = "glub_contacts";
let contactTags = []; // our kind-3's tags, exactly as the relays gave them
let contactContent = ""; // ...and its content (a legacy relay blob for some clients)
let contactsUpdated = 0; // created_at of the list we hold
let contactsLoaded = false; // has a relay actually answered us?
let contactsSure = false; // ...and was it the full set of relays, not the background two? gates every write
const contactSet = new Set(); // derived: lowercased pubkeys, for the hot path

// Names we would recognise, and who they belong to. This is what makes an imposter
// detectable: not "is this name suspicious" but "do I know somebody by this name,
// and is this them". Built from every name an added user is known by, because a
// person you added as "frankie" on nostr may be "frankie" in chat too and either is
// the name you would recognise.
const knownNames = new Map(); // lowercased name -> Set of pubkeys we added with it

const isAdded = (pubkey) => !!pubkey && contactSet.has(String(pubkey).toLowerCase());

function loadCachedContacts() {
	// Cached per pubkey: the list is the key's, so a rotate must not inherit the old
	// identity's cache. Cache is a convenience only - it makes the list instant on
	// reload - and the relays remain the source of truth.
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_CONTACTS_KEY) || "null");
		if (!raw || typeof raw !== "object") return;
		if (String(raw.pk || "").toLowerCase() !== identity.pk.toLowerCase()) return;
		if (!Array.isArray(raw.tags)) return;
		contactTags = raw.tags;
		contactContent = typeof raw.content === "string" ? raw.content : "";
		contactsUpdated = Number(raw.updated) || 0;
		rebuildContacts();
	} catch {}
}

function saveCachedContacts() {
	try {
		localStorage.setItem(
			STORAGE_CONTACTS_KEY,
			JSON.stringify({ pk: identity.pk.toLowerCase(), tags: contactTags, content: contactContent, updated: contactsUpdated }),
		);
	} catch {} // quota/private mode: the session still works, it just re-fetches next time
}

// Recompute everything derived from the tag list. Cheap, and called whenever the
// list or a profile changes, so nothing downstream has to know how to stay in sync.
let followMediaSig = ""; // the follow list mediaTrusted last drew with (see rebuildContacts)
function rebuildContacts() {
	contactSet.clear();
	knownNames.clear();
	for (const f of FOLLOW.followsFrom(contactTags)) {
		contactSet.add(f.pubkey);
		// three names can point at one person, and any of them is a name you might
		// read on a line and think you recognise: what they call themselves on nostr,
		// what they call themselves in chat here, and what YOU called them when you
		// added them (a petname other clients let you set).
		for (const n of [profileCache.get(f.pubkey)?.name, chatNameFor(f.pubkey), f.petname]) {
			const key = normalizeName(n);
			if (!key) continue;
			if (!knownNames.has(key)) knownNames.set(key, new Set());
			knownNames.get(key).add(f.pubkey);
		}
	}	// ...and the web built on it. The graph is derived from this list, so this is the
	// one place that can keep the two in step - including the case that matters most,
	// a !rotate, which mints a new identity and must not inherit the old one's web.
	wotSetDirect([...contactSet], { pk: identity.pk.toLowerCase() });
	crawlWot();
	// whose pictures show unblurred follows this list (see mediaTrusted): when it
	// changes, rows already drawn for somebody you now follow redraw without the blur
	const sig = [...contactSet].sort().join(",");
	if (sig !== followMediaSig) {
		followMediaSig = sig;
		setTimeout(() => {
			try {
				rerenderTerminal();
			} catch {}
		}, 0);
	}
}

// --- crawling the second hop ------------------------------------------------------
//
// One relay round trip per follow, so it is paced rather than fired in a burst: a reader
// with two hundred follows would otherwise open two hundred subscriptions on the same
// pool the chat is running over, at the moment the client is least able to spare them.
//
// Nothing WAITS on this. The web is an optimisation applied to the filter, not a
// dependency of it - the first hop is already loaded from the contact list, so a reader
// whose crawl has not finished simply has a smaller web for a minute. Same posture the
// api gets at boot, and for the same reason.
//
// A LIST WE COULD NOT FETCH IS NOT AN EMPTY LIST, and the difference matters here more
// than anywhere else in this file: recording an unreachable relay's silence as "follows
// nobody" would cache that answer for a week and quietly shrink the reader's web with
// every failure. Only a fetch that actually reached a relay is adopted.
const WOT_CRAWL_GAP_MS = 900;
const WOT_SAVE_GAP_MS = 4000;
let wotCrawling = false;
let wotSaveTimer = null;

function scheduleWotSave() {
	if (wotSaveTimer) return;
	wotSaveTimer = setTimeout(() => {
		wotSaveTimer = null;
		saveWot();
	}, WOT_SAVE_GAP_MS);
}

async function crawlWot() {
	// Deliberately NOT gated on contactsLoaded. That flag means "a relay has answered
	// about OUR list", and the crawl does not need it: rebuildContacts feeds the graph
	// from the cached kind-3 too, and a cache is the reader's own list from the last time
	// they were online. Requiring a fresh answer would leave somebody who opens the app
	// on a bad connection with no web at all, which is exactly when a filter matters.
	// pending() is empty when there are no follows, so there is nothing to guard.
	if (wotCrawling) return;
	wotCrawling = true;
	try {
		for (const pk of wotPending()) {
			let res = null;
			try {
				res = await FOLLOW.fetchContactList(pk);
			} catch {
				res = null;
			}
			// see above: silence from a relay we never reached is not a follow list
			if (res && res.reachedRelays) {
				wotAdopt(pk, FOLLOW.followsFrom(res.tags).map((f) => f.pubkey));
				scheduleWotSave();
				// Rows already on screen were judged against the smaller web, and in a
				// filtered view that means people who should be heard are not. Repainted
				// on a timer rather than per list, so a long crawl is one repaint a few
				// seconds instead of one per round trip.
				scheduleWotRepaint();
			}
			await new Promise((r) => setTimeout(r, WOT_CRAWL_GAP_MS));
		}
	} finally {
		wotCrawling = false;
	}
}

let wotRepaintTimer = null;
function scheduleWotRepaint() {
	if (wotRepaintTimer) return;
	wotRepaintTimer = setTimeout(() => {
		wotRepaintTimer = null;
		// anchored: a reader scrolled into history should not be thrown to the bottom
		// because a follow list landed
		rerenderTerminal({ anchor: captureFilterAnchor() });
	}, 2500);
}

// What to say about a name on screen. Four answers:
//   "owner"    this instance's nip-05 registry lists this name against this key
//   "added"    somebody you added - show it, so a real friend is visible at a glance
//   "imposter" a name that belongs to somebody else, worn by a key that isn't theirs
//   ""         everybody else, which is nearly everybody
//
// "imposter" is the point of the whole feature, and its meaning is narrow on purpose:
// it does NOT say this person is malicious, only that the name is one that belongs to
// somebody else. Two people are genuinely called dave. So the mark is on the NAME, it
// never hides a message, and in the follow-list half adding the second dave too clears
// it - you have said you know which is which.
//
// TWO SOURCES, AND THE REGISTRY GOES FIRST.
//
// The follow-list rule can only speak about people the reader has already added, which
// is backwards for impersonation: the reader who has never met you is exactly the one
// who cannot tell. The registry (see nostr/nameclaim.js) speaks about everybody, to
// everybody, with no relationship required - so when it has an answer, that is the
// answer.
//
// It outranks `added` deliberately, and this is the case worth stating plainly: if you
// have favorited somebody who is wearing a registered name that is not theirs, they are
// crossed out, favorite or no favorite. The alternative is that following an
// impersonator early buys them immunity from the mark, which is the one thing an
// impersonator would most like to buy.
//
// A nip-05 from ANY OTHER domain is not consulted here at all, and that is not an
// oversight. "6ix@glub.chat" and "6ix@primal.net" are two domains vouching for two
// different keys and both are telling the truth; a reader looking at a chat line is not
// choosing between domains, they are asking whether this is the 6ix from here. Another
// domain's nip-05 still shows on the profile card, verified, exactly as before.
function nameVerdict(pubkey, name) {
	const pk = String(pubkey || "").toLowerCase();
	if (!pk) return "";
	// your own lines are never suspect, whatever you have called yourself
	if (pk === identity.pk.toLowerCase()) return "";
	// THE BOT FIRST, because it is the one name on this instance whose owner changes on
	// a timer and therefore cannot be in the nip-05 registry below: that maps one name
	// to one key, and this key is different every three quarters of an hour by design.
	// The roster answers the same question the registry does, from the same authority,
	// for the one account that rotates (see nostr/botkeys.js).
	//
	// An imposter here is normally dropped before it can be drawn at all - so what this
	// branch really covers is everything the drop does not: a line already in the buffer
	// when the roster arrived, and any surface that renders a name without going through
	// ingest.
	if (isBotKey(pk)) return "owner";
	if (isBotImposter(name, pk)) return "imposter";
	const registered = claimOwner(name);
	if (registered) return registered === pk ? "owner" : "imposter";
	if (contactSet.has(pk)) return "added";
	const owners = knownNames.get(normalizeName(name));
	return owners && owners.size && !owners.has(pk) ? "imposter" : "";
}

// --- who may wear a gated flair ---------------------------------------------------
//
// Some flairs are for glub.chat nip-05 holders only (see flairIsGated). The list of
// holders is one this client already has: the name registry it fetches for the
// impersonation mark IS the deployment's nip-05 file, cached in localStorage, refreshed
// on a slow timer and capped. So this asks nothing new of the server - no lookup per
// line, no lookup per sender, nothing on the network at all.
//
// claimNameOf answers the reverse direction of the same map: a key that holds a name
// here has one, and a key that does not has "". That is exactly the question.
function flairEligible(pubkey) {
	return !!claimNameOf(String(pubkey || "").toLowerCase());
}

// What a line ACTUALLY wears, given what its sender asked for.
//
// Two values are kept on an entry rather than one: `flairClaim` is what the sender
// stamped, `flair` is what we draw. Keeping the claim is what lets the answer be
// recomputed when the registry arrives - the cache is read at boot and refreshed on a
// timer, so on a first visit the first messages are judged before there is anything to
// judge with, and a patron whose flair was dropped for that reason has to be able to
// get it back without the message being re-sent.
//
// Fail OPEN or fail CLOSED? Closed, and it is the opposite of the choice the bot roster
// makes next door - deliberately, because the stakes are inverted. There, being wrong
// deletes a real message; here, being wrong shows a background effect to somebody who
// has not paid for it. So an unknown key gets no gated flair, and the cost of a cold
// cache is a few seconds of plain lines rather than a permanent hole in the gate.
function flairFor(pubkey, claimed) {
	const n = flairName(claimed);
	if (!n || !flairIsGated(n)) return n;
	return flairEligible(pubkey) ? n : "";
}

// The flair to stamp on our OWN outgoing events, which is not always the one stored.
//
// A flair we are not entitled to is left off the wire entirely rather than sent and
// quietly ignored by every reader: an event advertising something nobody will draw is
// a claim about ourselves that is not true, and it would also be the thing another
// client's gate has to catch. The stored preference is untouched - become a patron and
// it starts riding along again with nothing to set a second time.
function outgoingFlair() {
	return flairFor(identity.pk, getFlair());
}

// Read our list off the relays. Runs once at startup and again after an identity
// change, and is the ONLY thing that sets contactsLoaded - a write refuses to go out
// until a relay has told us what is already there.
let contactsLoading = null;
// `background` reads from the index relays only, which the chat pool never dials -
// see QUIET_CONTACT_RELAYS. Anything the user is actually waiting on passes it as
// false and gets the full set.
function loadContacts({ force = false, background = false } = {}) {
	if (contactsLoading && !force) return contactsLoading;
	const forPk = identity.pk.toLowerCase();
	contactsLoading = FOLLOW.fetchContactList(forPk, background ? { relays: FOLLOW.backgroundRelays() } : {})
		.then((res) => {
			// a rotate mid-flight: this answer is about somebody we no longer are
			if (identity.pk.toLowerCase() !== forPk) return;
			if (!res.reachedRelays) return; // nobody answered; keep the cache, stay unloaded
			contactsLoaded = true;
			if (!background) contactsSure = true;
			// An older answer than the cache means a relay is behind, not that we lost
			// follows - keep whichever is newer, exactly as a relay would.
			if (res.updated >= contactsUpdated) {
				contactTags = res.tags;
				contactContent = res.content;
				contactsUpdated = res.updated;
				saveCachedContacts();
			}
			rebuildContacts();
			refreshNameVerdicts();
		})
		.catch(() => {})
		.finally(() => {
			contactsLoading = null;
		});
	return contactsLoading;
}

// Add or remove one person and publish the result.
//
// The guard is the whole function. kind 3 replaces, so writing a list we assembled
// without knowing the real one would delete every follow it didn't happen to
// contain - on all of that person's clients, permanently. If no relay has told us
// what is there, we do not write. A failed add is a nuisance; a silent wipe is not
// recoverable.
async function setAdded(pubkey, add) {
	const pk = String(pubkey || "").toLowerCase();
	if (!FOLLOW.isPubkey(pk)) return { ok: false, reason: "badkey" };
	if (pk === identity.pk.toLowerCase()) return { ok: false, reason: "self" };

	if (!contactsSure) {
		await loadContacts({ force: true });
		if (!contactsSure) {
			// Said HERE rather than at the button, because it is a fact about the
			// system and not about the tap: any caller that gets refused deserves to
			// know why, and silence would read as the click not registering.
			appendSystem(t("added.unreachable"));
			return { ok: false, reason: "unreachable" };
		}
	}
	if (FOLLOW.isFollowing(contactTags, pk) === add) return { ok: true, accepted: 0, unchanged: true };

	const next = add ? FOLLOW.withFollow(contactTags, pk) : FOLLOW.withoutFollow(contactTags, pk);
	const ev = makeContactsEvent({ tags: next, content: contactContent, sk: identity.sk, pk: identity.pk });

	// Local state moves first so the card and every drawn row answer immediately;
	// the relays are slow and this is not a question they get a vote on. A rejected
	// publish is reported, not rolled back - the event is signed and may still land.
	contactTags = next;
	contactsUpdated = ev.created_at;
	saveCachedContacts();
	rebuildContacts();
	refreshNameVerdicts();

	const { accepted } = await FOLLOW.publishContactList(ev);
	// held and re-sent until relays confirm it; only the newest list counts
	outbox.enqueue(ev, profileRelayUrls(), { sentNow: accepted > 0, tag: "follows", supersede: true });
	return { ok: true, accepted };
}

// The class a rendered name wears, and the tooltip that explains it. One helper for
// every surface that prints a handle - chat rows, the channel roster, the dm list,
// the profile card - because a mark that appears in some of them and not others is
// worse than no mark: the surface where it is missing is the one that gets trusted.
// Returns ` class="..." title="..."` ready to splice, or "" for nearly everybody.
function nameAttrs(pubkey, name) {
	// Only the strike-through now, and only for an imposter. The glyph that used to
	// ride here has moved out - see verdictMark.
	const v = nameVerdict(pubkey, name);
	if (v !== "imposter") return "";
	return ` class="nameImposter" title="${escapeHtml(verdictTitle(v, name))}"`;
}

// What a mark SAYS, given what it is. Shared by the strike-through and the glyph so the
// two cannot tell a reader different stories about the same name.
//
// "imposter" has two sources and they are not the same sentence. "you favorited someone
// else called dave" is a statement about the reader's own list, and printing it over a
// registry verdict would be a small lie to somebody who has never favorited anyone -
// worse, it would send them looking through a list that has nothing to do with it.
function verdictTitle(verdict, name) {
	const shown = clipText(String(name || ""), 24);
	// The bot gets its own two sentences, and they come first for the same reason its
	// verdict does. The registry wording - "registered to this key" - states the one
	// thing that is NOT true of an account whose key rotates by design, and a tooltip
	// teaching a reader that rule is teaching them something the next rotation breaks.
	if (isBotName(name)) return t(verdict === "owner" ? "added.bot_hint" : "added.bot_taken_hint", { name: shown });
	if (verdict === "owner") return t("added.registered_hint", { name: shown });
	if (verdict === "added") return t("added.is_added");
	return claimOwner(name)
		? t("added.registered_taken_hint", { name: shown })
		: t("added.imposter_hint", { name: shown });
}

// The verdict itself: a tick for somebody you added, a cross for a name worn by a
// key that is not theirs, nothing for everybody else.
//
// The SAME two characters the profile card's nip-05 and lightning rows use, from the
// same constants - because they say the same thing ("this claim checks out" / "it
// does not") and a reader who has learned one has learned the other. It was a bullet
// and a different cross before, which was a third vocabulary for an idea the app had
// already settled twice.
//
// Rendered as markup rather than a css ::after so both marks come from CLAIM_TICK
// and CLAIM_CROSS and cannot drift apart from the card's.
function verdictMark(pubkey, name) {
	const v = nameVerdict(pubkey, name);
	if (!v) return "";
	const ok = v === "added" || v === "owner";
	// Three verdicts, two glyphs, and that is on purpose. "registered here" and "one of
	// yours" are both reasons to relax and the tick says so; the tooltip is where they
	// differ, because a reader who wants to know WHY has asked for it and a reader who
	// does not should not have to learn a third symbol.
	return ` <span class="nameMark" data-state="${ok ? "ok" : "bad"}" title="${escapeHtml(verdictTitle(v, name))}">${ok ? CLAIM_TICK : CLAIM_CROSS}</span>`;
}

// Everything that draws a name has to be told when the answer changed - which is on
// a list edit, on the list arriving from the relays, and when a profile resolves and
// finally tells us what one of these people is called.
function refreshNameVerdicts() {
	updateAddedButtons();
	for (const entry of entries) {
		if (entry.system || !entry.el) continue;
		const verdict = nameVerdict(entry.pubkey, entry.who);
		// The registry decides two things about a line, not one: whether the name is
		// somebody else's, and whether a gated flair may be worn. Both are answered from
		// the same map, so both are re-answered here - a patron whose flair was dropped
		// because the cache had not loaded yet gets it back on the read that fixes it,
		// rather than on their next message.
		const flair = flairFor(entry.pubkey, entry.flairClaim || "");
		// `|| ""` because an entry has no verdict until the first pass: without it the
		// first call after the list loads redraws every row in the buffer to tell each
		// of them nothing changed.
		if ((entry.verdict || "") === verdict && (entry.flair || "") === flair) continue;
		entry.verdict = verdict;
		// A flair is a CSS class and a set of custom properties on the row element, so
		// changing it is not something rerenderEntryEl does on its own - see the branch
		// in it that reads entry.flair.
		entry.flair = flair;
		rerenderEntryEl(entry);
	}
	if (usersGate?.classList.contains("show")) renderUsers(currentUsers.talking, currentUsers.present);
	if (dmListGate?.classList.contains("show")) renderDmList();
	if (addedGate?.classList.contains("show")) renderAddedList();
}
let liveUploads = 0; // uploads in flight to a stream's room (see trackLiveUpload, appendSystem)
// which LEAVE page was opened from the menu, so its [EXIT] can reopen the menu. Cleared
// by every close, so a page closed some other way (the map picking a channel, a /dm
// opening a conversation) and later reopened from elsewhere doesn't drag the menu back.
let notesThread = null; // { rootId, geo, rootPubkey, relay } while a note thread is open; see openNoteThread
let notesSheetTitle = ""; // the place's notes title, put back on the way out of a thread
let menuReturn = null;

let focusedUserCount = 0;
let allRelays = []; // [{ url, lat, lon }], populated after the CSV fetch resolves
// ...and the same list before any blocklist was applied. Kept because a block is
// reversible: unblocking has to be able to put a relay back, and the filtered list no
// longer knows it existed. See applyRelayBlocks.
let allRelaysFull = [];
let unreadCount = 0; // messages arrived while scrolled up, shown in the banner

const nameGate = document.getElementById("nameGate");
const menuList = document.getElementById("menuList");
const settingsGate = document.getElementById("settingsGate");
const assistToggle = document.getElementById("assistToggle");
const assistGate = document.getElementById("assistGate");
const assistUseServer = document.getElementById("assistUseServer");
const assistUseRelays = document.getElementById("assistUseRelays");
const relayLimitRow = document.getElementById("relayLimitRow");
const assistIntro = document.getElementById("assistIntro");
const relayLimitInput = document.getElementById("relayLimitInput");
const relayLimitDown = document.getElementById("relayLimitDown");
const relayLimitUp = document.getElementById("relayLimitUp");
const relayLimitAuto = document.getElementById("relayLimitAuto");
const translateGo = document.getElementById("translateGo");
const translateClose = document.getElementById("translateClose");
const assistNow = document.getElementById("assistNow");
const assistClose = document.getElementById("assistClose");
const assistRow = document.getElementById("assistRow");
const assistCategory = document.getElementById("assistCategory");
const profilesToggle = document.getElementById("profilesToggle");
const langSelect = document.getElementById("langSelect");
const themeSelect = document.getElementById("themeSelect");
const panicBtn = document.getElementById("panicBtn");
const retroToggle = document.getElementById("retroToggle");
const themeSoundRow = document.getElementById("themeSoundRow");
const themeSoundToggle = document.getElementById("themeSoundToggle");
const wotLabelsToggle = document.getElementById("wotLabelsToggle");
const splashToggle = document.getElementById("splashToggle");
const desktopRow = document.getElementById("desktopRow");
const desktopToggle = document.getElementById("desktopToggle");
const fontSelect = document.getElementById("fontSelect");
const flairFxToggle = document.getElementById("flairFxToggle");
const flairPickRow = document.getElementById("flairPickRow");
const flairSelect = document.getElementById("flairSelect");
const flairPreview = document.getElementById("flairPreview");
const formatInput = document.getElementById("formatInput");
const formatPreview = document.getElementById("formatPreview");
const formatHelp = document.getElementById("formatHelp");
const formatClear = document.getElementById("formatClear");
const clientToggle = document.getElementById("clientToggle");
const localToggle = document.getElementById("localToggle");
const localRow = document.getElementById("localRow");
const geoToggle = document.getElementById("geoToggle");
const homeChannelToggle = document.getElementById("homeChannelToggle");
const homeChannelRow = document.getElementById("homeChannelRow");
const blurToggle = document.getElementById("blurToggle");
const scanToggle = document.getElementById("scanToggle");
const censorToggle = document.getElementById("censorToggle");
const presenceToggle = document.getElementById("presenceToggle");
const devToggle = document.getElementById("devToggle");
const wlPillToggle = document.getElementById("wlPillToggle");
const powSelect = document.getElementById("powSelect");
const geoFilterSelect = document.getElementById("geoFilterSelect");
const profilesRow = document.getElementById("profilesRow");
const nsecInput = document.getElementById("nsecInput");
const patronBarrier = document.getElementById("patronBarrier");
const patronSection = document.getElementById("patronSection");
const patronName = document.getElementById("patronName");
const patronDomain = document.getElementById("patronDomain");
const patronSave = document.getElementById("patronSave");
const patronStatus = document.getElementById("patronStatus");
const rotateSuffix = document.getElementById("rotateSuffix");
const rotateBtn = document.getElementById("rotateBtn");
const rotateStatus = document.getElementById("rotateStatus");
const rotateWrap = document.querySelector(".idRotateWrap");
const revealNsecBtn = document.getElementById("revealNsecBtn");
const copyNsecBtn = document.getElementById("copyNsecBtn");
const pasteNsecBtn = document.getElementById("pasteNsecBtn");
const nsecStatus = document.getElementById("nsecStatus");
const settingsClose = document.getElementById("settingsClose");
const nameGateClose = document.getElementById("nameGateClose");
const usersGate = document.getElementById("usersGate");
const usersTitle = document.getElementById("usersTitle");
const usersLocation = document.getElementById("usersLocation");
const usersList = document.getElementById("usersList");
const usersNotes = document.getElementById("usersNotes");
const guildGate = document.getElementById("guildGate");
const guildForm = document.getElementById("guildForm");
const guildNameInput = document.getElementById("guildName");
const guildPassInput = document.getElementById("guildPass");
const guildEnter = document.getElementById("guildEnter");
const guildAdd = document.getElementById("guildAdd");
const guildWarn = document.getElementById("guildWarn");
const guildListEl = document.getElementById("guildList");
const guildClose = document.getElementById("guildClose");
const usersClose = document.getElementById("usersClose");
const mapClose = document.getElementById("mapClose");
const mapCanvas = document.getElementById("mapCanvas");
const mapFeed = document.getElementById("mapFeed");
const mapHint = document.getElementById("mapHint");
const mapSel = document.getElementById("mapSel");
const mapSelGeo = document.getElementById("mapSelGeo");
const mapSelCount = document.getElementById("mapSelCount");
const mapSelSize = document.getElementById("mapSelSize");
const mapSelGo = document.getElementById("mapSelGo");
const mapSelNotes = document.getElementById("mapSelNotes"); // beside it, when both layers are on
const mapZoomOut = document.getElementById("mapZoomOut");
const mapZoomIn = document.getElementById("mapZoomIn");
const mapClock = document.getElementById("mapClock");
const notesGate = document.getElementById("notesGate");
const feedModeBtn = document.getElementById("feedMode");
const notesPanel = document.getElementById("notesPanel");
const notesTitle = document.getElementById("notesTitle");
const notesClose = document.getElementById("notesClose");
const notesBack = document.getElementById("notesBack");
const quietBar = document.getElementById("quietBar");
const quietBarToggle = document.getElementById("quietBarToggle");
const quietBarLabel = document.getElementById("quietBarLabel");
const quietBarGeos = document.getElementById("quietBarGeos");
const notesMenu = document.getElementById("notesMenu");
const notesList = document.getElementById("notesList");
const notesInput = document.getElementById("notesInput");
const notesExpiry = document.getElementById("notesExpiry");
const notesReplyBanner = document.getElementById("notesReplyBanner");
const notesReplyBannerText = document.getElementById("notesReplyBannerText");
const notesReplyBannerCancel = document.getElementById("notesReplyBannerCancel");
const notesPost = document.getElementById("notesPost");
const notesAttach = document.getElementById("notesAttach");
const notesAnyFile = document.getElementById("notesAnyFile");
const notesFile = document.getElementById("notesFile");
const notesMediaMenu = document.getElementById("notesMediaMenu");
const notesVideoFile = document.getElementById("notesVideoFile");
const notesAudioFile = document.getElementById("notesAudioFile");
const notesArea = document.getElementById("notesArea");
const geotagGate = document.getElementById("geotagGate");
const geotagClose = document.getElementById("geotagClose");
const geotagStatus = document.getElementById("geotagStatus");
const geotagPreview = document.getElementById("geotagPreview");
const geotagFacts = document.getElementById("geotagFacts");
const geotagScopes = document.getElementById("geotagScopes");
const geotagInput = document.getElementById("geotagInput");
const geotagHint = document.getElementById("geotagHint");
const geotagFile = document.getElementById("geotagFile");
const geotagPick = document.getElementById("geotagPick");
const geotagPost = document.getElementById("geotagPost");
const notesUploadHint = document.getElementById("notesUploadHint");
const notesMediaStrip = document.getElementById("notesMediaStrip");
const profileGate = document.getElementById("profileGate");
const profileCard = document.getElementById("profileCard");
const profileBanner = document.getElementById("profileBanner");
const profileAvatar = document.getElementById("profileAvatar");
const profileName = document.getElementById("profileName");
const profileIdent = document.getElementById("profileIdent");
const profileAbout = document.getElementById("profileAbout");
const profileNotes = document.getElementById("profileNotes");
const profileDm = document.getElementById("profileDm");
const profileAdded = document.getElementById("profileAdded");
const profileFeed = document.getElementById("profileFeed");
const profileAdd = document.getElementById("profileAdd");
const profileRemove = document.getElementById("profileRemove");
const profileBlock = document.getElementById("profileBlock");
const profileWhitelist = document.getElementById("profileWhitelist");
const profileWhitelistAdmin = document.getElementById("profileWhitelistAdmin");
const addedGate = document.getElementById("addedGate");
const addedTitle = document.getElementById("addedTitle");
const addedList = document.getElementById("addedList");
const addedClose = document.getElementById("addedClose");
const profileNpub = document.getElementById("profileNpub");
const profileNpubKey = document.getElementById("profileNpubKey");
const profileNpubHint = document.getElementById("profileNpubHint");
const profileClose = document.getElementById("profileClose");
const profileBack = document.getElementById("profileBack");
const channelsView = document.getElementById("channelsView");
const channelsList = document.getElementById("channelsList");
const channelsMenuBtn = document.getElementById("channelsMenuBtn");
const channelsJoin = document.getElementById("channelsJoin");
const channelsJoinInput = document.getElementById("channelsJoinInput");
const brandEl = document.getElementById("brand");
const statusEl = document.getElementById("status");
const chatInput = document.getElementById("chatInput");
const sendBtn = document.getElementById("sendBtn");
const mediaBtn = document.getElementById("mediaBtn");
const mediaFile = document.getElementById("mediaFile");
const videoFile = document.getElementById("videoFile");
const audioFile = document.getElementById("audioFile");
const mediaAnyFile = document.getElementById("mediaAnyFile");
const recStop = document.getElementById("recStop");
const recCancel = document.getElementById("recCancel");
const newMessagesBar = document.getElementById("newMessagesBar");
const historyHint = document.getElementById("historyHint");
const suggestBox = document.getElementById("suggestBox");
const dmPill = document.getElementById("dmPill");
const pingPill = document.getElementById("pingPill");
const wlPill = document.getElementById("wlPill");
const wotFlash = document.getElementById("wotFlash");
const pingList = document.getElementById("pingList");
const pingListClose = document.getElementById("pingListClose");
const reactorsGate = document.getElementById("reactorsGate");
const reactorsList = document.getElementById("reactorsList");
const reactorsClose = document.getElementById("reactorsClose");
const actionGate = document.getElementById("actionGate");

// --- fitting a row of popup buttons -----------------------------------------------
//
// Several pairs share a row - profile and json, whitelist and blacklist - and on a
// phone two full labels side by side can be wider than half the card each. So once
// the popup is on screen, every button that shares its row and OVERFLOWS takes the
// short form of its label: "blacklist npub" -> "blacklist". Measured, not assumed: a wide screen, a short translation, or a row
// whose partner is hidden keeps the full words. Each button starts from its full
// label every time, so a popup reopened somewhere roomier gets them back.
const ACTION_SHORT = {
	"actions.block": "actions.block_short",
	"actions.whitelist_add": "actions.whitelist_add_short",
	"actions.whitelist_remove": "actions.whitelist_remove_short",
};

function fitActionLabels() {
	for (const row of actionGate.querySelectorAll(".actionRow")) {
		const shown = [...row.querySelectorAll(".actionBtn")].filter((b) => !b.hidden);
		for (const btn of shown) {
			const key = btn.dataset.labelKey || btn.getAttribute("data-i18n");
			const short = ACTION_SHORT[key];
			if (!short) continue;
			const mark = btn.dataset.labelMark || "";
			btn.textContent = t(key) + mark;
			if (shown.length > 1 && btn.scrollWidth > btn.clientWidth + 1) btn.textContent = t(short) + mark;
		}
	}
}

// every way the popup opens ends in adding "show"; fit once it has a layout to measure
new MutationObserver(() => {
	if (actionGate.classList.contains("show")) requestAnimationFrame(fitActionLabels);
}).observe(actionGate, { attributes: true, attributeFilter: ["class"] });
const actionTitle = document.getElementById("actionTitle");
const actionPreview = document.getElementById("actionPreview");
const actionJoinGeo = document.getElementById("actionJoinGeo");
const actionNavigate = document.getElementById("actionNavigate");
const actionReply = document.getElementById("actionReply");
const actionReact = document.getElementById("actionReact");
const actionTranslate = document.getElementById("actionTranslate");
const actionCopy = document.getElementById("actionCopy");
const actionWhitelist = document.getElementById("actionWhitelist");
const actionWhitelistAdmin = document.getElementById("actionWhitelistAdmin");
const actionHide = document.getElementById("actionHide");
const actionHug = document.getElementById("actionHug");
const actionSlap = document.getElementById("actionSlap");
const actionBlock = document.getElementById("actionBlock");
const actionDisconnectRelay = document.getElementById("actionDisconnectRelay");
const actionRelay = document.getElementById("actionRelay");
const actionRelayRow = document.getElementById("actionRelayRow");

// The translate button is a toggle, and which way it points is worth seeing before
// reading: "untranslate" undoes something, so it wears the same red outline as block
// and the other undo-shaped actions. Set in one place because three separate callers
// were already setting the label, and a fourth thing to remember at each of them is
// how a label and its colour end up disagreeing.
function setTranslateAction(showsUndo) {
	actionTranslate.textContent = t(showsUndo ? "actions.untranslate" : "actions.translate");
	actionTranslate.classList.toggle("danger", !!showsUndo);
}
const actionDelete = document.getElementById("actionDelete");
const actionEdit = document.getElementById("actionEdit");
const editBanner = document.getElementById("editBanner");
const editBannerText = document.getElementById("editBannerText");
const editBannerCancel = document.getElementById("editBannerCancel");
const actionSaveMedia = document.getElementById("actionSaveMedia");
const actionProfile = document.getElementById("actionProfile");
const actionJson = document.getElementById("actionJson");
const actionZap = document.getElementById("actionZap");
const actionRebroadcast = document.getElementById("actionRebroadcast");
const liveGate = document.getElementById("liveGate");
const liveClose = document.getElementById("liveClose");
const liveStatus = document.getElementById("liveStatus");
const liveList = document.getElementById("liveList");
const liveMode = document.getElementById("liveMode");
const liveDetail = document.getElementById("liveDetail");
const liveBack = document.getElementById("liveBack");
const liveStage = document.getElementById("liveStage");
const liveMeta = document.getElementById("liveMeta");
const livePlayerBox = document.getElementById("livePlayerBox");
const livePreview = document.getElementById("livePreview");
const liveLinks = document.getElementById("liveLinks");
const liveChatPane = document.getElementById("liveChatPane");
const liveChatList = document.getElementById("liveChatList");
const liveChatForm = document.getElementById("liveChatForm");
const liveChatInput = document.getElementById("liveChatInput");
const liveReplyBanner = document.getElementById("liveReplyBanner");
const liveReplyBannerText = document.getElementById("liveReplyBannerText");
const liveReplyCancel = document.getElementById("liveReplyCancel");
const liveBanner = document.getElementById("liveBanner");
const topbarEl = document.getElementById("topbar");
const liveBannerOpen = document.getElementById("liveBannerOpen");
const liveBannerState = document.getElementById("liveBannerState");
const liveBannerTrack = document.getElementById("liveBannerTrack");
const liveBannerText = document.getElementById("liveBannerText");
const liveBannerStop = document.getElementById("liveBannerStop");
const galleryClose = document.getElementById("galleryClose");
const gamesGate = document.getElementById("gamesGate");
const gamesList = document.getElementById("gamesList");
const gamesClose = document.getElementById("gamesClose");
const actionClose = document.getElementById("actionClose");
const replyBanner = document.getElementById("replyBanner");
const replyBannerToggle = document.getElementById("replyBannerToggle");
const replyBannerText = document.getElementById("replyBannerText");
const replyBannerPing = document.getElementById("replyBannerPing");
const replyBannerCancel = document.getElementById("replyBannerCancel");
const dmListGate = document.getElementById("dmListGate");
const dmListClose = document.getElementById("dmListClose");
const dmList = document.getElementById("dmList");
const dmGate = document.getElementById("dmGate");
const dmPeerName = document.getElementById("dmPeerName");
const dmClose = document.getElementById("dmClose");
const dmThread = document.getElementById("dmThread");
const dmReplyBanner = document.getElementById("dmReplyBanner");
const dmReplyBannerText = document.getElementById("dmReplyBannerText");
const dmReplyBannerCancel = document.getElementById("dmReplyBannerCancel");
const dmInput = document.getElementById("dmInput");
const dmMediaBtn = document.getElementById("dmMediaBtn");
const liveMediaBtn = document.getElementById("liveMediaBtn");
const dmSendBtn = document.getElementById("dmSendBtn");

// pick the locale and fill the static markup before anything renders. en is the
// only bundled language today, so this is english; it's wired so adding a locale
// file is a drop-in. (no callbacks registered yet, so this only does the dom
// fill - dynamic views are re-rendered via onLocaleChange, registered below.)
// Non-english dictionaries load lazily, so init waits on this (briefly) before the
// boot lines - otherwise they'd print in english a beat before the language lands.
const localeReady = setLocale(detectLocale());

// SERVER ASSIST IS FOR WHITELISTED KEYS ONLY.
//
// OPEN TO EVERYBODY. It was whitelisted for a while - after the incident, on the
// reasoning that an api serving and accepting traffic for the open net is a thing an
// attacker can point a script at, and a list changes who can reach it without changing
// that assessment. That gate is gone: assist is a plain optimisation the instance offers
// to whoever loads the page, on by default, and any reader can switch it off.
//
// The defences that made the gate look necessary are still here and are the ones doing
// the work: the verify budget and per-relay fairness in api/aggregator.mjs, the fault
// guard, WAL on the store, and the per-IP buckets on every route. Those bound what a
// script can cost. A whitelist only bounded who could try.
//
// assistAvailable() is kept rather than inlined to `true`. Two questions were being held
// apart here - "will this instance serve you" and "do you want it" - and although the
// first now always answers yes, the shape is what keeps the settings toggle honest if a
// reason to gate it ever comes back. Folding them into one boolean is what would make
// that switch lie.
function assistAvailable() {
	return true;
}

// "translating..." - or, while a model downloads the first time, how far along it is
function translatingLabel(pct) {
	return Number.isFinite(pct) ? t("translate.downloading", { pct }) : t("translate.working");
}

function profilesActive() {
	return getProfilesEnabled();
}
const GEO_FIX_TTL_MS = 5 * 60_000; // older than this and we don't know where you are

let geoFix = null; // { lat, lon, at }
let geoWatchId = null;

// A watch rather than repeated one-shot reads: it's the api built for "keep me
// current", the browser gets to batch it against whatever else is asking, and it
// stops costing anything the moment the setting goes off.
function startGeoWatch() {
	if (geoWatchId !== null || !navigator.geolocation) return;
	geoWatchId = navigator.geolocation.watchPosition(
		(pos) => {
			geoFix = { lat: pos.coords.latitude, lon: pos.coords.longitude, at: Date.now() };
		},
		() => {
			// permission pulled, or the device can't get a lock: forget where we thought
			// we were rather than going on asserting it
			geoFix = null;
		},
		{ enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 },
	);
}

function stopGeoWatch() {
	if (geoWatchId === null) return;
	navigator.geolocation.clearWatch(geoWatchId);
	geoWatchId = null;
	geoFix = null;
}

// are we, right now, standing inside `geo`? False for a word channel, which isn't a
// place you can be in, and false whenever the fix is missing or stale.
function standingIn(geo) {
	if (!geo || !geoFix || Date.now() - geoFix.at > GEO_FIX_TTL_MS) return false;
	const target = String(geo).toLowerCase();
	try {
		geohashCell(target); // throws on anything that isn't a decodable location
	} catch {
		return false;
	}
	return encodeGeohash(geoFix.lat, geoFix.lon, target.length) === target;
}

// whether outgoing chat/presence for `geo` carry the teleport tag. Teleport is the
// honest default for a web client and stays the answer whenever we can't show
// otherwise - no fix, a stale one, or a channel that is not a location.
function outgoingTeleport(geo) {
	if (getLocationServicesEnabled()) return !standingIn(geo);
	return !getLocalTagEnabled();
}

// What the whitelist is doing to THIS view right now. Three answers, from a two-position
// switch and one setting:
//
//   "on"      the people you trust, and nobody else
//   "off"     everything, filtered by nothing
//   "invert"  ONLY the people you do not
//
// Three positions on one switch, and all three belong to everybody. Invert was gated
// behind developer mode for a while, on the theory that "show me the ones I have not
// decided about" is a curator's question - but it is the question anybody asks when they
// want to find somebody new, which is the same reason the global feed is unfiltered by
// default. Gating it made the feature harder to discover than it was to explain.
//
// A guild is always "off", and not because a guild is trusted - because the filter has
// never applied there and saying otherwise would be a lie on screen. A guild is a closed
// room whose members all hold the password; entryVisible exempts its messages outright,
// so a switch offering to filter one would be wired to nothing.
// DOES THE CURRENT WoT POSITION ADMIT THIS MESSAGE? One predicate, because two things
// ask it and they must never disagree: entryVisible, which decides what is drawn, and
// censorHeldByChannel, which counts what the censor took out of what WOULD have been
// drawn. A digest built on its own copy of this rule reports a different population from
// the one on screen, which is the bug this was extracted to make impossible.
function wotAdmits(entry, mode = whitelistViewMode()) {
	if (mode === "off") return true;
	// closed rooms already: everyone in a guild has the password, and a dm is somebody
	// you are already talking to
	if (entry.guild || entry.dm) return true;
	// The bot counts as listed in BOTH directions, and that is the point of reading it
	// here rather than as a separate escape: in "on" it is heard without being on
	// anybody's list, and in "invert" it is not one of the strangers you are looking for.
	// See botkeys.js for why recognition is deliberately the lenient answer.
	const listed = isWhitelisted(entry.pubkey) || isKnownBotKey(entry.pubkey);
	// Your own lines are exempt in ON, or a channel goes silent the moment you speak in
	// it - and NOT exempt in INV, which is the same reasoning pointing the other way:
	// that view is "everybody I have not decided about", and you are not somebody you
	// have to decide about.
	const mine = !!entry.mine;
	if (mode === "on") return mine || listed;
	return !mine && !listed;
}

// IS THERE ANYBODY ON THE LIST AT ALL?
//
// Local allows, your favorites and the instance's seeded list - the three sources
// isWhitelisted can answer "yes" from. Denials do not count: a reader whose only entries
// are people they threw off has admitted nobody.
//
// Favorites are counted through wotStats rather than by asking isFavorited about keys
// one at a time - it is a predicate, and there is no list to walk it over.
function whitelistIsEmpty() {
	if (localAllowCount() > 0) return false;
	// THE SEEDED LIST COUNTS. This rule was written while the instance's list seeded
	// nobody, so it only knew about local allows and follows - and with seeding back, a
	// new reader with an empty local list but a live server list would have had the WL
	// pill hidden and the filter forced off, i.e. the seed switched off by the very rule
	// meant to catch an EMPTY list. Deliberately serverCount rather than a local-denial
	// adjustment: somebody who has denied every seeded key has an empty effective list,
	// but that takes deliberate work, and the filter showing nothing in that case is
	// what they asked for.
	if (serverCount() > 0) return false;
	const w = wotStats();
	return w.direct === 0 && w.extended === 0;
}

// WHAT THE WHITELIST IS DOING TO THIS VIEW - and the one place that decides, which is
// why the empty case is enforced here rather than at the call sites.
//
// An empty list forces "off", whatever the stored position says. "on" over an empty list
// is a room that shows you your own messages and nothing else: not a filtered channel, a
// broken one, and the reader has no way to tell those apart because the thing that would
// explain it is the emptiness they cannot see. It bit hardest on arrival, since a focused
// channel defaults to "on".
//
// "invert" is forced too, though it is harmless there - everything is somebody you have
// not decided about, so the view is already unfiltered. Forcing both keeps one rule
// instead of two, and keeps the pill's state and the feed's contents from disagreeing.
//
// The stored position is NOT rewritten. A reader who turned this on has said something,
// and they will mean it again the moment they whitelist somebody; quietly flipping their
// setting to cover for an empty list would lose that. This suspends the filter, it does
// not change anybody's mind.
function whitelistViewMode() {
	if (focusedGuild) return "off";
	if (whitelistIsEmpty()) return "off";
	return inGlobalFeed() ? wlFilterGlobal : wlFilterFocused;
}
function setDesktopEnabled(on) {
	try {
		localStorage.setItem(STORAGE_DESKTOP_KEY, on ? "true" : "false");
	} catch {}
}
let desk = null; // created once the panels it arranges are wired (see THE DESKTOP)
let notices = null; // the desktop's corner cards (js/ui/notices.js); used only while desk.on
let deskPlace = "chat"; // "chat" | "dm" | "live": the conversation last touched (desktop only)
const DESK_MAP_FPS = 20; // the globe's idle spin, when it is a tile that is always open

// Going to a channel from somewhere else. On a phone everything in front of the chat
// has to go; on a desktop nothing is in front of it, so the map and the feed stay.
function clearForChat() {
	closeChannelNotes();
	closeUsers();
	if (!desk?.on) closeMap();
}
// the notes sheet, unless it is showing a feed or a person beside the chat
function closeChannelNotes() {
	if (desk?.on && authorNotesView) return;
	closeNotes();
}

const STORAGE_RETRO_KEY = "glub_retro";

// off by default: the CRT layer is a preference, not the house style, and the plain
// terminal is what most people should meet first. Opt in from settings.
function getRetroEnabled() {
	return localStorage.getItem(STORAGE_RETRO_KEY) === "true";
}

function setRetroEnabled(on) {
	localStorage.setItem(STORAGE_RETRO_KEY, on ? "true" : "false");
}

// The map is always dressed, whatever the setting says. It is the one screen that
// IS the aesthetic - a glowing wireframe globe over a scanline field - and without
// the CRT layer it reads as a plain canvas with the effect missing rather than as a
// cleaner version of itself. So "is the map open" is a second way to be retro.
//
// Forced through the same single class rather than a map-only stylesheet: every
// retro rule is written against `.retro` (and several against `html:not(.retro)`),
// so flipping the one switch keeps both directions honest and leaves nothing to
// duplicate. The stored preference is untouched, so the toggle still shows what
// the reader actually chose and the rest of the app obeys it on exit.
function retroActive() {
	return getRetroEnabled() || mapIsFront();
}

// The map wears the CRT layer because the globe IS that aesthetic - but only while
// the map is what you are looking at.
//
// It does not close when you tap a note on it: the sheet opens over the top and the
// map keeps running underneath, so [EXIT] drops you back onto it. Which meant
// "mapGate is open" stayed true, and the scanlines and vignette carried straight
// through onto a notes panel that had not asked for them - an ordinary ui surface
// wearing an effect the reader had switched off.
//
// So the question is whether the map is the FRONT-most thing, not whether it exists.
// Anything opened over it is ordinary ui and gets the ordinary look. Written against
// every gate rather than naming the notes one, because the same is true of the
// geotag window, a profile card opened from a note, and whatever gets built next.
function mapIsFront() {
	// a tile beside the chat is not the front of anything, and the CRT layer covers the
	// whole window
	if (document.documentElement.classList.contains("desk")) return false;
	if (!mapGate.classList.contains("show")) return false;
	for (const g of document.querySelectorAll(".gate.show")) if (g !== mapGate) return false;
	return true;
}

function syncRetro() {
	document.documentElement.classList.toggle("retro", retroActive());
}
syncRetro(); // apply before first paint, alongside the theme

// ...and again whenever anything opens or closes over the map, since that is what
// mapIsFront reads. Watching the gates rather than calling syncRetro from each of
// their open/close paths: there are a dozen of those and they are not the sort of
// thing anyone remembers to update, so the one place that cares subscribes instead.
// Cheap - a class toggle on <html>, and gates change class rarely - and it cannot
// loop, since the class it sets is on the root and not on any gate.
{
	const watchGates = () => {
		const obs = new MutationObserver(syncRetro);
		for (const g of document.querySelectorAll(".gate")) obs.observe(g, { attributes: true, attributeFilter: ["class"] });
	};
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchGates);
	else watchGates();
}

function stepTextScale(dir) {
	const i = TEXT_SCALES.indexOf(getTextScale());
	const next = TEXT_SCALES[Math.min(TEXT_SCALES.length - 1, Math.max(0, i + dir))];
	if (next === 1) localStorage.removeItem(STORAGE_TEXT_SCALE_KEY);
	else localStorage.setItem(STORAGE_TEXT_SCALE_KEY, String(next));
	syncTextScale();
	// the feed is sized in text: keep the reader at the bottom if that is where they were
	scheduleStick();
}

// --- guilds (password-gated encrypted group chat) ----------------------------
// A guild is a frequency derived from (name, password) - see nostr/guild.js for the
// derivation and its security properties. Here we only hold the joined list, the
// currently-tuned guild, and the wiring between its relay client and the normal
// message pipeline: a decrypted guild message becomes an ordinary entry, so colors,
// mentions, "&"-formatting and flair all work inside a guild for free.
//
// Joining stores the DERIVED KEY rather than the password, so a reload doesn't
// re-prompt. Same trust model as the nsec already in localStorage - a device that
// can read one can read the other - and /guild forget removes it.
const STORAGE_GUILDS_KEY = "glub_guilds";

let joinedGuilds = loadGuilds();

function loadGuilds() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_GUILDS_KEY) || "[]");
		if (!Array.isArray(raw)) return [];
		return raw.map(deserializeGuild).filter(Boolean).slice(0, 50);
	} catch {
		return [];
	}
}

function saveGuilds() {
	try {
		localStorage.setItem(STORAGE_GUILDS_KEY, JSON.stringify(joinedGuilds.map(serializeGuild)));
	} catch {}
}

// --- line flair (/flair) -----------------------------------------------------
// A preset ambient effect for your whole message row (see flair.js), carried as the
// `flair` field of the `glub` tag. Independent of /format: that owns text color/style,
// this owns motion around the line, and they compose. Persisted like /format.
const STORAGE_FLAIR_KEY = "glub_flair";

function getFlair() {
	try {
		const stored = localStorage.getItem(STORAGE_FLAIR_KEY) || "";
		const n = flairName(stored);
		// canonicalize a renamed flair in place, so the stored value matches what's
		// actually on screen. The alias itself has to stay regardless - peers on older
		// builds keep sending the old name - but there's no reason OUR copy stays stale.
		if (n && n !== stored) setFlair(n);
		return n;
	} catch {
		return "";
	}
}

function setFlair(v) {
	try {
		if (v) localStorage.setItem(STORAGE_FLAIR_KEY, v);
		else localStorage.removeItem(STORAGE_FLAIR_KEY);
	} catch {}
}

// a live preview chip for one flair: the ambient effect plays on the chip itself,
// and its label is rendered as an "&g" run so the flair's WILDCARD palette shows at
// the same time - one chip, both halves of the look. The gradient needs no wiring
// here: .fmtRainbow inside a .flair-* element is already retuned by the cascade.
// A line rendered exactly as YOUR line renders: the template, and the flair around
// it. The two used to be shown separately - /format previewed a bare .msg and /flair
// previewed a colored word - so somebody running both saw neither of the things
// they would actually get, and a preview that lies is worse than no preview.
//
// `flair` defaults to whatever is set, which is what makes it honest; a caller can
// pass one to preview a flair they have not chosen yet.
//
// The color comes from the same place a real line's does - pubkeyColor on your own
// key, which is the reserved self color until profiles are active and your per-key
// color after. Without it the preview inherited the terminal's foreground green,
// so anybody whose identity color was anything else was being shown a line in a
// color they will never send in. It sits on .msg exactly as the renderer puts it
// there, so a template that colors a run still overrides it and one that doesn't
// still falls back to it.
function formatPreviewHtml(tpl, { flair = outgoingFlair() } = {}) {
	const color = pubkeyColor(identity.pk || "");
	const inner =
		`<span class="msg" style="color:${color}">` +
		renderFormatLine(tpl || "{name}{tag}: {msg}", {
			name: escapeHtml(clipText(name || "anon", MAX_NAME_LEN)),
			tag: formatTagHtml(ownSuffix),
			msg: escapeHtml(t("format.sample")),
		}) +
		`</span>`;
	if (!flair) return inner;
	// A real line is three layers, so a preview of one has to be three layers.
	//
	// The fx layer, or a flair whose whole character is its particles previews as a
	// flat wash - see flairChipHtml, which learned this first.
	const fx = flairHasFx(flair) ? `<span class="flairFx" aria-hidden="true">${flairFxInner(flair)}</span>` : "";
	// ...and the persistent overlay: the CRT glass neon, matrix and sonar are read
	// THROUGH. This was the one layer the preview left out, so the three flairs whose
	// look most depends on it were the three it described least - the chip beside it
	// had the glass and the line did not. Same order as messageHtml: body, fx, then
	// the glass over both.
	const over = flairOverlayInner(flair);
	return `<span class="${flairClass(flair)} fmtPreviewLine">${inner}${fx}${over}</span>`;
}

function flairChipHtml(f, label) {
	// flairs whose particles live in the fx layer (fire's embers, rain's drops) need
	// that layer in the preview too - a chip without it shows the ambient wash and
	// none of the motion the flair is actually about. Flairs whose fx is a one-shot
	// (stars, lightning) return "" and get no layer, since their ambient look is
	// entirely in the pseudo-elements already.
	const fx = flairFxInner(f);
	return (
		`<span class="${flairClass(f)} flairChip">` +
		`<span class="fmtRainbow">${escapeHtml(label)}</span>` +
		(fx ? `<span class="flairFx" aria-hidden="true">${fx}</span>` : "") +
		flairOverlayInner(f) +
		`</span>`
	);
}

// the difficulty we mine OUTBOUND events to: the interop baseline (POW_DIFFICULTY),
// but never below your own view filter. Raising your filter raises your send floor
// too, so your messages keep clearing the same bar you're requiring of everyone
// else - otherwise a strict filter would silently hide your own sends from peers
// filtering at that level, since you'd still be mining at the baseline.
function outgoingPow() {
	return Math.max(POW_DIFFICULTY, getPowFilter());
}
const CLIENT_FRESH_MS = 5 * 60_000; // re-check a cached profile at most this often, in the background

// fetch + cache a pubkey's profile via the api. stale-while-revalidate: a cached
// entry is handed back instantly, but once it ages past CLIENT_FRESH_MS the next
// call kicks a background refresh so profile edits surface without a session
// reload. concurrent calls share one request.
function fetchProfile(pubkey, { force = false } = {}) {
	if (!profilesActive()) return Promise.resolve(null);
	if (!force && profileCache.has(pubkey)) {
		const age = Date.now() - (profileFetchedAt.get(pubkey) || 0);
		if (age >= CLIENT_FRESH_MS && !profileInflight.has(pubkey)) revalidateProfile(pubkey);
		return Promise.resolve(profileCache.get(pubkey));
	}
	if (profileInflight.has(pubkey)) return profileInflight.get(pubkey);
	return revalidateProfile(pubkey, { force });
}

// (re)fetch a profile from the api and update the cache; if it changed under us,
// repaint every surface showing it. shared across concurrent callers. force skips
// the api's own 20-minute cache too - used when you open your own profile card,
// since that's the moment you're most likely checking a fresh edit landed.
function revalidateProfile(pubkey, { force = false } = {}) {
	const promise = (async () => {
		try {
			const profile = !apiAvailable ? await profileFromRelays(pubkey) : force ? await profileFromApi(pubkey, true) : await profileFromApiSoon(pubkey);
			// a transient failure keeps whatever we already had rather than wiping it,
			// and leaves the entry stale so a later call retries
			if (profile === undefined) {
				askProfileAgain(pubkey);
				return profileCache.has(pubkey) ? profileCache.get(pubkey) : null;
			}
			const changed = profileChanged(profileCache.get(pubkey), profile);
			profileCache.set(pubkey, profile);
			profileFetchedAt.set(pubkey, Date.now());
			keepProfiles();
			// A resolved profile can be the moment we learn what somebody we added is
			// CALLED - and until we know that, nobody wearing their name looks wrong.
			// So the name index is rebuilt here, and only when it was one of ours.
			if (changed && isAdded(pubkey)) {
				rebuildContacts();
				refreshNameVerdicts();
			}
			if (changed) repaintProfile(pubkey);
			return profile;
		} catch {
			return profileCache.has(pubkey) ? profileCache.get(pubkey) : null;
		} finally {
			profileInflight.delete(pubkey);
		}
	})();
	profileInflight.set(pubkey, promise);
	return promise;
}

// Nobody could say who this is just now (relays busy, a server that has only just
// started). Whoever asked has drawn "anon" and will not ask again, so once more by
// itself, after the server's own wait, and the name is drawn where it is missing.
const PROFILE_AGAIN_MS = 16_000;
const profileAskedAgain = new Set();
function askProfileAgain(pubkey) {
	if (profileAskedAgain.has(pubkey) || profileCache.has(pubkey)) return;
	profileAskedAgain.add(pubkey);
	setTimeout(async () => {
		if (profileCache.has(pubkey) || !(await fetchProfile(pubkey))) return;
		repaintProfile(pubkey);
		if (notesGate.classList.contains("show")) renderNotesSoon();
	}, PROFILE_AGAIN_MS);
}

// a profile changed under us (via background revalidation) - repaint the surfaces
// that show it: chat lines by this author, the users list if open, and the
// profile card if it's currently showing this pubkey.
function repaintProfile(pubkey) {
	for (const entry of entries) {
		if (!entry.system && entry.pubkey === pubkey && entry.el) rerenderEntryEl(entry);
	}
	if (usersGate.classList.contains("show")) openUsers();
	if (openProfilePubkey === pubkey && profileGate.classList.contains("show")) openProfileCard(pubkey);
	// ...and anywhere this person is MENTIONED, which is not the same set: an inline
	// nostr:npub draws their name inside somebody else's message, and without this it
	// would stay a truncated npub for the rest of the session even once the profile
	// carrying the name had landed.
	repaintMention(pubkey);
}

// The settings row's status: ON only while assist is actually carrying this tab - the
// stream open and live events coming from it - and OFF otherwise, which includes the
// toggle being on with the api down or not yet answering (the tab reads relays then).
const assistStatus = document.getElementById("assistStatus");
function syncAssistStatus() {
	if (!assistStatus) return;
	// open is not enough: a stream through a proxy can stay "open" with nothing behind
	// it, so it must also have been heard from inside the watchdog's window (the api's
	// heartbeat lands every 25s)
	const on =
		liveSource === "assist" && !!eventSource && eventSource.readyState === 1 && Date.now() - streamLastHeard < STREAM_SILENT_MS;
	assistStatus.classList.toggle("on", on);
	assistStatus.textContent = `(${t(on ? "settings.assist_status_on" : "settings.assist_status_off")})`;
}
setInterval(syncAssistStatus, 2000);
let eventSource = null; // the SSE connection while in assist mode
let assistFallbackTimer = null;
let barrierShown = false; // "beginning of chat" marker rendered once per session
let clearedBefore = 0; // /clear cutoff (epoch secs): entries older than this are filtered from view

// The same text with its "> @user: quote" opening removed, or unchanged if it has
// none. For the one place that draws the quote some OTHER way and would otherwise
// print it twice - a note reply, which carries both the wire prefix and a NIP-10 tag
// the parent card is built from.
//
// Reuses parseReplyMessage rather than slicing at the first blank line: the format has
// exactly one definition, and a second one here would be a thing to keep in step.
function stripReplyQuote(text) {
	const parsed = parseReplyMessage(text);
	return parsed ? parsed.body : String(text || "");
}

// turns URLs and inline #geohash tokens in already-escaped text into clickable
// elements. URLs first, then #geohashes; the geohash match requires the # to
// follow whitespace/start so it won't grab a URL's #fragment or a name#tag.
// `cardFor` (optional) turns a url into a preview card that takes the url's PLACE
// in the text, rather than the card being appended after the whole message. A
// caption followed by its own card reads as one item; eight captions followed by
// eight cards reads as two lists you have to pair up yourself.
//
// Returning "" means "no card" and the plain link is drawn instead - which is the
// load-bearing half. A card is best-effort (it needs assist, a reachable site, and
// og tags), so a url may only be hidden once something is actually standing in its
// place. Otherwise a failed unfurl would silently delete the link.
function linkify(safe, cardFor, quoteFor) {
	// Nostr references are spliced out FIRST and their runs linkified separately,
	// rather than replaced afterwards on the finished html. Doing it the other way
	// round means the npub inside "https://njump.me/npub1..." gets matched inside the
	// <a href> this function just emitted, and the anchor comes apart. Splitting on
	// the raw (escaped) text means a reference is only ever found in text nobody has
	// turned into markup yet.
	//
	// Safe to scan the ESCAPED string: bech32 is [a-z0-9] and "nostr:" has nothing
	// escapable in it, so no offset here can have been moved by escapeHtml.
	const refs = findRefs(safe);
	if (!refs.length) return linkifyPlain(safe, cardFor);
	let out = "";
	let i = 0;
	for (const r of refs) {
		if (r.start > i) out += linkifyPlain(safe.slice(i, r.start), cardFor);
		out += refHtml(r.ref, quoteFor);
		i = r.end;
	}
	if (i < safe.length) out += linkifyPlain(safe.slice(i), cardFor);
	return out;
}

function linkifyPlain(safe, cardFor) {
	let html = safe.replace(/\bhttps?:\/\/[^\s<]+/gi, (url) => {
		// `safe` is escaped, so "?a=1&b=2" arrives as "&amp;". Everything downstream -
		// the preview cache, the api lookup - is keyed by the url the message really
		// carried, so hand THAT to the resolver.
		const raw = unescapeHtml(url);
		const card = cardFor ? cardFor(raw) : "";
		if (card) return card;
		return `<a class="inlineLink" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;
	});
	// "#9q5" or "#bitcoin": a channel's name (a geohash or a named channel, up to 12
	// of a-z0-9) carries data-geo, which chat opens as that channel. Anything longer or
	// wider - "#bitcoinmining", "#foo_bar", "#東京" - can only be a hashtag: it gets the
	// same look without data-geo, so in chat it is inert and in a feed it opens the
	// hashtag's feed (see the notes list's click handler).
	html = html.replace(/(^|[\s([{"'])#([\p{L}\p{N}_]{1,64})(?![\p{L}\p{N}_])/gu, (m, prefix, word) =>
		/^[a-z0-9]{1,12}$/i.test(word)
			? `${prefix}<span class="inlineGeo" data-geo="${word.toLowerCase()}">#${word}</span>`
			: `${prefix}<span class="inlineGeo inlineTag">#${word}</span>`,
	);
	return html;
}

// --- inline nostr references (NIP-27) ------------------------------------------
//
// Until now these rendered as what they literally are: sixty-odd characters of
// bech32 in the middle of a sentence. The decoder was already here - identity.js
// uses it to accept a pasted npub - so what was missing was only the rendering.
//
// A reference is a mention or a quote and nothing else (see nostr/refs.js). A
// mention becomes the person's name, tappable to their card. A quote becomes the
// note itself, drawn inline.
function refHtml(ref, quoteFor) {
	if (ref.type === "profile") return mentionHtml(ref);
	if (ref.type === "event") {
		// A quote needs somewhere to be fetched to and a key to cache under, which is
		// what the resolver carries. Without one - an emote, a reply quote, a
		// translation - it stays a chip rather than pretending to be a card that will
		// never fill in.
		const card = quoteFor ? quoteFor(ref) : "";
		if (card) return card;
		return refChipHtml(t("refs.note"));
	}
	// naddr: labelled, not resolved. Previewing one means knowing what its kind is
	// supposed to look like, and there is no honest generic answer - see refs.js.
	return refChipHtml(t("refs.address"));
}

function refChipHtml(label) {
	return `<span class="inlineRef">${escapeHtml(label)}</span>`;
}

// The mention itself. Their name if we know it, a short npub if we do not - never
// "@anon", which is a real name somebody could be using and tells you nothing about
// which key this is.
function mentionHtml(ref) {
	const pk = ref.pubkey;
	// kicked off from here so it happens exactly where a mention is actually drawn,
	// and dedups internally - being called on every repaint costs nothing
	ensureMentionProfile(pk);
	const known = knownMentionName(pk);
	const npub = pkToNpub(pk);
	const label = known || `${npub.slice(0, 10)}...`;
	return (
		`<span class="inlineMention" data-mention="${escapeHtml(pk)}" title="${escapeHtml(npub)}">` +
		`@${escapeHtml(clipText(label, 24))}</span>`
	);
}

const mentionAsked = new Set();
function ensureMentionProfile(pk) {
	if (!profilesActive() || mentionAsked.has(pk) || profileCache.has(pk)) return;
	mentionAsked.add(pk);
	fetchProfile(pk).then((p) => {
		if (p?.name) repaintMention(pk);
	});
}

// --- quoted notes ---------------------------------------------------------------
//
// Same three-part shape the link cards use, for the same reason: drawing a message
// must never wait on the network. Render from cache, kick the fetch off separately,
// repaint whatever is showing it when it lands.
// id -> a note, or one of the two markers below. The distinction matters on screen:
// "we are still looking" and "we looked and it is not out there" are different things
// to tell a reader, and both used to be null and both drew the same bare "note" chip.
const QUOTE_PENDING = "pending";
const QUOTE_MISSING = "missing";
const quotedNotes = new Map();
const MAX_QUOTE_CARDS = 2; // per message; a paste of ten nevents is a link dump, not a quote

// `hints` is the note's own relay hints by id (its `e` and `q` tags - see
// eventRelayHints). A "nostr:nevent1..." pasted into a body frequently carries no
// hints of its own while the q tag beside it names exactly where the thing lives, and
// looking only at the nevent threw that away.
function quoteResolver(hints) {
	let drawn = 0;
	const done = new Set();
	return (ref) => {
		if (drawn >= MAX_QUOTE_CARDS) return "";
		if (done.has(ref.id)) return ""; // the same note twice gets one card
		ensureQuotedNote(ref, hints);
		const state = quotedNotes.get(ref.id);
		if (state === QUOTE_MISSING) return refChipHtml(t("refs.note_missing"));
		if (!state || state === QUOTE_PENDING) return ""; // still looking: the plain chip stands in
		done.add(ref.id);
		drawn++;
		return quoteCardHtml(state);
	};
}

async function ensureQuotedNote(ref, hints) {
	if (quotedNotes.has(ref.id)) return;
	quotedNotes.set(ref.id, QUOTE_PENDING); // claim it, so a screenful of the same quote asks once
	// the nevent's own relay hints first, then whatever the quoting note's tags said
	// about the same id - whoever wrote it knew where it lived - then the wide-reach
	// set any author lookup would use
	const tagged = (hints && hints.get?.(ref.id)) || [];
	const relays = [...new Set([...ref.relays, ...tagged, ...authorNotesRelays()])].slice(0, AUTHOR_NOTES_RELAYS);
	let note = null;
	try {
		note = await fetchEventById(ref.id, { relays, selfPubkey: identity.pk });
	} catch {
		note = null;
	}
	if (!note) {
		// Nothing found is a real answer and stays cached - retrying on every repaint
		// would hammer relays for a note that has been deleted or never existed. It is
		// recorded as MISSING rather than left pending so the chip can say so.
		quotedNotes.set(ref.id, QUOTE_MISSING);
		repaintQuote(ref.id);
		return;
	}
	quotedNotes.set(ref.id, note);
	repaintQuote(ref.id);
	// The author's name usually is not in hand yet - the whole point of a quote is
	// that it came from somewhere you were not looking - so the card draws once with
	// whatever it has and again when the name lands. Without the second repaint a
	// quote stayed captioned "someone" for the rest of the session even though the
	// profile carrying the name had arrived seconds later.
	if (profilesActive() && !profileCache.has(note.pubkey)) {
		fetchProfile(note.pubkey).then((pr) => {
			if (pr?.name) repaintQuote(ref.id);
		});
	}
}

function quoteCardHtml(note) {
	const who = knownMentionName(note.pubkey) || note.name || t("profile.someone");
	const color = pubkeyColor(note.pubkey);
	// The body only. A quote card is a glimpse of what was said, not a second notes
	// list - so media, link cards and further nested quotes are left to the note's own
	// row, and this stays one clipped paragraph that cannot grow taller than the
	// message quoting it.
	//
	// But it goes through the SAME linkify every other body does. It used to use
	// linkifyPlain, which knows about urls and #geohashes and nothing else, so a
	// "nostr:npub1..." inside a quoted note stayed sixty characters of bech32 in the
	// middle of a sentence - the exact thing the ref rendering exists to prevent, and
	// visible in any quoted note that names somebody.
	//
	// The two resolvers are deliberately NOT passed, and that is what keeps the card a
	// glimpse: with no cardFor a url stays a link rather than growing a preview, and
	// with no quoteFor a nested event reference stays a chip rather than opening a
	// second card inside this one. Mentions resolve either way, because mentionHtml
	// asks for the profile itself and repaints when the name lands.
	const media = extractImageUrls(note.content).concat(Object.values(splitPlayableUrls(note.content)).flat());
	let body = clipQuoteBody(stripShownMedia(note.content, media), QUOTE_BODY_LEN);
	// a photo note carries its picture in an imeta tag and may have no text at all;
	// an empty card would read as a broken one
	if (!body.trim() && (note.media || []).length) body = t("notes.photo_only");
	return (
		`<span class="quoteCard" data-quote="${escapeHtml(note.id)}">` +
		`<span class="quoteHead" data-mention="${escapeHtml(note.pubkey)}">` +
		`<span class="quoteWho" style="color:${color}">@${escapeHtml(clipText(who, 22))}</span>` +
		`<span class="quoteTime">${escapeHtml(formatAgo(note.createdAt))}</span>` +
		`</span>` +
		`<span class="quoteBody">${linkify(escapeHtml(body))}</span>` +
		`</span>`
	);
}

const QUOTE_BODY_LEN = 220;
// What a rendered reference is worth against that budget. A "nostr:nprofile1..." is
// 120-odd characters on the wire and about ten on screen once it is somebody's name,
// so charging it its wire length is charging for text nobody will ever see.
const QUOTE_REF_COST = 14;

// Clip a quote body without cutting a nostr reference in half.
//
// The card used to clip the raw text at QUOTE_BODY_LEN and render afterwards, which
// fails twice over on a note that names people: two nprofiles are 240 characters of
// bech32, so the budget was gone before the sentence started, and whichever reference
// the cut landed inside could no longer be decoded - so it stayed on screen as the raw
// string it was, which is exactly what a clipped card looked like.
//
// So the budget is spent in DISPLAY terms: prose costs what it is, a reference costs
// what it will render as, and the cut never falls inside one - a reference is either
// wholly kept or the clip stops in front of it.
function clipQuoteBody(text, max) {
	const refs = findRefs(text);
	if (!refs.length) return clipWithEllipsis(text, max);
	let budget = max;
	let out = "";
	let i = 0;
	for (const r of refs) {
		const run = text.slice(i, r.start);
		if (run.length >= budget) return out + clipWithEllipsis(run, budget);
		out += run;
		budget -= run.length;
		if (budget < QUOTE_REF_COST) return out + "...";
		out += text.slice(r.start, r.end);
		budget -= QUOTE_REF_COST;
		i = r.end;
	}
	return out + clipWithEllipsis(text.slice(i), budget);
}

// A landed quote (or a resolved mention name) has to reach wherever it is currently
// drawn - the feed, a notes sheet, a DM thread - exactly like a link preview does.
function repaintRefs(match) {
	for (const e of entries) {
		if (e.el && !e.system && match(e.text || "")) rerenderEntryEl(e);
	}
	if (activeDmPubkey && dmGate.classList.contains("show")) renderDmThread();
	renderNotesSoon();
}

function repaintQuote(id) {
	repaintRefs((text) => text.includes(id) || findRefs(text).some((r) => r.ref.id === id));
}

// Somebody's name landing has to reach two different shapes: a mention that names
// them directly, and a quote card CAPTIONED with them - where the text carries only
// an event id and says nothing about who wrote it, so the link between the two is the
// resolved note rather than anything in the message.
function repaintMention(pk) {
	repaintRefs((text) =>
		findRefs(text).some((r) => r.ref.pubkey === pk || (r.ref.type === "event" && quotedNotes.get(r.ref.id)?.pubkey === pk))
	);
}

// Tapping a mention opens the card of the person it names - not the action popup for
// whoever wrote the message it appears in, and not a DM. A mention is a pointer at
// somebody, and "who is this" is the question it raises.
function openMentionedProfile(pk) {
	const pubkey = String(pk || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(pubkey)) return;
	if (!profilesActive()) {
		appendSystemRich(t("system.profile_needs_profiles"), SYSTEM_TTL_LONG_MS);
		return;
	}
	navPush(); // a mention inside a note is a step along the trail; one in chat is not
	openProfileCard(pubkey);
}

// message body html: like linkify(escapeHtml(text)), but any payment token is
// spliced out and rendered as a chip. plain runs still get the usual url/geo
// linkification; the raw token is preserved verbatim in data-invoice for copy.
// --- in-chat UI buttons ("{{map}}" and friends) -------------------------------
// Typed placeholders that render as a tap-to-open button for one of the client's
// less-discoverable windows - so answering "how do I open the map?" can be a
// button rather than a paragraph. Double braces because they're vanishingly rare
// in real prose, and the registry below is a strict whitelist: an unrecognized
// "{{...}}" is left as literal text, so a pasted code snippet is never mangled.
// Native bitchat clients just see the placeholder as written, which reads fine.
const UI_CHIPS = {
	map: { label: "uichip.map", run: () => openMap() },
	"map:live": { label: "uichip.map_live", run: () => openMap({ need: "live" }) },
	"map:notes": { label: "uichip.map_notes", run: () => openMap({ need: "notes" }) },
	// the map's own dropdown (layers + display toggles) - the least discoverable
	// corner of the ui, so it gets its own button
	"map:menu": { label: "uichip.map_menu", run: () => { openMap(); toggleMapMenu(true); } },
	users: { label: "uichip.users", run: () => (notesEnabledGeo() ? openUsers() : appendSystem(t("system.needs_channel"))) },
	notes: { label: "uichip.notes", run: () => (notesEnabledGeo() ? openNotes() : appendSystem(t("system.needs_channel"))) },
	settings: { label: "uichip.settings", run: () => openSettings() },
	guilds: { label: "uichip.guilds", run: () => openGuildGate() },
	dms: { label: "uichip.dms", run: () => openDmList() },
};
const UI_CHIP_RE = /\{\{([a-z]+(?::[a-z]+)?)\}\}/g;
const UI_CHIP_MAX = 4; // cap per message, so a chip spam wall isn't a thing

// every renderable token in a message body - payment blobs and ui buttons - as
// one position-sorted, non-overlapping list, so richBody can splice in a single
// pass regardless of which kinds are present.
function bodyTokens(text) {
	const toks = paymentTokens(text).map((tk) => ({ ...tk, type: "pay" }));
	UI_CHIP_RE.lastIndex = 0;
	let m;
	let n = 0;
	while (n < UI_CHIP_MAX && (m = UI_CHIP_RE.exec(text))) {
		if (!Object.prototype.hasOwnProperty.call(UI_CHIPS, m[1])) continue; // unknown -> stays literal
		toks.push({ start: m.index, end: m.index + m[0].length, type: "ui", name: m[1] });
		n++;
	}
	toks.sort((a, b) => a.start - b.start || b.end - a.end);
	const out = [];
	let lastEnd = 0;
	for (const tk of toks) {
		if (tk.start < lastEnd) continue; // overlaps an earlier token
		out.push(tk);
		lastEnd = tk.end;
	}
	return out;
}

function uiChipHtml(tk) {
	return (
		`<button type="button" class="uiChip" data-ui-open="${escapeHtml(tk.name)}">` +
		`<span class="payChipIcon" aria-hidden="true">&#9656;</span>` +
		`<span class="payChipLabel">${escapeHtml(t(UI_CHIPS[tk.name].label))}</span>` +
		`</button>`
	);
}

function richBody(text, cardFor, quoteFor) {
	const toks = bodyTokens(text);
	if (!toks.length) return linkify(escapeHtml(text), cardFor, quoteFor);
	let html = "";
	let i = 0;
	for (const tk of toks) {
		if (tk.start > i) html += linkify(escapeHtml(text.slice(i, tk.start)), cardFor, quoteFor);
		html += tk.type === "ui" ? uiChipHtml(tk) : payChipHtml(tk);
		i = tk.end;
	}
	if (i < text.length) html += linkify(escapeHtml(text.slice(i)), cardFor, quoteFor);
	return html;
}

// The gate cannot fire until there are enough doorways to notice, and by then
// the first several have already been drawn. Left alone that is a handful of free
// lines at the start of every flood - and, once the pools drain on the idle timer,
// another handful for the next one.
//
// So the moment it engages, the lines it would have stopped come back off the feed and
// into the digest that now stands for them. This is the same move the broadcast-spam
// sweep already makes when a cluster crosses its threshold, for the same reason: the
// decision is only knowable in hindsight, and a rule that applies only going forward
// pays out the whole ramp to whoever triggers it.
function sweepDoorways() {
	// Collected first, folded into the digest after. noteQuietMessage pushes a system
	// row, which inserts into `entries` and can trim it - doing that from inside a walk
	// of the same array skips rows and, when the trim fires, drops ones it never
	// looked at.
	const swept = [];
	const staleBefore = Math.floor(Date.now() / 1000) - STALE_MSG_SEC;
	for (const e of entries) {
		if (e.system || e.guild || e.mine || e.hushed) continue;
		// the same rule the arrival path applies, or this would re-hush the very rows it
		// deliberately let through
		if (e.ts < staleBefore) continue;
		if (!e.geo || e.geo === "?" || isEstablishedChannel(e.geo)) continue;
		e.hushed = true;
		e.quiet = true;
		swept.push(e);
	}
	for (const e of swept) {
		if (e.el) {
			unobserveLine(e.el);
			e.el.remove();
			e.el = null;
		}
	}
	for (const e of swept) noteQuietMessage(e.geo, e.text || "");
}

// The whole gate, in one line: are the doorways outnumbering the conversations?
//
// Not "is this channel new" - new is fine, and stays fine right up until new is most
// of what there is. That threshold is what makes this safe to leave on: on any normal
// day it never fires, and there is nothing for a sender to do differently to avoid it,
// because it is not about them. It is about the ratio of the room.
let floodEngaged = false;
function freshChannelFlood() {
	const on = floodRuleOn(channelPools());
	// only on the EDGE: the sweep walks the whole buffer, and doing that per message
	// during a flood is the flood winning by another route
	if (on && !floodEngaged) {
		floodEngaged = true;
		sweepDoorways();
	} else if (!on) {
		floodEngaged = false;
	}
	return on;
}

setInterval(() => {
	// rec.last is event time now, so this drops a channel whose newest message is older
	// than the window rather than one we merely have not heard about lately
	const floor = Math.floor(Date.now() / 1000) - CHANNEL_IDLE_SEC;
	for (const [geo, rec] of channelLife) if (rec.last < floor) channelLife.delete(geo);
	poolCache.at = 0;
}, 60_000);

// --- the noise meter, and channels mode ---------------------------------------------
//
// The global feed copes with a busy network by holding lines back (a channel's share,
// the doorway sampler) and saying so at the foot. Past a point that stops being a feed
// with some noise in it and becomes a stream of "+N"s and a digest that never closes -
// so past that point the global view stops showing lines at all and shows the ROOMS
// instead: what is active, how many people are in each, how recently. You pick one.
//
// Measured as EXPOSURE, not as a count. Every held line adds one to a meter that drains
// with a half-life, so traffic that starts and stops still accumulates - an attacker
// cannot slip under it by flooding in bursts. Two ways in:
//   - sustained: 100+ held lines a minute for 2 minutes straight;
//   - accumulated: the meter past 300, however it got there.
// One way out: the meter back under 30, and kept there for a cooldown that
// DOUBLES each time the mode re-triggers within the hour (5, 10, 20, 40... capped at
// 2h). A real surge clears in minutes; a stop-start flood only makes the list stickier.
//
// Global feed only. A focused channel, a guild and DMs never change.
//
// THE API DECIDES, when there is one. It hears every channel, so its verdict is the
// one that counts: written into the html this page arrived in (data-feed-mode, plus
// the rows in #feedSeed) and pushed down the assist stream as a "feedmode" event. The
// meter here runs the same code (js/feedmode.js) over this tab's own view and only
// decides when no fresh verdict is coming in - server assist off, or the api down.
// Whenever a verdict does arrive the local meter is set to it, so a fallback that
// takes over carries on from where the server was, cooldown included.
const localNoise = createNoiseMeter();
const channelActivity = createChannelActivity();
let noiseTick = null;
let channelsMode = false; // what the page is showing: the verdict in force
// opened by hand (/channels) rather than by the verdict. Lasts until [EXIT] or a row
// is tapped - and while it is the reason the page is up, [EXIT] closes it
let channelsManual = false;
// /global: the feed itself, even while the verdict says channels. Lasts until /channels,
// or until this flood ends (the next one puts the page up again)
let feedForced = false;
// PAUSED: the flood verdict does not put the page up on its own. Everything else runs -
// the meter, the api's verdict, its dropped channels - and /channels still opens the
// page by hand. Flip back to false to let a flood take over the global view again.
const FLOOD_PAGE_PAUSED = false;
let serverFeed = null; // { mode, rows, at } - the api's last word
const SERVER_FEED_FRESH_MS = 90_000; // it repeats once a minute even when nothing changes
const SERVER_ROWS_USABLE_MS = 10 * 60_000; // ...and its rows stand in for ours this long

function serverFeedLive() {
	return !!serverFeed && liveSource === "assist" && Date.now() - serverFeed.at < SERVER_FEED_FRESH_MS;
}

function recomputeChannelsMode() {
	const next = serverFeedLive() ? serverFeed.mode === "channels" : localNoise.on;
	if (next !== channelsMode) {
		// The flood is over - but if the page is what the reader is looking at, it stays:
		// a view never changes out from under somebody. It becomes an ordinary visit
		// (as if opened with /channels), so [EXIT] closes it and the next trip to the
		// global view shows the feed. Only the other direction switches on its own: a
		// flood arriving puts the page up over the feed.
		if (!next && channelsShowing()) channelsManual = true;
		channelsMode = next;
		if (!next) feedForced = false;
		syncChannelsView();
	} else if (!channelsView.hidden) renderChannelsView(); // up for a flood or by /channels: refresh it
}

function ensureNoiseTick() {
	if (!noiseTick) noiseTick = setInterval(evaluateNoise, 5000);
}

// Every line the global feed could not show, live and current - counted toward the
// lockdown only when it comes from outside the noisiest few channels (see
// createSpreadFilter): a loud room or three is the feed's own job, not a flood.
const noiseSpread = createSpreadFilter();
// ...and the other half of "network-wide": brand-new channels appearing far faster than a
// network makes them (see createChurnMeter). A random-channel spray puts one line in each
// room, so the feed's per-channel share never holds any of it back - this is what sees it.
const noiseChurn = createChurnMeter({ warmupMs: 30_000 });
function noteNoise(geo, { spread = true } = {}) {
	if (spread && !noiseSpread.counts(geo)) return;
	if (localNoise.note()) recomputeChannelsMode();
	ensureNoiseTick();
}

function evaluateNoise() {
	localNoise.evaluate();
	recomputeChannelsMode();
	// nothing left to watch: the tick stops until the next held line or verdict
	if (!channelsMode && !channelsManual && !serverFeed && localNoise.idle()) {
		clearInterval(noiseTick);
		noiseTick = null;
	}
}

// /channels: the page on demand, over the global feed, whatever the meter says
function openChannelsPage() {
	if (focusedGuild) leaveGuild();
	if (focusedGeo) exitFocus();
	feedForced = false;
	channelsManual = true;
	ensureNoiseTick(); // the list refreshes on the same tick
	syncChannelsView();
}

// /global: straight to the global feed, from a channel, a guild or the channels page -
// and past the busy page, which stays down until /channels or the next flood
function openGlobalFeed() {
	feedForced = true;
	channelsManual = false;
	if (focusedGuild) leaveGuild();
	if (focusedGeo) exitFocus();
	syncChannelsView();
	jumpToBottom();
}

function closeChannelsPage() {
	channelsManual = false;
	syncChannelsView();
}

function adoptServerFeed(state) {
	if (!state || (state.mode !== "channels" && state.mode !== "feed")) return;
	const rows = Array.isArray(state.rows) ? state.rows.map(cleanRow).filter(Boolean) : null;
	serverFeed = { mode: state.mode, rows: rows || (state.mode === "channels" ? serverFeed?.rows || [] : null), at: Date.now() };
	localNoise.set(state.mode === "channels");
	ensureNoiseTick();
	recomputeChannelsMode();
}

// The verdict the html arrived with. Read once the module has finished loading (the
// view helpers it ends up calling are declared further down), and the attribute taken
// down as it is, so from here the page's own state is what the stylesheet follows.
queueMicrotask(() => {
	const root = document.documentElement;
	const mode = root.getAttribute("data-feed-mode");
	let rows = [];
	try {
		rows = JSON.parse(document.getElementById("feedSeed")?.textContent || "[]");
	} catch {}
	if (mode === "channels" || mode === "feed") adoptServerFeed({ mode, rows });
	root.removeAttribute("data-feed-mode");
});

// The list: the api's rows while its verdict is live (it sees every channel), ours
// otherwise - or its last ones, for a while, when we have nothing of our own yet.
//
// YOUR WHITELIST FIRST. Ranked by activity alone, a flood puts its own rooms on top -
// which is the opposite of what the list is for. So any channel where somebody on your
// whitelist spoke in the last WL_CHANNEL_WINDOW_SEC outranks every channel where nobody
// did, however busy; within each of the two tiers the activity order stands. The api
// cannot do this part (it does not know who you trust), so it is done here, over the
// api's rows or ours alike, from the lines this tab has seen.
const WL_CHANNEL_WINDOW_SEC = 30 * 60;

// geo -> { last, people } for whitelisted speakers, newest lines first
function whitelistedChannelActivity() {
	const floor = Math.floor(Date.now() / 1000) - WL_CHANNEL_WINDOW_SEC;
	const out = new Map();
	for (let i = entries.length - 1; i >= 0; i--) {
		const e = entries[i];
		if (e.ts < floor) break; // ascending by time: nothing older from here down
		if (!e.geo || e.geo === "?" || !isListableChannel(e.geo) || !entryInWlBucket(e)) continue;
		if (mutedChannels.has(e.geo) || isBlocked(e.pubkey) || isMessageCensored(e)) continue;
		let rec = out.get(e.geo);
		if (!rec) out.set(e.geo, (rec = { last: 0, people: new Set() }));
		rec.last = Math.max(rec.last, e.ts);
		rec.people.add(e.pubkey);
	}
	return out;
}

// Channels this tab can actually open onto: at least one line of theirs still in the
// buffer that the channel view would draw. Chat is ephemeral - relays keep none of it -
// so without assist this buffer IS the channel's history, and a busy room's lines are the
// first the trim lets go of.
function channelsWithHistory() {
	const out = new Set();
	for (const e of entries) {
		if (e.system || e.guild || !e.geo || out.has(e.geo)) continue;
		if (e.ts < clearedBefore) continue; // hidden by /clear: the room would open empty
		if (isBlocked(e.pubkey) || isMessageCensored(e)) continue;
		out.add(e.geo);
	}
	return out;
}

function busyChannels(limit) {
	// our own rows only list a room that would open onto something; one that would not is
	// forgotten until it talks again (the api applies the same rule to its rows, against
	// its store - see api/feedmode.mjs)
	const viewable = channelsWithHistory();
	const local = channelActivity
		.list({
			limit: Infinity,
			skip: (g) => mutedChannels.has(g) || !isListableChannel(g),
			blocked: isBlocked,
			extraPeople: (g) => localPresence(g).map((p) => p.pubkey),
		})
		.filter((r) => {
			if (viewable.has(r.geo)) return true;
			channelActivity.forget(r.geo);
			return false;
		});
	const theirs = serverFeed?.rows;
	const base =
		theirs?.length && (serverFeedLive() || (!local.length && Date.now() - serverFeed.at < SERVER_ROWS_USABLE_MS))
			? theirs.filter((r) => !mutedChannels.has(r.geo) && isListableChannel(r.geo))
			: local;
	const wl = whitelistedChannelActivity();
	if (!wl.size) return floodTrimmed(base.slice(), base, limit);
	const rows = base.map((r) => ({ ...r }));
	const byGeo = new Map(rows.map((r) => [r.geo, r]));
	for (const [geo, w] of wl) {
		let r = byGeo.get(geo);
		// a quiet room your people spoke in a while ago is not on the busy list at all -
		// it goes on now, with what we know of it
		if (!r) {
			r = local.find((x) => x.geo === geo) || { geo, people: w.people.size, perMin: 0, last: w.last, loud: false };
			r = { ...r };
			rows.push(r);
			byGeo.set(geo, r);
		}
		r.wl = true;
		r.last = Math.max(r.last, w.last);
		r.people = Math.max(r.people, w.people.size);
	}
	return floodTrimmed(rows, base, limit);
}

// While the busy verdict is in force a channel with FLOOD_DROP_USERS+ users is the flood
// itself, not a room: not listed (the api stops reading it altogether - see feedmode.js).
// Except where somebody on YOUR whitelist is talking: people you trust in a crowded room
// make it a room worth seeing, however many keys are shouting around them.
//
// ...and while a network-wide flood is on, a one-person room is not listed either: a
// spray is one burner line per room, and a list of a thousand single-line rooms is the
// flood again in another shape. Real conversations have two voices; your whitelist's
// rooms are listed regardless.
function floodTrimmed(rows, base, limit) {
	if (channelsMode) rows = rows.filter((r) => r.wl || (r.people < FLOOD_DROP_USERS && r.people >= 2));
	// a room leading the feed's held-back noise is listed last and dimmed, whoever says
	// so: the api's flag on its rows, or this tab's own count of what it held back
	for (const r of rows) if (!r.loud && noiseSpread.isLoud(r.geo)) r.loud = true;
	return sortWithWhitelist(rows, base).slice(0, limit);
}

function sortWithWhitelist(rows, base) {
	// stable sort: inside each tier the activity order it arrived in stands. Rows we just
	// added have no place in that order, so they sort by people among themselves
	const order = new Map(base.map((r, i) => [r.geo, i]));
	rows.sort(
		(a, b) =>
			(b.wl ? 1 : 0) - (a.wl ? 1 : 0) ||
			// loud rooms last (a whitelisted one stays in the top tier - see .wl.loud)
			(a.wl ? 0 : (a.loud ? 1 : 0)) - (b.wl ? 0 : (b.loud ? 1 : 0)) ||
			(order.has(a.geo) && order.has(b.geo) ? order.get(a.geo) - order.get(b.geo) : order.has(a.geo) ? -1 : order.has(b.geo) ? 1 : b.people - a.people),
	);
	return rows;
}

let lastChannelsShown = null;
function syncChannelsViewIfChanged() {
	if (channelsShowing() === lastChannelsShown) return;
	syncChannelsView();
}

// is the flood verdict what is holding the page up? (never, while it is paused)
function floodHoldsPage() {
	return channelsMode && !FLOOD_PAGE_PAUSED;
}

function channelsShowing() {
	return ((channelsMode && !feedForced && !FLOOD_PAGE_PAUSED) || channelsManual) && inGlobalFeed();
}

// Put the page over the global feed (or take it away). Called whenever the mode or
// the view changes.
function syncChannelsView() {
	// a page opened by hand is for this visit to the global view: going into a channel
	// some other way (the map, a link) ends it, so coming back shows the feed
	if (channelsManual && !inGlobalFeed()) channelsManual = false;
	const show = channelsShowing();
	const was = !channelsView.hidden;
	lastChannelsShown = show;
	channelsView.hidden = !show;
	// [OPTIONS] while the flood verdict holds the page up - there is no feed behind it, so
	// the corner opens the menu. [EXIT] when it was opened by hand and closes it.
	channelsMenuBtn.textContent = channelsManual && !floodHoldsPage() ? t("users.exit") : t("channels.menu");
	// the stylesheet hides what belongs to the feed (the WL pill) while the page is up
	document.documentElement.toggleAttribute("data-channels-up", show);
	terminal.hidden = show;
	if (show) renderChannelsView();
	else if (was) {
		// the feed kept filling underneath; draw it as it is now
		rerenderTerminal();
		jumpToBottom();
	}
}

const CHAN_LIST_MAX = 60;

function renderChannelsView() {
	const rows = busyChannels(CHAN_LIST_MAX);
	let html = "";
	if (!rows.length) {
		html += `<div class="channelsIntro">${escapeHtml(t("channels.empty"))}</div>`;
	} else {
		html += rows
			.map((r) => {
				const users = t("channels.users", { count: r.people });
				// "#geo 1m ago" left, "150 users - 47/min" right: the age rides with the
				// name in the hint's grey
				return (
					`<button type="button" class="menuRow channelsRow${r.loud ? " loud" : ""}${r.wl ? " wl" : ""}" data-chan-geo="${escapeHtml(r.geo)}">` +
					`<span class="menuName">#${escapeHtml(clipText(r.geo, 14))}` +
					`<span class="channelsAgo"> ${escapeHtml(formatAgo(r.last))}</span></span>` +
					`<span class="menuHint">${escapeHtml(users)} - ${escapeHtml(t("channels.per_min", { count: r.perMin }))}</span>` +
					`</button>`
				);
			})
			.join("");
	}
	// redrawn every few seconds while open: keep the reader's place in a long list
	const top = channelsList.scrollTop;
	channelsList.innerHTML = html;
	channelsList.scrollTop = top;
}

// THE JOIN BAR: type a geohash or a %name and go there - the same reading the global
// composer gives a bare channel name (see parseDraft): "%name" is a named channel,
// anything else is a geohash with its "#" optional.
channelsJoin.addEventListener("submit", (e) => {
	e.preventDefault();
	const raw = channelsJoinInput.value.trim();
	if (!raw) return;
	// the page covers the composer, so its one text box takes commands too - /global
	// above all, which is how you get past this page to the feed
	if (raw.startsWith("/")) {
		channelsJoinInput.value = "";
		channelsJoinInput.blur();
		runCommand(raw);
		return;
	}
	const channel = isNamedChannel(raw) ? parseChannelArg(raw) : raw.replace(/^#/, "").toLowerCase();
	if (!channel) return;
	channelsJoinInput.value = "";
	channelsJoinInput.blur();
	channelsManual = false;
	focusChannel(channel);
});

// the list is padded by the bar's height so its first row starts below the glass
if (typeof ResizeObserver === "function") {
	new ResizeObserver(() => {
		channelsView.style.setProperty("--chan-join-h", `${channelsJoin.offsetHeight}px`);
	}).observe(channelsJoin);
}

// a new language redraws the page in it (rows and the corner button alike)
onLocaleChange(() => {
	if (!channelsView.hidden) syncChannelsView();
});

channelsView.addEventListener("click", (e) => {
	if (e.target.closest("[data-channels-menu]")) {
		// opened by hand: [EXIT] closes it. Put up by the verdict, the page is where the
		// global feed IS, so there is nothing behind it to exit to - it opens the menu
		if (channelsManual && !floodHoldsPage()) closeChannelsPage();
		else openNameGate();
		return;
	}
	const row = e.target.closest("[data-chan-geo]");
	if (row) {
		channelsManual = false;
		focusChannel(row.getAttribute("data-chan-geo"));
	}
});

// --- what the hushed doorways get instead of a line each --------------------------
//
// Not silence. Something was said and the feed should be honest that it is not showing
// it - the same reason a busy channel gets "+7" rather than just losing messages.
//
// A fixture at the foot of the feed rather than a row inside it, and that is the whole
// difference: a row is an EVENT, it lands once at a point in history and scrolls away
// with it. This is a STATE - "the sampler is filtering right now" - so it stays put
// while that is true, keeps a running count, and does not fade on a timer.
//
// Written as an aside either way. One line, muted, folded shut. Tapping it lists the
// channels, each one tappable, because the one thing this might be hiding is a room
// you would have wanted.
// A ROLLING WINDOW, not a running total. The bar reports what is happening now, and
// a number that only ever climbed stopped meaning anything about ten seconds into a
// flood - "4,912 messages from 2,301 channels" is a receipt, not a status.
//
// So a channel is on the bar while it has said something in the last minute, and drops
// off when it has not. Both numbers then stay small and readable, and both answer the
// question a reader is actually asking: what is being held back right now.
const QUIET_WINDOW_MS = 60_000;
// Tracked channels, ordered by recency - a flood invents them faster than the window
// retires them, so the oldest fall off the end. Bounded well above what is legible so
// the CHIP cap below is what a reader ever notices.
const QUIET_MAX_CHANNELS = 300;
const QUIET_MAX_ROWS = 40; // rows drawn when open; the rest are summarised, not lost
const QUIET_PREVIEW_LEN = 80; // ...and each row's preview is one clipped line
const QUIET_TICK_MS = 2000; // prune + repaint cadence, so the window slides on its own

// geo -> { last, n, text } within the window. Newest-inserted last, which is what makes
// the recency ordering and the oldest-first eviction below one and the same thing.
// `text` is the most recent thing said there, so the unfolded list can show WHAT is
// being held back and not only where - a bare list of geohashes tells you nothing about
// whether you wanted any of it.
const quietChannels = new Map();
let quietOpen = false;
let quietTick = null;

function noteQuietMessage(geo, text = "") {
	const nowMs = Date.now();
	const preview = clipText(String(text || "").replace(/\s+/g, " ").trim(), QUIET_PREVIEW_LEN);
	const rec = quietChannels.get(geo);
	if (rec) {
		// re-inserted so it moves to the end: Map keeps insertion order, so "most
		// recently heard from" and "last in the map" are the same thing and neither a
		// sort nor a timestamp scan is needed to evict the stalest
		quietChannels.delete(geo);
		quietChannels.set(geo, { last: nowMs, n: rec.n + 1, text: preview || rec.text });
	} else {
		quietChannels.set(geo, { last: nowMs, n: 1, text: preview });
	}
	while (quietChannels.size > QUIET_MAX_CHANNELS) {
		quietChannels.delete(quietChannels.keys().next().value);
	}
	if (!quietTick) quietTick = setInterval(pruneQuietWindow, QUIET_TICK_MS);
	scheduleQuietBar();
}

// The bar is a summary of the buffer, so one repaint per frame says everything a
// repaint per message did - and a flood, which is exactly when these fire in bursts,
// is the worst moment to walk the buffer once per message.
let quietBarRaf = 0;
function scheduleQuietBar() {
	if (quietBarRaf) return;
	quietBarRaf = requestAnimationFrame(() => {
		quietBarRaf = 0;
		renderQuietBar();
	});
}

// A censored message arriving is the other way into the bucket, and it needs the same
// two things a doorway needs: the bar repainted so the count moves, and the tick
// started so it ages back out again. There is nothing to record - the count is derived
// from the buffer (see censorHeldByChannel) - so this only wakes the machinery.
function noteCensorHeld() {
	if (!quietTick) quietTick = setInterval(pruneQuietWindow, QUIET_TICK_MS);
	scheduleQuietBar();
}

// The window sliding is what makes the bar go away on its own once a flood stops -
// there is no separate "it is over" signal to wait for, only channels ageing out.
function pruneQuietWindow() {
	const floor = Date.now() - QUIET_WINDOW_MS;
	for (const [geo, rec] of quietChannels) {
		if (rec.last < floor) quietChannels.delete(geo);
		else break; // insertion order is recency order, so the first live one ends it
	}
	// The tick is what makes both kinds of hold age out on their own. Stopping it while
	// the censor is still holding something would freeze that count at whatever it was
	// when the last doorway expired - a bar that never updates again and never goes
	// away, which is worse than either state it is stuck between.
	if (!quietChannels.size && !censorHeldByChannel().size) {
		clearInterval(quietTick);
		quietTick = null;
		quietOpen = false;
	}
	renderQuietBar();
}

// Hidden with nothing to report, and hidden inside a channel or a guild: there is no
// sampling going on in either, so a bar reporting on it would be describing a view the
// reader is not looking at.
// What the CENSOR is holding back right now, by channel.
//
// Derived from the buffer on every paint rather than counted as messages arrive, and
// that is the difference between a number that is right and one that drifts. A censor
// hold is not an event, it is a STATE: the same message is held or not held depending
// on a setting the reader can change at any moment, and an incremented counter would
// have to be decremented by every path that could change it - the toggle, /censor
// adding a word at runtime, tapping one open. Walking the buffer cannot get out of
// step with what is actually on screen, because it asks the same question the renderer
// asked.
//
// The same rolling window as the doorway digest, and for the same reason: this bar
// reports what is being held back NOW. Without it a single filtered message would keep
// the bar on screen for as long as it sat in a six-hundred-line buffer.
//
// The global feed only. A focused channel draws the row itself (see inGlobalFeed), and
// a channel that both showed you a placeholder and reported the same message as held
// underneath would be counting one silence twice.
function censorHeldByChannel() {
	const out = new Map();
	if (!inGlobalFeed()) return out;
	const floor = Math.floor((Date.now() - QUIET_WINDOW_MS) / 1000);
	for (const entry of entries) {
		if (entry.system || entry.ts < floor) continue;
		if (entry.guild) continue; // a guild is a closed room; it never reaches this feed
		if (isBlocked(entry.pubkey)) continue; // already gone for a different reason
		// ...and so is anybody the WoT position is not showing. The bucket answers "what
		// did the CENSOR take out of this view", so counting a stranger's filtered line
		// while the switch is ON is noise about noise: they were never going to be on
		// screen, and the number stops meaning anything a reader can act on.
		//
		// Scoped through the same predicate entryVisible uses, so "held back" and "would
		// have been drawn" cannot drift apart. With the switch ON this makes the count
		// definitive - somebody you trust said something the filter caught - which is
		// exactly what it could not say while it counted everybody.
		if (!wotAdmits(entry)) continue;
		if (!isMessageCensored(entry)) continue;
		const key = entry.geo || "?";
		out.set(key, (out.get(key) || 0) + 1);
	}
	return out;
}

function renderQuietBar() {
	// Two things end up in this bucket, and they are the same statement: something was
	// said and the feed is not showing it. The sampler holds back channels during a
	// flood; the text censor holds back messages. One row of "you are not seeing
	// everything" is better than one of them being a bar at the foot and the other
	// being a placeholder in the middle of the conversation.
	//
	// Both are statements about the GLOBAL feed, and both stay out of a focused channel
	// - there is no sampling in one, and the censor draws its own row there instead of
	// reporting from down here. So this bar is a global-feed instrument end to end, and
	// in a channel it simply does not appear.
	const held = censorHeldByChannel();
	const doorways = inGlobalFeed() ? [...quietChannels.entries()] : [];

	// merged by channel: a room can be both sampled out and holding a filtered message,
	// and it is one room either way
	const rows = new Map(); // geo -> { n, text, censored }
	for (const [g, rec] of doorways) rows.set(g, { n: rec.n, text: rec.text || "", censored: 0 });
	for (const [g, n] of held) {
		const row = rows.get(g) || { n: 0, text: "", censored: 0 };
		row.n += n;
		row.censored += n;
		rows.set(g, row);
	}

	const show = rows.size > 0;
	quietBar.hidden = !show;
	quietBar.classList.toggle("open", show && quietOpen);
	if (!show) {
		setQuietBarInset(0);
		return;
	}
	let msgs = 0;
	let censored = 0;
	for (const row of rows.values()) {
		msgs += row.n;
		censored += row.censored;
	}
	// THE LABEL NAMES THE POPULATION, but only when it can do so honestly.
	//
	// The censor half is scoped to the WoT position (see censorHeldByChannel), so with
	// the switch ON every one of those is somebody you trust. The SAMPLER half is not and
	// cannot be: it holds back whole channels that are over their share of the feed, and
	// a share cap knows nothing about who is in the room. So a total mixing the two is
	// not a trusted count nor an untrusted one, and says neither.
	const mode = whitelistViewMode();
	const pure = censored === msgs;
	const digestKey =
		!pure || mode === "off" ? "system.quiet_digest"
		: mode === "on" ? "system.quiet_digest_on"
		: "system.quiet_digest_inv";
	quietBarLabel.textContent = t(digestKey, { count: msgs, channels: rows.size });
	// The list opens UPWARD - it has to, being anchored to the foot of the feed - so a
	// caret pointing down at a closed row was pointing away from where it would go.
	quietBarGeos.hidden = !quietOpen;
	if (quietOpen) {
		// newest first: the rooms that just said something are the ones worth looking at,
		// and they are the ones a reader is deciding about
		const recent = [...rows.entries()].reverse();
		const shown = recent.slice(0, QUIET_MAX_ROWS);
		const rest = recent.length - shown.length;
		quietBarGeos.innerHTML =
			shown
				.map(([g, row]) => {
					// This list puts two pieces of other people's text on screen - a channel
					// name and a line from it - so it obeys the same filter the feed does.
					// Without this it would calmly reprint the exact thing the feed just
					// held back, which for the censored rows is the whole point of them
					// being here.
					//
					// No tap-to-reveal and no fade, unlike a feed line: this is a live
					// digest that rewrites itself as rooms go quiet, not a message in a
					// log, so there is nothing here to reveal or to expire.
					const filtered = textIsCensored(g) || textIsCensored(row.text || "");
					if (filtered) {
						return `<span class="quietRow"><span class="quietRowText censoredQuiet">${escapeHtml(t("system.censored"))}</span></span>`;
					}
					// A row holding censored messages shows its channel - which is tappable,
					// and is how you go and look if you want to - but never a preview, since
					// the only text it could preview is the text being withheld.
					const text = row.censored && !row.text ? t("system.censored") : row.text || "";
					const cls = row.censored && !row.text ? "quietRowText censoredQuiet" : "quietRowText";
					return (
						`<span class="quietRow">` +
						`<span class="quietRowGeo">${geoChipHtml(g)}</span>` +
						`<span class="${cls}">${escapeHtml(text)}</span>` +
						`</span>`
					);
				})
				.join("") +
			// never silently truncated: a list that stops without saying so is the same
			// dishonesty as dropping the messages without saying so
			(rest > 0 ? `<span class="quietMore">${escapeHtml(t("system.quiet_more", { count: rest }))}</span>` : "");
	}
	setQuietBarInset(quietBarToggle.offsetHeight);
}

// The collapsed row is a permanent fixture over the foot of the feed, so it would sit
// on top of the newest message forever - unlike [new messages], which clears itself the
// moment you reach the bottom.
//
// The fix is to let the feed end higher rather than to move the bar: the log gets a
// bottom inset the height of the row, so "scrolled to the bottom" now means the last
// message is just above it. Only ever the COLLAPSED height - the unfolded list is a
// deliberate act and is allowed to cover what it covers.
function setQuietBarInset(px) {
	document.documentElement.style.setProperty("--quiet-bar-h", `${px || 0}px`);
}

function entryVisible(entry) {
	if (entry.ts < clearedBefore) return false; // hidden by /clear (local view filter)
	if (entry.system) {
		// A system line with no room attached is chrome - status notices, /help output
		// - and belongs in every view. One that CARRIES a room is a thing that happened
		// somewhere (a game board), and follows the same visibility rule a message
		// does, or it would follow the reader into channels it has nothing to do with.
		if (!entry.geo && !entry.guild) return true;
		if (focusedGuild) return entry.guild === focusedGuild.freq;
		if (entry.guild) return false;
		if (focusedGeo) return entry.geo === focusedGeo;
		return !mutedChannels.has(entry.geo);
	}
	if (isBlocked(entry.pubkey)) return false; // blocked author (local, persisted)
	// ...and the relay it came in on, if the reader has disconnected from that relay.
	//
	// A VIEW FILTER, like every other line in here, which is what makes this the right
	// place for it rather than splicing `entries`. Disconnecting is per-session and
	// reversible: /unblockrelay and a reload both have to bring these rows BACK, and a
	// row that was deleted from the array cannot come back. Nothing is destroyed - it
	// simply stops being drawn, exactly as a blocked author's messages do.
	//
	// OUR OWN MESSAGES ARE EXEMPT, and that is not a detail. entry.relay on a line we
	// wrote is whichever relay echoed it back to us (see confirmSent), so without this
	// a reader who disconnected that relay would watch their own side of the
	// conversation disappear - which reads as the app having eaten their messages, not
	// as a relay having been dropped.
	if (entry.relay && !isSelfPubkey(entry.pubkey) && isRelayBlocked(entry.relay)) return false;
	// --- the whitelist, wherever this reader has asked for it -------------------------
	//
	// The DEFAULT is the shape it has always had, and it is the right one: the global
	// feed is the open net - everything arrives, nothing is held back for being unknown,
	// because the feed is where you find the people you then put on the list - and a
	// channel is the other thing, a conversation only worth having if the room is not
	// also carrying everything that reacts to it.
	//
	// It is a default rather than a law now. whitelistViewMode holds a switch per view,
	// so a reader can read a channel raw or take the feed down to people they know, and
	// the two answers are remembered separately because they are separate rooms.
	//
	// ...and in developer mode the off position INVERTS rather than lifting: only the
	// people who are NOT listed. That is the same filter read the other way round, so it
	// is the same line of code with the test flipped, and it keeps every exemption below
	// - which is what makes it useful for curating rather than a second feed.
	//
	// No placeholder here, unlike the censor. A filtered message is one you are being
	// told about; an unlisted one is not addressed to you in the first place, and a
	// column of "* redacted *" rows would reproduce exactly the noise this removes.
	//
	// Three exemptions, and each is here because its absence would read as a bug:
	//   your own lines, or a channel goes silent the moment you speak in it;
	//   the api bot, whose answers you asked for by typing a command - its keys rotate,
	//     which is what the roster is for (see nostr/botkeys.js);
	//   guilds and dms, which are closed rooms already: everyone in a guild has the
	//     password, and a dm is a person you are already talking to.
	//
	// ...and your favorites are heard without being listed at all, which is not an
	// exemption but the list itself answering: isWhitelisted reads a follow as a local
	// allow. See nostr/whitelist.js.
	if (!wotAdmits(entry)) return false;
	// Held by the text censor, and held rather than dismissed: this is a LIVE view
	// filter like the two around it, so turning the setting off brings every one of
	// these back in place, in order, exactly where it was.
	// Only in the global feed. A focused channel draws the row as a placeholder
	// instead, so it must fall through to the view tests below and be treated as the
	// ordinary message it structurally is - see inGlobalFeed.
	if (inGlobalFeed() && isMessageCensored(entry)) return false;
	if (!entryPassesPow(entry)) return false; // below the proof-of-work bar (live view filter)
	// a guild is a closed room: its messages appear only while tuned to it, and
	// nothing from the open network appears alongside them.
	if (focusedGuild) return entry.guild === focusedGuild.freq;
	if (entry.guild) return false;
	if (focusedGeo) return entry.geo === focusedGeo; // focused: this channel, everything shown (spam included - you opened it on purpose)
	// global feed: geohashes and %named channels only. "#bitchat", "#hello" and the like
	// name no place - typed, they open like any channel, but the feed does not carry them
	if (!isListableChannel(entry.geo)) return false;
	if (isGlobalSpam(entry)) return false; // global feed: omit broadcast-spam clusters (still visible in-channel)
	// this message's channel was over its share of the feed when it arrived, so it
	// wasn't given one of the channel's seats (see globalSeat). Read off the entry
	// rather than recomputed: the seat was spent once, at arrival, and an answer that
	// drifted afterwards would make rows come and go under a reader mid-scroll.
	if (entry.hushed) return false;
	return !mutedChannels.has(entry.geo); // global feed: drop muted channels
}

// builds a message line's inner html (everything after the optional #geo prefix)
// from its stored fields, collapsing an over-long name or message behind a
// "more"/"less" toggle so a single huge message can't blow out the view.
// Take the urls we're ALREADY showing as a picture or a player back out of the text.
// Saying the same thing twice is clutter, and the second copy is the unreadable one -
// a wall of percent-encoded path that pushes the actual message off the line.
//
// `urls` is passed in rather than derived, because "is it rendered" is the caller's
// question, not this function's: a collapsed wall suppresses its image previews, and
// stripping the links there would take the content away and put nothing in its place.
function stripShownMedia(text, urls) {
	if (!urls || !urls.length) return String(text || "");
	let out = String(text || "");
	for (const u of urls) out = out.split(u).join("");
	// bitchat's "[image]" / "[voice]" marker exists to say what the following link
	// is. With the link gone it labels nothing, so it goes with it.
	out = out.replace(/\[(?:image|voice)\]/gi, "");
	// close the gaps that left, without touching newlines - a multi-line message
	// keeps its shape.
	return out.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+$/gm, "").trim();
}

function messageInnerHtml(entry) {
	const expanded = entry.expanded;
	// a payment token is a long blob whose whole point is to become a compact chip.
	// clipping it would just show a truncated blob + a "more" toggle, defeating that,
	// so a message carrying one renders in full (the chip does the shortening).
	const hasPayment = !entry.action && paymentTokens(entry.text).length > 0;
	// a "&"-formatted message renders from its raw coded text via renderFormat;
	// it's only honored in the plain (non-action, non-reply) path, and shows in
	// full (formatted lines are short, already bounded by the rich-tag length cap)
	// so it skips clipping and the more/less toggle.
	const isRich = !entry.action && !entry.reply && !!entry.rich;
	// WHY something is a wall decides how hard it collapses, which it did not used to.
	//
	// Ascii art and link dumps get a taste and nothing more: there is nothing to read
	// in either, and showing more of a picture that is not being drawn helps nobody.
	// A merely TALL block is different - it is ordinary writing that ran long, and the
	// bot's own lists (!help, !top, !news) are exactly that shape. Those now clip like
	// any long message, to about six lines, instead of to the three-line taste that
	// made a collapsed !help useless.
	const wallTaste = entry.wall && (looksLikeArt(entry.text) || extractUrls(entry.text).length > WALL_MAX_LINKS);
	const clipLen = wallTaste ? WALL_CLIP_LEN : MSG_CLIP_LEN;
	// audio always draws a player; images don't when a wall is collapsed, so only
	// those urls come out of the text.
	const imagesShown = !entry.wall || expanded;
	const { audio, video } = splitPlayableUrls(entry.text);
	const shownMedia = audio.concat(imagesShown ? extractImageUrls(entry.text).concat(video) : []);
	// clipping measures what's actually READ, so it runs after the urls are gone -
	// otherwise a bare "[image] {long url}" would collapse behind a more/less toggle
	// for text nobody is being shown.
	const source = stripShownMedia(entry.text, shownMedia);
	// Clipped ONLY when it is actually over the threshold: with the two lengths
	// separated, clipping unconditionally would cut a 300-character message down to
	// 240 and give it no toggle to get the rest back.
	//
	// A wall collapses because of its SHAPE, so its length gets no vote beyond "is
	// there actually anything to hide" - which is asked by clipping it and seeing
	// whether anything came off. Everything else has to be genuinely long first.
	const clipped = clipForCollapse(source, clipLen);
	const overLong = !hasPayment && !isRich && (entry.wall ? clipped !== source : source.length > MAX_MSG_LEN);
	const text = expanded || !overLong ? source : clipped;
	// your own color depends on the live profiles state (orange vs. real per-key
	// color), so recompute it each render; peers' colors never change (baked).
	const color = entry.mine ? pubkeyColor(entry.pubkey) : entry.color;

	let body;
	let needsToggle = overLong;

	if (entry.action) {
		// emote: the whole "* ... *" rendered muted like a timestamp, no username
		body = `<span class="ts">${linkify(escapeHtml(text))}</span>`;
	} else {
		// A REPLY IS DRAWN LIKE ANY OTHER LINE FROM ITS SENDER - their template, their
		// name styling, their "&" codes - with the message it answers as a plain quote
		// above. It used to be a layout of its own, the default <@name#tag> whatever the
		// sender had set, so replying looked like posting from a plainer account. The
		// quote stays plain on purpose: it names somebody by TEXT only, so whose styling
		// it would be is not something this client can know.
		let lineText = text;
		let lineSource = source;
		let lineRich = isRich ? entry.rich : "";
		let quoteHtml = "";
		if (entry.reply) {
			const reply = entry.reply;
			const replyBody = stripShownMedia(reply.body, shownMedia);
			// same split as a plain line: over MAX_MSG_LEN to collapse, down to
			// MSG_CLIP_LEN once it does
			const replyOver = !hasPayment && replyBody.length > MAX_MSG_LEN;
			lineSource = replyBody;
			lineText = expanded || !replyOver ? replyBody : clipForCollapse(replyBody, MSG_CLIP_LEN);
			needsToggle = replyOver;
			// the sender's "&" codes for the reply body: their rich tag carries the whole
			// message, quote line included, so the reply is read out of it the same way -
			// and trusted on the same terms, only if it strips to exactly what is shown
			const richReply = entry.rich && !entry.action ? parseReplyMessage(entry.rich) : null;
			lineRich =
				richReply && richReply.body.length <= HARD_MAX_MSG_LEN && stripFormat(richReply.body) === reply.body ? stripShownMedia(richReply.body, shownMedia) : "";
			if (lineRich) needsToggle = false; // a formatted line shows in full, as ever
			const quoted = clipWithEllipsis(`@${reply.targetUser}: ${reply.quotedText}`, 140);
			quoteHtml = `<span class="replyQuote replyQuoteAbove">${linkify(escapeHtml(quoted))}</span>`;
		}
		const who = expanded ? entry.who : clipWithEllipsis(entry.who, MAX_NAME_LEN);
		needsToggle = needsToggle || entry.who.length > MAX_NAME_LEN;
		// an emoji-only message scales up. Wrapped around the finished body rather
		// than applied to .msg, so it works identically under a /format template
		// (where the body is spliced into {msg}) and doesn't scale the name or tag
		// with it. The check runs on the plaintext, so a "&"-coded emoji still counts.
		const scale = emojiScaleClass(lineSource);
		// A "&g{msg}" template paints the body it splices in, emoji included, which is
		// how "🌎 test" ended up an unreadable blob while a lone "🌎" (no template run
		// to inherit from) and a "&c🌎 test" (its own code, already protected) both came
		// out fine. The body render can't see the template it's about to land in, so it
		// is told - and then protects its emoji even in runs carrying no codes at all.
		const outerPaints = templatePaintsMsg(entry.fmt);
		// one resolver per message, so the cap and the seen-set are per message and
		// the cards land where their urls were
		const cardFor = entry.system ? null : linkCardResolver(entry.id, entry.pubkey);
		const quoteFor = entry.system ? null : quoteResolver();
		const withCards = (s) => richBody(s, cardFor, quoteFor);
		const rawMsgHtml = lineRich
			? renderFormat(entry.reply ? lineRich : stripShownMedia(lineRich, shownMedia), withCards, { outerPaints })
			: outerPaints
				? renderRunSplittingEmoji(lineText, withCards)
				: withCards(lineText);
		const msgHtml = scale ? `<span class="${scale}">${rawMsgHtml}</span>` : rawMsgHtml;
		// the whole message (name + body) is one tap target: tapping anywhere on it
		// opens the per-user action popup (DM, copy, hug/slap...). data-user carries
		// the full pubkey; links/geo/toggles inside keep their own behavior via the
		// bail check in the click handler.
		// the quote is inside the tap target too, so a reply is still one thing to tap
		const open = `<span class="msgTap" data-user="${escapeHtml(entry.pubkey)}">` + quoteHtml + avatarHtml(entry.pubkey, { inline: true });
		// the name carries its own wrapper into BOTH layouts below. The templated one
		// matters most: a line template is sender-controlled, so if the mark only went
		// on the default layout, anybody wearing a name they should not could shed it
		// by setting a /format - the one place it must not come off.
		const nameHtml = `<span data-name-tap${nameAttrs(entry.pubkey, entry.who)}>${escapeHtml(who)}</span>`;
		if (entry.fmt) {
			// the sender's own line template replaces the default <@name#tag> layout.
			// The peer color still sits on the wrapper, so any run the template didn't
			// color falls back to their identity color instead of going plain.
			body =
				open +
				`<span class="msg" style="color:${color}">` +
				renderFormatLine(entry.fmt, { name: nameHtml, tag: formatTagHtml(entry.tag), msg: msgHtml }) +
				`</span></span>`;
		} else {
			body =
				open +
				`<span class="bracket" style="color:${color}">&lt;</span>` +
				`<span class="user" style="color:${color}"><span class="at">@</span>${nameHtml}</span>` +
				`<span class="tag" style="color:${color}">#${escapeHtml(entry.tag)}</span>` +
				`<span class="bracket" style="color:${color}">&gt;</span> ` +
				`<span class="msg" style="color:${color}">${msgHtml}</span>` +
				`</span>`;
		}
	}

	if (needsToggle) {
		body += `<span class="toggleMore" data-toggle="${escapeHtml(entry.id)}">${escapeHtml(t(expanded ? "message.less" : "message.more"))}</span>`;
	}

	// a collapsed wall stays collapsed: a link-dump's image previews rendering
	// anyway would defeat the whole point
	if (!entry.wall || expanded) body += renderImagePreviews(entry) + renderVideoPreviews(entry);
	body += renderAudioPreviews(entry); // a short "[voice]" line is never a wall, so always show the player
	// link cards are no longer appended here - they render inline, in place of the
	// url that produced them (see linkCardResolver)
	body += renderTranslation(entry);

	// After the timestamp, deliberately. It used to sit against the name, which put
	// it in the middle of "<@name#tag>" - and a sender's own /format template can put
	// anything at all around that, so the mark landed somewhere different on every
	// line that used one. The end of the row is the one position no template controls.
	//
	// The two are one object: the mark is about the line the time closes, and left to
	// wrap by itself it sat alone on a row of its own. So they go down together.
	return body + ` <span class="stamp">${timeTag(entry.ts).trim()}${verdictMark(entry.pubkey, entry.who)}</span>` + ackTag(entry);
}

// whether a message is currently hidden by text-censorship (setting on, content
// flagged, not yet revealed). system lines are never censored.
// --- the fading of censored lines --------------------------------------------------
//
// Client-side and view-only, like the censoring itself. Nothing is unsent and nothing
// is told to anybody: the entry leaves THIS log, on THIS device.
//
// Keyed by entry id rather than held on the entry, because the same id can be
// re-rendered several times (revealed, hidden again, repainted by a setting) and the
// timer has to survive or be cancelled across all of that without being duplicated.
const censorTimers = new Map(); // entry id -> timeout

function clearCensorTimer(id) {
	const t = censorTimers.get(id);
	if (t === undefined) return;
	clearTimeout(t);
	censorTimers.delete(id);
}

// Start a timer iff a placeholder for this line is on screen, and stop one iff it is
// not.
//
// Called after anything that can change the answer - a line arriving, a tap that
// reveals it, the setting being toggled, the VIEW changing - so the timer always agrees
// with what is on screen. Revealing cancels: a line you have chosen to read is not
// clutter. Leaving the channel cancels too, and a censored line therefore survives a
// reader who keeps hopping in and out; that is the right way round, because the
// alternative is deleting a message nobody was looking at.
function syncCensorTimer(entry) {
	if (!entry || !entry.id) return;
	// no row on screen, nothing to fade - in the global feed the digest is holding it
	// instead, and dismissing it here would take it out of that count as well
	if (!censorPlaceholderShown(entry)) {
		clearCensorTimer(entry.id);
		return;
	}
	if (censorTimers.has(entry.id)) return; // already counting down; do not restart it
	censorTimers.set(
		entry.id,
		setTimeout(() => {
			censorTimers.delete(entry.id);
			// re-checked at the moment it fires, not just when it was set: the setting
			// may have gone off in between, and a line that is readable now must not
			// vanish because of a decision made ten seconds ago
			if (censorPlaceholderShown(entry)) dismissEntry(entry);
		}, CENSORED_TTL_MS),
	);
}

// The "#geo" chip that says which channel a line came from.
//
// Clip only the DISPLAYED geohash so an oversized "g" tag can't flood a line;
// data-geo keeps the full value, so tapping it still focuses the real channel (an
// actually-invalid geohash is caught by focusChannel).
//
// Shared rather than inlined because a game board wants exactly this and nothing
// near it: same look, same clip, same tap target, and the same single rule in
// messageHtml about when it is shown at all.
// `skipped` is how many of this channel's messages the global feed passed over
// before drawing this one (see globalSeat). Rendered as a small "+7" beside the
// name so a sampled channel reads as busy rather than as broken - and so the
// number itself becomes a reason to go and look. 0 renders nothing at all, which
// is every line in every channel that never hits its share.
function geoChipHtml(geo, skipped = 0) {
	const more = skipped > 0 ? `<span class="geoMore" aria-hidden="true">+${skipped > 99 ? "99" : skipped}</span>` : "";
	// The sigil says which network the line came off: "#" for the channels bitchat and
	// this client share, "%" for a named channel on the other transport. Clipping still
	// measures the NAME, so an oversized tag cannot flood the line either way, and
	// data-geo keeps the full key (prefix included) so the tap focuses the right room.
	const named = isNamedChannel(geo);
	const body = escapeHtml(clipWithEllipsis(named ? geo.slice(1) : geo, MAX_GEO_LEN));
	const cls = named ? "geo named" : "geo";
	return `<span class="${cls}" data-geo="${escapeHtml(geo)}">${named ? NAMED_PREFIX : "#"}${body}</span>${more} `;
}

// the complete inner html for an entry's line, including the optional #geo
// prefix. A censored message collapses to a nameless "* censored message *"
// placeholder (tap to reveal) with no prefix and no name; system + normal lines
// are unchanged. This is the single composition point for every render path.
function messageHtml(entry) {
	if (isMessageCensored(entry)) {
		return `<span class="ts censoredMsg" data-censor-reveal="${escapeHtml(entry.id)}">${escapeHtml(t("system.censored"))}</span>`;
	}
	// A board is twenty lines, and the global feed is every channel at once - so four
	// games in four rooms buried the conversation they were meant to be part of. In
	// the global view a game collapses to the line it already carried at the top of
	// itself; stepping into the channel shows the board, which is where it can be
	// played anyway. Games that are OVER carry no brief and stay whole (see
	// gameBriefHtml).
	const body = entry.system ? (!focusedGeo && entry.brief ? entry.brief : entry.html) : messageInnerHtml(entry);
	// flairs with a one-shot layer (stars' shooting star) carry an empty absolutely-
	// positioned span the ticker animates. Emitted here rather than in renderEntryDom
	// so it survives every in-place rerender (translation, ack, avatar, expand).
	const fx = !entry.system && flairHasFx(entry.flair) ? `<span class="flairFx" aria-hidden="true">${flairFxInner(entry.flair)}</span>` : "";
	// ...and the persistent overlay (neon's crt glass) rides along for the same
	// reason: emitted here, it survives every in-place rerender.
	const over = entry.system ? "" : flairOverlayInner(entry.flair);
	const pills = entry.system ? "" : reactionRowHtml(entry.id, { author: entry.pubkey });
	// An edited line SAYS it was edited. The text changing under a reader with no sign
	// that it did is the one failure mode this feature could have that a missing edit
	// button does not - and it is the reason the marker is emitted here, beside the
	// body, rather than being left to whoever renders the next line shape.
	const edited = !entry.system && entry.edited ? ` <span class="editedMark">${escapeHtml(t("system.edited"))}</span>` : "";
	return (focusedGeo ? "" : entry.geoPrefix || "") + body + edited + pills + fx + over;
}

// the translation block shown beneath a message once you've translated it (or
// while it's in flight). rendered as its own legible line - accent-bordered, a
// small "translated" label, then the text at full readability - rather than the
// old dim timestamp styling.
function renderTranslation(entry) {
	if (entry.translating) {
		return `<span class="translationBlock"><span class="translationLabel">${escapeHtml(translatingLabel(entry.translatingPct))}</span></span>`;
	}
	const tr = entry.translation;
	if (!tr || !tr.text || entry.translationHidden) return "";
	const label = tr.detected
		? t("translate.label_from", { lang: tr.detected.toUpperCase() })
		: t("translate.label");
	return (
		`<span class="translationBlock">` +
		`<span class="translationLabel">${escapeHtml(label)}</span>` +
		`<span class="translationText">${linkify(escapeHtml(tr.text))}</span>` +
		`</span>`
	);
}

// send-confirmation badge for our own messages, styled like the timestamp:
// "sending..." while the first attempt is in flight (so a not-yet-confirmed send
// never reads as done), "resending..." once we start rebroadcasting (the first
// attempt timed out without an echo), the round-trip latency once a source
// replays it ("<1s" / "4s") - which lingers a few seconds then clears itself
// (see confirmSent) - or "unverified" once the quick rebroadcasts are spent and
// we've dropped to the slow background recheck (still no confirmed echo, but
// never gives up outright - see scheduleUnverifiedRetry).
function ackTag(entry) {
	if (!entry.mine) return "";
	if (entry.ackSecs != null) {
		const latency = entry.ackSecs === 0 ? t("ack.latency_lt1s") : t("ack.latency_secs", { count: entry.ackSecs });
		return ` <span class="ts ack">${escapeHtml(latency)}</span>`;
	}
	if (entry.ackUnverified) return ` <span class="ts ack ackFail">${escapeHtml(t("ack.unverified"))}</span>`;
	if (entry.resending) return ` <span class="ts ack">${escapeHtml(t("ack.resending"))}</span>`;
	// still awaiting the echo-back that confirms this send propagated
	if (pending.has(entry.id)) return ` <span class="ts ack">${escapeHtml(t("ack.sending"))}</span>`;
	return ""; // historical line, or a confirmed one whose latency has since faded
}

// WHOSE PICTURES SHOW WITHOUT THE BLUR. The blur is for the surprise picture from a
// stranger; somebody you chose to hear from is not one. So: you, the people you follow
// (directly - not their follows), and whoever is on your whitelist or this instance's
// list. Anybody you have taken off your whitelist is a stranger again.
function mediaTrusted(pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	if (!/^[0-9a-f]{64}$/.test(pk)) return false;
	if (pk === String(identity.pk).toLowerCase()) return true;
	const listed = whitelistSource(pk);
	if (listed === "local-deny") return false;
	return trustSource(pk) === "direct" || listed === "local-allow" || listed === "server";
}

// blur this author's media? (the setting, then the person)
function mediaBlurred(pubkey) {
	return mediaSettings.censorImages && !mediaTrusted(pubkey);
}

// PROFILE PICTURES AND BANNERS follow the same rule as a posted picture: blurred until
// the check has passed them (or for good, where the check is off), tapped open from the
// profile card. Kept by url, so one that is cleared or revealed is so everywhere it is drawn.
const faceKey = (src) => `face:${src}`;
function faceHidden(pubkey, src) {
	return !!src && mediaBlurred(pubkey) && !revealedImages.has(faceKey(src)) && verdictFor(src) !== "safe";
}
// what a hidden face's <img> carries: the blur's class, and the url for the check to look at
function faceAttrs(pubkey, src) {
	return faceHidden(pubkey, src) ? { cls: " faceCensored", attr: ` data-scan-url="${escapeHtml(src)}"` } : { cls: "", attr: "" };
}

// a verdict landed: every place that picture is drawn changes where it stands
onVerdict((url, verdict) => {
	for (const el of document.querySelectorAll(`[data-scan-url="${cssEscape(url)}"]`)) {
		if (verdict === "safe") {
			el.classList.remove("linkThumbCensored", "faceCensored", "faceBox");
			el.querySelector(".faceCensored")?.classList.remove("faceCensored");
			el.querySelector(".chatImagePreviewCensored")?.classList.remove("chatImagePreviewCensored");
			el.querySelector(".mediaCensorOverlay")?.remove();
			el.removeAttribute("data-img-toggle"); // nothing to reveal or hide again
			el.removeAttribute("data-scan-url");
		} else {
			const o = el.querySelector(".mediaCensorOverlay");
			if (o) o.textContent = scanOverlayText(url);
		}
	}
	if (verdict === "safe") {
		const v = livePreview.querySelector("video[data-held-poster]");
		if (v?.dataset.heldPoster === url) v.poster = url;
	}
	syncProfileFaces();
});

// one preview block per image url in the message, blurred by default with a
// tap-to-reveal overlay (bitchat-style). Once shown, a tap opens it fullscreen and a
// double tap blurs it again (see the media taps by the viewer). Not for people
// you trust (see mediaTrusted): `entry.pubkey` says who posted it.
function renderImagePreviews(entry) {
	if (!entry.images || !entry.images.length) return "";

	return entry.images
		.map((url, idx) => {
			const safeUrl = escapeHtml(url);
			const size = imageSizeAttrs(url);

			// trusted, or checked on this device and found safe: no blur
			if (!mediaBlurred(entry.pubkey) || verdictFor(url) === "safe") {
				return `<div class="mediaPreview"><img class="chatImagePreview" src="${safeUrl}"${size} alt="image preview" loading="lazy"></div>`;
			}

			const key = `${entry.id}:${idx}`;
			if (revealedImages.has(key)) {
				return `<div class="mediaPreview" data-img-hide="${escapeHtml(key)}"><img class="chatImagePreview" src="${safeUrl}"${size} alt="image preview" loading="lazy"></div>`;
			}

			// blurred until the scanner has looked (see imagescan.js): data-scan-url is what
			// gets it looked at once it is near the screen, and cleared in place if safe
			return (
				`<div class="mediaPreview" data-img-toggle="${escapeHtml(key)}" data-scan-url="${safeUrl}">` +
				`<img class="chatImagePreview chatImagePreviewCensored" src="${safeUrl}"${size} alt="image preview" loading="lazy">` +
				`<div class="mediaCensorOverlay">${escapeHtml(scanOverlayText(url))}</div></div>`
			);
		})
		.join("");
}

// one inline <audio> player per voice-note url in a message. preload="none" so a
// backlog of voice notes doesn't fetch every clip until the user hits play.
// url -> { title, image, site } once resolved, or null while a fetch is in flight /
// after one failed. Keyed by url rather than by message, so the same link posted
// twice costs one lookup.
const linkPreviews = new Map();

// A resolver bound to one message, for linkify: url -> card html, or "" to leave
// the plain link alone. Every surface that draws message text builds one of these,
// so chat, notes and DM threads all unfurl the same way.
//
// `id` scopes the blur-reveal key, so revealing one card's thumbnail doesn't
// reveal every copy of that link in the feed.
function linkCardResolver(id, pubkey = "") {
	let drawn = 0;
	const done = new Set();
	return (url) => {
		if (drawn >= MAX_LINK_PREVIEWS) return "";
		if (isDirectMediaUrl(url)) return ""; // already drawn as media
		// the same link twice gets one card and then a plain link: a second identical
		// card is noise, and silently dropping the repeat would lose the link
		if (done.has(url)) return "";
		// kicked off from HERE rather than from any one caller, and only for urls that
		// actually made it into the rendered text - a collapsed wall shouldn't send us
		// chasing ten unfurls nobody is looking at. It dedups by url, so being called
		// on every repaint costs nothing.
		ensureLinkPreview(url);
		const html = linkCardHtml(url, `${id}:link:${url}`, pubkey);
		if (!html) return "";
		done.add(url);
		drawn++;
		return html;
	};
}

// a card for one link, if we have anything to show for it. Rendered from cache
// only - the fetch is kicked off separately and re-renders the row when it lands,
// so drawing a message never waits on the network.
function linkCardHtml(url, key, pubkey = "") {
	const yt = youtubeId(url);
	const got = linkPreviews.get(url);

	// A url that turned out to BE the media, rather than a page describing some.
	//
	// A client can only type a link by its extension, and plenty of urls carry none -
	// a cdn serving by id, a thumbnail endpoint, a filename hidden in the query. The
	// api is fetching the link anyway to build a card, and the response headers say
	// what it is, so it reports that instead (see mediaKindOf in api/preview.mjs).
	//
	// Drawn through the same renderers an extension-typed link uses, so this arrives
	// with the blur setting, the reveal tap, preload="none" and the phone-safe video
	// attributes already applied rather than reimplemented. The url used is the one
	// the api ENDED on, so the browser does not walk a redirect chain the server has
	// already followed.
	if (got && got.kind) {
		const src = got.url || url;
		if (got.kind === "image") return renderImagePreviews({ id: key, pubkey, images: [src] });
		if (got.kind === "video") return renderVideoPreviews({ id: key, pubkey, video: [src] });
		if (got.kind === "audio") return renderAudioPreviews({ audio: [src] });
		return "";
	}
	// the derived youtube thumbnail WINS over a fetched one. It needs nobody, it can't
	// be stale, and it's the same picture the fetch would have gone and found - so
	// letting the api's answer replace it would trade a free correct image for a
	// round-trip to get the same thing.
	const image = (yt ? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` : "") || got?.image || "";
	const title = got?.title || "";
	const site = got?.site || (() => {
		try {
			return new URL(url).hostname.replace(/^www\./, "");
		} catch {
			return "";
		}
	})();
	if (!image && !title) return ""; // nothing worth a card; the bare link stands

	// the thumbnail obeys the same blur setting as an inline image: a preview picture
	// is exactly the "surprise image from a stranger" case that setting is for, and
	// its being small doesn't change what it can be.
	const hidden = mediaBlurred(pubkey) && !revealedImages.has(key) && verdictFor(image) !== "safe";
	const thumb = image
		? `<span class="linkThumb${hidden ? " linkThumbCensored" : ""}"${hidden ? ` data-img-toggle="${escapeHtml(key)}" data-scan-url="${escapeHtml(image)}"` : ""}>` +
			`<img src="${escapeHtml(image)}" alt="" loading="lazy"></span>`
		: "";
	return (
		`<a class="linkCard" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">` +
		thumb +
		`<span class="linkCardText">` +
		(title ? `<span class="linkCardTitle">${escapeHtml(title)}</span>` : "") +
		(site ? `<span class="linkCardSite">${escapeHtml(site)}</span>` : "") +
		`</span></a>`
	);
}

// ask the api to unfurl a link, once, and redraw the rows showing it. Only with
// assist live - see the note above previewUrls. YouTube already has its thumbnail, so
// this is only chasing a title for it.
async function ensureLinkPreview(url) {
	if (liveSource !== "assist") return;
	if (!url || linkPreviews.has(url)) return;
	linkPreviews.set(url, null); // claim it, so a screenful of the same link asks once
	try {
		const res = await fetch(`${API_BASE}/api/preview?url=${encodeURIComponent(url)}`);
		// a burst of links can outrun the api's per-ip bucket. That's a "not now", not
		// a "there is nothing here", so give the claim back and let a later render ask
		// again - otherwise one busy moment would blank previews for the session.
		if (res.status === 429 || res.status >= 500) {
			linkPreviews.delete(url);
			return;
		}
		const data = await res.json();
		if (!data.ok || !data.preview) return; // stays null: asked, nothing to show
		linkPreviews.set(url, data.preview);
	} catch {
		linkPreviews.delete(url); // network blip, not a verdict
		return;
	}
	repaintLinkPreview(url);
}

// a card arriving has to reach wherever that link is currently drawn, which is no
// longer only the feed: notes and DM threads render the same card from the same
// cache, and they redraw wholesale rather than per-row.
function repaintLinkPreview(url) {
	for (const e of entries) {
		if (e.el && !e.system && previewUrls(e.text || "").includes(url)) rerenderEntryEl(e);
	}
	if (activeDmPubkey && dmGate.classList.contains("show")) renderDmThread();
	renderNotesSoon();
}

function renderVideoPreviews(entry) {
	if (!entry.video || !entry.video.length) return "";
	return entry.video
		.map((url, idx) => {
			const player = videoPlayerHtml(url);
			if (!mediaBlurred(entry.pubkey)) return `<div class="videoPreview">${player}</div>`;
			const key = `${entry.id}:v${idx}`; // "v" so a video never collides with the image at the same index
			if (revealedImages.has(key)) return `<div class="videoPreview">${player}</div>`;
			return (
				`<div class="videoPreview mediaPreview" data-img-toggle="${escapeHtml(key)}" data-video-url="${escapeHtml(url)}">` +
				`<div class="videoCensored"></div>` +
				`<div class="mediaCensorOverlay">${escapeHtml(t("message.reveal"))}</div></div>`
			);
		})
		.join("");
}

// --- the flair budget ---------------------------------------------------------
// A flaired row costs real frames, but not equally: see FLAIR_LIMITS in flair.js
// for why the allowance is PER FLAIR rather than one number for all of them. Four
// of the five are cheap enough to fill a screen with; plume starts to tell at
// about four on an ordinary phone.
//
// Whatever the allowance, only rows ON SCREEN spend it, and a row that isn't
// visible is parked regardless - it costs the same as a visible one and nobody is
// looking at it. Parked means the same cheap resting state reduced-motion readers
// get (see .flairQuiet): tint kept so the row still reads as flaired, everything
// that costs a frame dropped.
//
// The allowance follows the viewport rather than the buffer: scroll up into old
// messages and those become the live ones, because a hard "newest N only" rule
// would leave you looking at a screen of dead rows.
//
// Visibility comes from an IntersectionObserver rather than measuring offsetTop on
// scroll: the whole point is to save work, and reading layout for every flaired row
// on every scroll frame would hand back what the budget saves.
const flairVisible = new Set();
let flairBudgetQueued = false;

const flairObserver =
	typeof IntersectionObserver === "function"
		? new IntersectionObserver(
				(obs) => {
					for (const o of obs) {
						if (o.isIntersecting) flairVisible.add(o.target);
						else flairVisible.delete(o.target);
					}
					queueFlairBudget();
				},
				// a margin so a row entering from below is already animating by the time
				// it's actually on screen, instead of visibly switching on
				{ root: terminal, rootMargin: "150px 0px" },
			)
		: null;

// every rendered row is watched twice: for visibility (the flair budget) and for
// height changes (scroll anchoring, declared just below). Both observers are created
// at module load and only used from here, so a row is registered and released in one
// place instead of each feature growing its own bookkeeping.
function observeLine(el, entry) {
	watchTranslateLine(el, entry);
	if (flairObserver && el.classList.contains("flair")) flairObserver.observe(el);
	if (lineResizeObserver) lineResizeObserver.observe(el);
}

function unobserveLine(el) {
	if (!el) return;
	unwatchTranslateLine(el);
	if (flairVisible.delete(el)) queueFlairBudget(); // the next newest takes over
	if (flairObserver) flairObserver.unobserve(el);
	if (lineResizeObserver) lineResizeObserver.unobserve(el);
}

// --- scroll anchoring ---------------------------------------------------------------
//
// The reader's place in the log is a MESSAGE, not a pixel offset.
//
// Chat is full of things that get taller after they're drawn: a picture whose bytes
// finally arrive, a link card that unfurls, a translation, a page of history. Any of
// them landing above the fold pushes everything below it down by its own height, and
// a reader who was looking at one line is abruptly looking at another. Scrolling
// through a backlog of pictures does it over and over - each one loads as it nears
// the viewport - which is the cascade that makes the feed feel like it's shoving you
// around.
//
// Chrome and Firefox do this natively (overflow-anchor) and do it better than we
// can, from inside layout. Safari implements none of it, which is exactly where the
// problem was reported. So this is a FALLBACK, not a replacement: measured side by
// side, running ours on top of a browser that already anchors is worse than running
// nothing - the two corrections interleave and land in the wrong place. Where the
// browser handles it, stay out of the way.
//
// The fallback works the way the spec does: note which row is at the top of the view
// and how far into it we are, then after anything changes size put that row back.
//
// Rows BELOW the anchor still move, and should - if a picture between them and the
// reader gets taller, the distance between them really did grow. What must never
// move is the row being read.
function browserAnchorsScroll() {
	if (typeof CSS === "undefined" || !CSS.supports || !CSS.supports("overflow-anchor", "auto")) return false;
	// a stylesheet can switch it off; then it's ours to do after all
	return getComputedStyle(terminal).overflowAnchor !== "none";
}

const manualScrollAnchoring = !browserAnchorsScroll();
let scrollAnchor = null; // { el, offset } - offset is the row's top relative to the view's

const lineResizeObserver =
	manualScrollAnchoring && typeof ResizeObserver === "function"
		? new ResizeObserver(() => {
				// a row changed height. Whether it was above the reader (and therefore moved
				// them) or below (and didn't) falls out of the arithmetic.
				restoreScrollAnchor();
			})
		: null;

// the topmost row still touching the viewport, and how far above the fold it starts.
// Entries are in document order, so the first row whose bottom is past the view's top
// edge is the one being read.
//
// Measured with rects rather than offsetTop, which is relative to the nearest
// POSITIONED ancestor - not to the scroller. #terminal isn't positioned, so offsetTop
// carries the topbar's height as a constant, and comparing it against scrollTop
// selected a row about fifty pixels too early: reliably the picture above the line
// the reader was on. Holding that row still is the one thing guaranteed to shove
// them, since it's the row that grows.
function captureScrollAnchor() {
	if (!manualScrollAnchoring) return;
	// pinned to the bottom is its own anchor, and the stronger one - a live channel
	// should keep showing the newest line, not hold position against it.
	if (isNearBottom()) {
		scrollAnchor = null;
		return;
	}
	// The first row whose bottom is below the top of the view - found by BINARY SEARCH
	// over the rows in the document, which are in screen order by construction. This
	// runs on every scroll event, and it used to walk the rows from the top measuring
	// each one until it reached the screen: a reader a few hundred rows down paid a
	// few hundred measurements per event, on exactly the browsers (ios safari) that
	// need this function at all.
	const viewTop = terminal.getBoundingClientRect().top;
	const rows = terminal.children;
	let lo = 0;
	let hi = rows.length - 1;
	let found = null;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const rect = rows[mid].getBoundingClientRect();
		if (rect.bottom > viewTop) {
			found = { el: rows[mid], offset: rect.top - viewTop };
			hi = mid - 1;
		} else lo = mid + 1;
	}
	scrollAnchor = found;
}

// where our own last correction left the scroller. The anchor must NOT be re-read
// from a scroll we caused: a correction can be clamped short when the content that is
// about to grow hasn't grown yet, and re-capturing from the clamped position bakes
// that shortfall in permanently instead of finishing the remainder on the next pass.
//
// A position rather than a count of pending events, because the browser coalesces
// many scrollTop writes in a frame into ONE scroll event - counting them over-counts,
// and the surplus then swallows the reader's own scrolls, pinning the anchor to
// wherever it was minutes ago.
let anchorScrollTop = -1;

// A scroll gesture (or the momentum after it) is in flight. Writing scrollTop during
// one is what makes an iOS flick die mid-air: the scroller is running off the main
// thread and an assignment yanks it back, which reads as the app locking up. Nothing
// is worth that, so a correction is simply skipped while the reader is moving - the
// anchor is re-read when they stop, and the space reserved for pictures means there
// is usually nothing to correct anyway.
const SCROLL_SETTLE_MS = 140;
let lastScrollAt = 0;
const scrollInFlight = () => Date.now() - lastScrollAt < SCROLL_SETTLE_MS;

// The touch itself, not just the scrolling it produces. A scroll event arrives a
// frame or more after the finger lands, and pictures finishing inside that gap were
// still able to get a write in - right at the start of the flick, which is the worst
// moment for one. These are passive, so they cost the gesture nothing.
for (const ev of ["touchstart", "touchmove", "touchend"]) {
	terminal.addEventListener(
		ev,
		() => {
			lastScrollAt = Date.now();
		},
		{ passive: true },
	);
}

function restoreScrollAnchor() {
	if (scrollInFlight()) return;
	// pinned to the bottom means the BOTTOM is the anchor. Following a new line is the
	// append path's job, but content growing above with no new line to follow would
	// otherwise push the reader off the bottom they were sitting on, and nothing else
	// would bring them back.
	if (autoScroll) {
		scrollToBottom();
		return;
	}
	if (!scrollAnchor) return;
	const { el, offset } = scrollAnchor;
	// the anchored row was dropped from the buffer; there's nothing to hold onto and
	// guessing would be worse than leaving the view alone.
	if (el.parentNode !== terminal) {
		scrollAnchor = null;
		return;
	}
	// how far the row has drifted from where it was, and scroll by exactly that. A
	// relative correction is also what makes a CLAMPED one safe: if the content that
	// is about to grow hasn't grown yet there may be nowhere to scroll to, and the
	// next pass simply finishes the remainder.
	const drift = el.getBoundingClientRect().top - terminal.getBoundingClientRect().top - offset;
	// sub-pixel churn isn't worth a write - assigning scrollTop can interrupt a
	// momentum scroll, so it's only done when there's a real shift to undo.
	if (Math.abs(drift) < 1) return;
	terminal.scrollTop += drift;
	// reads back CLAMPED, so this records where we actually ended up
	anchorScrollTop = terminal.scrollTop;
}

// An image's height is unknown until it loads, so every one of them is a height
// change waiting to happen. "load" doesn't bubble but it does capture, so one
// listener here catches every picture, avatar and preview thumbnail in the feed
// without any of them having to know about this.
if (manualScrollAnchoring) {
	terminal.addEventListener("load", restoreScrollAnchor, true);
	terminal.addEventListener("error", restoreScrollAnchor, true); // a broken image collapses too
}

// Learn every picture's real size the first time it's seen, on every browser - this
// is what makes the NEXT render of it claim exactly the right space instead of
// guessing. Also swaps the guessed box for the true one now that it's known.
terminal.addEventListener(
	"load",
	(e) => {
		const img = e.target;
		if (!img || img.tagName !== "IMG" || !img.naturalWidth) return;
		rememberImageSize(img.getAttribute("src"), img.naturalWidth, img.naturalHeight);
		if (img.dataset.imgGuess) {
			delete img.dataset.imgGuess;
			img.setAttribute("width", img.naturalWidth);
			img.setAttribute("height", img.naturalHeight);
		}
	},
	true,
);

// How far a row has settled, for the flairs that do (see flairAges): 0 for the newest one
// drawn, a step more for each above it. `rows` is [element, flair], newest first.
// A row eases between steps, but only once it has been given one: a backlog is drawn
// already settled, not as a wall of signs going out.
function ageFlairs(rows) {
	const seen = new Map();
	for (const [el, flair] of rows) {
		const last = flairAges(flair);
		if (!last) continue;
		const n = seen.get(flair) || 0;
		seen.set(flair, n + 1);
		const age = String(Math.min(n, last));
		if (el.dataset.flairAge === age) continue;
		el.classList.toggle("flairAging", !!el.dataset.flairAged);
		el.dataset.flairAge = age;
		el.dataset.flairAged = "1";
	}
}

// coalesce to one pass per frame: a scroll can fire dozens of observer callbacks
function queueFlairBudget() {
	if (flairBudgetQueued) return;
	flairBudgetQueued = true;
	requestAnimationFrame(() => {
		flairBudgetQueued = false;
		applyFlairBudget();
	});
}

function applyFlairBudget() {
	// two ways to an allowance of zero for everything: the reader's own reduced-motion
	// preference, or the settings toggle. Same parked state either way.
	const quietAll =
		!getFlairFxEnabled() || !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

	// Candidates are split into rows actually on screen and rows only inside the
	// observer's margin, and the on-screen ones are served first. Ranking purely by
	// recency looks right at the bottom of the log - newest IS what you're watching -
	// but breaks the moment you scroll up: the newest candidates are then the ones
	// just past the fold, and the allowance gets spent below the screen on rows you
	// can't see. Within each band newest still wins.
	//
	// Only candidates are measured, and the observer's margin bounds that to roughly
	// a screenful, so this stays a small read rather than a walk of the whole buffer.
	// Rects, for the same reason pickFxTarget uses them: offsetTop is measured from
	// #app (the nearest positioned ancestor - #terminal isn't one) and so carries the
	// topbar's height, while scrollTop is in the scroller's own coordinates. Comparing
	// them slid this window by that much and mis-sorted the rows nearest the fold.
	const box = terminal.getBoundingClientRect();
	const onScreen = [];
	const nearby = [];
	const flaired = [];
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		const el = entry.el;
		if (!el || !entry.flair) continue;
		flaired.push([el, entry.flair]);
		if (quietAll || !flairVisible.has(el)) {
			el.classList.add("flairQuiet");
			continue;
		}
		const r = el.getBoundingClientRect();
		(r.bottom > box.top && r.top < box.bottom ? onScreen : nearby).push(entry);
	}

	ageFlairs(flaired);

	// each flair spends its own allowance, so a screenful of stars never crowds out
	// the plume rows and a flood of plume never starves anything else
	const used = new Map();
	const claim = (entry) => {
		if (Number(entry.el.dataset.flairAge) > 0) return false; // settled: its motor is off
		const cap = flairLimit(entry.flair);
		if (!cap) return true; // 0 = unlimited
		const n = used.get(entry.flair) || 0;
		if (n >= cap) return false;
		used.set(entry.flair, n + 1);
		return true;
	};
	for (const band of [onScreen, nearby]) {
		for (const entry of band) entry.el.classList.toggle("flairQuiet", !claim(entry));
	}
}

// renders one entry's DOM node into the terminal at the correct chronological
// position among the other currently-visible (filter-matching) entries.
// `animate` plays the arrival fade - live inserts only, so rerenders (channel
// hops, repaints) never re-animate the whole backlog.
function renderEntryDom(entry, animate = false) {
	// an entry that is no longer buffered has nothing to be positioned against: the
	// sibling scan below would start from index 0 and hang it off the first rendered
	// line instead, so a run of them stacks up in arrival order. Bail rather than
	// draw something in the wrong place.
	const idx = entries.indexOf(entry);
	if (idx === -1) return;

	const div = document.createElement("div");
	div.className = mentionShown(entry) ? "line mention" : "line";
	if (animate) div.className += " arrive";
	// bold "you" only in the orange self-view; with profiles on you blend in as a
	// normal peer (bolding stays tied to the same signal as the orange color).
	if (entry.mine && !profilesActive()) div.className += " mine";
	if (entry.system) div.className += " system";
	// the sender's flair themes the whole row (pure-CSS ambient effect, see flair.js)
	applyFlairClass(div, entry);
	if (entry.mentionTint && mentionShown(entry)) div.style.background = entry.mentionTint;
	// the #geo prefix is redundant in a focused channel (every line is that
	// channel), so only prepend it in global view. messageHtml also handles the
	// censored-message placeholder.
	div.innerHTML = messageHtml(entry);
	entry.el = div;

	let nextEl = null;
	for (let i = idx + 1; i < entries.length; i++) {
		if (entries[i].el) {
			nextEl = entries[i].el;
			break;
		}
	}

	// parked on arrival: the budget pass runs a frame later, and a burst of rows
	// animating at full cost for that frame is exactly what this is here to stop.
	// Whichever of them the budget picks is un-parked immediately after.
	if (div.classList.contains("flair")) div.classList.add("flairQuiet");
	if (flairAges(entry.flair)) div.dataset.flairAge = animate ? "0" : String(flairAges(entry.flair));
	if (animate) div.dataset.flairAged = "1";

	if (nextEl) terminal.insertBefore(div, nextEl);
	else terminal.appendChild(div);
	observeLine(div, entry);
	// inline avatar: if profiles are on and we don't know this author yet, fetch their
	// profile and repaint the line once it (maybe) has an avatar. Asked when a line is
	// DRAWN, not when it arrives: a backlog holds hundreds of people nobody is looking at.
	if (!entry.system && !entry.action && entry.pubkey && profilesActive() && !profileCache.has(entry.pubkey)) {
		fetchProfile(entry.pubkey).then((p) => {
			if (p && p.hasAvatar && entry.el) rerenderEntryEl(entry);
		});
	}
	// a live arrival, now in the document: a theme may animate it (matrix-neo decodes it)
	if (animate) themeEvent("line", { el: div, mine: !!entry.mine, system: !!entry.system });
}

function isNearBottom() {
	return terminal.scrollTop + terminal.clientHeight >= terminal.scrollHeight - NEAR_BOTTOM_PX;
}

function scrollToBottom() {
	terminal.scrollTop = terminal.scrollHeight;
}

// PINNED TO THE BOTTOM, ONCE PER FRAME.
//
// Reading scrollHeight forces the browser to lay out the whole log, and an arriving
// message used to do that immediately - so a burst of twenty messages was twenty full
// layouts of a column hundreds of rows tall, inside one frame, to end up in the one
// place a single scroll would have put it. Measured at phone speed that was nearly
// half the cost of every message. Arrivals now only ASK to be pinned; the scroll
// happens once, in the next frame, after everything that landed is in the document.
//
// stickRaf doubles as "a pin is pending": the scroll handler must not conclude the
// reader has left the bottom just because rows were appended and the pin has not run.
let stickRaf = 0;
function scheduleStick() {
	if (stickRaf) return;
	stickRaf = requestAnimationFrame(() => {
		stickRaf = 0;
		if (!autoScroll) return;
		trimRenderedRows();
		scrollToBottom();
	});
}

// Rows above the drawn window's size are taken out of the DOCUMENT (never the buffer)
// from the top. Only ever called while pinned to the bottom, where the top of the log
// is far off screen and nothing the reader can see moves; a reader scrolled up is left
// alone, for the same reason the buffer cap waits for them (see insertEntry).
function trimRenderedRows() {
	let extra = terminal.children.length - RENDER_MAX;
	if (extra < 40) return; // in batches, not a row per message
	const cut = new Set();
	for (let el = terminal.firstElementChild; el && extra > 0; el = el.nextElementSibling, extra--) cut.add(el);
	let floor = 0;
	for (const entry of entries) {
		if (!entry.el) continue;
		if (cut.has(entry.el)) {
			unobserveLine(entry.el);
			entry.el.remove();
			entry.el = null;
		} else {
			floor = entryOrd(entry); // the first row left standing is the new edge
			break;
		}
	}
	if (floor) renderFloor = floor;
}

// The other direction: the reader reached the top of what is drawn, and there is more
// in the buffer. One page, inserted above, with the view held where it was - measured
// from the BOTTOM, which does not move when rows are added above (the same trick the
// guild pager uses, and it holds whether or not the browser anchors scrolling itself).
function renderOlderRows() {
	if (!renderFloor) return;
	const older = [];
	for (const entry of entries) {
		if (entryOrd(entry) >= renderFloor) break;
		if (!entry.el && entryVisible(entry)) older.push(entry);
	}
	if (!older.length) {
		renderFloor = 0;
		return;
	}
	const page = older.slice(-RENDER_PAGE);
	const fromBottom = terminal.scrollHeight - terminal.scrollTop;
	for (const entry of page) renderEntryDom(entry);
	renderFloor = page.length < older.length ? entryOrd(page[0]) : 0;
	terminal.scrollTop = terminal.scrollHeight - fromBottom;
}

function updateNewMessagesBar() {
	if (unreadCount <= 0) {
		newMessagesBar.hidden = true;
		return;
	}
	newMessagesBar.hidden = false;
	newMessagesBar.textContent = t("message.new_messages", { count: unreadCount });
}

function clearUnread() {
	unreadCount = 0;
	updateNewMessagesBar();
}

function jumpToBottom() {
	setAutoScroll(true);
	clearUnread();
	scrollToBottom();
}

// WHERE THE READER WAS, across a rerender that changes which rows exist.
//
// NOT the scrollAnchor pair above, and the difference is the whole reason this exists:
// that one holds a reader still while a picture loads and grows, so it anchors to an
// ELEMENT and gives up the moment that element leaves the buffer. rerenderTerminal sets
// innerHTML to "" - every element leaves the buffer, every time - so an element anchor
// is dead before it can be redeemed. This one anchors to an ENTRY, which outlives the
// row drawn for it.
//
// Not a scrollTop either, and not a distance from either end: toggling the whitelist adds
// or removes rows THROUGHOUT the history, so both ends move and any offset measured
// against them is meaningless by the time the rerender lands. The guild pager's "distance
// from the bottom" trick works only because prepending grows the buffer at one end.
function captureFilterAnchor() {
	// Already at the bottom: that IS the position, and it stays the position however
	// many rows appear or vanish. Anchoring to the last row instead would leave a reader
	// who was pinned to live chat one row short of it.
	if (isNearBottom()) return { bottom: true };
	const top = terminal.getBoundingClientRect().top;
	for (const entry of entries) {
		if (!entry.el) continue;
		const r = entry.el.getBoundingClientRect();
		// the first row whose foot is below the fold - i.e. the one being read
		if (r.bottom > top) return { id: entry.id, ord: entryOrd(entry), delta: r.top - top };
	}
	return { bottom: true };
}

function restoreFilterAnchor(anchor) {
	if (!anchor || anchor.bottom) {
		jumpToBottom();
		return;
	}
	let el = entries.find((e) => e.id && e.id === anchor.id)?.el || null;
	// The anchor row may be gone - filtered out by the very toggle we are restoring
	// across, which is the ordinary case when turning the whitelist ON. Fall FORWARD to
	// the next surviving row rather than back: the reader was moving down through
	// history, and landing them above where they were re-reads what they just read.
	if (!el) {
		for (const e of entries) {
			if (e.el && entryOrd(e) >= anchor.ord) {
				el = e.el;
				break;
			}
		}
	}
	if (!el) {
		jumpToBottom(); // nothing after the anchor survived: the bottom is all there is
		return;
	}
	const top = terminal.getBoundingClientRect().top;
	terminal.scrollTop = Math.max(0, terminal.scrollTop + (el.getBoundingClientRect().top - top) - anchor.delta);
	// They were reading history before and still are. jumpToBottom is the only thing
	// that sets this true, and not calling it is what leaves it alone.
	setAutoScroll(false);
}

// rebuilds the visible terminal from `entries` under the current filter -
// used when entering/exiting a focused channel.
//
// `anchor` is a captureScrollAnchor() taken BEFORE whatever changed the filter. Without
// one the view jumps to the bottom, which is right for entering a channel (a new view
// starts at its newest line) and wrong for a filter thrown mid-scroll.
// THE DRAWN WINDOW. Entries older than this ordinal are in the buffer but not in the
// document; 0 means everything visible is drawn. Reset by every full rerender, moved
// down by renderOlderRows and up by trimRenderedRows.
let renderFloor = 0;

function rerenderTerminal({ anchor = null } = {}) {
	// channels mode is a property of the global view: entering or leaving a room
	// swaps the list and the feed (deferred - syncChannelsView may call back in here)
	queueMicrotask(syncChannelsViewIfChanged);
	for (const entry of entries) if (entry.el) unobserveLine(entry.el);
	terminal.innerHTML = "";
	for (const entry of entries) entry.el = null;
	const visible = entries.filter(entryVisible);
	// the newest RENDER_MAX - or, for a reader holding a place further back, everything
	// from that place on, so the row they were looking at is there to return to
	let from = Math.max(0, visible.length - RENDER_MAX);
	if (anchor && !anchor.bottom) {
		const at = visible.findIndex((e) => entryOrd(e) >= anchor.ord);
		if (at !== -1) from = Math.min(from, Math.max(0, at - 20));
	}
	renderFloor = from > 0 ? entryOrd(visible[from]) : 0;
	for (let i = from; i < visible.length; i++) renderEntryDom(visible[i]);
	// the anchored bar is not an entry, so it is not redrawn by the loop above - but it
	// does follow the view, and this is the one place every view change passes through
	renderQuietBar();
	// ...and so does the whitelist switch, which reports the state of the view it is
	// floating over and is therefore a different button in a channel than in the feed.
	updateWlPill();
	// ...and so do the censor fades, for the same reason and through the same door.
	// Which censored lines have a placeholder on screen is a fact about the VIEW now
	// (see inGlobalFeed), so entering a channel is what starts them counting down and
	// leaving is what calls them off - and neither of those is an event the timers would
	// otherwise hear about.
	for (const entry of entries) syncCensorTimer(entry);
	if (anchor) restoreFilterAnchor(anchor);
	else jumpToBottom();
}

// the key entries are ordered by: milliseconds, not the seconds nostr's created_at
// carries. A relay answering a backlog query returns the most recent events and
// commonly sends them newest-first, so anything that shares a created_at second
// with its neighbours - a normal fast exchange - would otherwise land in arrival
// order, i.e. backwards. Guild messages seal a millisecond stamp inside their
// payload for exactly this; everything else falls back to its second, which leaves
// live chat ordered by arrival as before.
function entryOrd(entry) {
	return entry.ms || entry.ts * 1000;
}

// --- the whitelist's own history bucket ----------------------------------------------
//
// The everyday buffer is a firehose: MAX_LINES lines, the oldest going as new ones
// arrive, and on the server a short per-channel depth. Somebody on your whitelist
// speaking in a busy hour used to be swept out with everyone else. Now their lines have
// a bucket of their own, in memory AND on disk:
//   - in memory, they are not counted against MAX_LINES and only give way to newer
//     whitelisted lines past WL_LINES (see trimBuffer);
//   - on disk, the newest WL_KEEP of their signed events are kept in localStorage and
//     replayed at launch (restoreWlHistory) - so a reload, or a server buffer that
//     already let them go, no longer loses them. Only newer whitelisted messages push
//     older ones out; nothing else touches it.
// "Whitelisted" is the same question the WL switch asks (isWhitelisted): your own list,
// your favorites, and the instance list you were seeded with. Someone you take off it
// stops being protected - their kept lines are simply not replayed.
const WL_LINES = 1000; // whitelisted lines held in memory, on top of MAX_LINES
const WL_KEEP = 600; // whitelisted events kept on disk across reloads
const STORAGE_WL_HISTORY = "glub_wl_history_v1";

function entryInWlBucket(e) {
	return !!e && !e.system && !e.guild && !!e.pubkey && isWhitelisted(e.pubkey);
}

// id -> signed event, newest WL_KEEP by created_at
const wlHistory = (() => {
	const out = new Map();
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_WL_HISTORY) || "[]");
		if (Array.isArray(raw)) for (const ev of raw) if (ev && typeof ev.id === "string" && typeof ev.sig === "string") out.set(ev.id, ev);
	} catch {}
	return out;
})();
let wlHistorySaveTimer = null;

function keepWlHistory(ev) {
	if (!ev?.id || wlHistory.has(ev.id) || !isWhitelisted(ev.pubkey)) return;
	wlHistory.set(ev.id, ev);
	if (wlHistory.size > WL_KEEP) {
		// the oldest go - and only ever because newer whitelisted ones arrived
		const keep = [...wlHistory.values()].sort((x, y) => y.created_at - x.created_at).slice(0, WL_KEEP);
		wlHistory.clear();
		for (const e of keep) wlHistory.set(e.id, e);
	}
	if (wlHistorySaveTimer) return;
	wlHistorySaveTimer = setTimeout(() => {
		wlHistorySaveTimer = null;
		try {
			localStorage.setItem(STORAGE_WL_HISTORY, JSON.stringify([...wlHistory.values()]));
		} catch {} // quota: this session still holds it in memory
	}, 2000);
}

// At launch: put the kept lines back, oldest first, through the ordinary ingest - so
// every filter still applies (a block, the censor, a key since taken off the list) and
// a relay or the api handing the same event over later is the duplicate it should be.
// Historical (live=false), so nobody's rate limit is spent replaying it, and with no
// source relay, so the geofilter has nothing to judge.
function restoreWlHistory() {
	const evs = [...wlHistory.values()].sort((x, y) => x.created_at - y.created_at);
	return replay(evs, (ev) => {
		if (!isWhitelisted(ev.pubkey) || seen.has(ev.id)) return;
		if (verifyEvent(ev)) ingestEvent(ev, false, "");
	});
}

// Enforce both caps. The everyday bucket gives up its oldest line - one the current view
// is not showing, if there is one - and the whitelist bucket only ever loses its own
// oldest, and only once it is past WL_LINES.
function trimBuffer(arrival) {
	// under both caps whatever the split - the common case, answered without a walk
	if (entries.length <= Math.min(MAX_LINES, WL_LINES)) return;
	let wl = 0;
	// lines per ROOM in the general bucket: the room holding the most gives one up first
	// (see below). A guild is its own room; chrome with no room shares "".
	const roomOf = (e) => (e.guild ? "g:" + e.guild : e.geo || "");
	const perRoom = new Map();
	const inWl = new Set(); // asked once a line, not again for every line that goes
	for (const e of entries) {
		if (entryInWlBucket(e)) wl++, inWl.add(e);
		else if (e !== arrival) perRoom.set(roomOf(e), (perRoom.get(roomOf(e)) || 0) + 1);
	}
	let rest = entries.length - wl;
	// the channel being read has an allowance of its own, on top of everybody else's
	const here = focusedGeo && !focusedGuild ? focusedGeo : null;
	const cap = MAX_LINES + (here ? Math.min(perRoom.get(here) || 0, CHANNEL_LINES) : 0);
	while (rest > cap || wl > WL_LINES) {
		const fromWl = wl > WL_LINES;
		// THE LOUDEST ROOM PAYS. The general bucket used to drop its oldest line overall,
		// so a flood into one channel - or a spray across hundreds - pushed every quiet
		// room's history out of memory: the room still showed on the list, and opened
		// empty. Now the line goes from whichever room holds the most, so a flood eats
		// its own backlog and a quiet conversation keeps what it said. (The server's
		// store has always been fair the same way: a depth per channel.)
		let loudest = null;
		if (!fromWl) {
			let most = -1;
			for (const [room, n] of perRoom) if (n > most && (room !== here || n > CHANNEL_LINES)) [loudest, most] = [room, n];
		}
		// Trim the oldest line the current view ISN'T showing, before touching
		// anything on screen. Trimming strictly by age looks right until you tune
		// into a guild: the guild's history is older than a buffer full of live
		// public chat, so every backlog line was dropped by the same call that added
		// it - and drawn anyway, from an index that no longer existed, which is what
		// put a whole guild's history on screen in arrival order.
		//
		// An unrendered entry is one the current filter hides (public chat while
		// you're in a guild, a muted channel), so it is the cheapest thing to lose.
		// The arrival itself is skipped: it hasn't been drawn yet, and evicting it
		// is the whole bug. If every line in the bucket is on screen there's nothing
		// cheap left, and the bucket's oldest goes.
		let vi = -1;
		let firstInBucket = -1;
		for (let i = 0; i < entries.length; i++) {
			const e = entries[i];
			if (e === arrival || inWl.has(e) !== fromWl) continue;
			if (loudest !== null && roomOf(e) !== loudest) continue;
			if (firstInBucket === -1) firstInBucket = i;
			if (!e.el) {
				vi = i;
				break;
			}
		}
		if (vi === -1) vi = firstInBucket;
		if (vi === -1) break; // nothing in that bucket but the arrival
		const oldest = entries.splice(vi, 1)[0];
		if (!oldest) break; // nothing left to give up
		if (fromWl) wl--;
		else {
			rest--;
			const k = roomOf(oldest);
			const left = (perRoom.get(k) || 1) - 1;
			if (left > 0) perRoom.set(k, left);
			else perRoom.delete(k);
		}
		sigBump(oldest, -1);
		// AND FORGET WE EVER SAW IT, so it can be fetched again.
		//
		// `seen` is what stops a message being drawn twice when six relays hand us the
		// same event. It outlived eviction, which quietly made the buffer a one-way
		// door: a line the cap dropped could never come back, because every later
		// fetch skipped it as a duplicate of something no longer on screen.
		seen.delete(oldest.id);
		if (oldest.el) {
			unobserveLine(oldest.el);
			oldest.el.remove();
		}
	}
}

// inserts a new entry in chronological order (relay backlog can arrive out of
// order), renders it if it matches the current channel filter, and evicts the
// oldest entry once the buffer exceeds MAX_LINES.
function insertEntry(entry) {
	const ord = entryOrd(entry);
	let lo = 0, hi = entries.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (entryOrd(entries[mid]) <= ord) lo = mid + 1;
		else hi = mid;
	}
	entries.splice(lo, 0, entry);
	sigBump(entry, 1);
	// a line that arrives already hidden starts its fade now - see syncCensorTimer.
	// Safe for every kind of entry: system rows are never censored, so this no-ops.
	syncCensorTimer(entry);

	// The buffer cap is a memory bound, not a deadline. Enforcing it while someone is
	// reading history deletes rows ABOVE them, and everything below slides up by the
	// height of whatever just vanished - mid-flick, that reads as the app snatching
	// the page away. Nothing bad happens from carrying a few hundred extra lines for
	// as long as they're up there; the cap is enforced the moment they return to the
	// bottom, when there is nothing on screen for it to disturb.
	//
	// TWO BUCKETS. Lines from people on your whitelist are counted apart from everything
	// else and held to a cap of their own (WL_LINES): the firehose can fill its bucket
	// and spill as fast as it likes and never take one of them with it. The only thing
	// that pushes a whitelisted line out is newer whitelisted lines. See wlHistory below
	// for the half of this that survives a reload.
	const holdBuffer = (!autoScroll || replaying > 0) && entries.length < (MAX_LINES + WL_LINES) * 2;
	if (!holdBuffer) trimBuffer(entry);

	// the moment a cluster crosses into broadcast-spam territory, pull its already-
	// rendered copies out of the global feed (later copies simply won't render). in
	// a channel we're not filtering, so this only matters in the global view. the
	// flagged set makes the sweep run once per signature, not on every later copy.
	if (!focusedGeo && entry.sig && !flaggedSpamSigs.has(entry.sig) && isGlobalSpam(entry)) {
		flaggedSpamSigs.add(entry.sig);
		if (flaggedSpamSigs.size > 500) flaggedSpamSigs.clear();
		for (const e of entries) {
			if (e.sig === entry.sig && e.el) {
				unobserveLine(e.el);
				e.el.remove();
				e.el = null;
			}
		}
	}

	// older than the drawn window: buffered, and drawn when the reader scrolls up to it
	// (and a page of a channel's history waits until all of it is in: see drawHeldRows)
	const paged = channelPager?.loading && entry.geo === channelPager.geo && entry.ts < channelPager.before;
	if (entryVisible(entry) && !paged && !(renderFloor && ord < renderFloor)) {
		renderEntryDom(entry, true);
		if (autoScroll) {
			scheduleStick();
		} else if (!guildHistoryLoading) {
			// a page of history lands ABOVE the reader, not below: counting it as
			// unread would announce "150 new messages" for a backlog they asked for.
			unreadCount += 1;
			updateNewMessagesBar();
		}
	}

	if (focusedGeo && !entry.system && entry.geo === focusedGeo) {
		updateFocusedUserCount();
		renderTopbar();
	}
}

// low-level: push an ephemeral system entry with pre-built html. these auto-
// dismiss with a short fade so hopping between channels doesn't pile up a wall of
// stale notices. `ttl` (ms) overrides how long it persists before fading; omit it
// for the default. The "beginning of chat" barrier is inserted directly (not
// here) and is intentionally not affected.
function pushSystem(html, ttl = SYSTEM_TTL_MS, room = null, brief = "") {
	const geo = (room && room.geo) || null;
	const entry = {
		ts: Date.now() / 1000,
		// The room comes in with the row, and it has to.
		//
		// insertEntry asks entryVisible whether to draw this, and it asks IMMEDIATELY.
		// Callers used to push the row and then say which channel it belonged to on the
		// next line, by which point the decision was long made - against an entry that
		// still looked like roomless chrome, which belongs in every view. So a board
		// arriving while you were reading somewhere else was drawn on the spot and only
		// went away at the next full redraw.
		geo,
		guild: room && room.guild ? room.guild : undefined,
		// ...and the channel chip lives HERE rather than inside `html`, so messageHtml
		// can leave it off inside a focused channel exactly as it does for a message.
		// Baked into the html it would be frozen at the moment the row was built, and
		// would go on naming a channel to somebody already standing in it.
		geoPrefix: geo ? geoChipHtml(geo) : "",
		system: true,
		pubkey: null,
		html,
		// What this row collapses to in the GLOBAL feed, if anything. Kept beside the
		// full html rather than baked in, for the same reason geoPrefix is: which one
		// to draw is a question about where the READER is standing, and that changes
		// under a row that was built once.
		brief,
		el: null,
	};
	insertEntry(entry);
	setTimeout(() => dismissEntry(entry), ttl);
	return entry;
}

// a one-line status notice in bitchat's emote style (* muted text *). `ttl` (ms)
// optionally overrides the default lifetime.
function appendSystem(text, ttl) {
	// an upload on its way to a stream's room reports into that room: the feed these
	// notices normally land in is behind the live page, where nobody would see them
	if (liveUploads > 0 && liveGate.classList.contains("show")) liveChatNote(text);
	const ts = Date.now() / 1000;
	pushSystem(`<span class="ts">* ${escapeHtml(text)} *</span>${timeTag(ts)}`, ttl);
}

// A system notice whose text goes through richBody, so "{{settings}}" becomes a
// real button and a "#geohash" becomes tappable. appendSystem escapes everything,
// which is right for a status blip but wrong for a notice whose whole point is to
// hand you the thing it is talking about.
function appendSystemRich(text, ttl) {
	const ts = Date.now() / 1000;
	pushSystem(`<span class="ts">* ${richBody(String(text))} *</span>${timeTag(ts)}`, ttl);
}

// fade an entry out and drop it from the log. No-ops if it's already gone (e.g.
// pruned by MAX_LINES or cleared on a channel switch).
function dismissEntry(entry) {
	if (entry?.id) clearCensorTimer(entry.id);
	const idx = entries.indexOf(entry);
	if (idx === -1) return;
	entries.splice(idx, 1);
	sigBump(entry, -1); // keep the spam-cluster count in step (no-op for signature-less system entries)
	const el = entry.el;
	if (!el) return;
	el.classList.add("fading");
	unobserveLine(el);
	setTimeout(() => el.remove(), SYSTEM_FADE_MS);
}

function pubkeyRgb(pubkey) {
	// "you" render in the reserved self color - bitchat's orange, or the active
	// theme's own (tron hands you clu's orange, matrix a white glow...) - but only
	// until nostr profiles are active. once your identity is legible (avatar/name/
	// npub on show), you appear in your real per-key color, exactly as everyone
	// else already sees you.
	if (pubkey.toLowerCase() === identity.pk.toLowerCase() && !profilesActive()) {
		const self = activeTheme().self;
		return self ? hexToRgb(self) : SELF_RGB;
	}
	return peerRgb(pubkey);
}

function pubkeyColor(pubkey) {
	const { r, g, b } = pubkeyRgb(pubkey);
	return `rgb(${r}, ${g}, ${b})`;
}

// translucent version of the sender's color, for tinting their mention highlight
function pubkeyTint(pubkey) {
	const { r, g, b } = pubkeyRgb(pubkey);
	return `rgba(${r}, ${g}, ${b}, 0.16)`;
}

// `ms` is an optional millisecond send-time, carried only by guild messages (see
// entryOrd) - it orders a burst that shares one created_at second.
// `live` is threaded through only so a ping can tell news from a backlog replay (see
// notePing): reconnecting must not re-announce every mention of the last hour.
// `source` is the relay that handed us THIS copy - see the `relay` field below.
function renderEvent(ev, guildFreq = "", ms = 0, live = true, source = "") {
	// bitchat 2.0's reactions are chat messages of their own - "[react:<id8>:<emoji>]"
	// - which are a fact about another line, never a line themselves
	if (ev.kind === CHAT_KIND && !guildFreq) {
		const wire = parseWireReaction(ev.content);
		if (wire) return void applyWireReaction(ev, wire);
	}
	for (const p of videoPosters(ev)) noteVideoPoster(p.url, p.image); // a still for its video, if it names one
	const geo = channelKeyOf(ev) || "?";
	const who = getName(ev) || "anon";
	const tag = ev.pubkey.slice(-4);
	const text = String(ev.content || "").slice(0, HARD_MAX_MSG_LEN);
	const color = pubkeyColor(ev.pubkey);

	// Does this line get one of its channel's seats in the global feed? Asked here,
	// once, and carried on the entry from then on - the seat is spent by asking.
	//
	// Your own messages never lose theirs: whatever else the feed is doing, watching
	// your own line fail to appear reads as the app being broken. A guild isn't part
	// of the global feed at all, so it has no share to be over.
	const mine = ev.pubkey.toLowerCase() === identity.pk.toLowerCase();
	// a line arriving now (not history being replayed) - for a theme that reacts to
	// the room's pace (fallout's rad meter)
	if (live) themeEvent("message", { mine });

	// Every message teaches us about its channel, including the ones we are about to
	// hush - which is what lets a hushed room earn its way back in. Establishment is
	// measured on traffic OBSERVED, never on traffic displayed, so a real conversation
	// that keeps going becomes established and starts showing on its own. A spammer
	// would have to hold each invented channel alive across three separate stretches of
	// time to get the same, and at that point they are not inventing channels any more,
	// they are running conversations.
	// CHAT ONLY, said explicitly rather than relied upon. Presence (20001) is a
	// heartbeat every client emits on a timer and would make every channel anyone is
	// merely STANDING in look like a conversation; the side channel (20002) carries
	// reactions and game moves, which are about a message rather than being one. Neither
	// is somebody talking, and only somebody talking should move this.
	if (!guildFreq && ev.kind === CHAT_KIND) noteChannelTraffic(geo, ev.created_at);
	// who is talking where, for channels mode's list (both transports: a %room is a room)
	if (!guildFreq && (ev.kind === CHAT_KIND || ev.kind === NAMED_KIND)) channelActivity.note(geo, ev.pubkey, ev.created_at);

	// Two independent reasons a line can be kept out of the aggregated view, and they
	// answer different attacks: `quiet` is "this room is a doorway and doorways have
	// taken the place over", `seat` is "this room is shouting". Asked in that order
	// because a doorway should not also spend one of its channel's seats.
	// A message that is itself old is not part of what is happening now, whatever its
	// channel is - so it is neither hushed nor counted, it just renders. It sorts into
	// the PAST of a timestamp-ordered feed anyway, which is where it belongs and is the
	// reason a backdated flood was never the threat: it lands up the scrollback rather
	// than in front of anybody.
	//
	// Without this, a relay replaying six-hour-old backlog while a flood was on had every
	// one of those long-dead rooms hushed and listed on the bar as though they were
	// arriving live.
	const staleMsg = ev.created_at < Math.floor(Date.now() / 1000) - STALE_MSG_SEC;
	// Asked for EVERY chat event, rather than left at the tail of the && chain below.
	// The gate is a fact about the network, not about this line, and it is the thing
	// that notices the edge and sweeps back what it should have caught - so it has to be
	// asked whenever the pools have moved, not only while a doorway happens to be
	// arriving. Short-circuited, an established room's message never consulted it, and a
	// relay replaying a burst NEWEST FIRST - doorways before the rooms that make the
	// active side - walked the whole burst past the gate while the active pool was still
	// empty, then never asked again - the debug view said "filtering" over a feed
	// showing every one of them. Cheap to ask: the pool counts are cached and the sweep runs on the
	// engaging edge only.
	const flooding = !guildFreq && ev.kind === CHAT_KIND && freshChannelFlood();
	// a channel that is no geohash and no %name never reaches the global feed (see
	// entryVisible), so it takes no seat there and is no part of its noise either
	const offFeed = !guildFreq && !isListableChannel(geo);
	const quiet = !mine && !guildFreq && !offFeed && !staleMsg && !isEstablishedChannel(geo) && flooding;
	const seat = guildFreq || mine || quiet || offFeed ? 0 : globalSeat(geo, ev.created_at);
	const hushed = quiet || seat < 0;
	if (quiet) noteQuietMessage(geo, text);
	// every line the global feed could not show, live and current, feeds the noise meter
	// the churn meter learns every channel it is shown (history included, so the rooms
	// that were already talking are not "new" later); only live lines can be noise
	const spree = !guildFreq && noiseChurn.isNoise(geo) && live && !staleMsg;
	if (spree) noteNoise(geo, { spread: false });
	else if (hushed && live && !staleMsg) noteNoise(geo);

	// A guild has no geography and you are only ever in one at a time, so its lines
	// carry no prefix at all: there'd be nothing to disambiguate, and the guild's
	// name isn't a channel you could click into.
	//
	// `seat` is how many of this channel's messages the feed passed over to get here.
	// It rides on the chip because that is where the channel is already named, and
	// because a sampler that silently drops things is indistinguishable from a broken
	// one - "#w +7" says the room is roaring, which is exactly the thing the global
	// view exists to tell you.
	const geoPrefix = guildFreq ? "" : geoChipHtml(geo, seat);

	// highlight messages that @-mention us, tinted with the sender's own color
	// so it stays visually cohesive (includes our own messages @-ing ourselves) -
	// unless it's a mention bomb @-ing half the channel.
	const mention = isMention(text, name) && countMentions(text) <= MENTION_BOMB_MAX;
	const mentionTint = mention ? pubkeyTint(ev.pubkey) : null;
	// addressed to you, arriving now: a theme with a voice for it answers (fallout's
	// geiger crackle). Never your own line @-ing yourself, never a stale replay.
	if (mention && live && !mine && !staleMsg && !isBlocked(ev.pubkey)) themeEvent("mention", {});

	// "teleport" = sender isn't physically in the geohash (every glub send is; a
	// native bitchat client physically present omits it = "local")
	const teleport = Array.isArray(ev.tags) && ev.tags.some((t) => t[0] === "t" && t[1] === "teleport");

	// Everything glub itself put on this event, out of the one `glub` tag (see
	// protocol.js) - or out of the three separate ones an older sender wrote, which
	// parse to exactly the same thing. Each field is still guarded on its own below;
	// reading them together changes where they come from, not how far they are trusted.
	const meta = glubMeta(ev);

	// glub/rich: the sender's raw "&"-coded message (see format.js). Honor it
	// ONLY if its stripped plaintext matches the visible content - so a tampered
	// or oversized tag can never render something other than what native shows.
	const richRaw = typeof meta.rich === "string" ? meta.rich : null;
	const rich = richRaw && richRaw.length <= HARD_MAX_MSG_LEN && stripFormat(richRaw) === text ? richRaw : null;

	// glub/fmt: the sender's line template (decoration around {name}/{tag}/{msg}).
	// Sanitized, not content-guarded - it never replaces the message, it only wraps
	// it, and the body it wraps is still the guarded `rich`/plaintext above.
	const fmt = typeof meta.fmt === "string" ? sanitizeFormatTemplate(meta.fmt) : "";

	// glub/flair: a preset ambient line effect. Resolved against flair.js's
	// whitelist - the value becomes a CSS class, so an unknown name yields "".
	//
	// ...and then against who is asking for it, because some flairs are for glub.chat
	// nip-05 holders only. Both answers are kept: `flairClaim` is what the sender said,
	// `flair` is what we draw, and holding the claim is what lets the second be worked
	// out again when the registry lands (see refreshNameVerdicts).
	const flairClaim = meta.flair ? flairName(meta.flair) : "";
	const flair = flairFor(ev.pubkey, flairClaim);

	const entry = {
		ts: ev.created_at,
		ms, // 0 unless the sender sealed a millisecond stamp; see entryOrd
		geo,
		system: false,
		pubkey: ev.pubkey,
		id: ev.id,
		who,
		tag,
		text,
		color,
		geoPrefix,
		mention,
		mentionTint,
		teleport,
		flairClaim,
		hushed, // kept out of the aggregated view: over its share, or a doorway during a flood
		quiet, // ...and specifically the second of those, which the digest row stands for
		guild: guildFreq, // "" for normal chat; a guild frequency scopes this entry to that guild
		rich, // raw "&"-coded text (glub/rich tag), or null - renders formatted in the plain-message path
		fmt, // sender's line template (glub/fmt tag), or "" - wraps the line in the plain-message path
		flair, // sender's ambient line effect (glub/flair tag), or "" - a class on the row
		// your own message. Read by plenty of things - the own-color, the pow
		// exemption, the ping filter - but no longer by any weight rule: your rows are
		// marked by color alone now (see .line.mine in the stylesheet).
		mine,
		// The event this row was read FROM, for developer mode's "view json".
		//
		// A reference, not a copy: the object already exists and is already verified,
		// so all this does is keep the relay's own parse alive for as long as the row
		// is in the buffer. Bounded by MAX_LINES like everything else here.
		//
		// Held unconditionally rather than only while developer mode is on, because the
		// alternative is a setting that appears to do nothing until the next message
		// arrives - you would turn it on to look at the message you are already looking
		// at, and that is exactly the one that would have no source to show.
		raw: ev,
		// ...and WHERE we read it from, shown beside the json.
		//
		// The FIRST relay to hand it over, which is the only one of them this can be:
		// ingestEvent dedups on the id, so the twentieth copy of a popular message
		// never reaches this line at all. That is the honest reading anyway - "who
		// carried this to us" is a question about the copy we actually took, and the
		// nineteen that arrived afterwards changed nothing.
		//
		// "" on a message we wrote ourselves (there was no relay - we made it), and on
		// one the api handed us in assist mode (the api read it from a relay, but what
		// it tells us is the event, not its provenance). Both cases hide the label
		// rather than guessing at one.
		relay: source,
		pendingAck: pending.has(ev.id), // a message we just sent, awaiting echo-back confirmation
		action: isActionMessage(text),
		reply: parseReplyMessage(text), // { targetUser, quotedText, body } if this quotes another message
		pow: idDifficulty(ev.id), // NIP-13 leading-zero bits actually delivered
		powCommitted: committedDifficulty(ev), // difficulty its nonce tag claims (0 = no nonce)
		client: getClient(ev), // ["client",...] tag if the sender stamped one ("" if not)
		wall: looksLikeWall(text), // screen-eating content starts hard-collapsed
		images: extractImageUrls(text),
		audio: extractAudioUrls(text), // voice-note urls -> inline <audio> players
		video: extractVideoUrls(text), // ...and video urls -> inline <video> players
		// flagged once; the text-censor setting gates display live. Through textIsCensored
		// rather than isProfane directly, so the reader's own list reaches a line the
		// moment it arrives and not only when something forces a repaint.
		profane: textIsCensored(text),
		// "" unless long enough to judge as broadcast spam - and always "" in a guild,
		// which never touches the global feed the spam sweep exists to protect.
		sig: guildFreq ? "" : messageSignature(text),

		expanded: false,
		el: null,
	};
	insertEntry(entry);
	// bitchat reactions that arrived before the message they are about
	claimWireReactions(entry);
	// a whitelisted line goes into its own kept history (see wlHistory) - not a guild's,
	// which keeps its own
	if (!guildFreq) keepWlHistory(ev);
	// held rather than drawn: wake the digest so the count moves as it arrives, instead
	// of on the next tick or the next view change
	if (inGlobalFeed() && isMessageCensored(entry)) noteCensorHeld();

	// ...and if it named you somewhere you aren't looking, say so. After insertEntry,
	// because the answer depends on whether the row ended up visible.
	notePing(entry, live);
}

// pubkey -> their latest message entry in `geo`. Pass `withinMs` to keep only
// recent talkers (the "active now" count); omit it for the full roster - the
// list shows everyone who's talked here, even if they've since gone quiet.
function talkers(geo, withinMs) {
	const cutoff = withinMs ? Math.floor(Date.now() / 1000) - withinMs / 1000 : -Infinity;
	const latest = new Map();
	for (const e of entries) {
		if (e.system || e.guild || e.geo !== geo || e.ts < cutoff) continue;
		const prev = latest.get(e.pubkey);
		if (!prev || e.ts >= prev.ts) latest.set(e.pubkey, e);
	}
	return latest;
}

function updateFocusedUserCount() {
	if (!focusedGeo) {
		focusedUserCount = 0;
		return;
	}
	// count only the actively-present (talked within the freshness window) users;
	// the list itself still shows quieter talkers, they just don't tally here.
	focusedUserCount = talkers(focusedGeo, PRESENCE_FRESH_MS).size;
}

// live "where can i talk right now" list, for the global composer's channel
// picker. a channel is active if someone has *spoken* within the last 5
// minutes; ranked by distinct talkers, then recency. presence heartbeats
// (kind-20001 ghosts) deliberately do not count - the picker should point new
// users at rooms with real conversation, not lurkers. muted channels and
// ourselves are excluded. built from state we already hold, so it works whether
// or not server assist is on.
function activeChannels(limit = 12) {
	const cutoffSec = Math.floor((Date.now() - PRESENCE_FRESH_MS) / 1000);
	const byGeo = new Map(); // geo -> { people:Set<pubkey>, freshest:sec }

	const bump = (geo, pubkey, tsSec) => {
		if (!geo || mutedChannels.has(geo) || pubkey === identity.pk) return;
		let e = byGeo.get(geo);
		if (!e) byGeo.set(geo, (e = { people: new Set(), freshest: 0 }));
		e.people.add(pubkey);
		if (tsSec > e.freshest) e.freshest = tsSec;
	};

	for (const e of entries) {
		if (!e.system && !e.guild && e.geo && e.ts >= cutoffSec) bump(e.geo, e.pubkey, e.ts);
	}

	return [...byGeo]
		.map(([geo, e]) => ({ geo, count: e.people.size, freshest: e.freshest }))
		.sort((a, b) => b.count - a.count || b.freshest - a.freshest)
		.slice(0, limit);
}

// how many different people have spoken in any channel in the last few minutes, by the
// same rules as the list above: us, blocked people and muted channels don't count
function peopleTalking() {
	const cutoff = (Date.now() - PRESENCE_FRESH_MS) / 1000;
	const people = new Set();
	for (const e of entries) {
		if (e.system || e.guild || !e.geo || e.ts < cutoff || e.pubkey === identity.pk) continue;
		if (!mutedChannels.has(e.geo) && !isBlocked(e.pubkey)) people.add(e.pubkey);
	}
	return people.size;
}

// "* RELAYS: 3/8" - the link-state readout, shared by the global view and guilds.
// Solid dot while we hold connections, dim pulse while we have none (searching);
// an unknown or zero count reads "--" rather than a misleading 0. The .tapRelays
// span is the settings hit target, kept off the [EXIT] beside it in a guild.
function relayReadoutHtml(connected, total) {
	const left = connected == null || connected === 0 ? "--" : connected;
	const right = total == null || total === 0 ? "--" : total;
	const dot = `<span class="dot${left === "--" ? " off" : ""}" aria-hidden="true"></span>`;
	return `<span class="tapRelays">${dot}<strong>${escapeHtml(t("topbar.relays"))}</strong>: ${left}/${right}</span>`;
}

// THE BRAND IS NOT ALWAYS OURS TO REDRAW.
//
// While the inline name editor is open the handle has been replaced by a focused input,
// and renderTopbar fires on every mode and status change there is - a relay connecting,
// a user count ticking, a channel switch. Rebuilding brandEl's innerHTML under that
// input destroys it mid-word, which is a bug you only see if you type slowly.
//
// So the brand goes through here and the status side does not: the readout on the right
// keeps updating while you rename yourself, which is what you would expect it to do.
// Nothing is lost by skipping, because both ways out of the editor end in a full
// renderTopbar - see beginNameEdit.
let nameEditing = false;

function setBrand(html) {
	if (nameEditing) return;
	brandEl.innerHTML = html;
}

function renderTopbar() {
	syncMediaBtn(); // renderTopbar fires on every mode/status change, so piggyback
	const cursor = `<span class="cursor" aria-hidden="true"></span>`;
	if (focusedGuild) {
		setBrand(
			`<strong class="chan">${escapeHtml(clipText(focusedGuild.name, 12))}</strong>` +
			`/<span class="handle">@${escapeHtml(clipText(name || "anon", 12))}</span>${cursor}`);
		// deliberately just the exit: no relay counter in here. A guild is a room you're
		// either in or not, and a socket tally next to a room name is one more number to
		// parse for something you can't act on from inside. The global view still carries
		// the readout, which is where it means something.
		statusEl.innerHTML = `<strong>${escapeHtml(t("topbar.exit"))}</strong>`;
		statusEl.classList.add("tapExit");
		return;
	}
	if (focusedGeo) {
		// the channel keeps its real case (class "chan" opts out of the topbar's
		// uppercase) so case-sensitive /join channels read faithfully - "#AB" and
		// "#ab" are different channels and should look different. The sigil comes from
		// channelLabel, so a named channel reads "%minecraft" here rather than "#".
		setBrand(`<strong class="chan">${escapeHtml(channelLabel(focusedGeo, 12))}</strong>/<span class="handle">@${escapeHtml(clipText(name || "anon", 12))}</span>${cursor}`);

		// One space, where a dash used to be. The dash was doing a separator's job the
		// gap already does, and between two things that are not a phrase it read as
		// punctuation. Non-breaking so the count and [EXIT] cannot be split across a
		// line, which a plain space would allow on a narrow screen.
		statusEl.innerHTML = `<span class="tapUsers">${escapeHtml(t("topbar.users", { count: focusedUserCount }))}</span>\u00a0<strong>${escapeHtml(t("topbar.exit"))}</strong>`;
		statusEl.classList.add("tapExit");
	} else {
		setBrand(`<strong>GLUB.CHAT</strong>/<span class="handle">@${escapeHtml(clipText(name || "anon", 12))}</span>${cursor}`);
		statusEl.classList.remove("tapExit");

		const r = liveSource === "assist" ? apiHealth?.relays : null;
		statusEl.innerHTML = relayReadoutHtml(r ? r.connected : pool.connectedCount, r ? r.monitored : pool.total);
	}
	if (assistGate.classList.contains("show")) syncAssistNow();
}

// your own #suffix (last 4 of your pubkey) - re-derived when the identity changes
let ownSuffix = identity.pk.slice(-4);

// The menu. Still called the name gate throughout, because that is what this element
// has been since the beginning and renaming a load-bearing id across the file would be
// churn for no reader's benefit - but there is no name in it any more. It is a list of
// places to go, and it asks nothing.
function openNameGate() {
	nameGate.classList.add("show");
}

function closeNameGate() {
	nameGate.classList.remove("show");
}

// --- renaming without the gate ---------------------------------------------------
//
// Tap your own handle in the topbar and it becomes a text box where it sits. That is
// the whole feature, and it exists to make the name gate optional: changing your name
// was the one thing you had to open a full-screen panel to do, and it is a four-word
// edit to a string already on screen.
//
// IT COMMITS THROUGH commitName, like the gate's form does. That function is where the
// name is clipped, stored, announced and re-rendered, and a second path that did four
// of those five things is exactly how a rename starts behaving differently depending on
// which control you reached for.
//
// EMPTY MEANS NEVER MIND, which is the one place this deliberately differs from the
// gate. Pressing enter on the gate's empty field is a request for an invented name -
// there is no name yet and the app is happy to make one up. Here there already IS one,
// on screen, being edited; clicking away from an empty box must not silently rename
// somebody to anon4812. The exception is a first run that somehow reached the topbar
// unnamed, which still gets one invented rather than left blank.
function beginNameEdit() {
	if (nameEditing) return;
	const handle = brandEl.querySelector(".handle");
	if (!handle) return;

	nameEditing = true;
	const input = document.createElement("input");
	input.type = "text";
	input.className = "handleInput";
	input.maxLength = 24;
	input.spellcheck = false;
	input.autocapitalize = "none";
	input.autocorrect = "off";
	input.autocomplete = "off";
	input.enterKeyHint = "done";
	input.value = name || "";
	input.setAttribute("aria-label", t("menu.rename"));
	// sized to its own content so the topbar does not jump when the span becomes a box,
	// and re-sized as you type - a fixed width would either clip a long name or leave a
	// trough of empty field next to a short one
	const fit = () => { input.style.width = `${Math.max(4, input.value.length + 1)}ch`; };
	fit();
	// The "@" stays behind as plain text rather than going into the box with the name.
	// It belongs to the topbar, not to the value - editing a field that begins with a
	// sigil invites somebody to delete it, and the alternative was the @ vanishing the
	// moment you tapped your own name, which made the whole topbar twitch.
	handle.replaceWith(document.createTextNode("@"), input);
	input.focus();
	input.select();

	// One latch for three exits. Enter and blur both commit, and committing re-renders
	// the topbar, which removes this input - so without the latch the blur that follows
	// would run the whole thing a second time against a detached node.
	let done = false;
	const finish = (save) => {
		if (done) return;
		done = true;
		nameEditing = false;
		const next = input.value.trim();
		if (save && (next || !name)) commitName(next);
		else renderTopbar(); // puts the handle back exactly as it was
	};

	input.addEventListener("input", fit);
	input.addEventListener("keydown", (e) => {
		if (e.key === "Enter") { e.preventDefault(); finish(true); }
		else if (e.key === "Escape") { e.preventDefault(); finish(false); }
	});
	input.addEventListener("blur", () => finish(true));
	// a tap inside the field is not a tap on the brand: without this it feeds the
	// triple-tap counter, and selecting a word could wipe the identity
	input.addEventListener("click", (e) => e.stopPropagation());
}

// leaveNameGate() was here. It meant "close, and if you have no name yet, mint one",
// which was the difference between dismissing a form and answering it. There is no form
// any more and `name` has been non-empty since its declaration for a while, so both
// halves of it had gone: what is left is closeNameGate, and every caller now says so.

// the nostr-profiles row is inert unless server assist is on (it relies on the api)
// Nothing to gate any more - profiles work on relays alone. Kept as a named
// no-op rather than deleted at ten call sites, all of which are still the right
// places to re-sync the row if it ever grows a dependency again.
function syncProfilesRow() {
	profilesToggle.disabled = false;
	profilesRow.classList.remove("disabled");
}

// --- the visual section's two live controls ---------------------------------
//
// Both of these already existed as chat commands. A command is a fine way to set a
// thing you know the name of and a poor way to choose one by eye, which is what
// these two are: you pick a flair by watching it move, and you tune a template by
// watching your own line change.

// What only a patron may pick, under a heading of its own at the foot of a list: there
// for everybody to see, and grayed out by the browser for whoever may not have it.
function patronGroupHtml(names, current) {
	const locked = flairEligible(identity.pk) ? "" : " disabled";
	const opts = names.map((n) => `<option value="${escapeHtml(n)}"${n === current ? " selected" : locked}>${escapeHtml(n)}</option>`);
	return `<optgroup label="${escapeHtml(t("settings.patron_group"))}">${opts.join("")}</optgroup>`;
}

// A list to choose from, and one chip showing what you chose.
//
// This was nine chips in a row, every one of them animating, and it was the right
// shape for three flairs and the wrong shape for nine: a wall of simultaneous
// motion is not a thing you can compare against, and the list only gets longer.
// So the names go in a select - which scrolls, takes a keyboard, and on a phone
// opens the OS picker - and exactly one flair animates at a time, the one you
// are actually considering.
//
// Alphabetical, because with nine of them and more coming there is no other order
// a reader can predict. FLAIRS itself stays in its own order (it is a protocol
// list, and reordering it would be a change to something peers read); the sort is
// a copy, made here, for display only.
//
// "none" is pinned above the group rather than sorted into it. It is not a flair -
// it is the absence of one - and an <optgroup> says exactly that, in every browser,
// with a rule and a heading and no styling of ours to be overridden by the native
// picker on a phone.
function renderFlairPicks() {
	const current = outgoingFlair();
	const opt = (v, label) => `<option value="${escapeHtml(v)}"${v === current ? " selected" : ""}>${escapeHtml(label)}</option>`;
	const sorted = [...FLAIRS].sort((a, b) => a.localeCompare(b));
	flairSelect.innerHTML =
		opt("", t("flair.off_label")) +
		`<optgroup label="${escapeHtml(t("settings.flair_pick_group"))}">` +
		sorted.filter((f) => !flairIsGated(f)).map((f) => opt(f, f)).join("") +
		`</optgroup>` +
		patronGroupHtml(sorted.filter(flairIsGated), current);
	renderFlairPreview(current);
}

// The chosen flair, running, at the size it runs in the log. The one place the
// choice is made by eye rather than by name - which is the whole reason this
// control exists and not just /flair.
function renderFlairPreview(f) {
	flairPreview.innerHTML = f
		? flairChipHtml(f, f)
		: `<span class="flairChip flairChipNone">${escapeHtml(t("flair.off_label"))}</span>`;
}

// Shown only while effects are on, and rebuilt as it appears: the preview is a live
// animation, so leaving one running behind a closed panel is a cost nobody asked
// for. `hidden` alone was not enough - see .settingSub[hidden] in the stylesheet.
function syncFlairPickRow() {
	const on = getFlairFxEnabled();
	flairPickRow.hidden = !on;
	if (on) renderFlairPicks();
	else flairPreview.innerHTML = ""; // stop the animation rather than merely hide it
}

// The format box, its preview, and the one rule that matters: what you see here is
// what a line of yours looks like, flair and all (see formatPreviewHtml).
function renderFormatPreview(tpl) {
	formatPreview.innerHTML = formatPreviewHtml(tpl);
	formatHelp.textContent = t("settings.format_hint");
}

function syncFormatEditor() {
	formatInput.value = getFormatTemplate();
	renderFormatPreview(formatInput.value);
}

flairSelect.addEventListener("change", () => {
	// the same refusal the command gives, because this is the same choice - and a picker
	// that accepts a value the rest of the app then ignores is the worse half of it
	const picked = flairSelect.value || "";
	if (flairIsGated(picked) && !flairEligible(identity.pk)) {
		appendSystem(t("flair.gated", { flair: flairName(picked) }));
		flairSelect.value = outgoingFlair();
		renderFlairPreview(flairSelect.value || "");
		return;
	}
	setFlair(flairSelect.value || "");
	renderFlairPreview(flairSelect.value || "");
	renderFormatPreview(formatInput.value); // the line preview wears the flair, so it moves too
});

// Previews on every keystroke, saves what parses. An unfinished template - a "&"
// with nothing after it yet - previews as itself rather than clearing the box, so
// typing one character at a time never looks like an error.
formatInput.addEventListener("input", () => {
	const tpl = sanitizeFormatTemplate(formatInput.value);
	renderFormatPreview(formatInput.value);
	setFormatTemplate(tpl);
});

formatClear.addEventListener("click", () => {
	formatInput.value = "";
	setFormatTemplate("");
	renderFormatPreview("");
});

// --- the language picker -----------------------------------------------------
//
// The client has always read the browser's preference and there has always been a
// storage key to override it; this is the missing half - a way to say so.
//
// "system" is first and is the default, and it is stored as NO value rather than as
// a code. Somebody who picks english on an english phone and somebody who never
// chose are in different states: the first has said "stay english even if this
// phone changes", the second has not, and collapsing them would quietly pin the
// language of anyone who ever opened the menu.
//
// Every other option is named in its OWN language. Not decoration: the way you
// leave a language you cannot read is by recognising your own language's name
// written the way you write it, and a list of endonyms is the only list that works
// for a reader who is currently lost.
function renderLangSelect() {
	const current = getLocaleOverride();
	const opt = (v, label) => `<option value="${escapeHtml(v)}"${v === current ? " selected" : ""}>${escapeHtml(label)}</option>`;
	// sorted by the name as WRITTEN, so the list is in an order a reader can scan;
	// english's own position falls out of that rather than being privileged
	const langs = availableLocales()
		.map((code) => ({ code, name: localeName(code) }))
		.sort((a, z) => a.name.localeCompare(z.name));
	langSelect.innerHTML = opt("", t("settings.language_system")) + langs.map((l) => opt(l.code, l.name)).join("");
}

// Every theme, the current one selected. The options are the themes' OWN names -
// "bitchat", "tron-legacy" - and are deliberately not translated: they are the
// themes' own identifiers. Left in the order themes.js declares them: the default
// first, then a to z - and the patrons' own after those.
function renderThemeSelect() {
	const current = activeTheme().name;
	themeSelect.innerHTML =
		themeNames()
			.filter((n) => !themeIsGated(n))
			.map((n) => `<option value="${escapeHtml(n)}"${n === current ? " selected" : ""}>${escapeHtml(n)}</option>`)
			.join("") + patronGroupHtml(themeNames().filter(themeIsGated), current);
}

// The registry has just been READ (or our key has just changed): what the lists offer
// follows it, and a patron's theme on somebody who is not one goes back to the default.
//
// Only ever on a list that came from the server and has people in it. A theme is what
// the whole app is painted in, so an outage must not repaint a patron's - the opposite
// call from flairFor, where being unsure costs a few plain lines.
let claimsRead = false;
let patronBefore = null;
function claimsArrived(res) {
	if (!res.ok) return;
	claimsRead = res.count > 0;
	refreshNameVerdicts();
	syncPatronPicks();
}
function syncPatronPicks() {
	const patron = flairEligible(identity.pk);
	const on = activeTheme().name;
	if (claimsRead && !patron && themeIsGated(on)) {
		wearTheme(DEFAULT_THEME);
		appendSystem(t("flair.gated", { flair: on }), SYSTEM_TTL_LONG_MS);
	}
	if (patron === patronBefore) return; // a list somebody may have open is left alone
	patronBefore = patron;
	renderThemeSelect();
	syncFlairPickRow();
}

themeSelect.addEventListener("change", () => {
	const name = themeSelect.value;
	if (themeIsGated(name) && !flairEligible(identity.pk)) {
		appendSystem(t("flair.gated", { flair: name }));
		renderThemeSelect();
		return;
	}
	wearTheme(name, { picked: true });
});

function wearTheme(name, { picked = false } = {}) {
	const fontBefore = renderedFontStack(); // a theme can bring its own face (fallout)
	// applyTheme returns null for a name it does not know and changes nothing, so
	// the box is put back to what is actually on rather than left lying
	if (!applyTheme(name, { picked })) {
		renderThemeSelect();
		return;
	}
	persistTheme(name);
	// Picking a theme sets the CRT layer to that theme's default: on for the themes
	// built around a tube (fallout, matrix-neo - `retro` in js/themes.js), off for every
	// other, so scanlines picked up under fallout do not follow you onto bioluma.
	// Only at the moment of picking: the toggle below is still yours afterwards, and
	// nothing changes it behind you.
	const wantRetro = !!activeTheme().retro;
	if (wantRetro !== getRetroEnabled()) {
		setRetroEnabled(wantRetro);
		retroToggle.checked = wantRetro;
		syncRetro();
	}
	refreshThemedColors(); // the feed and the roster
	syncThemeSoundRow(); // the sound switch is there only under a theme that has sounds
	updatePlaceholder(); // a theme with a voice words the composer's hint its own way
	// ...and the live banner's state word; its text is re-measured too, since whether
	// the title fits (and so scrolls) depends on the new theme's tag and stop sizes
	if (!liveBanner.hidden) {
		delete liveBannerText.dataset.text;
		syncLiveBanner();
	}
	// ...and the two places on this panel that are drawn in your own colour, which
	// with profiles off is the THEME's reserved self colour and has just moved.
	// Same pair the profiles toggle repaints, for the same reason.
	syncRotateTag();
	renderFormatPreview(formatInput.value);
	renderThemeSelect();
	// the face changes when the theme's own sheet lands, not before
	themeReady().then(() => settleFontChange(fontBefore));
}

langSelect.addEventListener("change", async () => {
	await setLocaleOverride(langSelect.value);
	// the list itself is now in a different language, and "system" is the only
	// entry whose label is ours to translate
	renderLangSelect();
});

// --- panic wipe, as a button ---------------------------------------------------
//
// The same wipe the triple-tapped brand does, for the people who do not know that
// gesture exists - which is everybody who has not read the source.
//
// It asks first and the gesture does not, which is not an inconsistency: three
// deliberate taps inside a second is already hard to do by accident, and a
// full-width button at the end of a scrolling list is precisely the thing a thumb
// lands on while flicking. The wipe is irreversible and takes the identity with it.
async function confirmPanic() {
	// money in the wallet is part of what goes, and it says so with the amount
	const held = walletHeldSats();
	const yes = await askConfirm({
		title: t("settings.panic_confirm"),
		preview: t("settings.panic_confirm_note") + (held ? " " + t("wallet.panic_note", { amount: formatAmount(held, "sat") }) : ""),
		ok: t("settings.panic_confirm_ok"),
	});
	if (yes) panic();
}

panicBtn.addEventListener("click", confirmPanic);

function openSettings() {
	syncAssistStatus();
	// The row is drawn for everybody now that assist is not gated (see assistAvailable).
	// Still asked through the predicate rather than shown unconditionally: if a reason to
	// gate it ever returns, this is already wired to it.
	const assistOk = assistAvailable();
	if (assistRow) assistRow.hidden = !assistOk;
	if (assistCategory) assistCategory.hidden = !assistOk;
	if (assistToggle) assistToggle.checked = getAssistEnabled();
	profilesToggle.checked = getProfilesEnabled();
	renderLangSelect();
	renderThemeSelect();
	retroToggle.checked = getRetroEnabled();
	syncThemeSoundRow();
	wotLabelsToggle.checked = getWotLabelsEnabled();
	splashToggle.checked = getSplashEnabled();
	desktopToggle.checked = getDesktopEnabled();
	desktopRow.hidden = !desk?.possible(); // a phone is never shown a switch that does nothing
	localTranslateToggle.checked = getLocalTranslateEnabled();
	// (setting row commented out while auto-translate is switched off - see getAutoTranslate)
	// autoTranslateToggle.checked = getAutoTranslate();
	fontSelect.value = getFont();
	syncTextScale();
	flairFxToggle.checked = getFlairFxEnabled();
	syncFlairPickRow();
	syncFormatEditor();
	clientToggle.checked = getClientTagEnabled();
	localToggle.checked = getLocalTagEnabled();
	geoToggle.checked = getLocationServicesEnabled();
	syncHomeChannelRow();
	syncLocalRow();
	blurToggle.checked = mediaSettings.censorImages;
	scanToggle.checked = scannerEnabled();
	censorToggle.checked = censorMessages;
	syncCensorLocalRow();
	presenceToggle.checked = getPresenceEnabled();
	devToggle.checked = getDevMode();
	wlPillToggle.checked = wlPillEnabled;
	powSelect.value = String(getPowFilter());
	syncGeoFilterSelect();
	syncProfilesRow();
	syncProfileEditVisibility();
	nsecRevealed = false;
	renderNsecField();
	setNsecStatus("");
	setRotateStatus("");
	// Asked every time the panel opens rather than cached: a donation settles out of
	// band (the bot credits it when the invoice clears), so somebody can become a
	// patron between two openings of this screen without anything in here being told.
	// Fire and forget - the row appears when the answer does, and the rest of the
	// panel is not waiting on it.
	syncPatronRow();
	rotateSuffix.value = "";
	syncRotateTag();
	syncRotateBtn();
	markSettingNames(); // idempotent; rows shown late (patron, assist) get theirs here
	closeSettingHelp(); // every opening starts folded
	settingsGate.classList.add("show");
	measureScrollbar();
}

// The strip down the side of the settings list that belongs to the scrollbar and
// to nothing else, so the thumb never sits under anything drawn over the list.
//
// Two engines, two answers. A CLASSIC scrollbar takes layout width - 6px from our
// own ::-webkit-scrollbar rule, whatever firefox's `thin` comes to - and the rows
// already stop at it, so only the blurb needs holding back, by exactly that much.
// An OVERLAY scrollbar (ios, android, and desktops set that way) takes no width
// at all: it is drawn over the content, and being part of the scroller's own
// painting it loses to any sibling stacked above it - which is the whole bug.
// There the strip has to be made rather than measured, so the list is padded to
// keep its rows out of it too.
//
// Has to run with the panel on screen. A display:none gate reports 0 for both
// offsetWidth and clientWidth, which is indistinguishable from an overlay
// scrollbar, so the wrong branch would be taken silently.
const OVERLAY_GUTTER = 8; // no engine's overlay thumb is wider than this
function measureScrollbar() {
	const taken = Math.max(0, Math.round(settingsList.offsetWidth - settingsList.clientWidth));
	const gutter = taken || OVERLAY_GUTTER;
	settingsList.parentElement.style.setProperty("--sb-w", `${gutter}px`);
	// only when the scrollbar took nothing: padding on top of a real gutter would
	// stop the rows twice as far from the edge as they need to
	settingsList.style.setProperty("--sb-pad", taken ? "0px" : `${gutter}px`);
}

function closeSettings() {
	settingsGate.classList.remove("show");
	nsecRevealed = false;
	renderNsecField(); // re-censor so a revealed key isn't left in the dom
}

// the nsec field always shows your current key, censored to the last 4 chars;
// "reveal" toggles the full value.
let nsecRevealed = false;

function censorNsec(nsec) {
	// reveal the first few chars (every nsec starts "nsec1", so this leaks almost
	// nothing) and star out the rest - phosphor-terminal flavored.
	return nsec.slice(0, 7) + "*".repeat(14);
}

function renderNsecField() {
	const nsec = skToNsec(identity.sk);
	nsecInput.value = nsecRevealed ? nsec : censorNsec(nsec);
	revealNsecBtn.textContent = t(nsecRevealed ? "settings.hide_nsec" : "settings.reveal_nsec");
}

function setNsecStatus(text, kind) {
	nsecStatus.textContent = text;
	nsecStatus.className = `idStatus ${kind || ""}`;
}

revealNsecBtn.addEventListener("click", () => {
	nsecRevealed = !nsecRevealed;
	setNsecStatus(""); // don't leave feedback overlapping a revealed key
	renderNsecField();
});

// copy the current identity's nsec (backup / move to another client). the raw key
// only touches the clipboard on this explicit tap.
copyNsecBtn.addEventListener("click", async () => {
	try {
		await navigator.clipboard.writeText(skToNsec(identity.sk));
		setNsecStatus(t("system.nsec_copied"), "ok");
	} catch {
		setNsecStatus(t("system.nsec_copy_failed"), "err");
	}
});

// paste an nsec from the clipboard and adopt it - keeps your display name, stays
// entirely client-side. the field re-renders (re-censored) to the new key.
pasteNsecBtn.addEventListener("click", async () => {
	let text;
	try {
		text = await navigator.clipboard.readText();
	} catch {
		setNsecStatus(t("system.nsec_paste_failed"), "err");
		return;
	}
	const nsec = (text || "").trim();
	if (!nsec) return;
	try {
		applyIdentity(adoptIdentity(skHexFromNsec(nsec)));
		afterIdentityChange();
		setNsecStatus(t("system.nsec_imported"), "ok");
	} catch {
		setNsecStatus(t("system.nsec_invalid"), "err");
	}
});

// --- minting an identity from the panel -------------------------------------
//
// The same two things /rotate does - a fresh random keypair, or a brute-forced
// vanity #tag - for the people who will never learn that a slash command exists.
// One field and one button, because leaving the field empty IS the random case:
// two buttons would have made "new key" and "new key ending in abcd" look like
// different features instead of the same one with an argument.

function setRotateStatus(text, kind) {
	rotateStatus.textContent = text || "";
	rotateStatus.className = `idStatus ${kind || ""}`;
}

// The field holds a tag, so nothing that is not one can be typed into it: hex only,
// lowercase, four at most. Done on the way in rather than validated on the way out,
// because a field that quietly refuses the wrong key teaches what belongs in it and
// an error message after the fact does not. The "#" is not here to be defended - it
// is a label outside the input (see .idTagHash).
function cleanTag(raw) {
	return String(raw || "").toLowerCase().replace(/[^0-9a-f]/g, "").slice(0, 4);
}

// The hint is the tag you have RIGHT NOW, which turns the row into a statement -
// "you are #a1b2" - that you type over to ask for a different one. Re-read after
// every mint, or it would go on advertising the key you just left.
function syncRotateTag() {
	rotateSuffix.placeholder = ownSuffix;
	// ...in the colour that tag wears everywhere else. pubkeyColor is the same
	// function the feed paints your lines with, self-colour rule and all: with
	// profiles off it hands back the theme's reserved orange, with them on your real
	// per-key colour - so "your colour" here means whatever it means in chat, rather
	// than a second answer to the same question.
	//
	// Handed to css as a variable so the stylesheet decides where it lands: the
	// placeholder, and the "#" beside it only while the placeholder is what is
	// showing (see .idTagHash). Typed text is not your tag yet and is not painted
	// like one.
	rotateWrap?.style.setProperty("--own-color", pubkeyColor(identity.pk || ""));
}

// --- patron: renaming your own nip-05 ---------------------------------------------
//
// !nip05 without the bot. The api runs ONE rename - patrons.rename - and this is a
// second door onto it, not a second implementation, so the two cannot drift apart on
// what a legal name is, who owns one, or how often it may change.
//
// Authorised the way everything else here is: by a signature. A form post is not a
// signed chat event, so the request carries its own proof (NIP-98, see nip98.js) - the
// same thing this client already does to upload a picture. No session, no token, and
// nothing on the server that remembers who anybody is between requests.
let patronState = null; // { domain, name } once the api has answered, null while it has not
let patronBusy = false;

function setPatronStatus(text, kind) {
	patronStatus.textContent = text || "";
	patronStatus.className = `patronStatus ${kind || ""}`;
}

// A nip-05 name, as the server's sanitizeNip05Name would have it: lowercase, and only
// the characters NIP-05 allows in a local part. Filtered on the way IN rather than
// rejected on the way out, for the same reason the tag field does it - a field that
// quietly declines the wrong key teaches what belongs in it, and the round trip to be
// told "invalid" teaches nothing.
function cleanNip05Name(raw) {
	return String(raw || "")
		.toLowerCase()
		.replace(/[^a-z0-9\-_.]/g, "")
		.slice(0, 32);
}

// The domain label sits over the end of the field, and how much room it needs is not
// something the stylesheet can know: the text comes from the api, because an instance
// can serve a domain other than this one. So it is measured after it is written.
function syncPatronPadding() {
	if (!patronDomain || !patronName) return;
	const w = patronDomain.getBoundingClientRect().width;
	// hidden or not yet laid out measures 0; the stylesheet's fallback is the right
	// answer then, and writing 12px would put text under the label the moment it appears
	if (w > 0) patronName.style.paddingInlineEnd = `${Math.round(w) + 20}px`;
}

// Show the category only for someone who has an identity to rename. Everyone else sees
// nothing at all - not a disabled field, not an offer - because the place that sells
// this is !donate and a settings row is not an advertisement.
//
// The api answering "no" and the api not being there at all are deliberately the same
// outcome. A client running against no api, or an instance with donations switched
// off, has nothing here to manage either way.
async function syncPatronRow() {
	if (!patronSection) return;
	const pk = String(identity.pk || "").toLowerCase();
	patronState = null;
	patronBarrier.hidden = true;
	patronSection.hidden = true;
	setPatronStatus("");
	if (!/^[0-9a-f]{64}$/.test(pk)) return;
	// asking means sending the server your pubkey; with server assist off the row
	// simply stays hidden - a name held here is a server feature in the first place
	if (!getAssistEnabled()) return;
	let data = null;
	try {
		const res = await fetch(`${API_BASE}/api/patron?pubkey=${pk}`, { cache: "no-store" });
		if (res.ok) data = await res.json();
	} catch {} // offline, no api, a 404: all of them mean "nothing to show here"
	// the identity may have been rotated out from under this while the fetch was in
	// flight, in which case the answer is about somebody else's key
	if (!data || !data.patron || pk !== String(identity.pk || "").toLowerCase()) return;
	patronState = { domain: data.domain || "", name: data.name || "" };
	patronDomain.textContent = patronState.domain ? `@${patronState.domain}` : "";
	// the hint is the name you have NOW, so the row reads as a statement of what you
	// are until you type over it - the same shape as the tag field above
	patronName.placeholder = patronState.name;
	patronName.value = "";
	patronBarrier.hidden = false;
	patronSection.hidden = false;
	syncPatronPadding();
}

// What the api said, in words. The status vocabulary is patrons.rename's, so every
// branch here has a counterpart in the bot's reply and the two say the same thing.
function patronReplyFor(out, asked) {
	const at = (n) => `${n}@${patronState?.domain || out.domain || ""}`;
	switch (out.status) {
		case "ok":
			return { text: t("settings.patron_renamed", { name: at(out.name) }), kind: "good" };
		case "unchanged":
			return { text: t("settings.patron_unchanged", { name: at(out.name) }), kind: "good" };
		case "taken":
			return { text: t("settings.patron_taken", { name: asked }), kind: "bad" };
		case "invalid":
			return { text: t("settings.patron_invalid"), kind: "bad" };
		case "cooldown":
			return { text: t("settings.patron_cooldown", { when: formatIn(out.retryAfter) }), kind: "bad" };
		case "external":
			return { text: t("settings.patron_external", { name: at(out.name) }), kind: "bad" };
		case "not-patron":
			return { text: t("settings.patron_none"), kind: "bad" };
		case "throttled":
			return { text: t("settings.patron_throttled"), kind: "bad" };
		case "unauthorized":
			// the one failure worth naming precisely: it is almost always a clock, and
			// "denied" would send someone hunting through their key for a problem that
			// is in their system settings
			return { text: t("settings.patron_unauthorized"), kind: "bad" };
		default:
			return { text: t("settings.patron_failed"), kind: "bad" };
	}
}

// The rename request itself, shared by the settings row and /nip05.
async function postPatronRename(asked) {
	// The body is signed over, not just the url, so a proof captured for one rename
	// cannot be replayed to ask for a different name. It has to be the EXACT bytes
	// the request sends - hashing a re-serialised copy would hash something else.
	const body = new TextEncoder().encode(JSON.stringify({ name: asked }));
	const url = new URL(`${API_BASE}/api/patron/nip05`, location.href).toString();
	const authorization = await nip98Header({ url, method: "POST", bytes: body, sk: identity.sk });
	const res = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", Authorization: authorization },
		body,
	});
	const out = await res.json().catch(() => ({ status: "failed" }));
	// A 429 comes from the ip bucket in front of the endpoint, not from
	// patrons.rename, so it carries no status of its own and would otherwise fall
	// through to "couldn't change that right now" - which reads as a fault and sends
	// someone retrying immediately, which is the one thing that cannot help.
	if (res.status === 429) out.status = "throttled";
	return out;
}

// what the api says this key is: { patron, name, domain } or null when it can't say
async function fetchPatronOf(pk) {
	try {
		const res = await fetch(`${API_BASE}/api/patron?pubkey=${pk}`, { cache: "no-store" });
		return res.ok ? await res.json() : null;
	} catch {
		return null;
	}
}

async function renamePatronNip05() {
	if (patronBusy || !patronState) return;
	const asked = cleanNip05Name(patronName.value);
	if (!asked) {
		setPatronStatus(t("settings.patron_empty"), "bad");
		return;
	}
	patronBusy = true;
	patronSave.disabled = true;
	patronName.disabled = true;
	setPatronStatus(t("settings.patron_working"));
	try {
		const out = await postPatronRename(asked);
		const said = patronReplyFor(out, asked);
		setPatronStatus(said.text, said.kind);
		if (out.ok) {
			// the field goes back to being a statement of what you are, now saying the
			// new thing - so the row never advertises the name you just left
			patronState.name = out.name || asked;
			patronName.placeholder = patronState.name;
			patronName.value = "";
		}
	} catch {
		setPatronStatus(t("settings.patron_failed"), "bad");
	} finally {
		patronBusy = false;
		patronSave.disabled = false;
		patronName.disabled = false;
	}
}

patronName?.addEventListener("input", () => {
	const clean = cleanNip05Name(patronName.value);
	if (clean !== patronName.value) {
		// only when it changed: reassigning value moves the caret to the end, which
		// would make editing the middle of a name impossible
		const end = patronName.selectionStart === patronName.value.length;
		patronName.value = clean;
		if (!end) patronName.setSelectionRange(clean.length, clean.length);
	}
	setPatronStatus("");
});
patronName?.addEventListener("keydown", (e) => {
	if (e.key === "Enter") {
		e.preventDefault();
		renamePatronNip05();
	}
});
patronSave?.addEventListener("click", renamePatronNip05);

// The button says what pressing it will do. While a search is running that is
// `stop`, not a disabled spinner: a four-character suffix averages ~65k keys and
// the ceiling is two million, so a search you cannot call off is a trap. It reads
// the global flag rather than one of its own so a /rotate typed into the terminal
// is offered the same stop.
function syncRotateBtn() {
	if (!rotateBtn) return;
	rotateBtn.textContent = t(rotating ? "settings.rotate_stop" : "settings.rotate_go");
	rotateSuffix.disabled = rotating;
}

rotateSuffix.addEventListener("input", () => {
	const clean = cleanTag(rotateSuffix.value);
	if (clean !== rotateSuffix.value) {
		// only when it actually changed: reassigning value moves the caret to the end,
		// which would make editing the middle of a tag impossible
		const end = rotateSuffix.selectionStart === rotateSuffix.value.length;
		rotateSuffix.value = clean;
		if (!end) rotateSuffix.setSelectionRange(clean.length, clean.length);
	}
	setRotateStatus("");
});

// The warning, and why it is not the same one every time.
//
// Rotating always costs you the key on this device, so it always asks. But a key
// with a profile on it costs you a NAME people know you by, and that is a
// different sentence - so the note escalates when the kind-0 the panel already
// loaded has anything in it. Read from that copy rather than fetched again: it is
// the same data the form directly above the button is showing, so the reader can
// see for themselves what the warning is talking about.
const PROFILE_FIELDS = ["name", "display_name", "about", "picture", "banner", "nip05", "lud16", "website"];

function identityHasProfile() {
	// nothing was loaded for THIS key (profiles off, or the section never opened),
	// so there is nothing we can honestly claim is there
	if (!getProfilesEnabled() || profileEditLoadedPk !== identity.pk) return false;
	const c = loadedProfileContent || {};
	return PROFILE_FIELDS.some((k) => typeof c[k] === "string" && c[k].trim());
}

async function mintIdentity() {
	// a second press is the stop, not a second search
	if (rotating) {
		rotateStop = true;
		return;
	}
	// the field cannot hold anything but hex, so there is nothing left to reject -
	// empty is the random mint, 1-4 characters is the search
	const suffix = cleanTag(rotateSuffix.value);
	setRotateStatus("");
	const yes = await askConfirm({
		title: t("settings.rotate_confirm"),
		preview: t(identityHasProfile() ? "settings.rotate_confirm_profile" : "settings.rotate_confirm_note"),
		ok: t("settings.rotate_confirm_ok"),
	});
	if (!yes) return;

	if (!suffix) {
		applyIdentity(regenerateIdentity());
		afterIdentityChange();
		setRotateStatus(t("settings.rotate_done"), "ok");
		return;
	}

	rotating = true;
	rotateStop = false;
	syncRotateBtn();
	setRotateStatus(t("settings.rotate_searching"));
	try {
		// The field becomes the search while the search is on: every slice puts the
		// tag it just looked at where your tag goes, so the thing being hunted for is
		// shown in the place it will end up. The status line beside it carries the
		// real count, because what the field shows is one key in several thousand.
		const cand = await searchVanity(suffix, (n, tag) => {
			rotateSuffix.value = tag;
			// only the count: the keys going past beside it are the "searching" part,
			// and the chip has to fit at the end of a box four characters wide
			setRotateStatus(t("settings.rotate_tried", { count: formatCount(n) }));
		});
		if (cand) {
			applyIdentity(adoptIdentity(cand.skHex));
			afterIdentityChange();
			setRotateStatus(t("settings.rotate_done"), "ok");
		} else {
			rotateSuffix.value = suffix; // put back what was asked for, not the last key tried
			// stopped on request reads differently from a budget that ran out: one is
			// something you did, the other is the machine giving up on you
			setRotateStatus(t(rotateStop ? "settings.rotate_stopped" : "settings.rotate_giveup"), rotateStop ? "" : "err");
		}
	} finally {
		rotating = false;
		rotateStop = false;
		syncRotateBtn();
	}
}

// grouped thousands, in whatever the reader's locale does with them
function formatCount(n) {
	try {
		return n.toLocaleString(getLocale() || undefined);
	} catch {
		return String(n);
	}
}

rotateBtn.addEventListener("click", mintIdentity);
// Enter in the field is the same press, so a suffix can be typed and committed
// without reaching for the button
rotateSuffix.addEventListener("keydown", (e) => {
	if (e.key !== "Enter") return;
	e.preventDefault();
	mintIdentity();
});

// avatar for a pubkey: the cached profile's proxied image if it has one. `inline`
// styles it for a chat line (vs a users-tab row). `placeholder` reserves blank
// space when there's no avatar (for row alignment); off (chat) shows nothing.
// Where a pubkey's picture lives, or "" if there is nothing to show - profiles are
// off, or we have not resolved them, or they simply have no avatar. Split out from
// avatarHtml because a caller can want the picture without the <img class="avatar">
// that goes with it: a connect four disc puts the same image inside a circle of its
// own (see the c4 renderer), and duplicating the url would mean two places to fix
// when it changes.
//
// The `v` is the profile's own update stamp, so the url is stable for as long as the
// picture is - which matters here more than anywhere else, because a board redraws
// on every single move and a cache-busting url would refetch all of them.
function avatarSrc(pubkey) {
	if (!profilesActive()) return "";
	const cached = profileCache.get(pubkey);
	if (!cached || !cached.hasAvatar) return "";
	// The proxy FIRST when there is one, and that order is deliberate: /api/avatar
	// keeps the reader's browser off a stranger's host, so where it is available it is
	// strictly better than the direct url. The direct url is the fallback for the
	// pure-client path - see profileFromRelays for what that costs.
	if (apiAvailable) return `${API_BASE}/api/avatar?pubkey=${pubkey}&v=${cached.updated || 0}`;
	return cached.picture || "";
}

function avatarHtml(pubkey, { inline = false, placeholder = false } = {}) {
	const src = avatarSrc(pubkey);
	// referrerpolicy on every one of these: with no proxy the host learns an ip, and
	// there is no reason to also tell it which page the reader is on.
	if (src) {
		const face = faceAttrs(pubkey, src);
		return `<img class="${inline ? "avatar avatarInline" : "avatar"}${face.cls}"${face.attr} src="${escapeHtml(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`;
	}
	return profilesActive() && placeholder ? `<span class="avatar avatarBlank"></span>` : "";
}

// --- copy-a-key feedback ------------------------------------------------------
// Held as STATE rather than written straight into the row, because the roster
// re-renders on every presence heartbeat - a class added to the dom would be
// wiped a fraction of a second later, at random, and only sometimes.
let copiedFlash = null; // { pubkey, ok } - a refused clipboard flashes too, in red
let copiedFlashTimer = null;

function flashCopied(pubkey, ok) {
	copiedFlash = { pubkey, ok };
	clearTimeout(copiedFlashTimer);
	copiedFlashTimer = setTimeout(() => {
		copiedFlash = null;
		if (usersGate.classList.contains("show")) renderUsers(currentUsers.talking, currentUsers.present);
	}, 1600);
	if (usersGate.classList.contains("show")) renderUsers(currentUsers.talking, currentUsers.present);
}

function userRowHtml(u, avatarColumn) {
	const ago = u.ts ? `<span class="userAgo">${escapeHtml(formatAgo(u.ts))}</span>` : "";
	const origin = u.teleport ? t("origin.teleport") : t("origin.local");
	// the confirmation takes over the origin slot for a moment: it's the row's
	// right-hand label already, so nothing shifts and nothing new has to be found
	// on screen. local/teleport is not information anyone loses by waiting 1.6s.
	const flashing = copiedFlash && copiedFlash.pubkey === u.pubkey;
	const right = flashing
		? `<span class="userOrigin userCopied" data-ok="${copiedFlash.ok ? "1" : "0"}">` +
			`${escapeHtml(t(copiedFlash.ok ? "profile.npub_copied" : "profile.npub_copy_failed"))}</span>`
		: `<span class="userOrigin ${u.teleport ? "teleport" : "local"}">${escapeHtml(origin)}</span>`;
	return (
		`<div class="userRow" data-pubkey="${escapeHtml(u.pubkey)}">` +
		`<span class="userMeta">` +
		avatarHtml(u.pubkey, { placeholder: avatarColumn }) +
		`<span style="color:${u.color}"><span${nameAttrs(u.pubkey, u.who)}>@${escapeHtml(clipText(u.who, 22))}</span><span class="sfx">#${escapeHtml(u.tag)}</span></span>` +
		// the name verdict, beside the name it is about
		verdictMark(u.pubkey, u.who) +
		ago +
		`</span>` +
		right +
		`</div>`
	);
}

// present (lurking) users come from kind-20001 snapshots; shape them like talking
// rows and drop anyone already shown above as actively talking.
function presentRows(snapshot, excludePubkeys) {
	return snapshot
		.filter((p) => p && typeof p.pubkey === "string" && !excludePubkeys.has(p.pubkey) && !isBlocked(p.pubkey))
		.map((p) => ({
			pubkey: p.pubkey,
			who: p.name || "anon",
			tag: p.pubkey.slice(-4),
			color: pubkeyColor(p.pubkey),
			teleport: !!p.teleport,
			ts: p.createdAt, // heartbeat time, for the "x ago" badge
		}));
}

function renderUsers(talking, present) {
	// only reserve the left avatar column when someone in the list actually has a
	// picture. most users are burner keys with no nostr profile, so without this
	// the whole list would be permanently indented for avatars nobody has.
	const avatarColumn = [...talking, ...present].some((u) => {
		const cached = profileCache.get(u.pubkey);
		return cached && cached.hasAvatar;
	});

	let html = "";
	if (talking.length) {
		html += `<div class="usersBarrier">${escapeHtml(t("users.present"))}</div>`;
		html += talking.map((u) => userRowHtml(u, avatarColumn)).join("");
	}
	if (present.length) {
		html += `<div class="usersBarrier">${escapeHtml(t("users.ghosts", { count: present.length }))}</div>`;
		html += present.map((u) => userRowHtml(u, avatarColumn)).join("");
	}
	usersList.innerHTML = html;
}

// The channel's location, tapped.
//
// It names a place, and the map is where a place goes - so the label is the door
// rather than something you have to go and find the map for. openMap already centres
// on the focused channel (see the focusGeohash call in it), and this label only ever
// exists for a channel that HAS a location: renderUsersLocation hides itself outright
// when geohashCell throws, which is every word channel. So there is nothing to guard
// here that is not already guarded there.
//
// Following the map's own rule, this is a doorway rather than a stack frame: openMap
// closes the users panel, and leaving the map puts you in the chat rather than back on
// the list. That is what every other way into the map does, and one entrance behaving
// differently would be the odd thing.
function openMapFromUsersLocation() {
	if (usersLocation.hidden) return;
	// A room with talk in it wants the heat map - where else it is happening right
	// now. A silent one has nothing to heat, so it wants location notes: what was
	// left there instead.
	const talking = !!focusedGeo && entries.some((e) => !e.system && e.geo === focusedGeo);
	openMap({ need: talking ? "live" : "notes" });
}

usersLocation.addEventListener("click", openMapFromUsersLocation);
// role="button" is a promise that the keyboard works too, and a div does not keep it
// on its own - Enter and Space are what a button answers to.
usersLocation.addEventListener("keydown", (e) => {
	if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
	e.preventDefault(); // Space would otherwise scroll the panel underneath
	openMapFromUsersLocation();
});

function renderUsersLocation(geo) {
	let cell;
	try {
		cell = geohashCell(geo); // throws on a non-geohash (word) channel
	} catch {
		usersLocation.hidden = true;
		usersLocation.innerHTML = "";
		return;
	}
	// meta line: the channel's coverage distance and the cell-center coordinates
	// (decimals scale with the geohash precision), bullet-separated like native.
	// always available - pure client math, offline too.
	const dp = Math.max(1, Math.min(5, geo.length - 1));
	const coords = `${cell.lat.toFixed(dp)}, ${cell.lon.toFixed(dp)}`;
	const meta = `${formatDistance(cell.spanKm)} • ${coords}`;
	usersLocation.innerHTML =
		`<div id="usersPlace" class="usersPlace"></div>` +
		`<div class="usersCoverage">${escapeHtml(meta)}</div>`;
	usersLocation.hidden = false;

	// decorate with the place name once (if) the api answers - guard against the
	// panel having closed or the channel having changed in the meantime.
	fetchGeoPlace(geo).then((place) => {
		if (focusedGeo !== geo || !usersGate.classList.contains("show")) return;
		const el = document.getElementById("usersPlace");
		if (!el || place === undefined) return; // api unreachable - leave coverage-only
		if (!place || !place.country) {
			// geocodable coordinates that resolve to nowhere (open ocean, poles...)
			el.textContent = t("users.international");
			return;
		}
		const parts = [place.city, place.region, place.country].filter(Boolean);
		const flag = flagEmoji(place.cc);
		// "~" marks an approximate sub-country locale (like native); a bare country
		// name (a 1-2 char geohash) isn't approximate - it IS the whole country.
		const approx = place.city || place.region ? "~" : "";
		el.textContent = approx + parts.join(", ") + (flag ? " " + flag : "");
	});
}

// snapshot of who's in the focused channel: actively-talking users (latest
// message per pubkey, freshest first) at the top, then a barrier, then users
// we've only detected via presence (kind-20001) heartbeats - "lurkers". In assist
// mode the api supplies the presence snapshot; in relay mode we use the 20001
// events we read directly.
async function openUsers() {
	if (!focusedGeo) return;
	const geo = focusedGeo;

	const latest = talkers(geo); // full roster - everyone who's talked here stays listed
	const talking = [...latest.values()].filter((u) => !isBlocked(u.pubkey)).sort((a, b) => b.ts - a.ts);
	const talkingPubkeys = new Set(latest.keys());
	talkingPubkeys.add(identity.pk); // never show yourself as a ghost (assist snapshot includes you)

	usersTitle.textContent = t("users.title", { geo: clipText(geo, 14) });
	updateNotesButton();
	renderUsersLocation(geo);
	showUsers(geo, talking, presentRows(localPresence(geo), talkingPubkeys));
	usersGate.classList.add("show");

	if (liveSource === "assist") {
		try {
			const res = await fetch(`${API_BASE}/api/presence?geo=${encodeURIComponent(geo)}`, { cache: "no-store" });
			if (!res.ok) return;
			const data = await res.json();
			// still on the same channel + panel open? then merge the api snapshot
			if (focusedGeo === geo && usersGate.classList.contains("show") && Array.isArray(data.users)) {
				showUsers(geo, talking, presentRows(data.users, talkingPubkeys));
			}
		} catch {
			// keep the synchronous (local) render
		}
	}
}

// the users panel's current state, so async profile hydration always re-renders
// the latest lists (not a stale snapshot captured before the api presence merge).
let currentUsers = { geo: null, talking: [], present: [] };

function showUsers(geo, talking, present) {
	currentUsers = { geo, talking, present };
	renderUsers(talking, present);
	hydrateProfiles();
}

// fetch profiles for the users shown, then re-render once so their avatars appear.
// no-op when profiles are inactive or everyone's already cached.
function hydrateProfiles() {
	if (!profilesActive()) return;
	const { geo, talking, present } = currentUsers;
	const all = [...new Set([...talking, ...present].map((u) => u.pubkey))];
	// run every shown profile through fetchProfile: cold ones get fetched, warm-but-
	// stale ones get a background revalidate (they repaint themselves on change).
	all.forEach((pk) => fetchProfile(pk));
	// the cold ones additionally need one render here so their avatars first appear.
	const cold = all.filter((pk) => !profileCache.has(pk));
	if (!cold.length) return;
	Promise.allSettled(cold.map((pk) => fetchProfile(pk))).then(() => {
		if (focusedGeo === currentUsers.geo && usersGate.classList.contains("show")) {
			renderUsers(currentUsers.talking, currentUsers.present);
		}
	});
}

let openProfilePubkey = null; // pubkey the profile card is currently showing (for background repaints)

// nostr profile card: tap a user to see their avatar + bio (profiles must be on).
// The open card's picture and banner: blurred or clear, and what the label over them
// says. Asked again whenever the answer can change - a verdict, a settings switch,
// following or whitelisting them.
function syncProfileFaces() {
	for (const img of [profileBanner, profileAvatar]) {
		const box = img.parentElement;
		const src = (openProfilePubkey && !img.hidden && img.getAttribute("src")) || "";
		const hidden = faceHidden(openProfilePubkey, src);
		box.hidden = !src;
		box.classList.toggle("faceBox", hidden);
		img.classList.toggle("faceCensored", hidden);
		const label = box.querySelector(".mediaCensorOverlay");
		label.hidden = !hidden;
		label.textContent = hidden ? scanOverlayText(src) : "";
		if (hidden) requestScan(src); // does nothing while the picture check is off
	}
}

// a tap on a blurred one opens it, here and beside their messages
for (const img of [profileBanner, profileAvatar]) {
	img.parentElement.addEventListener("click", () => {
		const src = img.getAttribute("src") || "";
		if (!faceHidden(openProfilePubkey, src)) return;
		revealedImages.add(faceKey(src));
		for (const el of document.querySelectorAll(`img.faceCensored[data-scan-url="${cssEscape(src)}"]`)) {
			el.classList.remove("faceCensored");
			el.removeAttribute("data-scan-url");
		}
		syncProfileFaces();
	});
}

// every list a face is drawn in, after a settings switch (the feed repaints itself)
function refreshFaces() {
	syncProfileFaces();
	if (usersGate.classList.contains("show")) renderUsers(currentUsers.talking, currentUsers.present);
	if (addedGate?.classList.contains("show")) renderAddedList();
	if (liveOpen) {
		delete livePreview.dataset.address; // the stage keeps itself between refreshes: draw it again
		renderLive();
	}
}

async function openProfileCard(pubkey) {
	if (!profilesActive()) return;
	openProfilePubkey = pubkey;
	// The handle at the top is the chat name - what this person calls themselves
	// HERE - and the nostr display name goes in the "aka" slot beside it. A card
	// opened from a message always has the first, because the message is sitting
	// right there carrying it.
	//
	// /profile <npub> has neither: a key pasted from somewhere else names somebody
	// who may never have said a word in this client. So "who" is left empty for
	// them and filled in from the profile once it lands, rather than captioning a
	// stranger "anon" and then listing their real name as an alias for it.
	// Your own card is the exception: nobody knows your chat name better than this
	// client does, whether or not you have said anything yet.
	const isSelf = pubkey.toLowerCase() === identity.pk.toLowerCase();
	const entry = entries.find((e) => !e.system && e.pubkey === pubkey);
	let who = isSelf ? name : entry ? entry.who : profileCache.get(pubkey)?.name || "";
	renderProfileName(pubkey, who || "anon", "");
	// the npub is derived straight from the pubkey (no profile needed), so show it
	// right away - it's how people look this identity up on other nostr clients.
	const npub = pkToNpub(pubkey);
	profileNpub.dataset.npub = npub;
	profileNpubKey.textContent = `${npub.slice(0, 12)}...${npub.slice(-8)}`;
	profileNpubHint.textContent = t("settings.copy_nsec");
	profileNpub.hidden = false;
	// messaging yourself is not a thing; your own card is then just a card, and
	// close is the only control left on it (which is why it takes a border - see
	// the .profileAction rule in the stylesheet).
	// Nor is it a thing when the card was opened FROM their thread by tapping the
	// header - "direct message" would put you back exactly where you already are.
	const inTheirThread = activeDmPubkey === pubkey.toLowerCase() && dmGate.classList.contains("show");
	profileDm.hidden = isSelf || inTheirThread;
	syncProfileWhitelist();
	updateAddedButtons();
	// the list is the key's, so make sure we have read it before offering to edit it
	// (the guard in setAdded is the real safety net; this just gets the read started)
	if (!contactsLoaded) loadContacts();
	renderIdentityRows(null); // clears the rows AND any verdict left from the last profile
	const zapLine = document.getElementById("profileZaps");
	if (zapLine) zapLine.hidden = true; // ...and the last card's zap line
	// ...and so does the notes control, for the same reason and one worse
	// consequence. The lookup only starts after the profile resolves, so until
	// this it carried the PREVIOUS card's answer - a card could open reading
	// "view 3 notes" about somebody else, and tapping it opened their notes.
	resetAuthorNotes();
	resetFollowFeed();
	profileAbout.textContent = t("profile.loading");
	renderSite(null);
	profileAvatar.hidden = true;
	profileBanner.hidden = true;
	syncProfileFaces();
	profileBanner.classList.remove("bannerTall"); // recomputed per banner once it loads
	profileCard.classList.remove("hasBanner");
	profileCard.scrollTop = 0;
	profileGate.classList.add("show");

	const profile = await fetchProfile(pubkey, { force: pubkey === identity.pk });
	if (!profileGate.classList.contains("show")) return; // dismissed while loading

	const rev = profile ? profile.updated || 0 : 0; // busts the browser image cache when the profile is edited
	if (profile && profile.hasAvatar) {
		// proxy where there is one, the profile's own url otherwise - see avatarSrc
		profileAvatar.src = apiAvailable
			? `${API_BASE}/api/avatar?pubkey=${pubkey}&v=${rev}`
			: profile.picture || "";
		profileAvatar.hidden = !profileAvatar.src;
	}
	if (profile && profile.hasBanner) {
		// once we know the banner's real dimensions, tall (portrait) ones switch to
		// fit-to-width so they show fully without side bars; wide ones keep the
		// default capped/contain rendering untouched.
		profileBanner.onload = () => {
			// anything not strictly wider than it is tall (portrait or square) would
			// otherwise get side bars - fit those to the width instead.
			profileBanner.classList.toggle("bannerTall", profileBanner.naturalHeight >= profileBanner.naturalWidth);
		};
		profileBanner.src = apiAvailable
			? `${API_BASE}/api/banner?pubkey=${pubkey}&v=${rev}`
			: profile.banner || "";
		profileBanner.hidden = !profileBanner.src;
		// ...and only claim the overlap layout if a banner is actually being drawn
		if (profileBanner.src) profileCard.classList.add("hasBanner"); // overlaps the avatar onto the banner
	}
	syncProfileFaces();
	if (!who) who = (profile && profile.name) || "";
	// with the handle now coming from the profile, the alias is the same string and
	// renderProfileName drops it - the card says the name once, as it should
	renderProfileName(pubkey, who || "anon", (profile && profile.name) || "");
	renderIdentityRows(profile);
	renderProfileZaps(pubkey);
	// The bio, or nothing. There used to be a "no nostr profile" placeholder for a
	// genuinely empty identity, which described almost everybody: burner keys are
	// how bitchat works, so the line appeared on nearly every card and announced
	// the normal case as if it were a fault. A card with no bio, no nip-05 and no
	// zap address already looks like a card with nothing on it.
	// (.profileAbout:empty collapses, taking its divider rule with it.)
	profileAbout.textContent = (profile && profile.about) || "";
	renderSite(profile);
	// both claims point at someone else's server, so they resolve after the card is
	// already up rather than holding it hostage to a slow domain
	checkProfileClaims(pubkey, profile);
	lookUpAuthorNotes(pubkey, who);
	lookUpFollowFeed(pubkey);
}

// --- "view feed": what the people THIS person follows are saying ---------------
//
// The card already answers "what has this person written" (the notes row) and
// "who do they read" (favorites). This is the third question, and the one that is
// actually a feed: their follow list, and the recent posts of everybody on it,
// newest first.
//
// The button only exists when there is something behind it. A follow list is a
// public kind-3 event, so the answer is knowable - but it is a relay round trip,
// so it is asked for AFTER the card is up and the button appears when the answer
// comes back. A card for somebody who follows nobody (which is most burner keys)
// never shows it at all.
//
// Cached per pubkey for the session. Opening a card, closing it and opening it
// again is the most ordinary thing a reader does, and a follow list does not change
// between two of those - nor does the favorites list, which reads the same event
// through FOLLOW.fetchContactList and gets it from this cache's twin inside that
// module.
const FEED_AUTHORS_MAX = 500; // 5 filters of 100; past this the list is truncated, not sampled
const FEED_PAGE = 40; // notes on the first page of a feed
const FEED_PROFILE_FRESH_MS = 12 * 3600_000; // a name kept from an earlier visit is looked up again after this
const FEED_PROFILE_FETCH = 40; // authors whose names are looked up so the rows read as people
const followsCache = new Map(); // pubkey -> string[] of pubkeys they follow
let followFeedToken = 0;
let followFeedFor = { pubkey: "", who: "", follows: [] };

// Both controls that lead somewhere through this person's follow list - the feed,
// and `favorites` which is the list itself. Neither is worth offering until there
// is a list: "favorites" opening on "follows nobody" was a button whose only
// possible outcome was to say there was nothing there.
//
// The cost of the rule is that an unreachable relay now reads the same as an empty
// list - both leave the buttons off.
function syncFollowControls(show) {
	profileFeed.hidden = !show;
	profileAdded.hidden = !show;
}

function resetFollowFeed() {
	followFeedToken++;
	syncFollowControls(false);
	followFeedFor = { pubkey: "", who: "", follows: [] };
}

// Answers with what happened: "ok", "unreachable", "none" (follows nobody), "stale"
// (a later card won the race), or "" for a key that is not one.
//
// The CARD ignores all of that - a control it cannot offer is simply not drawn, and
// there is nothing to explain to somebody who never saw a button. /feed cannot do
// that: it was asked a direct question and has to answer it, and "we could not reach
// their follow list" and "they follow nobody" are different answers. Reported rather
// than worked out again by the caller, because a second copy of this lookup is a
// second thing to keep in step.
async function lookUpFollowFeed(pubkey) {
	const token = ++followFeedToken;
	const pk = String(pubkey || "").toLowerCase();
	if (!pk) return "";
	const isSelf = pk === identity.pk.toLowerCase();

	// Your own list is already here, or on its way, and it is the authority - a
	// relay fetch could hand back a copy that predates a follow you added a moment
	// ago. Not cached for the same reason: it changes under you.
	let follows;
	if (isSelf) {
		// the copy kept here opens it at once, and is checked behind it
		const reading = loadContacts();
		if (!contactTags.length) await reading;
		follows = FOLLOW.followsFrom(contactTags).map((f) => f.pubkey);
	} else {
		follows = followsCache.get(pk);
		if (!follows) {
			let res = null;
			try {
				res = await FOLLOW.fetchContactList(pk);
			} catch {
				res = null;
			}
			// An unreachable relay is not an empty follow list, and must not be cached
			// as one - the buttons would then stay missing for the rest of the session
			// on a card that has plenty behind it.
			if (!res || !res.reachedRelays) return "unreachable";
			follows = FOLLOW.followsFrom(res.tags).map((f) => f.pubkey);
			followsCache.set(pk, follows);
		}
	}
	if (token !== followFeedToken) return "stale"; // another card opened while we asked
	if (!follows.length) return "none"; // follows nobody: no buttons, nothing to explain

	followFeedFor = { pubkey: pk, who: displayNameForPubkey(pk), follows };
	syncFollowControls(true);
	return "ok";
}

// Open it: the follows' recent posts, newest first, in the notes sheet.
//
// The sheet is the right home for this and not a new panel - it already renders
// exactly these rows (author, age, body, media, the tap-for-actions popup) and it
// already pages backwards through history. What it has never done before is show
// rows by more than one person, which costs it nothing: every row has always
// printed its own author.
// `reuse`: the sheet is already up (the menu opens it at once, loading, while the
// follow list is looked up) - fill it rather than open it a second time, which would
// push a second [BACK] for the same place.
async function openFollowFeed({ reuse = false, source = null } = {}) {
	const { pubkey, who, follows } = source || followFeedFor;
	if (!pubkey || !follows.length) return;
	const authors = follows.slice(0, FEED_AUTHORS_MAX);
	if (!reuse) {
		// BEFORE the close, not after: a place is read off what is on screen, so a push
		// that runs once the card is down reads an empty screen and records nothing -
		// which is exactly how the feed ended up with no [BACK] on it.
		navPush(); // the card is where back returns to
		closeProfileCard();
		closeUsers();
	}

	// live: kept current while open, see features/feed-live.js
	const own = pubkey.toLowerCase() === identity.pk.toLowerCase();
	const view = (reuse && authorNotesView?.own && authorNotesView) || { state: "loading", notes: [], pubkey: "", paging: false, misses: 0, own };
	Object.assign(view, { authors, done: false, live: true, page: FEED_PAGE });
	if (own) view.mode = ownFeedMode();
	authorNotesView = view;
	notesGeo = "";
	toggleNotesMenu(false);
	notesPanel.classList.add("authorMode");
	resetNoteThread(); // a person's page opens on the page, not a thread left over from before
	const name = (who || "").trim() || t("profile.someone");
	notesTitle.innerHTML = feedTitleHtml(name, pubkey);
	notesGate.classList.add("show");
	// your own feed starts from where it was left; feed-live.js catches it up from there
	if (view.notes.length) {
		view.lapsed = true;
		renderNotes();
		return;
	}
	renderNotes();

	// drawn as soon as one relay has answered; the others fill it in
	const show = (notes) => {
		const held = new Set(notes.map((n) => n.id));
		const floor = notes.length >= FEED_PAGE && view.notes.length <= FEED_PAGE ? notes[notes.length - 1].createdAt : 0;
		const first = view.state === "loading";
		view.notes = notes.concat(view.notes.filter((n) => !held.has(n.id) && n.createdAt >= floor)).sort((a, b) => b.createdAt - a.createdAt);
		view.state = "ready";
		if (authorNotesView !== view) return; // filled in all the same: [BACK] may return to it
		if (first) renderNotes();
		else renderNotesSoon();
		fetchFeedProfiles(view, view.notes);
	};
	let notes = [];
	try {
		notes = await fetchNotesByAuthors(authors, { relays: authorNotesRelays(), selfPubkey: identity.pk, limit: FEED_PAGE, onPartial: show });
	} catch {}
	show(notes);
	keepOwnFeed(view);
}

// The first page of your own feed, kept on this device for the next time it is opened.
function keepOwnFeed(view = authorNotesView) {
	if (!view?.own || !view.mode || !view.live || !view.notes.length) return;
	const page = view.notes.slice(0, FEED_PAGE);
	const quotes = new Set();
	for (const n of page) {
		if (n.replyTo?.id) quotes.add(n.replyTo.id);
		for (const f of findRefs(n.content || "")) if (f.ref.type === "event") quotes.add(f.ref.id);
	}
	const raws = [...quotes].map((id) => quotedNotes.get(id)?.raw).filter(Boolean);
	keepFeed(view.mode, identity.pk, page.map((n) => n.raw).filter(Boolean), raws);
}
document.addEventListener("visibilitychange", () => document.hidden && keepOwnFeed());

function keptOwnFeed() {
	const { events, quotes } = keptFeed(ownFeedMode(), identity.pk);
	const now = Date.now() / 1000;
	const note = (ev) => noteFromEvent(ev, { geohash: geohashOf(ev), mine: ev.pubkey === identity.pk });
	try {
		for (const ev of quotes) if (!quotedNotes.has(ev.id)) quotedNotes.set(ev.id, note(ev));
		return events.map(note).filter((n) => !isForgotten(n.id) && (!n.expiresAt || n.expiresAt > now));
	} catch {
		return [];
	}
}

// --- a search of the whole network: #tags and words -------------------------------
//
// What the feed's search box does when you press search, and what tapping a #tag in a
// feed opens: a NEW feed, fetched from the relays for that question - everybody's notes
// carrying the tags, or matching the words - rather than a filter over whatever the
// feed you were in happened to have loaded. The same sheet as any feed, so paging,
// reactions and [BACK] all come with it. Open to anyone, so the usual filters apply on
// the way in (blocks hide people here as everywhere) and strangers' pictures are
// blurred.
//
//   #tags   all of them, asked of the usual relays and the search relays
//   words   full text, asked of the search relays (SEARCH_RELAYS - ordinary relays
//           refuse the field), with any #tags in the same question
//   @names  are not a network question - see setNotesSearch; they narrow the feed
//           that is open, and are left out of what goes to the relays
const SEARCH_TAG_RE = /#([\p{L}\p{N}_]+)/gu;

function parseSearch(q) {
	const raw = String(q || "").trim();
	const tags = [...new Set([...raw.matchAll(SEARCH_TAG_RE)].map((m) => m[1]))];
	const text = raw
		.replace(SEARCH_TAG_RE, " ")
		.split(/\s+/)
		.filter((w) => w && w[0] !== "@" && w !== "#")
		.join(" ");
	return { tags, text, query: raw };
}

// the relays a search goes to: tags anywhere glub reads, words only where search is spoken
function searchRelaysFor({ text }) {
	const sea = SEARCH_RELAYS.filter((u) => !isRelayBlocked(u));
	return text ? sea : [...new Set([...authorNotesRelays(), ...sea])];
}

function fetchSearchPage(search, until = 0, onPartial) {
	return fetchNotesBySearch(search, { relays: searchRelaysFor(search), selfPubkey: identity.pk, known: new Set(FOLLOW.follows(contactTags)), limit: FEED_PAGE, until, onPartial });
}

// `replace`: a search typed from a search's own results takes that feed's place rather
// than stacking on top of it, so [BACK] still leads to where the searching started
async function openSearchFeed(q, { replace = false } = {}) {
	const search = parseSearch(q);
	if (!search.tags.length && !search.text) return;
	const query = [...search.tags.map((t) => "#" + t), search.text].filter(Boolean).join(" ");
	if (authorNotesView?.search && authorNotesView.search.query.toLowerCase() === query.toLowerCase()) return; // already here
	if (!replace) navPush(); // the feed you searched from is where [BACK] returns to
	closeProfileCard();
	closeUsers();
	const one = search.tags.length === 1 && !search.text;
	authorNotesView = {
		state: "loading",
		notes: [],
		pubkey: "",
		hashtag: one ? search.tags[0] : "",
		search: { tags: search.tags, text: search.text, query },
		paging: false,
		done: false,
		misses: 0,
		emptyKey: one ? "notes.hashtag_empty" : "notes.search_sea_empty",
	};
	notesGeo = "";
	toggleNotesMenu(false);
	notesPanel.classList.add("authorMode");
	resetNoteThread();
	notesTitle.innerHTML = `<span class="notesTitleGeo">${escapeHtml(clipText(query, 32))}</span>`;
	notesGate.classList.add("show");
	renderNotes();
	showSearchQuery(query);

	const view = authorNotesView;
	let notes = [];
	try {
		notes = await fetchSearchPage(view.search, 0, (some) => {
			if (authorNotesView !== view || view.state !== "loading") return;
			view.state = "ready"; // the first relay's answer, while the rest are on their way
			view.notes = some;
			renderNotes();
			fetchFeedProfiles(view, some);
		});
	} catch {
		notes = [];
	}
	if (view.notes.length > notes.length) notes = view.notes; // it was scrolled on from meanwhile
	view.state = "ready"; // as in openFollowFeed: [BACK] may return to it
	view.reached = notes.reached || 0;
	view.notes = notes;
	if (authorNotesView !== view) return;
	renderNotes();
	fetchFeedProfiles(view, notes);
	if (view.reached) loadOlderAuthorNotes(); // too few to scroll by, and more behind the spam
}

// tapping a #tag in a feed
function openHashtagFeed(tag) {
	const clean = String(tag || "").replace(/^#/, "").trim();
	if (clean) openSearchFeed("#" + clean);
}

// names for a feed's authors, repainting as they land
function fetchFeedProfiles(view, notes) {
	if (!profilesActive()) return;
	const seen = [];
	for (const n of notes) if (!seen.includes(n.pubkey)) seen.push(n.pubkey);
	for (const pk of seen.slice(0, FEED_PROFILE_FETCH)) {
		if (profileCache.has(pk) && Date.now() - (profileFetchedAt.get(pk) || 0) < FEED_PROFILE_FRESH_MS) continue;
		fetchProfile(pk).then(() => {
			if (authorNotesView === view) renderNotesSoon();
		});
	}
}

// --- your own feed: following or explore ------------------------------------------
//
// The same switch the live streams page has, on the one feed where it means something:
// yours. FOLLOWING is strictly the people you follow. EXPLORE is the hand-kept list -
// the follows of the curator accounts (see curated.js) - for a feed with
// something in it before you have followed anybody. Somebody else's feed has no switch:
// it is their follows, and that is the whole point of opening it.
const STORAGE_OWN_FEED_KEY = "glub_own_feed";
function ownFeedMode() {
	try {
		return localStorage.getItem(STORAGE_OWN_FEED_KEY) === "explore" ? "explore" : "following";
	} catch {
		return "following";
	}
}
function setOwnFeedMode(mode) {
	try {
		localStorage.setItem(STORAGE_OWN_FEED_KEY, mode === "explore" ? "explore" : "following");
	} catch {}
}

// "feed of name#tag", and on your own feed the switch right after it
function feedTitleHtml(who, pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	const self = !!pk && pk === identity.pk.toLowerCase();
	// yours is titled with the name you typed, which this client knows better than any
	// lookup - the follow list path names you "anon" when you have no profile
	const shown = self ? (name || "").trim() || who : who;
	let html = `${escapeHtml(t("notes.feed_of"))} <span class="notesTitleGeo">${escapeHtml(clipText(shown, 20))}#${escapeHtml(pk.slice(-4))}</span>`;
	return html;
}

// The switch's row: shown only on your own feed, worded and coloured the way the live
// streams page does it (explore in the channel colour, as that page's wider mode is).
// Run from renderNotes, so every way the sheet changes keeps it right.
function syncFeedMode() {
	const own = !!(authorNotesView && authorNotesView.own && notesGate.classList.contains("show"));
	feedModeBtn.hidden = !own;
	if (!own) return;
	const ex = ownFeedMode() === "explore";
	feedModeBtn.textContent = t(ex ? "notes.feed_explore" : "notes.feed_following");
	feedModeBtn.classList.toggle("danger", ex);
	feedModeBtn.setAttribute("aria-pressed", ex ? "true" : "false");
	feedModeBtn.title = t(ex ? "notes.feed_explore_hint" : "notes.feed_following_hint");
}

// the explore list, ready to hand to openFollowFeed - [] when it could not be had
async function exploreFeedAuthors() {
	let list = [];
	try {
		list = (await loadCuratedAuthors()) || [];
	} catch {
		list = [];
	}
	if (!list.length) return []; // the list could not be read: say so, rather than show a feed of one
	const me = identity.pk.toLowerCase();
	// these first, so the cap on a feed's authors never cuts them - and even when one is
	// you: it is in everybody's explore, so it is in yours
	const always = CURATED_ALWAYS.filter((pk) => !isBlocked(pk));
	return [...always, ...list.filter((pk) => pk !== me && !isBlocked(pk) && !always.includes(pk))];
}

// --- the add / remove / added-users controls ---------------------------------
//
// One slot for add-or-remove, showing whichever one is not a no-op, the same way
// the block control works. The list button is on everybody's card and not just your
// own, because a nostr follow list is a public event - anyone can already read
// anyone's, and pretending otherwise would only hide it from the person least
// likely to be surprised by it.
// The whitelist pair on the profile card. Same two functions the popup uses, handed
// this card's elements - including the rule that the admin button hides the local one
// wherever it is offered, which is why they are called in this order.
function syncProfileWhitelist() {
	const pk = openProfilePubkey;
	// Off the card: the whitelist is reached from a message's action popup, and the
	// card keeps to the person-level verbs. Both buttons stay in the markup and this
	// function stays wired, so dropping this line brings them back.
	const PROFILE_WHITELIST_SHOWN = false;
	if (!pk || !PROFILE_WHITELIST_SHOWN) {
		profileWhitelist.hidden = true;
		profileWhitelistAdmin.hidden = true;
		return;
	}
	const isSelf = pk.toLowerCase() === identity.pk.toLowerCase();
	syncWhitelistAction(pk, isSelf, wlProfileEls);
	syncWhitelistAdminAction(pk, isSelf, wlProfileEls);
}

function updateAddedButtons() {
	const pk = openProfilePubkey;
	if (!pk) return;
	const isSelf = pk.toLowerCase() === identity.pk.toLowerCase();
	const added = isAdded(pk);
	// adding yourself is not a thing, and neither is removing yourself
	profileAdd.hidden = isSelf || added;
	profileRemove.hidden = isSelf || !added;
	// one slot, two states, like the pair above: whichever is not a no-op. data-i18n is
	// what carries the label, so a change of language re-reads the right one.
	const blocked = isBlocked(pk);
	profileBlock.hidden = isSelf;
	profileBlock.classList.toggle("danger", !blocked);
	profileBlock.setAttribute("data-i18n", blocked ? "actions.unblock" : "actions.block");
	profileBlock.textContent = t(blocked ? "actions.unblock" : "actions.block");
	syncProfileFaces(); // following them is what clears their pictures
	// `favorites` is NOT set here any more: whether this person has a follow list to
	// show is a question for the follow lookup (see syncFollowControls), and this
	// runs before it has an answer - and again after every add/remove, where
	// un-hiding it would put the button back on a card that had none.
	//
	// Your own card is the one place where adding somebody can turn the list from
	// empty into not-empty while you are looking at it, so it re-asks.
	if (isSelf) lookUpFollowFeed(pk);
}

// Add or remove, with the button saying what is happening while it happens - the
// publish is a relay round trip and a control that sits there looking untouched for
// two seconds reads as broken.
async function toggleAdded(pubkey, add) {
	const btn = add ? profileAdd : profileRemove;
	const label = btn.textContent;
	btn.disabled = true;
	btn.textContent = t("added.working");
	const res = await setAdded(pubkey, add);
	btn.disabled = false;
	btn.textContent = label;
	if (openProfilePubkey === pubkey) updateAddedButtons();

	// setAdded announces its own refusals (they are facts about the relays, not about
	// this button), so there is nothing to add here beyond stopping.
	if (!res.ok) return;
	if (res.unchanged) return;
	if (!res.accepted) {
		// signed and sent, but nothing acknowledged. Local state already moved, so say
		// what is actually true rather than claiming success or rolling back.
		appendSystem(t("added.unconfirmed"));
		return;
	}
	appendSystem(t(add ? "added.added" : "added.removed", { name: clipText(displayNameForPubkey(pubkey), 24) }));
}

// --- the added-users panel ------------------------------------------------------
// Whose list is on screen. Your own is held in memory; anyone else's is fetched when
// you ask for it, and never cached - it is their list, and a stale copy of somebody
// else's follows is worse than a spinner.
let addedListOwner = "";
let addedListToken = 0;

async function openAddedList(pubkey) {
	const pk = String(pubkey || identity.pk).toLowerCase();
	addedListOwner = pk;
	const token = ++addedListToken;
	const isSelf = pk === identity.pk.toLowerCase();
	renderAddedTitle();
	addedList.innerHTML = `<div class="usersBarrier">${escapeHtml(t("added.loading"))}</div>`;
	addedGate.classList.add("show");

	// our own list is already here (or on its way); everyone else's is a fresh read
	let follows;
	if (isSelf) {
		await loadContacts();
		follows = FOLLOW.followsFrom(contactTags);
	} else {
		const res = await FOLLOW.fetchContactList(pk);
		follows = res.reachedRelays ? FOLLOW.followsFrom(res.tags) : null;
	}
	if (token !== addedListToken) return; // a later open won the race
	addedListRows = follows;
	renderAddedList();
	// names make the list readable, and most of these people have never said a word
	// in this client - so fetch what we can and repaint as they land
	if (follows && profilesActive()) {
		for (const f of follows.slice(0, ADDED_PROFILE_FETCH)) {
			if (profileCache.has(f.pubkey)) continue;
			fetchProfile(f.pubkey).then(() => {
				if (token !== addedListToken) return;
				rebuildContacts(); // a resolved name may be one we now recognise
				renderAddedList();
			});
		}
	}
}

const ADDED_PROFILE_FETCH = 40; // profiles to look up for a list; beyond this, keys only
let addedListRows = null; // null = still loading or unreachable

// Whose list this is. Redrawn with the list rather than written once at open,
// because the name can arrive after the panel does: displayNameForPubkey reads the
// profile cache, and a card opened by npub may still be filling it. Written once,
// a heading that said "anon's favorites" stayed saying it for as long as the panel
// was up, even after the name landed.
function renderAddedTitle() {
	const isSelf = addedListOwner === identity.pk.toLowerCase();
	addedTitle.textContent = isSelf
		? t("added.list_mine")
		: t("added.list_of", { name: clipText(displayNameForPubkey(addedListOwner), 20) });
}

function renderAddedList() {
	renderAddedTitle();
	if (addedListRows === null) {
		addedList.innerHTML = `<div class="usersBarrier">${escapeHtml(t("added.unreachable"))}</div>`;
		return;
	}
	if (!addedListRows.length) {
		addedList.innerHTML = `<div class="usersBarrier">${escapeHtml(t("added.empty"))}</div>`;
		return;
	}
	const avatarColumn = addedListRows.some((f) => profileCache.get(f.pubkey)?.hasAvatar);
	addedList.innerHTML = addedListRows
		.map((f) => {
			// the petname you gave them wins, then their nostr name, then whatever they
			// last called themselves in chat - the most personal name we have for them
			const who = f.petname || profileCache.get(f.pubkey)?.name || chatNameFor(f.pubkey) || "anon";
			const mineToo = isAdded(f.pubkey);
			return (
				`<div class="userRow" data-pubkey="${escapeHtml(f.pubkey)}">` +
				`<span class="userMeta">` +
				avatarHtml(f.pubkey, { placeholder: avatarColumn }) +
				`<span style="color:${pubkeyColor(f.pubkey)}">@${escapeHtml(clipText(who, 22))}` +
				`<span class="sfx">#${escapeHtml(f.pubkey.slice(-4))}</span></span>` +
				`</span>` +
				// on somebody else's list, say which of these you have added too
				(!mineToo || addedListOwner === identity.pk.toLowerCase() ? "" : `<span class="userOrigin local">${escapeHtml(t("added.mine_too"))}</span>`) +
				`</div>`
			);
		})
		.join("");
}

// --- "what has this person left on the map" ----------------------------------
// A profile card says who somebody is; this says where they've been. It runs
// after the card is already up, because it is a relay round trip and the card
// must not wait on it.
//
// Three states, and the empty one now OFFERS A RETRY instead of timing out. It
// used to answer and vanish after a few seconds, on the reasoning that "none" is
// the true answer for most people and a permanent line saying so is a
// placeholder. But "none" is not what an empty result means here: notes live on
// whichever relays the author was standing near, we ask fourteen of them once,
// and a slow or dropped connection produces exactly the same empty answer as a
// person who has never posted. The reader is the only one who knows which it
// probably was - so the label stays put and hands them the retry.
const AUTHOR_NOTES_RELAYS = 12;
// Where people's posts are, fullest first: measured over 245 people's posts, these held
// every one that could be found on any of the 45 relays those people say they use.
const NOTE_RELAYS = [
	"wss://nos.lol", "wss://relay.primal.net", "wss://relay.ditto.pub", "wss://relay.damus.io",
	"wss://relay.snort.social", "wss://offchain.pub", "wss://nostr.mom",
];
let authorNotesToken = 0; // guards against a slow lookup landing on a later card
let authorNotesFound = []; // the notes the button would open

// The relays worth asking. Somebody's notes were posted wherever they were
// standing, so the geo-sorted set this client happens to be on says nothing
// about where to find them: the wide-reach general relays go first, then some of
// ours for anything that only ever lived on a regional one.
// --- reactions and replies on somebody's notes page ---------------------------------
//
// The place's sheet gets these from its live #g subscription (notes.js). A person's
// page is a one-shot fetch of their posts, so it asks once more, for everything that
// names those posts in an e tag: replies (kind 1), reactions (kind 7), deletions
// (kind 5). Kept on the view itself, so it goes when the page does.
const AUTHOR_EXTRAS_BATCH = 150;

function authorExtras(view) {
	if (!view.extras) {
		view.extras = { asked: new Set(), reactions: new Map(), replies: new Map(), gone: new Set() };
		// our own reactions and retractions, sent or still going out (nostr/outbox.js)
		ingestAuthorEvents(view, noteOutbox.events([5, 7]));
	}
	return view.extras;
}

// where to ask: the usual author relays, plus the geo relays of the places these
// notes were left in - a bitchat reply or reaction goes to the place's relays
function interactionRelays(notes) {
	const out = new Set(authorNotesRelays());
	const cells = [...new Set(notes.map((n) => n.geohash).filter(Boolean))].slice(0, 4);
	for (const g of cells) for (const u of geoRelaysFor(g).slice(0, 4)) if (!isRelayBlocked(u)) out.add(u);
	return [...out];
}

function ensureAuthorInteractions(view) {
	if (!view || view.state !== "ready") return;
	const ex = authorExtras(view);
	const fresh = view.notes.filter((n) => !ex.asked.has(n.id) && !justArrived(n.id)).slice(0, AUTHOR_EXTRAS_BATCH);
	if (!fresh.length) return;
	for (const n of fresh) ex.asked.add(n.id);
	fetchNoteInteractions(fresh.map((n) => n.id), { relays: interactionRelays(fresh) }).then((events) => {
		if (authorNotesView !== view || !events.length) return;
		ingestAuthorEvents(view, events);
		renderNotesSoon();
	});
}

function ingestAuthorEvents(view, events) {
	const ex = authorExtras(view);
	const me = String(identity.pk).toLowerCase();
	// deletions last, so they can see what they delete whichever order relays used
	for (const ev of [...events].sort((a, b) => (a.kind === 5) - (b.kind === 5))) {
		const pk = String(ev.pubkey).toLowerCase();
		if (ev.kind === 7) {
			const emoji = normalizeNoteReaction(ev.content);
			const target = noteReactionTarget(ev);
			if (!emoji || !target || ex.gone.has(ev.id)) continue;
			if ([...ex.reactions.values()].some((r) => r.target === target && r.pubkey === pk && r.emoji === emoji)) continue;
			ex.reactions.set(ev.id, { target, pubkey: pk, emoji, at: Number(ev.created_at) || 0, geohash: geohashOf(ev) });
		} else if (ev.kind === 1) {
			if (ex.gone.has(ev.id) || ex.replies.has(ev.id) || view.notes.some((n) => n.id === ev.id) || isForgotten(ev.id)) continue;
			const note = noteFromEvent(ev, { geohash: geohashOf(ev), mine: pk === me });
			if (note.replyTo) ex.replies.set(ev.id, note);
		} else if (ev.kind === 5) {
			for (const t of ev.tags || []) {
				if (!Array.isArray(t) || t[0] !== "e") continue;
				const id = String(t[1] || "").toLowerCase();
				const r = ex.reactions.get(id);
				if (r && r.pubkey === pk) ex.reactions.delete(id);
				const reply = ex.replies.get(id);
				if (reply && String(reply.pubkey).toLowerCase() === pk) ex.replies.delete(id);
				const own = view.notes.find((n) => n.id === id);
				if (own && String(own.pubkey).toLowerCase() === pk) view.notes = view.notes.filter((n) => n.id !== id);
				ex.gone.add(id);
			}
		}
	}
}

// The same three calls notes.js answers for the place's sheet, answered for this page
// - so the pills, the "..." list and the picker do not need to know which they are on.
function authorReactionSource(view) {
	const ex = authorExtras(view);
	const me = String(identity.pk).toLowerCase();
	const forNote = (id) => [...ex.reactions.entries()].filter(([, r]) => r.target === id && !isBlocked(r.pubkey));
	return {
		reactionsFor(id) {
			const by = new Map();
			for (const [rid, r] of forNote(id)) {
				const cur = by.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false, pending: false };
				cur.count++;
				if (r.pubkey === me) {
					cur.mine = true;
					cur.pending = noteOutbox.isPending(rid);
				}
				by.set(r.emoji, cur);
			}
			return [...by.values()].sort((a, b) => b.count - a.count);
		},
		reactionLog(id) {
			return forNote(id)
				.map(([, r]) => ({ emoji: r.emoji, pubkey: r.pubkey, at: r.at }))
				.sort((a, b) => a.at - b.at);
		},
		// kind 7 on, kind 5 off - the same events the place's sheet sends, to the
		// author relays and the note's place
		react(noteId, raw) {
			const emoji = normalizeNoteReaction(raw);
			const note = noteById(noteId);
			if (!emoji || !note) return "";
			const relays = interactionRelays([note]);
			const geoTag = note.geohash ? [["g", note.geohash]] : [];
			for (const [id, r] of forNote(noteId)) {
				if (r.pubkey !== me || r.emoji !== emoji) continue;
				let del;
				try {
					del = makeDeleteEvent({ eventId: id, sk: identity.sk, pk: identity.pk, extraTags: [...geoTag, ["k", "7"]] });
				} catch {
					return "";
				}
				noteOutbox.cancel(id); // stop sending it, if it was still going out
				noteOutbox.enqueue(del, relays, { keep: true }); // re-sent until relays confirm - see outbox.js
				ex.reactions.delete(id);
				ex.gone.add(id);
				return "removed";
			}
			let ev;
			try {
				ev = signNostrEvent(
					{ kind: 7, created_at: Math.floor(Date.now() / 1000), tags: [...geoTag, ["e", note.id], ["p", String(note.pubkey).toLowerCase()]], content: emoji, pubkey: identity.pk },
					identity.sk,
				);
			} catch {
				return "";
			}
			noteOutbox.enqueue(ev, relays, { keep: true });
			ex.reactions.set(ev.id, { target: note.id, pubkey: me, emoji, at: ev.created_at, geohash: note.geohash || "" });
			return "added";
		},
	};
}

// whichever list of notes is on screen answers for its reactions
function noteReactions() {
	if (authorNotesView) return authorReactionSource(authorNotesView);
	return notesClient || null;
}

// a reply posted from somebody's page: the page has no live notes client behind it,
// so the note is sealed (mined + signed, as every note is) and handed to the relays
// directly, then shown in the thread straight away
async function postAuthorReply({ content, media, replyTo, cell, expiresInSecs }) {
	const view = authorNotesView;
	if (!view) return { ok: false };
	const rich = hasFormat(content) ? content : undefined;
	const plain = rich ? stripFormat(content) : content;
	let ev;
	try {
		ev = await sealNote({
			content: plain,
			geohash: cell,
			name,
			expiresAt: expiresInSecs ? Math.floor(Date.now() / 1000) + expiresInSecs : null,
			sk: identity.sk,
			pk: identity.pk,
			client: outgoingClient(),
			rich,
			replyTo,
			media,
		});
	} catch {
		return { ok: false };
	}
	const root = noteById(replyTo.root);
	// held and re-sent until relays confirm it (nostr/outbox.js)
	outbox.enqueue(ev, interactionRelays(root ? [root] : [{ geohash: cell }]));
	if (authorNotesView === view) {
		authorExtras(view).replies.set(ev.id, noteFromEvent(ev, { geohash: cell, mine: true }));
		renderNotes();
	}
	return { ok: true, event: ev };
}

function authorNotesRelays() {
	const out = [];
	const seenUrl = new Set();
	// allRelays is already filtered; NOTE_RELAYS is a hardcoded set that was never
	// filtered by anything, so it is asked here - a blocked relay is blocked everywhere
	// or it is not blocked.
	for (const url of [...NOTE_RELAYS, ...allRelays.map((r) => r.url)].filter((u) => !isRelayBlocked(u))) {
		const u = String(url || "");
		if (!u || seenUrl.has(u)) continue;
		seenUrl.add(u);
		out.push(u);
		if (out.length >= AUTHOR_NOTES_RELAYS) break;
	}
	return out;
}

// Abandon whatever the last card was looking up and take the control off screen.
// The token is what makes it an abandonment rather than a cancellation: a lookup
// already in flight still resolves, and compares its token before painting.
function resetAuthorNotes() {
	authorNotesToken++;
	authorNotesFound = [];
	profileNotes.hidden = true;
	profileNotes.disabled = true;
	profileNotes.dataset.state = "";
	delete profileNotes.dataset.pubkey;
	delete profileNotes.dataset.who;
}

async function lookUpAuthorNotes(pubkey, who) {
	const token = ++authorNotesToken;
	authorNotesFound = [];
	profileNotes.hidden = false;
	profileNotes.disabled = true;
	profileNotes.dataset.state = "loading";
	// nothing on the right yet: there is no verb until the lookup has an answer
	paintNotesRow(t("profile.notes_loading"), "");
	// stamped up front, not on success: the retry has to know who it is asking
	// about, and that is the state where no lookup has ever completed
	profileNotes.dataset.pubkey = pubkey;
	profileNotes.dataset.who = who || "";

	// one page, not the whole catalogue: the card only needs to know whether there
	// is anything to show, and the sheet pages for the rest as you read
	const notes = await fetchAuthorNotes(pubkey, {
		relays: authorNotesRelays(),
		selfPubkey: identity.pk,
		limit: AUTHOR_NOTES_PAGE,
	});
	// the reader has opened somebody else's card (or closed this one) since we
	// asked - whatever came back is an answer to a question nobody is looking at
	if (token !== authorNotesToken) return;

	if (!notes.length) {
		profileNotes.dataset.state = "empty";
		profileNotes.disabled = false;
		// both halves earn their place: a bare "reload" never says the lookup
		// finished, and a bare "no notes found" offers nothing to do about it
		paintNotesRow(t("profile.notes_none"), t("profile.notes_reload"));
		return;
	}
	authorNotesFound = notes;
	profileNotes.dataset.state = "ready";
	profileNotes.disabled = false;
	// No number here. It used to say "view 12 notes", which was a count of the first
	// fetch rather than of what this person has written - and now that the sheet
	// pages, a number would be a promise the list keeps outgrowing.
	paintNotesRow(t("profile.notes_label"), t("profile.notes_open"));
}

// The row is the npub row's twin: what there is on the left, what you can do
// about it on the right. Same two slots in every state, so the three of them
// occupy the same shape rather than each rewriting the line.
function paintNotesRow(label, action) {
	profileNotes.innerHTML =
		`<span class="profileNotesKey">${escapeHtml(label)}</span>` +
		(action ? `<span class="profileNotesHint">${escapeHtml(action)}</span>` : "");
}

// The handle, with their nostr display name on the line beneath it as
// "aka <name>".
//
// The two have swapped places twice. Stacked bare they read as two handles with
// nothing saying how they relate; put on one line, the word carries the
// relationship and the card is a row shorter - but both names run to 24
// characters, so a long pair wraps on any phone and lands in a ragged second line
// starting wherever the handle ended. This is the third position and the settled
// one: its own row, with `aka` still in front of it doing the joining. Still
// omitted when it adds nothing, which was always right - somebody whose nostr
// name matches the handle they go by here is not two people.
function renderProfileName(pubkey, who, nostrName) {
	const color = pubkeyColor(pubkey);
	let html =
		`<span style="color:${color}"><span${nameAttrs(pubkey, who)}>@${escapeHtml(clipText(who, 24))}</span>` +
		`<span class="sfx">#${escapeHtml(pubkey.slice(-4))}</span></span>` +
		verdictMark(pubkey, who);
	const alias = String(nostrName || "").trim();
	if (alias && alias.toLowerCase() !== String(who || "").toLowerCase()) {
		html +=
			// the leading space is collapsed away at the start of a block line, and it
			// keeps textContent - what a copy or a screen reader gets - from running
			// the handle straight into "aka"
			`<span class="profileAka"> ${escapeHtml(t("profile.aka"))} ` +
			`<span class="profileAkaName">${escapeHtml(clipText(alias, 24))}</span></span>`;
	}
	profileName.innerHTML = html;
}

// The addresses block: nip-05, and the lightning address on the line below it.
//
// When the two are the same string they collapse into one line, the way the nostr
// display name collapses into the handle when it adds nothing - printing
// "6ix@glub.chat" twice, once with a bolt, is the card telling you the same fact
// in two rows. The combined line carries the bolt, because a lightning address is
// the thing you might act on.
//
// A combined line is only good if BOTH checks pass: it is asserting two different
// things about one string (this domain vouches for this key / this address can
// receive), and a tick that meant "one of these worked" would be worth nothing.
function renderIdentityRows(profile) {
	profileIdent.textContent = "";
	const nip05 = String(profile?.nip05 || "").trim();
	const zap = String(profile?.lud16 || "").trim();
	profileIdent.hidden = !nip05 && !zap;
	if (!nip05 && !zap) return;

	// "_@domain" is nip-05's root identifier and renders as the bare domain
	const shown = (a) => (a.startsWith("_@") ? a.slice(2) : a);
	// address, then the bolt when it is one, then the verdict. The bolt used to
	// lead, which indented the lightning row past the nip-05 above it; a gutter
	// fixed that but indented BOTH away from the handle, which is the line they
	// actually want to sit under. Trailing it, every row starts flush at the card's
	// edge like the handle does, and the row still ends with its own state.
	const row = (kind, text, bolt) => {
		const el = document.createElement("div");
		el.className = "identRow";
		el.dataset.claim = kind;
		const addr = document.createElement("span");
		addr.className = "claimAddr";
		addr.textContent = text;
		el.append(addr);
		if (bolt) {
			const b = document.createElement("span");
			b.className = "identBolt";
			b.textContent = "⚡";
			el.append(b);
		}
		const mark = document.createElement("span");
		mark.className = "claimMark";
		setClaimState(mark, "pending", t("profile.checking"));
		el.append(mark);
		profileIdent.append(el);
	};

	if (nip05 && zap && nip05.toLowerCase() === zap.toLowerCase()) {
		row("both", shown(nip05), true);
		return;
	}
	if (nip05) row("nip05", shown(nip05), false);
	if (zap) row("zap", zap, true);
}

async function checkProfileClaims(pubkey, profile) {
	if (!profile) return;
	// the card is reused, so a slow answer must never land on whoever is showing now
	const stillShowing = () => profileGate.classList.contains("show") && openProfilePubkey === pubkey;
	const markFor = (kind) => profileIdent.querySelector(`[data-claim="${kind}"] .claimMark`);

	const nip05Verdict = (res) => {
		if (res.status === "ok") return { ok: true, title: t("profile.nip05_ok", { domain: res.domain || "" }) };
		// "the domain says no" and "we never reached the domain" are different facts,
		// and a reader deciding whether to trust someone needs both
		if (res.status === "mismatch" || res.status === "absent") {
			return { bad: true, title: t("profile.nip05_bad", { domain: res.domain || "" }) };
		}
		if (res.status === "malformed") return { bad: true, title: t("profile.nip05_malformed") };
		return {};
	};
	// the same glyph as nip-05, but NOT the same claim: lnurl has no field tying an
	// address to a nostr key, so a working endpoint only shows the money goes
	// somewhere. The tooltip is the only thing standing between the tick and an
	// overclaim, which is why it says so in words.
	const zapVerdict = (res) => {
		if (res.status === "ok") return { ok: true, title: t("profile.zap_ok") };
		if (res.status === "dead" || res.status === "malformed") return { bad: true, title: t("profile.zap_bad") };
		return {};
	};

	const both = markFor("both");
	if (both) {
		Promise.all([verifyNip05(pubkey, profile.nip05), verifyLightningAddress(profile.lud16)]).then(([a, z]) => {
			if (!stillShowing()) return;
			const va = nip05Verdict(a);
			const vz = zapVerdict(z);
			// one line, two claims: any failure fails the line, and a tick needs both
			if (va.bad || vz.bad) return markBad(both, [va.title, vz.title].filter(Boolean).join(". "));
			if (va.ok && vz.ok) return markOk(both, `${va.title}. ${vz.title}`);
			markUnknown(both);
		});
		return;
	}

	const nip = markFor("nip05");
	if (nip && profile.nip05) {
		verifyNip05(pubkey, profile.nip05).then((res) => {
			if (!stillShowing()) return;
			const v = nip05Verdict(res);
			if (v.ok) return markOk(nip, v.title);
			if (v.bad) return markBad(nip, v.title);
			markUnknown(nip);
		});
	}

	const zapMark = markFor("zap");
	if (zapMark && profile.lud16) {
		verifyLightningAddress(profile.lud16).then((res) => {
			if (!stillShowing()) return;
			const v = zapVerdict(res);
			if (v.ok) return markOk(zapMark, v.title);
			if (v.bad) return markBad(zapMark, v.title);
			markUnknown(zapMark);
		});
	}
}

function closeProfileCard() {
	resetAuthorNotes();
	profileGate.classList.remove("show");
	openProfilePubkey = null;
	// ...and with no pubkey there is nobody to vouch for, so the pair goes away rather
	// than sitting on the next card for the instant before it is re-dressed - which on
	// somebody already listed would have shown the previous person's red "unwhitelist".
	syncProfileWhitelist();
	profileAvatar.removeAttribute("src"); // stop/release the images
	profileBanner.removeAttribute("src");
}

function closeUsers() {
	usersGate.classList.remove("show");
}

// --- geohash globe map ------------------------------------------------------

// live activity per geohash, from the recent message buffer: each message's
// channel scores by recency (a smooth decay over the last ~20 min), so busy
// channels glow brighter and quiet ones fade. keyed by full geohash; the map
// rolls these up to whatever depth it's showing.
const ACTIVITY_WINDOW_MS = 20 * 60_000;
function buildActivityMap() {
	const now = Date.now();
	const out = new Map();
	for (const e of entries) {
		if (e.system || !e.geo || e.geo === "?") continue;
		if (!/^[0-9a-z]{1,12}$/.test(e.geo)) continue; // geohash channels only
		// only count messages you could actually see on join: a cell shouldn't glow
		// off /clear'd, blocked, or below-pow traffic and then open empty.
		if (e.ts < clearedBefore) continue;
		if (isBlocked(e.pubkey)) continue;
		if (!entryPassesPow(e)) continue;
		const ageMs = now - e.ts * 1000;
		if (ageMs > ACTIVITY_WINDOW_MS || ageMs < -60_000) continue;
		const w = 1 - ageMs / ACTIVITY_WINDOW_MS; // 1 = just now, 0 = window edge
		out.set(e.geo, Math.min(1, (out.get(e.geo) || 0) + w * 0.5));
	}
	return out;
}

// distinct talkers per geohash within the "here" window (last 5 min), for the
// map's cell labels - same visibility rules as the activity glow and the same
// spoken-within-5-min rule the in-channel count uses. keyed by full geohash; the
// map sums these up to whatever depth it's showing.
function buildCountMap() {
	const cutoffSec = Math.floor((Date.now() - PRESENCE_FRESH_MS) / 1000);
	const byGeo = new Map(); // geo -> Set<pubkey>
	for (const e of entries) {
		if (e.system || !e.geo || e.geo === "?") continue;
		if (!/^[0-9a-z]{1,12}$/.test(e.geo)) continue;
		if (e.ts < clearedBefore || e.ts < cutoffSec) continue;
		if (isBlocked(e.pubkey)) continue;
		if (!entryPassesPow(e)) continue;
		let s = byGeo.get(e.geo);
		if (!s) byGeo.set(e.geo, (s = new Set()));
		s.add(e.pubkey);
	}
	const out = new Map();
	for (const [geo, s] of byGeo) out.set(geo, s.size);
	return out;
}

let mapInstance = null;
let mapActivityTimer = null;

function mapColors() {
	const cs = getComputedStyle(document.documentElement);
	return {
		accent: cs.getPropertyValue("--accent").trim() || "#30d158",
		// the channel-tag colour, for note pins: a place with something left in it reads
		// in the same colour as #geo does in the feed
		geo: cs.getPropertyValue("--geo").trim() || "#64d2ff",
		fg: cs.getPropertyValue("--fg").trim() || "#8fe89c",
		muted: cs.getPropertyValue("--muted").trim() || "#7a828c",
		bg: cs.getPropertyValue("--bg").trim() || "#000",
	};
}

// push the layers into the map + surrounding chrome. safe to call any
// time; the notes fetch loop only actually runs while the map gate is up.
function applyMapLayers() {
	const { live, notes, caches } = mapConfig;
	if (mapInstance) mapInstance.setLayers({ live, pins: caches ? "caches" : notes ? "notes" : null });
	// you aim with the crosshair, and the bar under the map says what at; caches keep
	// their counting hint line instead
	mapHint.hidden = !caches;
	mapSel.hidden = caches;
	if (mapInstance) renderMapSel(mapInstance.selected());
	if (!live && mapFeed) mapFeed.innerHTML = "";
	const up = mapGate.classList.contains("show");
	if (!notes) stopMapNotes();
	else if (up) startMapNotes();
	if (!caches) stopMapCaches();
	else {
		if (up) startMapCaches();
		renderCacheHint();
	}
}

// --- the globe's clock --------------------------------------------------------
// The local time wherever the globe is centred, so spinning it answers "is it the
// middle of the night there?" in the same glance as the day/night shading.
//
// Entirely local after one small module load. tz-lookup turns a lat/lon into an IANA
// zone name (~29kb gzipped), and Intl.DateTimeFormat already carries the zone
// database in the browser - so DST, half-hour offsets like Kolkata, and oddities
// like Asia/Urumqi keeping its own time all come out right with no api behind it.
// Loaded lazily on the first globe open, because someone who never opens the map
// should never pay for it.
let tzLookup = null;
let tzLoading = null;
let clockCenter = null; // { lat, lon } of the view centre
let clockTimer = null;
const clockZones = new Map(); // rounded "lat,lon" -> zone name
const clockFormats = new Map(); // zone -> { h12, h24 }

function loadTzLookup() {
	if (tzLookup || tzLoading) return tzLoading;
	tzLoading = import("https://esm.sh/tz-lookup@6.1.25")
		.then((m) => {
			tzLookup = m.default || m;
			renderMapClock();
		})
		.catch(() => {
			// offline, or the cdn is blocked. No clock is a fine outcome; the globe
			// itself is fully local and must not care.
			tzLoading = null;
		});
	return tzLoading;
}

function zoneAt(lat, lon) {
	// a tenth of a degree is ~11km, finer than any timezone boundary matters at this
	// zoom, and it turns a drag across a continent into a handful of real lookups
	const key = `${lat.toFixed(1)},${lon.toFixed(1)}`;
	if (clockZones.has(key)) return clockZones.get(key);
	let zone = null;
	try {
		zone = tzLookup(lat, lon);
	} catch {
		zone = null; // tz-lookup throws on out-of-range input rather than returning null
	}
	if (clockZones.size > 800) clockZones.clear();
	clockZones.set(key, zone);
	return zone;
}

function renderMapClock() {
	if (!mapClock) return;
	if (!tzLookup || !clockCenter) return; // leave whatever's there; empty until it loads
	const at = clockAt(clockCenter.lat, clockCenter.lon);
	mapClock.textContent = at ? `${at.h12}, ${at.h24}` : "";
}

// the time somewhere, both ways of writing it; null where there is none to give
function clockAt(lat, lon) {
	const zone = tzLookup && zoneAt(lat, lon);
	if (!zone) return null;
	let f = clockFormats.get(zone);
	if (!f) {
		// the app's own locale, but pinned to latin digits: this sits in a terminal
		// frame beside latin-digit coordinates, and a clock in a different numbering
		// system reads as a rendering fault rather than a translation.
		const loc = `${getLocale() || "en"}-u-nu-latn`;
		f = {
			h12: new Intl.DateTimeFormat(loc, { timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true }),
			h24: new Intl.DateTimeFormat(loc, { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }),
		};
		clockFormats.set(zone, f);
	}
	const now = new Date();
	return { h12: f.h12.format(now).toLowerCase(), h24: f.h24.format(now) };
}

// what the stream's globe may go and see (map-tour.js): the rules the activity glow has,
// for as far back as the page remembers
const tourable = () =>
	entries.filter(
		(e) => !e.system && !e.guild && /^[0-9b-hjkmnp-z]{1,12}$/.test(e.geo || "") && e.ts >= clearedBefore && !mutedChannels.has(e.geo) && !isBlocked(e.pubkey) && entryPassesPow(e),
	);

function startMapClock() {
	loadTzLookup();
	renderMapClock();
	// a second is finer than the display needs, but it means the minute rolls over
	// when it actually rolls over rather than up to a minute late. renderMapClock is
	// two cache lookups and a format, so the cost is nil.
	if (!clockTimer) clockTimer = setInterval(renderMapClock, 1000);
}

function stopMapClock() {
	if (clockTimer) clearInterval(clockTimer);
	clockTimer = null;
}

// console handle for the map, in the family of glubDmStats/glubAdded: the globe
// draws to a canvas, so its state - the view, the pins it is showing - is
// otherwise only visible by looking at it.
window.glubMap = () => mapInstance;

// It opens the way you left it. A way in that is about one layer - a {{map:notes}}
// button, the notes sheet's cell, a quiet room - passes it as `need`, and that layer is
// switched on for the visit if it was off. Nothing is ever switched off for you.
//
// `geo` centres on that cell instead of the focused channel (the notes sheet can be
// showing a cell other than the one you're in).
function openMap({ need = null, geo = null } = {}) {
	if (need && !mapConfig[need]) {
		mapConfig[need] = true;
		mapLent.add(need);
	}
	if (!mapInstance) {
		mapInstance = createMap({
			canvas: mapCanvas,
			colors: mapColors,
			onPick: (gh) => {
				clearForChat();
				focusChannel(gh);
			},
			// a pin, or a cell when notes are all there is: the sheet opens over the
			// map, so [EXIT] drops you right back on it
			onNotesPick: (gh) => stepToNotes(gh),
			// a cache's pin is a cache, so it opens that cache's card. A tap
			// that hit no pin passes the cell instead, which means "what is here" -
			// and with nothing there, says so rather than opening an empty card.
			onCachePick: (addresses, gh) => openCacheCard(addresses, gh),
			onCenter: (lat, lon) => {
				clockCenter = { lat, lon };
				renderMapClock();
			},
			// the cell under the crosshair changed: the bar follows it
			onSelect: (gh) => renderMapSel(gh),
		});
		mapInstance.setOptions({ ...mapConfig, idleFps: desk?.on ? DESK_MAP_FPS : 0 });
		syncMapSpin();
		if (MAP_ONLY) mapInstance.setOptions({ labels: MAP_ONLY_OPTS.labels, spinSpeed: MAP_ONLY_OPTS.spin || 4.8 });
	}
	closeUsers();
	// The map draws OVER whatever opened it, so a gate left showing underneath is
	// still there when you leave - by [EXIT] or by picking a cell - and landing
	// back on the name form when you were heading for the chat is a step nobody
	// asked for. The gate is a doorway here, not a stack frame: you go through it,
	// you don't come back to it.
	//
	// Two states to clear, not one. The gate can be SHOWING, which is the ordinary
	// case; it can also be PENDING, because the brand arms its open on a timer -
	// tap the brand and reach the map inside that window and the gate lands behind
	// the map a moment later, which looks identical to the reader. The later
	// intent is the real one either way.
	cancelPendingNameGate();
	closeNameGate();
	if (mapFeed) mapFeed.innerHTML = ""; // start the live-chat ticker empty
	startMapClock();
	const beside = mapBesideChat(); // already up, in its tile: travel there rather than jump
	mapGate.classList.add("show");
	syncRetro(); // the map wears the CRT layer whether or not the setting is on
	mapInstance.setActivity(buildActivityMap(), buildCountMap());
	// the canvas has no size until the gate is visible - size it next frame
	requestAnimationFrame(() => {
		mapInstance.resize();
		// drop onto your current channel if you're focused on a geohash one
		const at = geo || focusedGeo;
		const cell = at && /^[0-9a-z]{1,12}$/.test(at) ? at : "";
		if (beside) return void (cell && mapInstance.travelTo(cell));
		if (cell) mapInstance.focusGeohash(cell);
		if (MAP_ONLY) mapInstance.setCamera?.({ lon: MAP_ONLY_OPTS.lon, lat: MAP_ONLY_OPTS.tilt, zoom: MAP_ONLY_OPTS.zoom });
		mapInstance.open();
	});
	// refresh the activity glow while the map is up (new messages keep arriving)
	clearInterval(mapActivityTimer);
	syncMapLocal();
	mapActivityTimer = setInterval(() => {
		mapInstance.setActivity(buildActivityMap(), buildCountMap());
		syncMapLocal();
		renderMapSel(mapInstance.selected()); // the count under the crosshair moves too
	}, 4000);
	applyMapLayers();
}

// The map beside the chat goes where the chat goes: to the cell of a channel you join,
// and back out to the whole globe when you leave for the global feed.
const mapBesideChat = () => !!(desk?.on && mapInstance && mapGate.classList.contains("show"));
function mapFollowsChat() {
	syncMapSpin();
	if (!mapBesideChat()) return;
	if (focusedGeo && /^[0-9b-hjkmnp-z]{1,12}$/.test(focusedGeo)) mapInstance.travelTo(focusedGeo);
	else if (inGlobalFeed()) mapInstance.travelHome();
}
// ...and turns by itself only over the global feed. On a phone the map is a page of its
// own, with no channel beside it to be about.
function syncMapSpin() {
	mapInstance?.setOptions({ holdSpin: !!desk?.on && !inGlobalFeed() });
}

function closeMap() {
	if (MAP_ONLY) return; // ?view=map is nothing but the map: there is nowhere to close it to
	menuReturn = null;
	mapGate.classList.remove("show");
	syncRetro(); // ...and gives it back on the way out, if that is what was chosen
	clearInterval(mapActivityTimer);
	mapActivityTimer = null;
	toggleMapMenu(false);
	stopMapNotes();
	stopMapCaches();
	for (const k of mapLent) mapConfig[k] = false;
	mapLent.clear();
	if (mapFeed) mapFeed.innerHTML = "";
	if (mapInstance) mapInstance.close();
	stopMapClock();
}

// --- map notes: fetch what's under the viewport, pin it -----------------------
// a second notes client feeds the map. the client itself retargets (and clears)
// on every open(), so pins accumulate here instead: an id-keyed store that
// survives panning - scroll around and the notes you've swept over stay pinned.
let mapNotesClient = null;
let mapNotesTimer = null;
let mapNotesPrefix = null;
const mapNotesSwept = new Map(); // region -> when it was last asked about
const MAP_NOTES_RESWEEP_MS = 10 * 60_000;
const mapNotesStore = new Map(); // note id -> note
const MAP_NOTES_MAX = 500; // cap the sweep cache; oldest fall off first

function ensureMapNotesClient() {
	if (!mapNotesClient) {
		mapNotesClient = createNotesClient({
			isHidden: isBlocked,
			getIdentity: () => identity,
			getRelays: geoRelaysFor,
			onChange: (snap) => {
				const now = Math.floor(Date.now() / 1000);
				for (const n of (snap && snap.notes) || []) {
					if (n.expiresAt && n.expiresAt <= now) continue;
					mapNotesStore.set(n.id, n);
				}
				pruneMapNotes(now);
				pushMapNotes();
			},
			assist: notesAssistBridge,
		});
	}
	return mapNotesClient;
}

// --- geocaches on the map (NIP-CC) ---------------------------------------------
//
// The same shape as the notes sweep above and for the same reason: point a
// subscription at the cell the view is centred on, keep everything it finds, and
// repaint. What differs is the filter - kind 37516 with a `#g` of that cell -
// which works because a NIP-CC listing tags itself at every precision from 3 to
// 9. No prefix matching, no bounding box, no server assist.
let mapCacheClient = null;
let mapCacheTimer = null;
let mapCachePrefix = null;
const mapCacheStore = new Map(); // address -> parsed listing (+ finds)
const MAP_CACHE_MAX = 400;

function ensureMapCacheClient() {
	if (!mapCacheClient) {
		mapCacheClient = createCacheClient({
			// THE GENERAL RELAYS FIRST, not the geohash ones. A geocache is an
			// ordinary nostr event published by whatever app hid it, and those apps
			// publish to the big relays - not to the geohash-sorted set this client
			// uses for chat and notes. Asking only the latter was asking the one pool
			// on the network least likely to have any: the caches that exist are on
			// nos.lol and damus, which is where profiles are read from too.
			getRelays: (gh) => [...new Set([...profileRelayUrls(), ...geoRelaysFor(gh)])],
			onChange: (list) => {
				for (const c of list) mapCacheStore.set(c.address, c);
				if (mapCacheStore.size > MAP_CACHE_MAX) {
					const keep = [...mapCacheStore.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAP_CACHE_MAX);
					mapCacheStore.clear();
					for (const c of keep) mapCacheStore.set(c.address, c);
				}
				pushMapCaches();
			},
		});
	}
	return mapCacheClient;
}

// The crosshair's bar: the cell it is on, how much is there, and the one thing to do
// with it - join it, or read its notes when notes are all the map is showing. With both
// layers on there is a button for each. A tap on the selected cell itself does what the
// last button does (see actOnSelection in ui/map.js).
function renderMapSel(gh) {
	if (!mapSel || mapSel.hidden) return;
	mapSelGeo.textContent = gh ? `#${gh}` : "";

	const { live, notes } = mapConfig;
	let n = 0;
	let count = "";
	if (gh && live) {
		n = usersInCell(gh);
		if (n) count = t("channels.users", { count: n });
	}
	if (gh && notes && !count) {
		for (const note of mapNotesStore.values()) if (String(note.geohash || "").toLowerCase().startsWith(gh)) n++;
		if (n) count = t("map.sel_note_count", { count: n });
	}
	mapSelCount.textContent = count ? ` · ${count}` : "";
	// THE FALLBACK: with nobody (or no note) there, the space after the name says how
	// big the cell is instead, the way the users list does ("~24.3 mi" / "~39.1 km").
	// A count, when there is one, always wins.
	let size = "";
	if (gh && !count) {
		try {
			size = formatDistance(geohashCell(gh).spanKm);
		} catch {}
	}
	mapSelSize.textContent = size;
	mapSelNotes.hidden = !(live && notes);
	mapSelNotes.textContent = t("map.sel_notes");
	mapSelNotes.disabled = !gh;
	mapSelGo.textContent = t(notes && !live ? "map.sel_notes" : "map.sel_join");
	mapSelGo.disabled = !gh;
	// the selection's length changes with every level, so this runs on every step
	mapZoomOut.disabled = !mapInstance?.canStep(-1);
	mapZoomIn.disabled = !mapInstance?.canStep(1);
}

mapZoomOut?.addEventListener("click", () => mapInstance?.stepDepth(-1));
mapZoomIn?.addEventListener("click", () => mapInstance?.stepDepth(1));

// Where you are, for the map's local cells (drawn in the channel colour) - only while
// location services is on and the fix is fresh, the same rule standingIn() keeps.
function syncMapLocal() {
	if (!mapInstance) return;
	const fresh = getLocationServicesEnabled() && geoFix && Date.now() - geoFix.at <= GEO_FIX_TTL_MS;
	mapInstance.setLocal(fresh ? encodeGeohash(geoFix.lat, geoFix.lon, 12) : null);
}

// distinct people heard recently anywhere inside a cell - the same rules the map's own
// counts use (buildCountMap), summed over every channel nested under it
function usersInCell(gh) {
	const cutoffSec = Math.floor((Date.now() - PRESENCE_FRESH_MS) / 1000);
	const who = new Set();
	for (const e of entries) {
		if (e.system || !e.geo || !e.geo.startsWith(gh)) continue;
		if (e.ts < clearedBefore || e.ts < cutoffSec) continue;
		if (isBlocked(e.pubkey) || !entryPassesPow(e)) continue;
		who.add(e.pubkey);
	}
	return who.size;
}

mapSelGo?.addEventListener("click", () => mapInstance?.actOnSelection());
mapSelNotes?.addEventListener("click", () => {
	const gh = mapInstance?.selected();
	if (gh) stepToNotes(gh);
});

// What the hint line says while caches are the overlay.
//
// An empty globe is indistinguishable from a broken feature - it was read as one
// the first time somebody opened it - so the line reports the count. Zero is then
// a fact about the world rather than a silence, and a number climbing as relays
// answer says the thing is working before any pin is close enough to see.
function renderCacheHint() {
	if (!mapConfig.caches || !mapHint) return;
	const n = mapCacheStore.size;
	mapHint.removeAttribute("data-i18n"); // it carries a count now, so a re-translate must not overwrite it
	mapHint.textContent = n ? t("map.caches_found", { count: n }) : t("map.hint_caches");
}

function pushMapCaches() {
	if (!mapInstance) return;
	mapInstance.setCaches([...mapCacheStore.values()].filter((c) => !isBlocked(c.pubkey)));
	renderCacheHint();
}

function mapCacheTick() {
	if (!mapInstance) return;
	const v = mapInstance.view();
	// One level above the display depth, like the notes sweep: a parent cell is 32
	// children, which is roughly a viewport. NOT floored at 3 characters any more -
	// the globe opens on a one-character view, and flooring it here meant the
	// coarsest views silently asked for nothing at all. The client decides what a
	// short cell means (see open()).
	const prefix = v.gh.slice(0, Math.max(1, Math.min(v.gh.length, v.depth - 1)));
	const key = prefix.length >= 3 ? prefix : "*";
	if (key !== mapCachePrefix) {
		mapCachePrefix = key;
		ensureMapCacheClient().open(prefix);
	}
}

function startMapCaches() {
	if (mapCacheTimer) return;
	pushMapCaches();
	mapCacheTick();
	mapCacheTimer = setInterval(mapCacheTick, 1200);
}

function stopMapCaches() {
	clearInterval(mapCacheTimer);
	mapCacheTimer = null;
	mapCachePrefix = null;
	if (mapCacheClient) mapCacheClient.close();
}

// --- the cache card ------------------------------------------------------------
//
// One cache: what it is, how hard, where, and the three things you can do about
// it - go there, say you found it, say you did not. The hint is folded away until
// asked for, because half the point of a cache is the search and a hint you did
// not choose to read has spent that before you were out of the car.
const cacheGate = document.getElementById("cacheGate");
const cacheTitle = document.getElementById("cacheTitle");
const cacheMeta = document.getElementById("cacheMeta");
const cacheBody = document.getElementById("cacheBody");
const cacheHintBtn = document.getElementById("cacheHintBtn");
const cacheHintEl = document.getElementById("cacheHint");
const cacheHintVerb = document.getElementById("cacheHintVerb");
const cacheNavigate = document.getElementById("cacheNavigate");
const cacheLogsBtn = document.getElementById("cacheLogs");
const cacheFound = document.getElementById("cacheFound");
const cacheDnf = document.getElementById("cacheDnf");
const cacheClose = document.getElementById("cacheClose");
let openCache = null; // the listing the card is showing


function closeCacheCard() {
	cacheGate.classList.remove("show");
	openCache = null;
}

// `addresses` are the caches under the tapped pin; `gh` is the cell tapped when
// no pin was hit. A cluster opens the newest of its members rather than asking
// which - the card is one cache, and picking between three unnamed pins is a
// worse question than showing one and letting the map be tapped again.
function openCacheCard(addresses, gh) {
	const list = (addresses || []).map((a) => mapCacheStore.get(a)).filter(Boolean);
	const cch = list.sort((a, b) => b.createdAt - a.createdAt)[0];
	if (!cch) {
		if (gh) appendSystem(t("cache.none_here", { geo: gh }), SYSTEM_TTL_MS);
		return;
	}
	openCache = cch;
	cacheTitle.textContent = cch.name || t("cache.untitled");

	// D and T are the spec's two 1-5 scales and they are what a cacher reads
	// first: how hard to find, how hard to reach.
	const bits = [];
	// spelled out rather than "D 2/5 · T 3/5". The letters are what the wire format
	// calls them and what a seasoned cacher reads at a glance, but this card is the
	// first geocache most readers here will ever open.
	if (cch.difficulty) bits.push(t("cache.difficulty", { n: cch.difficulty }));
	if (cch.terrain) bits.push(t("cache.terrain", { n: cch.terrain }));
	if (cch.size) bits.push(t(`cache.size_${cch.size}`));
	if (cch.type && cch.type !== "traditional") bits.push(t(`cache.type_${cch.type}`));
	if (cch.finds) bits.push(t("cache.finds", { count: cch.finds }));
	cacheMeta.textContent = bits.join(" · ");

	cacheBody.textContent = clipText(String(cch.content || "").trim(), 600);
	cacheBody.hidden = !cacheBody.textContent;

	// folded, and folded again for the next cache: a hint left open would reveal
	// the following one before it was asked for
	cacheHintEl.hidden = true;
	cacheHintEl.textContent = cch.hint || "";
	cacheHintBtn.hidden = !cch.hint;
	setCacheHintVerb();

	// the cell is the whole location a listing gives, so the same rule the notes
	// popup uses applies: too coarse to drive to means no button
	const nav = navigationFor(cch.geohash, navigator.userAgent || "");
	cacheNavigate.hidden = !nav;
	cacheNavigate.dataset.url = nav ? nav.url : "";

	cacheGate.classList.add("show");
}

// The row says what a tap will DO, not what state it is in - "show" while the hint
// is folded - which is the same way the notes row it is built from reads. The verb
// lives in its own span so the noun beside it keeps its own data-i18n and survives a
// language change, and aria-expanded is what carries the state for a screen reader.
function setCacheHintVerb() {
	const shown = !cacheHintEl.hidden;
	cacheHintVerb.dataset.i18n = shown ? "cache.hint_hide" : "cache.hint_show";
	cacheHintVerb.textContent = t(shown ? "cache.hint_hide" : "cache.hint_show");
	cacheHintBtn.setAttribute("aria-expanded", shown ? "true" : "false");
}

cacheHintBtn.addEventListener("click", () => {
	cacheHintEl.hidden = !cacheHintEl.hidden;
	setCacheHintVerb();
});
cacheNavigate.addEventListener("click", () => {
	const url = cacheNavigate.dataset.url || "";
	closeCacheCard();
	if (url) openNavigation(url);
});
cacheLogsBtn.addEventListener("click", openCacheLogs);
cacheFound.addEventListener("click", () => logCache("found"));
cacheDnf.addEventListener("click", () => logCache("dnf"));
cacheClose.addEventListener("click", () => {
	navReset(); // [close] ends the journey, the same as the profile card's
	closeCacheCard();
});
cacheGate.addEventListener("click", (e) => {
	if (e.target !== cacheGate) return;
	navReset();
	closeCacheCard();
});

// Everybody's logs against one cache: who found it, who did not, and what they
// said about it.
//
// Shown in the notes sheet, which is where this app puts a list of short things
// somebody wrote - it already draws the author, the age and the body, and it
// already sits over whatever opened it. The rows are shaped like notes because
// from the sheet's point of view that is what they are; what makes a log a log is
// the word in front of it, which is why the type is rendered into the text rather
// than left as a field only this screen would know about.
//
// No paging: a cache's logs are a whole small thing, not a feed, and `authors: []`
// is what tells loadOlderAuthorNotes there is nothing behind them.
async function openCacheLogs() {
	const cch = openCache;
	if (!cch) return;
	navPush(); // the card is where back returns to - before the close, see above
	closeCacheCard();
	closeUsers();

	// The cache these logs belong to rides on the VIEW rather than in a variable of
	// its own. Every opener replaces authorNotesView wholesale and closeNotes drops
	// it, so it cannot outlive the sheet it describes - where a module-level flag
	// stayed set when the sheet was repurposed (a log row -> that person's card ->
	// their notes) and left `exit` reopening a geocache from somebody's notes.
	// restorePlace carries the view back intact, so stepping back into the logs
	// restores their cache-ness with them.
	authorNotesView = { state: "loading", notes: [], pubkey: "", authors: [], paging: false, done: true, misses: 0, cacheAddress: cch.address };
	notesGeo = "";

	toggleNotesMenu(false);
	notesPanel.classList.add("authorMode");
	resetNoteThread(); // a person's page opens on the page, not a thread left over from before
	notesTitle.innerHTML =
		`${escapeHtml(t("cache.logs_of"))} <span class="notesTitleGeo">${escapeHtml(clipText(cch.name || t("cache.untitled"), 22))}</span>`;
	notesGate.classList.add("show");
	renderNotes();

	const view = authorNotesView;
	let logs = [];
	try {
		logs = await fetchCacheLogs(cch.address, { relays: cch.relays.length ? cch.relays : cacheRelaysFor(cch.geohash) });
	} catch {
		logs = [];
	}
	if (authorNotesView !== view) return; // closed, or another sheet opened
	view.state = "ready";
	view.notes = logs.map((l) => ({
		id: l.id,
		pubkey: l.pubkey,
		// the verdict first, then whatever they wrote. A log with no body is still a
		// log - "found it" on its own is the most common entry there is.
		content: `${t(`cache.verdict_${l.type}`)}${l.content.trim() ? `\n${l.content.trim()}` : ""}`,
		rich: null,
		createdAt: l.createdAt,
		geohash: "",
		mine: l.pubkey === identity.pk.toLowerCase(),
	}));
	renderNotes();

	// the rows name their authors, and a geocacher is unlikely to have typed in
	// this client - so their names are fetched and the list repainted as they land
	if (profilesActive()) {
		const seen = [];
		for (const n of view.notes) if (!seen.includes(n.pubkey)) seen.push(n.pubkey);
		for (const pk of seen.slice(0, 20)) {
			if (profileCache.has(pk)) continue;
			fetchProfile(pk).then(() => {
				if (authorNotesView === view) renderNotesSoon();
			});
		}
	}
}

// The relays to ask about one cache: the general ones the listing came from, plus
// the geohash set. Same pool the sweep uses, so a log written here comes back on
// the next read.
function cacheRelaysFor(geohash) {
	return [...new Set([...profileRelayUrls(), ...geoRelaysFor(geohash)])];
}

// Publish a find (kind 7516) or a did-not-find (kind 1111 with t=dnf).
//
// Both go to the relays near the CACHE rather than near you: that is where its
// listing was found and where the next person to look at it will read from.
async function logCache(kind) {
	const cch = openCache;
	if (!cch) return;
	closeCacheCard();
	const unsigned =
		kind === "found"
			? buildFoundLog({ address: cch.address, content: "", pubkey: identity.pk })
			: buildLog({ address: cch.address, ownerPubkey: cch.pubkey, type: "dnf", content: "", pubkey: identity.pk });
	if (!unsigned) return;
	try {
		const signed = signEvent(unsigned, identity.sk);
		const relays = cch.relays.length ? cch.relays : cacheRelaysFor(cch.geohash);
		const accepted = await publishToRelays(signed, relays);
		// whatever answered, it is held and re-sent until relays confirm it
		outbox.enqueue(signed, relays, { sentNow: accepted > 0 });
		appendSystem(
			accepted > 0
				? t(kind === "found" ? "cache.logged_found" : "cache.logged_dnf", { name: clipText(cch.name || "", 24) })
				: t("system.queued_offline"),
			SYSTEM_TTL_MS
		);
		// a find of your own counts on the map straight away rather than waiting for
		// the sweep to come back round
		if (kind === "found" && cch.finds !== undefined) {
			const held = mapCacheStore.get(cch.address);
			if (held) held.finds = (held.finds || 0) + 1;
		}
	} catch {
		appendSystem(t("cache.log_failed"), SYSTEM_TTL_MS);
	}
}

function pruneMapNotes(nowSecs) {
	for (const [id, n] of mapNotesStore) {
		if (n.expiresAt && n.expiresAt <= nowSecs) mapNotesStore.delete(id);
	}
	if (mapNotesStore.size > MAP_NOTES_MAX) {
		const keep = [...mapNotesStore.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAP_NOTES_MAX);
		mapNotesStore.clear();
		for (const n of keep) mapNotesStore.set(n.id, n);
	}
}

function pushMapNotes() {
	if (!mapInstance) return;
	mapInstance.setNotes([...mapNotesStore.values()].filter((n) => !isBlocked(n.pubkey)));
	renderMapSel(mapInstance.selected()); // the note count under the crosshair
}

// poll the view center and retarget the fetch when it moves to a new prefix.
// fetching one level above the display depth roughly covers the viewport (a
// parent cell is 32 children), and the store keeps everything already swept.
function mapNotesTick() {
	if (!mapInstance) return;
	const v = mapInstance.view();
	if (v.moving) return; // on its way somewhere: ask about the place it stops
	const prefix = v.gh.slice(0, Math.max(1, Math.min(v.gh.length, v.depth - 1)));
	if (prefix && prefix !== mapNotesPrefix) {
		// A globe turning by itself comes round again and again, and each new region is a
		// dozen relay connections: one it has asked about lately can wait. Whoever takes
		// hold of the globe gets the region they stop on asked about at once.
		const at = mapNotesSwept.get(prefix) || 0;
		if (v.spinning && Date.now() - at < MAP_NOTES_RESWEEP_MS) return;
		mapNotesSwept.set(prefix, Date.now());
		mapNotesPrefix = prefix;
		ensureMapNotesClient().open(prefix);
	}
}

function startMapNotes() {
	if (mapNotesTimer) return;
	pushMapNotes(); // pins from earlier sweeps show immediately
	mapNotesTick();
	mapNotesTimer = setInterval(mapNotesTick, 1200);
}

function stopMapNotes() {
	clearInterval(mapNotesTimer);
	mapNotesTimer = null;
	mapNotesPrefix = null;
	if (mapNotesClient) mapNotesClient.close();
}

// the globe's live-chat ticker: push one fading line per live message while the
// map is open. it's ambient - a glimpse of what the world is saying right now,
// languages and all - so it stays lightweight (capped, self-removing) and never
// blocks the globe underneath (pointer-events: none in css).
const MAP_FEED_MAX = 5; // most lines visible at once; a burst evicts the oldest early
// THE TICKER HEARS WHAT THE GLOBAL FEED HEARS. It carries chat from everywhere, which
// is what the global feed is, so a line drifts over the globe only if the global feed
// would draw it: your whitelist as set for the feed, the text censor, the proof-of-work
// bar, the spam clustering, blocks and muted channels - read off the same entry the
// feed built, through the same tests, rather than a second copy of the rules. Not
// emotes, and not reactions, which are not something anybody said.
function mapFeedAdmits(ev, geo) {
	const text = String(ev.content || "").trim();
	if (!text || isActionMessage(text) || WIRE_REACT_RE.test(text)) return false;
	if (isBlocked(ev.pubkey) || mutedChannels.has(geo)) return false;
	// the row renderEvent just made for it (newest last); none means it was dropped
	let entry = null;
	for (let i = entries.length - 1, n = 0; i >= 0 && n < 200; i--, n++) {
		if (entries[i].id === ev.id) {
			entry = entries[i];
			break;
		}
	}
	if (!entry || entry.system || entry.guild) return false;
	if (!wotAdmits(entry, whitelistIsEmpty() ? "off" : wlFilterGlobal)) return false;
	if (isMessageCensored(entry)) return false;
	if (!entryPassesPow(entry)) return false;
	if (isGlobalSpam(entry) || entry.hushed) return false;
	return true;
}

function pushMapFeed(ev, geo) {
	if (!mapFeed) return;
	const text = String(ev.content || "").replace(/\s+/g, " ").trim();
	if (!text) return;
	const who = clipWithEllipsis(getName(ev) || "anon", 14);
	const line = document.createElement("div");
	line.className = "mapFeedLine";
	line.innerHTML =
		`<span class="mfGeo">#${escapeHtml(geo)}</span> ` +
		`<span class="mfWho" style="color:${pubkeyColor(ev.pubkey)}">${escapeHtml(who)}</span> ` +
		`<span class="mfMsg">${escapeHtml(clipWithEllipsis(text, 90))}</span>`;
	line.addEventListener("animationend", () => line.remove());
	mapFeed.appendChild(line);
	while (mapFeed.childElementCount > MAP_FEED_MAX) mapFeed.firstElementChild.remove();
}

// --- location notes ---------------------------------------------------------
// bitchat's per-geohash bulletin board: persistent (stored) nostr kind-1 notes
// tagged to the focused channel's geohash + its 8 neighbors, fetched on demand
// over their own relay client (nostr/notes.js) - independent of the chat pool
// and assist mode, the same way DMs are. Notes can expire via NIP-40 and own
// notes are deletable via NIP-09.

let notesClient = null;
let notesGeo = null; // the exact channel the sheet is open on (splits local vs nearby)

// Nearest-first relay urls for a channel - the same source the chat pool uses.
//
// A channel that is not a place has no "nearest", and sortRelaysByGeohash THROWS
// on one rather than shrugging: it decodes the string to compare distances.
// enterRelayMode has always caught that and fallen back to the whole set, which is
// the right answer - so it lives here now instead, where every caller gets it.
// Without this, opening notes in #🥩 threw straight through the open, and the
// sheet sat on "loading notes..." for ever.
// Nearest first. The five bitchat itself uses for the place keep their lead, since that is
// where its people are; past those, relays that are probably down go to the back.
function nearestFirst(geohash) {
	const near = sortRelaysByGeohash(allRelays, geohash);
	return [...near.slice(0, PUBLISH_NEAREST), ...likelyFirst(near.slice(PUBLISH_NEAREST))].map((r) => r.url);
}

function geoRelaysFor(geohash) {
	if (!allRelays.length) return [];
	try {
		return nearestFirst(geohash);
	} catch {
		// no geography to sort by: take breadth instead, exactly as a guild does
		return allRelays.map((r) => r.url);
	}
}

// Notes are channel-scoped, and a CHANNEL IS A CHANNEL.
//
// This used to require the channel to be a decodable geohash, which hid the whole
// surface from word-channels like #🥩 - and there was no good reason for it. A
// note is tagged with the string the channel IS, and neither a relay's `#g` filter
// nor the sheet's own here/nearby split cares whether that string names a place.
// The only things that genuinely need a location are the neighbourhood expansion
// (notes.js already wraps that in a try and settles for the exact cell) and the
// map, which never shows a word-channel anyway.
//
// Still null with no channel focused: notes belong to a room, and the global feed
// is not one. A guild is likewise unaffected - focusGuild clears focusedGeo.
function notesEnabledGeo() {
	return focusedGeo || null;
}

// [MAP] came off this header - it was a duplicate of the name gate's - but the
// notes sheet is about the channel these people are in, so it stays with them.
function updateNotesButton() {
	usersNotes.hidden = !notesEnabledGeo();
}

// with server assist on, read/write notes through the API: it keeps a
// persistent cache and answers a geohash PREFIX query, so a channel gets
// every note nested under it at any depth (relays can't prefix-filter).
// shared by the channel notes sheet and the map's pin fetcher.
const notesAssistBridge = {
	isActive: () => liveSource === "assist",
	fetchNotes: async (geo) => {
		const res = await fetch(`${API_BASE}/api/notes?geo=${encodeURIComponent(geo)}`, { cache: "no-store" });
		if (!res.ok) return [];
		const data = await res.json();
		return Array.isArray(data.notes) ? data.notes : [];
	},
	// Decommissioned along with the chat path. notes.js already broadcasts every note
	// on its own sockets first and only used this for a wider fan-out, so dropping it
	// costs reach through relays we do not personally hold - not delivery.
	//
	// A no-op rather than a removal: notes.js calls assist.publish() unconditionally
	// once isActive() is true, so taking the key away would throw rather than skip.
	publish: () => 0,
};

// --- guild client + plumbing --------------------------------------------------
let guildClient = null;

// WHERE GUILDS LIVE. Each guild's HOME is picked from the live relay list by its own
// frequency (pickGuildRelays in guild.js: rendezvous hashing, so the list's order means
// nothing and a relay leaving it moves one slot), and the client heals history onto
// that home on every visit. See the note at the top of createGuildClient.
//
// GUILD_BRIDGE is where guilds lived before that, read and posted to alongside the home
// while history migrates. Until 2026-11-28 guilds took the first 8 rows of bitchat's
// relay csv; that day bitchat rewrote the file, the first 8 changed completely, and
// every guild opened onto relays that had never seen it (the history was still on the
// old ones - relay.fundstr.me and relay.lightning.pub held messages up to the 26th).
// So the bridge is those 8, plus the 8 the new csv put first, which carry what was
// posted on the 28th itself. Members' visits copy the history from these onto each
// guild's home; once that has had time to happen, the bridge can go.
//
// Your own relay blocks apply to both. With no relay list loaded yet, the bridge is
// home too, so a guild opened before the list arrives still has somewhere to live.
const GUILD_BRIDGE = [
	// the original set, until 2026-11-28
	"wss://bitchat.nostr1.com",
	"wss://relay.fundstr.me",
	"wss://nostr.2b9t.xyz",
	"wss://armada.sharegap.net",
	"wss://nostr.chaima.info",
	"wss://nosflare-leefcore.leefcore.workers.dev",
	"wss://ribo.eu.nostria.app",
	"wss://relay.lightning.pub",
	// what the rewritten csv put first, on 2026-11-28
	"wss://relay.bitlyfool.net",
	"wss://relay.ditto.pub",
	"wss://relay.solomonstr.com",
	"wss://relay.veganostr.com",
	"wss://relay.mitosystem.net",
	"wss://nostr.pbfs.io",
	"wss://nostr.wecsats.io",
	"wss://relay.satsmarkt.club",
];

function guildRelaysFor(freq) {
	const bridge = GUILD_BRIDGE.filter((url) => !isRelayBlocked(url));
	if (!allRelays.length) return { home: bridge, bridge: [] };
	return { home: pickGuildRelays(freq, allRelays.map((r) => r.url)), bridge };
}

function ensureGuildClient() {
	if (!guildClient) {
		guildClient = createGuildClient({
			getIdentity: () => identity,
			// its own home from the live list, plus the bridge - see GUILD_BRIDGE
			getRelays: guildRelaysFor,
			onMessage: renderGuildMessage,
			// the client hands us the REQUEST; whether to honor it is ours to decide,
			// because only we know who wrote the message being withdrawn.
			onDelete: honorGuildDelete,
			// no onState: nothing in the guild view reports socket counts any more, so
			// there's nothing to re-render when they change.
		});
	}
	return guildClient;
}

// a decrypted guild message, rebuilt as an ordinary chat event so the whole render
// pipeline applies unchanged. The `g` tag carries the guild's NAME for display only;
// what actually scopes it is entry.guild (the frequency), set by renderEvent.
function renderGuildMessage({ id, pubkey, createdAt, freq, payload }) {
	if (!focusedGuild || freq !== focusedGuild.freq) return; // stale, or not the tuned guild
	if (seen.has(id)) return;
	seen.add(id);
	// A sealed side channel message: same kind, same encryption, not a line of
	// chat. Routed instead of drawn, so a guild gets reactions and games without a
	// second transport and without native ever seeing either.
	if (payload && payload.s) {
		if (isBlocked(pubkey)) return;
		const env = decodeSide(JSON.stringify(payload.s));
		if (env && pubkey.toLowerCase() !== identity.pk.toLowerCase()) {
			dispatchSide(env, { pubkey, id, createdAt, scope: { guild: freq }, mine: false, target: String(payload.e || "") });
		}
		return;
	}
	const tags = [
		["g", focusedGuild.name],
		["n", String(payload.n || "anon").slice(0, MAX_NAME_LEN * 2)],
	];
	// the same one tag a public message carries - this event never goes on the wire
	// (it is rebuilt from a decrypted payload purely to feed renderEvent), but it is
	// read by the same code, so it is built by the same helper
	const glub = glubTag({
		rich: payload.r === undefined ? "" : String(payload.r),
		fmt: payload.f === undefined ? "" : String(payload.f),
		flair: payload.l === undefined ? "" : String(payload.l),
	});
	if (glub) tags.push(glub);
	// the sealed millisecond stamp, used only to order a same-second burst. Trusted
	// no further than that: it's clamped to its event's created_at second, so a
	// sender can't hoist their message to the top of a room by claiming a wild time.
	const ms = guildStampMs(payload.t, createdAt);
	renderEvent({ id, pubkey, created_at: createdAt, kind: CHAT_KIND, content: String(payload.m || ""), tags }, freq, ms);
}

// a sender-supplied millisecond time is only meaningful as a sub-second refinement
// of the created_at the relay and every reader can already see, so anything that
// doesn't land inside that second is discarded rather than believed.
function guildStampMs(raw, createdAt) {
	const ms = Number(raw);
	if (!Number.isFinite(ms)) return 0;
	const floor = createdAt * 1000;
	return ms >= floor && ms < floor + 1000 ? ms : 0;
}

// A peer withdrew a message. The client verified the signature and the frequency;
// what it can't check is AUTHORSHIP, since only we hold the decrypted backlog - so
// that check lives here. Without it, anyone who can see a guild event id (it's public)
// could sign a kind 5 naming it and delete other people's messages from every member's
// screen. The pubkeys must match, and nothing else is honored.
function honorGuildDelete({ id, by }) {
	if (!id || !by) return;
	const entry = entries.find((e) => e.id === id);
	if (!entry || !entry.pubkey) return;
	if (entry.pubkey.toLowerCase() !== String(by).toLowerCase()) return;
	dismissEntry(entry);
}

// --- guild history paging -------------------------------------------------------
// Scrolling to the top of a guild fetches the page before it. Guilds are a stored
// kind, so unlike public chat there IS more to fetch - the initial tune-in just takes
// the newest SUB_LIMIT of it.
const HISTORY_TRIGGER_PX = 120; // how close to the top counts as "asking for more"
let guildHistoryLoading = false;
let guildHistoryDone = false; // relay has no more, or the buffer can't hold more
let guildHistoryBarrier = false;
// A single fruitless page is not proof of anything. The likeliest time to ask for one
// is right after tuning in - which is exactly when the initial backlog is still
// streaming, so the page can come back as pure duplicates of messages that hadn't
// landed yet. A relay blinking at the wrong moment does the same. Since `done` latches
// and silently kills the pager for the rest of the session, it takes two misses in a
// row; the cost of being wrong the other way is one extra REQ.
const HISTORY_MISSES_TO_END = 2;
let guildHistoryMisses = 0;

// the oldest guild line still buffered - the anchor a page is requested against, and
// the thing we check afterwards to see whether the page actually got us anywhere.
function oldestGuildEntry() {
	for (const entry of entries) if (entry.guild && !entry.system) return entry;
	return null;
}

function markGuildHistoryEnd() {
	if (guildHistoryBarrier) return;
	const oldest = oldestGuildEntry();
	if (!oldest) return;
	guildHistoryBarrier = true;
	insertEntry({
		historyBarrier: true, // so leaving can take it back out again
		ts: oldest.ts - 1,
		ms: entryOrd(oldest) - 1, // sorts above it even within the same second
		geo: null,
		guild: focusedGuild ? focusedGuild.name : "",
		system: true,
		pubkey: null,
		html: barrierHtml(t("guild.history_end")),
		el: null,
	});
}

function resetGuildHistory() {
	guildHistoryLoading = false;
	guildHistoryDone = false;
	guildHistoryBarrier = false;
	guildHistoryMisses = 0;
	historyHint.hidden = true;
	// the marker belongs to the session that paged its way down to it. Leaving and
	// coming back starts the scrollback over, and a stale "beginning of history"
	// sitting above a fresh window would be a claim we haven't earned again.
	for (const entry of entries.filter((e) => e.historyBarrier)) dismissEntry(entry);
}

async function loadOlderGuild() {
	if (!focusedGuild || !guildClient || guildHistoryLoading || guildHistoryDone) return;
	const anchor = oldestGuildEntry();
	if (!anchor) return;
	guildHistoryLoading = true;
	// just under the topbar, measured - and under it for real while the topbar is glass
	// over the head of the feed (see "frosted topbar")
	historyHint.style.top = `${terminal.offsetTop + (liveBanner.hidden ? 0 : topbarEl.offsetHeight)}px`;
	historyHint.hidden = false;
	// where the reader is, measured from the BOTTOM: prepending grows the scrollable
	// area above them, so the distance to the bottom is the thing that stays constant
	// while scrollTop doesn't.
	const fromBottom = terminal.scrollHeight - terminal.scrollTop;
	let count = null;
	try {
		count = await guildClient.loadOlder(anchor.ts);
	} catch {
		count = null;
	}
	guildHistoryLoading = false;
	historyHint.hidden = true;
	if (!focusedGuild) return; // left the guild mid-page

	terminal.scrollTop = terminal.scrollHeight - fromBottom;

	// null means we never got to ask - a page already running, or nothing connected.
	// Retryable, so leave the pager armed rather than declaring the history over.
	if (count === null) return;

	// Two different ends, one test. Either the relay had nothing older, or it did and
	// the buffer immediately evicted it to stay under MAX_LINES - in which case paging
	// again would loop forever making no progress. Both look identical from here: the
	// oldest line we hold is no older than it was.
	const now = oldestGuildEntry();
	if (!count || !now || entryOrd(now) >= entryOrd(anchor)) {
		if (++guildHistoryMisses >= HISTORY_MISSES_TO_END) {
			guildHistoryDone = true;
			markGuildHistoryEnd();
		}
		return;
	}
	guildHistoryMisses = 0; // it moved, so whatever that was, it wasn't the end
}

// the guild's own relays, home and bridge - where its members read
function queueGuildEvent(event, sentNow) {
	if (!focusedGuild) return;
	const { home = [], bridge = [] } = guildRelaysFor(focusedGuild.freq);
	outbox.enqueue(event, [...home, ...bridge], { sentNow });
}

// withdraw one of our own guild messages. Local removal is unconditional once the
// event is away: relays honor NIP-09 at their own discretion, and a message that
// reappears on the sender's own screen after they deleted it is worse than one that
// quietly persists on a relay that ignored the request.
function guildDeleteMessage(entryId) {
	if (!focusedGuild || !guildClient || !entryId) return false;
	const entry = entries.find((e) => e.id === entryId);
	if (!entry || !entry.pubkey || entry.pubkey.toLowerCase() !== identity.pk.toLowerCase()) return false;
	const res = guildClient.remove(entryId);
	if (!res) return false;
	outbox.cancel(entryId); // never went out? then it never needs to
	queueGuildEvent(res.event, res.relays > 0);
	dismissEntry(entry);
	return true;
}

// send into the tuned guild. Mirrors transmit()'s formatting handling, but the
// payload is sealed rather than broadcast in the clear, and nothing is mined: PoW
// is a spam bar for open channels, and a guild is gated by its password instead.
function guildSend(content) {
	if (!focusedGuild || !guildClient) return;
	if (NSEC_RE.test(content)) {
		appendSystem(t("system.nsec_blocked"));
		return;
	}
	const rich = hasFormat(content) ? content : undefined;
	// `t` is the send time in milliseconds. created_at only has seconds, and a
	// relay replays a backlog newest-first, so without this a fast exchange comes
	// back reversed within each second. Sealed like everything else, so it tells an
	// observer nothing the second-resolution created_at didn't already.
	const payload = { n: name || "anon", m: rich ? stripFormat(content) : content, t: Date.now() };
	if (rich) payload.r = rich;
	const fmt = getFormatTemplate();
	if (fmt) payload.f = fmt;
	const flair = outgoingFlair();
	if (flair) payload.l = flair;

	const res = guildClient.post(payload);
	if (!res) {
		appendSystem(t("guild.send_failed"));
		return;
	}
	// held and re-sent until the guild's relays confirm it (nostr/outbox.js)
	queueGuildEvent(res.event, res.relays > 0);
	if (!res.relays) appendSystem(t("system.queued_offline"));
	// echo locally rather than waiting for a relay to hand our own message back
	renderGuildMessage({ id: res.event.id, pubkey: identity.pk, createdAt: res.event.created_at, freq: focusedGuild.freq, payload });
	jumpToBottom();
}

// tune in. Leaves any focused geohash channel first - the two are mutually
// exclusive, and dropping focusedGeo is also what silences presence announcements
// (broadcastPresence early-returns without one), so tuning in never leaks that
// you're here.
function focusGuild(g) {
	dropRoomComposerMode();
	setFocusedGuild(g);
	setFocusedGeo(null);
	syncUrlChannel(); // a guild never goes in the url
	// a fresh room means a fresh scrollback: whatever we'd paged (or run out of) in
	// the last one says nothing about this one.
	resetGuildHistory();
	closeChannelNotes();
	closeUsers();
	closeGuildGate();
	closeNameGate(); // the gate you most likely came in through
	suggest.hide();
	ensureGuildClient().open(g);
	updatePlaceholder();
	updateFocusedUserCount();
	updateNotesButton();
	renderTopbar();
	rerenderTerminal();
	syncMapSpin();
	appendSystem(t("guild.joined", { name: g.name }));
}

function leaveGuild() {
	if (!focusedGuild) return;
	dropRoomComposerMode();
	setFocusedGuild(null);
	resetGuildHistory();
	guildClient?.close();
	updatePlaceholder();
	updateNotesButton();
	renderTopbar();
	rerenderTerminal();
	mapFollowsChat();
}

// derive + join. "create" and "join" are the same operation: there is no registry,
// so you either derive the right frequency or you're simply somewhere else.
// TWO BUTTONS, ONE PIECE OF WORK. "enter" derives the guild, remembers it and tunes you
// in; "add" is the same minus the last step. Splitting them at `enter` rather than
// writing a second function is deliberate - deriving a frequency from a name and a
// password, keying on the frequency rather than the name, and capping the list are the
// parts that must never disagree between the two doors.
//
// `add` exists so the list below can be stocked. Typing a name and a password used to
// mean being pulled straight out of whatever you were reading, which made collecting
// several guilds in a row a matter of joining one, leaving, coming back, joining the
// next.
async function joinGuild(rawName, password, { enter = true } = {}) {
	const name = normalizeGuildName(rawName);
	if (!name) {
		appendSystem(t("guild.need_name"));
		return;
	}
	guildEnter.disabled = true;
	guildAdd.disabled = true;
	try {
		const g = await deriveGuild(name, password);
		// re-joining an existing guild with a different password is a DIFFERENT
		// frequency, so key on that rather than on the name.
		const existing = joinedGuilds.findIndex((x) => x.freq === g.freq);
		if (existing >= 0) joinedGuilds[existing] = g;
		else joinedGuilds.unshift(g);
		joinedGuilds = joinedGuilds.slice(0, 50);
		saveGuilds();
		if (enter) {
			focusGuild(g);
			return;
		}
		// ADDED, not entered: the panel stays open, so the list has to redraw or the
		// button would look like it did nothing. The fields clear because the next thing
		// somebody who pressed "add" does is type another one.
		renderGuildList();
		guildNameInput.value = "";
		guildPassInput.value = "";
		syncGuildWarn();
		guildNameInput.focus();
		appendSystem(t("guild.added", { name: clipText(g.name, 24) }));
	} catch {
		appendSystem(t("guild.derive_failed"));
	} finally {
		guildEnter.disabled = false;
		guildAdd.disabled = false;
	}
}

// Forgetting a guild is one-way and worse than it sounds, so it asks first.
//
// The same shape as withdrawing a note, and for the first of the same two reasons:
// the forget buttons sit in a column of rows that look alike, and the mistake being
// guarded against is hitting the one next to the one you meant. So the guild is
// named in the question rather than merely implied by which button you pressed.
//
// The second reason is this one's own. A guild has no owner and no registry - the
// password IS the way back in, and forgetting drops the copy this client kept. If
// you have it written down somewhere you lose nothing; if you don't, the room is
// gone for good and no amount of remembering the NAME will bring it back. That is
// worth a sentence, because nothing else on screen says it.
async function confirmForgetGuild(freq) {
	const g = joinedGuilds.find((x) => x.freq === freq);
	if (!g) return;
	const yes = await askConfirm({
		title: t("guild.forget_confirm"),
		preview: `${clipText(g.name, 40)}\n${t("guild.forget_confirm_note")}`,
		ok: t("guild.forget_confirm_ok"),
	});
	if (!yes) return;
	forgetGuild(freq);
}

function forgetGuild(freq) {
	joinedGuilds = joinedGuilds.filter((g) => g.freq !== freq);
	saveGuilds();
	revealedGuilds.delete(freq); // no receipt for a row that no longer exists
	if (focusedGuild && focusedGuild.freq === freq) leaveGuild();
	renderGuildList();
}

// --- showing a guild password back to you ------------------------------------
//
// A guild has no owner and no registry, so the password is the entire invitation:
// forget it and the room still works for you and can never be opened to anyone new.
// That is what this is for.
//
// Per-row, in the panel that already lists the guilds, rather than a topbar control
// or a reveal-everything button. The panel is where the rows already are and already
// carry a per-row control (forget), so this needs no new surface; a "show them all"
// button would put every secret you hold on screen at once, which is the wrong thing
// to have happen when somebody glances over your shoulder, and you never need more
// than the one you are inviting to.
//
// Held in memory only, and never persisted: what you copied a moment ago is a state
// you are in, not a preference. Closing the panel takes them all back down.
// freq -> "masked" (the usual receipt) | "full" (the clipboard refused; see
// copyGuildPass).
const revealedGuilds = new Map();

// The copy confirmation, held as state and rendered into the row rather than
// announced with appendSystem - this panel is a gate sitting over the terminal, so a
// system line would land somewhere the reader cannot see. Same shape as copiedFlash
// on the roster, and it takes over the show/hide label for a moment: that slot is
// already the row's right-hand word, so nothing shifts and nothing new has to be
// found on screen.
let guildCopyFlash = null; // { freq, ok, what } - a refused clipboard flashes too
let guildCopyTimer = null;

// what: "pass" (the password, in the copy slot) or "invite" (the link, in its own slot)
function flashGuildCopied(freq, ok, what = "pass") {
	guildCopyFlash = { freq, ok, what };
	clearTimeout(guildCopyTimer);
	guildCopyTimer = setTimeout(() => {
		guildCopyFlash = null;
		renderGuildList();
	}, 1600);
	renderGuildList();
}

// Copying is the point; showing is the receipt.
//
// This started as a reveal, and a reveal is the wrong shape: a password worth using
// is long, a guild row on a phone is not, and the one that most needed getting out
// was the one least able to fit. So the button copies, and what appears afterwards
// is a masked confirmation of WHICH password went to the clipboard rather than the
// password itself - a few leading characters is all recognition needs, and the rest
// never has to fit.
//
// If the clipboard refuses, the mask comes OFF instead. The whole job is getting the
// password out of the app and into an invitation; when the easy route fails, being
// able to read and retype it is the only route left, and hiding it then would be
// protecting the reader from the thing they asked for.
const PASS_PEEK = 3; // leading characters kept
const PASS_MASK = "*****"; // fixed run, so a long password cannot widen the row

function maskedPass(pass) {
	// never more than half of a short password - "ab" peeking 3 would be the whole
	// thing, which is the one case a mask has to not do
	const peek = Math.min(PASS_PEEK, Math.floor(pass.length / 2));
	return pass.slice(0, peek) + PASS_MASK;
}

async function copyGuildPass(g) {
	try {
		await navigator.clipboard.writeText(g.pass);
		revealedGuilds.set(g.freq, "masked");
		flashGuildCopied(g.freq, true);
	} catch {
		revealedGuilds.set(g.freq, "full"); // the clipboard failed; reading it is what is left
		flashGuildCopied(g.freq, false);
	}
}

// The invite link: the guild's NAME only (see guildInvite). Whoever receives it still
// needs the password, which the inviter passes on however they like - so this can be
// pasted anywhere without giving the room away.
async function copyGuildInvite(g) {
	try {
		await navigator.clipboard.writeText(guildInviteUrl(g.name));
		flashGuildCopied(g.freq, true, "invite");
	} catch {
		flashGuildCopied(g.freq, false, "invite");
	}
}

// What the middle column says once a copy has happened.
function guildPassLabel(g) {
	return escapeHtml(revealedGuilds.get(g.freq) === "full" ? g.pass : maskedPass(g.pass));
}

function renderGuildList() {
	if (!joinedGuilds.length) {
		guildListEl.innerHTML = `<div class="notesStatus">${escapeHtml(t("guild.none"))}</div>`;
		return;
	}
	guildListEl.innerHTML = joinedGuilds
		.map((g) => {
			// Three states, genuinely different, and only one of them has anything to
			// copy: a password, a guild that deliberately has none (which this app
			// supports and warns about), and one joined before passwords were recorded.
			// The last two get a word rather than a button that would do nothing.
			const hasPass = typeof g.pass === "string" && g.pass.length > 0;
			const copied = revealedGuilds.has(g.freq);
			// The middle column is the frequency until you copy, then it is the masked
			// receipt. One column rather than two: these rows are already name +
			// something + two controls on a phone-width panel, and the frequency is the
			// less useful of the two to be looking at when you came here to invite
			// somebody.
			const mid = copied ? guildPassLabel(g) : escapeHtml(g.freq.slice(0, 8));
			const midCls = copied ? "guildFreq guildPassShown" : "guildFreq";
			const flashing = guildCopyFlash && guildCopyFlash.freq === g.freq && guildCopyFlash.what === "pass";
			const inviting = guildCopyFlash && guildCopyFlash.freq === g.freq && guildCopyFlash.what === "invite";
			const invite = inviting
				? `<span class="guildShow guildCopied" data-ok="${guildCopyFlash.ok ? "1" : "0"}">` +
					`${escapeHtml(t(guildCopyFlash.ok ? "guild.invite_copied" : "guild.pass_copy_failed"))}</span>`
				: `<button type="button" class="guildShow" data-guild-invite="${escapeHtml(g.freq)}" title="${escapeHtml(t("guild.invite_hint"))}">${escapeHtml(t("guild.invite"))}</button>`;
			const control = flashing
				? `<span class="guildShow guildCopied" data-ok="${guildCopyFlash.ok ? "1" : "0"}">` +
					`${escapeHtml(t(guildCopyFlash.ok ? "guild.pass_copied" : "guild.pass_copy_failed"))}</span>`
				: hasPass
					? `<button type="button" class="guildShow" data-guild-show="${escapeHtml(g.freq)}" title="${escapeHtml(t("guild.pass_copy_hint"))}">${escapeHtml(t("guild.pass_copy"))}</button>`
					: `<span class="guildNoPass">${escapeHtml(t(typeof g.pass === "string" ? "guild.pass_none" : "guild.pass_unknown"))}</span>`;
			return (
				`<div class="guildRow" data-guild="${escapeHtml(g.freq)}">` +
				// clipped here rather than by css ellipsis so long names truncate with
				// the same "..." the rest of the app uses
				`<span class="guildName">${escapeHtml(clipText(g.name, 24))}</span>` +
				`<span class="${midCls}">${mid}</span>` +
				control +
				invite +
				`<button type="button" class="guildForget" data-guild-forget="${escapeHtml(g.freq)}">${escapeHtml(t("guild.forget"))}</button>` +
				`</div>`
			);
		})
		.join("");
}

// `name`: arriving from an invite link - the name is filled in and the cursor waits in
// the password field, which is the one thing the link deliberately does not carry.
function openGuildGate({ name = "" } = {}) {
	closeUsers();
	guildNameInput.value = name;
	guildPassInput.value = "";
	guildWarn.hidden = true;
	revealedGuilds.clear(); // every open starts with the passwords down
	renderGuildList();
	guildGate.classList.add("show");
	setTimeout(() => (name ? guildPassInput : guildNameInput).focus(), 0);
}

function closeGuildGate() {
	guildGate.classList.remove("show");
	// a revealed password is a moment, not a setting: leaving the panel puts them
	// back down, so the next open cannot show one to whoever is holding the phone
	revealedGuilds.clear();
}

function ensureNotesClient() {
	if (!notesClient) {
		notesClient = createNotesClient({
			isHidden: isBlocked,
			getIdentity: () => identity,
			onExpired: markNoteGone,
			getRelays: geoRelaysFor,
			onChange: () => renderNotesSoon(),
			assist: notesAssistBridge,
		});
	}
	return notesClient;
}

function openNotes() {
	const geo = notesEnabledGeo();
	if (!geo) return;
	closeUsers();
	stepToNotes(geo);
}

// A place picked by hand. Over a feed, [BACK] returns to the feed; from one place to
// the next there is no trail, or walking the map would leave one a dozen deep.
function stepToNotes(geo) {
	if (authorNotesView && notesGate.classList.contains("show")) navPush();
	openNotesForGeo(geo);
}

// open the notes sheet for an arbitrary geohash - this is where map pin/cell
// taps land. the map stays open (and running) underneath, so [EXIT] on the
// sheet drops you straight back onto it, and the composer posts to whatever
// cell you tapped: leave a note exactly where you're looking.
const NOTES_CHANNEL_MAX = 64; // a tag, not an essay - bounds a pathological name

function openNotesForGeo(geo) {
	geo = String(geo || "").trim().toLowerCase();
	// any channel, geohash or not (see notesEnabledGeo). The bound is the only
	// check left: this is also where map cell taps land, and a `g` tag has to stay
	// a tag.
	if (!geo || geo.length > NOTES_CHANNEL_MAX) return;
	notesGeo = geo;
	ensureNotesClient();
	// a geohash cell is a place, so its name opens the map there, on location notes
	const cell = /^[0-9b-hjkmnp-z]{1,12}$/.test(geo);
	notesTitle.innerHTML =
		`${escapeHtml(t("notes.title"))} <span class="notesTitleGeo${cell ? " notesTitleMap" : ""}"` +
		(cell ? ` role="button" tabindex="0" data-map-geo="${escapeHtml(geo)}"` : "") +
		`>#${escapeHtml(geo)}</span>`;
	notesInput.value = "";
	// A feed or a person's page may be up in this same sheet (on a desktop the map sits
	// beside it): it goes, or the list would keep drawing it under the place's title.
	authorNotesView = null;
	notesPanel.classList.remove("authorMode");
	resetNoteThread(); // a fresh sheet is the place, not a thread in it
	clearPendingNoteMedia(); // photos attached to the draft go with it
	// ...and any armed reply goes with the draft. This is also the "open some other
	// channel" path, so a reply left armed here would attach the next note you wrote to
	// something in a channel you have since left - a note answering a parent nobody on
	// this sheet can see.
	cancelNoteReply();
	setNotesUploadHint("");
	updateNotesPostBtn();
	toggleNotesMenu(false);
	notesGate.classList.add("show");
	// after the gate is shown, not before: a hidden textarea has no scrollHeight to
	// size from (see autoGrowComposer)
	autoGrowComposer(notesInput);
	notesClient.open(geo);
	desk?.raise(notesGate); // already up as the feed, perhaps under another panel
}

function closeNotes() {
	notesGate.classList.remove("show");
	notesThread = null;
	notesPanel.classList.remove("threadMode");
	cancelNoteReply();
	toggleNotesMenu(false);
	keepOwnFeed();
	authorNotesView = null;
	notesPanel.classList.remove("authorMode");
	if (notesClient) notesClient.close();
	syncFeedLive(); // nothing open: stop listening
}

// --- where you have been ---------------------------------------------------------
//
// Three of these overlays open each other: a card opens somebody's notes, a card
// opens their favorites, a row in that list opens another card, a note in that sheet
// opens the card of whoever wrote it. Four hops in and the only way out was [EXIT],
// which closes the lot and drops you back in the channel you started from - so
// following a trail meant losing your place on it.
//
// [BACK] is a SEPARATE control, not a change to the exits. Close and exit still do
// exactly what they did; back steps one place along the trail and is hidden when
// there is nowhere to step.
//
// A place is captured from what is on screen rather than recorded by each opener, so
// there is one description of "where am I" instead of a push at every call site that
// could disagree with the next.
const navTrail = [];
const NAV_TRAIL_MAX = 12; // deep enough for any real journey, bounded against a loop

function currentPlace() {
	// innermost first: a favorites list opens OVER a card, so when both are up the
	// list is where you are
	if (addedGate.classList.contains("show") && addedListOwner) return { kind: "added", pubkey: addedListOwner };
	if (profileGate.classList.contains("show") && openProfilePubkey) return { kind: "profile", pubkey: openProfilePubkey };
	// the listing is not stored, only its address: the sweep keeps the parsed cache
	// in mapCacheStore and it may have been refreshed while the logs were open, in
	// which case going back should show the new one rather than a stale copy
	if (cacheGate.classList.contains("show") && openCache) return { kind: "cache", address: openCache.address };
	if (notesGate.classList.contains("show")) {
		// the author view is kept whole rather than re-fetched on the way back: it is
		// already in memory, and paging back to where you were is not something a
		// reader should have to do twice
		// `scroll`: where in the list you were, so coming back lands there and not at the top
		const scroll = notesList.scrollTop;
		if (authorNotesView) return { kind: "authorNotes", view: authorNotesView, title: notesThread ? notesSheetTitle : notesTitle.innerHTML, scroll };
		if (notesGeo && notesThread) return { kind: "thread", geo: notesGeo, rootId: notesThread.rootId, scroll };
		if (notesGeo) return { kind: "notes", geo: notesGeo, scroll };
	}
	return null;
}

// Called on the way INTO a new place. A no-op when nothing is open, which is what
// makes one call at each transition correct for both cases: tapping a handle in chat
// records nothing (there is no trail yet), and tapping one inside a notes sheet
// records the sheet.
function navPush() {
	const place = currentPlace();
	if (!place) return;
	navTrail.push(place);
	if (navTrail.length > NAV_TRAIL_MAX) navTrail.shift();
	syncBackButtons();
}

// The trail belongs to one journey. Closing any of these overlays ends it - which is
// why this lives in the close HANDLERS and not in closeProfileCard, whose other
// caller is openAuthorNotes stepping from a card into a sheet.
function navReset() {
	navTrail.length = 0;
	syncBackButtons();
}

function navBack() {
	const place = navTrail.pop();
	// the thread being left, if any: stepping out of one lands on ITS post, not the top
	// (opened from a reply, that post may not be here: back to where you were instead)
	const leaving = notesThread && !notesThread.from ? notesThread.rootId : "";
	// Synced AFTER the move, not before: what the button should say depends on where
	// you land, and restorePlace is what puts you there.
	if (place) {
		restorePlace(place);
		restoreNotesScroll(place, leaving);
	}
	syncBackButtons();
}

// Back in a notes list: put the post you came out of back in view - the thread's own
// post when stepping out of a thread, otherwise exactly where you had scrolled to.
// After a frame, because the list has just been repainted (and reset to the top, as
// any change of view does - see renderNotes).
function restoreNotesScroll(place, leavingRootId) {
	if (!place || !("scroll" in place) || !notesGate.classList.contains("show")) return;
	requestAnimationFrame(() => {
		const row = leavingRootId ? notesList.querySelector(`.noteItem[data-note-id="${CSS.escape(leavingRootId)}"]`) : null;
		if (row) row.scrollIntoView({ block: "center" });
		else notesList.scrollTop = place.scroll || 0;
	});
}

function syncBackButtons() {
	const has = navTrail.length > 0;
	// ...except in a cache's logs. [EXIT] there already returns to the listing (see
	// exitNotes), and the only step the trail can hold under a log list is that same
	// listing - the card is only ever reached from the map, which is not a place.
	// So the two controls did the identical thing, and a second button that does
	// what the first one does is not a choice, it is a decoy.
	notesBack.hidden = !has || !!authorNotesView?.cacheAddress;
	profileBack.hidden = !has;
}

// Reopened directly rather than through the openers' own navigation, so stepping back
// never records a step of its own - otherwise back would push the place you are
// leaving and the trail would never shorten.
function restorePlace(place) {
	addedGate.classList.remove("show");
	profileGate.classList.remove("show");
	cacheGate.classList.remove("show");
	if (place.kind !== "authorNotes" && place.kind !== "notes" && place.kind !== "thread") closeNotes();

	if (place.kind === "added") {
		// The favorites list is always opened OVER its owner's card, and closing it is
		// meant to put you back on that card. Restoring only the list would break that
		// promise one step after a [BACK]: the list would be up with nothing behind it,
		// and its [EXIT] would drop you into the channel instead.
		openProfileCard(place.pubkey);
		openAddedList(place.pubkey);
		return;
	}
	if (place.kind === "profile") return void openProfileCard(place.pubkey);
	if (place.kind === "cache") return void openCacheCard([place.address]);
	if (place.kind === "authorNotes") {
		// back out of a thread on this page lands on the page itself
		notesThread = null;
		notesPanel.classList.remove("threadMode");
		notesInput.placeholder = t("notes.placeholder");
		cancelNoteReply();
		authorNotesView = place.view;
		notesTitle.innerHTML = place.title;
		notesPanel.classList.add("authorMode");
		toggleNotesMenu(false);
		notesGate.classList.add("show");
		renderNotes();
		// your feed, left while it was still finding out whom to show: ask again
		if (place.view.own && place.view.state === "loading" && !place.view.authors.length) openMenuFeed({ push: false });
		return;
	}
	// the place's own sheet, still open underneath a thread: just step out of the
	// thread rather than reopening (and reloading) the sheet
	const sheetUp = notesGate.classList.contains("show") && !authorNotesView && notesGeo === place.geo;
	if (place.kind === "notes") {
		if (sheetUp) leaveNoteThread();
		else openNotesForGeo(place.geo);
	}
	if (place.kind === "thread") {
		if (!sheetUp) openNotesForGeo(place.geo);
		openNoteThread(place.rootId, { push: false });
	}
}

// --- the same sheet, one person's notes instead of one place's ----------------
// Deliberately a MODE rather than a second sheet. Everything a reader does in
// here - expand a long note, reveal a blurred picture, tap a row for the action
// popup, jump to the channel it was left in - is already wired to this list, and
// a clone would be a second copy of all of it that could drift. What changes is
// where the rows come from and that there is nothing to post: you cannot leave a
// note on a person.
let authorNotesView = null; // { state, notes, pubkey, paging, done } while showing an author

// --- paging somebody's back catalogue ---------------------------------------
//
// A guild scrolls UP for older messages, because chat runs oldest-at-top. This list
// runs newest-first, so its older end is at the BOTTOM and the trigger is the
// opposite edge. Same idea, mirrored.
//
// The first fetch used to ask for 200 and stop there, which is not "everything" -
// it is a cap dressed up as one, and somebody with a real posting history simply
// had the rest of it silently missing with no way to ask for more. Now the open
// takes a page and reaching the end takes another.
const AUTHOR_NOTES_PAGE = 30; // notes per fetch
const AUTHOR_NOTES_TRIGGER_PX = 1600; // how close to the bottom starts the next page: a few screens, so it is there first
const AUTHOR_NOTES_MISSES_TO_END = 2; // pages that added nothing before we call it done

// Ask for the page behind the oldest note on screen.
//
// `until` is the oldest created_at we hold, NOT one second before it: a second can
// hold several notes, and stepping past it would drop the rest of them. The cost is
// that the relay hands back at least one note we already have, which the id dedupe
// below throws away - the cheaper of the two mistakes by far.
//
// An empty page is ALMOST the end. The one other thing it can be is a fetch that
// failed outright, which resolves to the same empty array - so it gets one retry
// before the history is declared over.
//
// That retry runs straight away rather than waiting for another scroll, and it has
// to: the reader who triggered this is already parked at the bottom of the list, and
// re-setting scrollTop to a value it already holds fires no scroll event. Left to
// the next gesture, the end marker would only appear if they happened to scroll away
// and back again - so on a working relay it would essentially never appear at all.
async function loadOlderAuthorNotes() {
	const view = authorNotesView;
	// one author for a back catalogue, a whole follow list for a feed - either way
	// the page behind is the same question asked with `until`
	const authors = view && (view.authors || (view.pubkey ? [view.pubkey] : []));
	if (!view || view.paging || view.done) return;
	if (!view.search && (!authors || !authors.length)) return;
	const oldest = view.notes[view.notes.length - 1];
	if (!oldest && !view.reached) return;
	const until = Math.min(oldest?.createdAt || Infinity, view.reached || Infinity);

	const gen = view.gen;
	view.paging = true;
	renderNotesSoon();

	let page = [];
	try {
		page = view.search
			? await fetchSearchPage(view.search, until)
			: await fetchNotesByAuthors(authors, {
					relays: authorNotesRelays(),
					selfPubkey: identity.pk,
					limit: view.authors ? FEED_PAGE : AUTHOR_NOTES_PAGE,
					until,
				});
	} catch {
		page = [];
	}

	// the reader closed the sheet, or opened somebody else's, while we were asking
	if (authorNotesView !== view) return;
	if (view.gen !== gen) return; // the list was replaced meanwhile; this page is not behind it
	view.paging = false;
	view.reached = page.reached || 0;

	const held = new Set(view.notes.map((n) => n.id));
	const fresh = page.filter((n) => !held.has(n.id));
	if (!fresh.length) {
		if (++view.misses < AUTHOR_NOTES_MISSES_TO_END) return loadOlderAuthorNotes(); // the one retry
		view.done = true;
		renderNotesSoon();
		return;
	}
	view.misses = 0;
	view.notes = view.notes.concat(fresh).sort((a, b) => b.createdAt - a.createdAt);
	renderNotesSoon();
	if (view.search || view.authors) fetchFeedProfiles(view, fresh);
}

// Withdraw one of your own notes from the author view.
//
// notesClient.remove() cannot do this: it only acts on notes in the sheet it
// currently holds, and it broadcasts on the sockets it holds - which are the
// ones near whichever channel was last open, rarely where a note from somebody's
// back catalogue actually lives. So the kind-5 goes to the relays this view
// FOUND the note on, plus the api when assist is carrying our writes.
//
// The two local side effects are the same ones the channel sheet applies, and
// they are the half that actually matters to the reader: relays honour NIP-09 at
// their own discretion, so without the tombstone a withdrawn note walks back in
// on the next open.
async function removeAuthorNote(id) {
	if (!authorNotesView) return;
	const view = authorNotesView;
	const note = noteById(id); // a reply in a thread is not among the page's own notes
	if (!note || !note.mine) return; // only your own, and only what is on screen
	let del;
	try {
		// the note's place rides along (bitchat 2.0 reads deletions off its #g feed)
		const kind = ["k", String(note.raw?.kind || 1)];
		const extraTags = note.geohash ? [["g", note.geohash], kind] : [kind];
		del = makeDeleteEvent({ eventId: id, sk: identity.sk, pk: identity.pk, extraTags });
	} catch {
		return;
	}
	// everywhere it may have gone: a reply is sent to the relays of the note it answers
	const root = note.replyTo && noteById(note.replyTo.root);
	const relays = interactionRelays(root ? [note, root] : [note]);
	// off the screen first: the withdrawal is local-authoritative, and making the
	// reader watch a relay round trip to see their own note go is worse than
	// making them wait to find out how many relays took it.
	forgetNote(id);
	view.notes = view.notes.filter((n) => n.id !== id);
	view.extras?.replies.delete(id);
	view.extras?.gone.add(id);
	renderNotes();
	outbox.cancel(id); // never went out? then it never needs to
	// held and re-sent until relays confirm it (nostr/outbox.js)
	outbox.enqueue(del, relays, { keep: true });
	try {
		if (notesAssistBridge.isActive()) notesAssistBridge.publish(del);
	} catch {} // a relay that refused it does not un-withdraw it here
}

// Withdrawing a note is one-way, so it asks first - showing the note itself,
// because the delete buttons sit in a column of rows that look alike and the
// mistake being guarded against is hitting the wrong one.
//
// The lookup runs BEFORE the question and again is not needed after: the note is
// read from whichever view is on screen, and if it isn't there any more (a
// refresh landed while the question was up) the id is simply passed on and the
// two remove paths do their own ownership check.
async function confirmNoteDelete(id) {
	const note = noteById(id);
	const preview = String((note && note.content) || "").trim();
	const yes = await askConfirm({
		title: t("notes.delete_confirm"),
		preview,
		ok: t("notes.delete_confirm_ok"),
	});
	if (!yes) return;
	// the author view holds its own notes, and the live client has never heard
	// of most of them - it would refuse the id and nothing would happen
	if (authorNotesView) removeAuthorNote(id);
	else if (notesClient) notesClient.remove(id);
}

function openAuthorNotes(pubkey, who, notes) {
	if (!notes.length) return;
	closeProfileCard();
	closeUsers();
	// `pubkey` is what makes this pageable: the sheet can go back and ask for more
	// of the same person. A short first page means `done` starts false for everyone
	// and is settled by asking, not guessed from the count.
	authorNotesView = { state: "ready", notes, pubkey, paging: false, done: false, misses: 0 };
	notesGeo = ""; // no cell: the rows come from everywhere this person has been
	toggleNotesMenu(false);
	notesPanel.classList.add("authorMode"); // hides the composer + [DRAFT]
	resetNoteThread(); // a person's page opens on the page, not a thread left over from before
	const name = (who || "").trim() || t("profile.someone");
	notesTitle.innerHTML =
		`${escapeHtml(t("notes.by"))} <span class="notesTitleGeo">${escapeHtml(clipText(name, 24))}#${escapeHtml(pubkey.slice(-4))}</span>`;
	notesGate.classList.add("show");
	renderNotes();
}

// Somebody's feed - the recent posts of the people THEY follow, which is exactly what
// "view feed" on their card opens.
//
// It goes through the same two functions that button does rather than assembling a
// feed of its own: lookUpFollowFeed to resolve the follow list, openFollowFeed to show
// it. A command that built its own would be a second implementation of the same view,
// free to drift from the one people reach by tapping.
//
// The difference is only in what happens when there is nothing to open. A card leaves
// the control undrawn and says nothing, which is right - there is no explaining owed
// to somebody who never saw a button. A command was asked a direct question, so it
// answers, and "could not reach their follow list" and "they follow nobody" are
// different answers.
async function openFeedFor(pubkey) {
	// Your own chat name is the one thing this client knows better than any lookup
	// does - it is what you typed - and you may never have spoken in this channel, so
	// there is nothing to read it off. Everyone else gets the name that names them, or
	// "someone", which is the honest caption for a key nobody here has a name for.
	const isSelf = pubkey.toLowerCase() === identity.pk.toLowerCase();
	// yours is the menu's feed, switch and all
	if (isSelf) {
		openMenuFeed();
		return "ok";
	}
	const label = clipText((isSelf ? name : knownMentionName(pubkey)) || t("profile.someone"), 24);
	appendSystem(t("system.feed_loading", { who: label }));
	const status = await lookUpFollowFeed(pubkey);
	if (status === "unreachable") {
		appendSystem(t("system.feed_unreachable", { who: label }));
		return status;
	}
	if (status === "none") {
		appendSystem(t("system.feed_nofollows", { who: label }));
		return status;
	}
	// "stale" means a card opened while we were asking and now owns followFeedFor -
	// its answer is the one on screen, and ours is to a question that moved on
	if (status !== "ok") return status;
	openFollowFeed();
	return status;
}

// The menu's "view feed": yours. When there is nothing to show it still opens - the
// sheet, empty, saying why - rather than a system line in the chat behind the menu.
//
// The sheet opens AT ONCE, loading, and the follow-list lookup runs behind it: that
// lookup is a relay round trip, and with it in front the tap used to leave the reader
// staring at the menu for seconds as if nothing had heard them.
async function openMenuFeed({ push = true } = {}) {
	openEmptyFeed(null, { loading: true, push });
	const pending = authorNotesView;
	pending.notes = keptOwnFeed();
	if (pending.notes.length) {
		pending.state = "ready";
		renderNotes();
	}
	if (ownFeedMode() === "explore") {
		const follows = await exploreFeedAuthors();
		if (authorNotesView !== pending) return;
		if (follows.length) {
			const me = identity.pk.toLowerCase();
			return void openFollowFeed({ reuse: true, source: { pubkey: me, who: (name || "").trim() || displayNameForPubkey(me), follows } });
		}
		pending.state = "ready";
		pending.done = true;
		pending.emptyKey = "notes.feed_unreachable";
		renderNotes();
		return;
	}
	const status = await lookUpFollowFeed(identity.pk);
	// closed while we asked, or something else took the sheet: the answer has no home
	if (authorNotesView !== pending || status === "stale") return;
	if (status === "ok") return void openFollowFeed({ reuse: true });
	pending.state = "ready";
	pending.done = true;
	if (status !== "unreachable") pending.notes = []; // following nobody any more
	pending.emptyKey = status === "unreachable" ? "notes.feed_unreachable" : "notes.feed_none";
	renderNotes();
}

// your feed, with nothing in it: the same sheet openFollowFeed draws, holding one line -
// or, with `loading`, the same sheet waiting to be filled
function openEmptyFeed(emptyKey, { loading = false, push = true } = {}) {
	if (push) navPush(); // not when the switch refills the sheet already on screen
	closeProfileCard();
	closeUsers();
	authorNotesView = loading
		? { state: "loading", notes: [], pubkey: "", authors: [], paging: false, done: false, misses: 0, own: true }
		: { state: "ready", notes: [], pubkey: "", authors: [], paging: false, done: true, misses: 0, emptyKey, own: true };
	notesGeo = "";
	toggleNotesMenu(false);
	notesPanel.classList.add("authorMode");
	resetNoteThread();
	notesTitle.innerHTML = feedTitleHtml((name || "").trim() || t("profile.someone"), identity.pk);
	notesGate.classList.add("show");
	renderNotes();
}

// --- [DRAFT]: pin a note where you actually are ------------------------------
// rather than guessing your cell on the map, the browser geolocation API gives
// us a coordinate we encode to a geohash at the chosen precision, then open the
// notes sheet on it (composer posts to that exact cell). scopes mirror bitchat's
// building/city bands: length 7 ~150m up to length 4 ~40km.
// scope labels carry a localized distance for the band's cell size, using the
// same mi/km logic (formatDistance/usesImperial) the users list shows for a
// channel's coverage - built fresh each open so it follows the language + region.
// precise is length 8 - native bitchat's building-level note precision (its
// notes are "scoped to a building-level geohash, precision 8"), the tightest a
// location note usefully gets. the coarser bands step down from there.
const NOTE_SCOPE_KEYS = { 8: "notes.scope_precise", 6: "notes.scope_block", 5: "notes.scope_city", 4: "notes.scope_region" };
function renderNotesMenu() {
	for (const btn of notesMenu.querySelectorAll("[data-note-scope]")) {
		const len = parseInt(btn.dataset.noteScope, 10);
		const span = geohashCell("0".repeat(len)).spanKm;
		// name on the left, distance pinned to the right, no comma between them. As one
		// comma-joined string the four rows read as prose and their distances landed
		// wherever the words happened to end; in two columns the sizes line up and can
		// be compared down the list, which is the only reason the number is there.
		btn.querySelector(".nsLabel").innerHTML =
			`<span class="nsName">${escapeHtml(t(NOTE_SCOPE_KEYS[len]))}</span>` +
			`<span class="nsSpan">${escapeHtml(formatDistance(span))}</span>`;
	}
}

function toggleNotesMenu(show) {
	const on = show !== undefined ? show : notesMenu.hidden;
	if (on) renderNotesMenu();
	notesMenu.hidden = !on;
	notesArea.classList.toggle("active", on);
}

function draftNoteAtScope(len) {
	toggleNotesMenu(false);
	if (!navigator.geolocation) {
		setNotesUploadHint(t("notes.loc_failed"), true);
		notesGate.classList.add("show");
		return;
	}
	// show the sheet immediately with a "locating..." status so the tap has feedback
	notesGate.classList.add("show");
	notesList.innerHTML = `<div class="notesStatus">${escapeHtml(t("notes.locating"))}</div>`;
	navigator.geolocation.getCurrentPosition(
		(pos) => {
			const gh = encodeGeohash(pos.coords.latitude, pos.coords.longitude, len);
			openNotesForGeo(gh);
			notesInput.focus();
		},
		() => {
			// keep whatever cell was open; surface the failure in the composer hint
			if (notesGeo) openNotesForGeo(notesGeo);
			else notesList.innerHTML = `<div class="notesStatus">${escapeHtml(t("notes.loc_failed"))}</div>`;
			setNotesUploadHint(t("notes.loc_failed"), true);
		},
		{ enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
	);
}

// compact "fades in 23h / 2d" for a NIP-40 expiry (epoch secs).
//
// Rounded UP, like the hours beside it: this is a countdown, and the note has not
// faded until the span has fully elapsed, so anything short of thirty days is
// still "fades in 30d". Days used to floor while hours ceiled, which meant a note
// you had just set to seven days told you it faded in 6d - a picker and a label
// disagreeing about the note in front of you the second after you posted it.
//
// The BRANCH still turns on the true day count, not the rounded one, or a note
// two hours out would round to one day and never show hours at all.
function notesFadesIn(expiresAt) {
	const s = Math.max(0, expiresAt - Math.floor(Date.now() / 1000));
	const days = s / 86400;
	const h = Math.ceil(s / 3600);
	const span = days >= 1 ? `${Math.ceil(days)}d` : h >= 1 ? `${h}h` : "<1h";
	return t("notes.fades_in", { time: span });
}

// translations of notes, keyed by note id, live here (not on the notes-client
// snapshot, which is rebuilt on every refetch) so a translated note stays
// translated across re-renders. value: { translating:true } | { text, detected }.
const noteTranslations = new Map();

// note ids the reader has expanded past the length cap. kept out of the client
// snapshot (rebuilt on refetch) so an expanded note stays open across repaints.
const expandedNotes = new Set();

// the translated-note block, mirroring chat's renderTranslation but reading the
// per-note translation map. reuses the same .translation* CSS.
function renderNoteTranslation(id, content) {
	const tr = noteTranslations.get(id);
	if (!tr) return "";
	if (tr.translating) {
		return `<span class="translationBlock"><span class="translationLabel">${escapeHtml(translatingLabel(tr.pct))}</span></span>`;
	}
	if (!tr.text) return "";
	const label = tr.detected
		? t("translate.label_from", { lang: tr.detected.toUpperCase() })
		: t("translate.label");
	return (
		`<span class="translationBlock">` +
		`<span class="translationLabel">${escapeHtml(label)}</span>` +
		`<span class="translationText">${linkify(escapeHtml(tr.text))}</span>` +
		`</span>`
	);
}

// The note this one replies to, as a card above the body.
//
// Reuses the quote machinery wholesale - same cache, same fetch, same card - because a
// parent and a quote are the same problem: an event id that has to be found somewhere
// and drawn small. What differs is only that this one comes from a tag rather than
// from the text.
//
// Capped per render. A busy channel can be a hundred notes and half of them replies,
// and firing a hundred relay lookups the moment a sheet opens would be a worse bug
// than the one this fixes. Past the cap the row still SAYS it is a reply - which is
// the part that was actually missing - it just does not go looking for the parent.
const MAX_REPLY_LOOKUPS = 12;
let replyLookups = 0;

function resetReplyLookups() {
	replyLookups = 0;
}

// Is this note a reply whose conversation has died? Known-expired parent or root; or,
// on a place's sheet (`placeSheet`), a parent that could not be found anywhere while the
// sheet does not hold its root either - which is what a root that expired before this
// device ever saw it looks like, since relays that honour NIP-40 simply stop serving it.
function noteReplyDead(n, { placeSheet = false, held = null } = {}) {
	const r = n && n.replyTo;
	if (!r || !r.id) return false;
	if (goneNotes.has(r.id) || (r.root && goneNotes.has(r.root))) return true;
	if (placeSheet && quotedNotes.get(r.id) === QUOTE_MISSING && !(held && r.root && held.has(r.root))) return true;
	return false;
}

// Asked for once, whichever of the two below wants it
function lookUpReplyTarget(target, hints) {
	const ref = { id: target.id, relays: target.relay ? [target.relay] : [] };
	if (!quotedNotes.has(target.id) && replyLookups < MAX_REPLY_LOOKUPS) {
		replyLookups++;
		ensureQuotedNote(ref, hints);
	}
	const state = quotedNotes.get(target.id);
	return state && state !== QUOTE_PENDING && state !== QUOTE_MISSING ? state : null;
}

// What a reply in a list says above its words: one line, that opens the conversation - the
// other end of the "N replies" under a note, and drawn as the same thing. The note itself
// used to stand here in a box, often taller than the reply. One line whatever is known so
// far, so nothing moves when the name arrives.
function replyTargetName(target, hints) {
	const parent = noteById(target.id) || lookUpReplyTarget(target, hints);
	return clipText(parent ? noteAuthorName(parent) : quotedNotes.get(target.id) === QUOTE_MISSING ? t("profile.someone") : "...", 24);
}
function noteReplyLineHtml(n, hints) {
	const target = n.replyTo;
	if (!target || !target.id) return "";
	return (
		`<button type="button" class="noteThreadBtn noteReplyLine" data-note-thread="${escapeHtml(target.root || target.id)}" data-thread-from="${escapeHtml(n.id)}">` +
		`&#8618; ${escapeHtml(t("notes.replying_to", { name: replyTargetName(target, hints) }))}</button>`
	);
}

// a thread's first note when this sheet does not hold it, as a card
function noteReplyHtml(n, hints) {
	const target = n.replyTo;
	if (!target || !target.id) return "";
	lookUpReplyTarget(target, hints);
	const state = quotedNotes.get(target.id);
	const inner =
		state && state !== QUOTE_PENDING && state !== QUOTE_MISSING
			? quoteCardHtml(state)
			// the same two labels a quoted note uses: a parent and a quote are the same
			// thing to a reader, and naming them differently was two strings to keep in
			// step for no gain
			: refChipHtml(t(state === QUOTE_MISSING ? "refs.note_missing" : "refs.note_loading"));
	return `<div class="noteReply" data-reply-to="${escapeHtml(target.id)}">${inner}</div>`;
}

// The reactions on a note in the channel sheet (NIP-25, see notes.js), drawn as the
// same pills a chat message wears and tinted the same way, by the note's author.
// Tapping one adds yours or takes it back. An author's page has no reaction
// subscription, so it draws none rather than a misleading empty row.
// a reaction confirmed (or a new one queued): the faded pill catches up
noteOutbox.onChange(() => renderNotesSoon());

function noteReactionRowHtml(n) {
	const src = noteReactions();
	const list = src ? src.reactionsFor(n.id) : [];
	const zaps = noteZaps.get(n.id);
	if (!list.length && !zaps) return "";
	const color = pubkeyColor(n.pubkey);
	const tint = pubkeyTint(n.pubkey);
	const pills = list
		.map((r) => {
			const style = r.mine ? ` style="color:${color};background:${tint}"` : "";
			// faded while ours is still on its way to the relays (nostr/outbox.js)
			const pending = r.pending ? ` pending" title="${escapeHtml(t("notes.reaction_sending"))}` : "";
			return (
				`<button class="reactPill${r.mine ? " mine" : ""}${pending}" type="button"${style}` +
				` data-note-react="${escapeHtml(n.id)}" data-react-emoji="${escapeHtml(r.emoji)}"` +
				` aria-pressed="${r.mine ? "true" : "false"}">` +
				`<span class="reactGlyph">${escapeHtml(r.emoji)}</span>` +
				`<span class="reactCount">+${r.count}</span>` +
				`</button>`
			);
		})
		.join("");
	// zaps first, and only when there are some: what the note was paid, in sats
	const zapPill = zaps
		? `<span class="zapPill" title="${escapeHtml(t(zaps.count === 1 ? "notes.zaps_one" : "notes.zaps_n", { n: zaps.count, amount: zaps.sats.toLocaleString() }))}">&#9889;&#65038;${escapeHtml(compactSats(zaps.sats))}</span>`
		: "";
	return `<div class="noteReactions"><span class="reactRow">${zapPill}${pills}${list.length ? reactorsPillHtml("data-note-react-who", n.id) : ""}</span></div>`;
}

// A note's pictures: the ones in its text (every note before bitchat 2.0, and most
// other clients) plus its NIP-92 imeta tags (bitchat 2.0 and glub from now on). Many
// clients send both for the same picture, so the url is only drawn once.
function noteImageUrls(n) {
	// the tag says how big the picture is, so its box can be the right shape before
	// a byte of it arrives (memory only; rememberImageSize persists measured sizes)
	for (const m of n?.media || []) {
		const d = /^(\d+)x(\d+)$/.exec(m.dim || "");
		if (d && !imageSizes.has(m.url) && +d[1] > 0 && +d[2] > 0) imageSizes.set(m.url, [+d[1], +d[2]]);
	}
	return [...new Set(extractImageUrls(n?.content || "").concat((n?.media || []).map((m) => m.url)))];
}

// `ctx`: { replies } on the place's sheet - how many replies sit under this note in
// its thread; { thread: rootId } for a row inside a thread view.
// a note's video urls, after noting any stills the note supplies for them
function notePostersFirst(n, urls) {
	for (const p of n.posters || []) noteVideoPoster(p.url, p.image);
	return urls;
}

function noteRowHtml(n, ctx = {}) {
	const inThread = !!ctx.thread;
	const who = noteAuthorName(n);
	const color = pubkeyColor(n.pubkey);
	// The cell the note was actually posted to - shown so you can see which channel
	// under here it came from (a #9q view surfaces #9qh5 notes, etc).
	//
	// Omitted entirely when there isn't one. An author view carries this person's
	// ordinary posts as well as their location notes, and a post that was never
	// pinned anywhere has no cell to name - a bare "#" would be worse than nothing.
	// The notes sheet proper queries by g tag, so every row there has one and this
	// branch never fires for it.
	const origin = n.geohash ? `<span class="noteGeo">#${escapeHtml(clipText(n.geohash, 12))}</span>` : "";
	const expiry = n.expiresAt
		? `<span class="noteExpiry">${escapeHtml(notesFadesIn(n.expiresAt))}</span>`
		: "";
	// bitchat 2.0 lets a note be flagged urgent (["t","urgent"]) and badges it
	const urgent = n.urgent ? `<span class="noteUrgent">${escapeHtml(t("notes.urgent"))}</span>` : "";
	// NIP-13: a valid commitment of 8+ bits, the bar bitchat 2.0 badges at
	const pow = n.pow >= 8 ? `<span class="notePow">${escapeHtml(t("notes.pow", { n: n.pow }))}</span>` : "";
	const del = n.mine
		? `<button class="noteDelete" data-note-del="${escapeHtml(n.id)}">${escapeHtml(t("notes.delete"))}</button>`
		: "";
	// same safety cap as chat messages: collapse an over-long body behind a
	// more/less toggle (with an absolute ceiling even when expanded) so one giant
	// note can't blow out the list. our composer caps at 500, but notes from other
	// clients carry no such limit.
	// Whatever is drawn below comes out of the text, so a url is never both played
	// and printed (see stripShownMedia).
	//
	// Pictures, video and voice - the same three chat plays, resolved the same way.
	// This used to be pictures only, which had stopped being defensible the moment
	// the notes composer grew video and audio buttons of its own: you could attach a
	// clip to a note and then be shown its raw url, by the same client that had just
	// uploaded it for you.
	// same inline cards as chat: the preview stands where its url was
	const noteCardFor = linkCardResolver(n.id, n.pubkey);
	const noteHints = new Map(n.hints || []);
	const noteQuoteFor = quoteResolver(noteHints);
	// What this note is answering (NIP-10), named above the body. Without this a reply read as a standalone thought, which
	// is how "Yeah okay sure, by that logic though..." ended up looking like somebody
	// talking to themselves in a location channel.
	// Inside a thread the thread IS the context, so there is no parent card - only
	// bitchat's "replying to @x" line on a reply aimed at another reply.
	let replyHtml = "";
	if (!inThread) replyHtml = noteReplyLineHtml(n, noteHints);
	else if (n.replyTo && n.replyTo.id && n.replyTo.id !== ctx.thread) {
		replyHtml = `<div class="noteReplyingTo">&#8618; ${escapeHtml(t("notes.replying_to", { name: replyTargetName(n.replyTo, noteHints) }))}</div>`;
	}
	// OUR OWN REPLIES CARRY THE QUOTE TWICE - once as the e tag this card is drawn
	// from, once as the "> @user: ..." line in the body, so that clients which read no
	// tags still show a reader what is being answered. Printing both puts the same
	// sentence on screen twice, one above the other.
	//
	// Dropped only once the note it answers is in hand, and so there to be read a tap
	// away. While that is loading, or when nobody has it, the quote line in the body is
	// the only record of what was answered, so it stays.
	const parentDrawn = !!(n.replyTo && n.replyTo.id && (inThread || noteById(n.replyTo.id) || typeof quotedNotes.get(n.replyTo.id) === "object"));
	// clips from the text AND from the note's imeta tags, each url once: a client that
	// sends both (Damus puts a video's url in the text and in an imeta tag) gets one
	// player, not two. The text's copy is still what stripShownMedia takes out of the body.
	const { audio: textAudio, video: textVideo } = splitPlayableUrls(n.content);
	const noteVideo = [...new Set([...(n.playable?.video || []), ...textVideo])].slice(0, MAX_IMAGES_PER_MESSAGE);
	const noteAudio = [...new Set([...(n.playable?.audio || []), ...textAudio])].slice(0, MAX_IMAGES_PER_MESSAGE);
	const noteMedia = extractImageUrls(n.content).concat(textVideo, textAudio);
	// ...with the quote line taken off when the card above already says it. Applied to
	// the SOURCE text, not to the rendered html, so the more/less threshold and the
	// rich-tag check below both measure what the reader will actually see.
	const noteText = parentDrawn ? stripReplyQuote(n.content) : String(n.content || "");
	const raw = stripShownMedia(noteText.slice(0, HARD_MAX_MSG_LEN), noteMedia);
	const expanded = expandedNotes.has(n.id);
	const shown = expanded ? raw : clipWithEllipsis(raw, MAX_MSG_LEN);
	// a "&"-formatted note renders from its raw coded text (guarded at ingest);
	// like chat it shows in full and skips the more/less toggle.
	const noteRichText = n.rich && parentDrawn ? stripReplyQuote(n.rich) : n.rich;
	const isRich = noteRichText && noteRichText.length <= HARD_MAX_MSG_LEN && stripFormat(noteRichText) === noteText;
	const toggle = !isRich && raw.length > MAX_MSG_LEN
		? `<span class="toggleMore" data-note-toggle="${escapeHtml(n.id)}">${escapeHtml(t(expanded ? "message.less" : "message.more"))}</span>`
		: "";
	// richBody, not linkify - the same call chat makes, and for the same reason.
	// linkify only knows about urls, so a lightning invoice or a cashu token in a
	// note came out as the 300-character blob it is on the wire, while the identical
	// text in chat became a tap-to-copy chip. A note is a message somebody wrote; a
	// payment in one is the same payment.
	const withCards = (str) => richBody(str, noteCardFor, noteQuoteFor);
	const bodyHtml = isRich
		? renderFormat(stripShownMedia(noteRichText, noteMedia), withCards)
		: withCards(shown);
	// the row is tappable (data-note-id + data-pubkey) to open the action popup -
	// translate/copy/mention/dm/block - just like tapping a chat message.
	return (
		`<div class="noteItem${n.mine ? " mine" : ""}" data-note-id="${escapeHtml(n.id)}" data-pubkey="${escapeHtml(n.pubkey)}">` +
		`<div class="noteMeta">` +
		`<span class="noteAuthor" style="color:${color}">@${escapeHtml(clipText(who, 22))}</span>` +
		origin +
		`<span class="noteTime">${escapeHtml(formatAgo(n.createdAt))}</span>` +
		urgent +
		pow +
		expiry +
		del +
		`</div>` +
		replyHtml +
		`<div class="noteBody">${bodyHtml}${toggle}</div>` +
		// The same three players chat uses, in the same order, each reading a
		// lightweight shim - they only want an id and a list of urls, so there is
		// nothing to reimplement here and nothing that can drift from chat's version.
		// The blur setting and its tap-to-reveal come along for free: they key off
		// that id, and the notes list already has the toggle handler chat does.
		renderImagePreviews({ id: n.id, pubkey: n.pubkey, images: noteImageUrls(n) }) +
		renderVideoPreviews({ id: n.id, pubkey: n.pubkey, video: notePostersFirst(n, noteVideo) }) +
		renderAudioPreviews({ id: n.id, audio: noteAudio }) +
		noteReactionRowHtml(n) +
		(ctx.replies > 0
			? `<button type="button" class="noteThreadBtn" data-note-thread="${escapeHtml(n.id)}">&#8618; ${escapeHtml(t(ctx.replies === 1 ? "notes.replies_one" : "notes.replies_n", { n: ctx.replies }))}</button>`
			: "") +
		renderNoteTranslation(n.id, n.content) +
		`</div>`
	);
}

// --- searching a feed ---------------------------------------------------------------
//
// Two kinds of question, told apart by what is typed:
//
// - #tags and words go to the NETWORK when you press search: a new feed of everybody's
//   notes that match, fetched from the relays (openSearchFeed), not a filter over what
//   this feed happened to load from the people it follows. Nothing is asked while you
//   type - a relay round trip per keystroke would be a query for every half-word.
// - @names narrow the feed that is open, live as you type: "@name" is about somebody
//   already in front of you. It matches the author's name.
//
// Feeds and person pages only - a place's sheet is a handful of notes you can read.
// The box tucks away while you scroll down the list and comes back when you scroll
// up, or reach the top, so it costs no room while you read.
const notesSearch = document.getElementById("notesSearch");
const notesSearchInput = document.getElementById("notesSearchInput");
const notesSearchClear = document.getElementById("notesSearchClear");
let notesQuery = "";
let notesSearchTimer = null;

function notesSearchShown() {
	return !!authorNotesView && !notesThread;
}
function notesSearchActive() {
	return notesSearchShown() && !!notesQuery.trim();
}
function syncNotesSearch() {
	const shown = notesSearchShown();
	notesSearch.hidden = !shown;
	notesSearchClear.hidden = !(notesQuery || notesSearchInput.value);
}
// a network search's feed shows its question in the box, ready to be edited and asked
// again; it is not a filter (notesQuery stays empty), so nothing is hidden by it
function showSearchQuery(query) {
	notesSearchInput.value = query;
	notesSearchClear.hidden = !query;
}
// only @names: the open feed's own filter, live; anything else waits for search
const onlyNames = (q) => String(q || "").trim().split(/\s+/).filter(Boolean).every((w) => w[0] === "@" && w.length > 1);
function resetNotesSearch() {
	clearTimeout(notesSearchTimer);
	notesQuery = "";
	notesSearchInput.value = "";
	notesSearch.classList.remove("tucked");
	notesSearchClear.hidden = true;
}
function setNotesSearch(q) {
	notesQuery = String(q || "");
	if (notesSearchInput.value !== notesQuery) notesSearchInput.value = notesQuery;
	notesSearch.classList.remove("tucked");
	notesList.scrollTop = 0;
	notesAnchor.id = ""; // a new result set starts at its top, not at an old anchor
	renderNotes();
}

const SEARCH_WORD = "[\\p{L}\\p{N}_]";
function noteMatchesSearch(n) {
	const words = notesQuery.toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return true;
	const text = String(n.content || "").toLowerCase();
	const who = String(displayNameForPubkey(n.pubkey) || n.name || "").toLowerCase();
	const tags = (n.raw?.tags || []).filter((x) => x[0] === "t" && x[1]).map((x) => String(x[1]).toLowerCase());
	return words.every((w) => {
		if (w.length > 1 && w[0] === "#") {
			const tag = w.slice(1);
			if (tags.includes(tag)) return true;
			const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			return new RegExp(`(^|[^\\p{L}\\p{N}_])#${esc}(?!${SEARCH_WORD})`, "u").test(text);
		}
		if (w.length > 1 && w[0] === "@") return who.includes(w.slice(1));
		return text.includes(w) || who.includes(w);
	});
}

notesSearchInput.addEventListener("input", () => {
	const value = notesSearchInput.value;
	notesSearchClear.hidden = !value;
	clearTimeout(notesSearchTimer);
	// @names filter as you type; a #tag or a word is a network question, asked on
	// search - but an @filter left over from before must not linger under it
	if (!value.trim() || onlyNames(value)) notesSearchTimer = setTimeout(() => setNotesSearch(value), 140);
	else if (notesQuery) notesSearchTimer = setTimeout(() => setNotesSearch(""), 140);
});
notesSearchInput.addEventListener("keydown", (e) => {
	if (e.key === "Enter") {
		e.preventDefault();
		clearTimeout(notesSearchTimer);
		const value = notesSearchInput.value;
		const { tags, text } = parseSearch(value);
		if (tags.length || text) {
			if (notesQuery) setNotesSearch(""); // the feed being left keeps no filter
			openSearchFeed(value, { replace: !!authorNotesView?.search });
		} else setNotesSearch(value);
		notesSearchInput.blur(); // the keyboard goes, the results stay
	} else if (e.key === "Escape" && notesSearchInput.value) {
		e.stopPropagation();
		setNotesSearch("");
	}
});
notesSearchClear.addEventListener("click", () => {
	// in a search's own feed, clearing the question is leaving it
	if (authorNotesView?.search && navTrail.length) return void navBack();
	setNotesSearch("");
	notesSearchClear.hidden = true;
});

// tuck on the way down, back on the way up. Only a scroll the reader made counts:
// the list also moves itself (new notes arriving, the anchor being restored), and
// that must not make the box blink in and out.
let notesSearchLastTop = 0;
let notesUserScrollAt = 0;
for (const ev of ["wheel", "touchmove", "keydown"]) notesList.addEventListener(ev, () => (notesUserScrollAt = Date.now()), { passive: true });
notesList.addEventListener(
	"scroll",
	() => {
		const top = notesList.scrollTop;
		const d = top - notesSearchLastTop;
		notesSearchLastTop = top;
		if (notesSearch.hidden) return;
		if (top <= 8) return void notesSearch.classList.remove("tucked");
		if (Date.now() - notesUserScrollAt > 500) return;
		if (d > 4 && document.activeElement !== notesSearchInput) notesSearch.classList.add("tucked");
		else if (d < -4) notesSearch.classList.remove("tucked");
	},
	{ passive: true },
);

// Tapping the bare header brings a tucked search box back, so you don't have to scroll
// up to reach it. Only the empty space: the title (opens the map) and the buttons keep
// their own jobs. The user-scroll stamp is cleared so a fling still coasting downward
// does not tuck it straight away again.
notesGate.querySelector(".usersHeader").addEventListener("click", (e) => {
	if (e.target.closest("#notesTitle, .usersExit")) return;
	if (notesSearch.hidden || !notesSearch.classList.contains("tucked")) return;
	notesUserScrollAt = 0;
	notesSearch.classList.remove("tucked");
});

// Something arrived - a name, a quote, a reaction, a page of older posts. Forty of these
// land in the second after a feed opens, and each used to redraw all of it: they are
// gathered, and drawn without disturbing a list that is being scrolled.
const NOTES_SOON_MS = 150;
let notesSoon = 0;
let notesDrawnAt = 0;
function renderNotesSoon() {
	if (notesSoon) return;
	const wait = notesScrollInFlight() ? NOTES_SOON_MS * 3 : NOTES_SOON_MS;
	notesSoon = setTimeout(() => {
		notesSoon = 0;
		if (notesGate.classList.contains("show")) renderNotes(null, { gently: true });
	}, Math.max(16, notesDrawnAt + wait - Date.now()));
}

// Put the rows on screen. While a finger or a flick is moving the list, a gentle drawing
// only touches what is below the screen; the rest waits until it has come to rest. A
// change above the reader moves them, and iOS cannot be corrected mid-flick.
function drawNoteRows(rows, gently) {
	if (gently && notesScrollInFlight()) {
		const bottom = notesList.getBoundingClientRect().bottom;
		let last = notesList.lastElementChild;
		while (last && !(last.dataset.noteId && last.getBoundingClientRect().top < bottom)) last = last.previousElementSibling;
		if (last) patchRows(notesList, rows, { after: last.dataset.noteId });
		whenNotesRest(() => renderNotesSoon());
		return;
	}
	captureNotesAnchor();
	// the browser's own anchoring stands aside, or the two corrections add up
	notesList.style.overflowAnchor = "none";
	patchRows(notesList, rows);
	restoreNotesAnchor();
	notesList.style.overflowAnchor = "";
}

let notesRest = null; // what to do once the list is still
function whenNotesRest(fn) {
	if (notesRest) return void notesRest.add(fn);
	notesRest = new Set([fn]);
	const look = () => {
		if (notesScrollInFlight()) return void setTimeout(look, 60);
		const due = notesRest;
		notesRest = null;
		for (const f of due) f();
	};
	setTimeout(look, 60);
}

function renderNotes(snapshot, { gently = false } = {}) {
	notesDrawnAt = Date.now();
	syncFeedMode(); // the following / explore row: your own feed only
	syncFeedLive();
	syncNotesSearch();
	// [BACK] is decided by WHAT THIS SHEET IS, so it is settled wherever the sheet
	// is drawn rather than at each opener. The openers all call navPush before they
	// replace authorNotesView, so a sync done there reads the view that is on its way
	// out - which is how the logs' suppression followed the reader into the next
	// sheet and hid a button that belonged in it. Above the early return, because an
	// empty list is still a view. Two property writes against a full repaint.
	syncBackButtons();
	// the reply-lookup budget is per repaint, so a list that has just resolved one
	// parent may go and ask for the next few (see MAX_REPLY_LOOKUPS)
	resetReplyLookups();
	// A DIFFERENT sheet starts at the top with no anchor.
	//
	// #notesList is one element reused by every notes view, so its scrollTop survives
	// from whatever was in it last - open a long feed, scroll down, leave, open a short
	// location sheet and you land somewhere arbitrary in it. No opener reset it, and
	// there are seven of them, so the reset lives here where the view can be compared
	// against the one that was drawn before rather than being remembered at each door.
	const viewKey = authorNotesView
		? authorNotesView.own ? `a:own:${authorNotesView.mode || ownFeedMode()}` : `a:${authorNotesView.pubkey || ""}:${(authorNotesView.authors || []).join(",")}:${authorNotesView.cacheAddress || ""}:${authorNotesView.search ? authorNotesView.search.query : ""}`
		: `g:${notesGeo || ""}:${notesThread ? notesThread.rootId : ""}`;
	if (viewKey !== lastNotesViewKey) {
		lastNotesViewKey = viewKey;
		notesAnchor.id = "";
		notesList.scrollTop = 0;
		resetNotesSearch(); // a search belongs to the feed it was typed in
		if (authorNotesView?.search) showSearchQuery(authorNotesView.search.query); // ...and a search's feed shows its own
	}
	// An author view ignores the live client entirely, including its onChange
	// callbacks: the geo client may still be settling from the channel underneath
	// and its snapshot would replace this person's notes with that place's.
	const snap = authorNotesView || snapshot || (notesClient ? notesClient.getState() : { state: "idle", notes: [] });
	// blocking a note author hides their notes too, mirroring the chat feed
	// replies whose note is gone go with it (see noteReplyDead) - and are remembered as
	// gone themselves, so the replies to THEM follow on the next pass
	const heldIds = new Set((snap.notes || []).map((n) => n.id));
	const placeSheet = !authorNotesView;
	const searching = notesSearchActive();
	const notes = (snap.notes || []).filter((n) => {
		if (isBlocked(n.pubkey)) return false;
		if (searching && !noteMatchesSearch(n)) return false;
		if (noteReplyDead(n, { placeSheet, held: heldIds })) {
			// remembered only when its note is KNOWN to have expired: "could not be found"
			// can also be relays that were down a moment, and that should not be forever
			if (noteReplyDead(n)) markNoteGone(n.id);
			return false;
		}
		return true;
	});
	// a person's page: their notes, plus what other people said back (fetched once
	// the page is in - see ensureAuthorInteractions)
	if (authorNotesView) ensureAuthorInteractions(authorNotesView);
	const otherReplies = authorNotesView?.extras ? [...authorNotesView.extras.replies.values()].filter((n) => !heldIds.has(n.id) && !isBlocked(n.pubkey) && !noteReplyDead(n)) : [];
	scheduleNoteZaps((snap.notes || []).concat(otherReplies).filter((n) => !justArrived(n.id)));
	// One thread: its root, then every reply in it oldest first, so it reads down
	// like the conversation it was.
	if (notesThread) {
		const pool = authorNotesView ? notes.concat(otherReplies) : notes;
		const rootId = notesThread.rootId;
		const root = pool.find((n) => n.id === rootId) || fetchedNote(rootId);
		const replies = pool
			.filter((n) => n.id !== rootId && n.replyTo && n.replyTo.root === rootId)
			.sort((a, b) => a.createdAt - b.createdAt);
		// a root this sheet does not hold (an older note, or one from a cell the sheet
		// does not cover) is looked up; this stands in until it is found, or if it is not
		const hint = replies.find((r) => r.replyTo && r.replyTo.relay)?.replyTo.relay || notesThread.relay || "";
		const rows = [];
		if (root) rows.push({ key: rootId, html: noteRowHtml(root) });
		else rows.push({ key: "~root", html: `<div class="noteItem noteRootMissing">` +
				noteReplyHtml({ replyTo: { id: rootId, root: rootId, relay: hint } }, new Map()) +
				`</div>` });
		rows.push({ key: "~count", html: `<div class="usersBarrier notesBarrier">${escapeHtml(t(replies.length === 1 ? "notes.replies_one" : "notes.replies_n", { n: replies.length }))}</div>` });
		for (const r of replies) rows.push({ key: r.id, html: noteRowHtml(r, { thread: rootId }) });
		if (!replies.length) rows.push({ key: "~empty", html: `<div class="notesStatus">${escapeHtml(t("notes.thread_empty"))}</div>` });
		drawNoteRows(rows, gently);
		return;
	}
	if (!notes.length && searching && (snap.notes || []).length) {
		// nothing loaded matches - but older notes may, so the pager stays
		notesList.innerHTML = `<div class="notesStatus">${escapeHtml(t("notes.search_none", { q: notesQuery.trim() }))}</div>` + authorNotesFootHtml();
		return;
	}
	if (!notes.length) {
		// a view may say what its own emptiness means (your feed, when you follow nobody)
		const key = snap.emptyKey
			? snap.emptyKey
			: snap.state === "no_relays" ? "notes.no_relays" : snap.state === "loading" ? "notes.loading" : "notes.empty";
		notesList.innerHTML = `<div class="notesStatus">${escapeHtml(t(key, { tag: snap.hashtag || "", q: snap.search ? snap.search.query : "" }))}</div>`;
		return;
	}
	// drop expand-state for notes no longer present (channel switch, expiry) so the
	// set can't accrue stale ids across visits
	if (expandedNotes.size) {
		const live = new Set(notes.map((n) => n.id));
		for (const id of expandedNotes) if (!live.has(id)) expandedNotes.delete(id);
	}
	// two sections, each newest-first (the client already hands us reverse-chron):
	// notes pinned to THIS exact cell up top, then everything from the surrounding
	// neighborhood (neighbors + deeper-nested + broader-scoped) under a divider.
	// "here" vs "nearby" is a question about a cell, and an author view has no
	// cell - every row is from somewhere else by definition, so it is one list.
	// bitchat 2.0's threads: on a place's sheet a reply lives under its root, which
	// shows how many there are and opens them. A reply whose root this sheet does not
	// hold stays in the list on its own, with the parent card above it as before -
	// hiding it would lose it entirely. An author's page is a person's history, not a
	// place's conversation, so it lists everything as it always did.
	const replyCount = new Map();
	let rows = notes;
	if (authorNotesView) {
		// the page stays the person's whole history, flat; each note just says how
		// many replies it has, and opens them
		const held = new Set(notes.map((n) => n.id));
		for (const n of notes.concat(otherReplies)) {
			const root = n.replyTo && n.replyTo.root;
			if (root && root !== n.id && held.has(root)) replyCount.set(root, (replyCount.get(root) || 0) + 1);
		}
	} else {
		const held = new Set(notes.map((n) => n.id));
		rows = [];
		for (const n of notes) {
			const root = n.replyTo && n.replyTo.root;
			if (root && root !== n.id && held.has(root)) replyCount.set(root, (replyCount.get(root) || 0) + 1);
			else rows.push(n);
		}
	}
	const row = (n) => ({ key: n.id, html: noteRowHtml(n, { replies: replyCount.get(n.id) || 0 }) });
	const local = [];
	const nearby = [];
	for (const n of rows) (authorNotesView || n.geohash === notesGeo ? local : nearby).push(n);
	const drawn = local.map(row);
	if (nearby.length) {
		drawn.push({ key: "~nearby", html: `<div class="usersBarrier notesBarrier">${escapeHtml(t("notes.nearby"))}</div>` });
		drawn.push(...nearby.map(row));
	}
	// The older end of an author view, in the list rather than floating over it. A
	// guild's pager puts its hint under the topbar because it pages UPWARD into
	// content the reader is about to scroll through; this pages downward, so the
	// foot of the list is where the reader is already looking.
	const foot = authorNotesView ? authorNotesFootHtml() : "";
	if (foot) drawn.push({ key: "~foot", html: foot });
	drawNoteRows(drawn, gently);
}

// --- zaps received ------------------------------------------------------------------
//
// What a note was zapped, and what a person has been. Counted only from receipts that
// check out (see zapReceipts.js) - which needs the recipient's lightning service key, so
// a person with no lightning address, or one whose service issues no receipts, simply
// shows none. Asked again now and then while the note is being looked at, as a zap can
// come at any time; the pill appears when there is one.
const noteZaps = new Map(); // note id -> { sats, count }
const noteZapsAsked = new Map(); // note id -> when
const NOTE_ZAPS_AGAIN_MS = 3 * 60_000;
const noteZapsNext = new Map(); // note id -> its author: what the next ask is for
const zapProviders = new Map(); // recipient pubkey -> Promise<their service's key, or "">
let noteZapTimer = null;

// the key a person's zap receipts must be signed with: their lightning address's own
function zapProviderFor(pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	if (!zapProviders.has(pk)) {
		zapProviders.set(
			pk,
			(async () => {
				const profile = profileCache.get(pk) || (await fetchProfile(pk).catch(() => null));
				if (!profile) zapProviders.delete(pk);
				const addr = String(profile?.lud16 || "").trim();
				if (!addr) return "";
				let res = await verifyLightningAddress(addr).catch(() => null);
				if (!res || res.status === "unknown") {
					// often a blip: once more, a little later
					await new Promise((r) => setTimeout(r, 3000));
					res = await verifyLightningAddress(addr, { again: true }).catch(() => null);
				}
				if (!res || res.status === "unknown") zapProviders.delete(pk); // not reached: that is no answer to keep
				return res && res.status === "ok" && res.allowsNostr ? res.nostrPubkey || "" : "";
			})(),
		);
	}
	return zapProviders.get(pk);
}

// sum the receipts that check out, for whichever recipient each is for
// (`onZap`: each as soon as it is known. Everybody's wallet service is asked side by side:
// one after another, a single slow one held up the zaps of the whole page.)
async function tallyZaps(receipts, onZap) {
	const out = await Promise.all(receipts.map(async (ev) => {
		const to = String(ev.tags?.find((t) => t[0] === "p")?.[1] || "").toLowerCase();
		if (!/^[0-9a-f]{64}$/.test(to)) return null;
		const z = parseZapReceipt(ev, await zapProviderFor(to));
		if (z) onZap?.(z);
		return z;
	}));
	return out.filter(Boolean);
}

// The stream whose page this is (?view=map&stream=true): see features/stream-host.js.
const STREAM_HOST = "703e3fcb8c3fb7e107f9b4c98e9c4606c7e81fd74369d56e993d5897b5ccdead"; // Cowboy Coffee: carson@glub.chat
const STREAM_RELAYS = ["wss://relay.zap.stream", "wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://relay.snort.social"];
function listenToStream(on) {
	watchStreamHost({
		host: STREAM_HOST,
		relays: [...STREAM_RELAYS, ...authorNotesRelays()],
		isBlocked,
		profileName: async (pk) => {
			const p = await fetchProfile(pk).catch(() => null);
			return p?.name || p?.display_name || "";
		},
		zapKey: async () => {
			const key = await zapProviderFor(STREAM_HOST);
			if (key) return key;
			zapProviders.delete(STREAM_HOST); // it did not answer just now: ask once more
			clearVerifyCache();
			return zapProviderFor(STREAM_HOST);
		},
		...on,
	});
}

function scheduleNoteZaps(notes) {
	const now = Date.now();
	const due = notes.filter((n) => n && n.id && now - (noteZapsAsked.get(n.id) || 0) > NOTE_ZAPS_AGAIN_MS).slice(0, 100);
	if (!due.length) return;
	for (const n of due) {
		noteZapsAsked.set(n.id, now);
		noteZapsNext.set(n.id, String(n.pubkey || "").toLowerCase());
	}
	// one ask for all that turn up meanwhile: a page is drawn several times as it fills
	noteZapTimer ||= setTimeout(async () => {
		noteZapTimer = null;
		const owner = new Map(noteZapsNext);
		noteZapsNext.clear();
		const receipts = await fetchZapReceipts(noteZapFilters([...owner.keys()]), { relays: authorNotesRelays() });
		tallyZaps(receipts, (z) => {
			if (owner.get(z.noteId) !== z.recipient) return; // a zap of a note is to its author
			const cur = noteZaps.get(z.noteId) || { sats: 0, count: 0, ids: new Set() };
			if (cur.ids.has(z.id)) return;
			cur.ids.add(z.id);
			cur.sats += z.sats;
			cur.count++;
			noteZaps.set(z.noteId, cur);
			renderNotesSoon();
		});
	}, 400);
}

// --- /history @name: one person's everything ----------------------------------------
//
// Chat, the reactions they gave, notes and posts, replies, deletions, side-channel
// events - newest first, a page at a time, from two places merged by id: this
// server's archive (it keeps the chat relays mostly do not - see /api/history), when
// server assist is on, and the relays. "load more" walks further back until neither
// has anything older.
const historyGate = document.getElementById("historyGate");
const historyTitle = document.getElementById("historyTitle");
const historyStatus = document.getElementById("historyStatus");
const historyList = document.getElementById("historyList");
let historyView = null; // { pubkey, items: Map, cursor, apiDone, relayDone, busy }

function openHistory(pubkey) {
	closeUsers();
	historyView = { pubkey, items: new Map(), cursor: 0, apiDone: !apiAvailable, relayDone: false, busy: false };
	const who = displayNameForPubkey(pubkey);
	historyTitle.innerHTML = `${escapeHtml(t("history.title"))} <span class="notesTitleGeo">@${escapeHtml(clipText(who, 20))}#${escapeHtml(pubkey.slice(-4))}</span>`;
	historyList.innerHTML = "";
	historyGate.classList.add("show");
	loadHistoryPage();
}

function closeHistory() {
	historyGate.classList.remove("show");
	historyView = null;
}

async function historyApiPage(pubkey, before) {
	try {
		const qs = new URLSearchParams({ pubkey, limit: String(HISTORY_PAGE) });
		if (before) qs.set("before", String(before));
		const res = await fetch(`${API_BASE}/api/history?${qs}`, { cache: "no-store" });
		if (!res.ok) return null;
		const data = await res.json();
		return Array.isArray(data.events) ? data.events : null;
	} catch {
		return null;
	}
}

async function loadHistoryPage() {
	const hv = historyView;
	if (!hv || hv.busy) return;
	hv.busy = true;
	setHistoryStatus(t("history.loading"));
	const before = hv.cursor;
	const [fromApi, fromRelays] = await Promise.all([
		hv.apiDone ? [] : historyApiPage(hv.pubkey, before),
		hv.relayDone ? [] : fetchAuthorPage(hv.pubkey, { relays: authorNotesRelays(), until: before }),
	]);
	if (historyView !== hv) return;
	hv.busy = false;
	let added = 0;
	const take = (list) => {
		for (const ev of list || []) {
			if (!ev?.id || hv.items.has(ev.id) || String(ev.pubkey).toLowerCase() !== hv.pubkey) continue;
			hv.items.set(ev.id, ev);
			added++;
		}
	};
	take(fromApi);
	take(fromRelays);
	// a source that came back short has nothing older left
	if (!hv.apiDone && (fromApi === null || fromApi.length < HISTORY_PAGE)) hv.apiDone = true;
	if (!hv.relayDone && fromRelays.length < 20) hv.relayDone = true;
	const oldest = Math.min(...[...(fromApi || []), ...fromRelays].map((e) => Number(e.created_at) || Infinity));
	if (Number.isFinite(oldest)) hv.cursor = oldest;
	if (!added) hv.apiDone = hv.relayDone = true;
	renderHistory();
}

function setHistoryStatus(text) {
	historyStatus.textContent = text || "";
}

function renderHistory() {
	const hv = historyView;
	if (!hv) return;
	const items = [...hv.items.values()].sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1));
	let day = "";
	let html = "";
	for (const ev of items) {
		const at = new Date(ev.created_at * 1000);
		const d = at.toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" });
		if (d !== day) {
			day = d;
			html += `<div class="historyDay">${escapeHtml(d)}</div>`;
		}
		const it = describeHistory(ev);
		const where = it.where ? ` <span class="historyWhere" data-history-geo="${escapeHtml(it.where)}">${escapeHtml(it.where)}</span>` : "";
		const label = t(`history.kind_${it.kind}`);
		const body =
			it.kind === "reaction" || it.kind === "unreact"
				? ` <span class="historyEmoji">${escapeHtml(it.emoji)}</span>`
				: it.text
					? ` <span class="historyText">${linkify(escapeHtml(clipText(it.text, 2000)))}</span>`
					: "";
		html +=
			`<div class="historyRow"><span class="historyTime">[${escapeHtml(at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }))}]</span>` +
			`${where} <span class="historyKind">${escapeHtml(label)}</span>${body}</div>`;
	}
	const more = !(hv.apiDone && hv.relayDone);
	if (more) html += `<button type="button" class="actionBtn historyMore" data-history-more>${escapeHtml(t("history.more"))}</button>`;
	historyList.innerHTML = html || `<div class="historyDay">${escapeHtml(t("history.empty"))}</div>`;
	setHistoryStatus(
		t(hv.items.size === 1 ? "history.count_one" : "history.count_n", { n: hv.items.size.toLocaleString() }) +
			(apiAvailable ? "" : ` · ${t("history.no_archive")}`),
	);
}

historyList.addEventListener("click", (e) => {
	if (e.target.closest("[data-history-more]")) return void loadHistoryPage();
	const where = e.target.closest("[data-history-geo]")?.getAttribute("data-history-geo") || "";
	const geo = where.replace(/^#/, "");
	// a place in their history is a place you can go: a geohash channel opens
	if (where.startsWith("#") && /^[0-9a-z]{1,12}$/.test(geo)) {
		closeHistory();
		focusChannel(geo);
	}
});
document.getElementById("historyClose").addEventListener("click", closeHistory);
historyGate.addEventListener("click", (e) => {
	if (e.target === historyGate) closeHistory();
});

// look at one note's receipts again (after zapping it): forget what was counted, ask anew
function recheckNoteZaps(noteId) {
	const note = noteById(noteId);
	if (!note) return;
	noteZaps.delete(noteId);
	noteZapsAsked.delete(noteId);
	scheduleNoteZaps([note]);
}

// a profile card's zap line: what the most recent receipts add up to
const PROFILE_ZAP_LIMIT = 500;
async function renderProfileZaps(pubkey) {
	const el = document.getElementById("profileZaps");
	if (!el) return;
	el.hidden = true;
	const pk = String(pubkey || "").toLowerCase();
	if (!(await zapProviderFor(pk))) return; // nobody's receipts can be believed for them
	const receipts = await fetchZapReceipts([{ kinds: [ZAP_RECEIPT_KIND], "#p": [pk], limit: PROFILE_ZAP_LIMIT }], { relays: authorNotesRelays() });
	const zaps = (await tallyZaps(receipts)).filter((z) => z.recipient === pk);
	if (openProfilePubkey !== pubkey || !zaps.length) return;
	const sats = zaps.reduce((a, z) => a + z.sats, 0);
	el.textContent = `\u26A1\uFE0E ${t(zaps.length === 1 ? "profile.zaps_one" : "profile.zaps_n", { amount: compactSats(sats), n: zaps.length })}`;
	el.title = t("profile.zaps_title", { amount: sats.toLocaleString(), n: zaps.length });
	el.hidden = false;
}

// --- keeping your place in the notes list ------------------------------------------
//
// The same problem the terminal solves (see captureScrollAnchor), with one difference
// that changes the solution: this list is rebuilt by replacing innerHTML, so every row
// the browser could have anchored to is destroyed. Native overflow-anchor cannot help
// across that - there is no node left to hold onto - which is why the anchor here is a
// note ID rather than an element reference. An id survives the rebuild; a node does
// not.
//
// Two things move a reader who is not touching anything:
//   * a picture finishing, which is taller or shorter than the box reserved for it
//   * a repaint - a new note arriving, a quote resolving, a name landing - which
//     rebuilds the whole list under them
// Both are corrected the same way: note which row is at the top of the view and how
// far into it we are, then put that row back where it was.
const notesAnchor = { id: "", offset: 0 };
let lastNotesViewKey = ""; // which sheet the list is currently showing; see renderNotes
let notesLastScrollAt = 0;
const NOTES_SETTLE_MS = 220; // long enough that a busy moment is not taken for the end of a flick
let notesTouch = 0; // when a finger went down, while it is
const notesScrollInFlight = () => (notesTouch && Date.now() - notesTouch < 10_000) || Date.now() - notesLastScrollAt < NOTES_SETTLE_MS;

// The topmost row still touching the view, and how far above the fold it starts.
//
// Nothing is anchored at the very top: notes are newest-first, so a note arriving is
// prepended, and a reader sitting at the top wants to SEE it rather than be held
// against it. That is the same call the terminal makes at the bottom, pointing the
// other way because the list runs the other way.
function captureNotesAnchor() {
	if (notesList.scrollTop <= 4) {
		notesAnchor.id = "";
		return;
	}
	const viewTop = notesList.getBoundingClientRect().top;
	// the rows are in order down the page, so the first one still showing is found by halves
	const rows = notesList.children;
	let lo = 0;
	let hi = rows.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (rows[mid].getBoundingClientRect().bottom > viewTop) hi = mid;
		else lo = mid + 1;
	}
	while (rows[lo] && !rows[lo].dataset.noteId) lo++;
	notesAnchor.id = rows[lo]?.dataset.noteId || "";
	if (rows[lo]) notesAnchor.offset = rows[lo].getBoundingClientRect().top - viewTop;
}

function restoreNotesAnchor() {
	// Never write scrollTop mid-gesture. On iOS the scroller is running off the main
	// thread and an assignment yanks it back, which reads as the app locking up - the
	// terminal learned this the same way.
	if (!notesAnchor.id || notesScrollInFlight()) return;
	const el = notesList.querySelector(`[data-note-id="${cssEscape(notesAnchor.id)}"]`);
	// the row we were holding is gone (paged out, deleted, filtered). Guessing where
	// the reader "should" be would be worse than leaving them alone.
	if (!el) return;
	const drift = el.getBoundingClientRect().top - notesList.getBoundingClientRect().top - notesAnchor.offset;
	// sub-pixel churn is not worth a write, for the reason above
	if (Math.abs(drift) < 1) return;
	notesList.scrollTop += drift;
}

function authorNotesFootHtml() {
	if (authorNotesView.paging) return `<div class="notesStatus notesFoot">${escapeHtml(t("notes.older_loading"))}</div>`;
	// Said only once we have actually run out, never guessed from a short page - and
	// only when there is enough here to have scrolled through. Announcing "that's all
	// of them" under three notes is noise about something nobody was wondering.
	if (authorNotesView.done && authorNotesView.notes.length >= AUTHOR_NOTES_PAGE)
		return `<div class="usersBarrier notesBarrier">${escapeHtml(t("notes.older_end"))}</div>`;
	return "";
}

// find a note by id in the current snapshot (for the action popup + translate)
function noteById(id) {
	const snap = authorNotesView || (notesClient ? notesClient.getState() : null);
	const hit = snap ? (snap.notes || []).find((n) => n.id === id) : null;
	// on a person's page, the replies other people left are notes too - and in a thread,
	// its first note is, wherever it had to be fetched from
	return hit || authorNotesView?.extras?.replies.get(id) || (notesThread?.rootId === id ? fetchedNote(id) : null);
}

// A note this sheet does not hold - from another cell, or too old for it - once it has
// been looked up by id. Drawn as a note like any other, it can be swiped, tapped and
// answered like one, which the card that used to stand for it could not.
function fetchedNote(id) {
	const note = quotedNotes.get(id);
	return note && typeof note === "object" && !isBlocked(note.pubkey) && !goneNotes.has(id) ? note : null;
}

// tapping a note opens the same action popup as a chat message, scoped to notes
// (translate/copy/mention/dm/block). bails on the delete button + links so those
// keep their own behavior, and on a text selection.
function openNoteActionPopup(note, section = "msg") {
	const pubkey = note.pubkey;
	// the same answer the row is captioned with - a popup naming the author
	// differently from the line you tapped to open it is its own small lie
	const name = noteAuthorName(note);
	const noteContent = note.content || "";
	// Unlike chat, a note's rich tag is guarded where it is RENDERED rather than
	// where it arrives, so `note.rich` can still be junk here - the same check is
	// applied before it travels any further.
	const noteRich =
		note.rich && note.rich.length <= HARD_MAX_MSG_LEN && stripFormat(note.rich) === noteContent ? note.rich : "";
	actionContext = {
		pubkey,
		name,
		geo: note.geohash || "",
		content: noteContent,
		rich: noteRich,
		entryId: null,
		noteId: note.id,
		raw: note.raw || null, // absent on a note restored from the local cache; see notes.js
		relay: note.relay || "", // ...and likewise the relay it was read from
	};
	// notes carry no PoW, but may carry a client tag - show it like chat does
	const clientBadge = note.client
		? ` <span class="clientBadge">${escapeHtml(t("actions.client_badge", { name: clipText(note.client, 24) }))}</span>`
		: "";
	// the handle on the left, the client label pinned to the right (see .actionTitle)
	actionTitle.innerHTML = `<span class="actionWho">${handleHtml(name, pubkey)}</span>` + clientBadge;
	redrawActionRelayRow();
	actionPreview.textContent = note.content || "";
	actionPreview.hidden = !note.content;
	const isSelf = pubkey.toLowerCase() === identity.pk.toLowerCase();
	// notes action set: translate, copy, save, view profile, block - and reply.
	// hug/slap/mention stay chat-channel concepts that don't map to a note, and
	// messaging somebody is a thing you do to a PERSON - it lives on their card.
	actionBlock.hidden = isSelf;
	// Neither whitelist belongs on a note, and both are hidden EXPLICITLY because this
	// popup has no blanket reset - every branch sets what it needs, so anything a
	// previous branch left visible simply stays visible. Opening a note straight after
	// tapping a message in the global feed was showing that message's whitelist button
	// over the note.
	actionWhitelist.hidden = true;
	actionWhitelistAdmin.hidden = true;
	// Replying to your own note is allowed, and deliberately: a thread of your own is
	// how a note gets a correction or a follow-up that stays attached to it.
	actionReply.hidden = false; // on somebody's page too: the thread view brings its own composer
	actionHug.hidden = true;
	actionSlap.hidden = true;
	// a note saves like a chat message does. Set explicitly rather than left alone:
	// these are shared elements, and inheriting them from whichever popup opened last
	// meant a note could offer to save the previous message's pictures.
	actionContext.media = [...new Set([...noteImageUrls(note), ...(note.playable?.video || []), ...extractVideoUrls(note.content || "")])];
	actionContext.videos = note.playable?.video || []; // an imeta video need not end in .mp4
	// hidden rather than dead when cards are switched off: openProfileCard would
	// simply return, and a button that does nothing is worse than no button
	actionProfile.hidden = !profilesActive();
	syncJsonAction();
	syncRebroadcastAction();
	actionSaveMedia.hidden = !actionContext.media.length && !actionContext.content.trim();
	// copy, beside save. Set here rather than inherited: these buttons are shared, and
	// a note opened after a global-feed popup (which hides copy) used to come up without
	// one - on a person's feed, where nothing had shown it since, it never appeared.
	actionCopy.hidden = !actionContext.content.trim();
	// A note in the channel sheet wears reactions now - NIP-25 kind 7s tagged with its
	// place, which is what bitchat 2.0 sends and reads. An author's page does not
	// subscribe to them, so it still draws no pills and offers no button.
	actionReact.hidden = !noteReactions();
	actionDelete.hidden = true; // withdrawal is a guild action; notes have their own
	actionHide.hidden = true; // the censor works on chat entries; a note isn't one
	actionEdit.hidden = true; // ...and a note is not a message of yours to rewrite
	// join the note's origin channel - the whole point of the sheet is to read a
	// place's notes, so jumping into its live chat is a natural next step
	const originGeo = (note.geohash || "").toLowerCase();
	// ...unless that is where you already are: the button would only do what [EXIT]
	// already does
	actionJoinGeo.hidden = !/^[0-9a-z]{1,12}$/.test(originGeo) || (!focusedGuild && focusedGeo === originGeo);
	if (!actionJoinGeo.hidden) actionJoinGeo.textContent = t("actions.join", { geo: originGeo });
	// ...and hand that place to the device's own maps app. A note with no g tag has
	// nowhere to go, and one whose tag is not a geohash - "a", "i", "l" and "o" are
	// not in the alphabet, so a plausible-looking tag can decode to nothing - has
	// nowhere either. navigationFor answers null for both, and the button is simply
	// absent rather than present and dead.
	const nav = navigationFor(originGeo, navigator.userAgent || "");
	actionContext.navUrl = nav ? nav.url : "";
	actionNavigate.hidden = !nav;
	actionTranslate.hidden = !translateAvailable() || !note.content.trim();
	const tr = noteTranslations.get(note.id);
	setTranslateAction(tr && tr.text);
	syncZapAction(pubkey, isSelf);
	startActionParts(section, { ts: note.createdAt }, noteContent);
	actionGate.classList.add("show");
}

// translate a tapped note (on-device), storing the result in noteTranslations
// and repainting the list. mirrors translateTapped for chat.
async function translateTappedNote(ctx = actionContext) {
	closeActionPopup();
	if (!ctx || !ctx.noteId) return;
	const id = ctx.noteId;
	const existing = noteTranslations.get(id);
	if (existing && existing.text) {
		noteTranslations.delete(id); // toggle off
		renderNotes();
		return;
	}
	const state = { translating: true };
	noteTranslations.set(id, state);
	renderNotes();
	const out = await translateText(ctx.content, {
		onProgress: (pct) => {
			state.pct = pct;
			renderNotesSoon();
		},
	});
	if (out.ok) noteTranslations.set(id, { text: out.text, detected: out.detected });
	else {
		noteTranslations.delete(id);
		translateFailNotice(out.status);
	}
	renderNotes();
	return out.status;
}

function updateNotesPostBtn() {
	notesPost.disabled = notesPostBusy || (!notesInput.value.trim() && !pendingNoteMedia.length);
}

let notesPostBusy = false; // a note is being mined and signed; see sealNote in notes.js

async function submitNote() {
	const content = notesInput.value.trim();
	// a photo with nothing typed under it is a note: bitchat shows those too
	if ((!content && !pendingNoteMedia.length) || notesUploadBusy || notesPostBusy) return;
	if (!notesClient && !(authorNotesView && notesThread)) return;
	if (NSEC_RE.test(content)) {
		appendSystem(t("system.nsec_blocked"));
		return;
	}
	let expiresInSecs = Number(notesExpiry.value) || 0;
	// Inside a thread, everything typed is a reply - to the note picked with "reply",
	// or else to the thread's root. A real NIP-10 reply, the way bitchat 2.0 sends one:
	// the thread lives in the tags (root, reply, the author's p) and the text is only
	// what was written. No "> @user: quote" line - that is chat's reply form, and
	// chat still uses it; a note reply is drawn inside its thread instead.
	let replyTo = null;
	let cell = "";
	if (notesThread) {
		const root = noteById(notesThread.rootId);
		const target = pendingNoteReply || { id: notesThread.rootId, pubkey: root?.pubkey || notesThread.rootPubkey };
		replyTo = { id: target.id, root: notesThread.rootId, relay: notesThread.relay || "", pubkey: target.pubkey };
		// the root's own place, so the reply sits where the thread does
		cell = notesThread.geo || "";
		// A REPLY DIES WITH ITS NOTE. If the note answered - or the thread's root - carries
		// a NIP-40 expiry, the reply carries the earliest of them (or the reader's own
		// choice, if that is sooner): when the conversation goes, so does what was said in
		// it. Already past it, there is nothing left to answer.
		const nowSec = Math.floor(Date.now() / 1000);
		const deadlines = [noteById(target.id)?.expiresAt, root?.expiresAt].filter((x) => Number(x) > 0);
		if (deadlines.length) {
			const until = Math.min(...deadlines);
			if (until <= nowSec + 5) {
				setNotesUploadHint(t("notes.reply_expired"), true); // the sheet's own notice line
				return;
			}
			expiresInSecs = expiresInSecs ? Math.min(expiresInSecs, until - nowSec) : until - nowSec;
		}
	}
	notesPostBusy = true;
	notesPost.disabled = true;
	let res = null;
	try {
		res = authorNotesView && notesThread
			? await postAuthorReply({ content, media: pendingNoteMedia.slice(), replyTo, cell, expiresInSecs })
			: await notesClient.post({
			media: pendingNoteMedia.slice(),
			content,
			name,
			expiresInSecs,
			client: outgoingClient(),
			replyTo,
			cell,
		});
	} catch {}
	notesPostBusy = false;
	if (!res || !res.ok) {
		updateNotesPostBtn();
		return;
	}
	cancelNoteReply();
	clearPendingNoteMedia();
	notesInput.value = "";
	autoGrowComposer(notesInput); // a posted note leaves the box at one row again
	updateNotesPostBtn();
}

// --- geotagged post ---------------------------------------------------------
// A note whose channel and timestamp both come out of the photo rather than out of
// the app: the exif GPS gives the cell, DateTimeOriginal gives the moment.
//
// The governing rule, and the reason for most of the code below: if the picture
// doesn't say, we don't guess. A photo with no coordinates is refused rather than
// posted to whatever channel happened to be open, and one with no capture time is
// refused rather than stamped "now" - either fallback would produce a geotagged
// post that is quietly a lie, which is worse than no post at all.

const GEOTAG_SCOPES = [8, 6, 5, 4]; // the note ladder; 8 is as fine as it goes
let geotagState = null; // { file, lat, lon, takenAt, scope, url }
let geotagBusy = false;

function setGeotagHint(text, isError) {
	geotagHint.textContent = text || "";
	geotagHint.classList.toggle("error", !!isError);
	// :empty is what collapses the strip, and a text node of "" still counts as
	// content to some engines - so clear it outright rather than blanking it
	if (!text) geotagHint.textContent = "";
}

function resetGeotag() {
	geotagState = null;
	geotagPreview.hidden = true;
	if (geotagPreview.src) URL.revokeObjectURL(geotagPreview.src);
	geotagPreview.removeAttribute("src");
	geotagFacts.hidden = true;
	geotagFacts.textContent = "";
	geotagScopes.hidden = true;
	// blank the labels too, not just the container. Hiding alone left the PREVIOUS
	// photo's cells sitting in the dom, one css regression away from being shown
	// as if they described the picture you are about to post.
	for (const btn of geotagScopes.querySelectorAll(".gsLabel")) btn.textContent = "";
	for (const btn of geotagScopes.querySelectorAll("[data-geotag-scope]")) btn.classList.remove("on");
	geotagStatus.hidden = false;
	geotagStatus.textContent = t("geotag.pick");
	geotagInput.value = "";
	autoGrowComposer(geotagInput); // emptying in code fires no input event
	geotagPost.disabled = true;
	setGeotagHint("");
}

function openGeotag() {
	resetGeotag();
	closeNotes();
	geotagGate.classList.add("show");
}

function closeGeotag() {
	geotagGate.classList.remove("show");
	resetGeotag();
}

// The zone the photo was taken in, so a wall-clock exif time becomes a real
// instant. Derived from the photo's OWN coordinates - the same tz-lookup the globe
// clock uses - rather than from the reader's device, which may be a continent away
// from where the picture was taken.
async function zoneOffsetAt(lat, lon, whenMs) {
	await loadTzLookup();
	if (!tzLookup) return null;
	let zone = null;
	try {
		zone = tzLookup(lat, lon);
	} catch {
		return null;
	}
	if (!zone) return null;
	try {
		// Intl gives the offset as a formatted name ("GMT+2"), so read it back rather
		// than trying to compute it - this is the only way to get DST right for a date
		// in the past, which is exactly what an old photo is.
		const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
			.formatToParts(new Date(whenMs))
			.find((p) => p.type === "timeZoneName");
		return parseUtcOffset(String(parts?.value || "").replace(/^GMT/, "")) ?? 0;
	} catch {
		return null;
	}
}

function renderGeotagScopes() {
	for (const btn of geotagScopes.querySelectorAll("[data-geotag-scope]")) {
		const len = Number(btn.dataset.geotagScope);
		const cell = encodeGeohash(geotagState.lat, geotagState.lon, len);
		const span = formatDistance(geohashCell("0".repeat(len)).spanKm);
		btn.querySelector(".gsLabel").textContent = `#${cell}, ${t(NOTE_SCOPE_KEYS[len])}, ${span}`;
		btn.classList.toggle("on", len === geotagState.scope);
	}
}

async function readGeotagPhoto(file) {
	if (!file || geotagBusy) return;
	resetGeotag();
	if (!file.type.startsWith("image/")) {
		setGeotagHint(t("geotag.not_image"), true);
		return;
	}
	if (file.size > UPLOAD_MAX_BYTES) {
		setGeotagHint(t("notes.too_large", { max: UPLOAD_MAX_MB }), true);
		return;
	}
	geotagStatus.textContent = t("geotag.reading");
	let exif;
	try {
		exif = readExif(new Uint8Array(await file.arrayBuffer()));
	} catch {
		exif = null;
	}
	// The refusal the whole feature is built around. Both facts are required: a
	// coordinate with no time, or a time with no coordinate, is not a geotagged post.
	if (!exif || exif.lat === null || !exif.taken) {
		geotagStatus.textContent = t("geotag.no_data");
		setGeotagHint(t("geotag.rejected"), true);
		return;
	}

	const roughMs = Date.UTC(exif.taken.y, exif.taken.mo - 1, exif.taken.d, exif.taken.h, exif.taken.mi, exif.taken.s);
	const zone = Number.isFinite(exif.offsetMinutes) ? null : await zoneOffsetAt(exif.lat, exif.lon, roughMs);
	const takenAt = exifTimestamp(exif.taken, exif.offsetMinutes, zone);
	if (!takenAt) {
		geotagStatus.textContent = t("geotag.no_data");
		setGeotagHint(t("geotag.rejected"), true);
		return;
	}

	geotagState = { file, lat: exif.lat, lon: exif.lon, takenAt, scope: 8, url: "" };
	geotagStatus.hidden = true;
	geotagPreview.src = URL.createObjectURL(file);
	geotagPreview.hidden = false;
	const when = new Date(takenAt * 1000);
	geotagFacts.textContent =
		`${t("geotag.where")}: ${exif.lat.toFixed(5)}, ${exif.lon.toFixed(5)}\n` +
		`${t("geotag.when")}: ${when.toISOString().replace("T", " ").slice(0, 19)} UTC` +
		(Number.isFinite(exif.offsetMinutes) ? `, ${t("geotag.from_photo")}` : `, ${t("geotag.from_place")}`);
	geotagFacts.hidden = false;
	renderGeotagScopes();
	geotagScopes.hidden = false;
	geotagPost.disabled = false;
	setGeotagHint("");
}

async function submitGeotag() {
	if (!geotagState || geotagBusy) return;
	// A geotag post belongs to a cell nobody is necessarily looking at, so the
	// notes client may never have been created - this window can be reached without
	// opening a channel's notes at all. Build it on demand rather than refusing.
	const client = ensureNotesClient();
	if (!client) return;
	const body = geotagInput.value.trim();
	if (NSEC_RE.test(body)) {
		appendSystem(t("system.nsec_blocked"));
		return;
	}
	geotagBusy = true;
	geotagPost.disabled = true;
	geotagPick.disabled = true;
	try {
		// the picture is the post, so it has to be hosted before the note exists -
		// notes outlive the api's ephemeral media store, same as any other note image
		if (!geotagState.url) {
			setGeotagHint(t("notes.uploading"));
			let photo;
			try {
				photo = await uploadNotePhoto(geotagState.file);
			} catch (err) {
				// caught HERE rather than in the outer handler: that one reports the
				// POST as having failed, and a picture that never uploaded is a
				// different problem with a different fix
				console.error("[media] geotag image upload failed:", err);
				setGeotagHint(uploadFailText("notes.upload_failed", err), true);
				return;
			}
			geotagState.url = photo.url;
			geotagState.photo = photo;
		}
		const cell = encodeGeohash(geotagState.lat, geotagState.lon, geotagState.scope);
		// the photo as an imeta tag (see uploadNotePhoto); only when no hash could be
		// had does its url go in the text the old way
		const asTag = !!geotagState.photo?.sha256;
		const content = asTag ? body : [body, geotagState.url].filter(Boolean).join("\n\n");
		const res = await client.postTo({
			media: asTag ? [geotagState.photo] : [],
			content,
			geohash: cell,
			name,
			expiresInSecs: 0, // a dated photo is a record; expiring it defeats the point
			client: outgoingClient(),
			createdAt: geotagState.takenAt,
			// the chat pool: connected already, and any relay will take a note
			publish: (ev) => pool.broadcast(ev),
			// ...and where the outbox keeps sending it until relays confirm it
			relays: [...geoRelaysFor(cell).slice(0, 8), ...authorNotesRelays()].filter((u) => !isRelayBlocked(u)),
		});
		if (!res.ok) {
			// no relay took it and assist is off: nothing is out there, so say so
			setGeotagHint(t("geotag.no_relays"), true);
			return;
		}
		closeGeotag();
		// the note is in a cell the reader isn't looking at, so say where it went -
		// with the cell as a tappable chip so they can go and see it
		appendSystemRich(t("geotag.posted", { geo: `#${cell}` }));
	} catch {
		setGeotagHint(t("geotag.failed"), true);
	} finally {
		geotagBusy = false;
		geotagPick.disabled = false;
		geotagPost.disabled = !geotagState;
	}
}

geotagClose.addEventListener("click", closeGeotag);
geotagInput.addEventListener("input", () => autoGrowComposer(geotagInput));
geotagPick.addEventListener("click", () => {
	if (!geotagBusy) geotagFile.click();
});
geotagFile.addEventListener("change", () => {
	const f = geotagFile.files && geotagFile.files[0];
	geotagFile.value = ""; // let the same file be re-picked after a rejection
	readGeotagPhoto(f);
});
geotagScopes.addEventListener("click", (e) => {
	const btn = e.target.closest("[data-geotag-scope]");
	if (!btn || !geotagState) return;
	geotagState.scope = Number(btn.dataset.geotagScope);
	renderGeotagScopes();
});
geotagPost.addEventListener("click", submitGeotag);

// --- note image attach (the upload host) ----------------------------------------
// notes can persist forever, so their media needs a permanent host - the api's
// media store is temporary. Uploads go straight from the browser to the upload host
// (NIP-96 + NIP-98, signed with the local identity key; no api key, no server
// hop, works with assist on or off) and the returned url is appended to the
// note text, where it renders through the existing image-preview path.

let notesUploadBusy = false;
let notesHintTimer = null;

function setNotesUploadHint(text, isError) {
	clearTimeout(notesHintTimer);
	notesUploadHint.textContent = text || "";
	notesUploadHint.classList.toggle("error", !!isError);
	if (isError) {
		notesHintTimer = setTimeout(() => {
			notesUploadHint.textContent = "";
			notesUploadHint.classList.remove("error");
		}, 5000);
	}
}

// One attachment path for all three kinds. A note is a piece of TEXT that happens to
// carry a url, so whatever is attached ends the same way: uploaded, and its url tacked
// onto whatever is typed. `kind` only decides what is accepted and what is said while
// it happens.
async function attachNoteMedia(file, kind = "image") {
	if (!file || notesUploadBusy) return;
	if (kind === "audio") file = asAudioFile(file);
	if (!file || !file.type.startsWith(kind + "/")) return;
	if (file.size > UPLOAD_MAX_BYTES) {
		setNotesUploadHint(t("notes.too_large", { max: UPLOAD_MAX_MB }), true);
		return;
	}
	notesUploadBusy = true;
	notesAttach.disabled = true;
	setNotesUploadHint(t("notes.uploading"));
	// same caveat as the chat video path: there is no canvas trick for a video, so
	// it goes up as the camera wrote it - metadata included. Said once, here, where
	// the choice is being made.
	// Neither a video nor an audio file can be cleaned in a browser - see uploadAudio
	// for what an audio container carries. An image can: it goes through a canvas on
	// the way in and nothing survives the re-encode.
	if (kind === "video") appendSystem(t("system.video_metadata"), SYSTEM_TTL_LONG_MS);
	else if (kind === "audio") appendSystem(t("system.audio_metadata"), SYSTEM_TTL_LONG_MS);
	try {
		// A photo is the one kind that no longer goes into the text: it is attached as
		// an imeta tag, bitchat 2.0's convention, and shown in the strip above the box.
		// Video and audio keep the old way - bitchat shows neither, so there is nobody
		// a tag would serve, and every client already plays a url in the text.
		if (kind === "image") {
			if (pendingNoteMedia.length >= NOTE_MEDIA_MAX) {
				setNotesUploadHint(t("notes.photos_max", { n: NOTE_MEDIA_MAX }), true);
			} else {
				const photo = await uploadNotePhoto(file);
				if (photo.sha256) {
					pendingNoteMedia.push(photo);
					renderNotesMediaStrip();
				} else {
					// no hash means no imeta tag bitchat would accept: fall back to the
					// url in the text, which every client can still show
					const cur = notesInput.value.replace(/\s+$/, "");
					notesInput.value = cur ? `${cur} ${photo.url}` : photo.url;
				}
				updateNotesPostBtn();
				setNotesUploadHint("");
			}
			return;
		}
		const { url } = await uploadToBlossom(file, identity);
		// append the hosted url to whatever's typed; it ships inside the note text
		const cur = notesInput.value.replace(/\s+$/, "");
		notesInput.value = cur ? `${cur} ${url}` : url;
		updateNotesPostBtn();
		setNotesUploadHint("");
	} catch (err) {
		console.error("[media] note attachment upload failed:", err);
		setNotesUploadHint(uploadFailText("notes.upload_failed", err), true);
	} finally {
		notesUploadBusy = false;
		notesAttach.disabled = false;
	}
}

// --- note photos as imeta ----------------------------------------------------------
//
// Moving forward every photo on a location note goes out the way bitchat 2.0 sends
// one: hosted, then described by a NIP-92 imeta tag (url, type, sha256, size, size in
// pixels) while the note's text stays only what was typed. Older notes with the url
// in the text still render from the text - the reader handles both.
//
// bitchat downloads the picture and compares its sha256 to the tag before showing
// it, so the hash has to describe the bytes the host actually serves. Blossom is
// content-addressed - it serves exactly what it was given - and blossom.primal.net is
// bitchat's own default. It is also the only upload host now (see blossom.js).
let pendingNoteMedia = []; // [{ url, mime, sha256, size, dim, preview }]

async function uploadNotePhoto(file) {
	// metadata off first, as for every image this client sends: the place is in the
	// note's g tag already, and the camera's own GPS has no business riding along
	const blob = await cleanEncodeImage(file);
	let dim = "";
	try {
		const bmp = await createImageBitmap(blob);
		dim = `${bmp.width}x${bmp.height}`;
		bmp.close();
	} catch {}
	const mime = String(blob.type || file.type || "image/jpeg").split(";")[0];
	let preview = "";
	try {
		preview = URL.createObjectURL(blob);
	} catch {}
	// no fallback host: a failure is reported, not quietly sent somewhere else
	const up = await uploadToBlossom(namedUploadFile(blob, file), identity);
	return { url: up.url, mime, sha256: up.sha256, size: up.size, dim, preview };
}

function renderNotesMediaStrip() {
	notesMediaStrip.hidden = !pendingNoteMedia.length;
	notesMediaStrip.innerHTML = pendingNoteMedia
		.map(
			(m, i) =>
				`<span class="notesMediaThumb"><img src="${escapeHtml(m.preview || m.url)}" alt="" />` +
				`<button type="button" class="notesMediaRemove" data-notes-media-remove="${i}" aria-label="${escapeHtml(t("notes.photo_remove"))}">&#10005;</button></span>`,
		)
		.join("");
}

function clearPendingNoteMedia() {
	for (const m of pendingNoteMedia) {
		try {
			if (m.preview) URL.revokeObjectURL(m.preview);
		} catch {}
	}
	pendingNoteMedia = [];
	renderNotesMediaStrip();
}

notesMediaStrip.addEventListener("click", (e) => {
	const btn = e.target.closest("[data-notes-media-remove]");
	if (!btn) return;
	const [gone] = pendingNoteMedia.splice(Number(btn.dataset.notesMediaRemove), 1);
	try {
		if (gone?.preview) URL.revokeObjectURL(gone.preview);
	} catch {}
	renderNotesMediaStrip();
	updateNotesPostBtn();
});

// after a successful publish, drop our cached self-profile so the app re-pulls
// the fresh kind-0 (avatar/name reflect without a reload) - only meaningful when
// profiles are active (the api supplies avatars).
function bustSelfProfile() {
	const pk = identity.pk;
	profileCache.delete(pk);
	profileFetchedAt.delete(pk);
	if (profilesActive()) {
		fetchProfile(pk);
		repaintProfile(pk);
	}
}

function acceptDmRequest(pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	const conv = conversations.get(pk);
	if (!conv || !isRequest(conv)) return;
	acceptedDms.add(pk);
	saveAcceptedDms();
	// they are a correspondent now, so their unread counts on the pill like anyone
	// else's - which is the whole point of having accepted them
	updateDmPill();
	renderDmList();
}
let activeDmPubkey = null; // pubkey of the open thread, or null

// --- local DM history --------------------------------------------------------
// conversations persist to localStorage so a reload restores BOTH sides of a
// thread. relays only ever replay gift wraps addressed to us - our own sent
// wraps are addressed to the recipient (under throwaway keys), so without this
// your half of every conversation would vanish on reload. replayed wraps dedup
// against the restored messages by id, and restored unread counts carry over,
// so reloading is seamless instead of "everything is new and half is missing".
// the store is owned by the current identity; a different key starts fresh.
const STORAGE_DMS_KEY = "glub_dms";
const DMS_MAX_CONVOS = 30; // most-recent conversations kept
const DMS_MAX_MSGS = 200; // most-recent messages kept per conversation

let saveDmsTimer = null;

function scheduleSaveDms() {
	if (saveDmsTimer) return;
	saveDmsTimer = setTimeout(() => {
		saveDmsTimer = null;
		saveDmHistory();
	}, 400); // batch bursts (backlog replay, rapid exchanges) into one write
}

function saveDmHistory() {
	try {
		const convos = [...conversations.values()]
			.filter((c) => c.messages.length && !isEphemeralDm(c.pubkey))
			.sort((a, b) => lastTs(b) - lastTs(a))
			.slice(0, DMS_MAX_CONVOS)
			.map((c) => ({
				pubkey: c.pubkey,
				name: c.name,
				unread: c.unread,
				announced: c.announced || 0, // how much of a request's unread has raised the pill
				readSent: [...c.readSent], // receipts already sent - don't re-send after reload
				messages: c.messages.slice(-DMS_MAX_MSGS),
			}));
		localStorage.setItem(STORAGE_DMS_KEY, JSON.stringify({ owner: identity.pk.toLowerCase(), convos }));
	} catch {
		// quota/serialization trouble - history just won't survive this reload
	}
}

function loadDmHistory() {
	let stored;
	try {
		stored = JSON.parse(localStorage.getItem(STORAGE_DMS_KEY) || "null");
	} catch {
		return;
	}
	if (!stored || stored.owner !== identity.pk.toLowerCase() || !Array.isArray(stored.convos)) return;
	for (const c of stored.convos) {
		if (!c || typeof c.pubkey !== "string" || !Array.isArray(c.messages)) continue;
		if (isEphemeralDm(c.pubkey)) continue; // saved before it was made ephemeral
		conversations.set(c.pubkey, {
			pubkey: c.pubkey,
			name: typeof c.name === "string" ? c.name : "anon",
			unread: Number(c.unread) || 0,
			announced: Number(c.announced) || 0,
			readSent: new Set(Array.isArray(c.readSent) ? c.readSent : []),
			messages: c.messages.filter((m) => m && typeof m.id === "string"),
		});
	}
}
let actionContext = null; // { pubkey, name, geo, content } for the open action popup
let pendingReply = null; // { pubkey, name, geo, quoted, mention } while composing a reply
let pendingDmReply = null; // the same, for a thread: { dm, name, quoted }
// ...and for a note: { id, pubkey, name, quoted, root, relay, geo } while the notes
// composer is armed. Its own state rather than a flag on pendingReply, because the two
// composers are open at the same time - the notes sheet sits over the chat - and a
// single slot meant arming one silently disarmed the other.
let pendingNoteReply = null;

const dmClient = createDmClient({
	getIdentity: () => identity,
	onMessage: onDmMessage,
	onAck: onDmAck,
	onStatusChange: () => {},
});
// console helper for interop debugging: call glubDmStats() to see how many gift
// wraps arrived and where they dropped (verify/decrypt/decode) vs surfaced.
window.glubDmStats = () => dmClient.stats();

// restore both sides of every conversation before the relay backlog replays
// (replays dedup against these by message id), and re-show the unread pill for
// anything that was genuinely unread when the last session ended.
loadDmHistory();
updateDmPill();

function handleHtml(name, pubkey) {
	return (
		`<span${nameAttrs(pubkey, name)}>@${escapeHtml(clipText(name, 24))}</span>` +
		`<span class="sfx">#${escapeHtml(pubkey.slice(-4))}</span>` +
		verdictMark(pubkey, name)
	);
}

function ensureConversation(pubkey) {
	const pk = pubkey.toLowerCase();
	let conv = conversations.get(pk);
	if (!conv) {
		const known = displayNameForPubkey(pk);
		conv = { pubkey: pk, name: known === "anon" ? ephemeralName(pk) || known : known, messages: [], unread: 0, readSent: new Set() };
		conversations.set(pk, conv);
	}
	return conv;
}

// --- who is a stranger --------------------------------------------------------
//
// A DM flood is not a fast sender, it is many senders. The one in the screenshot
// that prompted this was eleven keys, one message each, bodies of random letters,
// inside ten seconds - a shape that walks straight through everything you would
// reach for first:
//
//   * a per-sender rate limit never fires, because each key sends exactly once.
//     chatLimiter keyed on the pubkey would have passed all eleven.
//   * content matching never fires, because the bodies are deliberately unique.
//   * proof-of-work would work and is the wrong default: almost nothing mines it
//     on a gift wrap, so a floor drops honest first contact along with the flood.
//   * blocking is reactive, and the next one is a fresh key.
//
// What minting keys cannot cheaply buy is being somebody you ALREADY KNOW. So the
// question is not "is this message spam" - which is a losing arms race and the one
// thing we agreed to stop writing - but "is this person a stranger", which is cheap,
// stable, and something the sender cannot change from their end.
//
// Known means one of two things, and both are deliberately things YOU did:
//   * you have sent them a message. Replying is consent, and it is the ordinary way
//     a stranger becomes a correspondent.
//   * they are one of your favorites (your nostr follow list).
//
// Deliberately NOT "they have spoken in a channel I am in": talking in public is
// free, so a floor built on it is no floor at all - the same eleven keys could say
// "hi" in the global feed first and walk through.
function isKnownSender(pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	if (!pk) return false;
	if (acceptedDms.has(pk)) return true;
	if (isAdded(pk)) return true;
	const conv = conversations.get(pk);
	return !!conv && conv.messages.some((m) => m.mine);
}


// A stranger's thread is a REQUEST until you answer it. Nothing is dropped, hidden
// or deleted - it is all in the inbox, one tap away, under its own heading. The
// point is only that strangers cannot take the list over, which is the same rule the
// global feed already applies to loud channels.
function isRequest(conv) {
	return !isKnownSender(conv.pubkey);
}

// Somebody you blocked has no row and no badge anywhere in the inbox - the same
// thing a block already did to their messages in the open feed. Non-destructive on
// purpose: the thread is still on disk, and unblocking brings it back, because a
// block is "I do not want to see this", not "shred it".
function isHiddenConv(conv) {
	return isBlocked(conv.pubkey);
}

// The line "everything before this was dismissed", in unix seconds. One number
// rather than a list of ids: it cannot grow without bound, and it says exactly what
// clearing means. 0 = never cleared.
const STORAGE_DM_CLEARED_KEY = "glub_dm_requests_cleared";
let requestsClearedAt = Number(localStorage.getItem(STORAGE_DM_CLEARED_KEY) || 0) || 0;

// The exact messages you dismissed, by id - the belt to the waterlines' braces.
//
// A waterline is a rule ABOUT a message ("older than this"), and every rule about a
// message can be applied to the wrong one. Both of the ones above are only consulted
// on replay, deliberately: a rumor's created_at is written by its sender, so honouring
// it on a live message would let a backdated one walk through a clear. That makes them
// exactly as reliable as the client's idea of what "replay" is - and relays hand back
// their stored wraps whenever a socket reconnects, which is how a cleared request came
// back on its own a few minutes later.
//
// An id is not a rule, it is the message. So this is checked on every inbound DM,
// replay or not, and cannot be got round by a timestamp. It is bounded and therefore
// forgetful, which is why it does not REPLACE the waterlines: they cover everything
// older than the dismissal, this covers exactly the things dismissed, and between them
// there is no gap you can be re-shown.
//
// Keyed by message id alone, the same key dm.js already dedups across relays with.
// The id comes from the sender, so a sender could in principle reuse one you dismissed
// - and would be suppressing their own message to do it. There is no leverage in that.
const STORAGE_DM_DISMISSED_KEY = "glub_dm_dismissed";
const DM_DISMISSED_MAX = 400; // ids are ~36 chars; this is tens of KB, not megabytes
const dismissedDms = new Set(loadDismissedDms());

function loadDismissedDms() {
	try {
		const raw = JSON.parse(localStorage.getItem(STORAGE_DM_DISMISSED_KEY) || "null");
		// stored with the owner, like the history itself: a rotated identity has a whole
		// new inbox, and carrying the old one's dismissals into it is just dead weight
		if (!raw || raw.owner !== identity.pk.toLowerCase() || !Array.isArray(raw.ids)) return [];
		return raw.ids.filter((s) => typeof s === "string" && s.length && s.length <= 120);
	} catch {
		return [];
	}
}

function saveDismissedDms() {
	try {
		const ids = [...dismissedDms].slice(-DM_DISMISSED_MAX);
		localStorage.setItem(STORAGE_DM_DISMISSED_KEY, JSON.stringify({ owner: identity.pk.toLowerCase(), ids }));
	} catch {
		/* out of quota - the dismissal still holds for this session */
	}
}

// Everything in these threads is dismissed, by id. Called with the conversations as
// they are at the moment of the decision, so a message that landed while the confirm
// was on screen is not swept up in it.
//
// Insertion order is what survives the cap, and the newest dismissals are the ones
// worth keeping: a relay only replays about a day, so those are the ones that can
// still come back.
function dismissConversations(convs) {
	for (const conv of convs) for (const m of conv?.messages || []) if (m?.id) dismissedDms.add(m.id);
	// trim in memory too, or the set outgrows what is actually persisted and the two
	// disagree about what is dismissed after a reload
	while (dismissedDms.size > DM_DISMISSED_MAX) dismissedDms.delete(dismissedDms.values().next().value);
	saveDismissedDms();
}

// Unread that is allowed to interrupt you.
//
// Everything from somebody you know, plus the part of the requests you have
// actually been TOLD about - see allowRequestNotify for what earns that. The
// clamp matters in both directions: `announced` cannot outlive the messages it
// counted (read the thread and it contributes nothing), and unread that arrived
// during a cooldown cannot ride in on an older announcement.
//
// requestUnread() is still the whole truth for the requests bar, which is a list
// you go and look at rather than something that comes and finds you.
function totalUnread() {
	let n = 0;
	for (const conv of conversations.values()) {
		if (isHiddenConv(conv)) continue;
		n += isRequest(conv) ? Math.min(conv.unread, conv.announced || 0) : conv.unread;
	}
	return n;
}

function requestUnread() {
	let n = 0;
	for (const conv of conversations.values()) if (isRequest(conv) && !isHiddenConv(conv)) n += conv.unread;
	return n;
}

// the floating DM pill lives below the topbar, top-right, over the chat. it only
// appears when there are unread DMs and hides once you're caught up; otherwise
// the contacts list is reached by opening any DM and hitting exit.
function updateDmPill() {
	const unread = totalUnread();
	if (unread <= 0) {
		dmPill.hidden = true;
		return;
	}
	dmPill.hidden = false;
	dmPill.innerHTML = `DM<span class="dmCount">${unread}</span>`;
}

// --- channel pings ------------------------------------------------------------
// Being @-mentioned somewhere you aren't looking.
//
// This needs no new transport and no server assist: the relay subscription has never
// carried a "#g" filter (see subscribeFilter) and the assist stream is asked for
// every channel too, so the whole network's chatter is already arriving. Whether a
// message @-mentions you is likewise already decided for every message on the way in
// (entry.mention, mention-bomb guard included). The only thing missing was somewhere
// for a mention to GO when the view it belongs to isn't the one you're reading.
//
// Keyed by channel rather than by message: five people shouting your name in one
// channel is one place to go, not five notifications. Each channel keeps its most
// recent mention (that's the useful preview) and a count of how many there were.
const pings = new Map(); // geo -> { geo, who, pubkey, text, ts, count }
const PING_MAX_CHANNELS = 24; // oldest channel is evicted past this; the pill is a nudge, not an inbox
const PING_PREVIEW_LEN = 60;

// A mention has to be NEWS to be worth interrupting somebody with. Past this, the
// message is history: you can still find it by opening the channel, and a pill that
// lights up for something said last night is just wrong.
//
// The `live` flag below was supposed to cover this and doesn't, because "live" means
// "after this socket's EOSE" and that is not the same question. Backlog reaches the
// client marked live by more than one route: the assist stream is a pure live push
// as far as the client can tell, but the API's aggregator forwards whatever the
// relays hand IT - including their stored backlog on every reconnect - and a relay
// that EOSEs early then keeps sending stored events does the same thing directly.
// Every one of those routes is somebody else's bug to have, so this asks the
// question that actually matters and can't be got wrong: how old is the message.
const PING_MAX_AGE_SEC = 60 * 60;

// Everything here is already computed at ingest, so this is a filter and not a second
// pass over the message. The order is "cheapest and most decisive first".
function pingWorthy(entry, live) {
	if (!live) return false; // a backlog replay on reload is not news
	// ...and neither is anything old enough to have stopped being news, however it
	// got here (see PING_MAX_AGE_SEC). Clock skew the other way is already bounded at
	// ingest, so a slightly-future stamp just reads as fresh.
	if (Math.floor(Date.now() / 1000) - entry.ts > PING_MAX_AGE_SEC) return false;
	if (!entry.mention || entry.system) return false;
	// A filtered message does not get to summon you, and the reason is sharper than
	// consistency. The final check below is `is the row off screen` - and a censored
	// line in the global feed is off screen BY THE CENSOR, so without this it was the
	// one thing most certain to ping. Worse, the announcement prints a preview: the
	// filter would hold the message out of the feed and then read it out in a system
	// line. Naming somebody was a way through the filter, which is exactly backwards.
	if (isMessageCensored(entry)) return false;
	if (entry.mine) return false; // @-ing yourself is not a summons
	// A guild is a closed room and the client only ever holds the one you're tuned to,
	// so a guild mention is by definition already on your screen.
	if (entry.guild) return false;
	if (isBlocked(entry.pubkey)) return false;
	if (!entryPassesPow(entry)) return false;
	if (mutedChannels.has(entry.geo)) return false; // you said you didn't want to hear from there
	if (isGlobalSpam(entry)) return false; // the same quarantine the global feed applies
	// NOT gated on entry.hushed: being over a channel's share is about the feed having
	// room, not about the message mattering less. A line that names you and wasn't
	// drawn is precisely the one worth announcing - which the last check below is
	// already asking, since a hushed line is by definition not on screen.
	// ...and finally: if the row is on screen anyway, there is nothing to announce.
	// This is what makes the global feed silent (it shows every channel already) and a
	// focused channel loud only about the channels it is hiding.
	return !entryVisible(entry);
}

function recordPing(entry) {
	const prev = pings.get(entry.geo);
	pings.delete(entry.geo); // re-insert so Map order stays "least recently pinged first"
	pings.set(entry.geo, {
		geo: entry.geo,
		who: entry.who,
		pubkey: entry.pubkey,
		text: entry.text,
		ts: entry.ts,
		count: (prev ? prev.count : 0) + 1,
	});
	while (pings.size > PING_MAX_CHANNELS) pings.delete(pings.keys().next().value);
}

// Is this recorded ping one the filter now holds?
//
// pingWorthy already refuses to record a censored message, so this only catches the
// case where the answer CHANGED after the fact - /censor adding a word at runtime, or
// the setting coming back on. Asked at read time rather than by deleting the row, for
// the same reason the feed holds rather than dismisses: turning the censor off has to
// give everything back, and a ping deleted on a word you later removed is gone.
//
// The same three fields the feed asks about (see isMessageCensored): what they said,
// who they are, and where. A ping row prints all three.
function pingCensored(p) {
	return textIsCensored(p.text) || textIsCensored(p.who) || textIsCensored(p.geo);
}

function totalPings() {
	let n = 0;
	for (const p of pings.values()) if (!pingCensored(p)) n += p.count;
	return n;
}

function updatePingPill() {
	const n = totalPings();
	if (n <= 0) {
		pingPill.hidden = true;
		return;
	}
	pingPill.hidden = false;
	pingPill.innerHTML = `@<span class="pingCount">${n}</span>`;
}

// --- the whitelist switch, over the feed ------------------------------------------
//
// It says what the view you are looking at is doing, and tapping it changes that view
// only. The state is per view, so walking from the feed into a channel can change the
// word under your thumb without you having touched anything - which is correct and is
// exactly why the pill spells the state out rather than just being present or absent.
//
// Drawn from rerenderTerminal, which the comment there calls the one place every view
// change passes through. That is the whole subscription: entering a channel, leaving
// one, tuning a guild and the toggle itself all arrive by that door.
function updateWlPill() {
	// Hidden in a guild, where the filter does not apply at all - see whitelistViewMode.
	// A switch that could be thrown but changed nothing is worse than no switch.
	//
	// ...which is exactly why an empty list hides it too, ahead of the reader's own
	// setting rather than behind it. With nobody on the list there is no position of this
	// switch that changes what is on screen, so all three of its states would read as the
	// control being broken. It comes back the moment they whitelist somebody, and their
	// setting is waiting underneath - this decides whether the button is DRAWN, not
	// whether they asked for one.
	if (!wlPillEnabled || focusedGuild || whitelistIsEmpty()) {
		wlPill.hidden = true;
		return;
	}
	const mode = whitelistViewMode();
	wlPill.hidden = false;
	// Pressed is about the SWITCH, which still has two positions - "invert" is the off
	// position behaving differently, not a third one. So the toggle reads as off there,
	// and the word on it is what carries the difference.
	wlPill.setAttribute("aria-pressed", mode === "on" ? "true" : "false");
	wlPill.dataset.mode = mode;
	// INV RATHER THAN OFF, and this is the one place worth arguing about: developer mode
	// turns the off position into a filter, and a control reading "OFF" over a feed
	// showing four of forty messages is indistinguishable from a bug. The switch is still
	// two-position - ON and not-ON - but the word has to say what not-ON is doing.
	// WL, not WoT. It said WoT on the theory that the list was growing into a web of
	// trust, and that theory has been walked back: the instance list no longer seeds
	// anybody, so what is left is people you put on yourself plus your own follows. That
	// is a whitelist. Naming it after the thing it was going to become was a promise the
	// mechanism did not keep, and a reader who goes looking for the web will not find one.
	// "ALL", not "OFF": the unfiltered feed is the normal state, and it should read as
	// what you are seeing - everybody - rather than as a switch somebody forgot to throw
	wlPill.innerHTML = `WL<span class="wlState">${mode === "on" ? "ON" : mode === "invert" ? "INV" : "ALL"}</span>`;
	// The tooltip says what the CURRENT state is and what the next tap does. That second
	// half is the only thing telling a reader there IS a third position, so it has to
	// name the right destination: from OFF the next tap is INV, not back to ON.
	const where = inGlobalFeed() ? "global" : "focused";
	wlPill.title = t(`whitelist.pill_${where}_${mode}`);
}

// --- the flash --------------------------------------------------------------------
//
// One large word over the middle of the feed when the switch is thrown, gone in a second.
// The switch changes who you can hear, which is a big thing to do with one tap, and this
// is the acknowledgement - a joke rather than a toast reading "filter applied".
//
// It is fired from the CYCLE rather than from updateWlPill, which is the difference
// between "you did that" and "that is the state". updateWlPill runs on every view change
// and every repaint; a flash there would go off when you walked into a channel, when a
// follow list landed, when a message arrived - constantly, for things nobody pressed.
const WOT_FLASH_MS = 1050;
let wotFlashTimer = null;
let lastWotFlash = "";

function flashWotLabel(mode) {
	if (!getWotLabelsEnabled()) return;
	const lines = tList(`whitelist.flash_${mode}`);
	if (!lines.length) return;
	// Never the same line twice running. With a dozen options a repeat is a one-in-twelve
	// coincidence that reads as the thing being broken rather than as chance, and the fix
	// is cheaper than the doubt - step to the next one instead of re-rolling, so it
	// cannot loop.
	let pick = lines[Math.floor(Math.random() * lines.length)];
	if (lines.length > 1 && pick === lastWotFlash) pick = lines[(lines.indexOf(pick) + 1) % lines.length];
	lastWotFlash = pick;
	wotFlash.textContent = pick;
	wotFlash.dataset.mode = mode;
	wotFlash.hidden = false;
	// Restart the animation on a second tap inside the first flash. Removing the class
	// is not enough on its own - the browser coalesces the remove and the add into one
	// frame and nothing replays - so the layout is read in between to force it.
	wotFlash.classList.remove("show");
	void wotFlash.offsetWidth;
	wotFlash.classList.add("show");
	clearTimeout(wotFlashTimer);
	wotFlashTimer = setTimeout(() => {
		wotFlash.classList.remove("show");
		wotFlash.hidden = true; // out of the tree entirely once it is done
	}, WOT_FLASH_MS);
}

// Throw it for the view you are in, and repaint - the repaint IS the feature, since
// every row the filter holds or releases has to appear or go at the moment you tap.
function cycleWlFilter() {
	if (focusedGuild) return;
	const global = inGlobalFeed();
	// Measured BEFORE the flip, while the rows it is measured against are still the ones
	// on screen. Throwing this switch is the one repaint a reader does mid-scroll on
	// purpose - they are looking at something and want to see it with the filter the
	// other way round - so jumping them to the bottom answers a question nobody asked.
	const anchor = captureFilterAnchor();
	// ON -> OFF -> INV -> ON. Three positions for everybody: ON is the people you trust,
	// OFF is everything, INV is only the people you do not.
	const ring = WL_MODES;
	const at = ring.indexOf(whitelistViewMode());
	const next = ring[(at + 1) % ring.length];
	setWlFilter(global, next);
	rerenderTerminal({ anchor }); // redraws the rows, and calls updateWlPill on its way through
	// ...after the repaint, so the word lands over the view it is describing rather than
	// over the one being replaced
	flashWotLabel(next);
}

// Same shape as the DM notice, and deliberately so - one language for "something
// happened somewhere else". Rate-limited by the same kind of bucket, because a
// channel you aren't reading must never be able to fill the one you are.
const pingNotifyBucket = { tokens: 3, last: Date.now() };
function allowPingNotify() {
	const now = Date.now();
	pingNotifyBucket.tokens = Math.min(3, pingNotifyBucket.tokens + ((now - pingNotifyBucket.last) / 1000) * 0.05);
	pingNotifyBucket.last = now;
	if (pingNotifyBucket.tokens < 1) return false;
	pingNotifyBucket.tokens -= 1;
	return true;
}

function notePing(entry, live) {
	if (!pingWorthy(entry, live)) return;
	recordPing(entry);
	updatePingPill();
	if (pingListGate.classList.contains("show")) renderPingList();
	if (desk?.on) {
		const key = `ping:${entry.geo}`;
		if (notices.has(key) || allowPingNotify()) {
			notices.show({
				key,
				kind: "ping",
				from: `${handleHtml(entry.who, entry.pubkey)} <span class="deskNoteGeo">${escapeHtml(channelLabel(entry.geo, MAX_GEO_LEN))}</span>`,
				text: clipText(stripReplyQuote(entry.text).replace(/\s+/g, " "), 140),
				open: () => {
					clearForChat();
					focusChannel(entry.geo);
				},
			});
		}
	} else if (allowPingNotify()) {
		appendSystem(
			t("ping.received", {
				name: entry.who,
				chan: channelLabel(entry.geo, MAX_GEO_LEN),
				preview: clipText(entry.text, PING_PREVIEW_LEN),
			}),
			SYSTEM_TTL_LONG_MS
		);
	}
}

// Reading a channel is what clears it - the same rule DMs use. No "mark all read":
// the count is only ever lowered by actually going and looking.
function clearPing(geo) {
	notices?.dismiss(`ping:${geo}`);
	if (!geo || !pings.delete(geo)) return;
	updatePingPill();
	if (pingListGate.classList.contains("show")) renderPingList();
}

function clearAllPings() {
	for (const geo of pings.keys()) notices?.dismiss(`ping:${geo}`);
	if (!pings.size) return;
	pings.clear();
	updatePingPill();
	if (pingListGate.classList.contains("show")) renderPingList();
}

function pingRowHtml(p) {
	const badge = p.count > 1 ? `<span class="dmRowUnread">${p.count}</span>` : "";
	return (
		`<div class="dmRow" data-ping-geo="${escapeHtml(p.geo)}">` +
		`<span class="dmRowMain">` +
		`<span class="dmRowName">` +
		`<span class="pingRowGeo">#${escapeHtml(clipWithEllipsis(p.geo, MAX_GEO_LEN))}</span>` +
		`${handleHtml(p.who, p.pubkey)}` +
		`</span>` +
		`<span class="dmRowPreview">${escapeHtml(clipText(p.text, PING_PREVIEW_LEN))}</span>` +
		`</span>` +
		`<span class="dmRowSide">` +
		`<span class="dmRowTime">${escapeHtml(formatAgo(p.ts))}</span>` +
		badge +
		`</span>` +
		`</div>`
	);
}

function renderPingList() {
	// filtered rows are dropped from the list, not shown as a placeholder: this is a
	// live index of places to go, and "somewhere you cannot read" is not one
	const list = [...pings.values()].filter((p) => !pingCensored(p)).sort((a, b) => b.ts - a.ts);
	// left genuinely empty when there's nothing: the placeholder is a css :empty rule,
	// the same way the users and dm lists do it
	pingList.innerHTML = list.map(pingRowHtml).join("");
}

function openPingList() {
	renderPingList();
	pingListGate.classList.add("show");
}

function closePingList() {
	pingListGate.classList.remove("show");
}

// --- inbound ---------------------------------------------------------------

// `historical` = a stored/backlog gift wrap replayed by a relay before EOSE (e.g.
// on reload). We still populate the conversation so DM history is preserved, but
// we don't count it as unread or fire a notification - otherwise every reload
// would re-announce the last day of DMs as "N new".
function onDmMessage({ senderPubkey, messageID, content, timestamp, historical, relay = "" }) {
	if (!historical) themeEvent("message", { mine: false, dm: true });
	// a dm is addressed to you by definition - but a side-channel envelope is not a
	// line, and a blocked sender gets no say in what your phone does
	if (!historical && !isBlocked(senderPubkey) && !decodeSide(content)) themeEvent("mention", { dm: true });
	// a side channel envelope in a dm is routed, never rendered - so it does not
	// land in the thread, does not count as unread, and does not notify
	const sideEnv = decodeSide(content);
	if (sideEnv) {
		if (isBlocked(senderPubkey)) return;
		// a reaction names a message, and an ephemeral chat's messages leave no trace
		if (isEphemeralDm(senderPubkey)) for (const v of Object.values(sideEnv.d || {})) if (typeof v === "string") keepOffDisk({ id: v });
		dispatchSide(sideEnv, {
			pubkey: senderPubkey, id: messageID, createdAt: timestamp,
			scope: { dm: senderPubkey }, mine: false, target: "",
		});
		return;
	}
	// A block used to stop at the public feed: their chat lines vanished and their
	// DMs kept arriving, which made blocking somebody you were in a thread with a
	// gesture rather than an action. Dropped before the conversation is even touched,
	// so a blocked sender cannot grow a thread you are not reading.
	if (isBlocked(senderPubkey)) return;
	// bitchat 2.0 reacts inside a DM the way it does in a channel: a message reading
	// "[react:<id8>:<emoji>]". A reaction, never a bubble.
	const wire = parseWireReaction(content);
	if (wire) {
		applyWireReactionIn(`dm:${String(senderPubkey).toLowerCase()}`, dmThreadIds(senderPubkey), wire, { id: messageID, pubkey: senderPubkey, created_at: timestamp });
		return;
	}
	// Dismissed by id, and asked FIRST because it is the only one of the three that is
	// not a claim about time: replay or live, backdated or not, a message you already
	// threw away does not come back.
	if (dismissedDms.has(messageID)) return;
	if (wasRead(senderPubkey, messageID)) return; // an ephemeral chat: read once, gone
	// Everything up to the moment you cleared your requests is dismissed - but only
	// on REPLAY. Relays hand back a day of gift wraps on every reconnect, so without
	// this "clear" lasted until the next reload and no longer. Live messages are never
	// filtered by their timestamp: a rumor's created_at is written by the sender, so a
	// backdated one would otherwise walk straight through a clear.
	if (historical && requestsClearedAt && timestamp <= requestsClearedAt && !isKnownSender(senderPubkey)) return;
	// ...and the same rule for a thread you deleted outright, for exactly the same
	// reason. Without it a deleted conversation reassembles itself out of the relay
	// backlog on the next reload, which is the opposite of what the button says.
	// Replay only, again: anything they send AFTER the deletion is above the
	// waterline and lands normally, because deleting a thread is not blocking a person.
	if (historical && timestamp <= (deletedDms.get(String(senderPubkey || "").toLowerCase()) || 0)) return;
	const conv = ensureConversation(senderPubkey);
	conv.name = displayNameForPubkey(senderPubkey); // refresh in case we now know them
	rememberName(senderPubkey, conv.name);
	if (conv.messages.some((m) => m.id === messageID)) return; // dedup
	conv.messages.push({ id: messageID, mine: false, content, ts: timestamp, status: "recv", relay });
	const ephemeral = isEphemeralDm(senderPubkey);
	if (ephemeral) keepOffDisk({ id: messageID, content });
	claimWireReactions({ geo: `dm:${String(senderPubkey).toLowerCase()}`, id: messageID }); // bitchat reactions that beat it here
	// Acked HERE, past the dedup, because this is where "new" is actually known.
	//
	// The client used to ack live messages only, to avoid re-acking a day of backlog
	// on every reload - but that left every message we were closed for unacked
	// forever, and a sender that re-sends when it hears nothing back re-sends under a
	// new messageID, which is a second message by every rule we have. Past this line
	// the message is new to this conversation whether it arrived live or in a replay,
	// and a reload of an unchanged thread never reaches it, so nothing is re-acked.
	//
	// Deliberately after the dismiss/delete checks above: a message you threw away
	// should not tell its sender it landed.
	dmClient.sendDelivered(messageID, senderPubkey);
	conv.messages.sort((a, b) => a.ts - b.ts);

	const viewing = activeDmPubkey === conv.pubkey && dmGate.classList.contains("show");
	if (viewing) {
		renderDmThread();
		markConversationRead(conv);
	} else if (!historical) {
		conv.unread += 1;
		if (isRequest(conv)) {
			// A stranger MAY raise the pill, on the backoff above: the first one
			// always does, and each one after that buys longer and longer silence.
			// Announcing is recorded per conversation as a count, so a message that
			// arrives mid-cooldown lands in the inbox and on the requests bar without
			// growing the badge behind your back - and when the next one is allowed
			// through, the badge catches up to the truth in one step.
			if (allowRequestNotify()) {
				conv.announced = conv.unread;
				if (desk?.on) noticeDm(conv, null);
			}
		} else if (desk?.on) {
			// a card in the corner instead of a line in the feed. Not rationed: it is one
			// card per person, and only people you know get here
			noticeDm(conv, content);
		} else if (allowDmNotify()) {
			// somebody you know also writes a line into the feed. That stays theirs:
			// the pill is a count you can ignore, a line in the channel you are
			// reading is not, and it is not a stranger's to write. The token bucket
			// guards it either way - a friend whose client goes haywire cannot paper
			// the feed.
			appendSystem(t("dm.received", { name: conv.name }), SYSTEM_TTL_LONG_MS);
		}
	} else if (ephemeral) {
		conv.unread += 1; // nothing saved the count, and only unread ones come back
	}
	updateDmPill();
	if (dmListGate.classList.contains("show")) renderDmList();
	scheduleSaveDms();
}

// `content` null is a stranger: the card says somebody wrote, and never what. Their words
// stay behind the requests bar until the reader goes and opens them.
function noticeDm(conv, content) {
	const pk = conv.pubkey;
	const hide = content === null || textIsCensored(content);
	// "[image] https://..." reads as the thing it is, not as an address
	const text = hide ? "" : stripReplyQuote(content).replace(/^\[(image|video|voice|audio)\]\s+\S+$/i, "[$1]").replace(/\s+/g, " ");
	notices.show({
		key: `dm:${pk}`,
		kind: content === null ? "request" : "dm",
		from: handleHtml(conv.name, pk),
		text: content === null ? t("dm.requests", { count: 1 }) : clipText(text, 140),
		open: () => {
			desk.makeRoom("messages");
			if (content === null) openDmList();
			else openDmConversation(pk);
		},
	});
}

function onDmAck({ senderPubkey, messageID, kind }) {
	const conv = conversations.get(senderPubkey.toLowerCase());
	if (!conv) return;
	const msg = conv.messages.find((m) => m.id === messageID && m.mine);
	if (!msg) return;
	// only advance status forward: sent -> delivered -> read
	if (kind === "delivered" && msg.status === "sent") msg.status = "delivered";
	else if (kind === "read") msg.status = "read";
	if (activeDmPubkey === conv.pubkey && dmGate.classList.contains("show")) renderDmThread();
	scheduleSaveDms();
}

// --- action popup (tap a user) ---------------------------------------------

// --- one popup, three subjects ---------------------------------------------------------
//
// A chat row has three things on it, and a tap on each asks about a different one:
//   the NAME       the person - their profile, a mention, paying them, the lists, the block
//   the MESSAGE    what they said - reply, react, copy, translate, save, edit
//   the TIMESTAMP  the event - when exactly, which relay delivered it (and dropping
//                  that relay), its json
// Same popup, same buttons, each showing only its own part, with the rail on the card's
// edge to step through them (see #actionRail). Every opener still sets every button
// first; this only hides what is not about the part being looked at. A stream's chat
// works the same way, and so do notes, a nostr feed and a dm thread.
//
// The relay label is not part of any of them: it stands on the card in all three.
const ACTION_SECTIONS = {
	name: () => [actionProfile, actionZap, actionHug, actionSlap, actionWhitelist, actionWhitelistAdmin, actionBlock],
	msg: () => [actionReply, actionReact, actionCopy, actionTranslate, actionSaveMedia, actionEdit, actionDelete, actionHide, actionJoinGeo, actionNavigate],
	time: () => [actionDisconnectRelay, actionJson, actionRebroadcast],
};
const actionCard = actionGate.querySelector(".actionCard");
const actionRail = document.getElementById("actionRail");
const actionPips = document.getElementById("actionPips");
// The open popup's parts: { order, at, offered, entry, content }. `offered` is the
// buttons the opener left visible, read once - stepping between parts hides and shows
// out of it, so a button the opener refused can never come back. Null for a whole popup.
let actionParts = null;

function startActionParts(section, entry, content) {
	actionParts = null;
	actionRail.hidden = true;
	if (!section) return;
	const offered = new Set(Object.values(ACTION_SECTIONS).flatMap((list) => list()).filter((b) => !b.hidden));
	const real = !!entry && !entry.system;
	const order = Object.keys(ACTION_SECTIONS).filter((k) => (k === "time" && real && entry.ts) || ACTION_SECTIONS[k]().some((b) => offered.has(b)));
	if (!order.length) return;
	actionParts = { order, at: Math.max(0, order.indexOf(section)), offered, entry, content };
	actionRail.hidden = order.length < 2;
	showActionPart();
}

function showActionPart() {
	const { order, at, offered, entry, content } = actionParts;
	const part = order[at];
	for (const [k, list] of Object.entries(ACTION_SECTIONS)) for (const b of list()) b.hidden = k !== part || !offered.has(b);
	// the name is about a person, not this line: no preview of it. The timestamp is the
	// moment itself, in full, where the preview would go.
	const text = part === "msg" ? content : part === "time" ? new Date(entry.ts * 1000).toLocaleString(undefined, { dateStyle: "full", timeStyle: "medium" }) : "";
	actionPreview.textContent = text;
	actionPreview.hidden = !text;
	actionPips.innerHTML = order.map((_, i) => `<i${i === at ? ' class="on"' : ""}></i>`).join("");
	for (const b of actionRail.querySelectorAll("[data-part-step]")) {
		const to = order[at + Number(b.dataset.partStep)];
		b.disabled = !to;
		b.title = to ? t(`actions.part_${to}`) : "";
		b.setAttribute("aria-label", t(`actions.part_${to || part}`));
	}
}

// a button that turns out to be offered after the popup opened (a zap, once their
// profile arrives): remembered, and drawn only if its part is the one showing
function offerAction(btn) {
	if (!actionParts) return void (btn.hidden = false);
	actionParts.offered.add(btn);
	showActionPart();
}

// One step along. The card eases to its new height and the new part slides in from the
// side it came from - short, and the same in every theme, since the frame does not move.
function stepActionPart(step) {
	if (!actionParts || !actionParts.order[actionParts.at + step]) return;
	const from = actionCard.offsetHeight; // mid-step too: a quick second tap carries on from here
	const moving = [actionPreview, actionCard.querySelector(".actionList")];
	for (const el of [actionCard, ...moving]) for (const a of el.getAnimations()) if (a.id === "part") a.cancel();
	actionParts.at += step;
	showActionPart();
	fitActionLabels();
	if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	const timing = { id: "part", duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.3, 1)" };
	actionCard.animate([{ height: `${from}px`, overflow: "hidden" }, { height: `${actionCard.offsetHeight}px`, overflow: "hidden" }], timing);
	for (const el of moving) el.animate([{ opacity: 0, transform: `translateY(${step * 14}px)` }, { opacity: 1, transform: "none" }], timing);
}

actionRail.addEventListener("click", (e) => {
	const b = e.target.closest("[data-part-step]");
	if (b) stepActionPart(Number(b.dataset.partStep));
});
// A finger does it too, anywhere on the popup: up brings the part below, as scrolling
// would. It answers mid-swipe rather than on release, once per swipe.
const PART_SWIPE_PX = 32;
let partSwipe = null; // { id, x, y, done }
actionGate.addEventListener("pointerdown", (e) => {
	if (!e.isPrimary) return;
	partSwipe = actionParts && e.pointerType !== "mouse" ? { id: e.pointerId, x: e.clientX, y: e.clientY, done: false } : null;
});
actionGate.addEventListener("pointermove", (e) => {
	if (!partSwipe || partSwipe.done || partSwipe.id !== e.pointerId || !actionParts) return;
	const dy = e.clientY - partSwipe.y;
	if (Math.abs(dy) < PART_SWIPE_PX || Math.abs(dy) < Math.abs(e.clientX - partSwipe.x) * 1.5) return;
	partSwipe.done = true;
	const step = dy < 0 ? 1 : -1;
	if (actionParts.order[actionParts.at + step]) stepActionPart(step);
	else nudgeActionPart(step);
});
// a swipe that began on a button, or on the backdrop, is not a tap on it
actionGate.addEventListener("click", (e) => {
	if (!partSwipe?.done || !e.detail) return;
	partSwipe = null;
	e.preventDefault();
	e.stopPropagation();
}, true);

// nothing further that way: the part gives a little and settles back
function nudgeActionPart(step) {
	if (actionParts.order.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	for (const el of [actionPreview, actionCard.querySelector(".actionList")])
		el.animate([{ transform: "none" }, { transform: `translateY(${step * -7}px)` }, { transform: "none" }], { id: "part", duration: 200, easing: "ease-out" });
}

// the arrow keys do the same. Captured, so the composer underneath never sees them.
document.addEventListener("keydown", (e) => {
	const step = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
	if (!step || !actionParts || !actionGate.classList.contains("show")) return;
	e.preventDefault();
	e.stopPropagation();
	stepActionPart(step);
}, true);

function openActionPopup(pubkey, entry, section = "") {
	const name = entry && !entry.system ? entry.who : displayNameForPubkey(pubkey);
	// for a reply, act on the reply body (not the raw "> @user: quote" wire form)
	// so the preview/copy/quote stay clean.
	const content = entry && entry.reply ? entry.reply.body : (entry && entry.text) || "";
	// keep the destination + text of the tapped message so copy/reply/hug/slap act on
	// the right thing (in global view the message may be from a channel you're not in).
	//
	// A guild message carries its guild's NAME in entry.geo, purely as a leftover of
	// being rebuilt as an ordinary chat event. Leaving it in a field every consumer
	// reads as "the public channel to post to" is what let a hug from inside a guild
	// go out in the clear to a geohash channel named after the room. The guild is
	// named separately, and geo is blanked, so a path that forgets to check simply
	// has nowhere to send rather than somewhere wrong.
	const inGuild = !!(entry && entry.guild);
	actionContext = {
		pubkey,
		name,
		guild: inGuild ? entry.guild : "",
		geo: inGuild ? "" : (entry && entry.geo) || focusedGeo || "",
		content,
		// the "&"-coded original, already guarded against `content` at ingest. Saving
		// to the gallery prefers it so a color-coded drawing keeps its colors.
		rich: (entry && entry.rich) || "",
		entryId: entry && entry.id ? entry.id : null, // translate acts on the stored entry
		// the signed event this row was read from - absent on system lines, which
		// nobody sent and which therefore have no source to show
		raw: (entry && entry.raw) || null,
		// ...and the relay that handed it over, captioning the json box. "" is the
		// normal answer for plenty of rows (see the `relay` field in renderEvent).
		relay: (entry && entry.relay) || "",
	};
	// handle line, with the tapped message's delivered proof-of-work appended as a
	// muted badge - a way to eyeball a sender's effort without cluttering chat.
	const powBadge =
		entry && !entry.system && typeof entry.pow === "number"
			? ` <span class="powBadge">${escapeHtml(t("actions.pow_badge", { n: entry.pow }))}</span>`
			: "";
	// the sender's client tag, if any. omitted entirely when absent - most users
	// are native bitchat, which sends no client tag, so "unknown" would be noise.
	const clientBadge =
		entry && !entry.system && entry.client
			? ` <span class="clientBadge">${escapeHtml(t("actions.client_badge", { name: clipText(entry.client, 24) }))}</span>`
			: "";
	// the pow badge belongs WITH the handle - it is about this message - so it
	// stays in the left group; only the client label goes to the far side
	actionTitle.innerHTML = `<span class="actionWho">${handleHtml(name, pubkey)}${powBadge}</span>` + clientBadge;
	redrawActionRelayRow();
	// cropped preview of the tapped message, so you can see what you're acting on
	actionPreview.textContent = content;
	actionPreview.hidden = !content;
	// can't DM or block yourself
	const isSelf = pubkey.toLowerCase() === identity.pk.toLowerCase();

	// --- WHICH POPUP, and it is two different tools --------------------------------
	//
	// The two views ask different questions of a message, so they offer different verbs.
	//
	// A focused channel is a conversation: reply, mention, hug, copy, react - the things
	// you do with somebody you are talking to. That is the popup that already existed and
	// it is unchanged.
	//
	// The global feed is not a conversation, it is the open net going past. You are not
	// talking to it; you are deciding who out of it is worth hearing in a room. So it
	// gets a deliberately short set - look at them, look at what they actually sent, put
	// them on the list or take them off, or block them - and nothing that would have you
	// answering the feed line by line.
	//
	// Written as one branch that sets EVERY button rather than as a hide-list, because
	// these elements are shared with the notes popup and with each other: a button left
	// alone here shows whatever the last popup decided, which is how a note once offered
	// to save the previous message's pictures.
	const global = inGlobalFeed();
	if (global) {
		// kept: what it is, who they are, and the two decisions. Translate is a swipe
		// away here, so its button gives its place to copy and save.
		actionTranslate.hidden = true;
		// not from the global feed: a reaction is something you say in a room, and the
		// feed is a window onto other people's rooms. Pills already on a line still
		// show, and still toggle; the popup just does not offer a new one here.
		actionReact.hidden = true;
		actionProfile.hidden = !profilesActive();
		syncJsonAction();
		syncRebroadcastAction();
		syncWhitelistAction(pubkey, isSelf);
		syncWhitelistAdminAction(pubkey, isSelf);
		actionBlock.hidden = isSelf;
		// Hiding one line by hand belongs here as much as it does in a room: it is the
		// manual arm of the text censor, and the censor is one of the two things allowed
		// to take a message out of the feed entirely (the other being block). Offered on
		// ANY message while the censor is on - not just a flagged one - and pointless on
		// a message already put away, which is why it checks.
		actionHide.hidden = !entry || entry.system || isMessageCensored(entry);
		// Reply takes you INTO the message's channel with the reply primed (see
		// startReply) - so it is offered wherever there is a channel to go to.
		actionReply.hidden = !(entry && !entry.system && entry.geo && !entry.guild && entry.id);
		// ...and everything else, which belongs to a room you are in
		actionHug.hidden = true;
		actionSlap.hidden = true;
		// looking at what somebody sent is part of deciding about them: fullscreen stays,
		// and copy / save keep a line from the feed that's gone past
		actionContext.media = savableMediaUrls(content);
		actionCopy.hidden = !content.trim();
		actionSaveMedia.hidden = !actionContext.media.length && !content.trim();
		actionEdit.hidden = true;
		actionDelete.hidden = true;
		actionJoinGeo.hidden = true;
		actionNavigate.hidden = true;
		const tapped = actionContext.entryId ? entries.find((e) => e.id === actionContext.entryId) : null;
		setTranslateAction(tapped && tapped.translation && !tapped.translationHidden);
		syncZapAction(pubkey, isSelf, { global: true });
		startActionParts(section, entry, content);
		actionGate.classList.add("show");
		return;
	}
	// Both whitelists, here as well as in the feed. They were global-only on the
	// reasoning that the feed is where you DECIDE and a channel is where you read the
	// result - which was true while the filter was a fixed fact about the view. It is a
	// switch per view now (see whitelistFilterOn), so a channel can be the raw net and
	// the feed can be filtered, and "decide in one, read in the other" stopped
	// describing anything. A channel is also where the reason to decide usually turns
	// up: somebody says the thing that makes you want them listed, or not, and the
	// answer should be under the message rather than a view away.
	syncWhitelistAction(pubkey, isSelf);
	syncWhitelistAdminAction(pubkey, isSelf);
	actionCopy.hidden = false; // shared with the branch above, so it is set explicitly

	actionBlock.hidden = isSelf;
	// Withdrawing is guild-only and self-only. Guild-only because a guild is a stored
	// kind - the message is sitting on relays to be deleted, where public chat is
	// ephemeral and already gone. Self-only because a withdrawal is signed: a kind 5
	// naming someone else's event is one every honest client, and every relay, ignores.
	actionDelete.hidden = !(inGuild && isSelf && actionContext.entryId);
	// Your own chat messages only, and that is not merely a ui courtesy - a reader
	// refuses an edit that is not signed by the message's author (see applyEdit), so
	// offering the button on somebody else's row would offer an action that every
	// client on the network, including this one, throws away.
	actionEdit.hidden = !(isSelf && actionContext.entryId && entry && !entry.system);
	// Offered for any message with something in it - yours or anyone else's. A
	// message carrying pictures saves the pictures (just their urls, so there's
	// nothing to own); one that's only text saves the text.
	// pictures and videos both - a video message used to save as a tile of its text
	actionContext.media = savableMediaUrls(content);
	actionProfile.hidden = !profilesActive(); // see the notes popup
	syncJsonAction();
	syncRebroadcastAction();
	// reactions hang off a stored entry: without one there is nothing to hang them on
	actionReact.hidden = !actionContext.entryId;
	actionSaveMedia.hidden = !actionContext.media.length && !content.trim();
	// Offered on ANY message while the text censor is on - not just a flagged one.
	// The profanity list is a guess at what you'd rather not see; this is you saying
	// so directly. Pointless on a message already put away, which is why it checks.
	actionHide.hidden = !entry || entry.system || isMessageCensored(entry);
	// restore the chat-only actions (a preceding note popup may have hidden them)
	actionReply.hidden = false;
	actionHug.hidden = false;
	actionSlap.hidden = false;
	actionJoinGeo.hidden = true; // notes-only action
	actionNavigate.hidden = true; // ...and so is navigating to one
	// translation runs on-device; hide it where it cannot, or
	// when there's no real message text / no stored entry to attach the result to.
	actionTranslate.hidden = !translateAvailable() || !content.trim() || !actionContext.entryId;
	// once translated, the button offers to hide it again (a clean toggle)
	const tappedEntry = actionContext.entryId ? entries.find((e) => e.id === actionContext.entryId) : null;
	setTranslateAction(tappedEntry && tappedEntry.translation && !tappedEntry.translationHidden);
	syncZapAction(pubkey, isSelf);
	startActionParts(section, entry, content);
	actionGate.classList.add("show");
}

// --- the whitelist button ---------------------------------------------------------
//
// Two places offer it: the message popup, reached from a line in the feed, and the
// profile card, reached from the person. Each has its own pair of elements and both go
// through the functions below, so the label, the red state, the tooltip and the
// one-at-a-time rule are decided once.
const wlActionEls = { local: actionWhitelist, admin: actionWhitelistAdmin };
const wlProfileEls = { local: profileWhitelist, admin: profileWhitelistAdmin };
//
// One button that flips, rather than an add and a remove: they are the same decision
// seen from two sides, and a pair would mean one of them is always the wrong one to
// press. The label says what pressing it WILL DO; the tooltip says where the current
// answer came from, which is the part a reader cannot infer - "on the list" reads the
// same whether you put them there or the instance did.
// Both surfaces that offer this - the message popup and the profile card - pass their
// own pair of buttons. One rule, dressed twice: a second copy of "which label, which
// colour, which tooltip" is a second chance for the two to drift apart, and they are the
// same decision wherever it is taken.
function syncWhitelistAction(pubkey, isSelf, els = wlActionEls) {
	const actionWhitelist = els.local;
	// There is nothing to decide about yourself: you are exempt from the channel filter
	// (see entryVisible), so a button here would be a switch wired to nothing.
	//
	// For everybody else it is ALWAYS offered. It used to hide while the whitelist
	// filter was off, on the theory that the list changed nothing then - but building
	// the list is how a reader gets to the point of turning the filter on, and the
	// list does more than the filter (the channels page ranks your people first).
	actionWhitelist.hidden = !!isSelf;
	if (isSelf) return;
	const on = isWhitelisted(pubkey);
	const source = whitelistSource(pubkey);
	actionWhitelist.dataset.labelKey = on ? "actions.whitelist_remove" : "actions.whitelist_add";
	actionWhitelist.textContent = t(actionWhitelist.dataset.labelKey);
	// Red in one direction only. The button lives in the danger group at the foot (see
	// index.html), and unwhitelisting belongs there - it takes somebody out of your
	// rooms. Adding takes nothing away from anybody, so it wears the ordinary colour:
	// a red button for a harmless action teaches the reader to discount the colour,
	// which is the one thing the whole grouping rule is protecting.
	actionWhitelist.classList.toggle("danger", on);
	actionWhitelist.title =
		source === "server" ? t("actions.whitelisted_server")
		: source === "favorite" ? t("actions.whitelisted_favorite")
		: source === "local-allow" ? t("actions.whitelisted_local")
		: source === "local-deny" ? t("actions.whitelist_denied")
		: "";
	actionWhitelist.dataset.state = on ? "on" : "off";
}

// Flip it, and say so in the feed.
//
// The system line exists for the case where nothing on screen changes, which is the
// ordinary one in the global feed: the feed is where you DECIDE, so by default taking
// somebody off the list must not hide them from it, and without a word about it the
// button would look broken.
//
// A focused channel is the opposite - the row appears or disappears under your thumb -
// and a reader who has turned WL on for the feed has asked for that behaviour there
// too. So the repaint runs in every view rather than in one, and the sentence is worth
// printing in all of them: it is the confirmation when the view is unchanged, and the
// name of what just happened when it is not.
function toggleTappedWhitelist() {
	const ctx = actionContext;
	closeActionPopup();
	if (!ctx || !ctx.pubkey) return;
	applyWhitelistToggle(ctx.pubkey, ctx.name);
}

// The decision itself, with no opinion about which surface asked. The profile card
// calls this too - the popup's half of the old function was closing the popup, which
// is the one part that is not about the whitelist at all.
function applyWhitelistToggle(pubkey, name = "") {
	const now = toggleWhitelist(pubkey);
	const who = clipText(name || displayNameForPubkey(pubkey), 24);
	appendSystem(t(now ? "system.whitelist_added" : "system.whitelist_removed", { name: who }));
	rerenderTerminal();
	refreshFaces();
	return now;
}

// --- and the same decision made for the whole instance ----------------------------
//
// THE OTHER LIST. Everything above is the reader's own; this one is the default the
// deployment ships to everybody who has no opinion yet (see nostr/whitelist.js).
// Two buttons rather than a mode switch on one, because they are two different lists and a
// control that quietly changed WHOSE list it edits is the kind of thing an operator
// discovers by having done the wrong one.
//
// It was `/whitelist add <npub>`, which meant leaving the conversation, finding the
// key, pasting it, and getting the verb right - for a decision you make while looking
// at the message that prompted it. The person is already under your thumb; the command
// was the long way round to the same fetch.
//
// THE STAR is the one from /help, and means the one thing there: admin only. It is
// appended here rather than carried in the string so the pair reads as one label with a
// marker on it - "whitelist" and "whitelist*" - and so a translation cannot mislay it.
//
// TWO GATES, and they do different jobs. Developer mode decides whether the button is
// DRAWN, which is the reader saying they want the machinery on screen; being an admin
// decides whether it is drawn AT ALL, and is a claim the api makes, not this client.
// Neither is the authority: /api/whitelist verifies the signature and checks the
// allow-list on every request, so the worst a wrong answer here can do is offer a
// button that comes back refused.
function syncWhitelistAdminAction(pubkey, isSelf, els = wlActionEls) {
	const actionWhitelist = els.local;
	const actionWhitelistAdmin = els.admin;
	const offer = !isSelf && !!pubkey && iAmAdmin && getDevMode();
	actionWhitelistAdmin.hidden = !offer;
	// ONE WHITELIST BUTTON AT A TIME, and the admin one wins where it is offered.
	//
	// Two buttons a character apart, both reading "whitelist", both doing something to a
	// list - the pair was adjacent so it would read as one decision at two scopes, and
	// what it actually read as was a chance to press the wrong one. An operator with
	// developer mode on is here to edit the INSTANCE's list; their own is the thing they
	// can do from any client, any time, by turning developer mode off.
	//
	// Called after syncWhitelistAction, which is what lets this overrule it.
	if (offer) actionWhitelist.hidden = true;
	if (!offer) return;
	// The SERVER's list only. Deliberately not isWhitelisted, which folds in the local
	// verdict and your favorites - this button edits a file, and it has to report what
	// is in the file rather than what you would see.
	const on = serverAllows(pubkey);
	actionWhitelistAdmin.dataset.labelKey = on ? "actions.whitelist_remove" : "actions.whitelist_add";
	actionWhitelistAdmin.dataset.labelMark = "*";
	actionWhitelistAdmin.textContent = t(actionWhitelistAdmin.dataset.labelKey) + "*";
	actionWhitelistAdmin.classList.toggle("danger", on);
	actionWhitelistAdmin.title = t(on ? "actions.whitelist_admin_on" : "actions.whitelist_admin_off");
	actionWhitelistAdmin.dataset.state = on ? "on" : "off";
}

// The pair used to be reordered here when their red states disagreed, to keep every
// danger button in one run at the foot (see index.html). That was real - somebody on
// YOUR list who is not on the instance's put a green button between two red ones - and
// it is unreachable now: the admin button hides the local one wherever it is offered, so
// the two are never on screen together and there is no pair to order. The rule it served
// is still the rule; it just has nothing to arbitrate here any more.

// One request, and the refusals are /censor's word for word - it is the same shape of
// thing (an admin editing a file every client picks up on its next load) and two sets
// of words for one failure would be two things to keep true.
async function postAdminWhitelist(action, pubkey, extra = null) {
	if (!apiAvailable) return { status: "noapi" };
	try {
		const body = new TextEncoder().encode(JSON.stringify({ action, pubkey, ...(extra || {}) }));
		const url = new URL(`${API_BASE}/api/whitelist`, location.href).toString();
		const authorization = await nip98Header({ url, method: "POST", bytes: body, sk: identity.sk });
		const res = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: authorization },
			body,
		});
		const out = await res.json().catch(() => ({ status: "failed" }));
		// 401 and 403 are different problems and do not share a message - "we could not
		// tell who you are" and "we know exactly who you are and you are not an admin"
		// send a reader looking in two different places.
		if (res.status === 401) out.status = "unverified";
		else if (res.status === 403) out.status = "forbidden";
		return out;
	} catch {
		return { status: "failed" };
	}
}

async function toggleTappedWhitelistAdmin() {
	const ctx = actionContext;
	closeActionPopup();
	if (!ctx || !ctx.pubkey) return;
	return applyWhitelistAdminToggle(ctx.pubkey);
}

// ...and the same split for the admin one. See applyWhitelistToggle.
async function applyWhitelistAdminToggle(ctxPubkey) {
	const ctx = { pubkey: ctxPubkey };
	const adding = !serverAllows(ctx.pubkey);
	const out = await postAdminWhitelist(adding ? "add" : "remove", ctx.pubkey);
	if (out.status === "noapi") return void appendSystem(t("system.censor_no_api"));
	if (out.status === "admin") return void appendSystem(t("system.whitelist_default_admin"));
	if (out.status === "unverified") return void appendSystem(t("system.censor_unverified"));
	if (out.status === "forbidden") {
		// The key we JUDGED comes back with the refusal, and the size of the list it was
		// judged against. "You are not an admin" answers the wrong question when two keys
		// are involved, and a list of zero means the api is not reading the file that was
		// edited - a different problem with the same symptom.
		const seen = typeof out.pubkey === "string" ? out.pubkey.slice(0, 8) : "";
		const n = Number.isFinite(out.authorized) ? out.authorized : -1;
		if (!seen) appendSystem(t("system.censor_forbidden"));
		else if (n === 0) appendSystem(t("system.censor_forbidden_empty", { key: seen }));
		else if (n > 0) appendSystem(t("system.censor_forbidden_of", { key: seen, n }));
		else appendSystem(t("system.censor_forbidden_as", { key: seen }));
		return;
	}
	if (["added", "known", "removed", "absent"].includes(out.status)) {
		// Re-read rather than patched in: the file is the source of truth and an
		// operator may have edited it by hand since this client last looked. The repaint
		// is what makes the button feel like it did something - nothing on screen changes
		// in the global feed by design.
		// ...and re-dress whatever is on screen once it lands. The popup never needed
		// this - it closes on the tap, so a stale label has nowhere to appear - but the
		// profile card stays open, and syncing only before the refresh left its button
		// reading "whitelist*" on somebody it had just listed.
		refreshServerWhitelist().then(() => {
			rerenderTerminal();
			syncProfileWhitelist();
		});
		// `whitelist_default_*`, not `whitelist_*`. The reader's own list has its own
		// pair of added/removed strings, and the two once collided in one object literal
		// where the last definition silently won - so this printed the popup's sentence
		// with an empty name in it.
		appendSystem(t(`system.whitelist_default_${out.status}`, { n: out.count ?? 0 }));
		return;
	}
	appendSystem(t("system.censor_failed"));
}

// --- developer mode: the signed event ---------------------------------------------
//
// Two conditions, and both are about honesty rather than tidiness. Developer mode is
// the reader asking to see the protocol; a source event is us actually having one to
// show. A system line was written by this client and never signed by anybody, and a
// note restored from the local cache was verified when it first arrived but its wire
// form was not kept (see notes.js) - in both cases there is a JSON we could invent
// from what we have, and inventing it is the one thing this button must not do.
// Only kinds this client knows where to send: chat to the relays near its geohash,
// notes to those plus the general relays. Anything else (a stream message, a guild's
// sealed event) has a home of its own this would not reach.
//
// And only YOUR OWN events - signed by the key this client holds now. Nostr would
// let anybody re-send anybody's signed event (the signature is the author's either
// way), but keeping somebody else's words in circulation is their call, not ours: a
// message they let fade, or posted somewhere on purpose, should not be carried on by
// a stranger's button. Messages from a key you have rotated away from are not
// recognised as yours any more, so they are not offered either.
function syncRebroadcastAction() {
	const raw = actionContext && actionContext.raw;
	const k = raw ? raw.kind : -1;
	actionRebroadcast.hidden = !((k === CHAT_KIND || k === NOTE_KIND) && isOwnEvent(raw));
}

// REBROADCAST: the event as it was signed, sent out again. Other nostr clients call
// this "broadcast" - it is not a repost and makes nothing new, so the id and signature
// are unchanged and every reader who already has it simply drops the duplicate. What it
// is for is reach: a message the relays near you never got, or a note fallen off the
// relays that held it.
//
// Re-checked before it goes anywhere: the event came from a relay, and this client
// does not hand on anything it would not itself have accepted.
async function rebroadcastTapped() {
	const ev = actionContext && actionContext.raw;
	closeActionPopup();
	if (!ev || !isOwnEvent(ev) || !verifyEvent(ev)) return;
	if (ev.kind === CHAT_KIND) {
		// through the sockets already open, aimed like an original send (see deliver):
		// the relays nearest the channel the message is in. Relays acknowledge nothing
		// for an ephemeral kind, so the honest count is how many it was handed to.
		const geo = channelKeyOf(ev);
		const keys = geo && !isNamedChannel(geo) ? nearestRelayKeys(geo, PUBLISH_NEAREST) : [];
		const n = pool.broadcast(ev, keys.length ? new Set(keys) : null);
		appendSystem(n ? t("system.rebroadcast_sent", { n, count: n }) : t("system.rebroadcast_none"));
		return;
	}
	if (ev.kind === NOTE_KIND) {
		// the relays near the note's own place, and the general ones nostr clients read
		// notes from - the same two worlds the notes sheet reads (see notes.js)
		const g = getGeohash(ev);
		// one url per RELAY, not per spelling: the two lists can name the same relay with
		// and without a trailing slash, and each spelling opened its own socket and was
		// counted again when it answered
		const byKey = new Map();
		for (const u of [...(g ? geoRelaysFor(g).slice(0, 10) : []), ...authorNotesRelays()]) {
			const k = relayKey(u);
			if (k && !byKey.has(k) && !isRelayBlocked(u)) byKey.set(k, u);
		}
		const relays = [...byKey.values()];
		const n = await publishToRelays(ev, relays);
		appendSystem(n ? t("system.rebroadcast_accepted", { n, count: n }) : t("system.rebroadcast_none"));
	}
}

function syncJsonAction() {
	actionJson.hidden = !actionContext || !actionContext.raw;
}

// --- THE READER'S OWN RELAY BLOCKS --------------------------------------------------
//
// A relay carrying a flood is a transport problem, and until now the only answer to it
// was /blacklist, which is an ADMIN verb: it writes a file that every client on the
// instance picks up. That is the operator deciding for everybody. This is the same
// decision at the only other scope that makes sense - one reader, this browser - and
// the two never touch: the instance list arrives wholesale from the file and is
// replaced wholesale, and this one lives in localStorage. An operator un-blacklisting
// a relay does not un-block it for somebody who blocked it themselves.
//
// WHAT A BLOCK ACTUALLY DOES, and it is both halves or it is nothing:
//
//   the events    isRelayBlocked is the first thing ingestEvent asks, so anything
//                 already in flight on an open socket is refused. This is also the
//                 only half that exists in assist mode, where we hold no sockets and
//                 the relay name on the event is all there is to go on.
//   the socket    the relay comes out of allRelays and the pool is retargeted, so we
//                 stop asking it for anything at all.
// FOR THIS SESSION ONLY, and that is the whole weight of the decision. A reload brings
// every relay back and nothing is written down: this is a tap taken about one annoying
// minute of traffic, not a verdict on a relay, and a one-tap verdict that outlives the
// reason for it is how somebody ends up permanently cut off from half the network
// without remembering why.
//
// So the set lives in relayblock.js and nowhere else. There is deliberately no load:
// starting clean IS the feature.
const STORAGE_RELAY_BLOCK_KEY = "glub_relayblock";

// One-time tidy-up. A previous build persisted this list, so anybody who used it then
// has entries sitting in localStorage that nothing reads any more. Removed rather than
// left: dead storage that looks like a setting is worse than no setting, and somebody
// reading their own devtools should not find a relay blocklist that does nothing.
function forgetStoredRelayBlocks() {
	try {
		localStorage.removeItem(STORAGE_RELAY_BLOCK_KEY);
	} catch {}
}

// Re-derive the relay set and reconnect around it. Called after either direction of a
// change, because adding and removing both end with "the set we are holding is not the
// set we should be holding".
//
// Rebuilt from allRelaysFull rather than filtered in place: filtering `allRelays` in
// place can never put a relay BACK when it is unblocked, and an unblock that needs a
// reload to take effect is one people will report as broken.
//
// The reconnect differs by mode and this has to ask, not assume. enterRelayMode sets
// liveSource to "relays" and closes the assist stream - calling it while assist is
// working would kick the reader off the api to apply a relay block, which is a much
// bigger change than they asked for. In assist mode the sockets are send-only and
// retargetBroadcast is the thing that owns them.
function applyRelayBlocks() {
	if (allRelaysFull.length) allRelays = withoutBlockedRelays(allRelaysFull);
	// Either path walks the pool and hangs up whatever is no longer a candidate - see
	// _retarget in relayPool.js, which closes every held socket outside the new list.
	if (liveSource === "assist") {
		retargetBroadcast();
		renderTopbar();
	} else {
		enterRelayMode();
	}
	// ...AND THE HISTORY ALREADY ON SCREEN, which is what makes this feel like
	// disconnecting rather than like muting.
	//
	// Filtering only new arrivals left the reason you pressed the button sitting in the
	// feed: a flood is hundreds of rows that are already drawn, and dropping the relay
	// without dropping them is a fix you cannot see. So the whole transcript is redrawn
	// through entryVisible, which now refuses rows whose relay is disconnected.
	//
	// Nothing is deleted - see the note in entryVisible. This runs in BOTH directions:
	// the same call after /unblockrelay brings those rows back, because they never left
	// the array.
	rerenderTerminal();
}

// Draw the relay caption and the block-relay button for whatever the open popup is
// about. One function called by all three openers (message, note, dm) rather than
// three copies, because they SHARE the gate: a label set by one and not cleared by
// the next would caption a dm with the relay of the message you tapped before it.
//
// Both are driven by the same fact and so cannot disagree - if there is no relay to
// name there is nothing to block either.
function redrawActionRelayRow() {
	const url = (actionContext && actionContext.relay) || "";
	const host = relayHost(url);
	actionRelay.textContent = host;
	actionRelayRow.hidden = !host;
	if (host) prefixLocality(actionRelay, url, actionContext);

	// The button needs a real relay, not just a label. The api's markers render as
	// words ("via the api", "the glub bot") and cannot be dropped - relayKey refuses
	// them - so offering the button there would be offering a no-op.
	const droppable = !!url && !relayKey(url).startsWith("api:") && !!relayHost(url);
	// ...and no point offering it for one already dropped. A reader looking at a row
	// that arrived BEFORE the disconnect would otherwise be invited to repeat it.
	const already = droppable && isRelayBlocked(url);
	actionDisconnectRelay.hidden = !droppable || already;
	// The label is static markup now ("disconnect relay", via data-i18n) rather than
	// built here. It named the host until the caption moved to the TOP of this card,
	// where it is the first thing read - saying it twice made the widest button in the
	// popup out of the least final thing in the red group.
}

function openJsonView() {
	const raw = actionContext && actionContext.raw;
	if (!raw) return;
	// Both fields read out BEFORE anything closes: closeActionPopup nulls
	// actionContext, so anything still reaching into it below this line is reaching
	// into null.
	//
	// Where this copy came from, or nothing at all. Hidden rather than filled with a
	// placeholder: "unknown" next to an event is a claim that we looked and could not
	// tell, and the cases that land here are ones where there was never a relay in the
	// story to begin with. An absent caption says that correctly by saying nothing.
	const host = relayHost(actionContext.relay);
	// closed FIRST, so the two gates are never both showing - the same order the
	// reaction picker opens in, for the same reason
	closeActionPopup();
	showJsonView(raw, host);
}

actionJson.addEventListener("click", openJsonView);
actionRebroadcast.addEventListener("click", rebroadcastTapped);

// copy the tapped message's text to the clipboard
async function copyTappedMessage() {
	const text = actionContext && actionContext.content;
	// said where the reader is looking: from a stream's room the feed is behind the page
	const say = actionContext && actionContext.live ? liveChatNote : appendSystem;
	closeActionPopup();
	if (!text) return;
	try {
		await navigator.clipboard.writeText(text);
		say(t("system.msg_copied"));
	} catch {
		say(t("system.copy_failed"));
	}
}

// send a hug/slap emote into the tapped message's channel. other-user emotes use
// bitchat's exact wording (so native clients recognize them); self-emotes use our
// own comedic templates.
function sendEmote(kind) {
	const ctx = actionContext;
	closeActionPopup();
	if (!ctx || (!ctx.geo && !ctx.guild && !ctx.dm)) return;
	const me = clipText(name || "anon", 24);
	const them = clipText(ctx.name || "anon", 24);
	const isSelf = ctx.pubkey.toLowerCase() === identity.pk.toLowerCase();
	const key = `emote.${kind}${isSelf ? "_self" : ""}`;
	const text = t(key, { me, them });
	// in a thread it goes to the one person it is about, sealed like anything else
	// said in there
	if (ctx.dm) {
		sendDmText(ctx.dm, text);
		return;
	}
	// an emote aimed at someone in a guild stays sealed in the guild - it names both
	// of you, so publishing it would announce the room's membership as well as its
	// name. guildSend only reaches the tuned guild, which is the only one whose
	// messages are on screen to act on.
	if (ctx.guild && focusedGuild && focusedGuild.freq === ctx.guild) guildSend(text);
	else if (ctx.geo) transmit(text, ctx.geo);
}

function closeActionPopup() {
	actionGate.classList.remove("show");
	actionContext = null;
	actionParts = null;
	actionRail.hidden = true; // never carried over to a popup that opens whole
	// Cleared on the way out as well as set on the way in. Three openers share this
	// gate and one of them might one day not call redrawActionRelayRow; a stale host
	// left in the row would then caption the next popup with the previous message's
	// relay, and a "block relay" button would offer to block it.
	actionRelay.textContent = "";
	actionRelayRow.hidden = true;
	actionDisconnectRelay.hidden = true;
}

// Where a side channel message should go right now, mirroring how a typed
// message is routed. Explicit `to` wins so a feature can answer into the place a
// message came FROM rather than wherever the reader has since wandered.
function sideTarget(to) {
	if (to && (to.geo || to.guild || to.dm || to.live)) return to;
	if (dmHasTheFloor()) return { dm: activeDmPubkey };
	if (focusedGuild) return { guild: focusedGuild.freq };
	if (focusedGeo) return { geo: focusedGeo };
	return null;
}

// --- chat reactions through the outbox ----------------------------------------------
// A reaction is one small event, and on a bad connection the one send it used to get
// was often onto no socket at all - so it is held in nostr/outbox.js and re-sent, the
// identical signed event, until relays confirm it, the same as a note reaction. Kept
// across reloads too. The pill shows dashed while it is still going out.

// where a channel's events belong: the relays nearest its geohash (what deliver aims
// at), or for a %named room - which has no geography - the sockets we hold
function chatRelaysFor(geo) {
	if (geo && !isNamedChannel(geo)) {
		const keys = new Set(nearestRelayKeys(geo, PUBLISH_NEAREST));
		const urls = allRelays.map((r) => r.url).filter((u) => keys.has(relayKey(u)));
		if (urls.length) return urls;
	}
	return poolUrls();
}

function poolUrls() {
	return [...pool.sockets.keys()].filter((u) => !isRelayBlocked(u)).slice(0, 12);
}

// declarations, not consts: reaction rows can be drawn before this line has run
function reactTag(messageId, emoji) {
	return `${messageId}|${emoji}`;
}
function sideReactTag(d) {
	return d && d.e && d.k ? reactTag(d.e, d.k) : "";
}

// Every side channel event is queued - reactions and edits alike. A reaction is an
// absolute on/off with its own stamp, so a newer one for the same message and emoji
// replaces an older one still going out; an edit is kept as sent.
function sideTagFor(type, data) {
	return type === REACTION_TYPE ? sideReactTag(data) : "";
}
function queueSide(type, event, relays, data, sentNow) {
	const tag = sideTagFor(type, data);
	outbox.enqueue(event, relays, { sentNow, tag, supersede: !!tag, ttlMs: CHAT_OUTBOX_TTL_MS });
}

// a send confirmed, or a new one queued: the pills it concerns catch up
// The tags that were held last time as well as now: a confirmed send leaves the queue,
// and its pill is exactly the one that needs to stop looking pending.
let outboxTagsSeen = new Set();
reactionOutbox.onChange(() => {
	const now = new Set(reactionOutbox.tags());
	for (const tag of new Set([...outboxTagsSeen, ...now])) {
		const id = tag.slice(0, tag.lastIndexOf("|"));
		if (id && /\|/.test(tag)) repaintReactions(id);
	}
	outboxTagsSeen = now;
});

// Send one. Returns true if it was handed to a transport - false means there was
// nowhere to send it (the global view addresses no room), which callers should
// treat as "not delivered" rather than ignore.
function sendSide(type, data, to = null) {
	const target = sideTarget(to);
	if (!target) return false;
	try {
		// A STREAM'S ROOM: the same envelope, scoped by the room's "a" tag rather than a
		// geohash, and published through the room's own sockets - which is where the
		// other glub readers of that stream are listening (see onLiveSide).
		if (target.live) {
			if (!liveRoom || liveRoomAddress !== target.live) return false;
			const event = signEvent(buildLiveSide({ address: target.live, content: encodeSide(type, data) }), identity.sk);
			const sent = liveRoom.publish(event);
			// a reaction is held and re-sent until relays take it (nostr/outbox.js), so a
			// room with no open socket right now is a delay, not a failure
			queueSide(type, event, [...liveRoomRelays, ...poolUrls()], data, sent > 0);
			dispatchSide({ v: 1, t: type, d: data === undefined ? {} : data }, {
				pubkey: identity.pk, id: event.id, createdAt: event.created_at,
				scope: { live: target.live }, mine: true, target: "",
			});
			return true;
		}
		if (target.dm) {
			// the rumor content is the envelope verbatim; the dm ingest recognises it
			// and routes it instead of drawing it as a bubble
			return sendDmText(target.dm, encodeSide(type, data), { side: true, outboxTag: sideTagFor(type, data) });
		}
		if (target.guild) {
			if (!focusedGuild || focusedGuild.freq !== target.guild || !guildClient) return false;
			// `s` marks the payload as side channel rather than speech. `t` is kept
			// because the guild ordering logic reads it on every payload.
			const res = guildClient.post({ s: { v: 1, t: type, d: data === undefined ? {} : data }, t: Date.now() });
			if (!res) return false;
			const { home = [], bridge = [] } = guildRelaysFor(target.guild);
			queueSide(type, res.event, [...home, ...bridge], data, res.relays > 0);
			// deliver our own to ourselves immediately, exactly as guildSend echoes a
			// message locally - a reaction you can't see until a relay hands it back
			// feels broken
			dispatchSide({ v: 1, t: type, d: data === undefined ? {} : data }, {
				pubkey: identity.pk, id: res.event.id, createdAt: res.event.created_at,
				scope: { guild: target.guild }, mine: true, target: "",
			});
			return true;
		}
		const unsigned = buildSideEvent({
			type, data, geohash: target.geo, pk: identity.pk,
			tags: to && to.eventId ? [targetTag(to.eventId)] : [],
		});
		const event = signEvent(unsigned, identity.sk);
		deliver(event);
		queueSide(type, event, chatRelaysFor(target.geo), data, true);
		// same local echo as the guild path, and for the same reason
		dispatchSide({ v: 1, t: type, d: data === undefined ? {} : data }, {
			pubkey: identity.pk, id: event.id, createdAt: event.created_at,
			scope: { geo: target.geo }, mine: true, target: (to && to.eventId) || "",
		});
		return true;
	} catch {
		return false; // a malformed envelope is a programming error, not a crash
	}
}

// the pills under a message. Empty string when there are none, so a message with
// no reactions carries no extra markup at all.
// who wrote the message a set of pills belongs to - chat entry or dm bubble
function messageAuthorPubkey(messageId) {
	const entry = entries.find((e) => e.id === messageId);
	if (entry && entry.pubkey) return entry.pubkey;
	const live = liveChatMsgs.find((m) => m.id === messageId);
	if (live && live.pubkey) return live.pubkey;
	for (const conv of conversations.values()) {
		const m = conv.messages.find((x) => x.id === messageId);
		if (m) return m.mine ? identity.pk : conv.pubkey;
	}
	return identity.pk;
}

function reactionRowHtml(messageId, { author = "" } = {}) {
	const list = reactions.summary(messageId, identity.pk);
	if (!list.length) return "";
	// Tinted the way a mention highlight is - pubkeyColor/pubkeyTint applied
	// inline - but keyed on the MESSAGE'S AUTHOR, not on whoever reacted.
	//
	// A color in this client belongs to a person and follows them across
	// everything that is theirs: their handle, their #tag, their message body, the
	// highlight when they mention you. The reactions sitting under their message
	// are part of that message's furniture, so they wear the same color. Keying
	// them to the reactor instead would mean the same row changed color depending
	// on who was looking at it, which is the opposite of a stable identity.
	const owner = author || messageAuthorPubkey(messageId);
	const mineColor = pubkeyColor(owner);
	const mineTint = pubkeyTint(owner);
	const pills = list
		.map((r) => {
			const style = r.mine ? ` style="color:${mineColor};background:${mineTint}"` : "";
			// faded while ours is still on its way to the relays (nostr/outbox.js)
			const pending = r.mine && reactionOutbox.pendingTag(reactTag(messageId, r.emoji)) ? ` pending" title="${escapeHtml(t("notes.reaction_sending"))}` : "";
			return (
				`<button class="reactPill${r.mine ? " mine" : ""}${pending}" type="button"${style}` +
				` data-react-msg="${escapeHtml(messageId)}" data-react-emoji="${escapeHtml(r.emoji)}"` +
				` aria-pressed="${r.mine ? "true" : "false"}">` +
				`<span class="reactGlyph">${escapeHtml(r.emoji)}</span>` +
				`<span class="reactCount">+${r.count}</span>` +
				`</button>`
			);
		})
		.join("");
	return `<span class="reactRow">${pills}${reactorsPillHtml("data-react-who", messageId)}</span>`;
}

// The "..." on the end of a reaction row: who reacted, with what. `attr` says which
// store to read (chat's side channel or a location note's kind 7s).
function reactorsPillHtml(attr, id) {
	return (
		`<button class="reactPill reactMore" type="button" ${attr}="${escapeHtml(id)}"` +
		` aria-label="${escapeHtml(t("actions.reactors_title"))}"><span class="reactGlyph">...</span></button>`
	);
}

// A name for somebody in the list. Whatever this client knows them by - a profile,
// their chat handle, a DM - and on a note sheet the nickname on any note they left
// there: bitchat signs a place's notes and reactions with a key of their own for that
// place, which usually has no profile at all, but often has a note with an "n" tag.
function reactorName(pk, fromNotes) {
	if (pk === String(identity.pk).toLowerCase() && (name || "").trim()) return name.trim(); // you
	const known = knownMentionName(pk);
	if (known) return known;
	if (fromNotes && notesClient) {
		const n = (notesClient.getState().notes || []).find((x) => String(x.pubkey).toLowerCase() === pk && (x.name || "").trim());
		if (n) return n.name.trim();
	}
	return displayNameForPubkey(pk);
}

// Oldest first, one line per reaction: what, who, when. A count per emoji sits on top
// so the totals are still there at a glance without scrolling the whole history.
function openReactorsList(log, fromNotes) {
	if (!log.length) return;
	const counts = new Map();
	for (const r of log) counts.set(r.emoji, (counts.get(r.emoji) || 0) + 1);
	const summary = [...counts]
		.map(([emoji, n]) => `<span class="reactorsTally"><span class="reactGlyph">${escapeHtml(emoji)}</span>${n}</span>`)
		.join("");
	reactorsList.innerHTML =
		`<div class="reactorsGroup">${summary}</div>` +
		log
			.map(
				(r) =>
					`<button type="button" class="reactorsWho" data-reactor="${escapeHtml(r.pubkey)}">` +
					`<span class="reactGlyph">${escapeHtml(r.emoji)}</span>` +
					`<span class="reactorsName" style="color:${pubkeyColor(r.pubkey)}">${handleHtml(reactorName(r.pubkey, fromNotes), r.pubkey)}</span>` +
					(r.at ? `<span class="reactorsWhen">${escapeHtml(formatAgo(r.at))}</span>` : "") +
					`</button>`,
			)
			.join("");
	reactorsList.scrollTop = 0;
	reactorsGate.classList.add("show");
}

function closeReactorsList() {
	reactorsGate.classList.remove("show");
	reactorsList.innerHTML = "";
}

// Caught at the document, in the capture phase, so it wins over whatever row the pill
// sits in - a chat line, a DM, a live chat line, a note - each of which would otherwise
// take the tap as "open this message's popup".
document.addEventListener(
	"click",
	(e) => {
		const chatMore = e.target.closest?.("[data-react-who]");
		const noteMore = !chatMore && e.target.closest?.("[data-note-react-who]");
		if (!chatMore && !noteMore) return;
		e.preventDefault();
		e.stopPropagation();
		if (chatMore) openReactorsList(reactions.log(chatMore.getAttribute("data-react-who")), false);
		else if (noteReactions()) openReactorsList(noteReactions().reactionLog(noteMore.getAttribute("data-note-react-who")), true);
	},
	true,
);
reactorsClose.addEventListener("click", closeReactorsList);
reactorsGate.addEventListener("click", (e) => {
	if (e.target === reactorsGate) return closeReactorsList();
	const who = e.target.closest("[data-reactor]");
	if (!who) return;
	const pk = who.getAttribute("data-reactor");
	closeReactorsList();
	openMentionedProfile(pk);
});

function applyWireReaction(ev, wire) {
	const geo = channelKeyOf(ev) || "";
	const ids = entries.filter((e) => !e.system && e.geo === geo && e.id).map((e) => e.id);
	applyWireReactionIn(geo, ids, wire, ev);
}

// `scope` names the room (a channel key, or "dm:<pubkey>"), `ids` the messages in it
function applyWireReactionIn(scope, ids, wire, ev) {
	const target = ids.find((id) => wireMatches(id, wire.short));
	if (!target) {
		// relays backfill newest first, so a reaction routinely lands before its
		// message; held until it shows up (bitchat simply hides ones that never do)
		if (wirePending.length >= WIRE_PENDING_MAX) wirePending.shift();
		wirePending.push({ geo: scope, short: wire.short, emoji: wire.emoji, ev });
		return;
	}
	countWireToggle(target, wire.emoji, ev);
}

function dmThreadIds(pubkey) {
	const conv = conversations.get(String(pubkey || "").toLowerCase());
	return conv ? conv.messages.map((m) => m.id) : [];
}

function countWireToggle(messageId, emoji, ev) {
	const pubkey = String(ev.pubkey).toLowerCase();
	const key = `${messageId}|${emoji}|${pubkey}`;
	let rec = wireToggles.get(key);
	if (!rec) {
		if (wireToggles.size >= WIRE_REACT_MAX) wireToggles.delete(wireToggles.keys().next().value);
		wireToggles.set(key, (rec = { ids: new Set(), maxTs: 0, bias: 0 }));
	}
	if (rec.ids.has(ev.id)) return;
	rec.ids.add(ev.id);
	rec.maxTs = Math.max(rec.maxTs, (Number(ev.created_at) || 0) * 1000);
	// the event's second, plus the toggle count, so a later toggle always outranks the
	// one before it in the store even when both landed in the same second
	if (reactions.apply({ messageId, emoji, pubkey, on: wireOn(rec), ts: rec.maxTs + rec.ids.size })) {
		repaintReactions(messageId);
		scheduleSaveReactions();
	}
}

// a message just arrived: anything that was waiting for it
function claimWireReactions(entry) {
	if (!wirePending.length || !entry.id) return;
	for (let i = wirePending.length - 1; i >= 0; i--) {
		const p = wirePending[i];
		if (p.geo !== entry.geo || !wireMatches(entry.id, p.short)) continue;
		wirePending.splice(i, 1);
		countWireToggle(entry.id, p.emoji, p.ev);
	}
}

// Ours, in bitchat's form. A send is always a toggle on the wire, so it is only sent
// when it would actually change what we show - and if the toggle it undoes never
// reached us (a reaction restored from the local cache, say), the parity is nudged so
// our own view still lands where the tap meant.
function sendWireReaction(messageId, emoji, on, geo, dm = "") {
	if (!messageId || (!geo && !dm)) return false;
	const pk = String(identity.pk).toLowerCase();
	const key = `${messageId}|${emoji}|${pk}`;
	const payload = `[react:${messageId.slice(0, 8)}:${emoji}]`;
	let sent;
	if (dm) {
		// a DM has no echo to count, so ours is counted here, as the message it is
		const id = sendDmText(dm, payload, { reaction: true, outboxTag: reactTag(messageId, emoji), toggle: true });
		if (!id) return false;
		countWireToggle(messageId, emoji, { id, pubkey: pk, created_at: Math.floor(Date.now() / 1000) });
		sent = Promise.resolve();
	} else {
		// each wire send is a TOGGLE, so none may replace another in the outbox - they
		// all have to arrive for the count to come out right
		sent = transmit(payload, geo, name, { tag: reactTag(messageId, emoji) });
	}
	sent
		.then(() => {
			const rec = wireToggles.get(key);
			if (rec && wireOn(rec) !== !!on) {
				rec.bias ^= 1;
				if (reactions.apply({ messageId, emoji, pubkey: pk, on: !!on, ts: rec.maxTs + rec.ids.size + 1 })) {
					repaintReactions(messageId);
					scheduleSaveReactions();
				}
			}
		})
		.catch(() => {});
	return true;
}

// Send one, and apply it to our own store immediately. `on` false is the
// withdrawal - the same message shape, which is what makes taking a reaction
// back as reliable as making one.
function sendReaction(messageId, emoji, on, to = null, at = 0) {
	if (!messageId || !isReactionEmoji(emoji)) return false;
	if (on) rememberReaction(emoji); // putting one ON is a use; taking it back is not
	// Reacting to somebody's DM request answers it, the same as writing back: it is a
	// reply, just a short one. Only on putting a reaction ON - taking one back is not
	// a hello. A no-op for anybody who is not a request.
	if (on && to && to.dm) acceptDmRequest(to.dm);
	// a geohash channel or a DM is a room bitchat is in too: react the way it does
	const wireable = to && !to.guild && !to.live && ((to.geo && !isNamedChannel(to.geo)) || to.dm);
	if (wireable && graphemes(emoji).length <= 4) {
		if (reactions.mine(messageId, emoji, identity.pk) === !!on) return true; // already so
		return sendWireReaction(messageId, emoji, on, to.dm ? "" : to.geo, to.dm || "");
	}
	const ts = at || Date.now();
	const ok = sendSide(REACTION_TYPE, { e: messageId, k: emoji, on: !!on, ts }, to);
	if (!ok) return false;
	if (reactions.apply({ messageId, emoji, pubkey: identity.pk, on, ts })) {
		repaintReactions(messageId);
		scheduleSaveReactions();
	}
	return true;
}

// toggle from a pill tap: whichever way we are now, go the other way
function toggleReaction(messageId, emoji) {
	const on = !reactions.mine(messageId, emoji, identity.pk);
	sendReaction(messageId, emoji, on, reactionTargetFor(messageId));
}

// A reaction has to go back to the room the MESSAGE is in, not wherever the
// reader has since wandered. Chat entries carry their own channel/guild, so the
// send is addressed from the message rather than from the current view.
function reactionTargetFor(messageId) {
	if (liveRoomAddress && liveChatMsgs.some((m) => m.id === messageId)) return { live: liveRoomAddress };
	const entry = entries.find((e) => e.id === messageId);
	if (entry && entry.guild) return { guild: entry.guild };
	if (entry && entry.geo) return { geo: entry.geo };
	const dmPeer = dmPeerForMessage(messageId);
	if (dmPeer) return { dm: dmPeer };
	return null;
}

function dmPeerForMessage(messageId) {
	for (const conv of conversations.values()) {
		if (conv.messages.some((m) => m.id === messageId)) return conv.pubkey;
	}
	return "";
}

// repaint just the message that changed - a reaction must not redraw the feed
function repaintReactions(messageId) {
	if (viewer && viewer.react && viewer.react.messageId === messageId) renderViewerReact();
	if (liveChatMsgs.some((m) => m.id === messageId)) return scheduleLiveChatPaint();
	const entry = entries.find((e) => e.id === messageId);
	if (entry && entry.el) {
		rerenderEntryEl(entry);
		return;
	}
	if (dmPeerForMessage(messageId) && dmGate.classList.contains("show")) renderDmThread();
}

// inbound. The sender's own clock stamps the fact (see reactions.js on why
// ordering is by timestamp), clamped to the event's second so a wild claim can't
// pin a reaction permanently ahead of every withdrawal of it.
onSide(REACTION_TYPE, (d, meta) => {
	const messageId = String(d && d.e ? d.e : "");
	const emoji = d && d.k;
	if (!messageId || !isReactionEmoji(emoji)) return;
	const claimed = Number(d && d.ts);
	const floor = (meta.createdAt || 0) * 1000;
	const ts = Number.isFinite(claimed) && claimed >= floor && claimed < floor + 1000 ? claimed : floor;
	if (reactions.apply({ messageId, emoji, pubkey: meta.pubkey, on: !!(d && d.on), ts })) {
		repaintReactions(messageId);
		scheduleSaveReactions();
	}
});

// --- editing your own messages ----------------------------------------------------
//
// The second thing built on the side channel, and the first with a rule attached:
// only the person who wrote a message may change it.
//
// WHAT MAKES THAT TRUE is one comparison, and it is worth being precise about what it
// rests on. A message carries the pubkey that signed it. An edit arrives as its own
// signed event carrying its own pubkey - verified in ingestSideEvent, and verified by
// the guild client on that transport - so by the time it reaches here the sender is
// established rather than claimed. The rule is then simply that the two must match.
// An edit naming somebody else's message is not refused because of who sent it or
// where it came from; it is refused because it is not signed by the person who wrote
// the thing it is trying to change.
//
// This is CLIENT-SIDED, and honestly so. Native bitchat never asks a relay for kind
// 20002, so it will never see one: a native reader keeps the original text forever.
// The events are ephemeral too, so a glub client that was not listening - or that
// joins later - has the original as well. An edit is therefore a correction offered
// to the room that is currently in it, and never a rewriting of what was said. That
// is also why an edited line SAYS it was edited rather than quietly changing under
// the reader: the one thing worse than a message you cannot edit is a message that
// changes with no sign that it did.
let pendingEdit = null; // { entryId, name } - the composer is editing, not sending

// Where an edit has to go: the room the MESSAGE is in, not wherever the reader has
// since wandered. Same rule, and the same reason, as reactionTargetFor.
function editTargetFor(entryId) {
	const entry = entries.find((e) => e.id === entryId);
	if (!entry) return null;
	if (entry.guild) return { guild: entry.guild };
	return entry.geo ? { geo: entry.geo } : null;
}

// Apply an edit to a row, or refuse it. `by` is the pubkey that SIGNED the edit.
//
// Returns true only if the row actually changed, so callers can tell "applied" from
// "refused" and from "we do not have that message".
function applyEdit(id, body, by, at) {
	const entry = entries.find((e) => e.id === id);
	if (!entry || entry.system) return false;
	// Read BEFORE the text changes, so the two answers can be compared below.
	const wasCensored = isMessageCensored(entry);
	// THE RULE. Everything else in this feature is plumbing around this line.
	if (!entry.pubkey || entry.pubkey.toLowerCase() !== String(by || "").toLowerCase()) return false;
	// Last edit wins, decided by the sender's clock rather than by arrival order,
	// because these are unordered and a relay can hand them over in any sequence. An
	// edit older than the one already applied is a replay and changes nothing.
	const when = Number(at) || 0;
	if (entry.editedAt && when <= entry.editedAt) return false;
	if (entry.text === body && entry.edited) return false;

	entry.text = body;
	entry.edited = true;
	entry.editedAt = when;
	// The "&"-coded original no longer describes this text, and the renderer only
	// honours `rich` when its stripped form matches `text` - so left in place it would
	// either be ignored or, worse, still render the words that were replaced.
	entry.rich = null;
	// Everything derived from the words has to be derived again. Missing one of these
	// is not a cosmetic bug: `profane` decides whether the censor covers the line, and
	// an edit that could change the text but not that flag would be a way to slip a
	// filtered word past the filter.
	entry.profane = textIsCensored(body);
	entry.images = extractImageUrls(body);
	entry.audio = extractAudioUrls(body);
	entry.video = extractVideoUrls(body);
	entry.action = isActionMessage(body);
	entry.reply = parseReplyMessage(body);
	entry.wall = looksLikeWall(body);
	entry.mention = isMention(body, name) && countMentions(body) <= MENTION_BOMB_MAX;
	entry.mentionTint = entry.mention ? pubkeyTint(entry.pubkey) : null;
	// `sig` is deliberately NOT recomputed: the spam sweep has already counted this
	// message under its original signature, and moving it to another cluster after the
	// fact would corrupt both counts rather than correct anything.
	syncCensorTimer(entry); // the new text may be filtered where the old one was not
	// WHICH REPAINT, and it is not a detail. rerenderEntryEl redraws this one element
	// where it stands - it cannot take a row out of the list, put one back, or touch
	// the digest at the foot. That is enough while the message stays on the same side
	// of the filter, and wrong the moment an edit moves it across:
	//
	//   in the GLOBAL FEED a filtered message is not drawn at all - it is counted in
	//   the lost-in-the-noise bar instead. Redrawing in place gave it the placeholder
	//   that belongs to a focused channel AND left it out of the count, so the view
	//   showed a row that view has no rule for. Measured, not deduced.
	//
	//   coming back the other way, an edit that removes the word has to restore a row
	//   the feed had dropped, which redrawing an element the list is not showing
	//   cannot do either.
	//
	// So a crossing repaints the terminal - rows, digest and fades together, the same
	// call the censor toggle makes for the same reason. Only a crossing: an ordinary
	// edit is one line changing its text, and repainting the whole log for that would
	// scroll the reader's place away from under them.
	if (isMessageCensored(entry) !== wasCensored) rerenderTerminal();
	else rerenderEntryEl(entry);
	renderImagePreviews(entry);
	return true;
}

// Send one, and apply it locally. sendSide echoes our own envelope back to the
// dispatcher, so the local apply happens there rather than here - which means our own
// edit goes through exactly the same authorship check everyone else's does.
function sendEdit(entryId, body) {
	return sendSide(EDIT_TYPE, encodeEditData(entryId, body), editTargetFor(entryId));
}

onSide(EDIT_TYPE, (d, meta) => {
	const parsed = decodeEditData(d);
	if (!parsed) return;
	applyEdit(parsed.id, parsed.body, meta.pubkey, meta.createdAt);
});

// --- the composer, in edit mode ---------------------------------------------------
// Modelled on the reply banner, and for the same reason: the composer is where a
// message is written, so it is where one is rewritten. A separate dialog would be a
// second text box with its own length rules, its own formatting, and its own bugs.
function startEdit() {
	const ctx = actionContext;
	const id = ctx && ctx.entryId;
	closeActionPopup();
	if (!id) return;
	const entry = entries.find((e) => e.id === id);
	if (!entry || !entry.mine || entry.system) return;
	cancelReply(); // the two modes are mutually exclusive; the last one asked for wins
	pendingEdit = { entryId: id };
	// the "&"-coded source if there is one, so a formatted line comes back into the
	// box as what was actually typed rather than as its stripped plaintext
	chatInput.value = entry.rich || entry.text || "";
	editBannerText.textContent = t("actions.edit_banner");
	editBanner.hidden = false;
	chatInput.placeholder = t("composer.placeholder_edit");
	chatInput.focus();
	chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);
}

function cancelEdit() {
	if (!pendingEdit) return;
	pendingEdit = null;
	editBanner.hidden = true;
	clearComposer();
	updatePlaceholder(); // the same restore cancelReply does - it knows the view's own hint
}

// The picker strip floats over the notes list, so the list has to leave room for it
// - and how much is not a number anyone can write down. It moves with the typeface,
// the type size and the locale (the same two buttons are wider in some languages and
// wrap in others). So the strip measures itself and the list reads that.
{
	const strip = document.querySelector(".notesComposerRow");
	const panel = document.getElementById("notesPanel");
	if (strip && panel && typeof ResizeObserver !== "undefined") {
		const sync = () => panel.style.setProperty("--notes-strip-h", `${Math.ceil(strip.getBoundingClientRect().height) + 4}px`);
		new ResizeObserver(sync).observe(strip);
		sync();
	}
}

// The extension point.
//
// Deliberately on `window` rather than kept module-private: the whole purpose of
// this layer is that things get built ON it, and a feature that has to be wired
// into app.js by hand to reach it is not pipework, it is just more app. This is
// the seam - `send` picks a transport from where you are, `on` listens, and
// neither side of that has to know what the other is for.
window.glub = window.glub || {};
window.glub.side = { send: sendSide, on: onSide, KIND: SIDE_KIND };

// arm a reply to the tapped message: remember who/where/what we're quoting and
// show the reply banner above the composer. the next send quotes it.
function startReply() {
	const ctx = actionContext;
	closeActionPopup();
	if (ctx && ctx.live) return startLiveReply(ctx);
	// A note goes to its thread before the guard below, which asks for a room. A post in
	// somebody's feed often has no place at all (an ordinary kind 1), and reply on one
	// used to stop right here and do nothing.
	if (ctx && ctx.noteId) {
		startNoteReply(ctx);
		return;
	}
	// a guild reply has no geo (see openActionPopup); send() routes it by focusedGuild
	if (!ctx || (!ctx.geo && !ctx.guild && !ctx.dm)) return;
	const quoted = clipText(String(ctx.content || "").replace(/\s+/g, " ").trim(), 120);
	// A NOTE FIRST, and the order matters. A note carries the geohash it was posted to,
	// so it satisfies the guard above and used to fall straight through into the chat
	// branch: tapping reply on a note armed the CHAT composer and published an ordinary
	// message to that channel, which is not a reply to the note in any sense a relay or
	// another client would recognise.
	if (ctx.noteId) {
		startNoteReply(ctx);
		return;
	}
	// a thread has its own banner and its own composer, and no ping switch - the
	// message is already addressed to the one person who will read it
	if (ctx.dm) {
		pendingDmReply = { dm: ctx.dm, name: ctx.name, quoted };
		dmReplyBannerText.textContent = t("actions.reply_banner_quiet", { name: ctx.name });
		dmReplyBanner.hidden = false;
		dmInput.focus();
		return;
	}
	// From the global feed a reply goes where the message was said: into its channel
	// first, then the reply is primed there - you answer someone in their room, and
	// you are in it to read what comes back.
	if (inGlobalFeed() && ctx.geo && !ctx.guild) focusChannel(ctx.geo);
	// pings by default - replying to somebody is normally meant to reach them.
	// Turning it off is for the case the reply is really for the room.
	pendingReply = { pubkey: ctx.pubkey, name: ctx.name, geo: ctx.geo, quoted, mention: true };
	renderReplyBanner();
	replyBanner.hidden = false;
	chatInput.placeholder = t("composer.placeholder_reply", { name: ctx.name });
	chatInput.focus();
}

// --- replying to a note ----------------------------------------------------------
// bitchat 2.0's threads. "reply" on a note opens its thread - the root on top, every
// reply under it oldest first - and whatever is typed there goes out as a NIP-10
// reply (see submitNote). Tapping reply on a reply INSIDE the thread aims the next
// one at that reply instead (bitchat's nested "replying to @x"), still in the same
// thread: the root tag never changes, only the reply tag and the p tag do.
//
// This replaced a reply that was really a new note with a "> @user: quote" line on
// top. Chat keeps that form - it is how a kind-20000 reply is read everywhere - and
// none of its code is touched here.
function startNoteReply(ctx) {
	const note = noteById(ctx.noteId);
	if (!note) return;
	const rootId = (note.replyTo && note.replyTo.root) || note.id;
	if (notesThread && notesThread.rootId === rootId) setThreadReplyTarget(note);
	else openNoteThread(rootId, { target: note });
	notesInput.focus();
}

// who the next reply in the open thread answers: a reply in it, or (null) the root
function setThreadReplyTarget(note) {
	if (!notesThread || !note || note.id === notesThread.rootId) {
		cancelNoteReply();
		return;
	}
	pendingNoteReply = { id: note.id, pubkey: note.pubkey, name: noteAuthorName(note) };
	renderNoteReplyBanner();
}

// --- the thread view ---------------------------------------------------------------
// A MODE of the notes sheet, like the author view: the same list, rows, popup, pills
// and composer, showing one thread instead of the place.
// (notesThread / notesSheetTitle are declared up top, beside focusedGeo: the sheet's
// render reads them, and it can run before this point in the module has.)

// A thread opened from a reply whose first note is not on the page: a feed holds replies
// only to the notes in it, so that note and the rest of the answers are fetched. They go
// where the page's other replies are, which is where the thread, its reactions and
// [delete] look.
function loadThread(view, rootId, reply) {
	const ex = authorExtras(view);
	if (view.notes.some((n) => n.id === rootId) || ex.asked.has(rootId)) return;
	ex.asked.add(rootId);
	const hint = reply?.replyTo?.relay;
	const relays = [...new Set([...(hint && !isRelayBlocked(hint) ? [hint] : []), ...interactionRelays(reply ? [reply] : [])])];
	const keep = (root) => {
		if (!root || authorNotesView !== view || ex.replies.has(rootId) || view.notes.some((n) => n.id === rootId)) return;
		ex.replies.set(rootId, root);
		if (notesThread?.rootId === rootId) {
			// what openNoteThread would have known: an answer goes to the same place
			notesThread.rootPubkey = root.pubkey;
			if (root.geohash && !notesThread.geo) {
				notesThread.geo = root.geohash;
				notesTitle.innerHTML = `${escapeHtml(t("notes.thread"))} <span class="notesTitleGeo">#${escapeHtml(root.geohash)}</span>`;
			}
		}
		renderNotesSoon();
		if (profilesActive() && !profileCache.has(root.pubkey)) fetchProfile(root.pubkey).then(() => renderNotesSoon());
	};
	const known = quotedNotes.get(rootId);
	if (known && typeof known === "object") keep(known);
	else fetchEventById(rootId, { relays, selfPubkey: identity.pk }).then(keep);
	fetchNoteInteractions([rootId], { relays }).then((events) => {
		if (authorNotesView !== view) return;
		if (!events.length) return void ex.asked.delete(rootId); // nobody answered: ask again next time
		ingestAuthorEvents(view, events);
		renderNotesSoon();
		fetchFeedProfiles(view, [...ex.replies.values()].filter((n) => n.replyTo?.root === rootId));
	});
}

function openNoteThread(rootId, { target = null, push = true, from = "" } = {}) {
	if (!rootId || !notesGate.classList.contains("show")) return;
	const root = noteById(rootId);
	// recorded BEFORE the switch, so [BACK] returns to the place's sheet
	if (push) navPush();
	if (!notesThread) notesSheetTitle = notesTitle.innerHTML;
	const geo = String((root && root.geohash) || (target && target.geohash) || (authorNotesView ? "" : notesGeo) || "").toLowerCase();
	const reply = from ? noteById(from) : null;
	notesThread = { rootId, geo, rootPubkey: root?.pubkey || "", relay: root?.relay || "", from };
	notesTitle.innerHTML = escapeHtml(t("notes.thread")) + (geo ? ` <span class="notesTitleGeo">#${escapeHtml(geo)}</span>` : "");
	cancelNoteReply();
	if (target) setThreadReplyTarget(target);
	notesInput.placeholder = t("notes.reply_placeholder");
	// a person's page hides the composer (there is nothing to post TO a person); a
	// thread on it has one, because a reply has somewhere to go
	notesPanel.classList.add("threadMode");
	syncBackButtons();
	if (authorNotesView) loadThread(authorNotesView, rootId, reply);
	if (from) {
		// it is read from its first note down
		notesAnchor.id = "";
		notesList.scrollTop = 0;
	}
	renderNotes();
}

// drop any thread state without repainting - for openers that are about to paint
function resetNoteThread() {
	notesThread = null;
	notesPanel.classList.remove("threadMode");
	notesInput.placeholder = t("notes.placeholder");
	cancelNoteReply();
}

function leaveNoteThread() {
	if (!notesThread) return;
	notesThread = null;
	notesPanel.classList.remove("threadMode");
	if (notesSheetTitle) notesTitle.innerHTML = notesSheetTitle;
	cancelNoteReply();
	notesInput.placeholder = t("notes.placeholder");
	renderNotes();
}

function renderNoteReplyBanner() {
	if (!pendingNoteReply) {
		notesReplyBanner.hidden = true;
		return;
	}
	// the "@" spelling, because the reply really does carry a p tag and really will
	// reach them - the quiet spelling would be claiming otherwise
	notesReplyBannerText.textContent = t("notes.replying_to", { name: pendingNoteReply.name });
	notesReplyBanner.hidden = false;
}

function cancelNoteReply() {
	pendingNoteReply = null;
	notesReplyBanner.hidden = true;
}

// The banner shows the handle exactly as the wire prefix will carry it - with the
// "@" while the reply pings, without it when it doesn't. That leading "@" IS the
// ping (see isMention), so showing it is showing the mechanism rather than a
// separate indicator that could drift out of step with what gets sent.
function renderReplyBanner() {
	if (!pendingReply) return;
	const on = pendingReply.mention !== false;
	replyBannerText.textContent = t(on ? "actions.reply_banner" : "actions.reply_banner_quiet", {
		name: pendingReply.name,
	});
	replyBannerPing.textContent = t(on ? "actions.reply_ping_on" : "actions.reply_ping_off");
	replyBannerToggle.setAttribute("aria-pressed", on ? "true" : "false");
}

function toggleReplyMention() {
	if (!pendingReply) return;
	pendingReply.mention = pendingReply.mention === false;
	renderReplyBanner();
	chatInput.focus();
}

function cancelReply() {
	pendingReply = null;
	replyBanner.hidden = true;
	updatePlaceholder();
}

// A reply or an edit belongs to the room it was started in. Leaving that room - out
// to the global feed, into another channel, into or out of a guild - drops it, the
// same as its banner's ✕ would. (Words already typed for a reply stay in the box; an
// edit's text goes, as cancelling an edit always does.)
function dropRoomComposerMode(nextGeo = null) {
	if (pendingReply && (nextGeo === null || pendingReply.geo !== nextGeo)) cancelReply();
	if (pendingEdit) cancelEdit();
}

// block the tapped user: their messages vanish from the feed and roster
// immediately, and stay gone across reloads (see STORAGE_BLOCKS_KEY). purely
// local - nothing is broadcast. reversible any time with /unblock.
function blockUser() {
	const ctx = actionContext;
	closeActionPopup();
	if (!ctx) return;
	blockPubkey(ctx.pubkey, ctx.name);
}

// The other half of hiding a blocked thread rather than deleting it: unblocking
// has to bring it back, or "non-destructive" was only true on paper.
function restoreUnblockedDms() {
	updateDmPill();
	if (dmListGate.classList.contains("show")) renderDmList();
}

// The block itself, split from the popup that used to be the only way to reach
// it: the profile card blocks the person it is showing, and knows them by pubkey
// and name rather than by whatever was last tapped.
function blockPubkey(pubkey, theirName) {
	if (!pubkey || pubkey.toLowerCase() === identity.pk.toLowerCase()) return;
	const pk = pubkey.toLowerCase();
	const who = clipText(theirName || "anon", 24);
	blockedPubkeys.add(pk);
	notices?.dismiss(`dm:${pk}`);
	// recorded now, while we still know it - once they're blocked their messages
	// leave the feed, so there'd be nothing left to look the name up from.
	blockedNames.set(pk, who);
	saveBlocks();
	saveBlockNames();
	rerenderTerminal();
	if (liveRoomAddress) renderLiveChat(); // ...and from a stream's room, if one is open
	if (usersGate.classList.contains("show")) openUsers();
	if (notesGate.classList.contains("show")) renderNotes(); // blocked authors' notes vanish too
	// ...and so does their thread. Staying in a conversation with somebody you just
	// blocked, watching a thread that can no longer receive anything, is not a state
	// worth offering - so the thread closes and drops you back on the inbox.
	if (activeDmPubkey === pk && dmGate.classList.contains("show")) closeDm();
	else if (dmListGate.classList.contains("show")) renderDmList();
	updateDmPill();
	appendSystem(t("system.blocked", { name: who, tag: pk.slice(-4) }));

	// ...and say so out loud, if there is a room to say it in.
	//
	// A block is otherwise completely silent: the person you blocked keeps talking to
	// somebody who is no longer listening, and nobody else in the channel has any idea
	// why you stopped answering them. Announcing it is the same social move as /slap -
	// broadcast in the emote style, which is why the wording lives beside the others in
	// the emote section and stays english for every sender.
	//
	// Only in a focused public channel. The global view addresses no single channel
	// (there is nowhere for it to go), and a guild is deliberately left out: naming
	// somebody inside a sealed room is a different act from naming them in the open,
	// and it is not what was asked for.
	//
	// LAST, after the block is applied and saved. A transmit that throws or a relay
	// that is down must not be able to leave you un-blocked - the announcement is the
	// courtesy, the block is the point.
	if (focusedGeo && !focusedGuild) {
		transmit(t("emote.blocked", { me: clipText(name || "anon", 24), them: who }), focusedGeo);
	}
}

// ...and the way back, for /unblock and the profile card
function unblockPubkey(pubkey) {
	const pk = pubkey.toLowerCase();
	const who = blockedName(pk);
	blockedPubkeys.delete(pk);
	blockedNames.delete(pk);
	saveBlocks();
	saveBlockNames();
	rerenderTerminal();
	if (usersGate.classList.contains("show")) openUsers();
	if (liveRoomAddress) renderLiveChat();
	if (notesGate.classList.contains("show")) renderNotes(); // their notes and reactions come back
	restoreUnblockedDms();
	appendSystem(t("system.unblocked", { name: who, tag: pk.slice(-4) }));
}

// translate the tapped message into your reading language, on-device, and
// render the result under it. a second tap on an already-translated message
// hides the translation (clean toggle).
// `ctx` is the popup's context, or one a swipe built for the row it swiped (see the
// swipe-to-translate gesture): the same shape either way, so both take one path
async function translateTapped(ctx = actionContext) {
	closeActionPopup();
	// A dm message is not an `entry` - it lives on its conversation - so the two
	// differ only in WHICH object holds the result and how it gets repainted. The
	// request itself is identical, so one shim keeps it that way.
	const liveEntry = ctx && ctx.live ? liveChatMsgs.find((m) => m.id === ctx.entryId)?.entry || null : null;
	const entry = ctx && ctx.dmId ? dmTranslationTarget(ctx) : liveEntry || (ctx && ctx.entryId ? entries.find((e) => e.id === ctx.entryId) : null);
	if (!ctx || !entry) return;
	const repaint = ctx.dmId ? renderDmThread : liveEntry ? renderLiveChat : () => rerenderEntryEl(entry);

	// Toggling off KEEPS the translation and only stops drawing it, so turning it
	// back on is free. Discarding it meant every hide/show cycle bought the same
	// sentence from the provider again - the one repeat a reader is most likely to
	// make, since it is the same finger on the same button.
	if (entry.translation) {
		entry.translationHidden = !entry.translationHidden;
		repaint();
		return;
	}

	entry.translating = true;
	entry.translatingPct = undefined;
	repaint();
	let lastPaint = 0;
	// A dm's wording is not ours to leave in a shared server cache to save a call that,
	// at most, the two people in that thread would ever repeat. Public chat is the
	// opposite: read by many, and the same lines over and over, which is what the
	// cache is for. (On-device, there is no server and the question does not arise.)
	const out = await translateText(ctx.content, {
		cache: !ctx.dmId,
		onProgress: (pct) => {
			entry.translatingPct = pct;
			// a download reports many times a second; a repaint a few times is plenty
			if (Date.now() - lastPaint > 250) (lastPaint = Date.now()), repaint();
		},
	});
	entry.translating = false;
	entry.translatingPct = undefined;
	// "same": the message was already in the reader's language - said quietly instead
	// of rendering an identical copy under it
	if (out.ok) entry.translation = { text: out.text, detected: out.detected };
	else translateFailNotice(out.status);
	repaint();
	return out.status;
}

// --- conversation thread ---------------------------------------------------

function dmStatusLabel(status) {
	if (status === "read") return t("dm.status_read");
	if (status === "delivered") return t("dm.status_delivered");
	return t("dm.status_sent");
}

function dmMessageHtml(m, peer = "") {
	const meta = m.mine
		? `<span class="dmMeta">${escapeHtml(formatTime(m.ts))}, <span class="dmStatus ${m.status}">${escapeHtml(dmStatusLabel(m.status))}</span></span>`
		: `<span class="dmMeta">${escapeHtml(formatTime(m.ts))}</span>`;
	// "[image] {url}" / "[voice] {url}" render inline here the same way they do in
	// chat. The preview helpers only read .id/.images/.audio, so the notes list's
	// lightweight shim works just as well for a DM message.
	const images = extractImageUrls(m.content);
	const { audio, video } = splitPlayableUrls(m.content);
	const author = m.mine ? identity.pk : peer;
	const media =
		renderImagePreviews({ id: m.id, pubkey: author, images }) + renderVideoPreviews({ id: m.id, pubkey: author, video }) + renderAudioPreviews({ audio });
	// whatever is drawn above comes out of the text below it
	const said = stripShownMedia(m.content, images.concat(audio, video));

	// An emote reads the same here as in chat: the whole "* ... *" muted, with no
	// handle in front of it - it is narration, not something either of you said.
	let body;
	if (isActionMessage(said)) {
		body = `<span class="dmAction">${linkify(escapeHtml(said))}</span>`;
	} else {
		// ...and so does a reply: the quote in its own bordered block above the
		// answer, parsed from the same wire form chat uses.
		const reply = parseReplyMessage(said);
		if (reply) {
			const quoted = clipWithEllipsis(`${reply.targetUser}: ${reply.quotedText}`, 140);
			body =
				`<span class="dmReplyQuote">${linkify(escapeHtml(quoted))}</span>` +
				`<span class="dmReplyBody">${linkify(escapeHtml(reply.body), linkCardResolver(m.id, author), quoteResolver())}</span>`;
		} else {
			// link cards render inline, in place of their url - not appended after
			body = linkify(escapeHtml(said), linkCardResolver(m.id, author), quoteResolver());
		}
	}
	// a translation sits under the message it belongs to, the way chat's does
	const tr = m.translation && !m.translationHidden
		? `<span class="dmTranslation">${linkify(escapeHtml(m.translation.text))}</span>`
		: m.translating
			? `<span class="dmTranslation dmTranslating">${escapeHtml(translatingLabel(m.translatingPct))}</span>`
			: "";
	// data-dm-id makes the bubble the tap target for the action popup
	return (
		`<div class="dmMsg ${m.mine ? "mine" : "theirs"}" data-dm-id="${escapeHtml(m.id)}">` +
		body + media + tr + reactionRowHtml(m.id, { author: m.mine ? identity.pk : activeDmPubkey }) + meta +
		`</div>`
	);
}

// Tapping a message in a thread opens the same popup chat uses, scoped to what
// makes sense between two people.
//
// Dropped on purpose, and only these:
//   * mention - there is no channel to mention into; the thread IS the address.
//   * join-geo - a dm has no geohash.
//   * hide - it hides a terminal ENTRY by id, and a thread has no entries.
//   * delete - withdrawing is a signed kind 5 naming a public event. A dm is a
//     gift wrap addressed to one person; there is no public event to withdraw, and
//     nothing we sign can reach the copy already on their screen. A button that
//     looked like it deleted their copy would be a lie about what it did.
//
// Block IS here, unlike before. The old note said blocking belonged on the card
// and not "in the middle of a conversation with them" - which reads differently
// once you have eleven threads from strangers, where the middle of the conversation
// is exactly where you are when you decide.
function openDmActionPopup(id, section = "msg") {
	const conv = conversations.get(activeDmPubkey);
	if (!conv) return;
	const msg = conv.messages.find((m) => m.id === id);
	if (!msg) return;
	// who this message is BY - ours or theirs. An emote names both of you, so it
	// needs the right way round.
	const pubkey = msg.mine ? identity.pk : conv.pubkey;
	// the same name the thread header and the inbox use, so an emote cannot end up
	// calling somebody something the rest of the panel doesn't
	const who = msg.mine ? name || "anon" : conv.name || displayNameForPubkey(conv.pubkey);
	const images = extractImageUrls(msg.content);
	const play = splitPlayableUrls(msg.content);
	const said = stripShownMedia(msg.content, images.concat(play.audio, play.video));
	actionContext = {
		pubkey,
		name: who,
		geo: "", // never a channel: a dm has no geohash, and anything that forgets
		guild: "", // to check would otherwise leak the message into the open
		dm: conv.pubkey,
		content: said,
		rich: "",
		entryId: null,
		dmId: msg.id,
		relay: msg.relay || "",
	};
	actionTitle.innerHTML = `<span class="actionWho">${handleHtml(who, pubkey)}</span>`;
	redrawActionRelayRow();
	actionPreview.textContent = said;
	actionPreview.hidden = !said;

	// set explicitly rather than left alone: these are shared elements, and whatever
	// popup opened last would otherwise bleed its buttons into this one
	actionContext.media = images.concat(play.video);
	actionContext.videos = play.video;
	const isSelf = pubkey.toLowerCase() === identity.pk.toLowerCase();

	actionReply.hidden = false;
	actionHug.hidden = false;
	actionSlap.hidden = false;
	actionCopy.hidden = false;
	actionReact.hidden = false;
	// hidden rather than dead with cards switched off: openProfileCard would simply
	// return, and a button that does nothing is worse than no button
	actionProfile.hidden = !profilesActive();
	actionSaveMedia.hidden = !actionContext.media.length && !said.trim();
	actionBlock.hidden = isSelf;
	// ...and the same explicit hide, for the same reason - see the notes popup above.
	actionWhitelist.hidden = true;
	actionWhitelistAdmin.hidden = true;
	actionJoinGeo.hidden = true;
	actionNavigate.hidden = true;
	actionHide.hidden = true;
	actionDelete.hidden = true;
	actionEdit.hidden = true;
	// sealed: there is no public event to show or send again. And dms use a relay list of
	// their own, which disconnecting does not touch - the label is only told, not offered.
	actionJson.hidden = true;
	actionRebroadcast.hidden = true;
	actionDisconnectRelay.hidden = true;
	// same gate as chat: translation has to be able to run here, and there has to be
	// something to translate
	actionTranslate.hidden = !translateAvailable() || !said.trim();
	setTranslateAction(msg.translation && !msg.translationHidden);
	syncZapAction(pubkey, isSelf);
	startActionParts(section, { ts: msg.ts }, said);
	actionGate.classList.add("show");
}

// the stored dm message a translation should hang off. Same duck type the chat
// path expects (.translation / .translating), which is what lets one function
// serve both - and it is looked up fresh rather than captured, so a thread that
// re-rendered underneath the request still gets the result.
function dmTranslationTarget(ctx) {
	const conv = conversations.get(ctx.dm);
	return conv ? conv.messages.find((m) => m.id === ctx.dmId) || null : null;
}

// Is the thread sitting at the bottom? The DM twin of the terminal's `autoScroll`.
//
// Without it every re-pin was unconditional, and there are a lot of them: a message
// arriving, a receipt landing, a translation finishing, and - the one that made the
// thread feel broken - fitViewport, which runs on every visualViewport resize AND
// scroll. On a phone that fires constantly (the address bar moving is enough), so a
// reader who scrolled up to find something was dragged back to the newest message
// before they could read it.
//
// The terminal has had this guard since forever; the thread simply never got one.
let dmPinned = true;
const DM_PIN_SLACK = 24; // a couple of pixels of rounding still counts as "at the bottom"

function dmAtBottom() {
	return dmThread.scrollHeight - dmThread.scrollTop - dmThread.clientHeight <= DM_PIN_SLACK;
}

function scrollDmToBottom() {
	dmThread.scrollTop = dmThread.scrollHeight;
	dmPinned = true;
}

dmThread.addEventListener("scroll", () => {
	dmPinned = dmAtBottom();
});

function renderDmThread({ pin = false } = {}) {
	const conv = conversations.get(activeDmPubkey);
	if (!conv) return;
	// a reader part way up keeps the message they are on where it is, whatever came in
	const hold = !pin && !dmPinned;
	const top = dmThread.getBoundingClientRect().top;
	const at = hold ? [...dmThread.children].find((el) => el.getBoundingClientRect().bottom > top) : null;
	const y = at ? at.getBoundingClientRect().top : 0;
	patchRows(dmThread, conv.messages.map((m) => ({ key: `${conv.pubkey}:${m.id}`, html: dmMessageHtml(m, conv.pubkey) })));
	if (!hold) return void scrollDmToBottom();
	const now = at && (at.isConnected ? at : dmThread.querySelector(`[data-dm-id="${cssEscape(at.dataset.dmId || "")}"]`));
	const drift = now ? now.getBoundingClientRect().top - y : 0;
	if (Math.abs(drift) >= 1) dmThread.scrollTop += drift;
}

// send read receipts for any of their messages we haven't acked yet - but only
// in conversations we've actually engaged with (we've sent them something).
// merely opening an unsolicited thread shouldn't signal "seen" to a stranger:
// read receipts are an engagement signal, and spam that gets read-confirmed
// invites more spam. (delivered acks still flow - that's protocol plumbing.)
// --- permanent or ephemeral, per chat (core/dm-ephemeral.js) ---------------------
const dmHistoryBtn = document.getElementById("dmHistory");
const dmHistoryLabel = document.getElementById("dmHistoryLabel");
const dmHistoryNote = document.getElementById("dmHistoryNote");

function paintDmHistory() {
	const on = isEphemeralDm(activeDmPubkey);
	dmHistoryBtn.classList.toggle("danger", on);
	dmHistoryBtn.setAttribute("aria-pressed", on ? "true" : "false");
	dmHistoryLabel.textContent = t(on ? "dm.history_ephemeral" : "dm.history_permanent");
	dmHistoryNote.textContent = t(on ? "dm.history_ephemeral_note" : "dm.history_permanent_note");
}

// Having replied is what makes somebody a correspondent rather than a request, and an
// ephemeral chat forgets the reply. So that much is written down.
function keepKnown(conv) {
	if (acceptedDms.has(conv.pubkey) || !conv.messages.some((m) => m.mine)) return;
	acceptedDms.add(conv.pubkey);
	saveAcceptedDms();
}

// Seen, so it does not come back on the next load. Not while the page is in the
// background: a thread left open there is not being read.
function noteEphemeralRead(conv) {
	if (document.hidden || !isEphemeralDm(conv.pubkey)) return;
	rememberRead(conv.pubkey, conv.messages.filter((m) => !m.mine).map((m) => m.id));
}
document.addEventListener("visibilitychange", () => {
	const conv = conversations.get(activeDmPubkey);
	if (conv && dmGate.classList.contains("show")) noteEphemeralRead(conv);
});

// Either way the thread on screen stays as it is: what changes is whether it is on disk.
// So a slip is undone by tapping again.
dmHistoryBtn.addEventListener("click", () => {
	const conv = conversations.get(activeDmPubkey);
	if (!conv) return;
	if (isEphemeralDm(conv.pubkey)) {
		// what was read and lost before now stays lost, rather than half of it returning
		const here = new Set(conv.messages.map((m) => m.id));
		dismissConversations([{ messages: readIds(conv.pubkey).filter((id) => !here.has(id)).map((id) => ({ id })) }]);
		setEphemeralDm(conv.pubkey, false);
		allowOnDisk(...conv.messages);
	} else {
		setEphemeralDm(conv.pubkey, true);
		rememberName(conv.pubkey, conv.name);
		keepOffDisk(...conv.messages);
		keepKnown(conv);
		noteEphemeralRead(conv);
	}
	saveDmHistory();
	scheduleSaveReactions();
	saveVerdicts();
	paintDmHistory();
});
onEphemeralChange(() => {
	for (const conv of conversations.values()) if (isEphemeralDm(conv.pubkey)) keepOffDisk(...conv.messages);
	saveDmHistory();
	paintDmHistory();
});

function markConversationRead(conv) {
	notices?.dismiss(`dm:${conv.pubkey}`);
	if (conv.unread || conv.announced) {
		conv.unread = 0;
		conv.announced = 0; // nothing announced is outstanding once it has been read
		updateDmPill();
	}
	const engaged = conv.messages.some((m) => m.mine);
	for (const m of conv.messages) {
		if (!m.mine && engaged && !conv.readSent.has(m.id)) {
			conv.readSent.add(m.id);
			dmClient.sendRead(m.id, conv.pubkey);
		}
	}
	noteEphemeralRead(conv);
	scheduleSaveDms();
}

// What is typed but not sent belongs to the person it was typed to. The box is one
// element shared by every thread, so without this a half-written line followed you into
// the next one, a tap away from going to somebody else.
const dmDrafts = new Map(); // pubkey -> text; in memory only
let dmDraftOwner = null;
function swapDmDraft(pk) {
	if (dmDraftOwner === pk) return;
	if (dmDraftOwner) {
		if (dmInput.value) dmDrafts.set(dmDraftOwner, dmInput.value);
		else dmDrafts.delete(dmDraftOwner);
	}
	dmDraftOwner = pk;
	dmInput.value = dmDrafts.get(pk) || "";
	dmDrafts.delete(pk);
	autoGrowComposer(dmInput);
}

function openDmConversation(pubkey) {
	const pk = pubkey.toLowerCase();
	cancelDmReply(); // an armed reply belongs to the thread it was armed in
	if (pk === identity.pk.toLowerCase()) {
		appendSystem(t("actions.self"));
		return;
	}
	const conv = ensureConversation(pk);
	activeDmPubkey = pk;
	swapDmDraft(pk);
	dmPeerName.innerHTML = handleHtml(conv.name, pk);
	paintDmHistory();
	closeActionPopup();
	dmListGate.classList.remove("show");
	// ...and the users list: "direct message" on a card opened from it would otherwise
	// open the thread UNDERNEATH it (the users gate stacks above the dm gate), so the
	// tap looked like it did nothing
	closeUsers();
	// SHOWN BEFORE THE RENDER, and that order is the whole fix for opening at the top.
	// A .gate is display:none until it has .show, and an element with no layout box has
	// a scrollHeight of 0 and silently ignores a scrollTop - so the render's own
	// scroll-to-bottom, which ran here first, was writing to nothing. The thread then
	// sat at the top until something else happened to scroll it, which on a desktop is
	// the focus() below landing and on iOS - where a programmatic focus outside a user
	// gesture is ignored - is nothing at all.
	dmGate.classList.add("show");
	// a thread you have just opened always starts at the newest message, whatever the
	// pin was left on by the last conversation
	dmPinned = true;
	renderDmThread({ pin: true });
	markConversationRead(conv);
	updateDmPill();
	syncMediaBtn(); // the thread has its own "+"
	setTimeout(() => dmInput.focus(), 0);
}

// exiting a conversation drops back to the DM contacts list (not straight to
// the public feed); the contacts list's own exit is what returns to chat. this
// also makes the contacts screen reachable with no command: tap a user -> dm ->
// exit lands you there.
function closeDm() {
	dmGate.classList.remove("show");
	activeDmPubkey = null;
	syncMediaBtn();
	openDmList();
}

// send `text` to `pubkey` and record it in that thread. Split out of the composer so
// a finished upload can use it too - which is why it re-renders only when the thread
// it wrote to is the one on screen, and never touches the composer's input.
function sendDmText(pubkey, text, { side = false, reaction = false, outboxTag = "", toggle = false } = {}) {
	if (!pubkey || !text) return false;
	if (new TextEncoder().encode(text).length > DM_MAX_CONTENT_BYTES) {
		if (!side) appendSystem(t("dm.too_long", { max: DM_MAX_CONTENT_BYTES }));
		return false;
	}
	// held and re-sent until the dm relays take it (nostr/outbox.js) - a message,
	// a reaction or an edit typed with no connection goes out when one comes back
	const messageID = dmClient.sendDm(text, pubkey, {
		queue: true,
		onWrap: (wrap, sent) => outbox.enqueue(wrap, DM_RELAYS, { sentNow: sent > 0, tag: outboxTag, supersede: !!outboxTag && !toggle }),
	});
	if (!messageID) {
		if (!side) appendSystem(t("dm.send_failed"));
		return false;
	}
	// a bitchat-form reaction is not a bubble either; the caller counts it
	if (reaction) return messageID;
	// a side channel message is not part of the conversation: it is never stored
	// on it and never drawn, so a thread that fills up with reactions still shows
	// only what was actually said. The local echo goes to the dispatcher instead.
	if (side) {
		const env = decodeSide(text);
		if (env) {
			dispatchSide(env, {
				pubkey: identity.pk, id: messageID, createdAt: Math.floor(Date.now() / 1000),
				scope: { dm: pubkey }, mine: true, target: "",
			});
		}
		return true;
	}
	const conv = ensureConversation(pubkey);
	conv.messages.push({ id: messageID, mine: true, content: text, ts: Math.floor(Date.now() / 1000), status: "sent" });
	if (isEphemeralDm(pubkey)) {
		keepOffDisk({ id: messageID, content: text });
		keepKnown(conv);
	}
	// pinned: sending is the one case that always takes you to the bottom, because you
	// just wrote the thing down there. Everything else that re-renders - a message
	// arriving, a receipt, a translation - leaves a reader who has scrolled up alone.
	if (activeDmPubkey === pubkey && dmGate.classList.contains("show")) renderDmThread({ pin: true });
	scheduleSaveDms();
	return true;
}

function sendDmFromComposer() {
	const text = composedText(dmInput.value);
	if (!text || !activeDmPubkey) return;
	// an armed reply wraps what you typed in the same "> who: quote" wire form
	// chat uses, so the thread draws it as a reply on both sides. No "@": there is
	// nobody else in here to address, and the parse treats it as optional anyway.
	const reply = pendingDmReply && pendingDmReply.dm === activeDmPubkey ? pendingDmReply : null;
	const body = reply ? `> ${reply.name}: ${reply.quoted}\n\n${text}` : text;
	// cleared only once it's actually away, so a rejected send doesn't eat what you typed
	if (sendDmText(activeDmPubkey, body)) {
		dmInput.value = "";
		autoGrowComposer(dmInput);
		cancelDmReply();
	}
}

function cancelDmReply() {
	pendingDmReply = null;
	dmReplyBanner.hidden = true;
}

// --- inbox (conversation list) ---------------------------------------------

// Requests start collapsed and stay that way per session - opening the inbox to
// read a reply should not mean scrolling past whatever arrived overnight.
let requestsOpen = false;

function renderDmList() {
	const convos = [...conversations.values()]
		.filter((c) => c.messages.length && !isHiddenConv(c))
		.sort((a, b) => lastTs(b) - lastTs(a));
	const known = convos.filter((c) => !isRequest(c));
	const requests = convos.filter(isRequest);

	let html = known.map(dmRowHtml).join("");
	if (requests.length) {
		// One row for all of them, however many there are. Eleven strangers become a
		// line rather than a screen, and the count is the honest thing to show: it
		// says what arrived without giving each sender a row of your attention.
		const unread = requestUnread();
		html +=
			`<button type="button" class="dmRequestsBar${requestsOpen ? " open" : ""}" data-dm-requests>` +
			`<span class="dmRequestsMark" aria-hidden="true">${requestsOpen ? "▾" : "▸"}</span>` +
			`<span class="dmRequestsLabel">${escapeHtml(t("dm.requests", { count: requests.length }))}</span>` +
			(unread ? `<span class="dmRowUnread">${unread}</span>` : "") +
			`</button>`;
		// ...and the way out of them. Folding a flood away is most of the answer, but
		// not all of it: without this the bar only ever grows, and the one gesture
		// anybody actually wants - "all of that, gone" - meant opening eleven threads.
		html +=
			`<button type="button" class="dmRequestsClear" data-dm-clear>` +
			`${escapeHtml(t("dm.requests_clear"))}</button>`;
		if (requestsOpen) html += requests.map((c) => dmRowHtml(c, { request: true })).join("");
	}
	// the empty state is a css :empty rule, so an inbox holding nothing but a
	// collapsed requests bar must not read as empty - it isn't
	dmList.innerHTML = html;
}

// Delete ONE conversation - the counterpart to accepting, on the rows that have
// already been accepted or answered.
//
// It asks first, and names them, because this is the same kind of irreversible the
// requests clear is: the messages are only ever on this device, so there is nowhere
// to get them back from. The forget-guild confirm is the model, for the same reason -
// one tap, not obviously destructive, and you find out later.
//
// Deleting does NOT un-accept them and does not block them. It wipes the thread; if
// they write again they are still somebody you know, and the new message lands in the
// inbox proper rather than back behind the requests bar. "I am done with this
// conversation" and "I do not want to hear from this person" are different sentences,
// and block is the one that says the second.
async function deleteConversation(pubkey) {
	const pk = String(pubkey || "").toLowerCase();
	const conv = conversations.get(pk);
	if (!conv || !conv.messages.length) return;
	const who = clipText(conv.name || displayNameForPubkey(pk), 24);
	const yes = await askConfirm({
		title: t("dm.delete_confirm"),
		preview: `@${who}#${pk.slice(-4)}\n${t("dm.delete_confirm_note", { count: conv.messages.length })}`,
		ok: t("dm.delete_confirm_ok"),
	});
	if (!yes) return;
	// re-read: the await is long enough for another message to have landed, and the
	// waterline has to cover what is actually there rather than what was there when
	// the question went up
	const now = conversations.get(pk);
	if (!now) return;
	deletedDms.set(pk, Math.max(deletedDms.get(pk) || 0, lastTs(now)));
	saveDeletedDms();
	setEphemeralDm(pk, false); // deleting a chat deletes its setting with it, like native
	dismissConversations([now]); // ...and by id, for what the waterline can be talked out of
	conversations.delete(pk);
	dmDrafts.delete(pk);
	notices?.dismiss(`dm:${pk}`);
	// an open thread that no longer exists is not a state worth offering
	if (activeDmPubkey === pk && dmGate.classList.contains("show")) closeDm();
	saveDmHistory(); // straight to disk: the point is that it survives a reload
	updateDmPill();
	renderDmList();
	appendSystem(t("dm.deleted", { name: who }));
}

// Wipe every thread from somebody you have never answered.
//
// It asks first, and the question names the number, because this genuinely deletes
// local history and the one thing you cannot do afterwards is find out what was in
// there. Threads you have replied to are untouched by construction - they stopped
// being requests the moment you wrote back - which is why the confirm can promise
// that without checking anything.
//
// The timestamp is what makes it stick. Relays replay a day of gift wraps on every
// reconnect, so a clear that only emptied the map would be undone by the next
// reload, and the flood would appear to come back on its own.
async function clearRequests() {
	const doomed = [...conversations.values()].filter((c) => c.messages.length && isRequest(c) && !isHiddenConv(c));
	if (!doomed.length) return;
	const yes = await askConfirm({
		title: t("dm.requests_clear_confirm", { count: doomed.length }),
		preview: t("dm.requests_clear_note"),
		ok: t("dm.requests_clear_ok"),
	});
	if (!yes) return;
	// the newest thing being dismissed, not "now": a message that arrived while the
	// confirm was on screen is not one you were asked about, and must survive
	requestsClearedAt = Math.max(requestsClearedAt, ...doomed.map(lastTs));
	try {
		localStorage.setItem(STORAGE_DM_CLEARED_KEY, String(requestsClearedAt));
	} catch {
		/* out of quota - the wipe below still happens, it just won't survive a reload */
	}
	// re-read rather than reusing `doomed`: the await above is long enough for a
	// twelfth stranger to have landed, and that one was never part of the question
	const wiped = [...conversations.values()].filter(
		(c) => isRequest(c) && !isHiddenConv(c) && lastTs(c) <= requestsClearedAt);
	dismissConversations(wiped); // by id as well as by waterline - see dismissedDms
	for (const conv of wiped) {
		conversations.delete(conv.pubkey);
		notices?.dismiss(`dm:${conv.pubkey}`);
	}
	requestsOpen = false;
	saveDmHistory(); // straight to disk: the point is that it survives a reload
	updateDmPill();
	renderDmList();
	appendSystem(t("dm.requests_cleared", { count: doomed.length }));
}

function lastTs(conv) {
	return conv.messages.length ? conv.messages[conv.messages.length - 1].ts : 0;
}

function dmRowHtml(conv, opts) {
	const last = conv.messages[conv.messages.length - 1];
	const preview = last ? (last.mine ? "→ " : "") + clipText(last.content, 40) : "";
	const unread = conv.unread ? `<span class="dmRowUnread">${conv.unread}</span>` : "";
	// Above the timestamp rather than below it: it is the thing you came to this row
	// to decide, and the time is the thing you glance at while deciding.
	//
	// One or the other, never both. A request's open question is "do I want this at
	// all", and a thread you already keep has a different one - "am I done with this" -
	// so the row offers exactly the decision that is actually in front of you.
	const action = opts && opts.request
		? `<button type="button" class="dmRowAccept" data-dm-accept="${escapeHtml(conv.pubkey)}">${escapeHtml(t("dm.accept"))}</button>`
		: `<button type="button" class="dmRowDelete" data-dm-del="${escapeHtml(conv.pubkey)}">${escapeHtml(t("dm.delete"))}</button>`;
	return (
		`<div class="dmRow" data-user="${escapeHtml(conv.pubkey)}">` +
		`<span class="dmRowMain">` +
		`<span class="dmRowName">${handleHtml(conv.name, conv.pubkey)}</span>` +
		`<span class="dmRowPreview">${escapeHtml(preview)}</span>` +
		`</span>` +
		`<span class="dmRowSide">` +
		action +
		`<span class="dmRowTime">${last ? escapeHtml(formatAgo(last.ts)) : ""}</span>` +
		unread +
		`</span>` +
		`</div>`
	);
}

function openDmList() {
	renderDmList();
	dmListGate.classList.add("show");
}

function closeDmList() {
	menuReturn = null;
	dmListGate.classList.remove("show");
}

// The boot-time name gate decision used to live here: a name closed it, no name opened
// it. Both branches are gone - `name` is now guaranteed non-empty from its declaration
// (see there), and the gate's markup carries no `show` class, so it starts hidden and
// stays hidden until somebody actually asks for it.

// --- panic wipe (triple-tap the brand, like native bitchat's title) ----------
// three taps inside a second nukes everything local: localStorage is cleared
// (nsec, name, DM history, mutes, theme, every preference), a fresh random name
// is written for the new identity, and the page reloads - the reload is the
// actual wipe, since no in-memory state (feed, conversations, caches, blocks)
// can survive it. a fresh keypair mints itself on boot because glub_sk is gone.
// what the wallet holds, read straight from storage - the panic path must not wait on
// (or fail with) the wallet module loading
function walletHeldSats() {
	try {
		const w = JSON.parse(localStorage.getItem("glub_wallet_v1") || "null");
		return (w?.proofs || []).filter((p) => p.unit === "sat").reduce((n, p) => n + (p.amount || 0), 0);
	} catch {
		return 0;
	}
}

function panic() {
	stopKeeping(); // nothing kept for the next visit may be written back
	const anon = randomAnonName();
	outbox.wipe(); // first: nothing queued may be sent, or written back, after this
	walletModLoaded?.wipeWallet(); // ...and the wallet: gone, and a claim in flight cannot save it back
	try {
		localStorage.clear();
		setStoredName(anon); // land directly in chat as a fresh anon - no name gate
		sessionStorage.setItem("glub_panic", "1"); // one-shot boot notice after the reload
	} catch {
		// storage may be unavailable (private mode edge) - reload still resets the session
	}
	location.reload();
}

// single tap still opens the name gate, but on a short fuse so a triple-tap can
// preempt it (the gate is a full-screen overlay - once it opens, later taps
// would never reach the brand).
let brandTaps = [];
let brandOpenTimer = null;
// A single tap on the brand opens the name gate on a delay (the wait is what
// tells a single tap apart from the triple-tap panic wipe). Anything that
// deliberately takes over the screen in the meantime is a newer instruction than
// that tap, so it can call this to drop the pending open rather than have it
// surface underneath whatever it just put up.
function cancelPendingNameGate() {
	clearTimeout(brandOpenTimer);
	brandOpenTimer = null;
}
brandEl.addEventListener("click", (e) => {
	// THE HANDLE IS AN EDIT TARGET NOW, and it is the only part of the brand that is.
	// Tapping it opens the inline editor immediately - no 350ms fuse, because there is
	// no longer a competing gesture on this half to wait and see about.
	//
	// Which does narrow the panic wipe: it is now the GLUB.CHAT / #channel side of the
	// brand only, not the whole of it. That is the honest cost of the trade, and it is
	// affordable because the gesture was never the only way - settings carries the same
	// wipe as a labelled button, for everyone who has not read the source. An input you
	// had to tap three times before it would take focus would be the worse bargain.
	if (e.target.closest(".handle, .handleInput")) {
		cancelPendingNameGate();
		brandTaps = [];
		beginNameEdit();
		return;
	}
	const now = Date.now();
	brandTaps = brandTaps.filter((t) => now - t < 900);
	brandTaps.push(now);
	if (brandTaps.length >= 3) {
		cancelPendingNameGate(); // the third tap means panic, not "open the panel"
		brandTaps = [];
		panic();
		return;
	}
	clearTimeout(brandOpenTimer);
	brandOpenTimer = setTimeout(openNameGate, 350);
});

// tapping the topbar envelope opens the DM inbox
wlPill.addEventListener("click", cycleWlFilter);
dmPill.addEventListener("click", openDmList);

pingPill.addEventListener("click", openPingList);
pingListClose.addEventListener("click", closePingList);
pingListGate.addEventListener("click", (e) => {
	if (e.target === pingListGate) closePingList();
});
pingList.addEventListener("click", (e) => {
	const row = e.target.closest("[data-ping-geo]");
	if (!row) return;
	closePingList();
	// focusChannel clears the ping itself, so going by any other route (the topbar,
	// a #geo tap in the feed) settles it the same way this does.
	focusChannel(row.getAttribute("data-ping-geo"));
});

// --- DM event wiring ---

// tap a message -> per-user action popup. bail on any interactive child (channel
// link, url, more/less, image) so those keep their own behavior, and bail when
// the user is selecting text rather than tapping.
terminal.addEventListener("click", (e) => {
	// A pill is its own control. It sits inside the row, so it has to be claimed
	// before the [data-user] tap below - otherwise reacting would also open the
	// message popup. stopPropagation is for the document-level handlers that close
	// open menus; the early return is what keeps this row's own tap from firing.
	const pill = e.target.closest("[data-react-msg]");
	if (pill) {
		e.stopPropagation();
		toggleReaction(pill.getAttribute("data-react-msg"), pill.getAttribute("data-react-emoji"));
		return;
	}
	// a board control is its own thing, claimed before the row-level taps below for
	// the same reason a reaction pill is
	const move = e.target.closest("[data-game]");
	if (move) {
		e.stopPropagation();
		gamePlay(move.getAttribute("data-game"), move.getAttribute("data-game-id"), Number(move.getAttribute("data-game-at")));
		return;
	}
	// a sudoku cell or digit, claimed before the row-level taps like everything else
	// on a board
	const su = e.target.closest("[data-sudo]");
	if (su) {
		e.stopPropagation();
		const id = su.getAttribute("data-sudo");
		if (su.hasAttribute("data-sudo-digit")) sudoTapDigit(id, Number(su.getAttribute("data-sudo-digit")));
		else sudoTapCell(id, Number(su.getAttribute("data-sudo-at")));
		return;
	}
	// a poll option, claimed the same way and before the row-level taps
	const opt = e.target.closest("[data-poll]");
	if (opt) {
		e.stopPropagation();
		pollVote(opt.getAttribute("data-poll"), Number(opt.getAttribute("data-poll-at")));
		return;
	}
	const uiBtn = e.target.closest("[data-ui-open]");
	if (uiBtn) {
		// stop here: the document-level handler that dismisses open menus would
		// otherwise close the very menu a "{{map:menu}}" button just opened.
		e.stopPropagation();
		UI_CHIPS[uiBtn.dataset.uiOpen]?.run();
		return;
	}
	// An inline @mention opens the person it names, and is claimed before the
	// row-level taps: the row would otherwise open the action popup for whoever wrote
	// the message, which is the wrong person entirely.
	const mention = e.target.closest("[data-mention]");
	if (mention) {
		e.stopPropagation();
		openMentionedProfile(mention.getAttribute("data-mention"));
		return;
	}
	const chip = e.target.closest(".payChip");
	if (chip) {
		copyPayChip(chip);
		return;
	}
	// a player's controls are the player's: play/pause/seek, not the actions popup
	if (e.target.closest(".inlineLink, .inlineGeo, .geo, .toggleMore, [data-img-toggle], video, audio, .videoPreview, .voicePreview")) return;
	if (window.getSelection && String(window.getSelection())) return; // don't hijack a text selection
	// A picture under a line opens that line's actions, the way a picture on a note
	// does. It sits outside the name+text tap target, so it used to do nothing at all.
	// (A blurred picture never gets here: its tap reveals it - see [data-img-toggle].)
	const pic = e.target.closest(".mediaPreview");
	if (pic) {
		const owner = entries.find((en) => en.el && en.el.contains(pic));
		if (owner && !owner.system && owner.pubkey) openActionPopup(owner.pubkey, owner, "msg");
		return;
	}
	// the timestamp is its own tap: the event, not the person or the words
	const stamp = e.target.closest(".ts");
	if (stamp) {
		const owner = entries.find((en) => en.el && en.el.contains(stamp));
		if (owner && !owner.system && owner.pubkey) openActionPopup(owner.pubkey, owner, "time");
		return;
	}
	const tap = e.target.closest("[data-user]");
	if (!tap) return;
	const entry = entries.find((en) => en.el && en.el.contains(tap));
	// the name (brackets, #tag and avatar with it) is the person; anything else is the message
	const onName = e.target.closest("[data-name-tap], .user, .tag, .bracket, .avatarInline");
	openActionPopup(tap.dataset.user, entry || null, onName ? "name" : "msg");
});

// --- swipe right to translate, left to reply --------------------------------------
//
// A message dragged to the right follows the finger, stretching less the further it
// goes, and springs back when let go. Past SWIPE_FIRE it translates - the same toggle
// as the popup's button, so a second swipe hides it again - and the translate mark
// lights up the moment it crosses. Touch and pen only: a mouse drag is how desktop
// selects text.
//
// Nothing is added to the row to make this possible. The translate mark that fades
// in at the left edge is drawn only while a row is being swiped, and gone after.
const SWIPE_FIRE = 64; // px of travel that commits the swipe
const SWIPE_DECIDE = 10; // px before deciding whether this is a swipe or a scroll
let swipe = null; // { row, translate, reply, x0, y0, on, dir, act, armed, marks, id }
let swallowClick = false;

// the row a swipe could act on: a message with words in it, not a notice, a board or
// a control inside a row
// EVERY LIST OF MESSAGES SWIPES THE SAME WAY. Each says which of its elements are rows
// and how to translate one - the same call its popup's translate button makes, so a
// swipe and a tap can never disagree - and returns nothing for a row with no words.
//   the chat          channels, the global feed and guilds alike
//   the notes sheet   location notes, and a person's feed (a thread's replies too)
//   a dm thread
//   a stream's chat
// What translating a row means: the words, how, and where it stands. `state` is whatever
// holds the row's translation - a chat entry, a dm message, or a note's record.
function translateAct(content, state, run) {
	if (!content.trim()) return null;
	const shown = !!(state?.translation ? !state.translationHidden : state?.text && state.detected !== undefined);
	return { content, run, shown, busy: !!state?.translating };
}
const SWIPE_LISTS = [
	{
		list: () => terminal,
		row: "#terminal > .line:not(.system)",
		markLast: true, // see translate-hover.js
		act(row) {
			const entry = entries.find((en) => en.el === row);
			const content = entry && !entry.system ? String(entry.reply ? entry.reply.body : entry.text || "") : "";
			return translateAct(content, entry, () => translateTapped({ entryId: entry.id, content }));
		},
		reply(row) {
			const entry = entries.find((en) => en.el === row);
			// in the global feed a reply carries you into the message's channel (see
			// startReply); a row with no channel to go to does not move
			if (!entry || entry.system || !entry.pubkey) return null;
			if (inGlobalFeed() && (!entry.geo || entry.guild)) return null;
			return () => replyVia(() => openActionPopup(entry.pubkey, entry, "msg"));
		},
		// the global feed too: a reaction there lands in the message's own channel,
		// the same place it would from inside that channel
		react(row) {
			const entry = entries.find((en) => en.el === row);
			if (!entry || entry.system || !entry.id) return null;
			const to = reactionTargetFor(entry.id);
			return to ? { messageId: entry.id, to } : null;
		},
	},
	{
		list: () => notesList,
		row: ".noteItem",
		act(row) {
			const note = noteById(row.getAttribute("data-note-id"));
			const content = String(note?.content || "");
			return translateAct(content, noteTranslations.get(note?.id), () => translateTappedNote({ noteId: note.id, content }));
		},
		reply(row) {
			const note = noteById(row.getAttribute("data-note-id"));
			return note ? () => replyVia(() => openNoteActionPopup(note)) : null;
		},
		react(row) {
			const id = row.getAttribute("data-note-id");
			return id && noteReactions() && noteById(id) ? { noteId: id } : null;
		},
	},
	{
		list: () => dmThread,
		row: ".dmMsg",
		act(row) {
			const conv = conversations.get(activeDmPubkey);
			const msg = conv?.messages.find((m) => m.id === row.getAttribute("data-dm-id"));
			if (!msg) return null;
			// the words without the media links drawn above them, as the popup has it
			const images = extractImageUrls(msg.content);
			const play = splitPlayableUrls(msg.content);
			const content = stripShownMedia(msg.content, images.concat(play.audio, play.video));
			return translateAct(content, msg, () => translateTapped({ dmId: msg.id, dm: conv.pubkey, content }));
		},
		reply(row) {
			const id = row.getAttribute("data-dm-id");
			return id ? () => replyVia(() => openDmActionPopup(id)) : null;
		},
		react(row) {
			const id = row.getAttribute("data-dm-id");
			return id && activeDmPubkey ? { messageId: id, to: { dm: activeDmPubkey } } : null;
		},
	},
	{
		list: () => liveChatList,
		row: "[data-live-id]",
		markLast: true, // see translate-hover.js
		act(row) {
			const m = liveChatMsgs.find((x) => x.id === row.getAttribute("data-live-id"));
			const entry = m ? liveChatEntry(m) : null;
			const content = entry ? String(entry.reply ? entry.reply.body : entry.text || "") : "";
			return translateAct(content, entry, () => translateTapped({ live: liveRoomAddress, entryId: m.id, content }));
		},
		reply(row) {
			const m = liveChatMsgs.find((x) => x.id === row.getAttribute("data-live-id"));
			return m ? () => replyVia(() => openLiveActionPopup(m)) : null;
		},
		react(row) {
			const id = row.getAttribute("data-live-id");
			return id && liveRoomAddress ? { messageId: id, to: { live: liveRoomAddress } } : null;
		},
	},
];

// --- long-press to react ------------------------------------------------------------
//
// Hold a message (a finger, still) and a row of reactions rises from that spot: your
// saved ones - or a starter set while you have none - and "..." for the full picker.
// One tap reacts, a tap on one that is already yours takes it back, the same toggle the
// picker's favourites row is. Nothing is added to the message itself; the row exists
// only while it is up. Wherever a message can take a reaction, the global feed included.
const LONG_PRESS_MS = 450;
const LONG_PRESS_SLOP = 8; // px a finger may wander before a hold stops being one
const QUICK_REACTS_DEFAULT = ["\u2764\uFE0F", "\u{1F44D}", "\u{1F602}", "\u{1F62E}", "\u{1F622}", "\u{1F525}"];
const QUICK_REACTS_MAX = REACT_PINS_MAX; // one slot per favourite
let press = null; // { timer, x0, y0, spec, row, id }
let quickReact = null; // the open row's target: { messageId, to } or { noteId }
let quickReactEl = null;

// favourites first, then your most recent, then the defaults for whatever is
// still empty - so a new user sees a full row and a regular sees their own
function quickReactSet() {
	const { pinned, rest } = reactListOrdered();
	const out = [];
	for (const e of [...pinned, ...rest, ...QUICK_REACTS_DEFAULT]) {
		if (!out.includes(e)) out.push(e);
		if (out.length >= QUICK_REACTS_MAX) break;
	}
	return out;
}

function openQuickReact(target, x, y) {
	if (!quickReactEl) {
		quickReactEl = document.createElement("div");
		quickReactEl.className = "quickReact";
		quickReactEl.setAttribute("role", "menu");
		quickReactEl.hidden = true;
		document.body.append(quickReactEl);
		quickReactEl.addEventListener("click", (e) => {
			const b = e.target.closest("button");
			if (!b || !quickReact) return;
			const t0 = quickReact;
			const more = b.hasAttribute("data-quick-more");
			closeQuickReact({ keepHighlight: more });
			if (more) {
				if (t0.noteId) openNoteReactPicker(t0.noteId);
				else openReactPicker(t0.messageId, t0.to);
				return;
			}
			quickReactPick(t0, b.getAttribute("data-quick-react"));
		});
	}
	quickReact = target;
	quickReactEl.innerHTML = quickReactRowHtml(target);
	quickReactEl.hidden = false;
	placeQuickReact(x, y);
}

// Above the finger, below it when there is no room above, and ALWAYS wholly on screen.
//
// Sized with offsetWidth/offsetHeight, not getBoundingClientRect: the row opens with a
// scale-in animation, and the bounding rect is the TRANSFORMED box - measured on its
// first frame it was 60-92% of the row's real size, so the clamp kept a smaller box on
// screen than the one that then grew, and near an edge the grown row spilled off it.
// Layout sizes ignore transforms. The bounds are the visual viewport (what is actually
// visible with the keyboard up or the page zoomed) less the safe-area insets.
function placeQuickReact(x, y) {
	const el = quickReactEl;
	const vv = window.visualViewport;
	const vx = vv ? vv.offsetLeft : 0;
	const vy = vv ? vv.offsetTop : 0;
	const vw = vv ? vv.width : document.documentElement.clientWidth;
	const vh = vv ? vv.height : window.innerHeight;
	const m = 8;
	const { top: insetTop, bottom: insetBottom } = measuredInsets();
	const minX = vx + m;
	const maxX = vx + vw - m;
	const minY = vy + m + insetTop;
	const maxY = vy + vh - m - insetBottom;
	// never wider than the screen: past that it scrolls sideways inside itself (css)
	el.style.maxWidth = `${Math.max(0, maxX - minX)}px`;
	const w = el.offsetWidth;
	const h = el.offsetHeight;
	const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
	const left = clamp(x - w / 2, minX, Math.max(minX, maxX - w));
	const above = y - h - 18;
	const below = y + 22;
	const top = clamp(above >= minY ? above : below, minY, Math.max(minY, maxY - h));
	el.style.left = `${left}px`;
	el.style.top = `${top}px`;
	// grow out of the finger, wherever the row ended up relative to it
	el.style.transformOrigin = `${clamp(x - left, 0, w)}px ${clamp(y - top, 0, h)}px`;
}

// the buttons of a quick-react row (long press, or under a fullscreen picture)
function quickReactRowHtml(target) {
	const mine = (e) => (target.noteId ? noteReactedByMe(target.noteId, e) : reactions.mine(target.messageId, e, identity.pk));
	return (
		quickReactSet()
			.map((e) => `<button type="button" class="quickReactBtn${mine(e) ? " mine" : ""}" data-quick-react="${escapeHtml(e)}" aria-pressed="${mine(e)}">${escapeHtml(e)}</button>`)
			.join("") + `<button type="button" class="quickReactBtn quickReactMore" data-quick-more aria-label="${escapeHtml(t("actions.react"))}">&#8943;</button>`
	);
}

// one emoji onto the target, or off it if it is already yours
function quickReactPick(target, emoji) {
	if (target.noteId) {
		if (!reactOnNote(target.noteId, emoji)) appendSystem(t("notes.react_emoji_only"));
		return;
	}
	sendReaction(target.messageId, emoji, !reactions.mine(target.messageId, emoji, identity.pk), target.to);
}

function closeQuickReact({ keepHighlight = false } = {}) {
	quickReact = null;
	if (quickReactEl) quickReactEl.hidden = true;
	if (!keepHighlight) dropHighlight();
}

// The message being reacted to is lit while the choice is open - the quick row,
// and the full picker if "⋯" takes you there - in the same tint an @mention of
// its author would get, so it reads as the app's one way of saying "this line".
let heldRow = null;
function holdHighlight(row, target) {
	dropHighlight();
	const author = target.noteId ? noteById(target.noteId)?.pubkey : messageAuthorPubkey(target.messageId);
	if (!author) return;
	row.style.setProperty("--press-tint", pubkeyTint(author));
	row.classList.add("pressHeld");
	heldRow = row;
}
function dropHighlight() {
	if (!heldRow) return;
	heldRow.classList.remove("pressHeld");
	heldRow.style.removeProperty("--press-tint");
	heldRow = null;
}
// anything else touched, or the list scrolled under it: the row goes
document.addEventListener("pointerdown", (e) => quickReact && !quickReactEl.contains(e.target) && closeQuickReact(), true);
document.addEventListener("scroll", (e) => quickReact && e.target !== quickReactEl && closeQuickReact(), true);
document.addEventListener("keydown", (e) => e.key === "Escape" && quickReact && closeQuickReact());

function startPress(e, spec) {
	cancelPress();
	if (e.pointerType === "mouse" || !spec.react) return;
	if (e.target.closest("video, audio, input, textarea, button, a, [data-game], [data-sudo], [data-poll], [data-react-msg], .videoPreview, .voicePreview")) return;
	const row = e.target.closest(spec.row);
	if (!row || !spec.list().contains(row)) return;
	const p = { x0: e.clientX, y0: e.clientY, id: e.pointerId, fired: false };
	p.timer = setTimeout(() => {
		const target = spec.react(row);
		if (!target || press !== p) return;
		p.fired = true;
		if (swipe) endSwipe(false);
		openQuickReact(target, p.x0, p.y0);
		holdHighlight(row, target);
	}, LONG_PRESS_MS);
	press = p;
}
function cancelPress() {
	if (press) clearTimeout(press.timer);
	press = null;
}

// A swipe to the LEFT replies: exactly what the popup's reply button does, because it
// is that button. The row's popup is set up out of sight - the same context, the same
// rules about where a reply can go - and its reply is pressed; where the popup would
// not offer reply (the global feed), the swipe does nothing either.
function replyVia(openPopup) {
	openPopup();
	if (actionReply.hidden || !actionGate.classList.contains("show")) return void closeActionPopup();
	startReply(); // closes the popup itself; it never paints in between
}

// what a swipe on this row can do: { row, translate, reply }, either one possibly null
function swipeTarget(e, spec) {
	if (e.pointerType === "mouse") return null;
	if (e.target.closest("video, audio, input, textarea, button, a, [data-game], [data-sudo], [data-poll], .videoPreview, .voicePreview")) return null;
	const row = e.target.closest(spec.row);
	if (!row || !spec.list().contains(row)) return null;
	const translate = translateAvailable() ? spec.act(row)?.run : null;
	const reply = spec.reply ? spec.reply(row) : null;
	return translate || reply ? { row, translate, reply } : null;
}

function endSwipe(commit) {
	const s = swipe;
	swipe = null;
	if (!s) return;
	for (const m of Object.values(s.marks || {})) m.remove();
	if (!s.on) return;
	// the rubber band: a little past home, then settle
	s.row.style.transition = "transform 320ms cubic-bezier(0.25, 1.6, 0.4, 1)";
	s.row.style.transform = "";
	setTimeout(() => {
		s.row.style.transition = "";
		s.row.style.willChange = "";
	}, 340);
	// the tap that ends a swipe is not a tap on the message
	swallowClick = true;
	setTimeout(() => (swallowClick = false), 400);
	// decided by where the finger LETS GO, not where it started: past the trigger on
	// either side does that side, anywhere short of it is backing out
	if (commit && s.armed && s.act) s.act();
}

function onSwipeDown(e, spec) {
	if (swipe) endSwipe(false);
	const t = swipeTarget(e, spec);
	if (!t) return;
	swipe = { ...t, x0: e.clientX, y0: e.clientY, on: false, armed: false, marks: {}, dir: 0, act: null, id: e.pointerId };
}

// the icon waiting at the edge a row is pulled away from: translate at the left
// (revealed by a pull right), reply at the right. Made on first need.
function swipeMark(s, dir) {
	if (s.marks[dir]) return s.marks[dir];
	const r = s.row.getBoundingClientRect();
	const m = document.createElement("span");
	m.className = "swipeMark";
	m.textContent = dir > 0 ? "文A" : "\u21A9";
	m.style.top = `${r.top + Math.min(r.height, 40) / 2}px`;
	m.style.opacity = "0";
	if (dir > 0) m.style.left = `${Math.max(4, r.left + 2)}px`;
	else m.style.right = `${Math.max(4, document.documentElement.clientWidth - r.right + 2)}px`;
	document.body.append(m);
	return (s.marks[dir] = m);
}

function onSwipeMove(e) {
	const s = swipe;
	if (!s || e.pointerId !== s.id) return;
	const dx = e.clientX - s.x0;
	const dy = e.clientY - s.y0;
	if (!s.on) {
		if (Math.abs(dy) > SWIPE_DECIDE && Math.abs(dy) >= Math.abs(dx)) return endSwipe(false); // a scroll
		if (Math.abs(dx) < SWIPE_DECIDE || Math.abs(dx) < Math.abs(dy) * 1.5) return; // not yet
		s.on = true;
		s.row.style.willChange = "transform";
		s.row.style.transition = "none";
	}
	// The side is whichever one the finger is on NOW, so a pull can cross over
	// to the other action without letting go: right translates, left replies.
	const dir = dx >= 0 ? 1 : -1;
	const act = dir > 0 ? s.translate : s.reply;
	const pull = Math.abs(dx);
	let off;
	if (act) {
		// follows the finger 1:1 up to the trigger, then stretches - a rubber band
		off = pull <= SWIPE_FIRE ? pull : SWIPE_FIRE + (pull - SWIPE_FIRE) * 0.3;
		off = Math.min(off, SWIPE_FIRE * 1.8);
	} else {
		off = Math.min(pull * 0.15, 10); // nothing this way: it gives a little and stops
	}
	s.row.style.transform = `translateX(${dir * off}px)`;
	s.dir = dir;
	s.act = act;
	for (const d of [1, -1]) {
		const here = d === dir && act;
		if (!here && !s.marks[d]) continue;
		const m = swipeMark(s, d);
		m.style.opacity = here ? String(Math.min(1, pull / SWIPE_FIRE)) : "0";
		m.classList.toggle("armed", !!here && pull >= SWIPE_FIRE);
	}
	s.armed = !!act && pull >= SWIPE_FIRE;
}

wireTranslateHover(SWIPE_LISTS); // ...and the mouse's version of the swipe right

// the same gesture on every list; the click a swipe leaves behind is swallowed before
// any row tap sees it
for (const spec of SWIPE_LISTS) {
	const el = spec.list();
	if (!el) continue;
	el.addEventListener(
		"pointerdown",
		(e) => {
			onSwipeDown(e, spec);
			startPress(e, spec);
		},
		{ passive: true },
	);
	el.addEventListener(
		"pointermove",
		(e) => {
			// a hold is a still finger: wandering off, or a swipe starting, ends it
			if (press && !press.fired && e.pointerId === press.id && Math.hypot(e.clientX - press.x0, e.clientY - press.y0) > LONG_PRESS_SLOP) cancelPress();
			if (!press?.fired) onSwipeMove(e);
		},
		{ passive: true },
	);
	el.addEventListener("pointerup", (e) => {
		if (press?.fired) {
			// the lift after a hold is not a tap on the message
			swallowClick = true;
			setTimeout(() => (swallowClick = false), 600);
		}
		cancelPress();
		if (swipe && e.pointerId === swipe.id) endSwipe(true);
	});
	el.addEventListener("pointercancel", () => {
		cancelPress();
		endSwipe(false);
	});
	// the system's own long-press menu (text selection, "copy") would sit on top of ours
	el.addEventListener("contextmenu", (e) => {
		if (press?.fired || e.target.closest(spec.row)?.matches?.(spec.row)) {
			if (window.matchMedia?.("(pointer: coarse)").matches) e.preventDefault();
		}
	});
	el.addEventListener(
		"click",
		(e) => {
			if (!swallowClick) return;
			swallowClick = false;
			e.stopPropagation();
			e.preventDefault();
		},
		true,
	);
}

// tap a payment chip -> copy the raw invoice/token, and flash the chip label so
// it's clear it landed on the clipboard. no wallet redirect: copy is universal
// (desktop has no lightning: handler) and keeps glub hands-off - you paste into
// whatever wallet you already trust.
let payFlashTimer = null;
function copyPayChip(chip) {
	const raw = chip.dataset.invoice || "";
	const kind = chip.dataset.kind || "";
	// an ecash token opens in the wallet, which reads it and can ask its mint about it
	if (kind === "cashu") {
		openWallet({ token: raw });
		return;
	}
	// an invoice with an amount opens in the wallet when there is something to pay it
	// with; with nothing held, copying it out to another wallet is the useful thing
	if (kind === "lightning" && bolt11Sats(raw) && walletHeldSats() > 0) {
		openWallet({ invoice: raw });
		return;
	}
	const label = chip.querySelector(".payChipLabel");
	const was = label ? label.textContent : "";
	const flash = (key) => {
		if (!label) return;
		label.textContent = t(key);
		chip.classList.add("copied");
		clearTimeout(payFlashTimer);
		payFlashTimer = setTimeout(() => {
			label.textContent = was;
			chip.classList.remove("copied");
		}, 1500);
	};
	navigator.clipboard.writeText(raw).then(() => flash("payment.copied"), () => flash("payment.copy_failed"));
}

// who a zap from the popup goes to, if they can take one: a lightning address on their
// profile, and not you
function syncZapAction(pubkey, isSelf, { global = false } = {}) {
	actionZap.hidden = true;
	if (global || isSelf || !profilesActive()) return;
	const has = (p) => !!String(p?.lud16 || "").trim();
	if (has(profileCache.get(pubkey))) {
		actionZap.hidden = false;
		return;
	}
	fetchProfile(pubkey).then((p) => {
		if (has(p) && actionContext && actionContext.pubkey === pubkey && actionGate.classList.contains("show")) offerAction(actionZap);
	}, () => {});
}

actionZap.addEventListener("click", () => {
	const ctx = actionContext;
	closeActionPopup();
	const address = String(profileCache.get(ctx?.pubkey)?.lud16 || "").trim();
	if (!ctx || !address) return;
	// a note is zapped as itself; a chat line is gone in a moment, so it is the person
	openZap({ pubkey: ctx.pubkey, address, name: ctx.name || displayNameForPubkey(ctx.pubkey), eventId: ctx.noteId || "" });
});

// the profile card's lightning line: tapping it zaps them
profileIdent.addEventListener("click", (e) => {
	const row = e.target.closest('.identRow[data-claim="zap"], .identRow[data-claim="both"]');
	const pk = openProfilePubkey;
	const address = String(profileCache.get(pk)?.lud16 || "").trim();
	if (!row || !pk || !address || pk.toLowerCase() === identity.pk.toLowerCase()) return;
	openZap({ pubkey: pk, address, name: profileCache.get(pk)?.name || displayNameForPubkey(pk) });
});
walletTokenCopy.addEventListener("click", () => {
	if (!walletRaw) return;
	navigator.clipboard.writeText(walletRaw).then(
		() => {
			walletTokenCopy.textContent = t("wallet.copied");
			setTimeout(() => (walletTokenCopy.textContent = t("wallet.copy")), 1500);
		},
		() => {},
	);
});

actionClose.addEventListener("click", closeActionPopup);
actionGate.addEventListener("click", (e) => {
	if (e.target === actionGate) closeActionPopup();
});
actionJoinGeo.addEventListener("click", () => {
	const geo = actionContext && actionContext.geo;
	closeActionPopup();
	if (!geo || !/^[0-9a-z]{1,12}$/.test(geo)) return;
	clearForChat();
	focusChannel(geo);
});
actionNavigate.addEventListener("click", () => {
	const url = actionContext && actionContext.navUrl;
	closeActionPopup();
	// the popup closes either way: on android this hands off to another app and the
	// page stays where it is, so a popup left open would be waiting here on return
	if (url) openNavigation(url);
});
actionReply.addEventListener("click", startReply);
actionTranslate.addEventListener("click", () => {
	// same button, two subjects: a tapped note translates via the notes path, a
	// tapped chat message via the chat path.
	if (actionContext && actionContext.noteId) translateTappedNote();
	else translateTapped();
});
actionReact.addEventListener("click", () => {
	const ctx = actionContext;
	if (ctx && ctx.noteId) {
		closeActionPopup();
		openNoteReactPicker(ctx.noteId);
		return;
	}
	const id = ctx && (ctx.entryId || ctx.dmId);
	const to = ctx && ctx.live ? { live: ctx.live } : ctx && ctx.dmId ? { dm: ctx.dm } : ctx && ctx.guild ? { guild: ctx.guild } : ctx && ctx.geo ? { geo: ctx.geo } : null;
	closeActionPopup();
	openReactPicker(id, to);
});
actionEdit.addEventListener("click", startEdit);
editBannerCancel.addEventListener("click", cancelEdit);
actionCopy.addEventListener("click", copyTappedMessage);
actionWhitelist.addEventListener("click", toggleTappedWhitelist);
actionWhitelistAdmin.addEventListener("click", toggleTappedWhitelistAdmin);
actionHug.addEventListener("click", () => sendEmote("hug"));
actionSlap.addEventListener("click", () => sendEmote("slap"));
actionBlock.addEventListener("click", blockUser);
// Drop the ROUTE, not the person, and only for this session. See the note above
// STORAGE_RELAY_BLOCK_KEY for why it does not outlive the tab.
//
// The url is read out of actionContext BEFORE closeActionPopup, which nulls it - the
// same order openJsonView had to be fixed into after reading it afterwards threw on
// every open.
actionDisconnectRelay.addEventListener("click", () => {
	const url = (actionContext && actionContext.relay) || "";
	const live = !!(actionContext && actionContext.live);
	const host = relayHost(url);
	closeActionPopup();
	if (!url || !addLocalRelayBlock(url)) return;
	applyRelayBlocks();
	// a stream's room holds sockets of its own, outside the pool applyRelayBlocks manages
	if (liveRoom) {
		liveRoom.dropBlocked();
		renderLiveChat();
	}
	if (live) liveChatNote(t("system.relay_dropped", { host, n: localBlockedRelays().length }));
	// Named, counted, and told both ways back in the same breath - the command and the
	// reload. A one-tap removal with no visible undo is a trap.
	appendSystem(t("system.relay_dropped", { host, n: localBlockedRelays().length }));
});
// tap a message -> see who wrote it. The card is the one place the npub, the bio
// and the verified addresses live, and until now the only way in was the users
// list - which only holds people who are still around.
actionProfile.addEventListener("click", () => {
	const pubkey = actionContext && actionContext.pubkey;
	// One call covers both cases, because a place is read off the screen: tapping a
	// message in CHAT records nothing (there is no trail yet), and tapping a note in
	// the sheet records the sheet.
	navPush();
	closeActionPopup();
	if (pubkey) openProfileCard(pubkey);
});
// --- fullscreen media ------------------------------------------------------------------
//
// The tapped message's pictures and videos, one at a time, as large as the screen. The
// browser's own fullscreen is asked for too where it is allowed (not iOS, where the
// overlay covering the page does the same job). Swipe, the arrow keys, or a tap on
// either side moves between them; [EXIT], Escape or the system back-out closes it.
const viewerGate = document.getElementById("viewerGate");
const viewerStage = document.getElementById("viewerStage");
const viewerReact = document.getElementById("viewerReact");
const viewerCopy = document.getElementById("viewerCopy");
const viewerSave = document.getElementById("viewerSave");
const viewerCount = document.getElementById("viewerCount");
const viewerClose = document.getElementById("viewerClose");
let viewer = null; // { urls, videos: Set, i, react }
let viewerGhost = null; // { x, y, at }: where a tap just closed the viewer

function openViewer(urls, start = 0, videos = [], react = null) {
	if (!urls.length) return;
	viewer = { urls, videos: new Set(videos), i: Math.max(0, Math.min(start, urls.length - 1)), react };
	viewerGate.hidden = false;
	showViewerItem();
	renderViewerReact();
	try {
		viewerGate.requestFullscreen?.({ navigationUI: "hide" })?.catch(() => {});
	} catch {}
}

function showViewerItem() {
	if (!viewer) return;
	const url = viewer.urls[viewer.i];
	const video = viewer.videos.has(url) || isGalleryVideo(url);
	viewerStage.innerHTML = video
		? `<video src="${escapeHtml(url)}" controls autoplay playsinline></video>`
		: `<img src="${escapeHtml(url)}" alt="" draggable="false">`; // a drag is a swipe here, not "drag the picture out"
	viewerCount.textContent = viewer.urls.length > 1 ? `${viewer.i + 1} / ${viewer.urls.length}` : "";
}

function stepViewer(d) {
	if (!viewer || viewer.urls.length < 2) return;
	viewer.i = (viewer.i + d + viewer.urls.length) % viewer.urls.length;
	showViewerItem();
}

function closeViewer() {
	if (!viewer) return;
	viewer = null;
	viewerStage.innerHTML = ""; // stops a playing video
	viewerReact.innerHTML = "";
	viewerGate.hidden = true;
	if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

// --- media taps -------------------------------------------------------------------
// No fullscreen buttons anywhere: the picture itself is the control.
//   blurred         tap reveals it, and it stays revealed
//   revealed        tap opens it fullscreen; double tap blurs it again
//   never blurred   tap opens it fullscreen at once (nothing to wait for)
// A long press is still "react", like on any message. One handler for every list,
// ahead of the rows' own taps so a tap on a picture never opens the message popup.
// Reveal and hide patch the element in place rather than repainting a list, so the
// same code serves chat, notes, DMs and live chat.
const DOUBLE_TAP_MS = 260;

// A tap closes the viewer on the finger's LIFT, and the browser then delivers that
// same tap's click to whatever is now under it - often the very picture that opened
// it, which would open it again. That click was meant for the viewer: swallow it.
// Only that one: soon after, and where the finger was. Registered before the media
// taps so it runs first.
const VIEWER_GHOST_MS = 450;
document.addEventListener(
	"click",
	(e) => {
		const g = viewerGhost;
		if (!g) return;
		viewerGhost = null;
		if (Date.now() - g.at > VIEWER_GHOST_MS || Math.hypot(e.clientX - g.x, e.clientY - g.y) > 24) return;
		e.stopImmediatePropagation();
		e.preventDefault();
	},
	true,
);
let mediaTap = null; // { el, timer } - a tap on a hideable picture, waiting for a second

function revealMediaEl(el, key) {
	revealedImages.add(key);
	el.removeAttribute("data-img-toggle");
	el.removeAttribute("data-scan-url");
	const videoUrl = el.getAttribute("data-video-url");
	if (videoUrl) {
		// a video has no picture under its blur: it becomes the player
		el.outerHTML = `<div class="videoPreview">${videoPlayerHtml(videoUrl)}</div>`;
		return;
	}
	el.querySelector(".chatImagePreviewCensored")?.classList.remove("chatImagePreviewCensored");
	el.querySelector(".mediaCensorOverlay")?.remove();
	el.setAttribute("data-img-hide", key);
}

function hideMediaEl(el) {
	const key = el.getAttribute("data-img-hide");
	if (!key) return;
	revealedImages.delete(key);
	const img = el.querySelector("img.chatImagePreview");
	if (!img) return;
	el.removeAttribute("data-img-hide");
	el.setAttribute("data-img-toggle", key);
	img.classList.add("chatImagePreviewCensored");
	const o = document.createElement("div");
	o.className = "mediaCensorOverlay";
	o.textContent = scanOverlayText(img.getAttribute("src") || "");
	el.append(o);
}

// the row a picture belongs to, and what a reaction from the viewer would land on
function mediaRowTarget(el) {
	for (const spec of SWIPE_LISTS) {
		const list = spec.list();
		if (!list || !list.contains(el)) continue;
		const row = el.closest(spec.row);
		if (!row) break;
		return { row, react: spec.react ? spec.react(row) : null };
	}
	return { row: el.parentElement, react: null };
}

function openMediaViewer(el) {
	const { row, react } = mediaRowTarget(el);
	const imgs = [...(row || el).querySelectorAll(".mediaPreview img.chatImagePreview:not(.chatImagePreviewCensored)")];
	const urls = imgs.map((i) => i.getAttribute("src")).filter(Boolean);
	const mine = el.querySelector("img.chatImagePreview")?.getAttribute("src");
	if (!urls.length) return;
	openViewer(urls, Math.max(0, urls.indexOf(mine)), [], react);
}

document.addEventListener(
	"click",
	(e) => {
		if (swallowClick) return; // the lift after a long press or a swipe: the list eats it
		const el = e.target.closest?.(".mediaPreview");
		if (!el || el.closest("#viewerGate")) return;
		e.stopPropagation();
		e.preventDefault();
		const key = el.getAttribute("data-img-toggle");
		if (key) return void revealMediaEl(el, key);
		if (!el.hasAttribute("data-img-hide")) return void openMediaViewer(el);
		if (mediaTap && mediaTap.el === el) {
			clearTimeout(mediaTap.timer);
			mediaTap = null;
			hideMediaEl(el);
			return;
		}
		if (mediaTap) clearTimeout(mediaTap.timer);
		const tap = { el };
		tap.timer = setTimeout(() => {
			if (mediaTap === tap) mediaTap = null;
			if (el.isConnected) openMediaViewer(el);
		}, DOUBLE_TAP_MS);
		mediaTap = tap;
	},
	true,
);
viewerClose.addEventListener("click", closeViewer);

// Copy and save, for the picture on screen. The popup has them too, but a message
// that is nothing but a link has no words to tap to reach it - the picture is the
// whole message. Each says it worked in its own label: a notice in the chat would
// land behind the viewer.
function flashViewerLabel(el, key) {
	clearTimeout(el._flash);
	el.textContent = t(key);
	el._flash = setTimeout(() => (el.textContent = t(el.dataset.i18n)), 1600);
}
viewerCopy.addEventListener("click", async () => {
	const url = viewer?.urls[viewer.i];
	if (!url) return;
	try {
		await navigator.clipboard.writeText(url);
		flashViewerLabel(viewerCopy, "viewer.copied");
	} catch {
		flashViewerLabel(viewerCopy, "viewer.failed");
	}
});
viewerSave.addEventListener("click", async () => {
	const url = viewer?.urls[viewer.i];
	if (!url || viewerSave.dataset.busy) return;
	viewerSave.dataset.busy = "1";
	viewerSave.textContent = t("viewer.saving");
	const n = await saveMediaToGallery([url]).catch(() => 0);
	delete viewerSave.dataset.busy;
	flashViewerLabel(viewerSave, n ? "viewer.saved" : "viewer.failed");
});

// The quick reactions under the picture, for the message it came in: the same row a
// long press offers, so looking at something and reacting to it is one place.
function renderViewerReact() {
	const target = viewer?.react;
	viewerReact.hidden = !target;
	if (!target) return void (viewerReact.innerHTML = "");
	viewerReact.innerHTML = quickReactRowHtml(target);
}
viewerReact.addEventListener("click", (e) => {
	const b = e.target.closest("button");
	const target = viewer?.react;
	if (!b || !target) return;
	if (b.hasAttribute("data-quick-more")) {
		closeViewer(); // the picker draws under the viewer
		if (target.noteId) openNoteReactPicker(target.noteId);
		else openReactPicker(target.messageId, target.to);
		return;
	}
	quickReactPick(target, b.getAttribute("data-quick-react"));
	renderViewerReact(); // stays open: yours lights up, tap again to take it back
});
// leaving the browser's fullscreen (Escape, the back gesture) leaves the viewer too
document.addEventListener("fullscreenchange", () => {
	if (!document.fullscreenElement && viewer) closeViewer();
});
document.addEventListener("keydown", (e) => {
	if (!viewer) return;
	if (e.key === "Escape") closeViewer();
	else if (e.key === "ArrowLeft") stepViewer(-1);
	else if (e.key === "ArrowRight") stepViewer(1);
	else return;
	e.preventDefault();
});
// swipe between items; a tap on the outer thirds of a picture steps, in the middle
// (or off the picture) closes. A video keeps its taps for its own controls.
let viewerDown = null;
viewerStage.addEventListener("pointerdown", (e) => {
	viewerDown = { x: e.clientX, y: e.clientY };
});
viewerStage.addEventListener("pointerup", (e) => {
	const d = viewerDown;
	viewerDown = null;
	if (!d || !viewer) return;
	const dx = e.clientX - d.x;
	const dy = e.clientY - d.y;
	if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) return stepViewer(dx < 0 ? 1 : -1);
	if (dy > 80 && dy > Math.abs(dx)) return closeViewer(); // swipe down puts it away
	if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
	if (e.target.closest("video")) return;
	const w = viewerStage.clientWidth;
	if (viewer.urls.length > 1 && e.clientX < w / 3) stepViewer(-1);
	else if (viewer.urls.length > 1 && e.clientX > (w * 2) / 3) stepViewer(1);
	else {
		closeViewer();
		// a tap leaves a click behind; a swipe, Escape or [EXIT] does not
		viewerGhost = { x: e.clientX, y: e.clientY, at: Date.now() };
	}
});

actionSaveMedia.addEventListener("click", () => {
	const urls = (actionContext && actionContext.media) || [];
	const text = (actionContext && actionContext.content) || "";
	const rich = (actionContext && actionContext.rich) || "";
	closeActionPopup();
	// pictures win when the message has both: the url is what makes the message
	// re-sendable, and the caption around it comes back with it anyway.
	if (!urls.length) {
		if (galleryAddText(text, rich)) {
			appendSystem(t("gallery.saved", { count: 1 }));
		}
		return;
	}
	saveMediaToGallery(urls);
});

// Pictures into the gallery; resolves to how many made it. Shared by the popup's
// save and the viewer's.
function saveMediaToGallery(urls) {
	// Anything already on a permanent host is saved immediately - there is nothing to
	// wait for, and a picture appearing in the grid the instant you asked is the whole
	// feel of the thing. Only our own expiring urls take the slow path.
	const keep = urls.filter((u) => !isEphemeralMedia(u));
	const temporary = urls.filter((u) => isEphemeralMedia(u));
	for (const u of keep) galleryAddImage(u);
	if (keep.length) appendSystem(t("gallery.saved", { count: keep.length }));
	if (!temporary.length) return Promise.resolve(keep.length);

	appendSystem(t("gallery.rehosting"));
	return (async () => {
		let saved = 0;
		for (const u of temporary) {
			const hosted = await rehostForGallery(u);
			if (!hosted) continue;
			galleryAddImage(hosted);
			saved++;
		}
		if (galleryGate.classList.contains("show")) renderGallery();
		if (saved) appendSystem(t("gallery.saved", { count: saved }));
		if (saved < temporary.length) appendSystem(t("gallery.rehost_failed"));
		return keep.length + saved;
	})();
}

actionHide.addEventListener("click", () => {
	const id = actionContext && actionContext.entryId;
	closeActionPopup();
	if (!id) return;
	hiddenMessages.add(id);
	revealedMessages.delete(id); // put it back even if it had been revealed
	if (liveChatMsgs.some((m) => m.id === id)) renderLiveChat(); // a line in a stream's room
	const entry = entries.find((e) => e.id === id);
	if (entry) {
		// In the global feed the row does not get a placeholder, it stops being drawn -
		// and that is a VISIBILITY decision, which rerenderEntryEl cannot make: it
		// rewrites a row's contents in place and has no opinion about whether the row
		// should be there. Hiding by hand went through it and so left a placeholder
		// standing in a feed where nothing else censored leaves one. In a focused
		// channel the placeholder is exactly what we want, so there it is the right
		// call and the cheaper one.
		if (inGlobalFeed()) {
			rerenderTerminal();
			noteCensorHeld();
		} else rerenderEntryEl(entry);
		// ...and it fades like any other hidden line. It wears the same placeholder, so
		// leaving it permanent would mean the label meant two different things - one
		// that goes and one that does not - decided by how it came to be hidden, which
		// is not something a reader can see. Hiding something is a way of saying you do
		// not want it on screen; a marker that outlives the message is still on screen.
		// (Both moot in the global feed, where there is no placeholder to fade.)
		//
		// Reached here as well as at insert because hiding is a decision made LATER:
		// the line arrived readable, so it never had a timer, and re-hiding after a
		// reveal has to start a fresh one where the reveal cancelled the last.
		syncCensorTimer(entry);
	}
});

// Withdrawing a guild message asks first, like withdrawing a note does: it is
// one-way, and the popup it starts from can be opened by tapping any message in
// a busy thread. Both are read off actionContext BEFORE the popup closes, since
// closing clears it.
actionDelete.addEventListener("click", async () => {
	const id = actionContext && actionContext.entryId;
	const preview = String((actionContext && actionContext.content) || "").trim();
	closeActionPopup();
	const yes = await askConfirm({
		title: t("guild.delete_confirm"),
		preview,
		ok: t("guild.delete_confirm_ok"),
	});
	if (!yes) return;
	appendSystem(guildDeleteMessage(id) ? t("guild.deleted") : t("guild.delete_failed"));
});
replyBannerCancel.addEventListener("click", cancelReply);
notesReplyBannerCancel.addEventListener("click", cancelNoteReply);
replyBannerToggle.addEventListener("click", toggleReplyMention);

dmListClose.addEventListener("click", () => exitMenuPage("messages", closeDmList));
dmListGate.addEventListener("click", (e) => {
	if (e.target === dmListGate) exitMenuPage("messages", closeDmList);
});
dmList.addEventListener("click", (e) => {
	// checked before the rows, since the bar, its clear and the per-row accept all
	// sit inside or among them - a row click would otherwise swallow the accept and
	// open the thread instead
	const accept = e.target.closest("[data-dm-accept]");
	if (accept) {
		acceptDmRequest(accept.getAttribute("data-dm-accept"));
		return;
	}
	const del = e.target.closest("[data-dm-del]");
	if (del) {
		deleteConversation(del.getAttribute("data-dm-del"));
		return;
	}
	if (e.target.closest("[data-dm-clear]")) {
		clearRequests();
		return;
	}
	if (e.target.closest("[data-dm-requests]")) {
		requestsOpen = !requestsOpen;
		renderDmList();
		return;
	}
	const row = e.target.closest(".dmRow");
	if (row && row.dataset.user) openDmConversation(row.dataset.user);
});

dmClose.addEventListener("click", closeDm);
// The header handle opens their card, over the thread rather than instead of it -
// so closing the card puts you back in the conversation you were reading. That only
// works because the DM gates sit below the shared gate layer; see the z-index note
// on #dmGate.
// The name at the top of a dm is a panic wipe too: three taps inside a second, the same
// as the brand. A private conversation is exactly where somebody needs it fastest, and
// it used to mean backing out of the thread and the inbox first. One tap still opens
// their card - on the same short fuse the brand uses, so a triple tap can preempt it.
let dmPeerTaps = [];
let dmPeerOpenTimer = null;
dmPeerName.addEventListener("click", () => {
	const now = Date.now();
	dmPeerTaps = dmPeerTaps.filter((t) => now - t < 900);
	dmPeerTaps.push(now);
	if (dmPeerTaps.length >= 3) {
		clearTimeout(dmPeerOpenTimer);
		dmPeerTaps = [];
		panic();
		return;
	}
	clearTimeout(dmPeerOpenTimer);
	dmPeerOpenTimer = setTimeout(openDmPeerCard, 350);
});
function openDmPeerCard() {
	if (!activeDmPubkey) return;
	// the card is the profile feature; with profiles off it would open empty, and
	// openProfileCard simply returns - so say why rather than have a dead handle
	if (!profilesActive()) {
		appendSystemRich(t("system.profile_needs_profiles"), SYSTEM_TTL_LONG_MS);
		return;
	}
	openProfileCard(activeDmPubkey);
}
dmReplyBannerCancel.addEventListener("click", cancelDmReply);
// tap a blurred image in a thread to reveal it. The terminal has its own copy of
// this because it re-renders a single entry in place; a thread just redraws.
dmThread.addEventListener("click", (e) => {
	// An inline @mention opens the person it names, and is claimed before the
	// row-level taps: the row would otherwise open the action popup for whoever wrote
	// the message, which is the wrong person entirely.
	const mention = e.target.closest("[data-mention]");
	if (mention) {
		e.stopPropagation();
		openMentionedProfile(mention.getAttribute("data-mention"));
		return;
	}
	const pill = e.target.closest("[data-react-msg]");
	if (pill) {
		e.stopPropagation();
		toggleReaction(pill.getAttribute("data-react-msg"), pill.getAttribute("data-react-emoji"));
		return;
	}
	const toggle = e.target.closest("[data-img-toggle]");
	if (toggle && toggle.dataset.imgToggle) {
		const key = toggle.dataset.imgToggle;
		if (revealedImages.has(key)) revealedImages.delete(key);
		else revealedImages.add(key);
		renderDmThread();
		return;
	}
	// links keep their own behaviour, and a tap that was really a text selection
	// isn't a tap - same two guards the terminal uses
	if (e.target.closest("a, video, audio, .videoPreview, .voicePreview")) return; // players keep their taps too
	if (String(window.getSelection() || "").length) return;
	const bubble = e.target.closest("[data-dm-id]");
	// a bubble draws no name to tap: the person is a step up from the words
	if (bubble) openDmActionPopup(bubble.getAttribute("data-dm-id"), e.target.closest(".dmMeta") ? "time" : "msg");
});

// On a touch keyboard the return key is a plain newline: only the drawn send
// button sends. A physical keyboard (desktop, or a pointer-fine tablet setup)
// keeps enter-to-send with shift+enter for a line break.
const TOUCH_KEYBOARD = window.matchMedia?.("(hover: none) and (pointer: coarse)");
function enterSends(e) {
	if (e.key !== "Enter" || e.shiftKey || e.isComposing) return false;
	return !TOUCH_KEYBOARD?.matches;
}
dmSendBtn.addEventListener("click", sendDmFromComposer);
dmInput.addEventListener("keydown", (e) => {
	if (enterSends(e)) {
		e.preventDefault();
		sendDmFromComposer();
	}
});
dmInput.addEventListener("input", () => autoGrowComposer(dmInput));

// in a focused channel the status is "N USERS   [EXIT]": tapping the user count
// opens the user list, tapping anywhere else (incl. [EXIT]) leaves the channel.
// In global view it's the relay readout, which opens the server-assist popup.
statusEl.addEventListener("click", (e) => {
	// the relay readout opens the server-assist popup wherever it appears; the brand
	// is the way into settings
	if (e.target.closest(".tapRelays")) {
		openAssistPopup();
		return;
	}
	// Leaving a guild lands you back at the guild gate, not in the global feed.
	//
	// A guild is a room you reached THROUGH that gate, so the way out of it is the
	// way you came in - and it is the only door you can reach the others from.
	// Dropping into the global feed instead put you somewhere you never asked to be
	// and made re-entering a second guild a trip back out through the name gate.
	//
	// Only this gesture. leaveGuild() is also called when a guild is forgotten, and
	// that one should not reopen a list the guild has just been removed from.
	if (focusedGuild) {
		leaveGuild();
		openGuildGate();
		return;
	}
	if (!focusedGeo) {
		openAssistPopup(); // in global view the whole status is the relay readout
		return;
	}
	if (e.target.closest(".tapUsers")) openUsers();
	else exitFocus();
});

assistToggle?.addEventListener("change", () => applyAssistChoice(assistToggle.checked));

// One setting, two switches (settings, and the popup off the relay readout): both
// land here, and each is synced to the other.
async function applyAssistChoice(on) {
	if (assistToggle) assistToggle.checked = on;
	syncAssistChoice(on);
	setAssistEnabled(on);
	syncProfilesRow(); // profiles depend on assist, so reflect that immediately
	syncAssistNow();
	if (on) {
		// flip to assist if the api is reachable; otherwise stay on relays and let
		// the maintain loop promote us once it comes up. Re-check the toggle after
		// the await - the user may have flipped it back off while the health check
		// was in flight.
		if ((await checkApiHealth()) && getAssistEnabled()) enterAssistMode();
	} else {
		setApiAvailable(false);
		setApiHealth(null);
		enterRelayMode();
	}
	syncSelfView(); // assist gates profiles, so "you" may flip back to orange
	syncAssistNow();
}

// "now: ..." under the popup's switch - what is actually happening, which can differ
// from the switch while the server is being reached (or is down).
function syncAssistNow() {
	if (!assistNow) return;
	const on = getAssistEnabled();
	if (liveSource === "assist") assistNow.textContent = t("assist.now_assist");
	else if (on) assistNow.textContent = t("assist.now_waiting");
	else assistNow.textContent = t("assist.now_relays", { n: pool.connectedCount });
}

// the two buttons are one switch: the pressed one is what is chosen
function syncAssistChoice(on = getAssistEnabled()) {
	if (!assistUseServer) return;
	assistUseServer.setAttribute("aria-pressed", on ? "true" : "false");
	assistUseRelays.setAttribute("aria-pressed", on ? "false" : "true");
	relayLimitRow.hidden = on; // the count only means something on relays
	// the line under the title describes whichever is chosen. Through data-i18n, so a
	// language switch re-translates the right one.
	const introKey = on ? "assist.intro" : "assist.intro_relays";
	assistIntro.setAttribute("data-i18n", introKey);
	assistIntro.textContent = t(introKey);
	syncRelayLimit();
}

// the "relays" stepper: auto, or a count from 1 to the whole list
function syncRelayLimit() {
	const n = getRelayLimit();
	relayLimitInput.value = n ? String(n) : "";
	relayLimitInput.max = String(Math.max(1, allRelays.length));
	relayLimitDown.disabled = n === 1;
	relayLimitUp.disabled = !!n && n >= allRelays.length;
}

// Applied after a short pause, so tapping + ten times re-dials once rather than ten
// times. Quietly: the channel's "connecting to N relays" line is for joining a
// channel, not for every tap here.
let relayLimitTimer = null;
function changeRelayLimit(n) {
	const max = Math.max(1, allRelays.length);
	setRelayLimit(n > 0 ? Math.min(Math.max(1, n), max) : 0);
	syncRelayLimit();
	clearTimeout(relayLimitTimer);
	relayLimitTimer = setTimeout(() => {
		if (liveSource === "relays" && allRelays.length) enterRelayMode({ quiet: true });
	}, 600);
}

// stepping from auto starts from what is actually held
function stepRelayLimit(dir) {
	const cur = getRelayLimit() || pool.total || (focusedGeo ? 12 : allRelays.length);
	changeRelayLimit(cur + dir);
}

function openAssistPopup() {
	syncAssistChoice();
	syncAssistNow();
	assistGate.classList.add("show");
}

function closeAssistPopup() {
	assistGate.classList.remove("show");
}

assistUseServer.addEventListener("click", () => getAssistEnabled() || applyAssistChoice(true));
assistUseRelays.addEventListener("click", () => getAssistEnabled() && applyAssistChoice(false));
relayLimitDown.addEventListener("click", () => stepRelayLimit(-1));
relayLimitUp.addEventListener("click", () => stepRelayLimit(1));
relayLimitAuto.addEventListener("click", () => changeRelayLimit(0));
// typed: empty is auto, anything else is clamped into range once you're done typing
relayLimitInput.addEventListener("change", () => changeRelayLimit(parseInt(relayLimitInput.value, 10) || 0));
relayLimitInput.addEventListener("keydown", (e) => {
	if (e.key === "Enter") relayLimitInput.blur();
});
assistClose.addEventListener("click", closeAssistPopup);
translateGo.addEventListener("click", () => settleTranslateDownload(true));
translateNo.addEventListener("click", () => settleTranslateDownload(translateNo.dataset.answer === "server" ? "server" : false));
translateClose.addEventListener("click", () => settleTranslateDownload(false));
assistGate.addEventListener("click", (e) => {
	if (e.target === assistGate) closeAssistPopup();
});

profilesToggle.addEventListener("change", () => {
	if (profilesToggle.disabled) return;
	setProfilesEnabled(profilesToggle.checked);
	syncSelfView(); // "you" switches between orange+bold and your real per-key color
	// ...and so do the two places on this panel that draw you: the tag hint and the
	// line preview. repaintSelfLines covers the feed; these were left behind, which
	// only became visible once they started carrying your colour at all.
	syncRotateTag();
	renderFormatPreview(formatInput.value);
	syncProfileEditVisibility(); // show/hide the profile editor with the setting
	if (usersGate.classList.contains("show")) openUsers(); // reflect avatars on/off
});

// off: translations go to the server from here on, and the downloaded models are deleted
// so the space comes back at once (see forgetOnDeviceModels). On again asks before the
// next download, as the first time did.
localTranslateToggle.addEventListener("change", () => {
	setLocalTranslateEnabled(localTranslateToggle.checked);
	if (!localTranslateToggle.checked) {
		forgetOnDeviceModels();
		try {
			localStorage.removeItem(STORAGE_TRANSLATE_OK_KEY);
		} catch {}
	}
});

// takes effect at the next launch: the splash has long gone by the time settings is open
splashToggle.addEventListener("change", () => setSplashEnabled(splashToggle.checked));
desktopToggle.addEventListener("change", () => {
	setDesktopEnabled(desktopToggle.checked);
	desk?.apply();
});

wotLabelsToggle.addEventListener("change", () => {
	// Nothing to repaint: the label is not on screen (settings is), and the next tap of
	// the switch reads the setting fresh.
	setWotLabelsEnabled(wotLabelsToggle.checked);
});

// The theme sound switch: drawn only while the theme has sounds to switch (see
// `sound` in js/themes.js) - under any other theme it would be a switch for nothing.
function syncThemeSoundRow() {
	if (!themeSoundRow) return;
	themeSoundRow.hidden = !activeTheme().sound;
	themeSoundToggle.checked = themeSoundOn();
}
themeSoundToggle?.addEventListener("change", () => setThemeSound(themeSoundToggle.checked));

retroToggle.addEventListener("change", () => {
	setRetroEnabled(retroToggle.checked);
	syncRetro(); // pure CSS gate - takes effect instantly, nothing to re-render
	themeEvent("retro", { on: retroToggle.checked }); // fallout powers its tube on
});

// (commented out with its settings row while auto-translate is switched off - see
// getAutoTranslate)
/*
// on asks for the model download first (once ever); a no leaves it off
autoTranslateToggle.addEventListener("change", async () => {
	if (!autoTranslateToggle.checked) {
		setAutoTranslate(false);
		stopAutoTranslate();
		return;
	}
	if (!(await translateConsent())) {
		autoTranslateToggle.checked = false;
		return;
	}
	setAutoTranslate(true);
	autoConsentAsked = false;
	startAutoTranslate();
});
*/

textSizeDown.addEventListener("click", () => stepTextScale(-1));
textSizeUp.addEventListener("click", () => stepTextScale(1));

fontSelect.addEventListener("change", () => {
	const before = renderedFontStack();
	setFont(fontSelect.value);
	syncFont(); // same: a variable swap, so the whole app restyles on the next frame
	settleFontChange(before);
});

// WEBKIT DOES NOT ALWAYS REDRAW A FONT CHANGE IN PLACE.
//
// The face comes from a custom property (--font-stack) swapped by a class on <html>,
// and Safari - every browser on an iPhone - can keep painting the old face after that
// swap, most of all when the new one is a webfont not yet fetched: the style changes,
// the text does not, until the page is reloaded. Chromium redraws at once, so it is
// left alone.
//
// So on WebKit, when the face actually changed, fetch it first (so the reload paints
// with it from the first frame) and reload - reopening settings where you were, so
// the change reads as a blink rather than as being thrown out of the panel.
const IS_WEBKIT = /AppleWebKit/.test(navigator.userAgent) && (!/Chrome\/|Chromium|Edg\//.test(navigator.userAgent) || /CriOS|FxiOS|EdgiOS/.test(navigator.userAgent));
const REOPEN_SETTINGS_KEY = "glub_reopen_settings";
function renderedFontStack() {
	return getComputedStyle(document.body).fontFamily;
}
async function settleFontChange(before) {
	const after = renderedFontStack();
	if (!IS_WEBKIT || after === before) return;
	try {
		const w = getComputedStyle(document.body).fontWeight || "400";
		await Promise.race([document.fonts.load(`${w} 16px ${after}`), new Promise((r) => setTimeout(r, 2500))]);
	} catch {} // a face that will not load still gets the reload; the fallback is fine
	try {
		sessionStorage.setItem(REOPEN_SETTINGS_KEY, String(settingsList.scrollTop || 0));
	} catch {}
	location.reload();
}
// ...and the other end of it: back where the reader was
try {
	const top = sessionStorage.getItem(REOPEN_SETTINGS_KEY);
	if (top !== null) {
		sessionStorage.removeItem(REOPEN_SETTINGS_KEY);
		requestAnimationFrame(() => {
			openSettings();
			settingsList.scrollTop = Number(top) || 0;
		});
	}
} catch {}

flairFxToggle.addEventListener("change", () => {
	setFlairFxEnabled(flairFxToggle.checked);
	syncFlairPickRow(); // the picker belongs to this switch
	syncFlairFx();
	// the budget owns the parked class on every row, so re-running it is the whole
	// of "apply" - in both directions, and without touching the buffer.
	applyFlairBudget();
});

clientToggle.addEventListener("change", () => {
	setClientTagEnabled(clientToggle.checked); // applies to the next event you send
});

localToggle.addEventListener("change", () => {
	setLocalTagEnabled(localToggle.checked); // on => next events omit the teleport tag
});

// The manual switch goes inert while location services is on, because location
// services overrides it outright - leaving it live would let you set a value that
// silently does nothing, which is worse than not offering it. Its checkbox is
// disabled as well as the row being dimmed: `pointer-events: none` stops a tap but
// not a keyboard.
function syncLocalRow() {
	const auto = getLocationServicesEnabled();
	localRow.classList.toggle("disabled", auto);
	localToggle.disabled = auto;
	syncHomeChannelRow();
}

// ...and the home channel switch is the mirror image: inert while location services
// is OFF, because without it there is no home to open. Its own setting is kept as it
// was, so turning location services back on finds it where you left it.
function syncHomeChannelRow() {
	const off = !getLocationServicesEnabled();
	homeChannelRow.classList.toggle("disabled", off);
	homeChannelToggle.disabled = off;
	homeChannelToggle.checked = !off && getHomeChannelEnabled(); // off is what it does, so off is what it says
}

homeChannelToggle.addEventListener("change", () => {
	setHomeChannelEnabled(homeChannelToggle.checked); // takes effect on the next launch
});

geoToggle.addEventListener("change", () => {
	const on = geoToggle.checked;
	if (!on) {
		setLocationServicesEnabled(false);
		stopGeoWatch();
		syncLocalRow();
		return;
	}
	if (!navigator.geolocation) {
		geoToggle.checked = false;
		appendSystem(t("system.location_failed"));
		return;
	}
	// Ask BEFORE storing the setting. A toggle that sits on while the browser has
	// refused to say where you are is a lie about what the app is doing - so the
	// permission answer decides whether it stays on, and a refusal puts it back.
	navigator.geolocation.getCurrentPosition(
		(pos) => {
			geoFix = { lat: pos.coords.latitude, lon: pos.coords.longitude, at: Date.now() };
			setLocationServicesEnabled(true);
			startGeoWatch();
			geoToggle.checked = true;
			syncLocalRow();
			// THIS IS WHERE HOME COMES FROM - the only place. Turning this on is the one
			// moment a reader has explicitly asked the client to find out where they are,
			// which makes it the only honest moment to write down a channel derived from
			// it. Nothing on the launch path resolves a home; it only reads one.
			//
			// Set for somebody who had none, and moved for somebody who did and has since
			// travelled. Either way it applies on the NEXT launch rather than yanking them
			// out of the channel they are reading right now - and the notice says so, so
			// nobody is left wondering whether it took.
			const next = encodeGeohash(pos.coords.latitude, pos.coords.longitude, REGION_PRECISION);
			if (next !== readHome() && writeHome(next)) {
				appendSystem(t("system.home_moved", { geo: next }), SYSTEM_TTL_LONG_MS);
			}
		},
		() => {
			setLocationServicesEnabled(false);
			geoToggle.checked = false;
			syncLocalRow();
			appendSystem(t("system.location_failed"));
		},
		{ enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 },
	);
});

// The watch is started in init rather than here at module evaluation. Reaching this point
// with the setting on means the permission was already granted, so it would not prompt -
// but "would not prompt" is a property of the permission state rather than of this code,
// and a dialog over a blank screen before the client has drawn anything is bad enough to
// be worth not depending on that.

presenceToggle.addEventListener("change", () => {
	// takes effect on the next heartbeat tick; the timer keeps running so re-enabling
	// resumes announcing without a restart. off makes you a lurker immediately.
	setPresenceEnabled(presenceToggle.checked);
});

devToggle.addEventListener("change", () => {
	// Nothing to repaint: the only thing this changes is one row of a popup that is
	// not open (settings is), and that row is decided when the popup opens.
	setDevMode(devToggle.checked);
});

wlPillToggle.addEventListener("change", () => {
	// This shows and hides the CONTROL, never the filter. The two view states it throws
	// are stored under their own keys and are not touched here, so a reader who turns
	// the button off and on again finds both switches where they left them.
	setWlPillEnabled(wlPillToggle.checked);
	updateWlPill();
});

// the on-device picture check (imagescan.js): off, strangers' pictures go back to the
// plain tap-to-reveal and the model is never loaded - for a phone it is too much for
scanToggle.addEventListener("change", () => {
	setScannerEnabled(scanToggle.checked);
	rerenderTerminal();
	refreshFaces();
	if (notesGate.classList.contains("show")) renderNotes();
});

blurToggle.addEventListener("change", () => {
	setCensorMedia(blurToggle.checked); // on => images blur + tap-to-reveal
	rerenderTerminal();
	refreshFaces();
	if (notesGate.classList.contains("show")) renderNotes();
});

document.getElementById("censorLocalToggle").addEventListener("change", (e) => setCensorLocalPaused(!e.target.checked));

censorToggle.addEventListener("change", () => {
	setCensorText(censorToggle.checked); // on => the instance's list joins your own
	// Repaints the rows, repaints the digest - which paints from the same filter and
	// would otherwise not update until a room next went quiet, minutes away - and
	// re-syncs the fades over the whole buffer.
	//
	// Turning it OFF reveals everything still in the buffer and cancels every pending
	// fade; turning it ON starts one for each line that is now hidden. Anything that
	// already faded is gone - the log is the log - which is why the fade is generous
	// enough to change your mind inside.
	//
	// Every verdict is judged again, not just repainted: the setting now decides which
	// lists a verdict is made from (yours always, the instance's only while on), so the
	// cache and each entry's flag from before the flip are answers to another question.
	recensorEverything();
});

// the geofilter row: /geofilter's setting. A ceiling set with the command that isn't
// one of the listed ones shows as its own "N, custom" option rather than as a wrong one.
function syncGeoFilterSelect() {
	const v = String(getRelayGeoLimit());
	geoFilterSelect.querySelector("option[data-custom]")?.remove();
	if (![...geoFilterSelect.options].some((o) => o.value === v)) {
		const o = document.createElement("option");
		o.value = v;
		o.dataset.custom = "1";
		o.textContent = t("settings.geofilter_custom", { n: v });
		geoFilterSelect.append(o);
	}
	geoFilterSelect.value = v;
}

// Takes effect on what arrives from here on, as the command does: the filter decides on
// the way in, so lines already in the feed stay.
geoFilterSelect.addEventListener("change", () => {
	setRelayGeoLimit(parseInt(geoFilterSelect.value, 10) || 0);
	syncGeoFilterSelect();
});

powSelect.addEventListener("change", () => {
	setPowFilter(parseInt(powSelect.value, 10) || 0);
	// live view filter: re-run visibility over the whole buffer so raising the
	// bar hides sub-threshold lines and lowering it brings them right back.
	rerenderTerminal();
});

settingsClose.addEventListener("click", closeSettingsChecked);
// tapping the dimmed backdrop (outside the panel) dismisses settings. Guarded too,
// and more urgently than [EXIT]: this is the one you hit by accident.
settingsGate.addEventListener("click", (e) => {
	if (e.target === settingsGate) closeSettingsChecked();
});
// THE MENU'S ROWS, through ONE delegated listener keyed on data-menu. Adding an entry
// is a <button> in index.html and a line in this table - no new element handle, no new
// addEventListener, nothing to forget to unwire when one goes away again.
//
// Two shapes of destination, and they are not interchangeable:
//
//   OVER    settings, the map, guilds and the wallet are panels that sit on top of this one
//           and hand you back when you close them, so the menu stays open behind.
//   LEAVE   the DM inbox and the live sheet are full-screen pages, and the DM gates sit
//           BELOW the shared gate layer on purpose (see the z-index note on #dmGate) so
//           cards and popups can open over them. Opening one without leaving here put it
//           underneath this panel, where nobody could reach it.
// [EXIT] (and a tap on the backdrop) for those pages: close, then back to the menu if
// that is where the page was opened from
function exitMenuPage(key, close) {
	const back = menuReturn === key;
	close();
	if (back) openNameGate();
}

const MENU_ACTIONS = {
	settings: { open: openSettings },
	messages: { open: openDmList, leave: true },
	guilds: { open: openGuildGate },
	// openMap closes this panel itself, and has since long before the menu existed.
	// Marked anyway so the table describes what happens rather than only what it causes -
	// the second close is a no-op, and a row whose behaviour is only discoverable by
	// reading its handler is the thing this table exists to avoid.
	map: { open: () => openMap(), leave: true },
	// your own follows' feed, over the menu like settings and guilds, so [EXIT] on
	// it comes back here
	feed: { open: openMenuFeed },
	live: { open: openLive, leave: true },
	// over the menu, like settings: [EXIT] comes back here
	wallet: { open: () => openWallet() },
};

menuList.addEventListener("click", (e) => {
	const row = e.target.closest("[data-menu]");
	if (!row) return;
	const action = MENU_ACTIONS[row.dataset.menu];
	if (!action) return; // a row whose handler was removed does nothing rather than throwing
	if (action.leave) closeNameGate();
	action.open();
	// a full-screen page opened from here comes back here on [EXIT], the way the
	// panels that sit over the menu (settings, guilds, the wallet) do
	if (action.leave) menuReturn = row.dataset.menu;
});
nameGateClose.addEventListener("click", closeNameGate);

// What the desktop's monitor tile shows (js/ui/monitor.js): the last half hour of the
// buffer, by minute, plus the channels page's own list and the sockets already open.
const MONITOR_MINUTES = 30;
function readMonitor() {
	const now = Date.now() / 1000;
	const thisMinute = Math.floor(now / 60);
	const minutes = new Array(MONITOR_MINUTES).fill(0);
	let rate = 0;
	for (const e of entries) {
		if (e.system || !e.geo || isBlocked(e.pubkey)) continue;
		const ago = thisMinute - Math.floor(e.ts / 60);
		if (ago >= 0 && ago < MONITOR_MINUTES) minutes[MONITOR_MINUTES - 1 - ago]++;
		if (now - e.ts < 60) rate++;
	}
	const channels = busyChannels(12).map((r) => ({
		geo: r.geo,
		label: channelLabel(r.geo, 14),
		detail: `${t("channels.users", { count: r.people })} - ${t("channels.per_min", { count: r.perMin })}`,
		loud: !!r.loud,
	}));
	const api = liveSource === "assist" ? apiHealth?.relays : null;
	const relays = api
		? { up: api.connected || 0, total: api.monitored || 0 }
		: {
				up: pool.connectedCount,
				total: pool.total,
				list: [...pool.sockets].map(([url, ws]) => ({ name: url.replace(/^wss?:\/\//, ""), on: ws.readyState === 1 })),
			};
	return { minutes, rate, channels, relays };
}

// --- THE DESKTOP ------------------------------------------------------------------
// The same panels as tiles beside the chat (js/ui/desktop.js, css/desktop.css). This is
// only the list of what there is: a new panel is an entry here, a phone needs nothing.
if (!MAP_ONLY) {
	const deskTask = (key, gates, close, extra = {}) => ({
		key,
		label: () => t(`menu.${key}`),
		gates,
		open: () => {
			MENU_ACTIONS[key].open();
			navReset(); // from the bar you did not come from anywhere
			menuReturn = null;
		},
		close,
		...extra,
	});
	const feedTask = deskTask("feed", [notesGate], exitNotes, { open: () => (navReset(), openMenuFeed({ push: false })) });
	const mapTask = deskTask("map", [mapGate], closeMap);
	const monitor = createMonitor({
		read: readMonitor,
		text: (k) =>
			t({ title: "menu.monitor", exit: "users.exit", rate: "menu.monitor_rate", busiest: "menu.monitor_busiest", empty: "channels.empty", relays: "menu.monitor_relays" }[k]),
		onChannel: (geo) => {
			clearForChat();
			focusChannel(geo);
		},
		onRelays: openAssistPopup,
		onClose: () => monitor.close(),
	});
	const monitorTask = deskTask("monitor", [monitor.el], monitor.close, { open: monitor.open });
	desk = createDesktop({
		app: document.getElementById("app"),
		enabled: getDesktopEnabled,
		map: { gate: mapGate, open: mapTask.open, close: closeMap },
		feed: { gate: notesGate, open: feedTask.open },
		monitor: { gate: monitor.el, open: monitor.open, close: monitor.close },
		// everything that is a page. What is left (the message popup, confirmations, the
		// reaction picker) asks one question and still opens over the whole window.
		panes: [nameGate, settingsGate, guildGate, usersGate, notesGate, geotagGate, profileGate, cacheGate, historyGate, walletGate, liveGate, galleryGate, gamesGate, dmListGate, addedGate, pingListGate, dmGate],
		tasks: [
			mapTask,
			feedTask,
			deskTask("messages", [dmListGate, dmGate], () => (closeDm(), closeDmList()), { badge: totalUnread, low: true }),
			deskTask("guilds", [guildGate], closeGuildGate),
			deskTask("live", [liveGate], closeLive, { low: true }),
			deskTask("wallet", [walletGate], closeWallet),
			deskTask("settings", [settingsGate], closeSettings),
			monitorTask, // last: the ones before it keep the shortcut numbers people know
		],
		clear: () => {
			addedGate.classList.remove("show");
			closeGallery();
			closeGames();
			if (profileGate.classList.contains("show")) closeProfileCard();
			closeUsers();
			closeNameGate();
		},
		// Never what the chat's own bar is already saying: that has the relay count in the
		// global view, so here it is how many people are talking; in a channel or a guild
		// that bar is about the room, so the relays go here.
		readout: () => {
			if (inGlobalFeed()) {
				const n = peopleTalking();
				return n ? t("menu.talking", { count: n }) : "";
			}
			const r = liveSource === "assist" ? apiHealth?.relays : null;
			return `${t("topbar.relays")} ${(r ? r.connected : pool.connectedCount) || "--"}/${(r ? r.monitored : pool.total) || "--"}`.toLowerCase();
		},
		focusChat: () => chatInput.focus(),
		onEnter: () => {
			mapInstance?.setOptions({ idleFps: DESK_MAP_FPS });
			syncMapSpin();
		},
		onLeave: () => {
			mapInstance?.setOptions({ idleFps: 0, holdSpin: false });
			notices?.clear();
		},
	});
	notices = createNotices({ host: document.getElementById("pillStack"), closeLabel: () => t("profile.close") });
	// Which conversation the reader is in: the last one they clicked or typed in. Popups
	// and pickers opened from it change nothing, so they act on the place they came from.
	const notePlace = (e) => {
		const el = e.target;
		if (!(el instanceof Element)) return;
		if (dmGate.contains(el)) deskPlace = "dm";
		else if (liveGate.contains(el)) deskPlace = "live";
		else if (el.closest("#terminal, #composerWrap, #topbar")) deskPlace = "chat";
	};
	document.addEventListener("pointerdown", notePlace, true);
	document.addEventListener("focusin", notePlace, true);
}

usersClose.addEventListener("click", closeUsers);
usersGate.addEventListener("click", (e) => {
	if (e.target === usersGate) closeUsers();
});
mapClose.addEventListener("click", () => exitMenuPage("map", closeMap));
mapMenuBtn.addEventListener("click", (e) => {
	e.stopPropagation();
	toggleMapMenu();
});
mapMenu.addEventListener("click", (e) => {
	const item = e.target.closest(".mapMenuItem");
	if (!item) return;
	e.stopPropagation();
	// the menu stays open so several can be flipped in one visit
	const layer = item.dataset.mapLayer;
	if (layer) {
		mapConfig[layer] = !mapConfig[layer];
		mapLent.delete(layer); // your choice now
		// one kind of pin at a time
		if (mapConfig[layer] && layer === "notes") mapConfig.caches = false;
		if (mapConfig[layer] && layer === "caches") mapConfig.notes = false;
		saveMapConfig();
		applyMapLayers();
		renderMapMenu();
	} else if (item.dataset.mapOpt) {
		const k = item.dataset.mapOpt;
		mapConfig[k] = !mapConfig[k];
		saveMapConfig();
		if (mapInstance) mapInstance.setOptions(mapConfig);
		renderMapMenu();
	}
});
// any click outside the open menu dismisses it (canvas taps included)
document.addEventListener("click", (e) => {
	if (!mapMenu.hidden && !mapMenu.contains(e.target) && !mapMenuBtn.contains(e.target)) toggleMapMenu(false);
	if (!mediaMenu.hidden && !mediaMenu.contains(e.target) && !mediaBtn.contains(e.target) && !dmMediaBtn.contains(e.target) && !liveMediaBtn.contains(e.target))
		toggleMediaMenu(false);
});
usersNotes.addEventListener("click", openNotes);
guildClose.addEventListener("click", closeGuildGate);
// a password field with nothing in it is the one case worth warning about, so the
// notice appears as soon as there's a name but no secret.
const syncGuildWarn = () => {
	guildWarn.hidden = !guildNameInput.value.trim() || !!guildPassInput.value;
};
guildNameInput.addEventListener("input", syncGuildWarn);
guildPassInput.addEventListener("input", syncGuildWarn);
guildForm.addEventListener("submit", (e) => {
	e.preventDefault();
	joinGuild(guildNameInput.value, guildPassInput.value);
});
// type="button", so it never submits the form - pressing enter in a field still means
// "enter", which is the one of the two that finishes the job
guildAdd.addEventListener("click", () => {
	joinGuild(guildNameInput.value, guildPassInput.value, { enter: false });
});
guildListEl.addEventListener("click", (e) => {
	const forget = e.target.closest("[data-guild-forget]");
	if (forget) {
		confirmForgetGuild(forget.dataset.guildForget);
		return;
	}
	// checked before the row, like copy, or it would tune you in as well
	const inv = e.target.closest("[data-guild-invite]");
	if (inv) {
		const g = joinedGuilds.find((x) => x.freq === inv.dataset.guildInvite);
		if (g) copyGuildInvite(g);
		return;
	}
	// checked before the row, or tapping copy would tune you into the guild as well
	const copy = e.target.closest("[data-guild-show]");
	if (copy) {
		const g = joinedGuilds.find((x) => x.freq === copy.dataset.guildShow);
		if (g && g.pass) copyGuildPass(g);
		return;
	}
	const row = e.target.closest("[data-guild]");
	if (!row) return;
	const g = joinedGuilds.find((x) => x.freq === row.dataset.guild);
	if (g) focusGuild(g);
});
// [EXIT] ends the journey; [BACK] is the one that walks it. The exception is a
// cache's logs, which are a page OF the listing rather than a place of their own:
// you opened them from the card, the card is what you were reading, and leaving
// them means closing the page and not the book. The favorites list keeps the same
// promise by opening OVER the profile card - the logs cannot, because the notes
// sheet is a full-height panel, so the card is reopened instead.
function exitNotes() {
	const address = authorNotesView?.cacheAddress || ""; // closeNotes drops the view, so take it first
	navReset();
	closeNotes();
	if (address) openCacheCard([address]);
}

notesClose.addEventListener("click", exitNotes);
// the sheet's #cell -> the map, on location notes, centred there. The sheet closes
// first: the map draws under any gate still showing, and if the map was already open
// behind this sheet, closing it is what brings the map back to the front.
function openMapFromNotesTitle(e) {
	const el = e.target.closest?.("[data-map-geo]");
	if (!el) return false;
	const geo = el.dataset.mapGeo;
	if (!desk?.on) {
		navReset();
		closeNotes();
	}
	openMap({ need: "notes", geo });
	return true;
}
notesTitle.addEventListener("click", openMapFromNotesTitle);
notesTitle.addEventListener("keydown", (e) => {
	if ((e.key === "Enter" || e.key === " ") && openMapFromNotesTitle(e)) e.preventDefault();
});
notesBack.addEventListener("click", navBack);
notesArea.addEventListener("click", (e) => {
	e.stopPropagation();
	toggleNotesMenu();
});
notesMenu.addEventListener("click", (e) => {
	const item = e.target.closest("[data-note-scope]");
	if (!item) return;
	e.stopPropagation();
	draftNoteAtScope(parseInt(item.dataset.noteScope, 10));
});
// a tap anywhere outside the open scope menu dismisses it
document.addEventListener("click", (e) => {
	if (!notesMenu.hidden && !notesMenu.contains(e.target) && !notesArea.contains(e.target)) toggleNotesMenu(false);
});
notesGate.addEventListener("click", (e) => {
	if (e.target !== notesGate) return;
	exitNotes();
});
notesInput.addEventListener("input", () => {
	updateNotesPostBtn();
	autoGrowComposer(notesInput); // it is the chat composer's box now, so it grows like one
});
// Enter posts, Shift+Enter inserts a newline (the note body is multi-line).
notesInput.addEventListener("keydown", (e) => {
	if (enterSends(e)) {
		e.preventDefault();
		submitNote();
	}
});
notesPost.addEventListener("click", submitNote);
// the "+" is a menu now: attach a picture to this note, or start a geotagged post
notesAttach.addEventListener("click", (e) => {
	if (notesUploadBusy) return;
	e.stopPropagation();
	notesMediaMenu.hidden = !notesMediaMenu.hidden;
});
notesMediaMenu.addEventListener("click", (e) => {
	const btn = e.target.closest("[data-notes-media]");
	if (!btn) return;
	notesMediaMenu.hidden = true;
	if (btn.dataset.notesMedia === "upload") notesAnyFile.click();
	else if (btn.dataset.notesMedia === "photo") notesFile.click();
	else if (btn.dataset.notesMedia === "video") notesVideoFile.click();
	else if (btn.dataset.notesMedia === "voice") startVoiceRecording({ toNotes: true });
	else if (btn.dataset.notesMedia === "audio") notesAudioFile.click();
	else openGeotag();
});
document.addEventListener("click", (e) => {
	if (!notesMediaMenu.hidden && !notesMediaMenu.contains(e.target)) notesMediaMenu.hidden = true;
});
notesFile.addEventListener("change", () => {
	const file = notesFile.files && notesFile.files[0];
	notesFile.value = ""; // let the same file be re-picked after a failure
	attachNoteMedia(file, "image");
});
notesVideoFile.addEventListener("change", () => {
	const file = notesVideoFile.files && notesVideoFile.files[0];
	notesVideoFile.value = "";
	attachNoteMedia(file, "video");
});
notesAnyFile.addEventListener("change", () => {
	const file = notesAnyFile.files && notesAnyFile.files[0];
	notesAnyFile.value = "";
	if (!file) return;
	const kind = pickedMediaKind(file);
	if (kind) attachNoteMedia(file, kind);
	else setNotesUploadHint(t("composer.media_unsupported"), true);
});
notesAudioFile.addEventListener("change", () => {
	const file = notesAudioFile.files && notesAudioFile.files[0];
	notesAudioFile.value = "";
	attachNoteMedia(file, "audio");
});
// Reaching the foot of somebody's notes asks for the page behind them. Only in an
// author view: the channel sheet is a live subscription that keeps its own window,
// and there is no "older" to ask a place for.
notesList.addEventListener("scroll", () => {
	// where the reader is now, so anything that resizes underneath them can put them
	// back. Cheap: one rect per row until the first one still on screen.
	notesLastScrollAt = Date.now();
	captureNotesAnchor();
	if (!authorNotesView) return;
	const fromBottom = notesList.scrollHeight - notesList.scrollTop - notesList.clientHeight;
	if (fromBottom <= AUTHOR_NOTES_TRIGGER_PX) loadOlderAuthorNotes();
});

// The touch itself, not only the scrolling it causes: a scroll event arrives a frame
// or more after the finger lands, and a picture finishing inside that gap could still
// get a write in at the very start of a flick - the worst possible moment. Passive, so
// the gesture pays nothing for them.
// A finger resting on the list still holds it, though nothing moves; a tap does not, once
// it is over, or what the tap does could not keep the reader's place.
notesList.addEventListener("touchstart", (e) => {
	notesTouch = Date.now();
	let moved = false;
	// on what was touched, not the list: a row redrawn meanwhile takes its events with it
	const on = e.target;
	const move = () => {
		moved = true;
		notesTouch = notesLastScrollAt = Date.now();
	};
	const end = () => {
		notesTouch = 0;
		if (moved) notesLastScrollAt = Date.now();
		on.removeEventListener("touchmove", move);
		on.removeEventListener("touchend", end);
		on.removeEventListener("touchcancel", end);
	};
	on.addEventListener("touchmove", move, { passive: true });
	on.addEventListener("touchend", end, { passive: true });
	on.addEventListener("touchcancel", end, { passive: true });
}, { passive: true });

// A picture's height is unknown until it loads, so every one is a layout shift waiting
// to happen. Two separate jobs on the way in, and the order matters:
//
// 1. LEARN ITS REAL SIZE. This listener existed only on #terminal, so a note's picture
//    was drawn at the guessed 4:3 box every single time it was ever seen - it never
//    got the chance to reserve the right space on the next render. Swapping the guess
//    for the truth here is the fix at the source; the anchoring below is what covers
//    the first sight of it.
// 2. PUT THE READER BACK, but only where the browser is not already doing it. Running
//    a manual correction on top of native overflow-anchor is measurably worse than
//    running neither - the two interleave and land in the wrong place - which is the
//    same rule the terminal follows.
//
// "load" does not bubble but it does capture, so one listener catches every picture in
// the sheet without any of them knowing about this.
notesList.addEventListener(
	"load",
	(e) => {
		const img = e.target;
		if (img && img.tagName === "IMG" && img.naturalWidth) {
			rememberImageSize(img.getAttribute("src"), img.naturalWidth, img.naturalHeight);
			// it keeps its reserved box (see #notesList [data-img-guess] in style.css) until
			// taking its own shape cannot move a list that is being scrolled
			if (img.dataset.imgGuess) {
				const shape = () => {
					delete img.dataset.imgGuess;
					img.setAttribute("width", img.naturalWidth);
					img.setAttribute("height", img.naturalHeight);
					if (manualScrollAnchoring) restoreNotesAnchor();
				};
				if (notesScrollInFlight() && img.getBoundingClientRect().top < notesList.getBoundingClientRect().bottom) whenNotesRest(shape);
				else shape();
			}
		}
		if (manualScrollAnchoring) restoreNotesAnchor();
	},
	true,
);
// a broken picture collapses to nothing, which moves the reader just as surely
if (manualScrollAnchoring) notesList.addEventListener("error", () => restoreNotesAnchor(), true);

notesList.addEventListener("click", (e) => {
	// a #word in a feed is a hashtag: tapping it opens that hashtag's feed. (On a
	// place's sheet it stays what it is everywhere else in glub.)
	const tag = authorNotesView && e.target.closest(".inlineGeo");
	if (tag) {
		e.stopPropagation();
		openHashtagFeed(tag.textContent);
		return;
	}
	// An inline @mention opens the person it names, and is claimed before the
	// row-level taps: the row would otherwise open the action popup for whoever wrote
	// the message, which is the wrong person entirely.
	const mention = e.target.closest("[data-mention]");
	if (mention) {
		e.stopPropagation();
		openMentionedProfile(mention.getAttribute("data-mention"));
		return;
	}
	const del = e.target.closest("[data-note-del]");
	if (del) {
		const id = del.getAttribute("data-note-del");
		confirmNoteDelete(id);
		return;
	}
	// tap a blurred image preview to reveal it, tap again to re-blur (same store +
	// key format as chat), then repaint the list
	const imgToggle = e.target.closest("[data-img-toggle]");
	if (imgToggle && imgToggle.dataset.imgToggle) {
		const key = imgToggle.dataset.imgToggle;
		if (revealedImages.has(key)) revealedImages.delete(key);
		else revealedImages.add(key);
		renderNotes();
		return;
	}
	// "N replies" under a note opens its thread
	const threadBtn = e.target.closest("[data-note-thread]");
	if (threadBtn) {
		e.stopPropagation();
		openNoteThread(threadBtn.getAttribute("data-note-thread"), { from: threadBtn.getAttribute("data-thread-from") || "" });
		return;
	}
	// a reaction pill: yours goes on, or comes off if it was already there
	const notePill = e.target.closest("[data-note-react]");
	if (notePill) {
		e.stopPropagation();
		reactOnNote(notePill.getAttribute("data-note-react"), notePill.getAttribute("data-react-emoji"));
		return;
	}
	// expand/collapse an over-long note body in place, same as chat's more/less
	const moreToggle = e.target.closest("[data-note-toggle]");
	if (moreToggle) {
		const id = moreToggle.getAttribute("data-note-toggle");
		if (expandedNotes.has(id)) expandedNotes.delete(id);
		else expandedNotes.add(id);
		renderNotes();
		return;
	}
	// The chips richBody puts in a body, claimed before the row-level tap for the
	// reason the mention above is: the row would otherwise open the action popup for
	// whoever wrote the note, which is not what was tapped. Same handlers chat uses -
	// rendering a chip and leaving it dead would be worse than not rendering it.
	const uiBtn = e.target.closest("[data-ui-open]");
	if (uiBtn) {
		// as in chat: stop here, or the document-level dismisser closes the menu this
		// button has just opened
		e.stopPropagation();
		UI_CHIPS[uiBtn.dataset.uiOpen]?.run();
		return;
	}
	const chip = e.target.closest(".payChip");
	if (chip) {
		e.stopPropagation();
		copyPayChip(chip);
		return;
	}
	if (e.target.closest(".inlineLink")) return; // links keep their own behavior
	// ...and so do the players: a tap on a video's or a voice note's controls is
	// play/pause/seek, not "open this note's actions" over the clip you just started
	if (e.target.closest("video, audio, .videoPreview, .voicePreview")) return;
	if (window.getSelection && String(window.getSelection())) return; // don't hijack a text selection
	const item = e.target.closest("[data-note-id]");
	if (!item) return;
	const note = noteById(item.getAttribute("data-note-id"));
	// the same three taps as a chat line
	const part = e.target.closest(".noteTime") ? "time" : e.target.closest(".noteAuthor") ? "name" : "msg";
	if (note) openNoteActionPopup(note, part);
});
// tap a user row to open their nostr profile card (when profiles are on)
// Tapping a row opens that person's nostr profile card - which is where the npub
// lives, and which needs the assist api to fetch. With profiles off there was
// nothing behind the tap at all, and no way anywhere in the client to get
// somebody's key. So that case copies the npub instead: the roster already knows
// every pubkey in it locally, so this asks nothing of the server.
usersList.addEventListener("click", async (e) => {
	const row = e.target.closest(".userRow");
	if (!row || !row.dataset.pubkey) return;
	if (profilesActive()) {
		openProfileCard(row.dataset.pubkey);
		return;
	}
	try {
		await navigator.clipboard.writeText(pkToNpub(row.dataset.pubkey));
		flashCopied(row.dataset.pubkey, true);
	} catch {
		// a clipboard write can be refused (no permission, insecure context). Saying
		// so beats a green confirmation over an empty clipboard.
		flashCopied(row.dataset.pubkey, false);
	}
});

// your own card's feed is the menu's feed - the one with the following / explore switch
profileFeed.addEventListener("click", () => (followFeedFor.pubkey === identity.pk.toLowerCase() ? openMenuFeed() : openFollowFeed()));

// the switch: flip it and refill the sheet in place
feedModeBtn.addEventListener("click", () => {
	setOwnFeedMode(ownFeedMode() === "explore" ? "following" : "explore");
	openMenuFeed({ push: false });
});
profileNotes.addEventListener("click", () => {
	// the empty state is a retry: ask the same relays again, from the top. No
	// guard against a double tap is needed - lookUpAuthorNotes takes a fresh token
	// on entry, which abandons the request already in flight rather than racing it.
	if (profileNotes.dataset.state === "empty") {
		lookUpAuthorNotes(profileNotes.dataset.pubkey || "", profileNotes.dataset.who || "");
		return;
	}
	if (profileNotes.dataset.state !== "ready") return;
	navPush(); // the card you are leaving is where back returns to
	openAuthorNotes(profileNotes.dataset.pubkey || "", profileNotes.dataset.who || "", authorNotesFound);
});
// The card's own actions: things you do to a PERSON. Messaging somebody and
// blocking them are about who they are, not about the message you happened to
// tap, so they moved off the message popup and onto the card it now opens.
profileDm.addEventListener("click", () => {
	const pubkey = openProfilePubkey;
	closeProfileCard();
	if (pubkey) openDmConversation(pubkey);
});
profileAdd.addEventListener("click", () => {
	if (openProfilePubkey) toggleAdded(openProfilePubkey, true);
});
profileRemove.addEventListener("click", () => {
	if (openProfilePubkey) toggleAdded(openProfilePubkey, false);
});
// The card stays open and the button flips: that is the answer, and the way back.
profileBlock.addEventListener("click", () => {
	const pk = openProfilePubkey;
	if (!pk) return;
	if (isBlocked(pk)) unblockPubkey(pk);
	else blockPubkey(pk, displayNameForPubkey(pk));
	updateAddedButtons();
});
// The list opens OVER the card rather than replacing it, so closing it puts you back
// on the person whose list you were reading - which is where you were.
// The card stays OPEN, unlike the popup - a popup is a menu that has done its job, and
// a card is a place you are standing. So the button re-dresses itself instead, which is
// also the only feedback in the global feed: nothing on screen changes when you vouch
// for somebody whose messages were already showing.
profileWhitelist.addEventListener("click", () => {
	const pk = openProfilePubkey;
	if (!pk) return;
	applyWhitelistToggle(pk); // no name passed: it resolves the same one the card shows
	syncProfileWhitelist();
});
profileWhitelistAdmin.addEventListener("click", async () => {
	const pk = openProfilePubkey;
	if (!pk) return;
	profileWhitelistAdmin.disabled = true;
	try {
		await applyWhitelistAdminToggle(pk);
	} finally {
		profileWhitelistAdmin.disabled = false;
		if (openProfilePubkey === pk) syncProfileWhitelist();
	}
});

profileAdded.addEventListener("click", () => {
	if (!openProfilePubkey) return;
	navPush();
	openAddedList(openProfilePubkey);
});
profileClose.addEventListener("click", () => {
	navReset();
	closeProfileCard();
});
profileBack.addEventListener("click", navBack);
profileGate.addEventListener("click", (e) => {
	if (e.target !== profileGate) return;
	navReset();
	closeProfileCard();
});

// a row in somebody's added-users list opens that person's card, the same as every
// other roster in the app
addedList.addEventListener("click", (e) => {
	const row = e.target.closest(".userRow");
	if (!row?.dataset.pubkey) return;
	navPush(); // before closing: the place is read off what is on screen
	closeAddedList();
	openProfileCard(row.dataset.pubkey);
});
function closeAddedList() {
	addedGate.classList.remove("show");
	addedListToken++; // abandon any lookup still in flight
	addedListRows = null;
}
// The favorites list has no [BACK] of its own - it opens OVER the card it came from,
// so closing it already puts you back there. Its exit still ends the journey.
addedClose.addEventListener("click", () => {
	navReset();
	closeAddedList();
});
addedGate.addEventListener("click", (e) => {
	if (e.target !== addedGate) return;
	navReset();
	closeAddedList();
});

// tap the npub chip to copy the full key; flash confirmation in the hint slot.
let npubHintTimer = null;
profileNpub.addEventListener("click", async () => {
	const npub = profileNpub.dataset.npub || "";
	if (!npub) return;
	try {
		await navigator.clipboard.writeText(npub);
		profileNpubHint.textContent = t("profile.npub_copied");
	} catch {
		profileNpubHint.textContent = t("profile.npub_copy_failed");
	}
	clearTimeout(npubHintTimer);
	npubHintTimer = setTimeout(() => {
		profileNpubHint.textContent = t("settings.copy_nsec");
	}, 1500);
});

// once the user scrolls up to read history, stop yanking them back to the
// bottom on every new message; resume only when they scroll back down.
terminal.addEventListener("scroll", () => {
	// not while a pin is pending - see scheduleStick
	if (!stickRaf) setAutoScroll(isNearBottom());
	if (autoScroll) clearUnread();
	// A scroll we performed ourselves is neither a reason to re-read the anchor nor
	// evidence the reader is moving. Counting our own corrections as a gesture was
	// enough to keep the "don't fight the finger" guard permanently armed during a
	// run of loading pictures, so the anchor stopped being held at all.
	if (Math.abs(terminal.scrollTop - anchorScrollTop) > 1) {
		lastScrollAt = Date.now();
		captureScrollAnchor();
	}
	if (terminal.scrollTop <= HISTORY_TRIGGER_PX) {
		if (renderFloor && !channelPager?.loading) renderOlderRows();
		else loadOlderChannel();
	}
	if (focusedGuild && terminal.scrollTop <= HISTORY_TRIGGER_PX) loadOlderGuild();
});

newMessagesBar.addEventListener("click", jumpToBottom);

quietBarToggle.addEventListener("click", () => {
	quietOpen = !quietOpen;
	renderQuietBar();
	// the log's inset does not change when the list unfolds (see setQuietBarInset), so
	// nothing under it moves - but if the reader was at the bottom, keep them there
	if (autoScroll) scrollToBottom();
});
// a channel in the unfolded list is a channel you can join - the whole reason for
// listing them rather than just counting them
quietBarGeos.addEventListener("click", (e) => {
	const chip = e.target.closest("[data-geo]");
	if (chip && chip.dataset.geo) focusChannel(chip.dataset.geo);
});

// clicking a geohash - either the #geo prefix or an inline #geo in a message -
// focuses that channel. Links carry no data-geo, so they open normally.
terminal.addEventListener("click", (e) => {
	const geoEl = e.target.closest("[data-geo]");
	if (!geoEl) return;
	const geo = geoEl.dataset.geo;
	if (geo) focusChannel(geo);
});

// expand/collapse an over-long name or message in place
terminal.addEventListener("click", (e) => {
	const toggle = e.target.closest(".toggleMore");
	if (!toggle) return;
	const entry = entries.find((en) => en.id === toggle.dataset.toggle);
	if (!entry || !entry.el) return;
	entry.expanded = !entry.expanded;
	entry.el.innerHTML = messageHtml(entry);
});

// tap a blurred image preview to reveal it, tap again to re-blur
terminal.addEventListener("click", (e) => {
	const imgToggle = e.target.closest("[data-img-toggle]");
	if (!imgToggle) return;
	const key = imgToggle.dataset.imgToggle;
	if (!key) return;

	if (revealedImages.has(key)) revealedImages.delete(key);
	else revealedImages.add(key);

	// find the row by the element we were clicked in, NOT by parsing the key. The
	// key used to be "<id>:<n>" and splitting on the last colon worked; a link
	// card's key carries the url, whose own "https://" colon then swallowed the
	// split - so the reveal was recorded and the row never repainted.
	const row = imgToggle.closest(".line");
	const entry = row && entries.find((en) => en.el === row);
	if (!entry || !entry.el) return;
	entry.el.innerHTML = messageHtml(entry);
});

// tap a censored message to reveal it (one-way for the session; the whole
// message, name and all, comes back and taps normally after that)
terminal.addEventListener("click", (e) => {
	const rev = e.target.closest("[data-censor-reveal]");
	if (!rev) return;
	const id = rev.dataset.censorReveal;
	revealedMessages.add(id);
	hiddenMessages.delete(id); // tapping it open undoes a hide as well as a flag
	const entry = entries.find((en) => en.id === id);
	if (entry) {
		rerenderEntryEl(entry);
		syncCensorTimer(entry); // opened deliberately: stop it fading out under you
	}
});

// adopt a name and put the gate away. Blank means "you pick one", which is what
// makes pressing enter on an empty field and dismissing the gate the same gesture.
function commitName(value) {
	const prev = name;
	setName(String(value || "").trim().slice(0, 24) || randomAnonName());

	setStoredName(name);
	renderTopbar();
	closeNameGate();
	// the greeting marks arriving, or becoming someone new. Once you have a name the
	// gate is a panel you can reopen at will, and it prefills what you already are -
	// so pressing enter on an unchanged name is neither of those things, and being
	// welcomed again every time you glance at the panel wears out fast. `prev` is ""
	// only on first run, which is why this one comparison covers both cases.
	if (prev !== name) appendSystem(t(themedKey("system.welcome"), { name })); // ephemeral, fades like other notices
}

// single entry point for every event source (relays + history api): filter to
// geohash chat, dedup by id, then render. Both paths share one dedup set.
// The flair lives on the ROW element - a class and a set of custom properties - not in
// the markup inside it, so it has to be applied wherever a row is drawn AND wherever one
// is redrawn. It was written inline in renderEntryDom only, which was correct for as
// long as a flair could not change after arrival. It can now: a gated flair waits on the
// nip-05 registry, and a holder whose line arrived before the read landed gets it a
// moment later (see refreshNameVerdicts). Missed, the symptom is a row that rebuilds its
// fx layer and its verdict tick while staying visually unflaired.
function applyFlairClass(el, entry) {
	if (!el) return;
	for (const c of [...el.classList]) if (c.startsWith("flair-") || c === "flair") el.classList.remove(c);
	if (entry.system || !entry.flair) return;
	for (const c of flairClass(entry.flair).split(" ")) if (c) el.classList.add(c);
	// randomize the effect's inputs for THIS line (star field, periods, phases) so no
	// two messages animate alike - see flairVars. Set once per draw; the animations
	// themselves stay pure CSS.
	for (const [k, v] of Object.entries(flairVars(entry.flair))) el.style.setProperty(k, v);
}

function rerenderEntryEl(entry) {
	if (entry.el) {
		applyFlairClass(entry.el, entry);
		setHtmlKeepingMedia(entry.el, messageHtml(entry)); // a reaction must not reload the picture above it
	}
	paintMention(entry);
}

// Does this row wear the mention highlight - the tint and the "mention" class?
//
// `entry.mention` is a fact about the words and stays true whatever the filter does, so
// that turning the censor off gives back the highlight along with the message. This is
// the VIEW's answer, and it says no to a censored line: highlighting a row you cannot
// read is an arrow pointing at nothing, and it quietly tells the sender their mention
// landed - which for the person the filter exists to stop is the whole objective.
function mentionShown(entry) {
	return !!entry.mention && !isMessageCensored(entry);
}

// Apply that answer to a drawn row. Lives in rerenderEntryEl rather than at each call
// site because the highlight is part of what a row LOOKS like, and every path that
// redraws a row's contents - a reveal, a hide, an edit - is a path that can change the
// answer. One of them forgetting is a row stuck in the wrong state with nothing to
// suggest why.
function paintMention(entry) {
	const el = entry && entry.el;
	if (!el) return;
	const on = mentionShown(entry);
	el.classList.toggle("mention", on);
	el.style.background = on && entry.mentionTint ? entry.mentionTint : "";
}

// how "you" appear (orange+bold vs. your real per-key color) hinges on
// profilesActive() - repaint your own visible lines in place, no scroll jump.
function repaintSelfLines() {
	const bold = !profilesActive();
	for (const entry of entries) {
		if (!entry.mine || !entry.el) continue;
		entry.el.classList.toggle("mine", bold);
		rerenderEntryEl(entry);
	}
}

// a theme switch changes every hashed user color (the theme's band recolors the
// whole roster), so recompute the colors baked into entries and rebuild the view.
// chrome (borders, glow, scrollbars...) follows the CSS vars on its own.
function refreshThemedColors() {
	for (const entry of entries) {
		if (entry.system || !entry.pubkey) continue;
		entry.color = pubkeyColor(entry.pubkey);
		if (entry.mention) entry.mentionTint = pubkeyTint(entry.pubkey);
	}
	rerenderTerminal();
	if (usersGate.classList.contains("show")) openUsers(); // recolor the open roster
}

// profilesActive() can flip from any of several places (both settings toggles, and
// the api going up/down under the health loop). repaint your lines only when the
// effective state actually changes, so the periodic health check stays free.
let lastSelfViewActive = profilesActive();
function syncSelfView() {
	const active = profilesActive();
	if (active === lastSelfViewActive) return;
	lastSelfViewActive = active;
	repaintSelfLines();
}

// Delivering a signed event: through the api when assist is live, on our own relay
// sockets otherwise - and on our own sockets anyway if the api will not take it.
//
// This was relays-only for a while, and the objection then was sound: an api that
// accepts a signed event from anyone and fans it out is an open relay. The whitelist
// answers that - it is no longer "from anyone" - so the reason to refuse the help has
// gone, and the help is real: the api holds hundreds of sockets where a browser holds
// a handful.
//
// WHAT IS KEPT FROM THE OLD ARGUMENT, because it was the better half: a message that
// leaves the browser must not depend on our server being up. So the api is never the
// only way out. publishViaApi falls back to these same sockets on every failure -
// refusal, outage, rate limit - which is why the fallback is the same two lines rather
// than a second path that could drift.
//
// Relay sockets are therefore still held open in assist mode, and that is not
// redundancy for its own sake: it is what makes the fallback instant rather than a
// reconnect.
// Which relays assist mode keeps open for SENDING: the ones nearest the channel you
// are in, falling back to the plain list when you are not in one (or it is a word
// channel, which has no geography to aim at).
function retargetBroadcast() {
	const geo = focusedGeo;
	const near = geo && !isNamedChannel(geo) ? nearestRelayKeys(geo, PUBLISH_NEAREST * 2) : [];
	if (!near.length) {
		pool.connectBroadcast(allRelays.map((r) => r.url));
		return;
	}
	// nearest first, then everything else as spares - _retarget takes the head of this
	// as its targets and keeps the tail as candidates to heal with
	const rank = new Map(near.map((k, i) => [k, i]));
	const sorted = [...allRelays].sort((a, b) => (rank.get(relayKey(a.url)) ?? 1e9) - (rank.get(relayKey(b.url)) ?? 1e9));
	pool.connectBroadcast(sorted.map((r) => r.url));
}

function deliver(event) {
	// THE API FANS OUT WHEN IT IS THERE TO, which is the point of having it: it holds
	// hundreds of sockets and this browser holds a handful, so a send through it reaches
	// further for less. Only for events signed by OUR whitelisted key - the route
	// refuses anything else (see /api/publish), so anything else would be a round trip
	// spent to be told no.
	//
	// Not our key: DMs and guild traffic never came through here at all. Those keep the
	// relay path, which is the path that has always worked.
	//
	// The confirmation is unchanged either way: the echo arrives on the assist stream
	// instead of a relay socket, and confirmSent does not care which.
	if (liveSource === "assist" && apiAvailable && isSelfPubkey(event.pubkey)) {
		publishViaApi(event);
		return;
	}
	// Aimed at the relays nearest this event's own channel, not at every socket we
	// happen to hold. See RelayPool.broadcast: where we READ from is a fact about our
	// screen and has no business deciding where everybody's messages go.
	//
	// A word channel and an unloaded relay list both give an empty set, and broadcast
	// falls back to every socket for those - there is no geography to aim at, and a
	// message with nowhere to go is worse than one that went too wide.
	const geo = channelKeyOf(event);
	const keys = geo && !isNamedChannel(geo) ? nearestRelayKeys(geo, PUBLISH_NEAREST) : [];
	pool.broadcast(event, keys.length ? new Set(keys) : null);
}

// announce our presence in the channel we're currently viewing. purely timer-
// driven (not on join): whatever channel you happen to be in when the timer
// fires. in the global view there's no channel to announce, so we stay quiet.
async function broadcastPresence() {
	if (!focusedGeo) return;
	if (!getPresenceEnabled()) return; // invisible mode: never announce ourselves
	const geo = focusedGeo;
	// mined like chat messages (see transmit) so PoW-filtering peers list us
	const unsigned = buildPresenceEvent({
		geohash: geo,
		name: name || "anon",
		pk: identity.pk,
		client: outgoingClient(),
		teleport: outgoingTeleport(geo),
		build: BUILD,
	});
	const nonceTag = await mineNonceTag(unsigned, outgoingPow());
	if (nonceTag) unsigned.tags.push(nonceTag);
	if (focusedGeo !== geo) return; // hopped channels while mining - stale announce
	const event = signEvent(unsigned, identity.sk);
	deliver(event);
}

// self-rescheduling heartbeat on a fresh semi-random interval each time, so a
// room full of clients doesn't announce in lockstep.
function schedulePresence() {
	const span = PRESENCE_BROADCAST_MAX_MS - PRESENCE_BROADCAST_MIN_MS;
	const delay = PRESENCE_BROADCAST_MIN_MS + Math.random() * span;
	setTimeout(() => {
		broadcastPresence();
		schedulePresence();
	}, delay);
}

// Where this server wants publishes posted.
//
// Read from /api/health rather than compiled in, so an operator under attack can move
// the endpoint with one env var and a restart and every client follows on its next
// health tick - no redeploy, and the live path is not sitting in a public repo. The
// default is what an untouched install serves, and is also the right answer before
// the first health check has come back.
//
// Not a secret and not treated as one: the client is public, so this path is public.
// It exists to make a fixed script miss, which is worth having and is not the same
// thing as security - see the note above PUBLISH_PATH in api/index.mjs.
function publishPath() {
	const p = apiHealth?.publish;
	return typeof p === "string" && p.startsWith("/") ? p : "/api/publish";
}

// Hand a signed event to the api to fan out. We POST the signed event only - the key
// never leaves the browser, and the signature is what authorises the send (see the
// whitelist gate on /api/publish, which refuses a key it does not hold).
//
// EVERY FAILURE FALLS BACK TO RELAYS, and that is the whole reliability story. The api
// is an accelerator; a message that did not leave the browser is the one thing this
// client must never do quietly. So a refusal, an outage and a rate limit all end the
// same way: out through our own sockets, exactly as if assist had never been on.
//
// 403 is worth telling the reader about, once. It means this instance no longer serves
// this key - taken off the list, or a rotated identity - and the difference between
// "the api is down" and "the api will not have you" is one they can act on.
async function publishViaApi(event) {
	let status = 0;
	try {
		const res = await fetch(`${API_BASE}${publishPath()}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(event),
			cache: "no-store",
		});
		if (res.ok) return;
		status = res.status;
	} catch {
		status = 0; // unreachable
	}
	if (status === 403) noteAssistRefused();
	// ...and out on our own sockets regardless. Deliberately the same call deliver()
	// would have made, rather than a second path that could drift from it.
	const geo = channelKeyOf(event);
	const keys = geo && !isNamedChannel(geo) ? nearestRelayKeys(geo, PUBLISH_NEAREST) : [];
	pool.broadcast(event, keys.length ? new Set(keys) : null);
}

// Said once per session, not once per message: a reader who has been taken off the list
// is about to send a lot of messages and does not need telling every time. The flag is
// never reset, so the notice cannot become a stream.
let assistRefusedSaid = false;
function noteAssistRefused() {
	if (assistRefusedSaid) return;
	assistRefusedSaid = true;
	appendSystem(t("system.assist_refused"));
}

// (re)deliver a tracked message and arm its confirmation timeout
function attemptBroadcast(id) {
	const rec = pending.get(id);
	if (!rec) return;
	rec.attempts += 1;
	deliver(rec.event);
	clearTimeout(rec.timer);
	rec.timer = setTimeout(() => onSendTimeout(id), ACK_TIMEOUT_MS);
}

// no echo in time: rebroadcast the identical signed event (relays have warmed /
// the broadcast set has healed since) on a quick cadence for the first few
// attempts, then drop to a slow background recheck rather than giving up - a
// send that truly landed just hasn't echoed back to us yet. the entry shows
// "resending..." during the quick attempts and "unverified" once it's moved to
// the slow recheck; either clears the moment confirmSent sees the echo.
function onSendTimeout(id) {
	const rec = pending.get(id);
	if (!rec) return;
	if (rec.attempts < MAX_SEND_ATTEMPTS) {
		const entry = entries.find((e) => e.id === id);
		if (entry && !entry.resending) {
			entry.resending = true;
			rerenderEntryEl(entry);
		}
		attemptBroadcast(id);
		return;
	}
	const entry = entries.find((e) => e.id === id);
	if (entry && !entry.ackUnverified) {
		entry.resending = false;
		entry.ackUnverified = true;
		rerenderEntryEl(entry);
	}
	scheduleUnverifiedRetry(id);
}

// slow background recheck loop: rebroadcast on a randomized 10-30s cadence,
// indefinitely, until confirmSent clears `id` from `pending`. jittered so a
// batch of unverified sends doesn't all retry in lockstep.
function scheduleUnverifiedRetry(id) {
	const rec = pending.get(id);
	if (!rec) return;
	const delay = UNVERIFIED_RETRY_MIN_MS + Math.random() * (UNVERIFIED_RETRY_MAX_MS - UNVERIFIED_RETRY_MIN_MS);
	clearTimeout(rec.timer);
	rec.timer = setTimeout(() => {
		const r = pending.get(id);
		if (!r) return;
		r.attempts += 1;
		deliver(r.event);
		scheduleUnverifiedRetry(id);
	}, delay);
}

// a live source replayed one of our sent messages - it propagated. Record the
// round-trip (from the first send) and refresh that line's latency badge.
//
// This is also the one place a message WE wrote can learn a relay for "view json".
// Its row was drawn at send time, when there was no relay in the story; the echo is
// the first time one has carried it, and a relay that echoes our own message back is
// the same fact about that relay as one that carries anybody else's. Only reached
// once - `pending.delete` below means the second relay's copy returns at the top -
// so first-echo-wins here for the same reason first-arrival-wins in ingestEvent.
function confirmSent(id, source = "") {
	const rec = pending.get(id);
	if (!rec) return;
	clearTimeout(rec.timer);
	pending.delete(id);
	const entry = entries.find((e) => e.id === id);
	if (!entry) return;
	if (source && !entry.relay) entry.relay = source;
	entry.resending = false;
	entry.ackSecs = Math.max(0, Math.floor((Date.now() - rec.firstSentAt) / 1000));
	rerenderEntryEl(entry);
	// the latency reads as a brief confirmation, then clears itself - it's no
	// longer in `pending`, so with ackSecs gone the badge falls back to blank.
	setTimeout(() => {
		entry.ackSecs = null;
		rerenderEntryEl(entry);
	}, ACK_LATENCY_TTL_MS);
}

// record a kind-20001 presence heartbeat from a relay we read. Kept latest-per-
// pubkey-per-channel and aged out by PRESENCE_FRESH_MS at read time.
function trackPresence(ev) {
	if (typeof ev.pubkey !== "string") return;
	if (ev.pubkey === identity.pk) return; // don't list ourselves as a detected "ghost"
	if (ev.created_at > Math.floor(Date.now() / 1000) + MAX_FUTURE_SECS) return;
	const geo = getGeohash(ev);
	if (!geo) return;
	let chan = presence.get(geo);
	if (!chan) presence.set(geo, (chan = new Map()));
	const teleport = Array.isArray(ev.tags) && ev.tags.some((t) => t[0] === "t" && t[1] === "teleport");
	// lastSeen drives freshness; createdAt is the heartbeat time we show as "x ago".
	chan.set(ev.pubkey, { name: getName(ev) || "anon", teleport, createdAt: ev.created_at, lastSeen: Date.now() });
}

// fresh presences for a channel, freshest first (stale entries skipped).
function localPresence(geo) {
	const chan = presence.get(geo);
	if (!chan) return [];
	const cutoff = Date.now() - PRESENCE_FRESH_MS;
	const out = [];
	for (const [pubkey, p] of chan) {
		if (p.lastSeen < cutoff) continue;
		out.push({ pubkey, name: p.name, teleport: p.teleport, createdAt: p.createdAt });
	}
	out.sort((a, b) => b.createdAt - a.createdAt);
	return out;
}
// DUPLICATE ROWS, and which KIND of duplicate they are - which is the one fact that
// splits the problem in half and cannot be read off the screen.
//
//   sameId    two entries carrying one event id. The dedup was bypassed: either the
//             id was forgotten (see `seen`) or two ingest paths raced.
//   sameText  different ids, identical words from one key. Nothing was deduped
//             WRONGLY - the message was genuinely signed and sent more than once.
//
// Those two need opposite fixes, so guessing between them is how an afternoon is lost.
window.glubDupes = () => {
	const byId = new Map();
	const byText = new Map();
	for (const e of entries) {
		if (e.system || !e.id) continue;
		byId.set(e.id, (byId.get(e.id) || 0) + 1);
		const k = `${e.pubkey}\u0000${e.text || ""}`;
		if (!byText.has(k)) byText.set(k, []);
		byText.get(k).push({ id: e.id, ts: e.ts, relay: e.relay || "" });
	}
	const sameId = [...byId.entries()].filter(([, n]) => n > 1).map(([id, n]) => ({ id, rows: n }));
	const sameText = [...byText.entries()]
		.filter(([, rows]) => rows.length > 1)
		.map(([k, rows]) => ({
			pubkey: k.split("\u0000")[0].slice(0, 8),
			mine: isSelfPubkey(k.split("\u0000")[0]),
			text: k.split("\u0000")[1].slice(0, 40),
			ids: rows.map((r) => r.id.slice(0, 8)),
			relays: rows.map((r) => r.relay),
		}));
	return { entries: entries.length, seen: seen.size, sameId, sameText };
};
// what the global feed is currently sampling, and how hard: per channel, the lines
// it drew in the last window against the cap, plus how many it has passed over
// since the last one it drew. A channel at cap is being thinned right now.
// who you have added, and whether we have actually read the list off the relays -
// the second half being the thing that decides whether an edit is allowed to go out
window.glubWot = () => ({ ...wotStats(), sample: (pk) => trustSource(pk) });
window.glubAdded = () => ({ added: [...contactSet], loaded: contactsLoaded, updated: contactsUpdated, tags: contactTags.length });
// add (or remove) somebody without going through the card. Same guarded path.
window.glubAddUser = (pubkey, add = true) => setAdded(pubkey, add);

window.glubFeedShare = () => {
	const nowSec = Math.floor(Date.now() / 1000);
	const ba = Math.floor(nowSec / GLOBAL_SHARE_WINDOW_SEC);
	const bb = Math.floor((nowSec + GLOBAL_SHARE_OFFSET_SEC) / GLOBAL_SHARE_WINDOW_SEC);
	const out = [];
	for (const [geo, rec] of shareLog) {
		// the fuller of the two grids: that is the one deciding, so it is the one to show
		const shown = Math.max(rec.a.get(ba) || 0, rec.b.get(bb) || 0);
		// "sampling" means the feed is holding this channel back right now: either its
		// window is full, or it has lines waiting that it has already passed over.
		// Both, because they alternate - a full window is what causes the skipping,
		// and each line that finally gets through empties the pending count again.
		if (shown || rec.skipped) out.push({ geo, shown, cap: GLOBAL_SHARE_CAP, pending: rec.skipped, sampling: shown >= GLOBAL_SHARE_CAP || rec.skipped > 0 });
	}
	// the run state rides along: it is the other half of what the feed is doing, and it
	// is the half no per-channel row can show
	out.sort((a, b) => b.shown - a.shown || b.pending - a.pending);
	out.run = { geo: runGeo, length: runLength, cap: GLOBAL_RUN_CAP, armed: otherChannelTalking(runGeo) };
	return out;
};

// Is this key ours? Asked of a bare pubkey rather than of an event, because the two
// callers hold different things: ingest has the event, entryVisible has a rendered
// entry. One predicate so they cannot drift apart on the casing rule.
function isSelfPubkey(pubkey) {
	return typeof pubkey === "string" && pubkey.toLowerCase() === identity.pk.toLowerCase();
}

function isOwnEvent(ev) {
	return isSelfPubkey(ev.pubkey);
}

// presence-only NIP-13 gate (android's semantics). chat uses the equivalent
// entryPassesPow() as a live VIEW filter instead of dropping here, so sliding
// the level restores/hides stored messages instantly; presence has no stored
// buffer to re-filter, so it's gated at ingest and repopulates on the next
// heartbeat. own events always pass.
function presencePassesPow(ev) {
	const required = getPowFilter();
	if (!required || isOwnEvent(ev)) return true;
	if (committedDifficulty(ev) < required || idDifficulty(ev.id) < required) {
		spamStats.powDrops++;
		return false;
	}
	return true;
}

// `live` = arrived after its source's EOSE (or via the assist live stream), as
// opposed to a stored-backlog replay. rate buckets only bite live events: a
// backlog replay compresses hours of legitimate history into one burst of
// arrivals, and metering that by arrival time would eat real messages on every
// reload. backlog damage is separately bounded (REQ limit + MAX_LINES buffer).
//
// The api answers with the relay it read an event from, as an extra top-level field
// beside the signed ones (see broadcast() in api/index.mjs). Taken OFF the object here
// and carried separately from this line on: everything downstream treats `ev` as the
// event, `raw` keeps a clean nostr event for the json box to print, and a field that
// is not part of what anybody signed never gets to look like one.
function takeRelay(ev) {
	if (!ev || typeof ev.relay !== "string") return "";
	const url = ev.relay;
	delete ev.relay;
	return url;
}

// `source` is the relay url this copy arrived on. It is carried through to the entry
// for developer mode's "view json" and read NOWHERE else: nothing about what we accept,
// how we rate it or how we draw it may depend on which relay carried it, or a relay
// would be able to change how its traffic is treated by lying about its own name. ""
// where there is no relay to name - our own sends, and the assist stream.
function ingestEvent(ev, live = true, source = "") {
	// THE BLOCKLIST, first of all, because it is a decision about the transport and not
	// about the message - nothing below here should get to weigh in.
	//
	// This is the half of the block the relay-set filter cannot cover, and there are two
	// of those. A socket that was already open when the list changed goes on delivering
	// until it is closed; and in assist mode we hold no read sockets at all, so the only
	// thing that can enforce a reader's blocklist is the relay name the api sends with
	// the event. Both arrive here.
	//
	// Not a claim about the event. The same message almost certainly also lives on
	// relays we do read and will arrive from one of those instead - which is the point.
	// A blocked relay loses its vote, not its traffic.
	if (source && isRelayBlocked(source)) {
		spamStats.blockedRelay++;
		return;
	}
	// Refused before it becomes anything: not censored, not collapsed, not counted -
	// it never existed.
	//
	// An event carrying glub metadata written by a different build of this client is
	// metadata we cannot read, because the thing that changes between builds is the
	// SHAPE of it - a field gaining a meaning, a value changing units. Rendering half
	// of it, or rendering it under the old meaning, is worse than not rendering it.
	// An event that carries no metadata but SAYS it is us - `client: glub.chat` - is
	// asked the same question, because the claim is the same claim. Presence and the
	// api bot are both in that shape, which is why they now stamp a build too.
	// See glubtag.js, which also explains what passes without being asked: an event
	// wearing neither mark, which is native bitchat and every other nostr client.
	if (!glubVersionOk(ev, BUILD)) return;
	// ...and the same answer for somebody wearing the api bot's name.
	//
	// The bot is a burner that rotates its key on a timer, so "is this the bot" cannot
	// be answered from the key alone and cannot be answered from the name at all - the
	// name is a string in an `n` tag that anybody can type. The deployment publishes the
	// keys it has actually used and the name it is currently answering to, and this is
	// the one question that roster exists to settle (see nostr/botkeys.js).
	//
	// DROPPED rather than marked, at the reader's request, and for the same reason as
	// the gate above: a line pretending to be the thing that speaks for this instance is
	// not a message with a caveat on it, it is a forgery, and the strike-through mark
	// still leaves it on screen saying whatever it wanted to say. The mark stays wired
	// up regardless - it is what covers the surfaces this gate does not reach, and what
	// covers the window before the roster has been read.
	//
	// Own lines are exempt. If you have named YOURSELF after the bot you are not being
	// deceived by it, and a client that silently swallowed your own messages would read
	// as broken rather than as protective.
	if (!isOwnEvent(ev) && isBotImposter(getName(ev), ev.pubkey)) return;
	// ...and the same answer for a chat event wearing another kind's threading tags.
	// A `p` or an `e` on a kind 20000 means nothing here - geohash chat replies in TEXT
	// - while `p` is what the rest of nostr builds notification feeds from, so it is a
	// message aimed at somebody outside the room. See hasThreadTags in protocol.js,
	// including why this is scoped to CHAT_KIND and must stay that way: the side channel
	// addresses its target with the very same `e` tag.
	if (ev.kind === CHAT_KIND && hasThreadTags(ev)) return;
	if (ev.kind === PRESENCE_KIND) {
		if (!presencePassesPow(ev)) return;
		if (live && !isOwnEvent(ev) && !presenceLimiter.allow("nostr:" + ev.pubkey.toLowerCase())) {
			spamStats.presenceDrops++;
			return;
		}
		trackPresence(ev);
		return;
	}
	if (ev.kind === SIDE_KIND) {
		ingestSideEvent(ev, live);
		return;
	}
	if (ev.kind !== CHAT_KIND && ev.kind !== NAMED_KIND) return;
	// Both transports answer "which room is this" here, and a message with no room at
	// all is not renderable either way.
	//
	// Note what is NOT extended to 23333: the hasThreadTags drop above. Nymchat threads
	// replies with a NIP-10 ["e", <root>, "", "root"] on its channel messages, so the
	// rule that an `e` on a chat event means it was aimed outside the room is simply
	// untrue over there - applying it would silently eat every threaded reply.
	if (!channelKeyOf(ev)) return;
	// chat pow is a view filter (entryPassesPow), not an ingest drop - see above
	// reject far-future timestamps (a skewed/forged clock) - they'd otherwise sit
	// permanently pinned below every real message
	if (ev.created_at > Math.floor(Date.now() / 1000) + MAX_FUTURE_SECS) return;

	// detect our own message echoing back (before the dedup skip) so we can
	// confirm it propagated and time it
	if (pending.has(ev.id)) confirmSent(ev.id, source);

	if (seen.has(ev.id)) return;
	// How near the relay was to the channel this claims to be from, for the geofilter.
	// Only for events that actually name a channel we can place: relayProximity answers
	// null for a named channel, an unknown relay and an unloaded relay list alike, and
	// null always passes. See relaygeo.js.
	//
	// Judged BEFORE the id is marked seen. It is a judgement about this COPY - which
	// relay handed it over - not about the message: the same message often arrives
	// from a far relay first and a near one a moment later, and marking it seen on the
	// far copy used to throw the near one away as a duplicate.
	if (source) {
		const near = isOwnEvent(ev) ? null : relayProximity(channelKeyOf(ev), source);
		if (near) {
			const limit = getRelayGeoLimit();
			// Our own messages are never judged - see above - and neither is anything the
			// check could not place. A drop here is a message the reader never sees, so
			// every uncertainty in this rule resolves towards letting it through.
			if (limit && near.rank > limit) {
				spamStats.geoDrops++;
				return;
			}
		}
	}
	seen.add(ev.id); // bounded by rotation, not by forgetting everything - see `seen`

	// The feed's per-channel share is accounted downstream, in renderEvent, and that
	// is on purpose: a message the sender's own rate limit stops below never reaches
	// the feed, so it should not spend one of its channel's seats. The two limits
	// stack in the right order - the sender bucket decides what the client accepts,
	// the channel share decides what the global view has room to draw.

	// rate buckets last: everything cheaper (kind, geohash, dedup) already ran,
	// and dedup ensures a relayed copy of an allowed event can't double-spend
	// its sender's tokens.
	// PoW buys a bypass of the per-sender bucket here, exactly as it does on ios - which
	// is the whole of what that client does with an inbound nonce. It never drops an
	// unmined message (our hard filter above is ours, and off unless asked for); work
	// only relaxes the throttle, and only the SENDER half of it.
	if (live && !isOwnEvent(ev) && !chatLimiter.allow("nostr:" + ev.pubkey.toLowerCase(), ev.content, { powBits: validatedDifficulty(ev) })) return;

	renderEvent(ev, "", 0, live, source);

	// ripple the globe wherever a live message just landed, and drift its text into
	// the ambient chat ticker (map open only, with its live layer on). backlog replays (live=false) don't -
	// they're history, not a heartbeat. blocked authors and muted channels are kept
	// out of the ticker, matching what you'd see everywhere else.
	if (live && mapInstance && mapActivityTimer && mapConfig.live) {
		const geo = getGeohash(ev);
		if (geo && /^[0-9a-z]{1,12}$/.test(geo)) {
			mapInstance.ping(geo);
			// only surface a message whose ping is actually on-screen right now - if you
			// can see the dot fire, you see the words; otherwise it's out of view.
			if (mapInstance.isOnScreen(geo) && mapFeedAdmits(ev, geo)) pushMapFeed(ev, geo);
		}
	}
}

const pool = new RelayPool({
	onStatusChange: renderTopbar,
	// (ev, relayUrl, live) - the url rides along to the entry for "view json"
	onEvent: (ev, url, live) => ingestEvent(ev, live, url),
	// How many sockets the GLOBAL view holds, which is the pure-client ceiling: assist
	// mode disconnects the pool entirely and reads from the api, so this number only
	// ever applies with the toggle off.
	//
	// Two hundred was the old figure and it was too many to ask of a phone - two
	// hundred websockets, each subscribed to the firehose, all of it deduped down to
	// one feed. Fifty still reaches the same network: the global set is sorted and the
	// popular relays carry overlapping copies of the same events, so the fiftieth
	// socket is mostly re-sending what the first ten already delivered. What it costs
	// is the tail - an event that lives on one obscure relay outside the top fifty is
	// now missed in the global view, and is still picked up on joining the channel it
	// belongs to, where connectNearest chooses by proximity rather than by rank.
	globalMaxCount: 50,
	// broadcast-only set size (assist mode). The nearest-N relays to a focused
	// geohash can be a sparse/flaky regional set, so keep enough of them open
	// that a send reliably reaches relays the api is also watching.
	broadcastCount: 16,
});

// --- "server assist" mode: mirror the api's buffer + live stream -------------

async function checkApiHealth() {
	if (!getAssistEnabled()) {
		setApiAvailable(false);
		setApiHealth(null);
		return false;
	}
	try {
		// a hard timeout: without it a hung request never resolves, which would both
		// stall init (the awaited probe gates startAssistMaintain) and freeze the
		// assist relay count (the maintain tick awaits this before re-rendering).
		const res = await fetch(`${API_BASE}/api/health`, { cache: "no-store", signal: AbortSignal.timeout(ASSIST_HEALTH_TIMEOUT_MS) });
		if (!res.ok) {
			setApiAvailable(false);
			return false;
		}
		setApiHealth(await res.json());
		setApiAvailable(!!apiHealth.ok);
	} catch {
		setApiAvailable(false);
	}
	syncSelfView(); // the api coming up / going down flips how "you" are colored
	if (apiAvailable) refreshAdminStatus();
	return apiAvailable;
}

// --- am I an admin? ------------------------------------------------------------------
//
// Asked for exactly one reason: /help draws a different list for an admin (see cmdHelp
// in api/bot.mjs, which this mirrors). Nothing is GATED on the answer - every admin
// route checks the signature itself and refuses on its own authority - so this is a
// hint about what to draw and is treated as one.
//
// It FAILS CLOSED, and the direction is chosen rather than inherited. Unknown means the
// plain list: a stranger who cannot reach the api sees the commands a stranger can run,
// which is right, and an admin who cannot reach the api sees a list missing two rows
// they can still type. The other direction would show every reader a pair of commands
// that answer "you are not an admin", which is the worse of the two by some distance.
//
// The probe is a signed request, so it is not made on every health tick. Once per
// session is the normal case; the interval only matters for a tab left open across an
// authorisation being granted or revoked.
const ADMIN_PROBE_MS = 30 * 60_000;
let adminProbeAt = 0;
let adminProbeInFlight = false;

async function refreshAdminStatus({ force = false } = {}) {
	if (adminProbeInFlight) return iAmAdmin;
	if (!force && adminProbeAt && Date.now() - adminProbeAt < ADMIN_PROBE_MS) return iAmAdmin;
	if (!apiAvailable) return iAmAdmin;
	adminProbeInFlight = true;
	try {
		const url = new URL(`${API_BASE}/api/admin/whoami`, location.href).toString();
		const authorization = await nip98Header({ url, method: "GET", sk: identity.sk });
		const res = await fetch(url, { headers: { Authorization: authorization }, cache: "no-store" });
		const body = await res.json().catch(() => null);
		// Only a clean answer moves the flag. A 401, a timeout or a malformed body all
		// mean "we did not find out", and overwriting a known yes with a guessed no
		// would make the list flicker for the one reader it is customised for.
		if (res.ok && body && body.ok === true) {
			const was = iAmAdmin;
			setIAmAdmin(!!body.admin);
			adminProbeAt = Date.now();
			// The suggest menu is built from the same list /help is (see visibleCommands),
			// so a change here changes what is on offer while the composer sits open.
			if (was !== iAmAdmin) refreshSuggest();
		}
	} catch {} // unreachable: keep whatever we last knew
	adminProbeInFlight = false;
	return iAmAdmin;
}

// fetch the api's whole buffer once and feed it through the dedup+render
// pipeline. Every event is signature-verified client-side, so a bad/compromised
// api can't inject forged messages.
// Catch up on the side channel for a channel we just focused.
//
// These events are ephemeral, so nothing replays them: without this, joining a
// channel shows its messages with none of the reactions that were put on them
// while we were elsewhere. The api keeps a short catch-up buffer for exactly
// this (see /api/side).
//
// Each event goes through the SAME ingest the live ones do - signature check
// included - so a compromised api can only withhold reactions, never invent
// them. `live` false keeps them off the rate buckets: a day of catch-up
// arriving at once is not a flood.
// A BACKLOG, A SLICE AT A TIME. Each event costs a signature check and a line, and a
// couple of thousand of them in one loop held a phone frozen for seconds at launch, taps
// and all. This hands the page back between slices, so it scrolls and answers while the
// backlog fills in; live messages may arrive in the middle, which `seen` already covers.
// The buffer's cap is enforced once at the end instead of after every line.
const REPLAY_SLICE_MS = 10;
let replaying = 0;
const breathe = (() => {
	// a message, not a timer: timers are held to one a second in a background tab
	const ch = new MessageChannel();
	const waiting = [];
	ch.port1.onmessage = () => waiting.shift()?.();
	return () => new Promise((resolve) => {
		waiting.push(resolve);
		ch.port2.postMessage(0);
	});
})();
async function replay(events, each) {
	replaying++;
	try {
		let from = performance.now();
		for (const ev of events) {
			if (performance.now() - from > REPLAY_SLICE_MS) {
				await breathe();
				from = performance.now();
			}
			try {
				each(ev);
			} catch (e) {
				console.warn("replay", e);
			}
		}
	} finally {
		replaying--;
		if (!replaying && autoScroll) trimBuffer(null);
	}
}

async function mirrorSideChannel(geo = "") {
	if (liveSource !== "assist") return;
	try {
		// No geo = every channel, matching /api/history. The global view shows the
		// whole network's messages, so fetching only the focused channel's reactions
		// left every message in that view bare until you went into its channel.
		const q = geo ? `?geo=${encodeURIComponent(geo)}` : "";
		const res = await fetch(`${API_BASE}/api/side${q}`, { cache: "no-store" });
		if (!res.ok) return;
		const data = await res.json();
		if (!data || !Array.isArray(data.events)) return;
		await replay(data.events, (ev) => {
			if (verifyEvent(ev)) ingestSideEvent(ev, false);
		});
	} catch {} // no api reachable: live-only, exactly as before
}

async function mirrorBuffer() {
	try {
		const res = await fetch(`${API_BASE}/api/history?limit=${BUFFER_FETCH}`, { cache: "no-store" });
		if (!res.ok) return;
		const data = await res.json();
		if (!Array.isArray(data.events)) return;

		await replay(data.events, (ev) => {
			// historical: a mirrored buffer is a compressed replay, not live traffic
			const from = takeRelay(ev);
			if (!seen.has(ev.id) && verifyEvent(ev)) ingestEvent(ev, false, from);
		});
		// fewer than we asked for => we've mirrored the api's entire buffer, so
		// mark the start of available history.
		if (data.events.length < BUFFER_FETCH) showBeginningBarrier(data.events);
		// AFTER the messages, so each reaction lands on a row that is already
		// rendered and repaints it, rather than arriving before there is anything
		// to hang it on
		mirrorSideChannel();
	} catch {
		// stream/fallback machinery handles dropping back to relays
	}
}

// THE CHANNEL YOU JUST WALKED INTO, in the depth the api actually has.
//
// The global mirror cannot do this job and is not meant to: /api/history with no geo
// balances channels against each other so one busy room cannot BE the feed, which is
// right for a feed and wrong for a room. Asked by name, the same endpoint hands back
// everything it holds for that channel.
//
// Assist only, because it is the api being asked. On relays the pool re-REQs the
// channel's nearest relays on focus (see enterRelayMode), which is the same idea
// reaching a different store.
//
// Re-asked on every focus rather than cached: it is one bounded request, the room has
// usually moved since you last looked, and `seen` makes the overlap free.
const channelMirrored = new Set(); // channels fetched this session, for the barrier only

async function mirrorChannel(geo) {
	if (liveSource !== "assist" || !geo) return;
	try {
		const res = await fetch(`${API_BASE}/api/history?geo=${encodeURIComponent(geo)}&limit=${CHANNEL_FETCH}`, { cache: "no-store" });
		if (!res.ok) return;
		const data = await res.json();
		if (!Array.isArray(data.events)) return;
		await replay(data.events, (ev) => {
			// historical, like the global mirror: a replay is not live traffic and must
			// not spend anybody's rate-limit tokens
			const from = takeRelay(ev);
			if (!seen.has(ev.id) && verifyEvent(ev)) ingestEvent(ev, false, from);
		});
		channelMirrored.add(geo);
		if (focusedGeo === geo && !channelPager?.loading) {
			channelPager = { geo, before: pageEnd(data.events), done: data.events.length < CHANNEL_FETCH, loading: false };
		}
		// the reactions belonging to those messages, once the messages are on screen
		mirrorSideChannel(geo);
	} catch {} // no api reachable: the live stream and relay fallback already cover it
}

// ...and the rest of it, a page each time the reader reaches the top. `before` is how far
// back the pages have got, not the oldest line held: a gap left by a sleeping phone, or a
// whitelisted line kept from days ago, would otherwise be taken for the end of the page.
let channelPager = null; // { geo, before, done, loading } for the focused channel
const PAGES_PER_PULL = 5; // a page can be all lines we hold, or hide: look a little further
// strictly-older-than for the next page; +1 because others may share the last second
const pageEnd = (events) => (events.length ? events.reduce((m, e) => Math.min(m, e.created_at), Infinity) + 1 : 0);

async function loadOlderChannel() {
	const p = channelPager;
	if (!p || p.loading || p.done || liveSource !== "assist" || focusedGuild || p.geo !== focusedGeo) return;
	const here = () => channelPager === p && focusedGeo === p.geo && !focusedGuild;
	p.loading = true;
	historyHint.style.top = `${terminal.offsetTop + (liveBanner.hidden ? 0 : topbarEl.offsetHeight)}px`;
	historyHint.hidden = false;
	try {
		for (let i = 0; i < PAGES_PER_PULL && !p.done && here(); i++) {
			const res = await fetch(`${API_BASE}/api/history?geo=${encodeURIComponent(p.geo)}&before=${p.before}&limit=${CHANNEL_FETCH}`, { cache: "no-store" });
			if (!res.ok) break;
			const data = await res.json();
			if (!Array.isArray(data.events) || !here()) break;
			let fresh = 0;
			await replay(data.events, (ev) => {
				const from = takeRelay(ev);
				if (seen.has(ev.id) || !verifyEvent(ev)) return;
				ingestEvent(ev, false, from);
				fresh++;
			});
			const end = pageEnd(data.events);
			p.done = data.events.length < CHANNEL_FETCH;
			p.before = end < p.before ? end : p.before - 1;
			if (fresh && here() && entries.some((e) => !e.el && entryVisible(e))) break;
		}
	} catch {
		// the api went away mid-page: scrolling up again asks again
	} finally {
		p.loading = false;
		if (here()) historyHint.hidden = true;
	}
	if (here()) drawHeldRows();
}

// The page just fetched, drawn in one go with the reader held where they are. By the
// message under it, not by either end: rows older than the page (a notice, a whitelisted
// line from days ago) can already be on screen above where it goes.
function drawHeldRows() {
	const held = entries.filter((e) => !e.el && entryVisible(e));
	if (!held.length) return;
	const newest = entryOrd(held[held.length - 1]);
	const under = entries.find((e) => e.el && e.el.isConnected && entryOrd(e) > newest)?.el;
	const was = under?.getBoundingClientRect().top;
	const bar = entries.find((e) => e.beginning && entryOrd(e) > entryOrd(held[0]));
	if (bar) dismissEntry(bar); // it was not the beginning after all
	for (const e of held) renderEntryDom(e);
	if (under) terminal.scrollTop += under.getBoundingClientRect().top - was;
}

// A divider line: a label with a rule running out to each margin.
//
// The rules used to be typed em-dashes, which meant the whole thing was one run of
// text and wrapped to two lines the moment the label plus its dashes outgrew the
// view - which "beginning of this guild's history" does on any phone. Drawing them
// in CSS instead lets them give up their own width, so the label stays on one line
// and stays centered at every width. See .barrier in style.css.
function barrierHtml(label) {
	return `<span class="barrier"><span class="barrierLabel">** ${escapeHtml(label)} **</span></span>`;
}

// a "beginning of chat" divider above the oldest known event (api-buffer only)
function showBeginningBarrier(events) {
	if (barrierShown || !events.length) return;
	barrierShown = true;
	const oldest = events.reduce((m, e) => Math.min(m, e.created_at), Infinity);
	insertEntry({
		ts: oldest - 1,
		geo: null,
		system: true,
		pubkey: null,
		html: barrierHtml(t("message.beginning_of_chat")),
		beginning: true,
		el: null,
	});
}

// THE STREAM IS LIVE-ONLY, so any gap in it is a gap in the chat: an EventSource
// that errors reconnects on its own, but from "now", and everything said while it was
// down never arrives. Two things close that:
//   - after any reconnect, the api's buffer (and the focused channel's) is mirrored
//     again, which is the same catch-up a wake does - deduped, so overlap is free;
//   - a watchdog: the api sends a named "ping" every 25s, so a stream that has gone
//     quiet for well past that is dead even if it still says OPEN (a phone's half-open
//     connection does exactly this), and is reopened and caught up.
const STREAM_SILENT_MS = 75_000; // three missed heartbeats
let streamWatchdog = null;
let streamLastHeard = 0;
let streamNeedsCatchUp = false;

function catchUpAssist() {
	mirrorBuffer();
	if (focusedGeo && !focusedGuild) mirrorChannel(focusedGeo);
}

function heardStream() {
	streamLastHeard = Date.now();
}

function armStreamWatchdog() {
	clearInterval(streamWatchdog);
	streamWatchdog = setInterval(() => {
		if (liveSource !== "assist" || !eventSource) return;
		if (document.hidden) return; // the wake handler owns the hidden case
		if (streamLastHeard && Date.now() - streamLastHeard > STREAM_SILENT_MS) {
			streamNeedsCatchUp = true;
			openAssistStream();
		}
	}, 15_000);
}

function openAssistStream() {
	closeAssistStream();
	try {
		eventSource = new EventSource(`${API_BASE}/api/stream`);
	} catch {
		enterRelayMode();
		return;
	}
	heardStream();
	armStreamWatchdog();

	eventSource.onopen = () => {
		syncAssistStatus();
		clearTimeout(assistFallbackTimer);
		assistFallbackTimer = null;
		heardStream();
		// a REconnect: what was said while it was down only exists in the api's buffer
		if (streamNeedsCatchUp) {
			streamNeedsCatchUp = false;
			catchUpAssist();
		}
	};
	eventSource.addEventListener("ping", heardStream);
	// the api's verdict on the global feed: the channels page or the feed (see feedmode.js)
	eventSource.addEventListener("feedmode", (e) => {
		heardStream();
		try {
			adoptServerFeed(JSON.parse(e.data));
		} catch {}
	});
	eventSource.onmessage = (e) => {
		heardStream();
		let ev;
		try {
			ev = JSON.parse(e.data);
		} catch {
			return;
		}
		// no seen-pre-check: our own (already-seen) messages must still reach
		// ingestEvent so it can confirm them. ingestEvent dedups rendering itself.
		const from = takeRelay(ev);
		if (ev && verifyEvent(ev)) ingestEvent(ev, true, from);
	};
	eventSource.onerror = () => {
		// whatever happens next - its own reconnect or ours - starts from "now"
		streamNeedsCatchUp = true;
		// EventSource auto-reconnects; only fall back to relays if it can't recover
		if (assistFallbackTimer || liveSource !== "assist") return;
		assistFallbackTimer = setTimeout(() => {
			assistFallbackTimer = null;
			if (liveSource === "assist" && (!eventSource || eventSource.readyState !== EventSource.OPEN)) {
				enterRelayMode(); // transparent fallback - maintain loop re-enters when api recovers
			}
		}, ASSIST_FALLBACK_MS);
	};
}

function closeAssistStream() {
	clearTimeout(assistFallbackTimer);
	assistFallbackTimer = null;
	clearInterval(streamWatchdog);
	streamWatchdog = null;
	if (eventSource) {
		eventSource.close();
		eventSource = null;
	}
}

// assist mode: the client holds no relay sockets at all - reads come from the
// api stream, sends go through the api's /api/publish (which fans out across the
// relays it already monitors). So there's nothing to warm up or recompute when
// switching channels.
function enterAssistMode() {
	if (liveSource === "assist" && eventSource) return; // already assisting
	setLiveSource("assist");
	// BROADCAST-mode sockets, not none.
	//
	// This used to be pool.disconnect(), because the api handled both directions. It
	// only handles reads now (see deliver), so the client needs somewhere to send -
	// and broadcast mode is exactly that: connections held open for sending, carrying
	// no REQ, so the firehose assist is paying a server to avoid stays avoided. The
	// mode existed for this and was simply not being used for it.
	retargetBroadcast(); // aimed at the focused channel, if there is one
	openAssistStream(); // open the stream first so nothing arriving during the
	catchUpAssist(); // buffer fetch is missed (dedup handles the overlap)
	renderTopbar();

	// announce the genuine activation (api reachable + switched over), not the
	// mere toggle state - fires on first connect, toggle-on, and recovery. The
	// relay count is already in the topbar, so keep the notice clean.
	appendSystem(t("system.assist_active"));
}

// pure-client mode: live reads from direct relay subscriptions (today's behavior).
// --- how many relays, on "relays only" ------------------------------------------------
//
// Unset is "auto", the pool's own defaults: the 12 nearest in a channel, every relay
// in the global feed. A number replaces both, 1 up to the size of the relay list. It
// only applies while reading from relays directly; through the server api the client
// holds a few sockets for sending and nothing else.
const STORAGE_RELAY_LIMIT_KEY = "glub_relay_limit";

function getRelayLimit() {
	let n = 0;
	try {
		n = parseInt(localStorage.getItem(STORAGE_RELAY_LIMIT_KEY) || "0", 10) || 0;
	} catch {}
	if (n <= 0) return 0;
	return allRelays.length ? Math.min(n, allRelays.length) : n;
}

function setRelayLimit(n) {
	try {
		if (n > 0) localStorage.setItem(STORAGE_RELAY_LIMIT_KEY, String(n));
		else localStorage.removeItem(STORAGE_RELAY_LIMIT_KEY);
	} catch {}
}

function useRelays(relays) {
	// The FULL list, blocked relays included. A relay we refuse to read from is still
	// part of the network's geography, and leaving it out would shift every other
	// relay's rank - so two readers with different blocklists would disagree about
	// how near a relay is to a channel. The ranking has to be a fact about the
	// network, not about our settings.
	setRelayGeo(relays);
	allRelaysFull = likelyFirst(relays);
	allRelays = withoutBlockedRelays(allRelaysFull);
}

// Get the relay list, and keep trying until there is one. Whoever was left waiting for it
// is connected when it comes; connections already made are left alone.
const RELAYS_RETRY_MS = 10_000;
let relaysLoading = null;
let relaysRetry = 0;
let relaysFailed = false; // said once, not every ten seconds
function loadRelays() {
	relaysLoading ||= (async () => {
		try {
			const relays = await freshRelays();
			const none = !allRelays.length;
			useRelays(relays);
			relaysFailed = false;
			if (none && booted) liveSource === "assist" ? retargetBroadcast() : enterRelayMode();
		} catch (err) {
			if (allRelays.length) return;
			if (!relaysFailed) appendSystem(t(themedKey("system.relay_failed"), { error: err.message }));
			relaysFailed = true;
			clearTimeout(relaysRetry);
			relaysRetry = setTimeout(loadRelays, RELAYS_RETRY_MS);
		} finally {
			relaysLoading = null;
		}
	})();
	return relaysLoading;
}
let booted = false; // the launch below connects by itself

function enterRelayMode({ quiet = false } = {}) {
	const say = quiet ? () => {} : appendSystem;
	const limit = getRelayLimit();
	setLiveSource("relays");
	syncAssistStatus();
	closeAssistStream();
	if (!allRelays.length) {
		renderTopbar();
		loadRelays(); // it connects when there are some
		return;
	}
	// we only reach here when we're actually on relays (assist off, or assist on
	// but the api is unreachable / fell back), so always narrate the relay work -
	// it reflects what's genuinely happening, regardless of the toggle.
	if (focusedGeo) {
		// ASKED, not discovered by catching an exception. This was a try/catch around the
		// sort, with the catch meaning "not a decodable location" - so every way that
		// call could fail arrived at the same conclusion, and when one of them started
		// failing for an unrelated reason (a name that was re-exported but never bound)
		// every reader joining a perfectly good geohash was told it was not a place.
		// A bare catch cannot tell "this is not a location" from "this is broken", and
		// only one of those is worth telling somebody.
		if (!isGeohash(focusedGeo)) {
			// a word channel, or a named one on the other transport: there is no location
			// to compute a local set from, so read the global set instead
			pool.connectAll(allRelays.map((r) => r.url), limit);
			say(t(themedKey("system.relay_global_teleport"), { geo: focusedGeo }));
			renderTopbar();
			return;
		}
		let sorted;
		try {
			sorted = nearestFirst(focusedGeo);
		} catch (err) {
			// Reached only if something is actually wrong, since the channel has already
			// been established to be a location. Same fallback - a reader still needs a
			// feed - but it is logged as the fault it is rather than described to them as
			// a property of their channel.
			console.error("[relays] could not sort by geohash:", err);
			pool.connectAll(allRelays.map((r) => r.url), limit);
			say(t(themedKey("system.relay_global")));
			renderTopbar();
			return;
		}
		pool.connectNearest(sorted, limit);
		say(t(themedKey("system.relay_local"), { geo: focusedGeo }));
	} else {
		pool.connectAll(allRelays.map((r) => r.url), limit);
		say(t(themedKey("system.relay_global")));
	}
	renderTopbar();
}

// Periodic upkeep: refresh the api's relay count for the status, and move INTO assist
// once the api is reachable - which is now the only way that ever happens. Boot no
// longer decides it (see init), so this loop owns the whole question, and a first pass
// runs straight away rather than after the first interval.
function startAssistMaintain() {
	const tick = async () => {
		if (!getAssistEnabled()) {
			// assist is off. If a race (see below) or anything else ever left us still
			// streaming from the api, correct it here so a manual disable always sticks.
			if (liveSource === "assist") enterRelayMode();
			return;
		}
		await checkApiHealth();
		// re-check after the await: the user may have toggled assist off while the
		// health probe was in flight. Without this, the next line would happily flip
		// an intentionally-disabled client back into assist (and then, being disabled,
		// this loop would early-return forever and freeze the relay count).
		if (!getAssistEnabled()) {
			if (liveSource === "assist") enterRelayMode();
			return;
		}
		if (apiAvailable && liveSource === "relays") enterAssistMode();
		else renderTopbar();
	};
	// not awaited: this is the whole point - the client is already live on relays and
	// whatever the api says arrives when it arrives
	tick();
	setInterval(tick, ASSIST_MAINTAIN_MS);
}

// --- coming back to a tab that was left open ---------------------------------
// A backgrounded tab stops receiving and is never told what it missed. Both
// transports lose messages, for different reasons:
//
//   relays  the sockets carry live traffic only, and some of them are dead
//           without having said so (see RelayPool.resync).
//   assist  the api's stream is live-only by design, so a gap in it is simply
//           gone - even a clean EventSource reconnect starts from "now".
//
// Neither heals on its own, which is why the only reliable fix used to be
// reloading the page. This does what a reload does, without the reload.
const WAKE_RESYNC_AFTER_MS = 15_000;
let hiddenSince = 0;
let resyncing = false;

async function resyncAfterWake() {
	if (resyncing) return; // visibilitychange and online can land together
	resyncing = true;
	try {
		if (liveSource === "assist") {
			// The stream is reopened rather than inspected. An EventSource that has
			// gone stale still reports OPEN, so "is it connected" cannot be asked -
			// and reopening costs one request.
			openAssistStream();
			pool.checkAlive(); // sends and the live streams page still go by the sockets
			await mirrorBuffer(); // the actual catch-up: everything we missed, deduped
			// ...and the room you are in, in the depth the api holds for it - the global
			// buffer balances channels against each other and can leave a busy room's
			// gap unfilled
			if (focusedGeo && !focusedGuild) mirrorChannel(focusedGeo);
		} else {
			pool.resync();
		}
		// DMs have a purpose-built version of this (it exists for identity changes)
		// and it already replays the backlog as historical, so a week of unread
		// messages doesn't arrive as a week of notifications.
		dmClient.resubscribe();
		// A guild's messages are deduped by id on the way in (renderGuildMessage),
		// so re-opening replays its window without doubling anything on screen.
		if (focusedGuild && guildClient) guildClient.open(focusedGuild);
	} finally {
		resyncing = false;
	}
}

// Only after a real absence. A glance at another tab is not worth replaying
// several hundred events across a dozen relays, and the threshold is what keeps
// this from firing on every incidental focus change.
document.addEventListener("visibilitychange", () => {
	if (document.hidden) {
		hiddenSince = Date.now();
		return;
	}
	const away = hiddenSince ? Date.now() - hiddenSince : 0;
	hiddenSince = 0;
	if (away >= WAKE_RESYNC_AFTER_MS) resyncAfterWake();
});

// coming back onto the network is the same problem arriving by a different door,
// and it has no duration to threshold - being offline at all means missing things
window.addEventListener("online", () => resyncAfterWake());

// re-render the dynamic views when the locale changes at runtime (a future
// language picker / override calls setLocale). Registered here, after the views
// and `pool` exist, so it never fires against an uninitialized binding.
onLocaleChange(() => {
	renderTopbar();
	updatePlaceholder();
	updateNewMessagesBar();
	renderSettingHelp(); // open help text is set imperatively, not via data-i18n
	paintDmHistory();
	rerenderTerminal();
	// the clock's formatters are built per zone AND per locale, so a language change
	// has to throw them away or the globe keeps telling the time in the old one
	clockFormats.clear();
	renderMapClock();
});

// presence/activity decays with time, so re-evaluate the focused channel on a
// timer - the count drops as users go stale even when no new messages arrive,
// and an open user list refreshes with them.
setInterval(() => {
	if (!focusedGeo) return;
	updateFocusedUserCount();
	renderTopbar();
	if (usersGate.classList.contains("show")) openUsers();
}, PRESENCE_TICK_MS);

// start our own presence heartbeat (announces only while viewing a channel)
schedulePresence();

// initial paint - done after `pool` exists since renderTopbar reads its counts
renderTopbar();

// boot ritual: one dim line while the client wakes up, in the same ephemeral voice
// as every other notice (it fades and gets out of the way). purely cosmetic - never
// blocks or delays the actual init below.
function bootSequence() {
	// synchronous, so it's on screen before any awaited fetch can interleave real
	// output. There used to be a second line here about keys being minted and stored
	// locally; the settings panel says the same thing where somebody is actually
	// asking, and a boot screen is a poor place to make a promise nobody requested.
	pushSystem(`<span class="boot">${escapeHtml(t(themedKey("system.boot_1")))}</span>`);
	// one-shot confirmation after a panic wipe (set just before that reload)
	let panicked = false;
	try {
		if (sessionStorage.getItem("glub_panic")) {
			sessionStorage.removeItem("glub_panic");
			panicked = true;
			appendSystem(t("system.panic"), SYSTEM_TTL_SHORT_MS);
		}
	} catch {}
	// FIRST ARRIVAL. The gate used to say the quiet part - no accounts, no emails, pick a
	// name - and skipping it left that homeless, so the greeting carries the only half
	// that is still actionable: this is who you are, and you can change it.
	//
	// Not after a panic wipe, which also arrives with an invented name but is not a first
	// arrival: that reader knows exactly who they were a second ago, and two notices
	// about the same name would be one too many.
	//
	// The LONG ttl, not the default seven seconds. This is the only place a new reader is
	// told what they are called and that they can change it, and it is printed while the
	// page is still settling - relays connecting, the feed filling. Seven seconds is
	// enough for a notice about something the reader just did; it is not enough for the
	// one line explaining a name they did not choose and have not looked at yet.
	if (nameWasInvented && !panicked) appendSystem(t(themedKey("system.first_launch"), { name }), SYSTEM_TTL_LONG_MS);
}

function openHome() {
	// both switches have to be on: location services is where home comes from, and the
	// home channel switch is whether to go there at launch
	if (!getLocationServicesEnabled() || !getHomeChannelEnabled()) return;
	const home = readHome();
	if (!home) return; // no home, no opinion - the global feed, as before
	// THE READER GOT THERE FIRST. This runs after the relay list, so somebody who typed a
	// channel while that loaded has said where they want to be.
	if (focusedGeo || focusedGuild) return;
	focusChannel(home);
	// Deliberately silent. The launch that DECIDED home said so at the time (see the
	// geoToggle handler); announcing it on every load afterwards would be the client
	// narrating its own normal state.
}

// The splash (index.html) comes off once boot has put something real on screen: the
// relay list is in and the first room is open. Held for a moment at least, so a fast
// boot fades it rather than flicking it, and faded rather than cut.
const SPLASH_MIN_MS = 700;
function hideSplash() {
	const el = document.getElementById("splash");
	if (!el || el.classList.contains("gone")) return;
	const wait = Math.max(0, SPLASH_MIN_MS - performance.now());
	setTimeout(() => {
		el.classList.add("gone");
		setTimeout(() => {
			el.remove();
			// the bars were lifted over it (index.html); back to their own z-index now
			document.documentElement.classList.remove("splashing");
		}, 400);
	}, wait);
}

(async function init() {
	// capped: a slow dictionary fetch must never hold the app up
	await Promise.race([localeReady.catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
	bootSequence();
	restoreQueuedChat();
	// boot waits on the network for the relay list; the splash does not wait past this
	setTimeout(hideSplash, 2500);
	// said once, after a launch that found the crash marker (see the crash guard)
	// Only while auto-translate exists: the notice explains why IT was switched off. The
	// guard also wraps tapped translations, and with auto-translate disabled for everyone
	// the notice was telling people about a setting they cannot see, after a tapped
	// translation that crashed - or merely a reload or app switch mid-translation, which
	// leaves the same marker behind.
	if (translateCrashed && AUTO_TRANSLATE_ENABLED) appendSystem(t("system.translate_crashed"), SYSTEM_TTL_LONG_MS);
	// ...and the same for the picture check (see the crash guard in imagescan.js)
	if (scannerCrashed) appendSystem(t("system.scan_crashed"), SYSTEM_TTL_LONG_MS);

	// DMs are E2E-encrypted with the local key and never touch the api, so the DM
	// relay client runs independently of assist mode - start it up front.
	dmClient.start();
	updateDmPill();

	// THE RELAY BLOCKLIST, fetched in parallel with the relay list and awaited with it.
	//
	// Awaited because it is an answer ABOUT that list: arriving a moment after we have
	// opened fifty sockets means fifty sockets, some of them to relays somebody blocked.
	// It costs nothing to wait for - a static file on our own origin, in flight at the
	// same time as the csv we were already waiting on.
	//
	// Never fatal. A missing or unreadable file blocks nothing, which is the safe
	// direction to fail in: the worst case is the client this deployment already had.
	// Nothing to restore - disconnects are per-session by design (see
	// STORAGE_RELAY_BLOCK_KEY). This only clears what an older build wrote.
	forgetStoredRelayBlocks();
	const blocklistReady = fetch("/data/relay-blacklist.json", { cache: "no-store", signal: AbortSignal.timeout(4000) })
		.then((r) => (r.ok ? r.json() : null))
		.then((d) => setBlockedRelays(Array.isArray(d) ? d : (d && d.relays) || []))
		.catch(() => 0);
	await blocklistReady;
	const kept = keptRelays();
	if (kept.length) useRelays(kept);
	const loading = loadRelays();
	// with a copy from last time there is nothing to wait for
	if (!kept.length) await loading;

	// The censor additions, if the server has any. Fetched rather than bundled, which
	// is what makes /censor work at all: the file is written server-side and picked up
	// by whoever loads next. Not awaited and never fatal - the vendored list in
	// censor.js stands on its own, and a filter that failed to grow is not a reason to
	// hold up a chat client.
	fetch("/data/censor-extra.json", { cache: "no-store" })
		.then((r) => (r.ok ? r.json() : []))
		// a 404 lands here too, with an empty list: a deployment with no additions HAS none
		.then((list) => learnCensorWords(list))
		.catch(() => {});

	// ALWAYS a pure client first. The api is asked for afterwards and never waited on.
	//
	// Boot used to await a health probe before deciding, which made the api a
	// dependency of starting up rather than an optimisation applied to it: an api
	// that was slow, hung or under attack held the whole client for up to
	// ASSIST_HEALTH_TIMEOUT_MS before it would so much as open a relay socket - eight
	// seconds of nothing, to reach a mode the client can run in perfectly well on its
	// own. Relays are the thing this client is; the api is help it accepts.
	//
	// The upgrade is the maintain loop's job and always was. It runs its first pass
	// immediately rather than waiting out the interval, so an assist user is switched
	// over about as fast as the probe answers - the difference is that nothing is
	// blocked on the answer, and a probe that never comes back costs a reader nothing.
	//
	// Starting on relays and switching does mean dropping sockets we just opened. That
	// is why the first pass is immediate rather than delayed: the pool expands in
	// stages (expandAfterMs), so a probe answered in a second or two costs a handful
	// of connections, not the full set.
	booted = true;
	enterRelayMode();
	startAssistMaintain();
	// the whitelist's kept history, back on screen before anything new arrives
	restoreWlHistory();

	// ...and now open home, if there is one. A localStorage read and a channel switch -
	// no prompt, no api call, nothing to wait for. With no home this does nothing and the
	// reader stays in the global feed. A channel in the url (glub.chat/#dr) comes first:
	// a link somebody followed is a more specific wish than where they usually are.
	// ?view=map is a viewer, not a visit: it opens the globe and goes nowhere else - no
	// channel joined, no home, nothing announced anywhere (see MAP_ONLY)
	if (MAP_ONLY) {
		openMap();
		if (MAP_ONLY_OPTS.stream) {
			startMapTour({
				map: () => mapInstance,
				heard: tourable,
				colors: mapColors,
				listen: listenToStream,
				clockAt: (lat, lon) => clockAt(lat, lon)?.h12 || "",
			});
		}
	}
	else if (guildInvite !== null) {
		// home underneath, so closing the panel without joining lands somewhere familiar
		openHome();
		openGuildGate({ name: guildInvite });
	} else if (!openFromUrl()) openHome();
	desk?.start();
	hideSplash();
	// The watch is for the teleport tag and only runs for a reader who turned location
	// services on. Started here rather than at module evaluation so that even if it did
	// prompt, it would not do so over a blank screen - see resumeGeoWatch for why it
	// sometimes would.
	if (getLocationServicesEnabled()) resumeGeoWatch();
})();

// The launch half of location services.
//
// Turning the setting on once is not a permanent grant everywhere: Safari on iOS (and
// a home-screen web app most of all) forgets a site's location permission after a
// while unless it is set to "allow" in the phone's own settings, so starting the watch
// on launch put a system prompt in front of somebody who had only opened the app.
// So: start silently when the browser says the grant still stands, and otherwise wait
// until the reader starts typing - the one moment the location is actually for (the
// teleport tag on what they are about to send), and a prompt then explains itself.
// Until then outgoing messages carry the teleport tag, the honest answer with no fix.
function resumeGeoWatch() {
	if (!navigator.geolocation) return;
	const later = () => {
		const go = () => {
			chatInput.removeEventListener("focus", go);
			if (getLocationServicesEnabled()) startGeoWatch();
		};
		chatInput.addEventListener("focus", go);
	};
	if (!navigator.permissions?.query) return later();
	navigator.permissions
		.query({ name: "geolocation" })
		.then((st) => (st.state === "granted" ? startGeoWatch() : later()))
		.catch(later);
}

// A theme with a `voice` (see js/themes.js) may word a string its own way: key "x" is
// read as "x_<voice>" wherever that exists, and as plain "x" everywhere else - so a
// theme only writes the lines it wants to say differently.
function themedKey(key) {
	const voice = activeTheme().voice;
	return voice && hasKey(`${key}_${voice}`) ? `${key}_${voice}` : key;
}

function updatePlaceholder() {
	if (focusedGuild) {
		chatInput.placeholder = t(themedKey("guild.placeholder"), { name: clipText(focusedGuild.name, 16) });
		updateSendLabel();
		return;
	}
	chatInput.placeholder = focusedGeo ? t(themedKey("composer.placeholder_focused"), { geo: focusedGeo }) : t(themedKey("composer.placeholder_global"));
	updateSendLabel();
}

// the global composer is a channel picker, so the button reads "join" the whole time
// you're in global; a focused channel and a guild are both places you're already in,
// so both say "send". The exception is a draft that ADDRESSES a channel - "#9q5 hello"
// - which is the one thing global mode sends, and the label flipping to "send" as you
// type the space after the channel is the only place that's advertised.
function updateSendLabel() {
	const sends = focusedGeo || focusedGuild || !!addressedDraft(chatInput.value);
	sendBtn.textContent = t(sends ? "composer.send" : "composer.join");
	sendBtn.dataset.mode = sends ? "send" : "join"; // themes that draw an icon pick it from this
	// the phone keyboard's return key stays neutral: only this button sends
}

function focusChannel(geo) {
	channelPager = null; // the room's own pages start over (see mirrorChannel)
	historyHint.hidden = true;
	dropRoomComposerMode(geo); // a reply primed for THIS channel survives coming back to it
	setFocusedGeo(geo);
	// the global composer's channel picker belongs to the global view: re-judge it for
	// the room we just entered (which hides it - however we got here: a link, the map,
	// the users list, none of which ever focused the box to blur it)
	refreshSuggest();
	// The channel's own history, which the global mirror deliberately thins out - and
	// the reactions put on it while we were away, which mirrorChannel asks for AFTER
	// the messages so each one lands on a row that is already drawn. Both are assist-
	// only and both no-op on relays, which is what the plain mirrorSideChannel call
	// that used to be here did too.
	mirrorChannel(geo);
	clearPing(geo); // you came to look; that is what settles a ping
	updatePlaceholder();
	updateFocusedUserCount();
	updateNotesButton();
	renderTopbar();
	rerenderTerminal(); // assist mode: focus is just an instant local filter of the buffer
	mapFollowsChat();

	// assist mode has no client relay READ sockets, so focus is purely a local filter;
	// pure mode re-subscribes to the channel's nearest relays.
	//
	// It does hold sockets for SENDING, though, and those have to move with the channel
	// too. They were chosen by relay-list order, which is to say arbitrarily, so an
	// assist client's messages landed on sixteen relays that had nothing to do with the
	// room they were posted to - the exact pattern the proximity filter is built to
	// refuse. Retargeting here points them at the room instead. _retarget keeps sockets
	// that are in both sets, so hopping between two nearby channels is not sixteen
	// reconnections.
	if (liveSource === "assist") retargetBroadcast();
	else enterRelayMode();
	syncUrlChannel();
}

function exitFocus() {
	dropRoomComposerMode();
	setFocusedGeo(null);
	// the global feed carries every channel, and rerenderTerminal below is about to
	// put those mentions back on screen - so there is nothing left to be notified of.
	clearAllPings();
	suggest.hide();
	closeChannelNotes(); // notes are channel-scoped; leaving the channel closes them
	updatePlaceholder();
	updateFocusedUserCount();
	updateNotesButton();
	renderTopbar();
	rerenderTerminal();
	mapFollowsChat();

	if (liveSource !== "assist") enterRelayMode();
	syncUrlChannel();
}

function syncUrlChannel() {
	const want = focusedGeo && !focusedGuild ? `#${focusedGeo}` : "";
	if (location.hash === want || (!want && !location.hash)) return;
	try {
		history.replaceState(history.state, "", want || location.pathname + location.search);
	} catch {} // sandboxed frames and file:// refuse; the app works without it
}

// at launch: true when the url named a channel and we went there
function openFromUrl() {
	const geo = channelFromUrl();
	if (!geo) return false;
	focusChannel(geo);
	return true;
}

// ...and while running: somebody edited the hash or followed a glub.chat/#x link into
// this same tab. Our own replaceState does not fire this.
window.addEventListener("hashchange", () => {
	const geo = channelFromUrl();
	if (geo) {
		if (geo === focusedGeo) return;
		if (focusedGuild) leaveGuild();
		focusChannel(geo);
	} else if (focusedGeo && !location.hash) exitFocus();
	else syncUrlChannel(); // junk after the "#": put the real channel back
});

// "#9q5 hello" (or "%minecraft hello") -> { geo, content }; anything else -> null.
// Split out of parseDraft
// because the send BUTTON has to ask the same question the send itself does: it reads
// "join" throughout global mode, and a button that says join and then sends is a
// button that lies.
function addressedDraft(text) {
	// both sigils, because both are channels you can address a line to
	const m = /^[#%](\S+)\s+([\s\S]+)$/.exec(text.trim());
	if (!m) return null;
	// the sigil is stripped by the regex, so hand parseChannelArg the whole token back:
	// it is what decides which transport "%" means, and it needs to see the prefix
	const geo = parseChannelArg(text.trim()[0] === NAMED_PREFIX ? NAMED_PREFIX + m[1] : m[1]);
	const content = m[2].trim();
	return geo && content ? { geo, content } : null;
}

// Trim a composed message without flattening what was composed.
//
// String.trim() removes the leading whitespace of the FIRST line, and on ascii
// art that leading whitespace is the drawing - trimming it slides the top row
// left and the picture stops lining up. So a multi-line message keeps its first
// line's indent and loses only blank lines and trailing space. A single line has
// no shape to protect and is trimmed the ordinary way, which is what strips the
// stray leading space a mobile keyboard likes to add.
function composedText(raw) {
	const s = String(raw == null ? "" : raw);
	if (!s.includes("\n")) return s.trim();
	return s.replace(/^(?:[ \t]*\r?\n)+/, "").replace(/[ \t\r\n]+$/, "");
}

// the composer is a one-row textarea that grows with its content. Height is
// cleared first so it can shrink again as lines are deleted; the css max-height
// is what stops it from eating the screen (the inline height may exceed it, and
// overflow-y then scrolls).
function autoGrowComposer(el) {
	if (!el) return;
	el.style.height = "auto";
	// A box that is not being rendered measures 0, and pinning that leaves the
	// composer collapsed to its padding once it IS shown - with no input event coming
	// to correct it, so it stays that way until somebody types. Hand the height back
	// to the stylesheet instead, and let the next real measurement take it.
	if (!el.scrollHeight) {
		el.style.height = "";
		return;
	}
	el.style.height = `${el.scrollHeight}px`;
}

function parseDraft(raw) {
	const text = composedText(raw);
	if (!text) return null;

	if (focusedGeo) {
		return { geo: focusedGeo, content: text };
	}

	// Global mode is a channel picker first: whatever's typed is a channel to JOIN,
	// which is what stops a newcomer fragmenting a sentence into "#firstword rest".
	//
	// The one exception is a line that ADDRESSES a channel explicitly - "#9q5 hello"
	// - and the "#" is what makes it explicit. That is deliberately the only way to
	// send from here: without it the whole line stays a channel name, so the picker
	// keeps the property it was given this shape for.
	//
	// It also makes the mention button work from the global feed, which it did not.
	// It has always prefilled "#geo @name " so the send would target the channel the
	// message came from, but nothing here could act on that prefix - the line went
	// off to be joined as a channel called "geo @name", which is not a channel. The
	// reply button escaped this because it routes through pendingReply rather than
	// through the composer text.
	const addressed = addressedDraft(text);
	if (addressed) return addressed;

	// A bare sigil+name focuses that room. parseChannelArg keeps "%" and drops "#",
	// which is exactly the key focusChannel wants; anything it refuses falls through to
	// the old literal behaviour so /join-able oddities still work from the composer.
	const trimmed = text.trim();
	const channel = isNamedChannel(trimmed) ? parseChannelArg(trimmed) : trimmed.replace(/^#/, "");
	if (channel) focusChannel(channel);
	return null;
}

// the display name for command/bot output: your name suffixed with ".bot", so
// broadcasted command results read as "frankie.bot" - clearly automated, still
// signed by (and attributed to) your own key.
function botName() {
	return `${name || "anon"}.bot`;
}

// build, sign, render, and broadcast a chat message under `displayName` (your
// name by default). shared by normal sends and bot-output commands, so command
// broadcasts get the same echo-confirmation + rebroadcast treatment as any send.
// never let a secret key go out over the wire, no matter how it got into the
// composer (e.g. a mistyped "/import"). this is the single broadcast chokepoint.
const NSEC_RE = /nsec1[0-9a-z]{20,}/i;

async function transmit(content, geo, displayName = name, { tag = "" } = {}) {
	if (NSEC_RE.test(content)) {
		appendSystem(t("system.nsec_blocked"));
		return;
	}
	// NIP-13: grind a nonce tag into the unsigned event (~0.1s at difficulty 12,
	// off-thread) before signing. Not the price of being seen - neither ios nor
	// android filters on it by default (see POW_DIFFICULTY in pow.js, which lists
	// what each actually does) - but it clears ios's 8-bit rate-limit bar and
	// reaches the android users who turned their filter on. Mining failure falls
	// back to an unmined send - spam defense never blocks a message.
	// "&"-code formatting: send the stripped plaintext as `content` (what native
	// bitchat renders) and carry the raw coded text in a glub/rich tag glub
	// prioritizes. Only when codes are actually present, so normal messages -
	// and bare ampersands like "fish & chips" - go out untouched with no tag.
	const rich = hasFormat(content) ? content : undefined;
	const plain = rich ? stripFormat(content) : content;
	// your line template rides along on your OWN sends only - ".bot" output posts
	// under a different display name and lays out its own multi-line replies, so
	// wrapping it in a personal template would just mangle it.
	const fmt = displayName === name ? getFormatTemplate() : "";
	const flair = displayName === name ? outgoingFlair() : "";
	// Which transport the room is on. The "%" decides it and nothing else does: the
	// same word is a different room on each, so the key is the only honest answer.
	const unsigned = isNamedChannel(geo)
		? buildNamedChatEvent({ content: plain, channel: namedNameOf(geo), name: displayName, pk: identity.pk, client: outgoingClient(), rich, fmt: fmt || undefined, flair: flair || undefined, build: BUILD })
		: buildChatEvent({ content: plain, geohash: geo, name: displayName, pk: identity.pk, client: outgoingClient(), teleport: outgoingTeleport(geo), rich, fmt: fmt || undefined, flair: flair || undefined, build: BUILD });
	const nonceTag = await mineNonceTag(unsigned, outgoingPow());
	if (nonceTag) {
		unsigned.tags.push(nonceTag);
		spamStats.mined++;
	}
	const event = signEvent(unsigned, identity.sk);
	seen.add(event.id);
	// track before rendering so renderEvent's pendingAck picks it up, then
	// broadcast + arm the confirm/rebroadcast timer.
	pending.set(event.id, { event, firstSentAt: Date.now(), attempts: 0, timer: null });
	renderEvent(event);
	attemptBroadcast(event.id);
	// ...and held in the outbox too, which survives a reload: what the echo loop above
	// does for this page load, that does for the next one (see restoreQueuedChat)
	outbox.enqueue(event, chatRelaysFor(geo), { sentNow: true, tag, ttlMs: CHAT_OUTBOX_TTL_MS });
	// sending returns you to the live bottom - but only when the message lands in
	// the view you're looking at (a background send, e.g. an upload finishing
	// after you hopped channels, shouldn't yank your scroll position).
	if (!focusedGeo || geo === focusedGeo) jumpToBottom();
	return event;
}

// Chat lines that a previous page load never got out: back on screen, marked as still
// sending, and back in the echo loop. The outbox has been re-sending them since this
// page loaded; this is what makes them VISIBLE again, so a message typed in a tunnel
// and followed by a reload is not silently missing from your own screen.
function restoreQueuedChat() {
	const me = String(identity.pk).toLowerCase();
	for (const ev of outbox.pending([CHAT_KIND, NAMED_KIND])) {
		if (String(ev.pubkey).toLowerCase() !== me || seen.has(ev.id)) continue; // another identity's
		if (parseWireReaction(ev.content)) continue; // a reaction: its pill comes from the reaction store
		seen.add(ev.id);
		pending.set(ev.id, { event: ev, firstSentAt: Date.now(), attempts: 0, timer: null });
		renderEvent(ev);
		attemptBroadcast(ev.id);
	}
}

// --- media upload -------------------------------------------------------------

// the "+" button shows wherever there's a destination to send to - a focused
// channel, a guild, or a DM thread; otherwise it's hidden and the feature
// effectively doesn't exist.
// The "+" menu and the recording bar are one element each, shared by both composers
// (the main one and the DM panel's) rather than duplicated. Both are positioned
// against their offset parent - the menu floats above its composer, the bar replaces
// it - so MOVING them is all it takes to re-anchor them, and there's only ever one
// menu open and one recording in flight to move.
function mountMediaUi(inDm, inLive = false) {
	// the menu floats above its row, so it goes INSIDE the nearest positioned box
	// (#composerWrap out here, the DM composer itself in there, the live composer in a
	// stream's room); the bar replaces its row, so it has to be a sibling of it either way.
	const menuHost = inLive ? liveChatForm : inDm ? dmInputbar : inputbar.parentNode;
	// A stream's room gets upload and saved media. Recording is left out: the record bar
	// takes over the composer it replaces, and only the feed and dm composers know how
	// to be taken over and given back.
	const voice = mediaMenu.querySelector('[data-media="voice"]');
	if (voice) {
		voice.hidden = inLive;
		if (voice.previousElementSibling?.matches("[data-media-sep]")) voice.previousElementSibling.hidden = inLive;
	}
	if (inLive) {
		if (mediaMenu.parentNode !== menuHost) menuHost.appendChild(mediaMenu);
		for (const el of mediaMenu.querySelectorAll('[data-media="games"], [data-media-sep="games"]')) el.hidden = true;
		return;
	}
	// each host declares its own anchor offsets in css, so there is nothing to
	// toggle on the menu when it moves
	const barAnchor = inDm ? dmInputbar : inputbar;
	if (mediaMenu.parentNode !== menuHost) menuHost.appendChild(mediaMenu);
	// the bar is left exactly where it is while a recording is on screen - moving it
	// then would strand the composer it replaced in a hidden state, since showRecordBar
	// restores whichever one the class says it took over.
	if (recordBar.hidden) {
		if (recordBar.parentNode !== barAnchor.parentNode) barAnchor.after(recordBar);
		recordBar.classList.toggle("inDm", inDm);
	}
	// Games come off the menu inside a DM.
	//
	// Still hidden here, though the reason it was added has gone: it was wordle, which
	// posted to the focused channel rather than the thread. The four boards left are
	// side channel objects that sideTarget routes into a DM thread happily - offering
	// them in DMs is a separate change, and an untested one.
	for (const el of mediaMenu.querySelectorAll('[data-media="games"], [data-media-sep="games"]')) el.hidden = inDm;
}

function inDmThread() {
	return !!(activeDmPubkey && dmGate.classList.contains("show"));
}
// Is an open thread where things sent now belong? On a phone it covers the room, so it
// always is. On a desktop the room is right beside it with a composer of its own, and
// guessing wrong would post something private in public - so it is the one last touched.
function dmHasTheFloor() {
	return inDmThread() && (!desk?.on || deskPlace === "dm");
}

// the "+" shows wherever you have a destination - a channel, a guild, or a DM
// thread. Each composer owns its own button; whichever is showing is the one that
// can be open.
//
// It used to require assist mode, because an upload meant POSTing to our own api.
// It doesn't any more: the upload host takes the file directly, authorized by a
// signature from the user's own key, so a client running purely off relays can
// upload exactly as well as one on assist. The gate outlived the reason for it.
function syncMediaBtn() {
	const dm = inDmThread();
	mediaBtn.hidden = (dm && !desk?.on) || !(focusedGeo || focusedGuild);
	dmMediaBtn.hidden = !dm;
	// don't leave the "+" menu orphaned when the button it belongs to goes away
	if (mediaBtn.hidden && dmMediaBtn.hidden) toggleMediaMenu(false);
}

// where a finished upload should land, captured at start time. A geohash channel
// can be posted to from anywhere, so it's remembered by name; a guild can only be
// posted to while you're still tuned to it, so it's remembered by frequency and
// re-checked on arrival.
function currentSendTarget() {
	// the DM panel OVERLAYS whatever channel or guild you were in - focusedGeo and
	// focusedGuild are both still set underneath it - so it has to be tested first or
	// an upload started from a DM would land in the room behind it.
	if (dmHasTheFloor()) return { dm: activeDmPubkey };
	// a stream's room, while its chat is what you are looking at: the live page sits over
	// the feed the same way, so it is tested before the channel underneath it too
	if (liveGate.classList.contains("show") && liveRoomAddress && liveTab === "chat" && (!desk?.on || deskPlace === "live")) return { live: liveRoomAddress };
	if (focusedGuild) return { guildFreq: focusedGuild.freq, name: focusedGuild.name };
	if (focusedGeo) return { geo: focusedGeo };
	return null;
}

// deliver a finished upload to the target it was begun in. A guild you've since
// left is a dead end on purpose: guildSend can only reach the tuned guild, and
// falling back to transmit() would publish it to the open network - so it's
// dropped with a notice rather than quietly redirected.
function deliverToTarget(target, content) {
	// unlike a guild, a DM needs no open panel to reach the right person - the pubkey
	// IS the destination - so an upload that finishes after you've closed the thread
	// still delivers correctly instead of being dropped.
	if (target && target.dm) {
		sendDmText(target.dm, content);
		return;
	}
	// a stream's room: sent as a line in it, the way the room's own composer sends one -
	// unless you have since left for another room, which is the guild's dead end again
	if (target && target.live) {
		if (liveRoomAddress !== target.live) {
			appendSystem(t("live.upload_left"));
			return;
		}
		const typed = liveChatInput.value;
		liveChatInput.value = content;
		sendLiveChat();
		// sent: whatever you had typed is put back. Not sent (the room's send gap, no
		// relay): the upload stays in the box beside it, to send yourself, not lost
		liveChatInput.value = liveChatInput.value === content ? (typed ? `${typed} ${content}` : content) : typed;
		return;
	}
	if (target && target.guildFreq) {
		if (focusedGuild && focusedGuild.freq === target.guildFreq) guildSend(content);
		else appendSystem(t("guild.upload_left", { name: clipText(target.name, 16) }));
		return;
	}
	if (target && target.geo) {
		transmit(content, target.geo);
		return;
	}
	// a newline joins on its own line - gluing a saved drawing onto the end of a
	// half-typed sentence with a space would undo the shape we just preserved
	const joiner = /\n/.test(content) || /\n/.test(chatInput.value) ? "\n" : " ";
	chatInput.value = chatInput.value ? `${chatInput.value}${joiner}${content}` : content;
	autoGrowComposer(chatInput);
	chatInput.focus();
}

// "upload failed" was all anyone ever got, whatever had actually happened - a file
// type the host will not take, a quota, an expired minute on the signed header, or
// the wifi. The host says which, so pass it on: the reason goes in the visible
// message and the whole error goes to the console.
//
// `key` is the plain string to fall back to when there is nothing to add - the two
// families of upload ui word it differently ("upload failed" vs "upload failed - try
// again"), and neither should be replaced by a reason-shaped version of the other.
function uploadFailText(key, err) {
	const reason = uploadReason(err);
	return reason ? t(`${key}_reason`, { reason }) : t(key);
}

// Upload a media blob and drop the resulting "[marker] {url}" into chat. Shared
// by image uploads and voice notes. `target` is bound by the caller at start
// time, so the result lands where it was begun even if the user has since moved;
// a start from the global view (no target) drops the marker into the composer so
// the user can aim it at a #channel.
//
// This used to POST to our own /api/media, which hosted the file for 24h on our
// origin. That endpoint is closed (see the note above it in api/index.mjs) and
// everything now goes to the upload host, the same host guild photos and location
// notes have always used. Two consequences worth knowing rather than
// rediscovering: a chat image is permanent now instead of expiring overnight, and
// the upload is authorized by a signature from the user's own key, so it is
// attributable to them at the host rather than anonymous at ours.
async function uploadAndQueue(blob, marker, target, original) {
	const { url } = await uploadToBlossom(namedUploadFile(blob, original), identity);
	deliverToTarget(target, `${marker} ${url}`);
}

// Guild images took this path before chat did, for a reason that still holds: a
// guild keeps its history, so a photo that outlived the conversation by an
// afternoon was no use. It is now what everything does.
async function uploadImageForGuild(blob, original, target) {
	const { url } = await uploadToBlossom(namedUploadFile(blob, original), identity);
	deliverToTarget(target, `[image] ${url}`);
}

async function uploadMedia(file) {
	// bind the destination NOW (see uploadAndQueue). Uploads are fire-and-forget -
	// several can run concurrently, the button never blocks.
	const target = currentSendTarget();
	// Everything lands on the upload host now, so this is no longer a question of which
	// host will take it - both numbers are under the one ceiling that applies. It is
	// kept as a policy split: a guild photo is a deliberate thing posted to a room
	// that keeps its history, and a chat image is a casual one, so chat stays on the
	// tighter cap it has always had rather than being quietly loosened by a change
	// that was about where uploads go.
	const toGuild = !!(target && target.guildFreq);
	const maxMb = toGuild ? UPLOAD_MAX_MB : MEDIA_MAX_MB;
	if (file.size > maxMb * 1024 * 1024) {
		appendSystem(t("system.upload_too_large", { max: maxMb }));
		return;
	}
	try {
		const blob = await cleanEncodeImage(file);
		// the re-encode can still exceed the host cap (a big lossless png that even the
		// jpeg fallback couldn't shrink enough) - catch it here with a clear message
		// instead of a mystery server rejection.
		if (blob.size > maxMb * 1024 * 1024) {
			console.warn(`[media] encoded image ${(blob.size / 1048576).toFixed(1)}mb exceeds ${maxMb}mb cap`);
			appendSystem(t("system.upload_too_large", { max: maxMb }));
			return;
		}
		// both are the same upload now; the guild one only differs in fixing the
		// marker to "[image]" rather than taking it from the caller
		if (toGuild) await uploadImageForGuild(blob, file, target);
		else await uploadAndQueue(blob, "[image]", target, file); // native bitchat's image marker
	} catch (err) {
		console.error("[media] image upload failed:", err);
		// a payload-too-large reads clearer as the size message than as the host's
		// wording for it
		appendSystem(err && err.status === 413 ? t("system.upload_too_large", { max: maxMb }) : uploadFailText("system.upload_failed", err));
	}
}

// Video.
//
// Two things make this NOT the photo path with a different accept=.
//
// It cannot be cleaned, HERE OR AT THE HOST, and both halves of that were checked
// rather than assumed.
//
// A photo goes through cleanEncodeImage, which decodes it and re-encodes it through a
// canvas - the metadata, GPS included, does not survive, because nothing carries it
// across. There is no equivalent for video that does not mean shipping a transcoder,
// so what leaves the browser is the file as the camera wrote it.
//
// And nothing cleans it afterwards. The upload host (Blossom, see blossom.js) stores
// exactly the bytes it is given - that is the point of a content-addressed host - so
// a video's container metadata survives the whole trip. Photos are only clean
// because WE clean them. That is a real difference in what you are handing out, and
// the notice says so rather than letting the two look identical.
//
// And it goes out under the "[image]" marker, which is a lie of convenience: native
// bitchat only knows [image] and [voice], and of those two a video reads far closer
// to a picture than to a voice note - a client that only understands the marker
// shows something the right shape. Glub's own renderer never consults it (see
// extractVideoUrls), so here the url is what decides, and a video plays as a video.
const VIDEO_MAX_MB = UPLOAD_MAX_MB;

async function uploadVideo(file) {
	const target = currentSendTarget();
	if (file.size > VIDEO_MAX_MB * 1024 * 1024) {
		appendSystem(t("system.upload_too_large", { max: VIDEO_MAX_MB }));
		return;
	}
	appendSystem(t("system.video_metadata"), SYSTEM_TTL_LONG_MS);
	try {
		await uploadAndQueue(file, "[image]", target, file);
	} catch (err) {
		console.error("[media] video upload failed:", err);
		appendSystem(err && err.status === 413 ? t("system.upload_too_large", { max: VIDEO_MAX_MB }) : uploadFailText("system.upload_failed", err));
	}
}

async function uploadAudio(file) {
	const target = currentSendTarget();
	file = asAudioFile(file);
	// the accept= attribute is a suggestion to the picker, not a guarantee - a file
	// dragged in or chosen through "all files" arrives here whatever it is
	if (!String(file.type || "").startsWith("audio/")) {
		appendSystem(t("system.audio_not_audio"));
		return;
	}
	if (file.size > UPLOAD_MAX_MB * 1024 * 1024) {
		appendSystem(t("system.upload_too_large", { max: UPLOAD_MAX_MB }));
		return;
	}
	appendSystem(t("system.audio_metadata"), SYSTEM_TTL_LONG_MS);
	try {
		await uploadAndQueue(file, "[voice]", target, file);
	} catch (err) {
		console.error("[media] audio upload failed:", err);
		appendSystem(err && err.status === 413 ? t("system.upload_too_large", { max: UPLOAD_MAX_MB }) : uploadFailText("system.upload_failed", err));
	}
}

// --- /live: NIP-53 live streams ---------------------------------------------------
//
// A whole surface of its own, reached by a command and by nothing else, because a live
// stream has nothing to do with a geohash channel. See nostr/live.js for what kind
// 30311 is and why "is it live" is a question about freshness rather than about bytes.
//
// TWO VIEWS, ONE PANEL. The list, and one stream opened. The detail replaces the list
// rather than covering it, so going back is one place to go back to.
const LIVE_SUB = "glub-live";
const LIVE_FETCH = 200; // per relay; a few hundred streams exist on the whole network
const LIVE_REFRESH_MS = 45_000; // hosts republish constantly; so do we, while open
const LIVE_TUNED_REFRESH_MS = 60_000; // ...and for the one playing in the background, less often

let liveOpen = false;
let liveStore = createLiveStore();
let liveBusy = false;
let liveTimer = null;
let liveOpened = null; // the address being watched, or null for the list
let liveBorrowedSockets = false;
// which list ("raw" or "curated") the last FINISHED search was for, or null. Until the
// one being shown has been asked for, an empty list means "not heard back yet", not
// "nobody is streaming", and says so.
let liveSearched = null;
let liveRedialAt = 0; // when silent relays were last dialled again, ms

function liveModeKey() {
	return liveRaw() ? "raw" : "curated";
}

function liveAssist() {
	return liveOpen && liveSource === "assist";
}

// Ask every socket we hold for kind 30311 and collect until they have all answered or
// refused. `onGot` runs as streams come in, so the page need not wait for the slowest.
//
// A plain fetch rather than a standing subscription: these are replaceable events that
// hosts update every few seconds, so a live sub would be a firehose of the same dozen
// streams rewriting themselves. Re-asked on a timer instead - see LIVE_REFRESH_MS.
function fetchLive(filters, { subId = `${LIVE_SUB}-q`, onGot } = {}) {
	return new Promise((resolve) => {
		let settled = false;
		let asked = 0;
		const done = new Set(); // relays that have answered or refused
		let got = 0;
		let timer = null; // declared before finish, which runs at once when nothing was asked
		let silence = null;
		const finish = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			pool.closeSub(subId);
			clearTimeout(silence);
			resolve({ asked, got, heard: done.size > 0 || got > 0 });
		};
		const heard = (url) => {
			done.add(url);
			if (asked && done.size >= asked) finish();
		};
		asked = pool.openSub(
			subId,
			filters,
			(ev, url) => {
				if (!liveStore.add(ev, url)) return;
				got++;
				onGot?.();
			},
			heard,
			heard,
		);
		if (!asked) return finish();
		// relays that never answer must not hold this open forever
		timer = setTimeout(finish, 6000);
		// Not a word from most of them: those connections are dead and do not know it, as when
		// a phone puts the app to sleep. Dial again; each is asked as it opens. Not over and
		// over, though: on a slow line it is the answers that are late.
		const at = Date.now();
		silence = setTimeout(() => {
			if (done.size >= asked / 2 || at - liveRedialAt < 20_000) return;
			liveRedialAt = at;
			pool.redialSilent(at);
			clearTimeout(timer);
			timer = setTimeout(finish, 6000);
		}, 2500);
	});
}

// The same question to the few big relays most streams are announced on, over connections
// of their own (shared with the feeds). The sockets above are chosen for a place, and with
// none of them working this page found nothing at all beside a feed that was fine.
async function fetchLiveWide(filters) {
	let got = 0;
	const relays = STREAM_RELAYS.filter((u) => !isRelayBlocked(u));
	const { answered } = await collect(relays, filters, {
		prefix: LIVE_SUB,
		patient: true,
		onEvent(ev, url) {
			if (!liveStore.add(ev, url)) return false;
			got++;
			renderLiveSoon();
			return true;
		},
	});
	return { asked: answered, got, heard: answered > 0 };
}

// both, as one answer
async function askLive(filters, near) {
	const all = await Promise.all([near, fetchLiveWide(filters)]);
	return { asked: all[0].asked + all[1].asked, got: all[0].got + all[1].got, heard: all.some((a) => a.heard) };
}

// The curated list's streams asked for BY NAME, as host (the event's author) and as a
// p-tagged participant (streaming services publish under their own key and name the real
// host in a p tag): for one too quiet to be among a relay's newest. Up to a thousand keys,
// so it goes in small pieces, one after another, behind the page and once per visit. As one
// question with the plain ask it was over many relays' limits, and they refused the lot.
let liveNamed = false;
async function fetchLiveNamed(curated) {
	if (liveNamed || !curated?.length) return;
	liveNamed = true;
	for (const chunk of chunkAuthors(curated)) {
		if (!liveOpen || liveRaw()) return void (liveNamed = false);
		const filters = [
			{ kinds: [LIVE_KIND], authors: chunk, limit: LIVE_FETCH },
			{ kinds: [LIVE_KIND], "#p": chunk, limit: LIVE_FETCH },
		];
		await askLive(filters, fetchLive(filters, { subId: `${LIVE_SUB}-named`, onGot: renderLiveSoon }));
	}
	if (liveOpen && !liveBusy && !liveRetry.pending) setLiveCount(); // it may have found more
}

// the list, redrawn shortly after streams arrive rather than once for each
let liveRenderTimer = null;
function renderLiveSoon() {
	liveRenderTimer ||= setTimeout(() => {
		liveRenderTimer = null;
		if (liveOpen && !liveOpened) renderLive();
	}, 250);
}

// An empty answer is retried quickly (2s, 4s, 8s, 15s, 30s - see retry.js) rather than
// left for the next LIVE_REFRESH_MS tick: opened straight after launch, the first ask
// usually goes out before a single relay is connected.
const liveRetry = createRetry(() => refreshLive({ quiet: true }));
const LIVE_RELAY_WAIT_MS = 5000; // how long an ask waits for a first socket to open
const LIVE_CURATION_MS = 8000; // the curated list must not hold the page up for ever

async function refreshLive({ quiet = false } = {}) {
	if (!liveOpen || liveBusy) return;
	liveBusy = true;
	if (!quiet) setLiveStatus(t("live.looking"));
	const mode = liveModeKey();
	let again = false;
	let answered = false;
	try {
		const newest = [{ kinds: [LIVE_KIND], limit: LIVE_FETCH }];
		// nothing connected yet (just launched, or assist mode's borrowed sockets still
		// opening): wait a moment for one rather than ask nobody
		const near = waitFor(() => pool.connectedCount > 0 || !liveOpen, { timeoutMs: LIVE_RELAY_WAIT_MS })
			.then(() => liveOpen ? fetchLive(newest, { onGot: renderLiveSoon }) : { asked: 0, got: 0, heard: false });
		// Both at once: the newest streams, and whose of them to show. Bounded, as a
		// curator's follow list that never arrives used to hold up every later refresh.
		const curation = liveCuration();
		curation.then(renderLiveSoon, () => {});
		const [{ asked, got, heard }, curated] = await Promise.all([
			askLive(newest, near),
			withTimeout(curation, LIVE_CURATION_MS, null),
		]);
		if (!liveOpen) return;
		// without the list there is nothing to say about who on it is streaming
		// (nor when no relay answered at all)
		const known = heard && (mode === "raw" || (!!liveCuratedSet && (liveListKnown || liveShown().length > 0)));
		if (known) liveSearched = mode;
		// switched between curated and unfiltered while this was out: that list hasn't
		// been asked for yet, so ask now rather than call it empty
		again = liveModeKey() !== mode;
		renderLive();
		if (again) return;
		answered = known && asked > 0 && (got > 0 || liveStore.list().length > 0);
		if (mode === "curated") fetchLiveNamed(curated).catch(() => (liveNamed = false));
		liveAskedOf = asked;
		if (!answered) liveRetry.after(false);
		// while a quick retry is booked this is not the last word: "looking", not "none"
		if (!answered && liveRetry.pending) setLiveStatus(t("live.looking"));
		else setLiveCount();
	} finally {
		liveBusy = false;
		if (answered) liveRetry.after(true);
		if (again) refreshLive();
	}
}

let liveAskedOf = 0; // relays the last finished ask went to
function setLiveCount() {
	const n = liveShown().filter((s) => s.state === "live").length;
	setLiveStatus(liveAskedOf ? t("live.found", { n, count: liveAskedOf }) : t("live.no_relays"));
}

function setLiveStatus(text) {
	liveStatus.textContent = text || "";
}

// how long it has been on, said the way a person would
function liveAgo(secs) {
	if (secs <= 0) return "";
	const h = Math.floor(secs / 3600);
	const m = Math.floor((secs % 3600) / 60);
	if (h) return t("live.for_hm", { h, m });
	if (m) return t("live.for_m", { m });
	return t("live.for_new");
}

function liveHostName(pubkey) {
	const name = displayNameForPubkey(pubkey);
	return name || `${pubkey.slice(0, 8)}...`;
}

// --- the list -----------------------------------------------------------------------

// --- curated or every stream ---------------------------------------------------------
//
// The explore feed's list, applied to streams: shown when somebody on it is the host -
// the event's author, or a participant the event names as host or speaker (a streaming
// service publishes under its own key and puts the real host in a p tag). Curated is
// the default; the stored choice is only ever "raw" or nothing.
const STORAGE_LIVE_RAW = "glub_live_raw";
let liveCuratedSet = null; // Set of pubkeys, once the list is known
let liveListKnown = false; // the hand-picked part of it did arrive

function liveRaw() {
	try {
		return localStorage.getItem(STORAGE_LIVE_RAW) === "true";
	} catch {
		return false;
	}
}

function setLiveRaw(on) {
	try {
		if (on) localStorage.setItem(STORAGE_LIVE_RAW, "true");
		else localStorage.removeItem(STORAGE_LIVE_RAW);
	} catch {}
}

async function liveCuration() {
	if (liveRaw()) return null;
	// you, too: you cannot follow yourself, and your own stream missing from the curated
	// list is the one absence nobody would understand
	const me = identity?.pk ? identity.pk.toLowerCase() : "";
	// Your follows can take seconds to be read the first time. Until then the page goes by
	// what is already here: yours if known, and the hand-picked list.
	if (!liveCuratedSet) {
		loadCuratedAuthors().then((picked) => {
			if (liveCuratedSet || !picked?.length) return;
			liveCuratedSet = new Set([me, ...CURATED_ALWAYS, ...FOLLOW.follows(contactTags), ...picked].filter((pk) => pk && !isBlocked(pk)));
			renderLiveSoon();
		}, () => {});
	}
	const [keys, picked] = await Promise.all([curatedSet(), loadCuratedAuthors()]);
	liveListKnown = !!picked?.length;
	if (me && !keys.includes(me)) keys.unshift(me);
	liveCuratedSet = new Set(keys);
	return keys;
}

function liveCurated(s) {
	if (!liveCuratedSet) return false;
	if (liveCuratedSet.has(s.host)) return true;
	return s.participants.some((pp) => /host|speaker/i.test(pp.role) && liveCuratedSet.has(pp.pubkey));
}

// what the list shows under the current mode
function liveShown() {
	// never anything that says it is adult, in either mode - see isNsfwStream. The
	// host's and presenter's profile names count too, once they are known.
	const all = liveStore.list().filter((s) => !isNsfwStream(s, [profileCache.get(s.host)?.name, profileCache.get(s.presenter)?.name]));
	return liveRaw() ? all : all.filter(liveCurated);
}

function syncLiveMode() {
	const raw = liveRaw();
	liveMode.textContent = t(raw ? "live.mode_raw" : "live.mode_curated");
	liveMode.classList.toggle("danger", raw);
	liveMode.setAttribute("aria-pressed", raw ? "true" : "false");
	liveMode.title = t(raw ? "live.mode_raw_hint" : "live.mode_curated_hint");
}

liveMode.addEventListener("click", () => {
	setLiveRaw(!liveRaw());
	syncLiveMode();
	renderLive(); // what is already held, re-filtered at once...
	refreshLive(); // ...and the list's own streams asked for by name
});

function renderLive() {
	liveMode.hidden = !!liveOpened;
	if (liveOpened) return renderLiveDetail();
	liveDetail.hidden = true;
	liveList.hidden = false;
	const all = liveShown();
	if (!all.length) {
		const key = liveSearched !== liveModeKey() ? "live.empty_pending" : liveRaw() ? "live.empty" : "live.empty_curated";
		liveList.innerHTML = `<div class="liveEmpty">${escapeHtml(t(key))}</div>`;
		return;
	}
	liveList.innerHTML = all.map((s) => {
		try {
			return liveCardHtml(s);
		} catch (err) { // one odd stream must not take the page with it
			console.error("[live] could not draw", s.address, err);
			return "";
		}
	}).join("");
	fetchLiveNames(all);
}

// Names for the cards: one profile lookup per presenter not yet known, asked once
// each, and one re-render when they have come back - "anon" on every card was the
// list's most common word.
const liveNamesAsked = new Set();
function fetchLiveNames(list) {
	if (!profilesActive()) return; // not marked asked, so turning profiles on still fills them
	const want = list
		.map((s) => s.presenter)
		.filter((pk) => pk && !profileCache.has(pk) && !liveNamesAsked.has(pk))
		.slice(0, 30);
	if (!want.length) return;
	for (const pk of want) liveNamesAsked.add(pk);
	Promise.allSettled(want.map((pk) => fetchProfile(pk))).then(() => {
		if (liveOpen && !liveOpened) renderLive();
	});
}

function liveCardHtml(s) {
	const on = s.state === "live";
	// The thumbnail is somebody else's url on somebody else's host. It is loaded
	// lazily and given no referrer - a preview image should not tell a stranger's
	// server which page you are on - and a broken one collapses to the placeholder
	// rather than leaving a torn icon in the row.
	//
	// Blurred until checked, like any picture from a stranger. The stranger is whoever
	// SIGNED the stream (s.host): the person it names as its presenter is only a claim.
	const face = faceAttrs(s.host, s.image);
	const thumb = s.image
		? `<img class="liveThumb${face.cls}"${face.attr} src="${escapeHtml(s.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
		: "";
	const tags = s.hashtags.length
		? `<span class="liveTags">${s.hashtags.map((x) => escapeHtml("#" + x)).join(" ")}</span>`
		: "";
	const viewers = s.viewers > 0 ? `<span class="liveViewers">${escapeHtml(t("live.viewers", { n: s.viewers }))}</span>` : "";
	const ago = on ? liveAgo(liveRunFor(s)) : "";
	const tuned = !!liveTuned && liveTuned.address === s.address;
	return `<button type="button" class="liveCard${tuned ? " tuned" : ""}" data-live="${escapeHtml(s.address)}">
		<span class="liveThumbBox">${thumb}<span class="liveDot ${escapeHtml(s.state)}"></span></span>
		<span class="liveCardBody">
			<span class="liveCardTitle">${escapeHtml(s.title || t("live.untitled"))}</span>
			<span class="liveCardWho">${escapeHtml(liveHostName(s.presenter))}</span>
			<span class="liveCardFoot">
				<span class="liveState ${escapeHtml(s.state)}">${escapeHtml(t("live.state_" + s.state))}</span>
				${tuned ? `<span class="liveTunedMark">${escapeHtml(t("live.playing"))}</span>` : ""}${viewers}${ago ? `<span class="liveFor">${escapeHtml(ago)}</span>` : ""}
			</span>
			${tags}
		</span>
	</button>`;
}

// --- one stream ---------------------------------------------------------------------
//
// TWO THINGS THAT USED TO BE ONE: the stream you are LOOKING AT (liveOpened) and the
// stream you are LISTENING TO (liveTuned). They were the same while the only way to
// hear a stream was to have its page open. Now the player outlives the page - close
// /live and it keeps playing, with the banner at the top of the app as the way back -
// so you can be listening to one stream while reading about another, or while reading
// nothing at all. Every rule below falls out of keeping those two apart:
//
//   a stream's page shows the browser's own player for it, as it always did. Pressing
//   ITS play is what makes it the stream you are listening to - and only then is
//   whatever was playing before stopped.
//   going back to the list, or closing the panel, touches only what is on screen.
//   stop is the ONLY thing that ends playback - on the page, and on the banner.
//
// Two <video>s can therefore exist at once: the tuned one in #livePlayerBox (hidden
// while you look at another stream, still playing) and the one on screen in
// #livePreview. Each carries its own hls instance as `_hls`, so tearing one down can
// never reach into the other.
let liveTuned = null; // the stream in the player - a snapshot, so it survives the store evicting it
let liveTunedTimer = null;
let liveTab = "info";

// The stream as best we know it: the store's copy is the freshest, the tuned
// snapshot is the fallback when it has aged out of the store.
function liveStream(address) {
	if (!address) return null;
	return liveStore.get(address) || (liveTuned && liveTuned.address === address ? liveTuned : null);
}

function liveUrlFor(s, state = liveState(s)) {
	return state === "ended" || state === "planned" ? s.recording || s.streaming : s.streaming;
}

// the tuned player
function liveVideo() {
	return livePlayerBox.querySelector("video");
}

const LIVE_PEOPLE = 12; // how many of a stream's people its page names

function openLiveStream(address) {
	liveOpened = address;
	liveTab = "info"; // a stream opens on what it is; the chat is one tap away
	renderLive();
	openLiveRoom(address);
	// the host has a kind-0 somewhere more often than not, and "anon" over a stream
	// with a name on every other client is a small wrongness worth one lookup
	const s = liveStream(address);
	// (...and the people on it with them, as many as the page lists)
	if (!s) return;
	for (const pk of new Set([s.presenter, ...s.participants.slice(0, LIVE_PEOPLE).map((pp) => pp.pubkey)])) {
		if (profileCache.has(pk)) continue;
		fetchProfile(pk).then(() => {
			if (liveOpen && liveOpened === address) renderLive();
			syncLiveBanner();
		});
	}
}

// back to the list. Playback is not this function's business - see the note above.
function closeLiveStream() {
	liveOpened = null;
	closeLiveRoom();
	clearLivePreview();
	renderLive();
}

// Tear one player down. A <video> left in the dom with an hls source attached keeps
// pulling segments - a stream you stopped is not a stream you should still be
// downloading.
function destroyLiveVideo(v) {
	if (!v) return;
	if (v._hls) {
		try {
			v._hls.destroy();
		} catch {}
		v._hls = null;
	}
	try {
		v.pause();
		v.removeAttribute("src");
		v.load();
	} catch {}
	v.remove();
	// a removed player's "pause" lands after it has left the page, where the listener
	// cannot place it: look again once it is gone, so the picture check resumes
	setTimeout(syncScanForStream, 0);
}

function stopLivePlayer() {
	destroyLiveVideo(liveVideo());
	livePlayerBox.innerHTML = "";
	livePlayerBox.hidden = true;
}

// a tap on a blurred still opens it, here and in the list
livePreview.addEventListener("click", (e) => {
	const url = e.target.closest(".faceBox")?.getAttribute("data-scan-url");
	if (!url) return;
	revealedImages.add(faceKey(url));
	refreshFaces();
});

function clearLivePreview() {
	destroyLiveVideo(livePreview.querySelector("video"));
	livePreview.innerHTML = "";
	delete livePreview.dataset.address;
}

// `video` started playing on the page for `s`: it becomes THE player. Moved, not
// rebuilt - it is already playing, and a move within the document does not pause it -
// and whatever was playing before goes.
function tuneLive(s, video) {
	if (!s || !video || liveVideo() === video) return;
	stopLivePlayer();
	liveTuned = s;
	livePlayerBox.appendChild(video);
	delete livePreview.dataset.address;
	// the banner says whether it is actually playing, so it follows the element
	// rather than what we last asked it to do
	for (const type of ["play", "pause", "playing", "ended", "error"]) video.addEventListener(type, syncLiveBanner);
	setLiveMediaSession(s);
	clearInterval(liveTunedTimer);
	liveTunedTimer = setInterval(refreshTunedLive, LIVE_TUNED_REFRESH_MS);
	if (liveOpen) renderLive();
	syncLiveBanner();
}

// stop - the real exit. Nothing else ends playback.
function stopLive() {
	stopLivePlayer();
	liveTuned = null;
	clearInterval(liveTunedTimer);
	liveTunedTimer = null;
	setLiveMediaSession(null);
	if (liveOpen) renderLive();
	syncLiveBanner();
}

// Listening in the background, at the cheapest quality the stream offers.
//
// The picture is not on screen, but on an hls stream the audio rides in the same
// segments as the video, so "audio only" cannot mean skipping the video - it can mean
// the smallest one. hls.js orders its levels by bitrate, so level 0 is the lightest;
// the cap is lifted again the moment the page is back. Safari's native player has no
// such control and simply carries on.
function setLiveBackground(bg) {
	const hls = liveVideo()?._hls;
	if (!hls) return;
	try {
		hls.autoLevelCapping = bg ? 0 : -1;
		if (bg) hls.nextLoadLevel = 0;
	} catch {}
}

// The lock screen and the keyboard's media keys. Where the browser has a media session,
// a stream playing in the background is exactly what it is for.
function setLiveMediaSession(s) {
	const ms = navigator.mediaSession;
	if (!ms) return;
	try {
		ms.metadata = s && typeof MediaMetadata === "function"
			? new MediaMetadata({
				title: s.title || t("live.untitled"),
				artist: liveHostName(s.presenter),
				album: "glub.chat",
				artwork: s.image && !faceHidden(s.host, s.image) ? [{ src: s.image }] : [],
			})
			: null;
		ms.setActionHandler("play", s ? () => liveVideo()?.play().catch(() => {}) : null);
		ms.setActionHandler("pause", s ? () => liveVideo()?.pause() : null);
		ms.setActionHandler("stop", s ? () => stopLive() : null);
	} catch {} // a browser with half a media session: the in-page controls still work
}

// While the panel is shut, the tuned stream's announcement is re-read on its own - the
// list's refresh only runs while the list is open, and the banner should notice a
// stream ending or its title changing without anybody going to look.
function refreshTunedLive() {
	if (!liveTuned || liveOpen) return;
	const s = liveTuned;
	const subId = `${LIVE_SUB}-tuned`;
	const asked = pool.openSub(subId, [{ kinds: [LIVE_KIND], authors: [s.host], "#d": [s.d] }], (ev, url) => {
		if (liveStore.add(ev, url) && liveTuned && liveTuned.address === s.address) {
			liveTuned = liveStore.get(s.address);
			syncLiveBanner();
		}
	});
	// no EOSE bookkeeping: one address, one answer, and the next tick asks again
	setTimeout(() => pool.closeSub(subId), asked ? 6000 : 0);
}

function renderLiveDetail() {
	const s = liveStream(liveOpened);
	if (!s) return closeLiveStream(); // it fell out of the store while we were looking
	liveList.hidden = true;
	liveDetail.hidden = false;
	if (liveTuned && liveTuned.address === s.address) liveTuned = s; // keep the snapshot fresh
	const state = liveState(s);

	const rows = [];
	// The title, the description and the address all open the signed event they come from
	const json = s.raw ? ` data-live-json title="${escapeHtml(t("actions.json_title"))}"` : "";
	if (s.summary) rows.push(`<p class="liveSummary"${json}>${escapeHtml(s.summary)}</p>`);
	// a name is a door to the person: the host's here, everybody else's below
	rows.push(`<div class="liveRow"><span>${escapeHtml(t("live.host"))}</span><b><button type="button" class="liveHostBtn" data-live-host="${escapeHtml(s.presenter)}">${escapeHtml(liveHostName(s.presenter))}</button></b></div>`);
	rows.push(`<div class="liveRow"><span>${escapeHtml(t("live.status"))}</span><b class="liveState ${escapeHtml(state)}">${escapeHtml(t("live.state_" + state))}</b></div>`);
	if (state === "live") {
		const ago = liveAgo(liveRunFor(s));
		if (ago) rows.push(`<div class="liveRow"><span>${escapeHtml(t("live.running"))}</span><b>${escapeHtml(ago)}</b></div>`);
	}
	if (s.viewers > 0) rows.push(`<div class="liveRow"><span>${escapeHtml(t("live.watching"))}</span><b>${s.viewers}</b></div>`);
	if (state === "stale") rows.push(`<div class="liveNote">${escapeHtml(t("live.stale_note", { mins: Math.round(LIVE_STALE_SEC / 60) }))}</div>`);

	// the people on it. "invited" is the NIP's own word for a participant the host
	// listed without a proof from them - see the note in live.js about why we say that
	// rather than calling the others confirmed.
	if (s.participants.length) {
		const who = s.participants
			.slice(0, LIVE_PEOPLE)
			.map((pp) => `<span class="livePerson"><button type="button" class="liveHostBtn" data-live-host="${escapeHtml(pp.pubkey)}">${escapeHtml(liveHostName(pp.pubkey))}</button>${pp.role ? `<i>${escapeHtml(pp.role)}</i>` : ""}${pp.vouched ? "" : `<em>${escapeHtml(t("live.invited"))}</em>`}</span>`)
			.join("");
		rows.push(`<div class="livePeople">${who}</div>`);
	}
	if (s.hashtags.length) rows.push(`<div class="liveTags">${s.hashtags.map((x) => escapeHtml("#" + x)).join(" ")}</div>`);
	// Where it came from, and the address it lives at - the same instinct as the relay
	// label on a chat message: a thing you are being shown should say where it is from.
	rows.push(`<div class="liveRow liveFrom"><span>${escapeHtml(t("live.address"))}</span>${s.raw ? `<button type="button" class="liveHostBtn"${json}><code>${escapeHtml(s.address)}</code></button>` : `<code>${escapeHtml(s.address)}</code>`}</div>`);

	liveMeta.innerHTML = `<h3 class="liveDetailTitle"${json}>${escapeHtml(s.title || t("live.untitled"))}</h3>${rows.join("")}`;
	mountLiveStage(s, state);
	syncLiveTabs();
}

// The stage: the browser's own player when there is something playable, the poster
// when there is not, and always the link out - because the player is the part most
// likely to fail and a reader should never be left with no way to reach the stream.
//
// Never REBUILT on a refresh, only shown or hidden: the list re-renders this view every
// 45 seconds, and rebuilding the player there used to restart it every 45 seconds.
function mountLiveStage(s, state) {
	const tuned = !!liveTuned && liveTuned.address === s.address;
	const url = liveUrlFor(s, state);
	livePlayerBox.hidden = !tuned;
	if (tuned) {
		clearLivePreview();
	} else if (livePreview.dataset.address !== s.address) {
		clearLivePreview();
		livePreview.dataset.address = s.address;
		const held = faceHidden(s.host, s.image); // a stranger's still, not passed by the check yet
		if (!url) {
			livePreview.innerHTML = s.image
				? `<div class="livePosterBox${held ? " faceBox" : ""}"${held ? ` data-scan-url="${escapeHtml(s.image)}"` : ""}>` +
					`<img class="liveposter${held ? " faceCensored" : ""}" src="${escapeHtml(s.image)}" alt="" referrerpolicy="no-referrer">` +
					(held ? `<div class="mediaCensorOverlay">${escapeHtml(scanOverlayText(s.image))}</div>` : "") +
					`</div>`
				: `<div class="liveEmpty">${escapeHtml(t("live.no_stream"))}</div>`;
		} else {
			livePreview.innerHTML = `<video class="livePlayer" controls playsinline ${s.image ? `${held ? "data-held-poster" : "poster"}="${escapeHtml(s.image)}"` : ""}></video>`;
			if (held) requestScan(s.image); // a player cannot blur its still, so it waits without one
			const video = livePreview.querySelector("video");
			// pressing the browser's play is the whole "tune in"
			video.addEventListener("play", () => tuneLive(liveStream(s.address) || s, video), { once: true });
			attachLiveSource(video, url);
		}
	}
	const links = [];
	if (url) links.push(`<a class="liveOpen" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(t("live.open_external"))}</a>`);
	if (tuned) links.push(`<button type="button" class="liveStop" data-live-stop>${escapeHtml(t("live.stop"))}</button>`);
	liveLinks.innerHTML = links.join("");
}

// --- chat -------------------------------------------------------------------------
//
// Kind 1311, one room per stream, open while that stream's page is on screen. See
// nostr/livechat.js for where the messages come from and why a room dials relays of
// its own. What is here is the pane.
//
// The LINES are the feed's (see liveChatEntry), and so is the popup a line opens - the
// same buttons, minus the bitchat-flavoured ones (hug, slap, save) that mean nothing in
// somebody else's room. Reactions ride glub's side channel, addressed to the room by
// its "a" tag instead of a geohash (see sendSide), so glub readers of the same stream
// see each other's; other nostr clients see the chat and none of that.
const LIVE_CHAT_KEEP = 300;
let liveReply = null; // { id, pubkey, name, quoted } while the composer is armed to reply
const LIVE_CHAT_SEND_GAP_MS = 1000;

let liveRoom = null;
let liveRoomRelays = []; // the stream's own relays, for re-sending our reactions there
let liveRoomAddress = null;
// uploads in flight to a stream's room - their notices go to the room (see appendSystem).
// liveUploads itself is declared near the top: appendSystem reads it, and a notice
// posted during startup ran before this line and threw on the temporal dead zone.
function trackLiveUpload(run) {
	if (!currentSendTarget()?.live || !run || typeof run.finally !== "function") return;
	liveUploads++;
	run.finally(() => liveUploads--);
}
let liveChatMsgs = []; // oldest first
let liveChatSettled = false; // has the room had long enough to say "nobody has spoken"
let liveChatSettleTimer = null;
let liveChatPaint = 0; // pending animation frame
let liveChatStick = true; // was the reader at the bottom when the last batch landed
let liveChatLastSend = 0;
const liveChatAsked = new Set(); // pubkeys whose profile we have asked for this room

function openLiveRoom(address) {
	if (liveRoom && liveRoomAddress === address) return;
	closeLiveRoom();
	const s = liveStream(address);
	liveRoomAddress = address;
	liveChatMsgs = [];
	liveChatSettled = false;
	liveChatStick = true;
	liveChatAsked.clear();
	liveChatInput.value = "";
	cancelLiveReply();
	const relays = [...(s?.relays || [])];
	if (s?.relay) relays.push(s.relay);
	liveRoomRelays = relays.filter((u) => !isRelayBlocked(u));
	liveRoom = createLiveRoom({
		address,
		relays,
		pool,
		verify: verifyEvent,
		isRelayBlocked,
		onMessage: onLiveChat,
		onSide: onLiveSide,
	});
	renderLiveChat();
	clearTimeout(liveChatSettleTimer);
	liveChatSettleTimer = setTimeout(() => {
		liveChatSettled = true;
		if (liveRoomAddress === address && !liveChatMsgs.length) renderLiveChat();
	}, 5000);
}

function closeLiveRoom() {
	clearTimeout(liveChatSettleTimer);
	if (liveRoom) liveRoom.close();
	liveRoom = null;
	liveRoomAddress = null;
	liveChatMsgs = [];
	cancelAnimationFrame(liveChatPaint);
	liveChatPaint = 0;
}

function onLiveChat(msg, { backlog }) {
	if (isBlocked(msg.pubkey)) return;
	// relays replay oldest-first but several of them interleave, so each arrival is put
	// where it belongs rather than at the end
	let i = liveChatMsgs.length;
	while (i > 0 && liveChatMsgs[i - 1].createdAt > msg.createdAt) i--;
	liveChatMsgs.splice(i, 0, msg);
	if (liveChatMsgs.length > LIVE_CHAT_KEEP) liveChatMsgs.splice(0, liveChatMsgs.length - LIVE_CHAT_KEEP);
	liveChatSettled = true;
	// names: a message with an "n" tag names itself; everybody else has a kind-0
	// somewhere, and without looking it up the whole room would read "anon"
	const pk = msg.pubkey;
	if (!msg.name && !liveChatAsked.has(pk) && !isSelfPubkey(pk) && !profileCache.has(pk)) {
		liveChatAsked.add(pk);
		fetchProfile(pk).then(() => scheduleLiveChatPaint());
	}
	scheduleLiveChatPaint(backlog);
}

// A backlog is a hundred messages in a burst; one paint per frame, not per message.
function scheduleLiveChatPaint() {
	if (liveChatPaint) return;
	liveChatPaint = requestAnimationFrame(() => {
		liveChatPaint = 0;
		renderLiveChat();
	});
}

function liveChatAtBottom() {
	return liveChatList.scrollHeight - liveChatList.scrollTop - liveChatList.clientHeight < 40;
}

function renderLiveChat() {
	if (!liveRoomAddress) return;
	const stick = liveChatStick || liveChatAtBottom();
	if (!liveChatMsgs.length) {
		liveChatList.innerHTML = liveSystemLine(t(liveChatSettled ? "live.chat_empty" : "live.chat_loading"));
		return;
	}
	// a sender blocked, or a relay disconnected, since the line arrived: gone from here
	// as from the feed. Your own lines are exempt from the relay rule, as they are there.
	const shown = liveChatMsgs.filter((m) => m.system || (!isBlocked(m.pubkey) && (isSelfPubkey(m.pubkey) || !m.relay || !isRelayBlocked(m.relay))));
	liveChatList.innerHTML = shown.map(liveChatHtml).join("");
	ageFlairs(shown.map((m, i) => [liveChatList.children[i], m.system ? "" : liveChatEntry(m).flair]).reverse());
	if (stick) liveChatList.scrollTop = liveChatList.scrollHeight;
	liveChatStick = false;
}

// A system notice, drawn exactly as appendSystem draws one in the feed.
function liveSystemLine(text, ts = 0) {
	return `<div class="line system"><span class="ts">* ${escapeHtml(text)} *</span>${ts ? timeTag(ts) : ""}</div>`;
}

// THE SAME LINE AS THE FEED. A stream message is turned into the entry shape the
// terminal renders and drawn by the terminal's own messageHtml, so the handle, #tag,
// colours, timestamp, links, images, emoji scaling, replies, emotes and the censor
// placeholder are all the feed's - not a second implementation that drifts from it.
// Built once per message and kept, so "more" and a revealed line stay as you left them.
function liveChatEntry(m) {
	if (!m.entry) {
		const text = m.content;
		// the sender's own formatting, read exactly as renderEvent reads it: the "&"-coded
		// text only when it strips to what was actually sent, the line template only once
		// sanitised, the flair only where this client lets that key wear it
		const meta = glubMeta(m.raw);
		const richRaw = typeof meta.rich === "string" ? meta.rich : null;
		const rich = richRaw && richRaw.length <= HARD_MAX_MSG_LEN && stripFormat(richRaw) === text ? richRaw : null;
		const mention = isMention(text, name) && countMentions(text) <= MENTION_BOMB_MAX;
		m.entry = {
			ts: m.createdAt,
			system: false,
			pubkey: m.pubkey,
			id: m.id,
			who: "",
			tag: m.pubkey.slice(-4),
			text,
			color: pubkeyColor(m.pubkey),
			geoPrefix: "",
			mine: isSelfPubkey(m.pubkey),
			action: isActionMessage(text),
			reply: parseReplyMessage(text),
			wall: looksLikeWall(text),
			images: extractImageUrls(text),
			audio: extractAudioUrls(text),
			video: extractVideoUrls(text),
			profane: textIsCensored(text),
			rich,
			fmt: typeof meta.fmt === "string" ? sanitizeFormatTemplate(meta.fmt) : "",
			flair: flairFor(m.pubkey, meta.flair ? flairName(meta.flair) : ""),
			mention,
			mentionTint: mention ? pubkeyTint(m.pubkey) : null,
			client: getClient(m.raw),
			// what the popup's "view json" and relay row read, as on a feed line
			raw: m.raw,
			relay: m.relay || "",
			expanded: false,
			el: null,
		};
	}
	// the name is re-read every paint: profiles resolve after the line first lands
	m.entry.who = liveName(m);
	return m.entry;
}

// WHO SAID IT. The message's own "n" tag when it carries one - that is the sender
// telling us, and it is what a glub or bitchat reader of this line would call them -
// and otherwise their nostr profile, which is where everybody else in a stream's room
// keeps a name. Your own lines follow your current name, as in the feed.
function liveName(m) {
	if (isSelfPubkey(m.pubkey)) return name;
	if (m.name) return m.name;
	return (profileCache.get(m.pubkey.toLowerCase())?.name || "").trim() || "anon";
}

// The feed's row, as renderEntryDom builds it: flair classes and variables, the
// mention tint, bold "you" in the orange self-view - as a string, since this pane is
// redrawn whole rather than a row at a time.
function liveChatHtml(m) {
	if (m.system) return liveSystemLine(m.content, m.createdAt);
	const entry = liveChatEntry(m);
	const cls = ["line"];
	if (mentionShown(entry)) cls.push("mention");
	if (entry.mine && !profilesActive()) cls.push("mine");
	const style = [];
	if (entry.flair) {
		for (const c of flairClass(entry.flair).split(" ")) if (c) cls.push(c);
		for (const [k, v] of Object.entries(flairVars(entry.flair))) style.push(`${k}:${v}`);
	}
	if (mentionShown(entry) && entry.mentionTint) style.push(`background:${entry.mentionTint}`);
	const st = style.length ? ` style="${escapeHtml(style.join(";"))}"` : "";
	return `<div class="${cls.join(" ")}" data-live-id="${escapeHtml(m.id)}"${st}>${messageHtml(entry)}</div>`;
}

// the message a tap landed in
function liveMsgFromEvent(e) {
	const row = e.target.closest("[data-live-id]");
	return row ? liveChatMsgs.find((m) => m.id === row.dataset.liveId) || null : null;
}

liveMeta.addEventListener("click", (e) => {
	const host = e.target.closest("[data-live-host]");
	if (host) return openMentionedProfile(host.getAttribute("data-live-host"));
	if (!window.getSelection()?.isCollapsed) return; // the end of a drag over the words, not a tap
	const s = e.target.closest("[data-live-json]") && liveOpened ? liveStream(liveOpened) : null;
	if (s && s.raw) showJsonView(s.raw, relayHost(s.relay));
});

// THE FEED'S POPUP, for a line in a stream's room. openActionPopup builds it exactly
// as it would for a feed line - title, relay row, json, whitelist, hide - and this then
// sets the verbs that differ, every one of them explicitly, because those buttons are
// shared and a button left alone shows whatever the last popup decided.
function openLiveActionPopup(m, section = "msg") {
	const entry = liveChatEntry(m);
	openActionPopup(m.pubkey, entry); // whole: its parts are split at the end, once every button is set
	if (!actionContext) return;
	actionContext.live = liveRoomAddress;
	actionContext.geo = ""; // nothing here is addressed to a channel
	actionContext.guild = "";
	const isSelf = isSelfPubkey(m.pubkey);
	actionReply.hidden = false;
	actionCopy.hidden = false;
	actionReact.hidden = false;
	actionProfile.hidden = !profilesActive();
	actionBlock.hidden = isSelf;
	actionHide.hidden = isMessageCensored(entry);
	actionTranslate.hidden = !translateAvailable() || !actionContext.content.trim();
	setTranslateAction(entry.translation && !entry.translationHidden);
	// bitchat's, and the feed's own: none of them means anything in a stream's room
	actionHug.hidden = true;
	actionSlap.hidden = true;
	// save, as everywhere else: its pictures to your saved media, or the line itself.
	// openActionPopup took its no-room path for this line (there is no channel) and so
	// never read the pictures off it - done here, as the feed's popup does.
	actionContext.media = savableMediaUrls(actionContext.content || "");
	actionSaveMedia.hidden = !actionContext.media.length && !actionContext.content.trim();
	actionEdit.hidden = true;
	actionDelete.hidden = true;
	actionJoinGeo.hidden = true;
	actionNavigate.hidden = true;
	syncZapAction(m.pubkey, isSelf);
	startActionParts(section, entry, actionContext.content);
}

// A reaction, or anything else on glub's side channel, addressed to this room. Only
// reactions are let through: every other side type (edits, games, sync) is about a
// feed room and a feed message, and has no business being acted on from here.
function onLiveSide(ev) {
	if (!liveRoomAddress || isBlocked(ev.pubkey) || isOwnEvent(ev)) return;
	if (!chatLimiter.allow("side:" + ev.pubkey.toLowerCase(), ev.content)) return;
	const env = decodeSide(ev.content);
	if (!env || env.t !== REACTION_TYPE) return;
	dispatchSide(env, {
		pubkey: ev.pubkey,
		id: ev.id,
		createdAt: ev.created_at,
		scope: { live: liveRoomAddress },
		mine: false,
		target: "",
	});
}

// --- replying, in the room --------------------------------------------------------

function startLiveReply(ctx) {
	liveReply = {
		id: ctx.entryId,
		pubkey: ctx.pubkey,
		name: ctx.name,
		quoted: clipText(String(ctx.content || "").replace(/\s+/g, " ").trim(), 120),
	};
	liveReplyBannerText.textContent = t("actions.reply_banner", { name: ctx.name });
	liveReplyBanner.hidden = false;
	liveChatInput.placeholder = t("composer.placeholder_reply", { name: ctx.name });
	showLiveChatTab();
	liveChatInput.focus();
}

function cancelLiveReply() {
	liveReply = null;
	liveReplyBanner.hidden = true;
	liveChatInput.placeholder = t("live.chat_placeholder");
}

function showLiveChatTab() {
	liveTab = "chat";
	syncLiveTabs();
}

function liveChatNote(text) {
	liveChatMsgs.push({ system: true, id: `note-${Date.now()}`, content: text, createdAt: Math.floor(Date.now() / 1000) });
	liveChatStick = true;
	renderLiveChat();
}

// Sent the way transmit() sends a chat line, as far as a stream's room allows: your
// name in an "n" tag, the client tag, and glub's own tag carrying your "&" formatting,
// line template and flair - so a glub reader draws your line exactly as the feed does,
// and every other client reads the plain text. A reply is the feed's "> @name: quote"
// body, plus the e/p tags a nostr client needs to know it is one and to tell them.
function sendLiveChat() {
	const body = composedText(liveChatInput.value);
	if (!body || !liveRoom) return;
	if (NSEC_RE.test(body)) {
		liveChatNote(t("system.nsec_blocked"));
		return;
	}
	if (Date.now() - liveChatLastSend < LIVE_CHAT_SEND_GAP_MS) return;
	const s = liveStream(liveRoomAddress);
	const tags = [];
	let full = body;
	if (liveReply) {
		full = `> @${liveReply.name}: ${liveReply.quoted}\n\n${body}`;
		tags.push(["e", liveReply.id, "", "reply"], ["p", liveReply.pubkey]);
	}
	const rich = hasFormat(full) ? full : undefined;
	const plain = rich ? stripFormat(full) : full;
	if (name) tags.unshift(["n", name]);
	const client = outgoingClient();
	if (client) tags.push(["client", client]);
	const fmt = getFormatTemplate();
	const flair = outgoingFlair();
	const glub = glubTag({ rich, fmt: fmt || undefined, flair: flair || undefined, v: BUILD });
	if (glub) tags.push(glub);
	const unsigned = buildLiveChat({ address: liveRoomAddress, content: plain, relay: s?.relays?.[0] || s?.relay || "", tags });
	if (!unsigned) return;
	cancelLiveReply();
	const ev = signEvent(unsigned, identity.sk);
	liveChatStick = true;
	const sent = liveRoom.publish(ev);
	// held and re-sent until relays confirm it (nostr/outbox.js)
	outbox.enqueue(ev, [...liveRoomRelays, ...poolUrls()], { sentNow: sent > 0, ttlMs: CHAT_OUTBOX_TTL_MS });
	liveChatLastSend = Date.now();
	liveChatInput.value = "";
	if (!sent) liveChatNote(t("system.queued_offline"));
}

// --- the tabs -----------------------------------------------------------------------

function syncLiveTabs() {
	for (const b of document.querySelectorAll("[data-live-tab]")) {
		const on = b.dataset.liveTab === liveTab;
		b.classList.toggle("on", on);
		b.setAttribute("aria-selected", on ? "true" : "false");
	}
	liveChatPane.hidden = liveTab !== "chat";
	liveMeta.hidden = liveTab !== "info";
}

// --- the banner ---------------------------------------------------------------------
//
// The stream you are still listening to after leaving /live. Shown exactly when there
// is one and the panel is not open; the panel IS the stream, so a banner over it would
// be pointing at the thing you are already looking at.
function syncLiveBanner() {
	const show = !!liveTuned && !liveOpen;
	const was = !liveBanner.hidden;
	liveBanner.hidden = !show;
	// the banner sits in the flow above the topbar, so the app below it changed size
	// and the floating pills anchored under the topbar have to be told
	if (was !== show) fitViewport();
	if (!show) return;
	const s = liveTuned;
	const state = liveState(s);
	const video = liveVideo();
	const label = state === "ended" ? "ended" : video && video.paused ? "paused" : "live";
	liveBanner.dataset.state = label;
	liveBannerState.textContent = t(themedKey("live.banner_" + label)); // a theme with a voice says it its own way
	const bits = [s.title || t("live.untitled"), liveHostName(s.presenter)];
	// "listening", not "watching": the banner only exists while the panel - and so the
	// picture - is shut, which for a music stream or a podcast is the whole point
	if (s.viewers > 0) bits.push(t("live.listeners", { n: s.viewers }));
	if (s.hashtags.length) bits.push(s.hashtags.slice(0, 4).map((x) => "#" + x).join(" "));
	setLiveBannerText(bits.join("  ·  "));
	liveBannerOpen.setAttribute("aria-label", t("live.banner_open", { title: s.title || t("live.untitled") }));
}

// A marquee only when the text does not fit: a title that fits scrolling past anyway
// is motion for its own sake. Two copies side by side, and the pair slides left by
// exactly one copy, so the loop has no seam. Keyed on the text, so the periodic refresh
// does not restart the scroll every time it re-says the same thing.
function setLiveBannerText(text) {
	if (liveBannerText.dataset.text === text) return;
	liveBannerText.dataset.text = text;
	liveBannerTrack.classList.remove("scrolling");
	liveBannerText.innerHTML = `<span>${escapeHtml(text)}</span>`;
	themeEvent("livetext", { el: liveBannerText }); // matrix-neo decodes it in
	requestAnimationFrame(() => {
		if (liveBanner.hidden) return;
		const one = liveBannerText.firstElementChild;
		if (!one || one.offsetWidth <= liveBannerTrack.clientWidth) return;
		liveBannerText.insertAdjacentHTML("beforeend", `<span aria-hidden="true">${escapeHtml(text)}</span>`);
		// a steady reading speed whatever the length: ~45px a second
		liveBannerText.style.setProperty("--marquee-s", `${Math.max(8, Math.round(one.offsetWidth / 45))}s`);
		liveBannerTrack.classList.add("scrolling");
	});
}

addEventListener("resize", () => {
	if (liveBanner.hidden) return;
	delete liveBannerText.dataset.text; // re-measure: whether it fits depends on the width
	syncLiveBanner();
});

// --- opening and closing ------------------------------------------------------------

// `address` opens straight onto one stream - which is what the banner does.
function openLive(address = null) {
	navPush();
	closeUsers();
	liveOpen = true;
	liveOpened = null;
	liveSearched = null; // a fresh visit: nothing heard back yet
	liveNamed = false;
	liveGate.classList.add("show");
	syncLiveBanner();
	setLiveBackground(false);
	syncLiveMode();
	// assist mode holds no read sockets, and this asks
	// relays directly. Broadcast-mode sockets are open but carry no chat subscription,
	// so the firehose assist pays to avoid stays avoided.
	if (liveSource === "assist" && !pool.connectedCount) {
		pool.connectBroadcast(allRelays.map((r) => r.url));
		liveBorrowedSockets = true;
	}
	if (typeof address === "string" && liveStream(address)) openLiveStream(address);
	else renderLive();
	setLiveStatus(t("live.looking"));
	liveRetry.start();
	refreshLive();
	// hosts rewrite their event every few seconds; we re-ask occasionally so a stream
	// that ends while you are looking stops claiming to be on
	clearInterval(liveTimer);
	liveTimer = setInterval(() => refreshLive({ quiet: true }), LIVE_REFRESH_MS);
}

// Closing the panel is LEAVING THE PAGE, not stopping the stream: whatever is playing
// carries on, and the banner appears as the way back. ■ is how you stop.
function closeLive() {
	menuReturn = null;
	liveOpen = false;
	liveBusy = false;
	liveRetry.stop();
	clearInterval(liveTimer);
	liveTimer = null;
	closeLiveRoom();
	clearLivePreview(); // a stream you looked at but never played has nothing to carry on
	liveOpened = null;
	pool.closeSub(`${LIVE_SUB}-q`);
	liveGate.classList.remove("show");
	if (liveBorrowedSockets) {
		liveBorrowedSockets = false;
		if (liveSource === "assist") retargetBroadcast();
	}
	setLiveBackground(true);
	syncLiveBanner();
}

liveClose.addEventListener("click", () => exitMenuPage("live", closeLive));
liveGate.addEventListener("click", (e) => {
	if (e.target === liveGate) exitMenuPage("live", closeLive);
});
liveBack.addEventListener("click", closeLiveStream);
liveList.addEventListener("click", (e) => {
	const card = e.target.closest("[data-live]");
	if (card) openLiveStream(card.dataset.live);
});
liveLinks.addEventListener("click", (e) => {
	if (e.target.closest("[data-live-stop]")) stopLive();
});
// A line in the room answers taps the way a feed line does, checked in the same order
// as the terminal's handler: a reaction pill, a censored line, more/less, an inline
// @mention (the person it names, not the sender), links left alone, then anywhere else
// on the line opens the popup.
liveChatList.addEventListener("click", (e) => {
	const pill = e.target.closest("[data-react-msg]");
	if (pill) {
		toggleReaction(pill.getAttribute("data-react-msg"), pill.getAttribute("data-react-emoji"));
		return;
	}
	const rev = e.target.closest("[data-censor-reveal]");
	const tog = e.target.closest("[data-toggle]");
	if (rev || tog) {
		const id = rev ? rev.dataset.censorReveal : tog.dataset.toggle;
		const m = liveChatMsgs.find((x) => x.id === id);
		if (!m) return;
		if (rev) {
			revealedMessages.add(id);
			hiddenMessages.delete(id);
		} else {
			liveChatEntry(m).expanded = !m.entry.expanded;
		}
		renderLiveChat();
		return;
	}
	const mention = e.target.closest("[data-mention]");
	if (mention) {
		openMentionedProfile(mention.getAttribute("data-mention"));
		return;
	}
	if (e.target.closest("a, .inlineLink, .inlineGeo, .geo, .payChip, [data-img-toggle], video, audio, .videoPreview, .voicePreview")) return;
	if (window.getSelection && String(window.getSelection())) return; // don't hijack a text selection
	// a picture opens its line's actions too, as on a note and in the feed
	if (!e.target.closest("[data-user], .mediaPreview, .ts")) return;
	const m = liveMsgFromEvent(e);
	// the feed's three taps: the timestamp, the person, and anything else is the words
	const part = e.target.closest(".ts") ? "time" : e.target.closest("[data-name-tap], .user, .tag, .bracket, .avatarInline") ? "name" : "msg";
	if (m && !m.system) openLiveActionPopup(m, part);
});
liveReplyCancel.addEventListener("click", cancelLiveReply);
for (const b of document.querySelectorAll("[data-live-tab]")) {
	b.addEventListener("click", () => {
		liveTab = b.dataset.liveTab;
		syncLiveTabs();
		if (liveTab === "chat") liveChatList.scrollTop = liveChatList.scrollHeight;
	});
}
// the live chat box is a one-line <input> inside a form, so the return key would
// submit it implicitly. On a touch keyboard that key is neutral: swallow it.
liveChatInput.addEventListener("keydown", (e) => {
	if (e.key === "Enter" && !e.isComposing && !enterSends(e)) e.preventDefault();
});
liveChatForm.addEventListener("submit", (e) => {
	e.preventDefault();
	sendLiveChat();
});
liveChatList.addEventListener("scroll", () => {
	liveChatStick = liveChatAtBottom();
}, { passive: true });
liveBannerOpen.addEventListener("click", () => {
	if (liveTuned) openLive(liveTuned.address);
});
liveBannerStop.addEventListener("click", stopLive);

// Your own follows, for the curated set. Whatever this client already knows, waiting
// briefly for a first read if it has never fetched them - a curated list should not
// open without the people you chose just because the list was a second late.
const OWN_FOLLOWS_WAIT_MS = 2500;
async function ownFollows() {
	if (!contactsLoaded) {
		await Promise.race([loadContacts({ background: true }).catch(() => {}), new Promise((r) => setTimeout(r, OWN_FOLLOWS_WAIT_MS))]);
	}
	return FOLLOW.follows(contactTags);
}

// The whole curated set: the few that are always in it, your follows next (so a cap
// never trims the people you chose), then the curators', minus anybody you have blocked. Used by /live.
async function curatedSet() {
	const [mine, curated] = await Promise.all([ownFollows(), loadCuratedAuthors()]);
	return [...new Set([...CURATED_ALWAYS, ...(mine || []), ...(curated || [])])].filter((pk) => !isBlocked(pk)).slice(0, CURATED_MAX);
}

// Opened from a thread or a stream's room, a pick belongs there, even if the reader has
// since clicked in the chat beside it (a desktop shows both).
let galleryTarget = null;
function openGallery() {
	const from = currentSendTarget();
	galleryTarget = desk?.on && (from?.dm || from?.live) ? from : null;
	// shown BEFORE the fit pass: a hidden gate measures every cell as zero-width, and
	// a scale computed from that comes out as 1 for everything - which looks exactly
	// like a tile that didn't need scaling.
	galleryGate.classList.add("show");
	renderGallery();
	checkGalleryLinks();
	// previews of pictures that have since left the gallery
	const keep = [];
	for (const i of gallery) if (i.kind === "image") keep.push(i.url, posterByVideo.get(i.url));
	pruneThumbs(keep.filter(Boolean));
}

function closeGallery() {
	galleryGate.classList.remove("show");
}

// --- the games panel ---------------------------------------------------------------
//
// Every board this client can open, in one list you can reach by looking.
//
// Until now each game had a command and nothing else, which means it had no
// discoverability at all: you found a game by reading /help, and somebody who never
// typed a slash never learned the client had games in it. The composer's "+" is
// where people already go for "what else can this do", so the games live there too.
//
// Two decisions worth keeping:
//
//   - a row calls the game's own start (gameStart / sudoStart), which carries the
//     guards and messages ("you need a channel for that"). The games used to be slash
//     commands too and the menu ran those; the commands are gone and this is the one
//     way in.
//   - each row carries a MINIATURE of its own board, built the way the real boards
//     are built: a css grid of cells, not a picture and not an emoji. A list of five
//     names is a list you have to already understand; five little boards say which
//     game is which before you have read a word of it, which is the entire point of
//     moving them out of the command line.
//
// The names and blurbs sit in the en-only `game` block, alongside the names the
// boards themselves already use - a board that says "tic-tac-toe" in every locale
// and a menu that said something else would be the worse of the two options.
const GAMES = [
	{ id: "ttt", start: () => gameStart("ttt", ""), name: "game.ttt", blurb: "game.blurb_ttt", icon: "ttt", cells: ["x", "", "o", "", "x", "", "o", "", "x"] },
	{ id: "c4", start: () => gameStart("c4", ""), name: "game.c4", blurb: "game.blurb_c4", icon: "c4", cells: ["", "", "", "on", "", "off", "on", "off", "on"] },
	// the dots-and-boxes miniature is one box: dots at the corners, edges between
	// them, and the middle filled to show what closing it gets you.
	{ id: "db", start: () => gameStart("db", ""), name: "game.db", blurb: "game.blurb_db", icon: "db", cells: ["dot", "hbar", "dot", "vbar", "on", "vbar", "dot", "hbar", "dot"] },
	{ id: "sudoku", start: () => sudoStart(""), name: "game.sudoku", blurb: "game.blurb_sudoku", icon: "su", cells: ["5", "", "3", "", "7", "", "1", "", "9"] },
];

function gameIconHtml(g) {
	// a cell's payload is either a glyph to print (one character: an X, a digit) or
	// the name of a shape to draw (on/off/dot/hbar/vbar). One field carries both and
	// the length tells them apart, which costs nothing until a shape gets a name one
	// letter long - "h" and "v" for the box edges did exactly that, and dots and
	// boxes rendered as the letters H and V. Shape names stay two letters or more.
	const cells = g.cells
		.map((c) => (!c ? `<i></i>` : c.length === 1 ? `<i>${escapeHtml(c.toUpperCase())}</i>` : `<i class="gi-${c}"></i>`))
		.join("");
	return `<span class="gameIcon gameIcon-${g.icon}" aria-hidden="true">${cells}</span>`;
}

function renderGames() {
	gamesList.innerHTML = GAMES.map(
		(g) =>
			`<button class="gameRow" type="button" data-game-open="${escapeHtml(g.id)}">` +
			gameIconHtml(g) +
			`<span class="gameMeta">` +
			`<span class="gameName">${escapeHtml(t(g.name))}</span>` +
			`<span class="gameBlurb">${escapeHtml(t(g.blurb))}</span>` +
			`</span>` +
			`</button>`,
	).join("");
}

function openGames() {
	renderGames();
	gamesGate.classList.add("show");
}

function closeGames() {
	gamesGate.classList.remove("show");
}

// tapping a tile SENDS it and closes up - the same one-tap flow as picking a photo
// to upload, minus the upload. It goes through deliverToTarget so a pick lands
// wherever you're talking (channel, guild, or DM thread) rather than needing a path
// per destination; with no destination at all that falls back to dropping it in the
// composer, which is the only sensible thing left to do with it.
//
// A picture goes out under bitchat's "[image]" marker; text goes out as itself, with
// no marker at all - it was a message when it was saved and it's a message now.
function galleryPick(key) {
	const item = gallery.find((i) => galleryKey(i) === key);
	if (!item) return;
	closeGallery();
	// the coded original goes back into the composer when we have it, so re-sending
	// reproduces the colors rather than a flattened copy. transmit() re-splits it
	// into stripped content + rich tag on the way out, exactly as if it were typed.
	const text = item.kind === "text" && item.rich ? item.rich : item.text;
	deliverToTarget(galleryTarget || currentSendTarget(), item.kind === "image" ? `[image] ${item.url}` : text);
}

// each composer's "+" mounts the shared menu next to itself before opening it
function openMediaMenuAt(...where) {
	const from = mediaMenu.parentNode;
	mountMediaUi(...where);
	// open at one composer and asked for at another: it moves there, still open
	toggleMediaMenu(mediaMenu.parentNode !== from ? true : undefined);
}
mediaBtn.addEventListener("click", (e) => {
	e.stopPropagation(); // don't let the document handler immediately re-close it
	openMediaMenuAt(false);
});
dmMediaBtn.addEventListener("click", (e) => {
	e.stopPropagation();
	openMediaMenuAt(true);
});
liveMediaBtn.addEventListener("click", (e) => {
	e.stopPropagation();
	openMediaMenuAt(false, true);
});
mediaMenu.addEventListener("click", (e) => {
	const btn = e.target.closest("[data-media]");
	if (!btn) return;
	toggleMediaMenu(false);
	if (btn.dataset.media === "upload") mediaAnyFile.click();
	else if (btn.dataset.media === "photo") mediaFile.click();
	else if (btn.dataset.media === "video") videoFile.click();
	else if (btn.dataset.media === "voice") startVoiceRecording();
	else if (btn.dataset.media === "audio") audioFile.click();
	else if (btn.dataset.media === "gallery") openGallery();
	else if (btn.dataset.media === "games") openGames();
});

gamesClose.addEventListener("click", closeGames);
gamesGate.addEventListener("click", (e) => {
	if (e.target === gamesGate) closeGames(); // tap the backdrop to dismiss
});
gamesList.addEventListener("click", (e) => {
	const row = e.target.closest("[data-game-open]");
	if (!row) return;
	// closed FIRST, so a game that cannot start (no channel focused) leaves its
	// complaint on a terminal you can actually see rather than behind this panel
	closeGames();
	GAMES.find((g) => g.id === row.getAttribute("data-game-open"))?.start();
});

galleryClose.addEventListener("click", closeGallery);
galleryGate.addEventListener("click", (e) => {
	if (e.target === galleryGate) closeGallery(); // tap the backdrop to dismiss
});
galleryGrid.addEventListener("click", (e) => {
	// the remove button sits on top of the tile, so it has to be checked first
	const drop = e.target.closest("[data-gallery-del]");
	if (drop) {
		galleryRemove(drop.getAttribute("data-gallery-del"));
		renderGallery();
		return;
	}
	const tile = e.target.closest("[data-gallery-key]");
	if (tile) galleryPick(tile.getAttribute("data-gallery-key"));
});
recStop.addEventListener("click", () => stopVoiceRecording(true));
recCancel.addEventListener("click", () => stopVoiceRecording(false));
mediaFile.addEventListener("change", () => {
	const file = mediaFile.files && mediaFile.files[0];
	mediaFile.value = ""; // allow re-picking the same file
	if (file) uploadMedia(file);
});
videoFile.addEventListener("change", () => {
	const file = videoFile.files && videoFile.files[0];
	videoFile.value = "";
	if (file) uploadVideo(file);
});
audioFile.addEventListener("change", () => {
	const file = audioFile.files && audioFile.files[0];
	audioFile.value = ""; // allow re-picking the same file
	if (file) uploadAudio(file);
});

// "upload media": one picker, and the file's own type decides which of the three
// uploads it takes - so each still gets its own handling (an image is scrubbed of its
// metadata on the way, video and audio go up as they are). An audio file the browser
// could not name (an .m4a off a file manager, typed "") is recognised by its
// extension, the same way the audio picker's own path does it.
function pickedMediaKind(file) {
	const type = String(file?.type || "");
	if (type.startsWith("image/")) return "image";
	if (type.startsWith("video/")) return "video";
	if (String(asAudioFile(file)?.type || "").startsWith("audio/")) return "audio";
	return "";
}

mediaAnyFile.addEventListener("change", () => {
	const file = mediaAnyFile.files && mediaAnyFile.files[0];
	mediaAnyFile.value = ""; // allow re-picking the same file
	if (!file) return;
	const kind = pickedMediaKind(file);
	if (kind === "image") trackLiveUpload(uploadMedia(file));
	else if (kind === "video") trackLiveUpload(uploadVideo(file));
	else if (kind === "audio") trackLiveUpload(uploadAudio(file));
	else appendSystem(t("composer.media_unsupported"));
});

// Emptying the field in code fires no "input" event, so the send label - which now
// reads the draft to decide between "join" and "send" - has to be told by hand. Left
// alone it keeps offering to "send" over an empty composer for the rest of the session.
function clearComposer() {
	chatInput.value = "";
	autoGrowComposer(chatInput);
	suggest.hide();
	updateSendLabel();
}

function send() {
	// intercept local slash commands before anything is parsed as a message
	if (runCommand(chatInput.value)) {
		clearComposer();
		return;
	}

	// Editing short-circuits everything below it: the composer holds a replacement for
	// a message that already exists, so nothing here is parsed as a new one. No
	// channel parsing either - an edit goes to the room its message is in, which the
	// message itself knows and the composer does not.
	if (pendingEdit) {
		const body = composedText(chatInput.value);
		if (!body) return; // keep the banner; an empty edit is a deletion, and this is not that
		const { entryId } = pendingEdit;
		cancelEdit();
		sendEdit(entryId, body);
		return;
	}

	// a pending reply short-circuits normal parsing: the whole composer is the
	// reply body, the channel is fixed to the quoted message's, and we prepend the
	// "> @user: quote" wire prefix so it renders as a reply everywhere.
	if (pendingReply) {
		const body = composedText(chatInput.value);
		if (!body) return; // keep the banner; nothing to send yet
		clearComposer();
		// the "@" is the ping. Dropping it still renders as a reply everywhere
		// (REPLY_RE treats it as optional) - it just doesn't light anybody up.
		const at = pendingReply.mention === false ? "" : "@";
		const prefix = `> ${at}${pendingReply.name}: ${pendingReply.quoted}\n\n`;
		const geo = pendingReply.geo;
		cancelReply();
		// a reply composed inside a guild stays sealed inside it. Without this it
		// would fall through to transmit() and be published in the clear to a public
		// channel named after the guild - quoted guild message and all.
		if (focusedGuild) guildSend(prefix + body);
		else transmit(prefix + body, geo);
		return;
	}

	// tuned into a guild: everything you type goes there, sealed. No channel
	// parsing - a guild is a closed room, not a place you can address out of.
	if (focusedGuild) {
		const body = composedText(chatInput.value);
		clearComposer();
		if (body) guildSend(body);
		return;
	}

	const draft = parseDraft(chatInput.value);
	clearComposer();
	if (!draft) return;
	transmit(draft.content, draft.geo);
}

// --- local slash commands ----------------------------------------------------
// client-only commands (no protocol traffic). add one here and it's instantly
// runnable from the composer and discoverable via the "/" autocomplete below.
// each: { name, description, run(arg) }.
// a command's one-line description, resolved from i18n by name (commands.<name>).
function commandDesc(name) {
	return t(`commands.${name}`);
}

// `/censor <word>` or `/censor "<exact phrase>"`.
//
// A quoted argument is taken between the quotes and nowhere else - not trimmed, not
// collapsed - so whitespace inside it is part of the term. Anything else is tidied.
// Returns { term, exact }; an empty term means "show the usage".
//
// A term of nothing but whitespace is refused, quoted or not. `/censor " "` reads as a
// reasonable thing to type and would flag every message containing a space, which is
// every message - and the only way back would be editing a file on the server.
function parseCensorArg(raw) {
	const s = String(raw || "");
	const outer = s.trim();
	if (outer.length >= 2 && outer.startsWith('"') && outer.endsWith('"')) {
		const inner = outer.slice(1, -1).slice(0, 64);
		return { term: inner.trim() ? inner : "", exact: true };
	}
	return { term: outer.replace(/\s+/g, " ").slice(0, 64), exact: false };
}

// --- identity rotation / import (replaces the old name-gate "burner" button) --
let rotating = false; // a vanity search is in flight; guards against a second one
let rotateStop = false; // ...and someone has asked it to stop (the settings button)

// swap in a new identity. a new keypair means a new color + #suffix, but the
// display name is kept (rotate/import the key, not who you are here).
function applyIdentity(next) {
	setIdentity(next);
	ownSuffix = identity.pk.slice(-4);
	renderTopbar();
	dmClient.resubscribe(); // our pubkey changed - re-REQ gift wraps under the new key

	// The added-users list belongs to the KEY, so a new key gets that key's list -
	// which is the same line of code doing two things people would describe
	// differently. Rotating mints a key nobody has ever published a kind-3 for, so
	// the list comes back empty, and that is right: re-publishing your follows under
	// a fresh key would tie it to the old one for anyone watching, undoing most of
	// what rotating is for. Importing an nsec finds that account's real list and
	// everyone you already follow simply appears.
	contactTags = [];
	contactContent = "";
	contactsUpdated = 0;
	contactsLoaded = false;
	contactsSure = false;
	contactsLoading = null;
	rebuildContacts();
	saveCachedContacts(); // the cache is keyed by pubkey; overwrite the old identity's
	refreshNameVerdicts();
	syncPatronPicks();
	loadContacts();
}

// Brute-force keypairs until the pubkey ends in `suffix` (a vanity #tag). Runs in
// short time slices so the ui never freezes, and is bounded so it can't run away.
// Returns the keypair, or null if it exhausted the budget or was asked to stop.
//
// The loop is shared by /rotate and the settings button rather than written twice:
// they differ only in where they SAY things - the terminal or a status line - and
// two copies of a search that can run for a million attempts is two places for the
// budget and the slice length to drift apart.
const ROTATE_MAX_ATTEMPTS = 2_000_000; // ~30x the average for a 4-hex suffix - a safe ceiling

async function searchVanity(suffix, onProgress) {
	let attempts = 0;
	let last = "";
	while (attempts < ROTATE_MAX_ATTEMPTS && !rotateStop) {
		const start = performance.now();
		while (performance.now() - start < 20) {
			// ~20ms work slice, then yield to keep the frame responsive
			const cand = candidateKeypair();
			attempts++;
			last = cand.pk.slice(-4);
			if (cand.pk.endsWith(suffix)) return cand;
			if (attempts >= ROTATE_MAX_ATTEMPTS) break;
		}
		// The last tag of the slice, handed over so a caller can SHOW the search. One
		// per slice and not one per key: a slice is thousands of keys and the screen
		// has ~50 frames a second to draw them in, so painting each one would mean
		// spending the search on repaints and watching a blur either way.
		onProgress?.(attempts, last);
		await new Promise((r) => setTimeout(r, 0));
	}
	return null;
}

async function rotateVanity(suffix) {
	if (rotating) {
		appendSystem(t("system.rotate_busy"));
		return;
	}
	rotating = true;
	rotateStop = false;
	syncRotateBtn();
	appendSystem(t("system.rotate_searching", { suffix }), SYSTEM_TTL_LONG_MS);
	try {
		const cand = await searchVanity(suffix);
		if (cand) {
			applyIdentity(adoptIdentity(cand.skHex));
			afterIdentityChange();
			appendSystem(t("system.rotate_found", { tag: ownSuffix }));
		} else {
			appendSystem(t("system.rotate_giveup", { suffix }));
		}
	} finally {
		rotating = false;
		syncRotateBtn();
	}
}

// Everything the settings panel is showing that belonged to the OLD key.
//
// applyIdentity handles the app; this is the panel, which is a separate concern
// because it is usually closed. The nsec field is the obvious one. The profile
// editor is the one that bit: it prefills once per identity, so after a swap it
// went on showing the previous key's name and avatar until settings were closed
// and reopened - and a save from that state would have published the old profile
// under the new key. loadProfileEdit already re-fetches when the pubkey moves;
// nothing was asking it to.
function afterIdentityChange() {
	nsecRevealed = false;
	renderNsecField();
	// Cleared, not just re-hinted. Whatever is in that field is a request about the
	// identity you HAD - "make me a key ending in beef" - and once the key has been
	// replaced it is stale. Worse, a stale value hides the hint behind it: importing
	// an nsec updated the tag underneath and the reader saw their old typing sitting
	// where their new tag should be, which reads as the box not having updated at all.
	//
	// Here rather than at each call site so every swap gets it: minting, pasting an
	// nsec, and /rotate typed into the terminal. The vanity search's own failure paths
	// still put back what you asked for - they change no identity and never come here.
	rotateSuffix.value = "";
	syncRotateTag();
	syncProfileEditVisibility();
	// The line preview is a picture of YOUR chat line, and both things that make it
	// yours - the colour drawn from the pubkey and the #tag - just changed. Left
	// alone it went on showing the identity you had walked away from, on the same
	// panel that had told you it was gone.
	//
	// Re-rendered from what is in the box rather than through syncFormatEditor: that
	// re-reads the saved template, and a half-typed one would be thrown away by
	// minting a key.
	renderFormatPreview(formatInput.value);
}

// the canonical 20 Magic 8-Ball answers live in the dictionaries now
// (system.eightball_answers), so the ball answers in whatever language the
// question was asked in. Read at call time rather than hoisted into a const:
// the locale can change while the app is running.
// resolve a location for /weather + /time: an explicit place/"lat,lon" arg, else
// the current channel's geohash. Returns { lat, lon, label } or null (after
// surfacing the reason locally). Label is lowercased to match the house style.
async function resolveBotLocation(arg) {
	const q = arg.trim();
	if (q) {
		const coords = parseLatLon(q);
		if (coords) return { lat: coords.lat, lon: coords.lon, label: `${coords.lat.toFixed(3)}, ${coords.lon.toFixed(3)}` };
		try {
			const place = await geocodePlace(q);
			if (!place) {
				appendSystem(t("system.place_notfound", { q }));
				return null;
			}
			return { lat: place.lat, lon: place.lon, label: place.label.toLowerCase() };
		} catch {
			appendSystem(t("system.place_notfound", { q }));
			return null;
		}
	}
	// no arg: the current channel's coordinates (word channels have none)
	try {
		const { lat, lon } = geohashCell(focusedGeo);
		return { lat, lon, label: `#${focusedGeo}` };
	} catch {
		appendSystem(t("system.not_a_location", { geo: focusedGeo }));
		return null;
	}
}


// a channel-roster line's display name, defanged for a broadcast: whitespace
// collapsed, length-capped, and "&" doubled so a username carrying "&"-format
// codes can't recolor/obfuscate the rest of the roster (transmit turns "&&" back
// into a literal "&" for the plaintext native sees).
function whoSafeName(name) {
	return clipText(String(name || "anon").replace(/\s+/g, " ").trim() || "anon", 22).replace(/&/g, "&&");
}

// --- /love -----------------------------------------------------------------------
// A compatibility number for two people, derived from their pubkeys and nothing
// else. The whole joke only works if it is stable: ask about the same pair twice,
// in either order, on any device, and the same number has to come back, or it reads
// as a random number generator wearing a hat. So the pair is sorted, hashed, and the
// hash decides both the percentage AND which sentence delivers it - a different
// wording each time would undercut the "same answer" the number is promising.
//
// Rerollable by design, and cheaply: a new keypair is a new answer. That is fine.
// This is a toy, not a claim about anybody.

// everybody this client has actually watched say something, plus you. Deliberately
// NOT the presence list: a name has to have been attached to a real message for us
// to have a pubkey we would stand behind.
function lovePeople() {
	const byPk = new Map();
	for (const e of entries) {
		if (e.system || !e.pubkey) continue;
		const prev = byPk.get(e.pubkey);
		if (!prev || e.ts >= prev.ts) byPk.set(e.pubkey, { pubkey: e.pubkey, who: e.who, tag: e.tag, geo: e.geo, ts: e.ts });
	}
	// you, always - "/love @someone" is you against them, and you may not have said
	// anything in this room yet.
	byPk.set(identity.pk, { pubkey: identity.pk, who: name || "anon", tag: ownSuffix, geo: focusedGeo, ts: Infinity, self: true });
	return byPk;
}

// "@name#tag", "name", or a bare "#tag" -> one person. Same shape as resolveBlocked,
// with one addition: a name collision across the global feed is ordinary (two people
// called "anon" in two different rooms), and the one standing in the room you are in
// is the one you meant - so the focused channel breaks the tie before we give up.
function resolveLoveTarget(raw) {
	const s = String(raw || "").trim().toLowerCase().replace(/^@/, "").replace(/\s+/g, " ");
	if (!s) return null;
	const people = [...lovePeople().values()];
	const cut = s.lastIndexOf("#");
	const namePart = cut >= 0 ? s.slice(0, cut) : s;
	const tagPart = cut >= 0 ? s.slice(cut + 1) : "";

	if (tagPart) return people.find((p) => p.pubkey.endsWith(tagPart)) || null;
	if (/^[0-9a-f]{1,4}$/.test(namePart)) {
		const byTag = people.find((p) => p.pubkey.endsWith(namePart));
		if (byTag) return byTag;
	}
	let byName = people.filter((p) => String(p.who || "").toLowerCase().replace(/\s+/g, " ").trim() === namePart.trim());
	if (byName.length > 1 && focusedGeo) {
		const here = byName.filter((p) => p.geo === focusedGeo);
		if (here.length) byName = here;
	}
	if (byName.length > 1) return AMBIGUOUS;
	return byName[0] || null;
}

// The argument as one or two people. Names can have spaces in them ("john smith"), so
// splitting on whitespace is wrong. An "@" starts a person, which is how a tapped or
// completed mention arrives: "@john smith#ab12 @jane". Without any "@", the words are
// read against names we have actually seen: the whole thing as one person first, then
// each place the words could break into two, keeping the first break where both
// halves are somebody. Nobody matching falls back to the old word split, so the
// "not found" notice still names what was typed.
function parseLoveArgs(arg) {
	const s = String(arg || "").trim().replace(/\s+/g, " ");
	if (!s) return [];
	if (/(^| )@/.test(s)) return s.split(/(?:^| )@/).map((x) => x.trim()).filter(Boolean).map((x) => "@" + x);
	const words = s.split(" ");
	if (words.length === 1) return words;
	if (resolveLoveTarget(s)) return [s];
	for (let i = 1; i < words.length; i++) {
		const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
		if (pair.every((x) => resolveLoveTarget(x))) return pair;
	}
	return words.length === 2 ? words : [s];
}

const COMMANDS = [
	{
		// --- /geofilter: refuse events published a long way from their own channel ---
		//
		// A rank ceiling, not a distance. Measured against the live relay list: the
		// fifth-nearest relay to Sydney is 7,535 km away and there is nothing at all
		// within 2,000 km of it, so any "further than N km" rule deletes whole
		// continents. Rank asks the question that survives that - not "is this far" but
		// "were there closer options the publisher skipped". See relaygeo.js.
		//
		// Not admin-gated: it is a reader's own view filter, like the pow level and the
		// local censor list, and it changes nothing for anybody else.
		//
		// Start loose: a ceiling refuses everything published further from the channel
		// than it, and nobody can see from here what that would cost on live traffic.
		//
		// ON by default at 20, which is the middle of a flat optimum rather than a guess:
		// swept against real traffic, ceilings of 10 through 30 all catch 90% of the
		// flood relays' output and cost the non-flooding relays nothing measurable. See
		// the note above getRelayGeoLimit, including why this was briefly switched off.
		name: "geofilter",
		run(arg) {
			const raw = arg.trim().toLowerCase();
			if (!raw) {
				const limit = getRelayGeoLimit();
				appendSystem(limit ? t("system.geofilter_on", { n: limit }) : t("system.geofilter_off_now", { rec: RELAY_GEO_RECOMMENDED }));
				return;
			}
			if (!relayGeoReady()) {
				// nothing to rank against yet, so a ceiling set now would either do
				// nothing or - worse - look like it was doing something
				appendSystem(t("system.geofilter_no_relays"));
				return;
			}
			// "on" for the value the measurement points at, so nobody has to remember a
			// number to get the sensible one
			const want = /^(off|none|0)$/.test(raw) ? 0 : /^(on|native|default)$/.test(raw) ? RELAY_GEO_RECOMMENDED : Number(raw);
			const limit = setRelayGeoLimit(want);
			if (limit === null) {
				appendSystem(t("system.geofilter_usage", { min: RELAY_GEO_MIN, max: RELAY_GEO_MAX }));
				return;
			}
			// say so when the floor moved the number, rather than silently storing
			// something other than what was typed
			if (limit && Number.isFinite(Number(raw)) && Number(raw) > 0 && limit !== Math.floor(Number(raw))) {
				appendSystem(t("system.geofilter_clamped", { asked: Math.floor(Number(raw)), n: limit, min: RELAY_GEO_MIN, max: RELAY_GEO_MAX }));
				return;
			}
			appendSystem(limit ? t("system.geofilter_set", { n: limit }) : t("system.geofilter_off"));
		},
	},
	{
		// --- /blacklist: relays this instance will not read from --------------------
		//
		// Modelled on /censor - admin only, writes a static file, picked up by whoever
		// loads next - and aimed at a different problem. Some relays accept anything
		// anybody sends them, and a client reading fifty of them inherits the worst of
		// them; this is how an operator stops asking one for events.
		//
		// A HOST, however it is typed. "soloco.nl", "wss://soloco.nl" and
		// "wss://soloco.nl/" are one entry (see relayKey), which is what somebody
		// reading it off the json popup's relay label will paste in.
		//
		// What it does NOT do is hide messages. The same line almost certainly also
		// exists on relays we do read and will arrive from one of those - what a block
		// removes is that relay's ability to be the first, or only, place we heard it.
		name: "blacklist",
		admin: true,
		async run(arg) {
			const relay = relayKey(arg);
			// no argument: show the list. It is a list you can edit, so the first thing
			// worth knowing is what is on it - same reasoning as /censor's local list.
			if (!relay) {
				const list = blockedRelays();
				if (!list.length) {
					appendSystem(t("system.blacklist_empty"));
					return;
				}
				pushSystem(
					`<span class="ts">${escapeHtml(t("system.blacklist_list", { n: list.length }))}\n${escapeHtml(list.join("\n"))}</span>`,
					SYSTEM_TTL_LONG_MS,
				);
				return;
			}
			await postRelayBlacklist("add", relay);
		},
	},
	{
		// The way back, and the reason it exists where /censor's instance list has no
		// counterpart: a blocked relay costs REACH for as long as it is listed. Every
		// message that only lived there is one this instance now cannot see, so the
		// person who typed the block has to be able to undo it from the same box, the
		// moment they realise they were wrong about it.
		name: "unblacklist",
		admin: true,
		async run(arg) {
			// "all" empties the list - a word rather than a host, and no relay is called that
			if (String(arg || "").trim().toLowerCase() === "all") {
				await postRelayBlacklist("clear", "");
				return;
			}
			const relay = relayKey(arg);
			if (!relay) {
				appendSystem(t("system.unblacklist_usage"));
				return;
			}
			await postRelayBlacklist("remove", relay);
		},
	},
	{
		name: "clear",
		run() {
			// filter out everything up to now; new messages (ts >= cutoff) repopulate.
			clearedBefore = Math.floor(Date.now() / 1000);
			rerenderTerminal();
			appendSystem(t("system.cleared"));
		},
	},
	{
		// Where you are, expressed as the four bands the location-note draft offers -
		// so "what am I local to" and "where can I leave a note" answer with the same
		// geography rather than two views of it. Purely local: nothing is sent, and
		// the reply is an ephemeral system line only you ever see.
		name: "local",
		run() {
			if (!getLocationServicesEnabled()) {
				appendSystemRich(t("system.local_needs_location"), SYSTEM_TTL_LONG_MS);
				return;
			}

			const show = (lat, lon) => {
				// coarsest last: the list reads as zooming out from where you're stood
				const lines = Object.keys(NOTE_SCOPE_KEYS)
					.map(Number)
					.sort((a, b) => b - a)
					.map((len) => {
						const span = formatDistance(geohashCell("0".repeat(len)).spanKm);
						// the leading space matters: linkify only makes "#geo" tappable when
						// something precedes it, and these become join buttons
						return `${t(NOTE_SCOPE_KEYS[len])}, ${span}, #${encodeGeohash(lat, lon, len)}`;
					});
				pushSystem(
					`<span class="ts">${richBody([`${t("system.local_header")}:`, ...lines].join("\n"))}</span>`,
					SYSTEM_TTL_LONG_MS,
				);
			};

			// the watch already has a recent fix most of the time; only fall back to a
			// one-shot when it doesn't (just switched on, or indoors and still trying)
			if (geoFix && Date.now() - geoFix.at <= GEO_FIX_TTL_MS) {
				show(geoFix.lat, geoFix.lon);
				return;
			}
			if (!navigator.geolocation) {
				appendSystem(t("system.location_failed"));
				return;
			}
			appendSystem(t("notes.locating"));
			navigator.geolocation.getCurrentPosition(
				(pos) => {
					geoFix = { lat: pos.coords.latitude, lon: pos.coords.longitude, at: Date.now() };
					show(geoFix.lat, geoFix.lon);
				},
				() => appendSystem(t("system.location_failed")),
				{ enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
			);
		},
	},
	{
		// A nip-05 identity for a zap. LOCAL on purpose, and that is the whole feature.
		//
		// This was !donate on the global bot, reachable from any client on the network.
		// A patron identity is bound to the pubkey that asks for it, and native bitchat
		// mints a burner key, discards the old one, and offers no way to export an
		// nsec - so the identity outlived the only key that could ever use it. Here, the
		// key is one you can keep and export.
		//
		// It is a ZAP of the operator now, not an invoice from our own server. The zap
		// request is signed by your key and carries the name you want; the operator's
		// lightning service publishes a receipt once it is paid, and the api, watching
		// for those, makes you a patron. The money never passes through glub.
		//
		// The invoice still goes to the channel as your ".bot", so anyone present can
		// pay it: a donation can be a gift, and the identity still goes to the key that
		// signed the request.
		name: "donate",
		async run(arg) {
			if (!focusedGeo) {
				appendSystem(t("system.needs_channel"));
				return;
			}
			if (!apiAvailable) {
				appendSystem(t("system.donate_no_api"));
				return;
			}
			appendSystem(t("system.donate_asking"));
			let cfg = null;
			try {
				const res = await fetch(`${API_BASE}/api/patron/donate`, { cache: "no-store" });
				cfg = res.status === 429 ? { status: "throttled" } : await res.json();
			} catch {}
			if (cfg?.status === "throttled") {
				appendSystem(t("system.donate_throttled"));
				return;
			}
			if (!cfg?.ok) {
				appendSystem(t(cfg?.status === "unconfigured" ? "system.donate_off" : "system.donate_failed"));
				return;
			}
			const domain = cfg.domain || "glub.chat";
			const pk = String(identity.pk || "").toLowerCase();
			const was = await fetchPatronOf(pk);
			// the name asked for: what was typed after /donate, or your chat name
			const wanted = cleanNip05Name(String(arg || "").trim() || name || "");
			const tags = [];
			if (wanted) tags.push(["nip05", wanted]);
			// where to say thank you; a named channel is not a place, and stays out of it
			if (/^[0-9b-hjkmnp-z]{1,12}$/.test(focusedGeo)) tags.push(["g", focusedGeo]);
			let r;
			try {
				r = await zapInvoice({
					address: cfg.address,
					sats: Number(cfg.sats),
					pubkey: cfg.pubkey,
					relays: cfg.relays || [],
					comment: `${domain} patron`,
					sign: (ev) => signNostrEvent(ev, identity.sk),
					extraTags: tags,
				});
			} catch {
				appendSystem(t("system.donate_failed"));
				return;
			}
			// an address that takes payments but not zaps would be paid and publish no
			// receipt - money for nothing, which is exactly what this must never ask for
			if (!r.zap) {
				appendSystem(t("system.donate_off"));
				return;
			}
			const lead = was?.patron
				? t("system.donate_thanks", { sats: cfg.sats, id: `${was.name}@${domain}` })
				: t("system.donate_new", { sats: cfg.sats, domain });
			// the bolt11 alone on its own line: glub renders a bare invoice as a
			// tappable pay chip, and anything else gets something clean to copy
			transmit(`${lead}:\n\n${r.invoice}\n\n${t("system.donate_tail")}`, focusedGeo, botName());
			if (!was?.patron) watchForPatron(pk, domain);
		},
	},
	{
		// Your nip-05 on this instance: blank says what it is, a name renames it. The
		// same rename as the settings row and the bot's !nip05 - one implementation on
		// the server, three doors onto it.
		name: "nip05",
		async run(arg) {
			if (!apiAvailable) {
				appendSystem(t("system.donate_no_api"));
				return;
			}
			const pk = String(identity.pk || "").toLowerCase();
			const asked = cleanNip05Name(arg);
			if (!String(arg || "").trim()) {
				const now = await fetchPatronOf(pk);
				if (now?.patron) appendSystem(t("system.nip05_is", { id: `${now.name}@${now.domain}` }));
				else appendSystem(t("system.nip05_none"));
				return;
			}
			if (!asked) {
				appendSystem(t("settings.patron_invalid"));
				return;
			}
			let out;
			try {
				out = await postPatronRename(asked);
			} catch {
				out = { status: "failed" };
			}
			appendSystem(patronReplyFor(out, asked).text);
			if (out.ok) syncPatronRow();
		},
	},
	{
		// Make somebody a patron without a zap, or take it away. Admin only; the api
		// decides, the "*" in /help is only a hint (see the censor command below).
		name: "patron",
		admin: true,
		async run(arg) {
			const [who, wanted = ""] = String(arg || "").trim().split(/\s+/);
			if (!who) {
				appendSystem(t("system.patron_usage"));
				return;
			}
			await postAdminPatron("grant", who, cleanNip05Name(wanted));
		},
	},
	{
		name: "unpatron",
		admin: true,
		async run(arg) {
			const who = String(arg || "").trim();
			if (!who) {
				appendSystem(t("system.unpatron_usage"));
				return;
			}
			await postAdminPatron("revoke", who, "");
		},
	},
	{
		// Add a term to the censor list. Admin only, additions only.
		//
		// Nothing about moderation on nostr itself - that is the relays' business and
		// not ours to claim. This governs what THIS client renders, which is the only
		// thing we actually control.
		//
		// Additions only, deliberately. Removing and listing are a text editor's job on
		// a file the operator already has; putting them here would mean a command that
		// can empty the filter. Appending is the operation you want in the moment,
		// because somebody is saying something now, and it is the one that does no
		// damage if it goes wrong.
		//
		// The term reaches other people on their next load, not immediately. That is
		// the accepted cost of the file being the distribution mechanism.
		//
		// ADMIN-GATED IN THE LISTS, and that is a narrower claim than the `hidden` flag
		// this once had. Hidden was abandoned because the completion menu was built from
		// the same array and did not know about it, so the command was offered anyway
		// with a description that did not exist - half-hidden, which is worse than
		// either. Both surfaces now read one predicate (see visibleCommands), so they
		// cannot disagree again.
		//
		// DISPATCH IS NOT GATED. Typing it still runs it, whoever you are, and the api
		// answers - because the client's idea of who is an admin is a hint that fails
		// closed, and an admin whose probe did not land would otherwise be told their
		// own command does not exist. "You are not an admin" from the endpoint that
		// actually decides is the better answer, and it is the one this has always
		// given.
		// NO LONGER admin-gated in the lists. Everybody has a censor list now - their
		// own - so the command exists for everybody, and what it WRITES TO depends on
		// whether you can write to the instance's file (see censorEditsInstance). The
		// `*` marker is gone with the gate: a command that means something for every
		// reader is not an admin command, even though one of its two behaviours is.
		name: "censor",
		async run(arg) {
			// THE LOCAL PATH FIRST, because it is the one almost everybody takes and it
			// needs no network at all. An admin with developer mode off lands here too,
			// deliberately: that is how an operator mutes a word for themselves without
			// making the decision for the whole instance.
			// NO ARGUMENT: your own list, in every mode. It is a list you can edit, so the
			// first thing to know is what is on it - and the settings tip promises exactly
			// this to everyone. An admin in developer mode, whose /censor <word> writes the
			// INSTANCE's list instead, is shown their own list too, with a line saying where
			// an added word would go; it used to get only the usage line, which made the
			// tip look wrong to the one person most likely to check it.
			// PAUSE / RESUME: your own list, in every mode (an admin in developer mode
			// included - the instance's list has no pause, only the built-in filter's
			// setting). Unquoted only: /censor "pause" still censors the word.
			const verb = parseCensorArg(arg);
			if (!verb.exact && (verb.term.toLowerCase() === "pause" || verb.term.toLowerCase() === "resume")) {
				const pause = verb.term.toLowerCase() === "pause";
				if (!censorLocal.length) {
					appendSystem(t("system.censor_local_empty"));
					return;
				}
				setCensorLocalPaused(pause);
				appendSystem(t(pause ? "system.censor_local_paused" : "system.censor_local_resumed", { n: censorLocal.length }));
				return;
			}
			if (!parseCensorArg(arg).term) {
				const toInstance = censorEditsInstance();
				if (!censorLocal.length) {
					appendSystem(t("system.censor_local_empty"));
				} else {
					pushSystem(
						`<span class="ts">${escapeHtml(t(censorLocalPaused ? "system.censor_local_list_paused" : "system.censor_local_list", { n: censorLocal.length }))}\n${escapeHtml(localCensorSorted().join("\n"))}</span>`,
						SYSTEM_TTL_REVIEW_MS,
					);
				}
				if (toInstance) appendSystem(t("system.censor_instance_mode"));
				return;
			}
			if (!censorEditsInstance()) {
				const { term } = parseCensorArg(arg);
				const res = addLocalCensor(term);
				if (res === "full") {
					appendSystem(t("system.censor_local_full", { max: CENSOR_LOCAL_MAX }));
					return;
				}
				if (res === "known") {
					appendSystem(t("system.censor_local_known", { term }));
					return;
				}
				const also = derivedForm(term);
				appendSystem(also
					? t("system.censor_local_added_also", { term, also })
					: t("system.censor_local_added", { term }));
				// added to a paused list hides nothing yet - say so, or it looks broken
				if (censorLocalPaused) appendSystem(t("system.censor_local_paused_note"));
				return;
			}
			// QUOTES MEAN VERBATIM.
			//
			// Unquoted, a term is tidied the way it always was - trimmed, runs of
			// whitespace collapsed - because that is what you want when you type a word
			// and the shell of a chat box hands you whatever spacing you happened to
			// leave. Quoted, none of that happens: `/censor " - "` is asking for the
			// spaces as much as the dash, and `/censor "   -  "` is asking for exactly
			// that much of them.
			//
			// There is no way to express "leading space" without a quoting rule, and no
			// way to guess which one somebody meant - so the quotes are the whole
			// signal, and the flag rides all the way to the file so the round trip
			// cannot quietly tidy it back up again.
			const { term, exact } = parseCensorArg(arg);
			if (!term) {
				appendSystem(t("system.censor_usage"));
				return;
			}
			if (!apiAvailable) {
				appendSystem(t("system.censor_no_api"));
				return;
			}
			let out;
			try {
				const body = new TextEncoder().encode(JSON.stringify({ term, exact }));
				const url = new URL(`${API_BASE}/api/censor`, location.href).toString();
				const authorization = await nip98Header({ url, method: "POST", bytes: body, sk: identity.sk });
				const res = await fetch(url, {
					method: "POST",
					headers: { "Content-Type": "application/json", Authorization: authorization },
					body,
				});
				out = await res.json().catch(() => ({ status: "failed" }));
				// 401 and 403 are DIFFERENT problems and must not share a message. 403
				// is "we know who you are and you are not an admin". 401 is "we could
				// not tell who you are at all" - a clock, a stale tab, or a proxy that
				// rewrote the url the signature covers. Reporting the second as the
				// first sent an operator hunting through an allow-list that was correct
				// the whole time.
				if (res.status === 401) out.status = "unverified";
				else if (res.status === 403) out.status = "forbidden";
			} catch {
				out = { status: "failed" };
			}
			if (out.status === "unverified") {
				appendSystem(t("system.censor_unverified"));
				return;
			}
			if (out.status === "forbidden") {
				// name the key the server judged. Without it "you're not an admin" sends
				// somebody re-running !auth over and over against an allow-list that
				// already holds a DIFFERENT key of theirs - which is the one failure
				// this message cannot help with unless it says which key it means.
				// Two different problems wear the same refusal, and the count tells them
				// apart: an EMPTY list means the server is not reading the file that was
				// edited - wrong path, wrong checkout, or never restarted - while a list
				// with entries means this key is simply not one of them. Saying which
				// saves a trip to the server to find out.
				const seen = typeof out.pubkey === "string" ? out.pubkey.slice(0, 8) : "";
				const n = Number.isFinite(out.authorized) ? out.authorized : -1;
				if (!seen) appendSystem(t("system.censor_forbidden"));
				else if (n === 0) appendSystem(t("system.censor_forbidden_empty", { key: seen }));
				else if (n > 0) appendSystem(t("system.censor_forbidden_of", { key: seen, n }));
				else appendSystem(t("system.censor_forbidden_as", { key: seen }));
				return;
			}
			if (out.status === "added" || out.status === "known") {
				// applied here too, so the admin who added it sees it working at once -
				// including to what is already on screen, which is the part that used to
				// be quietly missing (see learnCensorWords)
				learnCensorWords([term]);
				// Say what it will ALSO match. `/censor "z*o.rb"` now blocks "zorb" as
				// well - that is what the operator meant, but a rule you were not told
				// about is a rule you cannot check, and the next thing they type is the
				// spelling they think they blocked.
				const also = derivedForm(term);
				if (out.status !== "known" && also) appendSystem(t("system.censor_added_also", { term, also }));
				else appendSystem(t(out.status === "known" ? "system.censor_known" : "system.censor_added", { term }));
				return;
			}
			appendSystem(t("system.censor_failed"));
		},
	},
	{
		// REMOVES FROM YOUR OWN LIST ONLY, whoever you are - including an admin with
		// developer mode on, whose /censor writes to the instance.
		//
		// That asymmetry is deliberate rather than an omission. The instance's list is
		// append-only by design (see the note on addWords: a command that can empty the
		// filter is a command somebody empties), and it is distributed by a file the
		// operator already has a text editor for. Making /uncensor quietly reach it
		// would hand every admin a one-line way to unfilter the whole instance from a
		// chat box. So it stays local, and says so when there is nothing of yours to
		// remove - rather than appearing to have failed at something it never tried.
		name: "uncensor",
		run(arg) {
			const raw = String(arg || "").trim();
			// "all" wipes, and prints what it removed. A personal list is small and the
			// echo is the undo: the terms are right there to paste back. Nothing else
			// in here asks for a confirmation it cannot honour, and a modal for a local
			// list of a dozen words would be worse than the line it replaces.
			if (raw.toLowerCase() === "all" || raw === "*") {
				const wiped = clearLocalCensor();
				const n = wiped.length;
				if (!n) {
					appendSystem(t("system.censor_local_empty"));
					return;
				}
				pushSystem(
					// sorted like every other view of it, and given the same reading time:
					// this echo IS the undo, so it is on screen to be read and copied back
					`<span class="ts">${escapeHtml(t("system.uncensor_all", { n }))}\n${escapeHtml([...wiped].sort((a, b) => a.localeCompare(b)).join("\n"))}</span>`,
					SYSTEM_TTL_REVIEW_MS,
				);
				return;
			}
			const { term } = parseCensorArg(arg);
			// NO ARGUMENT: the list, and then how to act on it.
			//
			// "usage: /uncensor <term>" on its own is an answer to a question nobody asked.
			// Somebody who types /uncensor and stops there is not confused about the
			// syntax, they are trying to remember what is on the list - so the list is the
			// answer and the usage line is the footnote, which is why it goes underneath
			// with a blank line between rather than on top.
			//
			// An EMPTY list gets the empty notice alone. There is nothing to print and
			// nothing to remove, and the usage for a command with no valid argument left
			// would be the one line least worth reading; censor_local_empty already says
			// the useful thing, which is how to put something on it.
			if (!term) {
				if (!censorLocal.length) {
					appendSystem(t("system.censor_local_empty"));
					return;
				}
				pushSystem(
					`<span class="ts">${escapeHtml(
						[
							t("system.uncensor_list", { n: censorLocal.length }),
							...localCensorSorted(),
							"",
							t("system.uncensor_usage"),
						].join("\n"),
					)}</span>`,
					SYSTEM_TTL_REVIEW_MS,
				);
				return;
			}
			if (!removeLocalCensor(term)) {
				appendSystem(t("system.uncensor_absent", { term }));
				return;
			}
			appendSystem(t("system.uncensor_removed", { term }));
		},
	},
	{
		name: "join",
		run(arg) {
			// join any literal channel string - case and spaces preserved. This
			// reaches names the "#channel" composer syntax can't: ones with spaces,
			// or ones that would otherwise be read as a command. A leading "#" is
			// optional. Non-geocodable channels fall back to the global relay set
			// (see the try/catch in enterRelayMode).
			// "%name" keeps its prefix - it is the key for the other transport, not decoration
			const raw = arg.trim();
			const channel = (isNamedChannel(raw) ? parseChannelArg(raw) : raw.replace(/^#/, "").trim()).slice(0, MAX_CHANNEL_LEN);
			if (!channel) {
				appendSystem(t("system.join_usage"));
				return;
			}
			focusChannel(channel);
		},
	},
	{
		name: "unclear",
		run() {
			// drop the /clear cutoff so anything still in the buffer reappears.
			clearedBefore = 0;
			rerenderTerminal();
			appendSystem(t("system.uncleared"));
		},
	},
	{
		name: "weather",
		// posts weather as your ".bot" for the current channel's geohash, or for a
		// place / "lat,lon" given as an argument (open-meteo, no key). Posting needs
		// a channel to send into; the location can be the arg or this channel.
		async run(arg) {
			if (!focusedGeo) {
				appendSystem(t("system.needs_channel"));
				return;
			}
			const loc = await resolveBotLocation(arg);
			if (!loc) return;
			try {
				const w = await fetchConditions(loc.lat, loc.lon);
				if (typeof w.tempC !== "number") throw new Error("no data");
				const { text, emoji } = wmoDescribe(w.code, w.isDay);
				const tempF = Math.round((w.tempC * 9) / 5 + 32);
				const wind = typeof w.windKmh === "number" ? `\nwind ${Math.round(w.windKmh)}km/h` : "";
				transmit(`${loc.label}:\n\n${emoji} ${text}\n${Math.round(w.tempC)}°c, ${tempF}°f${wind}`, focusedGeo, botName());
			} catch {
				appendSystem(t("system.weather_failed"));
			}
		},
	},
	{
		name: "time",
		// posts local time (12h + 24h + utc offset) as your ".bot" for the current
		// channel, or a place / "lat,lon" argument, resolved from its timezone.
		async run(arg) {
			if (!focusedGeo) {
				appendSystem(t("system.needs_channel"));
				return;
			}
			const loc = await resolveBotLocation(arg);
			if (!loc) return;
			try {
				const { timezone, isDay } = await fetchConditions(loc.lat, loc.lon);
				if (!timezone) throw new Error("no tz");
				const d = new Date();
				const t12 = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true })
					.format(d)
					.toLowerCase();
				const t24 = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
				const offParts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "shortOffset" }).formatToParts(d);
				const off = (offParts.find((p) => p.type === "timeZoneName")?.value || "utc").replace("GMT", "utc");
				// ☀️/🌙 reflects whether it's day or night at the location right now
				const glyph = isDay ? "☀️" : "🌙";
				transmit(`${loc.label}:\n\n${glyph} ${t12}, ${t24}\n${off}, ${timezone.toLowerCase()}`, focusedGeo, botName());
			} catch {
				appendSystem(t("system.time_failed"));
			}
		},
	},
	{
		// Ask the room something. Like a board this is a side channel object rather
		// than a message, so it exists only for clients that speak it - and unlike a
		// board it is answered by everybody rather than by one opponent.
		name: "poll",
		run(arg) {
			pollStart(arg);
		},
	},
	{
		// "/me waves" sends "* waves *" - the emote form every bitchat client already
		// draws as an action line (see isActionMessage) - into the room you are in, the
		// way a typed message would go.
		name: "me",
		run(arg) {
			const action = String(arg || "").trim();
			if (!action) {
				appendSystem(t("system.me_usage"));
				return;
			}
			const target = currentSendTarget();
			if (!target) {
				appendSystem(t("system.needs_channel"));
				return;
			}
			deliverToTarget(target, `* ${action} *`);
		},
	},
	{
		name: "roll",
		// dice roll posted as your ".bot". forms: /roll, /roll d20, /roll 3d6, /roll 100
		run(arg) {
			if (!focusedGeo) {
				appendSystem(t("system.needs_channel"));
				return;
			}
			const spec = arg.trim().toLowerCase() || "1d6";
			const m = spec.match(/^(?:(\d+)?d)?(\d+)$/); // "3d6" | "d20" | "100"
			let n = m && m[1] ? parseInt(m[1], 10) : 1;
			let sides = m ? parseInt(m[2], 10) : 0;
			if (!m || !(n >= 1) || !(sides >= 2)) {
				appendSystem(t("system.roll_usage"));
				return;
			}
			n = Math.min(n, 20); // caps keep the output (and abuse surface) sane
			sides = Math.min(sides, 1000);
			const rolls = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * sides));
			const sum = rolls.reduce((a, b) => a + b, 0);
			const detail = n > 1 ? `${rolls.join(", ")} = ${sum}` : `${rolls[0]}`;
			transmit(`🎲 ${n}d${sides}\n${detail}`, focusedGeo, botName());
		},
	},
	{
		name: "history",
		// /history @name (or an npub): everything of theirs this client can find
		run(arg) {
			const raw = String(arg || "").trim();
			if (!raw) return void appendSystem(t("system.history_usage"));
			const pk = resolvePerson(raw);
			if (pk === AMBIGUOUS) return void appendSystem(t("system.history_ambiguous", { name: clipText(raw, 24) }));
			if (!pk) return void appendSystem(t("system.history_unknown", { name: clipText(raw, 24) }));
			openHistory(pk);
		},
	},
	{
		name: "pay",
		// /pay <amount> [memo]: a token from the wallet, posted into this chat. In a
		// public channel it asks first (anyone reading can claim it); see postToken.
		async run(arg) {
			const m = String(arg || "").trim().match(/^(\d+)(?:\s+(.*))?$/);
			if (!m) {
				appendSystem(t("wallet.pay_usage"));
				return;
			}
			if (!payTarget()) {
				appendSystem(t("system.needs_channel"));
				return;
			}
			const amount = Number(m[1]);
			const memo = (m[2] || "").trim().slice(0, 100);
			const where = payTarget();
			// asked BEFORE the token is made: saying no should cost nothing
			if (where.public) {
				const yes = await askConfirm({
					title: t("wallet.pay_public_title"),
					preview: t("wallet.pay_public_note", { where: where.label, amount: formatAmount(amount, "sat") }),
					ok: t("wallet.pay_public_ok"),
				});
				if (!yes) return;
			}
			try {
				const W = await walletMod();
				const r = await W.createToken(amount, memo);
				if (where.public) transmit(r.token, where.geo);
				else guildSend(r.token);
			} catch (err) {
				const code = err && err.code;
				appendSystem(t(["insufficient", "bad_amount", "interrupted"].includes(code) ? `wallet.err_${code}` : "wallet.err_mint"));
			}
		},
	},
	{
		name: "8ball",
		// magic 8-ball. unlike the other broadcast commands it posts under your own
		// name (not your ".bot"), so it reads as a natural little dialogue - your
		// question as your message, then the ball answering: "🎱: answer".
		//
		// The answer is in YOUR language, which is the same language the question
		// beside it is in - the two travel as one message, so a channel that reads
		// one reads the other. A language we haven't translated falls back to
		// english rather than to nothing.
		run(arg) {
			if (!focusedGeo) {
				appendSystem(t("system.needs_channel"));
				return;
			}
			const q = arg.replace(/\s+/g, " ").trim();
			if (!q) {
				appendSystem(t("system.eightball_usage"));
				return;
			}
			const question = q.length > 120 ? q.slice(0, 120) + "..." : q;
			const answers = tList("system.eightball_answers");
			const answer = answers[Math.floor(Math.random() * answers.length)];
			transmit(`${question}\n\n🎱: ${answer}`, focusedGeo); // no ".bot" - defaults to your own name
		},
	},
	{
		name: "love",
		// "/love @them" is you against them; "/love @a @b" is two other people. The
		// verdict posts as your ".bot" rather than under your own name (unlike /8ball,
		// which is a dialogue you are half of) - it is a statement ABOUT two people,
		// and one of them is often you, so it should not read as you saying it.
		run(arg) {
			if (!focusedGeo) {
				appendSystem(t("system.needs_channel"));
				return;
			}
			const parts = parseLoveArgs(arg);
			if (!parts.length || parts.length > 2) {
				appendSystem(t("system.love_usage"));
				return;
			}
			// one name = you and them. Yourself is resolved through the same lookup so
			// "/love @me #tag" and "/love" behave identically to any other pair.
			const raw = parts.length === 2 ? parts : [`#${ownSuffix}`, parts[0]];
			const found = [];
			for (const token of raw) {
				const who = resolveLoveTarget(token);
				if (who === AMBIGUOUS) {
					appendSystem(t("system.love_ambiguous", { name: token.replace(/^@/, "") }));
					return;
				}
				if (!who) {
					// only ever about somebody we have watched talk - there is no pubkey
					// for a name nobody here has ever used.
					appendSystem(t("system.love_notfound", { who: token }));
					return;
				}
				found.push(who);
			}
			const handle = (p) => `@${whoSafeName(p.who)}#${p.tag}`;
			const [a, b] = found;
			// loving yourself is its own (unfailingly excellent) result rather than
			// whatever hashing a key against itself happens to produce.
			if (a.pubkey === b.pubkey) {
				const selves = tList("system.love_self");
				const line = selves[loveHash(a.pubkey, a.pubkey, "self") % selves.length];
				transmit(`💘 ${fill(line, { a: handle(a), pct: 100 })}`, focusedGeo, botName());
				return;
			}
			const pct = lovePercent(a.pubkey, b.pubkey);
			const pool = tList(`system.${lovePool(pct)}`);
			const line = pool[loveHash(a.pubkey, b.pubkey, "line") % pool.length];
			transmit(`💘 ${fill(line, { a: handle(a), b: handle(b), pct })}`, focusedGeo, botName());
		},
	},
	{
		name: "mute",
		run(arg) {
			// hide a channel from the global (unfocused) feed. session-only; you can
			// still open the channel directly to read it.
			const geo = parseChannelArg(arg);
			if (!geo) {
				appendSystem(t("system.mute_usage"));
				return;
			}
			mutedChannels.add(geo);
			rerenderTerminal();
			appendSystem(t("system.muted", { geo }));
		},
	},
	{
		name: "unmute",
		run(arg) {
			const raw = arg.trim();
			if (!raw) {
				// no arg -> list what's currently muted (or say there's nothing).
				if (!mutedChannels.size) {
					appendSystem(t("system.mute_none"));
					return;
				}
				const header = `${t("system.muted_header")}:`;
				const lines = [...mutedChannels].sort().map((g) => channelLabel(g));
				pushSystem(`<span class="ts">${escapeHtml([header, ...lines].join("\n"))}</span>`, SYSTEM_TTL_LONG_MS);
				return;
			}
			const geo = parseChannelArg(raw);
			if (!geo || !mutedChannels.has(geo)) {
				appendSystem(t("system.unmute_notmuted", { geo: geo || raw.replace(/^#/, "") }));
				return;
			}
			mutedChannels.delete(geo);
			rerenderTerminal();
			appendSystem(t("system.unmuted", { geo }));
		},
	},
	{
		name: "unblock",
		run(arg) {
			const raw = arg.trim().toLowerCase();
			if (!blockedPubkeys.size) {
				appendSystem(t("system.block_none"));
				return;
			}
			if (!raw) {
				// no arg -> list who's blocked, in the same @name#tag handle the block
				// message and the suggestions hand you, so what you read is what you type.
				const header = `${t("system.blocked_header")}:`;
				const lines = [...blockedPubkeys].map((pk) => `@${blockedName(pk)}#${pk.slice(-4)}`);
				pushSystem(`<span class="ts">${escapeHtml([header, ...lines].join("\n"))}</span>`, SYSTEM_TTL_LONG_MS);
				return;
			}
			if (raw === "all") {
				blockedPubkeys.clear();
				blockedNames.clear();
				saveBlocks();
				saveBlockNames();
				rerenderTerminal();
				if (usersGate.classList.contains("show")) openUsers();
				if (liveRoomAddress) renderLiveChat();
				if (notesGate.classList.contains("show")) renderNotes(); // their notes and reactions come back
				restoreUnblockedDms();
				appendSystem(t("system.unblocked_all"));
				return;
			}
			const found = resolveBlocked(raw);
			if (found === AMBIGUOUS) {
				appendSystem(t("system.unblock_ambiguous", { name: raw.replace(/^@/, "") }));
				return;
			}
			if (!found) {
				appendSystem(t("system.unblock_notblocked", { who: raw }));
				return;
			}
			unblockPubkey(found);
		},
	},
	{
		// THE UNDO for the popup's "block relay", and the only way back - which is why
		// it exists at all. The block itself is a button, so there is deliberately no
		// /blockrelay to pair with this: one verb, one place.
		//
		// Reaches YOUR list only, never the instance's. A relay the operator blacklisted
		// stays blocked and this says so rather than appearing to succeed - the same
		// asymmetry /uncensor has, for the same reason: the instance list is a file the
		// operator already has an editor for, and a chat box should not be a way to
		// unfilter a deployment.
		name: "unblockrelay",
		run(arg) {
			const raw = String(arg || "").trim();
			const mine = localBlockedRelays();
			if (!raw) {
				// no arg -> what you have blocked, alphabetically, with the usage under it.
				// The long TTL and the trailing blank line are /uncensor's, for the same
				// reason: this is a list somebody is reading and then typing from, so it
				// must not clear while they are still looking at it.
				if (!mine.length) {
					appendSystem(t("system.relayblock_none"));
					return;
				}
				const lines = [`${t("system.relayblock_header", { n: mine.length })}:`, ...mine, "", t("system.relayblock_usage")];
				pushSystem(`<span class="ts">${escapeHtml(lines.join("\n"))}</span>`, SYSTEM_TTL_LONG_MS);
				return;
			}
			if (raw.toLowerCase() === "all" || raw === "*") {
				if (!mine.length) {
					appendSystem(t("system.relayblock_none"));
					return;
				}
				setLocalBlockedRelays([]);
				applyRelayBlocks();
				appendSystem(t("system.relayblock_cleared", { n: mine.length }));
				return;
			}
			// Typed however they like - "soloco.nl", "wss://soloco.nl/", with a port -
			// because relayKey is the same notion of "the same endpoint" that put the
			// entry in the list in the first place.
			if (!removeLocalRelayBlock(raw)) {
				// Two different misses wear one refusal unless we tell them apart: a relay
				// you never blocked, and one the INSTANCE blocked, which you cannot undo.
				appendSystem(t(isRelayBlocked(raw) ? "system.relayblock_instance" : "system.relayblock_absent", { host: relayHost(raw) }));
				return;
			}
			applyRelayBlocks();
			appendSystem(t("system.relayblock_removed", { host: relayHost(raw), n: localBlockedRelays().length }));
		},
	},
	{
		name: "rotate",
		run(arg) {
			// no arg -> a fresh random keypair; a 1-4 char hex arg -> vanity #suffix.
			const suffix = arg.trim().toLowerCase();
			if (!suffix) {
				applyIdentity(regenerateIdentity());
				afterIdentityChange();
				appendSystem(t("system.rotated", { tag: ownSuffix }));
				return;
			}
			if (!/^[0-9a-f]{1,4}$/.test(suffix)) {
				appendSystem(t("system.rotate_badhex"));
				return;
			}
			rotateVanity(suffix);
		},
	},
	{
		// What the ["client", ...] tag on your signed events reads.
		//
		// The tag itself is a settings toggle; this is only its VALUE, so the two are
		// deliberately separate: turning the tag off and back on does not forget what
		// you called yourself. With the toggle off nothing is stamped at all, and the
		// command says so rather than letting you set a byline that is not being sent.
		name: "client",
		run(arg) {
			const raw = arg.trim();
			const say = (line) => {
				// The one thing worth interrupting for: a tag nobody will ever see.
				const off = getClientTagEnabled() ? "" : `\n${t("system.client_off")}`;
				appendSystem(line + off, SYSTEM_TTL_LONG_MS);
			};
			if (!raw) {
				say(t("system.client_now", { name: getClientTag() }) + `\n${t("system.client_usage", { max: CLIENT_TAG_MAX })}`);
				return;
			}
			if (/^(reset|default)$/i.test(raw)) {
				setClientTag("");
				say(t("system.client_default", { name: getClientTag() }));
				return;
			}
			// Empty AFTER sanitizing is not the same as empty: someone typed something,
			// and all of it was control codes or invisible padding. Sanitize FIRST and
			// bail, rather than handing it to setClientTag - an empty value there means
			// "reset", so passing one through would answer "that name is no good" by
			// silently throwing away the name you already had.
			const clean = sanitizeClientTag(raw);
			if (!clean) {
				appendSystem(t("system.client_usage", { max: CLIENT_TAG_MAX }));
				return;
			}
			setClientTag(clean);
			say(t("system.client_now", { name: getClientTag() }));
		},
	},
	{
		name: "flair",
		// pick a preset ambient effect for your line. Bare "/flair" lists them as
		// live-animated chips so you can see each one before choosing.
		run(arg) {
			const raw = arg.trim().toLowerCase();
			const esc = escapeHtml;
			if (!raw) {
				const current = outgoingFlair();
				const chips = (gated) => FLAIRS.filter((f) => flairIsGated(f) === gated).map((f) => flairChipHtml(f, f)).join(" ");
				pushSystem(
					[
						`<span class="ts">${esc(t("flair.header"))}</span>`,
						"",
						chips(false),
						"",
						// ...and the patrons' own, apart from the rest and grayed for whoever
						// cannot have them, so the answer arrives with the menu instead of after
						// picking something off it.
						`<span class="ts">── ${esc(t("settings.patron_group"))} ──</span>`,
						`<span class="${flairEligible(identity.pk) ? "" : "patronLocked"}">${chips(true)}</span>`,
						"",
						current
							? `<span class="ts">${esc(t("flair.current", { flair: current }))}</span>`
							: `<span class="ts">${esc(t("flair.none"))}</span>`,
						`<span class="ts">${esc(t("flair.usage"))}</span>`,
					].join("\n"),
					SYSTEM_TTL_LONG_MS,
				);
				return;
			}
			if (/^(off|clear|none|reset)$/.test(raw)) {
				setFlair("");
				appendSystem(t("flair.cleared"));
				return;
			}
			const f = flairName(raw);
			if (!f) {
				appendSystem(t("flair.unknown", { list: FLAIRS.join(", ") }));
				return;
			}
			// Refused HERE as well as at the renderer, and the difference matters: the
			// renderer stops it being drawn, this stops it being chosen silently. Setting
			// something that then does nothing, with no word about why, is the version of
			// this gate that reads as a bug.
			if (flairIsGated(f) && !flairEligible(identity.pk)) {
				appendSystem(t("flair.gated", { flair: f }));
				return;
			}
			setFlair(f);
			pushSystem(
				`<span class="ts">${esc(t("flair.saved", { flair: f }))}</span>\n` +
					flairChipHtml(f, t("flair.sample")),
				SYSTEM_TTL_LONG_MS,
			);
		},
	},
	{
		name: "format",
		// set/inspect your personal chat-line template. Bare "/format" prints the
		// placeholders + examples (each rendered live); "off" clears it.
		run(arg) {
			const raw = arg.trim();
			const esc = escapeHtml;
			// a live preview of `tpl` as your own line would render - flair included,
			// since that is part of what your line looks like (see formatPreviewHtml)
			const preview = (tpl) => formatPreviewHtml(tpl);

			if (!raw) {
				const current = getFormatTemplate();
				const rows = [
					`<span class="ts">${esc(t("format.header"))}</span>`,
					"",
					`<span class="ts">${esc(t("format.placeholders"))}</span>`,
					`<span class="ts">{name}</span>  ${esc(t("format.ph_name"))}`,
					`<span class="ts">{tag}</span>   ${esc(t("format.ph_tag"))}`,
					`<span class="ts">{msg}</span>   ${esc(t("format.ph_msg"))}`,
					"",
					`<span class="ts">${esc(t("format.examples"))}</span>`,
				];
				for (const ex of FORMAT_EXAMPLES) {
					rows.push(`<span class="ts">/format ${esc(ex)}</span>`, preview(ex));
				}
				rows.push(
					"",
					current
						? `<span class="ts">${esc(t("format.current"))}</span> <span class="ts">${esc(current)}</span>`
						: `<span class="ts">${esc(t("format.none"))}</span>`,
					`<span class="ts">${esc(t("format.usage"))}</span>`,
				);
				pushSystem(rows.join("\n"), SYSTEM_TTL_LONG_MS);
				return;
			}

			if (/^(off|clear|reset|none)$/i.test(raw)) {
				setFormatTemplate("");
				appendSystem(t("format.cleared"));
				return;
			}
			const tpl = sanitizeFormatTemplate(raw);
			if (!tpl) {
				appendSystem(t("format.too_long", { max: FMT_MAX }));
				return;
			}
			setFormatTemplate(tpl);
			pushSystem(`<span class="ts">${esc(t("format.saved"))}</span>\n${preview(tpl)}`, SYSTEM_TTL_LONG_MS);
		},
	},
	{
		name: "colors",
		// a local reference card for the "&"-code chat formatting: every code with a
		// live preview (the &k/&g/&z rows actually animate, driven by the shared loops).
		run() {
			const esc = escapeHtml;
			const code = (c) => `<span class="ts">&amp;${esc(c)}</span>`; // dim literal "&x" label
			const preview = (raw) => renderFormat(raw, (s) => esc(s)); // rendered through the real formatter
			// color code -> Minecraft name; the name is previewed IN its own color.
			const COLOR_NAMES = {
				"0": "black", "1": "dark blue", "2": "dark green", "3": "dark aqua",
				"4": "dark red", "5": "dark purple", "6": "gold", "7": "gray",
				"8": "dark gray", "9": "blue", a: "green", b: "aqua", c: "red",
				d: "light purple", e: "yellow", f: "white",
			};
			const colorRows = Object.entries(COLOR_NAMES).map(([c, name]) => `${code(c)}  ${preview(`&${c}${name}`)}`);
			const styleRows = [
				`${code("l")}  ${preview("&lbold")}`,
				`${code("o")}  ${preview("&oitalic")}`,
				`${code("n")}  ${preview("&nunderline")}`,
				`${code("m")}  ${preview("&mstrikethrough")}`,
				`${code("k")}  ${preview("&kobfuscated")}`,
				`${code("g")}  ${preview("&grainbow")}  <span class="ts">${esc(t("colors.wildcard"))}</span>`,
				`${code("z")}  ${preview("&zrainbow")}  <span class="ts">${esc(t("colors.always_rainbow"))}</span>`,
				`${code("r")}  <span class="ts">${esc(t("colors.reset"))}</span>`,
			];
			const html =
				`<span class="ts">${esc(t("colors.header"))}</span>\n\n` +
				colorRows.join("\n") + "\n\n" +
				styleRows.join("\n") + "\n\n" +
				`<span class="ts">${esc(t("colors.stack"))}</span>\n` +
				`${code("4")}${code("c")}${code("6")}${code("e")}${code("a")}${code("9")}${code("d")}  ${preview("&4r&ca&6i&en&ab&9o&dw")}\n\n` +
				`<span class="ts">${esc(t("colors.escape"))}</span>`;
			pushSystem(html, SYSTEM_TTL_LONG_MS);
		},
	},
	{
		// Somebody's feed - what "view feed" on their card opens - without the card.
		//
		// What somebody's follows have been posting. Reaching either
		// needed the person in front of you - a message to tap, then their card - so
		// somebody who had not spoken since you arrived was out of reach, and your own
		// feed had no route at all, because nothing on your screen carries a handle
		// for you to tap.
		//
		// The argument goes through resolvePerson, so it takes every shape a person is
		// ever shown as ("@bob", "bob", "@bob#4e2a", "#4e2a") as well as every shape
		// they are copied as (an npub, an nprofile, a nostr: uri, raw hex). Two people
		// called bob is answered by saying so rather than by picking one - opening the
		// wrong person's feed is a quiet way to be wrong.
		name: "feed",
		run(arg) {
			const raw = arg.trim();
			if (!raw) {
				openFeedFor(identity.pk);
				return;
			}
			const found = resolvePerson(raw);
			if (found === AMBIGUOUS) {
				appendSystem(t("system.person_ambiguous", { name: raw.replace(/^@/, "") }));
				return;
			}
			if (!found) {
				appendSystem(t("system.person_unknown", { who: clipText(raw, 24) }));
				return;
			}
			openFeedFor(found);
		},
	},
	{
		// Somebody's card by key rather than by tapping them.
		//
		// Every other way in needs the person to be in front of you: a message in the
		// log, or a row in the users list. So there was no way to look up somebody you
		// had been handed an npub for - from another client, a bio, a note - which is
		// exactly when you most want to see who they are before answering them.
		//
		// Bare opens your own card, which is where your npub lives in a form you can
		// copy.
		name: "profile",
		run(arg) {
			const raw = arg.trim();
			// the card is the profile feature: with profiles off it has a name, a key
			// and nothing else, so say why rather than opening an empty one.
			if (!profilesActive()) {
				appendSystemRich(t("system.profile_needs_profiles"), SYSTEM_TTL_LONG_MS);
				return;
			}
			if (!raw) {
				openProfileCard(identity.pk);
				return;
			}
			const pubkey = pkHexFromKey(raw);
			if (!pubkey) {
				appendSystem(t("system.profile_badkey", { key: clipText(raw, 24) }));
				return;
			}
			openProfileCard(pubkey);
		},
	},
	{
		// The public channels page by hand: the list the global feed turns into when it is
		// drowning in noise, opened whenever you want it. [EXIT] closes it.
		name: "channels",
		run() {
			openChannelsPage();
		},
	},
	{
		// The global feed by hand, from anywhere, even while the busy verdict has the
		// public channels page up. /channels brings the page back.
		name: "global",
		run() {
			openGlobalFeed();
		},
	},
	{
		name: "help",
		run() {
			// A table read down a phone screen, laid out exactly like the bot's !help
			// (api/bot.mjs): names padded to a common width so every description shares
			// one column, two spaces between rather than a dash - the padding is
			// already the separator, and " - " was three characters of every row's
			// budget on the surface with the least room to spare.
			//
			// The descriptions are kept inside HELP_LINE_BUDGET for the same reason
			// they are over there: a row that wraps breaks the column the next one
			// starts from, and the list stops reading as a list.
			const shown = visibleCommands().sort((a, b) => a.name.localeCompare(b.name));
			// measured off the rendered LABEL, not the bare name, and off the rows
			// ACTUALLY shown: the admin marker is a character wide, and an admin's list
			// has different members to everybody else's, so a width taken from the whole
			// table would put one of the two lists a column out.
			const width = Math.max(...shown.map((c) => commandLabel(c).length));
			const lines = shown.map((c) => commandLabel(c).padEnd(width) + "  " + commandDesc(c.name));
			// only when there is something marked - a legend for a symbol that does not
			// appear on any row is a line explaining nothing
			const legend = shown.some((c) => c.admin) ? ["", t("system.commands_admin_legend")] : [];
			// header in the * emote * style, blank line, then the aligned list
			const header = `${t("system.commands_header")}:`;
			// persist longer than a status blip - give the reader time to scan it.
			pushSystem(`<span class="ts">${escapeHtml([header, "", ...lines, ...legend].join("\n"))}</span>`, SYSTEM_TTL_LONG_MS);
		},
	},
];

// The one call both /blacklist and /unblacklist make.
//
// Shared rather than written twice because the interesting half is the REFUSALS, and
// those are identical: 401 and 403 are different problems wearing the same shape, and
// the last time two commands each owned a copy of that handling one of them drifted.
// See the /censor path, whose wording these reuse - nothing in them is about censoring.
// After /donate: the zap lands whenever somebody pays it, and the api grants the
// name the moment it sees the receipt. Asked every few seconds for a while, so the
// person who typed /donate is told without having to ask; quietly given up after
// that, because an invoice nobody pays is not an error.
let patronWatch = 0;
function watchForPatron(pk, domain) {
	const run = ++patronWatch;
	const until = Date.now() + 20 * 60_000;
	const tick = async () => {
		if (run !== patronWatch || pk !== String(identity.pk || "").toLowerCase() || Date.now() > until) return;
		const now = await fetchPatronOf(pk);
		if (run !== patronWatch) return;
		if (now?.patron) {
			appendSystem(t("system.donate_done", { id: `${now.name}@${now.domain || domain}` }), SYSTEM_TTL_LONG_MS);
			syncPatronRow();
			refreshClaims({ base: API_BASE, force: true }).then(claimsArrived); // unlock what is theirs now
			return;
		}
		setTimeout(tick, 6000);
	};
	setTimeout(tick, 6000);
}

async function postAdminPatron(action, who, wanted) {
	if (!apiAvailable) {
		appendSystem(t("system.censor_no_api"));
		return;
	}
	// an npub, an nprofile, hex, or @name for somebody on screen (see resolvePerson)
	const found = resolvePerson(who);
	const pubkey = typeof found === "string" && /^[0-9a-f]{64}$/.test(found) ? found : "";
	if (!pubkey) {
		appendSystem(t("system.patron_bad_key"));
		return;
	}
	let out;
	try {
		const body = new TextEncoder().encode(JSON.stringify({ action, pubkey, name: wanted }));
		const url = new URL(`${API_BASE}/api/admin/patron`, location.href).toString();
		const authorization = await nip98Header({ url, method: "POST", bytes: body, sk: identity.sk });
		const res = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: authorization },
			body,
		});
		out = await res.json().catch(() => ({ status: "failed" }));
		if (res.status === 401) out.status = "unverified";
		else if (res.status === 403) out.status = "forbidden";
	} catch {
		out = { status: "failed" };
	}
	const id = `${out.name}@${out.domain || "glub.chat"}`;
	switch (out.status) {
		case "unverified":
			return appendSystem(t("system.censor_unverified"));
		case "forbidden":
			return appendSystem(t("system.censor_forbidden"));
		case "bad-pubkey":
			return appendSystem(t("system.patron_bad_key"));
		case "granted":
			return appendSystem(t("system.patron_granted", { id }));
		case "renamed":
			return appendSystem(t("system.patron_renamed", { id, previous: out.previous }));
		case "already":
			return appendSystem(t("system.patron_already", { id }));
		case "taken":
			return appendSystem(t("system.patron_taken", { name: out.name || wanted }));
		case "revoked":
			return appendSystem(t("system.patron_revoked", { id }));
		case "absent":
			return appendSystem(t("system.patron_absent"));
		default:
			return appendSystem(t("system.patron_failed"));
	}
}

async function postRelayBlacklist(action, relay) {
	if (!apiAvailable) {
		appendSystem(t("system.censor_no_api"));
		return;
	}
	let out;
	try {
		const body = new TextEncoder().encode(JSON.stringify({ action, relay }));
		const url = new URL(`${API_BASE}/api/relayblacklist`, location.href).toString();
		const authorization = await nip98Header({ url, method: "POST", bytes: body, sk: identity.sk });
		const res = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: authorization },
			body,
		});
		out = await res.json().catch(() => ({ status: "failed" }));
		// 401 is "we could not tell who you are at all" - a clock, a stale tab, a proxy
		// that rewrote the url the signature covers. 403 is "we know, and you are not an
		// admin". Reporting the second as the first sends an operator hunting through an
		// allow-list that was correct the whole time.
		if (res.status === 401) out.status = "unverified";
		else if (res.status === 403) out.status = "forbidden";
	} catch {
		out = { status: "failed" };
	}
	if (out.status === "unverified") {
		appendSystem(t("system.censor_unverified"));
		return;
	}
	if (out.status === "forbidden") {
		// name the key the server judged, and how many it judged it against: an EMPTY
		// list means the api is not reading the file that was edited, a list with
		// entries means this key is simply not one of them
		const seen = typeof out.pubkey === "string" ? out.pubkey.slice(0, 8) : "";
		const n = Number.isFinite(out.authorized) ? out.authorized : -1;
		if (!seen) appendSystem(t("system.censor_forbidden"));
		else if (n === 0) appendSystem(t("system.censor_forbidden_empty", { key: seen }));
		else if (n > 0) appendSystem(t("system.censor_forbidden_of", { key: seen, n }));
		else appendSystem(t("system.censor_forbidden_as", { key: seen }));
		return;
	}
	// The server answers with the whole list's size, so the confirmation says what the
	// list IS rather than only what just happened to it.
	if (out.status === "added" || out.status === "known" || out.status === "removed" || out.status === "absent") {
		// Applied in THIS client immediately, so the admin who typed it sees it working
		// at once instead of on their next reload - the same courtesy /censor extends.
		// Only to ingest, though: the sockets we already hold stay open until then,
		// which the message says rather than leaves to be discovered.
		const live = blockedRelays().filter((r) => r !== relay);
		setBlockedRelays(out.status === "removed" || out.status === "absent" ? live : [...live, relay]);
		if (out.status === "added") appendSystem(t("system.blacklist_added", { relay, n: out.count }));
		else if (out.status === "known") appendSystem(t("system.blacklist_known", { relay }));
		else if (out.status === "removed") appendSystem(t("system.blacklist_removed", { relay, n: out.count }));
		else appendSystem(t("system.blacklist_absent", { relay }));
		return;
	}
	if (out.status === "cleared") {
		setBlockedRelays([]);
		appendSystem(out.cleared ? t("system.blacklist_cleared", { n: out.cleared, count: out.cleared }) : t("system.blacklist_empty"));
		return;
	}
	if (out.status === "notarelay") {
		appendSystem(t("system.blacklist_notarelay", { relay }));
		return;
	}
	if (out.status === "full") {
		appendSystem(t("system.blacklist_full", { max: out.max }));
		return;
	}
	appendSystem(t("system.blacklist_failed"));
}

// WHICH COMMANDS THIS READER IS SHOWN, and the one place both surfaces ask.
//
// /help and the "/" completion menu are two views of one list, and the last time they
// disagreed about it the menu offered a command whose description did not exist. So the
// filter lives here and neither of them owns a copy.
//
// Gated rows are removed rather than dimmed. A row nobody reading it can use is clutter,
// and it is the same rule the bot's !help follows - an admin command is not secret, but
// it is not an answer to "what can I do here" either.
function visibleCommands() {
	return COMMANDS.filter((c) => !c.admin || iAmAdmin);
}

// How a command's name is printed. A gated one wears a trailing "*", which by the filter
// above only ever appears in an admin's own output - nobody else has an admin row to
// mark. It saves an admin having to remember which of the commands they can see are ones
// nobody else can. Same marker, same reason, as the bot.
function commandLabel(c) {
	return `/${c.name}${c.admin ? "*" : ""}`;
}

// A line that is TRYING to be a command: a slash, then a word that starts with a
// letter, then whitespace or the end.
//
// The point of being fussy is that plenty of ordinary messages start with a slash
// and must still send. Requiring a leading letter lets "/123" through; requiring
// whitespace-or-end after the word lets any path through ("/home/user/notes",
// "/usr/bin/env"), since the character after the first word there is another slash;
// and a bare "/" or a doubled "//" fails on the first character. What is left is
// almost exactly the set of things a person meant as a command.
const COMMAND_ATTEMPT_RE = /^\/[a-z][a-z0-9_-]*(\s|$)/i;

// run a "/command ..." line locally. Returns true if the line was CONSUMED - either
// it ran, or it looked like a command and no such command exists, in which case it
// gets an error rather than being broadcast. Sending "/wordl" to a channel tells
// everyone there about your typo and does nothing you wanted; saying so locally is
// what every other client does and what the (until now unused) string was written
// for. Anything that isn't command-shaped returns false and sends as normal text.
function runCommand(raw) {
	const text = raw.trim();
	if (!text.startsWith("/")) return false;
	const [word, ...rest] = text.slice(1).split(/\s+/);
	const cmd = COMMANDS.find((c) => c.name === word.toLowerCase());
	if (!cmd) {
		if (!COMMAND_ATTEMPT_RE.test(text)) return false;
		appendSystem(t("system.unknown_command", { name: clipText(word.toLowerCase(), 24) }));
		return true;
	}
	cmd.run(rest.join(" ").trim());
	return true;
}

// suggest provider: a "/command" typed at the very start of the composer. unlike
// mentions this isn't gated to a focused channel - commands work anywhere.
function commandProvider(value, caret) {
	const before = value.slice(0, caret);
	const m = before.match(/^\/(\w*)$/);
	if (!m) return null;
	const query = m[1].toLowerCase();
	const items = visibleCommands()
		.filter((c) => c.name.startsWith(query))
		.sort((a, b) => a.name.localeCompare(b.name))
		.map((c) => ({
			insert: `/${c.name} `, // the "*" is a MARK, not part of what you type
			html: `<strong>${escapeHtml(commandLabel(c))}</strong>`,
			meta: escapeHtml(commandDesc(c.name)), // dim description in the reusable meta slot
		}));
	return { start: 0, end: caret, items };
}

// --- @mention (and future /command) autocomplete ----------------------------
// the same completion for "/flair <partial>", plus the "off" switch the command
// accepts. Each row previews the effect live, so you pick a look rather than a word.
function flairArgProvider(value, caret) {
	const before = value.slice(0, caret);
	const m = before.match(/^\/flair\s+(\S*)$/i);
	if (!m) return null;
	const query = m[1].toLowerCase();
	const current = getFlair();
	const names = [...FLAIRS.filter((f) => !flairIsGated(f)), "off", ...FLAIRS.filter(flairIsGated)];
	const locked = (n) => flairIsGated(n) && !flairEligible(identity.pk);
	// once the argument IS a whole name there is nothing left to complete, so don't
	// keep a popup open over the composer for a row that would be a no-op.
	if (names.includes(query)) return null;
	const items = names
		.filter((n) => n.startsWith(query))
		.map((n) => ({
			insert: n,
			// the name rides INSIDE a live chip, so the row previews the effect while
			// staying short enough not to be ellipsised on a phone.
			html:
				(n === "off"
					? `<strong>${escapeHtml(n)}</strong>`
					: `<span class="${flairClass(n)} flairChip${locked(n) ? " patronLocked" : ""}"><strong>${escapeHtml(n)}</strong></span>`) +
				(locked(n) ? ` <span class="sfx">- ${escapeHtml(t("settings.patron_group"))}</span>` : "") +
				(n === current ? ` <span class="sfx">- ${escapeHtml(t("system.theme_current"))}</span>` : ""),
		}));
	return { start: caret - m[1].length, end: caret, items };
}

// "/unblock <partial>": offer everyone you've blocked as the same @name#tag handle
// the block message hands you. Blocking someone removes them from the feed and the
// roster, so by the time you want to undo it there is nothing left on screen to
// copy an identifier from - this is where that information has to come back.
function unblockArgProvider(value, caret) {
	const before = value.slice(0, caret);
	const m = before.match(/^\/unblock\s+(\S*)$/i);
	if (!m) return null;
	if (!blockedPubkeys.size) return null; // the command itself already says so
	const query = m[1].toLowerCase().replace(/^[@#]/, "");
	const rows = [...blockedPubkeys].map((pk) => {
		const who = blockedName(pk);
		const tag = pk.slice(-4);
		return {
			insert: `@${who}#${tag}`, // unambiguous even when two people share a name
			who,
			tag,
			html: `@${escapeHtml(who)}<span class="sfx">#${escapeHtml(tag)}</span>`,
		};
	});
	// "all" is a real argument and easy to never discover, but it's noise when
	// there's only one person it could clear.
	if (rows.length > 1) {
		rows.push({
			insert: "all",
			who: "all",
			tag: "",
			html: `<strong>${escapeHtml(t("suggest.unblock_all"))}</strong>`,
			meta: t("suggest.unblock_all_meta", { count: rows.length }),
		});
	}
	const items = rows.filter((r) => !query || r.who.toLowerCase().startsWith(query) || r.tag.startsWith(query));
	return { start: caret - m[1].length, end: caret, items };
}

const suggest = createSuggest(suggestBox);

// the roster we can @-mention: everyone in the focused channel's "present" list
// (talkers), minus ourselves.
function mentionRoster() {
	if (!focusedGeo) return [];
	return [...talkers(focusedGeo).values()]
		.filter((u) => u.pubkey !== identity.pk)
		.map((u) => ({ who: u.who, tag: u.tag, color: u.color }));
}

// a "provider" inspects the text before the caret; if it's a trigger context it
// returns { start, end, items } - the range to replace and the ranked items.
// mentions: an "@word" at the caret, only while focused in a channel. Add more
// providers (e.g. a "/command" one) to SUGGEST_PROVIDERS; first with matches wins.
function mentionProvider(value, caret) {
	if (!focusedGeo) return null;
	const before = value.slice(0, caret);
	const m = before.match(/(?:^|\s)@(\S*)$/);
	if (!m) return null;
	const query = m[1].toLowerCase();
	const start = caret - m[1].length - 1; // index of the "@"
	const items = mentionRoster()
		.filter((u) => u.who.toLowerCase().startsWith(query))
		.sort((a, b) => a.who.toLowerCase().localeCompare(b.who.toLowerCase()))
		.map((u) => ({
			insert: `@${u.who} `,
			accent: u.color, // active-row highlight samples the user's own color
			html: `<span style="color:${u.color}">@${escapeHtml(u.who)}<span class="sfx">#${escapeHtml(u.tag)}</span></span>`,
		}));
	return { start, end: caret, items };
}

// the global composer is a channel picker, not a message box: in global mode any
// non-command input is a channel to JOIN, and this offers the active channels as
// live suggestions (filtered by what's typed). purely a helper - you can still
// type any channel, active or not, and join it. picking a row joins immediately,
// so this provider carries its own onPick instead of the default text-insert.
function channelProvider(value, caret) {
	if (focusedGeo) return null; // only in global mode
	// a guild composer is a message box, not a picker: focusedGeo is null in a guild
	// too, so without this the channel list would offer to send you somewhere else
	// from inside a closed room.
	if (focusedGuild) return null;
	const text = value.trimStart();
	if (text.startsWith("/")) return null; // commands win
	const query = text.trim().replace(/^[#%]/, "").toLowerCase();
	const items = activeChannels(8)
		.filter((c) => !query || c.geo.toLowerCase().startsWith(query))
		.map((c) => {
			// trailing the count, the way !top puts it after the rate. Only ever from
			// data already in hand - see channelFlag - so a row either has one or
			// doesn't, and no row costs a lookup to draw.
			const flag = channelFlag(c.geo);
			return {
				insert: c.geo, // unused (onPick joins), but kept for shape consistency
				geo: c.geo,
				html: `${escapeHtml(channelLabel(c.geo))}`,
				meta: t("suggest.here", { count: c.count }) + (flag ? ` ${flag}` : ""),
			};
		});
	// Enter joins exactly what you typed (so "#s" joins "#s", not the popular "#st"
	// it suggests); tap a row, Tab, or arrow onto it to pick one instead. That's the
	// shared behaviour for every suggestion list now - see suggest.js show().
	return { items, onPick: (item) => joinFromSuggest(item.geo) };
}

// join a channel chosen from the picker, clearing the composer + popup.
function joinFromSuggest(geo) {
	clearComposer();
	focusChannel(geo);
	setTimeout(() => chatInput.focus(), 0);
}

const SUGGEST_PROVIDERS = [commandProvider, flairArgProvider, unblockArgProvider, mentionProvider, channelProvider];

function refreshSuggest() {
	// Only ever for the box you are typing in. Things other than typing call this - the
	// admin check re-runs it when the answer changes, on a timer - and with the composer
	// not focused that used to pop the channel picker open on its own, where nothing
	// closed it: blur only fires for a box that had focus to lose.
	if (document.activeElement !== chatInput) {
		suggest.hide();
		return;
	}
	const value = chatInput.value;
	const caret = chatInput.selectionStart ?? value.length;
	for (const provider of SUGGEST_PROVIDERS) {
		const ctx = provider(value, caret);
		if (ctx && ctx.items.length) {
			const pick = ctx.onPick || ((item) => applySuggest(ctx.start, ctx.end, item.insert));
			suggest.show(ctx.items, pick);
			return;
		}
	}
	suggest.hide();
}

// replace [start, end) with the chosen completion, drop the caret after it, and
// re-evaluate (which closes the popup - there's now a trailing space).
function applySuggest(start, end, insert) {
	const value = chatInput.value;
	chatInput.value = value.slice(0, start) + insert + value.slice(end);
	autoGrowComposer(chatInput);
	const caret = start + insert.length;
	chatInput.focus();
	chatInput.setSelectionRange(caret, caret);
	refreshSuggest();
}

sendBtn.addEventListener("click", send);
chatInput.addEventListener("input", () => autoGrowComposer(chatInput));
chatInput.addEventListener("input", refreshSuggest);
chatInput.addEventListener("input", updateSendLabel);
// focusing the empty global composer surfaces the active-channels picker straight
// away (discovery before you even type); in a channel there's no channel picker.
chatInput.addEventListener("focus", () => {
	if (!focusedGeo) refreshSuggest();
});
chatInput.addEventListener("blur", () => suggest.hide());
chatInput.addEventListener("keydown", (e) => {
	if (suggest.handleKey(e)) return; // popup consumes nav/select/escape
	// shift+enter is a line break now that the box can hold one. Plain enter still
	// sends, so nothing about the one-line case changed. (A phone keyboard has no
	// shift, so pasting stays the way multi-line text arrives on mobile.)
	if (enterSends(e)) {
		e.preventDefault();
		send();
	}
});

// size #app from the *measured* visual viewport instead of trusting css viewport
// units. In installed/standalone mode iOS misreports 100dvh (the layout viewport
// gets stuck short after the keyboard has been open), which stranded the composer
// high above the bottom with a dead gap under it. visualViewport.height is the
// authoritative number: the full screen when idle (gap gone), and the above-
// keyboard height while typing (so the composer rides the keyboard structurally).
// The css 100dvh remains as the no-visualViewport fallback.
const appEl = document.getElementById("app");

// --- frosted composer --------------------------------------------------------------
//
// The composer is glass: the feed runs on underneath it, and it blurs what passes
// behind. For that the feed has to actually BE behind it, so it is pulled over the
// feed by its own height (a negative margin, see #composerWrap in the stylesheet) and
// the feed is padded by the same amount, keeping the newest line clear of it at the
// bottom. (The topbar stays a solid bar above the feed - see #topbar.)
//
// Measured, not fixed: the composer changes height with every line typed into it and
// every reply banner opened. When it grows while the reader is at the bottom, the
// feed is pinned again so the newest message rises with it instead of sliding under.
(() => {
	const cw = document.getElementById("composerWrap");
	if (!cw || typeof ResizeObserver === "undefined") return;
	let last = -1;
	const measure = () => {
		const bot = cw.offsetHeight;
		if (bot === last) return;
		last = bot;
		appEl.style.setProperty("--frost-bot", `${bot}px`);
		if (autoScroll) scheduleStick();
	};
	new ResizeObserver(measure).observe(cw);
	measure();
})();

// --- frosted topbar -----------------------------------------------------------------
// The same arrangement as the composer, at the other end, and only while the live
// banner is up (see .liveBanner + #topbar in the stylesheet for why only then). The
// topbar's height is measured into --frost-top; the stylesheet applies it only under
// the banner, so with the banner gone the topbar is the solid bar it always was.
(() => {
	if (!topbarEl || typeof ResizeObserver === "undefined") return;
	let last = -1;
	const measure = () => {
		const h = topbarEl.offsetHeight;
		if (h === last) return;
		last = h;
		appEl.style.setProperty("--frost-top", `${h}px`);
	};
	new ResizeObserver(measure).observe(topbarEl);
	measure();
})();

function fitViewport() {
	const vv = window.visualViewport;
	if (!vv) return;
	let h = Math.round(vv.height);
	// with no input focused there is no on-screen keyboard, so the app must fill
	// the whole layout viewport. standalone (home-screen) iOS can report a stale,
	// browser-chrome-sized vv.height at cold launch and never fire the corrective
	// resize, stranding the composer above a dead band where the url bar used to
	// be; the layout viewport is authoritative in that idle state. while typing,
	// vv.height is the one that knows about the keyboard, so it stays in charge.
	const ae = document.activeElement;
	const typing = !!ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable);
	if (!typing) {
		// the layout viewport is the truth when idle: ios keyboards never shrink it
		// (the reason vv.height governs while typing), and - measured on a real
		// device - it reports the standalone window honestly even when
		// vv.height goes stale. do NOT floor to screen.height here: in portrait
		// standalone ios gives the webview a window of screen minus the status bar,
		// so a screen-sized floor overflows the window and buries the composer.
		h = Math.max(h, Math.round(document.documentElement.clientHeight || 0), Math.round(window.innerHeight || 0));
	}
	// ios can also report a ZERO bottom safe-area in that same lying state - the
	// top inset stays honest - so with the app floored to the full screen the
	// composer sank into the home indicator. a notched phone (top inset > 0)
	// reporting no bottom inset in a home-screen app is that lie: supply the
	// indicator inset ourselves (34pt portrait / 21pt landscape). css takes it
	// via max(env(), var(--standalone-inset-b)), so an honest env() always wins
	// and browser/android layouts never see it.
	let standaloneInsetB = 0;
	if (navigator.standalone === true && Math.min(screen.width, screen.height) <= 500) {
		const ins = measuredInsets();
		if (ins.top > 20 && ins.bottom < 10) {
			standaloneInsetB = matchMedia("(orientation: portrait)").matches ? 34 : 21;
		}
	}
	document.documentElement.style.setProperty("--standalone-inset-b", `${standaloneInsetB}px`);
	appEl.style.height = `${h}px`;
	// expose the same measured height to the fixed DM panels so their bottom-
	// anchored composer rides above the keyboard too (see --vvh in the css).
	document.documentElement.style.setProperty("--vvh", `${h}px`);
	// and the topbar height, so the floating DM pill anchors just beneath it. Its
	// BOTTOM rather than its height: the live banner can sit above it in the flow, and
	// a pill anchored to the height alone would land on top of the topbar's own text.
	const tb = document.getElementById("topbar");
	if (tb) document.documentElement.style.setProperty("--topbar-h", `${tb.offsetTop + tb.offsetHeight}px`);
	// iOS pans the page to reveal a focused input; with the app sized to the
	// visible area the composer is already above the keyboard, so undo the pan.
	if (window.scrollY) window.scrollTo(0, 0);
	// ...and for a field that is NOT bottom-anchored, put back what the pan was for,
	// this time by scrolling the list it lives in rather than the whole page. After
	// the height above, so it measures the box the keyboard actually left behind.
	if (typing) keepFieldInView(ae);
	if (autoScroll) scrollToBottom();
	// ...and the same for the dm thread, but ONLY while it is pinned to the bottom.
	// This runs on every visualViewport resize and scroll, which on a phone is more or
	// less continuously, so unconditionally re-pinning here made a thread with history
	// impossible to read: every attempt to scroll up was undone within the frame.
	if (activeDmPubkey && dmGate.classList.contains("show") && dmPinned) scrollDmToBottom();
}

if (window.visualViewport) {
	window.visualViewport.addEventListener("resize", fitViewport);
	window.visualViewport.addEventListener("scroll", fitViewport);
	// standalone iOS corrects its viewport without always telling visualViewport,
	// so listen wider: window resize, returning from background, bfcache restores.
	window.addEventListener("resize", fitViewport);
	window.addEventListener("pageshow", fitViewport);
	document.addEventListener("visibilitychange", fitViewport);
	// orientation changes settle a beat after the event on iOS
	window.addEventListener("orientationchange", () => setTimeout(fitViewport, 250));
	// ...and a cold standalone launch can settle a beat after first paint with no
	// event at all - re-measure a few times so boot can't bake in a stale height.
	for (const ms of [150, 500, 1200]) setTimeout(fitViewport, ms);
	fitViewport();
}

// Moving from one field to the next while the keyboard is ALREADY up resizes
// nothing, so fitViewport never runs and the field you just tapped can be the one
// behind the keyboard. Focus is the only signal in that case.
//
// Deferred a frame: on iOS the tap that moves focus is also what pans the page, and
// measuring before that settles reads a box that is about to move.
document.addEventListener("focusin", (e) => {
	const el = e.target;
	if (!el || (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA" && !el.isContentEditable)) return;
	requestAnimationFrame(() => {
		if (document.activeElement === el) keepFieldInView(el);
	});
});

updatePlaceholder();

// The added-users list. The cached copy is read immediately - it costs nothing, needs
// no network, and makes the marks right on the first paint - but the RELAY read
// waits for chat to be up.
//
// It waits because reading the list means five websocket handshakes to the profile
// relays, and three of those hosts are relays the chat pool is also dialling. During
// a cold start that is direct competition with the only thing the person actually
// came here for, and it is not a hypothetical: with those hosts unreachable, doing
// this at boot was enough to stop the first send from the global feed landing at all.
//
// Nothing about the list is urgent. The cache covers the visible marks, opening a
// profile card reads it on demand, and an edit refuses to go out until it has read
// it - so it can simply wait until chat has connected and then go quietly. The
// fallback timer is there so a client that never connects still ends up with its
// list rather than waiting forever.
// The name registry, which is a different kind of thing from the follow list above and
// is read on a different schedule for that reason.
//
// It is one same-origin GET rather than five websocket handshakes, so it does not have
// to wait for chat the way the contact list does - and it should not, because it is the
// half of the impersonation mark that works for a reader who has followed nobody, which
// on a first visit is everybody. The cache paints the marks before the request lands;
// the request corrects them a moment later; a failure leaves the cache standing and
// marks nobody it cannot vouch for.
loadCachedClaims();
refreshClaims({ base: API_BASE }).then(claimsArrived);
setInterval(() => {
	refreshClaims({ base: API_BASE }).then(claimsArrived);
}, CLAIMS_REFRESH_MS);
// The touch timestamps decide what survives the cap on the next reload, and they are
// written on a slow timer because claimOwner runs once per rendered name - a json round
// trip per chat row is not a thing to do on a phone. Also on the way out, so a short
// visit still records what it saw.
setInterval(() => flushClaims(), 60_000);
addEventListener("pagehide", () => flushClaims());
// THE BOT ROSTER, on the same footing as the registry above and for the same reason -
// it answers the impersonation question for the one account the registry cannot cover,
// because that account rotates its key by design.
//
// Read more often than the registry: names there are bought and renamed by hand and
// barely move, where the bot mints a new key on a timer, and a roster that has not
// caught up simply does not vouch for the newest one.
//
// The repaint when a read lands is not cosmetic here. Lines that arrived before the
// first roster went through the drop gate unjudged, so this is the pass that marks the
// impersonations already in the buffer - and the pass that puts the checkmark on the
// bot's own lines, which without it stay unmarked until the next message arrives.
// THE WHITELIST, which decides who is heard in a focused channel (see entryVisible).
//
// The local half is read synchronously off disk: it is the reader's own decisions, it
// is what a channel is filtered by, and a channel that opened empty for a moment before
// the list loaded would be the first thing anybody noticed.
//
// The server's default list is a static file, like the censor additions it is modelled
// on - written by the admin pipeline, picked up by whoever loads next - so it does not
// wait for server assist and does not cost an api call. A read that lands repaints,
// because rows already on screen were judged against the list as it was a moment ago.
loadLocalWhitelist();
// the reader's own censor terms, before anything is drawn - a list that applied only to
// messages arriving after boot would be a filter that forgets itself every reload
loadLocalCensor();
// Your web of trust counts as a local allow, and this is the wire that tells the list so.
//
// It was isAdded - your own follows, a web of radius one, which vouches for exactly the
// people you have personally clicked on and is therefore the set the whitelist already
// had. isTrusted is that plus one hop: the people your follows follow (see nostr/wot.js,
// which also explains why it stops at two).
//
// Injected rather than imported the other way round because the graph is built from a
// kind-3 held against your identity here, not something a filter module should know how
// to read - and because it has to stay LIVE: following somebody mid-session has to
// change who is heard without anything being copied anywhere.
// The cached web, off disk, before the wire is asked for anything. Owner first: the
// graph belongs to the KEY, and loadWot refuses a cache written for a different one.
wotSetOwner(identity.pk.toLowerCase());
loadWot();
setFavoriteSource(isTrusted);
loadCachedServerWhitelist();
// The switch, if this reader has asked for one. Drawn here rather than left to the first
// rerenderTerminal, which does not run until something arrives - on a quiet load that is
// a minute of a control that was turned on being missing.
updateWlPill();
refreshServerWhitelist().then((res) => {
	if (res.ok) rerenderTerminal();
});
setInterval(() => {
	refreshServerWhitelist().then((res) => {
		if (res.ok) rerenderTerminal();
	});
}, SERVER_REFRESH_MS);

loadCachedBotKeys();
// ...and every key we have EVER been told is the bot’s, which is a longer-lived record
// than the roster and the one the channel exemption reads. See botkeys.js: the bot is
// never ON a whitelist - its key rotates every three quarters of an hour and the list is
// a static file read at launch - so being recognised IS its way into a room, and that
// must not depend on a request that can fail.
loadSeenBotKeys();
refreshBotKeys({ base: API_BASE }).then((res) => {
	if (res.ok) refreshNameVerdicts();
});
setInterval(() => {
	refreshBotKeys({ base: API_BASE }).then((res) => {
		if (res.ok) refreshNameVerdicts();
	});
}, BOTKEYS_REFRESH_MS);


// Only from the bare chat, with nothing typed, playing, or that a reload would forget.
if (!MAP_ONLY) {
	watchForUpdate({
		busy: () =>
			!!document.querySelector('[id$="Gate"].show, #viewerGate:not([hidden])') ||
			[...document.querySelectorAll("textarea, input")].some((el) => el === document.activeElement || (el.id === "chatInput" && el.value.trim())) ||
			[...document.querySelectorAll("video, audio")].some((m) => !m.paused) ||
			!!liveTuned || !!focusedGuild || pending.size > 0 || mutedChannels.size > 0 || !autoScroll ||
			[...conversations.values()].some((c) => c.messages.length && isEphemeralDm(c.pubkey)),
	});
}

loadKeptProfiles();
loadCachedContacts();
// whom your feed is about, looked up before you open it
setTimeout(() => !MAP_ONLY && ownFeedMode() === "explore" && loadCuratedAuthors(), 3000);
{
	let started = false;
	const readList = () => {
		if (started) return;
		started = true;
		loadContacts({ background: true });
	};
	// ...and the web built on that list. The crawl is also kicked from rebuildContacts,
	// which runs the moment the cached kind-3 is read - but that is before any relay is
	// connected, so the first pass finds nowhere to ask and adopts nothing (deliberately:
	// silence from a relay we never reached is not a follow list). This is the retry, and
	// it is cheap when there is nothing to do: pending() is empty once every list has
	// landed, and empty for a reader who follows nobody.
	setInterval(crawlWot, 60_000).unref?.();

	const whenChatIsUp = setInterval(() => {
		if (!pool.connectedCount) return;
		clearInterval(whenChatIsUp);
		crawlWot(); // the pool is up now, which is what the first pass was missing
		// ...and a beat after that, so the read lands in the quiet AFTER the burst of
		// connections rather than in the middle of it
		setTimeout(readList, 3000);
	}, 1000);
	setTimeout(() => {
		clearInterval(whenChatIsUp);
		readList();
	}, 30000);
}

