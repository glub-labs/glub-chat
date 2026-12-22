// The pocket wallet: ecash in and out, lightning, and zaps.

import { t } from "../i18n/index.js";
import { bareToken, bolt11Sats, formatAmount, mintHost, parseToken } from "../cashu/token.js";
import { signEvent as signNostrEvent } from "../nostr/protocol.js";
import { addressUrl, zapInvoice } from "../nostr/zap.js";
import { clipText, escapeHtml } from "../core/text.js";
import { askConfirm } from "../ui/confirm.js";
import { focusedGeo, focusedGuild, identity } from "../core/session.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let authorNotesRelays, guildSend, recheckNoteZaps, transmit;
export function wireWallet(app) {
	({ authorNotesRelays, guildSend, recheckNoteZaps, transmit } = app);
}

// --- the pocket wallet ---------------------------------------------------------------
//
// Cashu ecash, built in steps (see js/cashu/). This first one READS: what a token holds,
// which mint it is from, and - when you open it - whether it is still unclaimed. The
// balance is real and is zero, because nothing is held yet; claiming is the next step.
//
// The mint is asked only when a token is opened here, never for a chip merely drawn in
// the feed: asking tells the mint this browser's address and that somebody looked. And
// it is asked from the browser directly, never through our api, which should not be
// able to see a token even by accident - seeing one is enough to spend it.
export const walletGate = document.getElementById("walletGate");
const walletClose = document.getElementById("walletClose");
const walletBalance = document.getElementById("walletBalance");
const walletReceiveForm = document.getElementById("walletReceiveForm");
const walletReceiveInput = document.getElementById("walletReceiveInput");
const walletReceiveGo = document.getElementById("walletReceiveGo");
const walletToken = document.getElementById("walletToken");
const walletTokenAmount = document.getElementById("walletTokenAmount");
const walletTokenMint = document.getElementById("walletTokenMint");
const walletTokenMemo = document.getElementById("walletTokenMemo");
const walletTokenState = document.getElementById("walletTokenState");
export const walletTokenCopy = document.getElementById("walletTokenCopy");
const walletError = document.getElementById("walletError");
const walletMints = document.getElementById("walletMints");
const walletBackup = document.getElementById("walletBackup");
const walletBackupBtn = document.getElementById("walletBackupBtn");
const walletPhrase = document.getElementById("walletPhrase");
const walletWords = document.getElementById("walletWords");
const walletPhraseDone = document.getElementById("walletPhraseDone");
const walletPhraseShow = document.getElementById("walletPhraseShow");
const walletTokenClaim = document.getElementById("walletTokenClaim");
const walletHistory = document.getElementById("walletHistory");
const walletActivityLabel = document.getElementById("walletActivityLabel");
const walletPayForm = document.getElementById("walletPayForm");
const walletPayAmount = document.getElementById("walletPayAmount");
const walletPayTo = document.getElementById("walletPayTo");
const walletPayGo = document.getElementById("walletPayGo");
const walletTokenPost = document.getElementById("walletTokenPost");
const walletTokenReclaim = document.getElementById("walletTokenReclaim");
let walletOwnSent = null; // the send on show in the token card, when it is one of ours

// a send of ours in the token card: what it is worth, what became of it, and what can
// still be done with it - posted, copied, or (while nobody has claimed it) taken back
function showOwnSent(x) {
	if (!x) return;
	walletOwnSent = x;
	walletRaw = x.token;
	walletShowError("");
	walletToken.hidden = false;
	walletTokenAmount.textContent = formatAmount(x.amount, x.unit);
	walletTokenMint.textContent = t("wallet.from_mint", { mint: mintHost(x.mint) });
	walletTokenMemo.hidden = !x.memo;
	walletTokenMemo.textContent = x.memo ? `"${x.memo}"` : "";
	walletTokenCopy.textContent = t("wallet.copy");
	walletTokenClaim.hidden = true;
	walletCardPlain();
	walletTokenState.dataset.state = x.state === "pending" ? "unclaimed" : "claimed";
	walletTokenState.textContent = t(x.state === "pending" ? "wallet.state_own" : x.state === "claimed" ? "wallet.state_own_claimed" : "wallet.state_own_reclaimed");
	walletTokenReclaim.hidden = x.state !== "pending";
	walletTokenReclaim.disabled = false;
	const where = payTarget();
	walletTokenPost.hidden = x.state !== "pending" || !where;
	if (where) walletTokenPost.textContent = t("wallet.post_in", { where: where.label });
}

// Where a token can be posted from here: the guild or channel you are in. Not a DM -
// bitchat's DM format holds 255 bytes and a token is longer than that.
export function payTarget() {
	if (focusedGuild) return { guild: true, label: focusedGuild.name || "guild" };
	if (focusedGeo) return { geo: focusedGeo, label: `#${focusedGeo}`, public: true };
	return null;
}

// Post a token into the chat you are in. In a public channel anyone reading can claim
// it first, so that asks once - in a guild it does not, the room is yours.
async function postToken(token, amount, unit = "sat") {
	const where = payTarget();
	if (!where) return false;
	if (where.public) {
		const yes = await askConfirm({
			title: t("wallet.pay_public_title"),
			preview: t("wallet.pay_public_note", { where: where.label, amount: formatAmount(amount, unit) }),
			ok: t("wallet.pay_public_ok"),
		});
		if (!yes) return false;
		transmit(token, where.geo);
	} else guildSend(token);
	return true;
}

// PAY with nobody named: the amount becomes ecash, shown in the card to post or copy
async function payAsEcash(amount) {
	walletShowError("");
	walletToken.hidden = false;
	walletTokenAmount.textContent = formatAmount(amount, "sat");
	walletTokenMint.textContent = "";
	walletTokenMemo.hidden = true;
	walletTokenClaim.hidden = walletTokenPost.hidden = walletTokenReclaim.hidden = true;
	walletCardPlain();
	walletTokenState.dataset.state = "checking";
	walletTokenState.textContent = t("wallet.sending");
	walletAsk++;
	try {
		const W = await walletMod();
		const r = await W.createToken(amount, "");
		walletPayAmount.value = "";
		showOwnSent(W.sentList().find((x) => x.id === r.sentId));
	} catch (err) {
		walletToken.hidden = true;
		const code = err && err.code;
		walletShowError(["insufficient", "bad_amount", "interrupted", "mint"].includes(code) ? `wallet.err_${code}` : "wallet.err_mint");
	}
	renderWallet();
}

// [PAY]: what is in "to" decides how. An invoice is paid; a lightning address is paid
// the amount (or offered the usual amounts, with none typed); nothing at all makes
// ecash for the chat. Ecash pasted here by mistake is treated as what it is - money in.
walletPayForm.addEventListener("submit", async (e) => {
	e.preventDefault();
	if (walletPayGo.disabled) return;
	const to = walletPayTo.value.trim();
	const typed = walletPayAmount.value.trim();
	const amount = Number(typed);
	const goodAmount = Number.isSafeInteger(amount) && amount > 0;
	if (to && bareToken(to)) return receiveToken(to);
	if (to && isInvoice(to)) return inspectInvoice(to);
	if (to && addressUrl(to)) {
		if (typed && !goodAmount) return walletShowError("wallet.err_bad_amount");
		openZap({ pubkey: "", address: to, name: to }, goodAmount ? amount : 0);
		return;
	}
	if (to) return walletShowError("wallet.err_bad_to");
	if (!goodAmount) return walletShowError("wallet.err_bad_amount");
	walletPayGo.disabled = true;
	await payAsEcash(amount);
	walletPayGo.disabled = false;
});

walletTokenPost.addEventListener("click", async () => {
	const x = walletOwnSent;
	if (!x) return;
	if (await postToken(x.token, x.amount, x.unit)) {
		walletTokenPost.hidden = true;
		walletTokenState.textContent = t("wallet.posted");
	}
});

async function reclaimSend(id) {
	const W = await walletMod();
	try {
		const r = await W.reclaim(id);
		walletShowError("");
		if (walletOwnSent && walletOwnSent.id === id) showOwnSent(W.sentList().find((x) => x.id === id));
		walletTokenState.textContent = t("wallet.reclaimed_ok", { amount: formatAmount(r.amount, r.unit) });
	} catch (err) {
		const code = err && err.code;
		if (walletOwnSent && walletOwnSent.id === id) showOwnSent(W.sentList().find((x) => x.id === id));
		walletShowError(code === "claimed" || code === "not_pending" ? "wallet.err_not_pending" : "wallet.err_mint");
	}
	renderWallet();
}
walletTokenReclaim.addEventListener("click", () => {
	if (!walletOwnSent || walletTokenReclaim.disabled) return;
	walletTokenReclaim.disabled = true;
	reclaimSend(walletOwnSent.id);
});
walletHistory.addEventListener("click", (e) => {
	const b = e.target.closest("[data-reclaim]");
	if (!b || b.disabled) return;
	b.disabled = true;
	reclaimSend(b.dataset.reclaim);
});
const walletNotice = document.getElementById("walletNotice");
const walletRestore = document.getElementById("walletRestore");
const walletRestoreShow = document.getElementById("walletRestoreShow");
const walletRestoreWords = document.getElementById("walletRestoreWords");
const walletRestoreMint = document.getElementById("walletRestoreMint");
const walletRestoreGo = document.getElementById("walletRestoreGo");
const walletRestoreStatus = document.getElementById("walletRestoreStatus");

// [RESTORE]: the 12 words and the mint that holds the ecash
walletRestoreShow.addEventListener("click", async () => {
	walletRestore.hidden = !walletRestore.hidden;
	if (walletRestore.hidden) return;
	walletRestoreStatus.textContent = "";
	try {
		const W = await walletMod();
		if (!walletRestoreMint.value) walletRestoreMint.value = W.knownMints()[0] || "";
	} catch {}
	walletRestore.scrollIntoView({ block: "nearest", behavior: "smooth" });
	walletRestoreWords.focus();
});
walletRestore.addEventListener("submit", async (e) => {
	e.preventDefault();
	if (walletRestoreGo.disabled) return;
	walletRestoreGo.disabled = true;
	walletRestoreStatus.dataset.state = "checking";
	walletRestoreStatus.textContent = t("wallet.restoring");
	let msg;
	try {
		const W = await walletMod();
		const r = await W.restore(walletRestoreWords.value, walletRestoreMint.value.trim());
		msg = r.amount ? t("wallet.restored", { amount: formatAmount(r.amount, r.unit) }) : t("wallet.restored_none");
		walletRestoreWords.value = ""; // the words leave the page once used
		walletRestoreStatus.dataset.state = r.amount ? "unclaimed" : "unknown";
	} catch (err) {
		const code = err && err.code;
		msg = ["bad_phrase", "other_phrase", "bad_mint"].includes(code) ? t(`wallet.err_${code}`) : t("wallet.err_mint");
		walletRestoreStatus.dataset.state = "claimed";
	}
	walletRestoreStatus.textContent = msg;
	walletRestoreGo.disabled = false;
	renderWallet();
});

// A claim interrupted before its answer arrived may have gone through at the mint;
// the wallet asks for it back whenever it is opened, and says so if it found any.
async function recoverInterrupted() {
	try {
		const W = await walletMod();
		const got = (await W.recoverPending()) + (await W.checkDeposits()); // a deposit paid while we were away is minted now
		await W.refreshSent(); // somebody may have claimed one of ours meanwhile
		renderWallet(); // ...or a payment settled: what the mint said is what shows
		if (got) {
			walletNotice.hidden = false;
			walletNotice.textContent = t("wallet.recovered", { amount: formatAmount(got, "sat") });
			renderWallet();
		}
	} catch {}
}

// The wallet's code (curves, BIP39, the swap) loads the first time it is needed, so a
// reader who never opens the wallet never pays for it.
let walletModPromise = null;
export let walletModLoaded = null; // the module once it has arrived, for the synchronous panic path
export function walletMod() {
	if (!walletModPromise)
		walletModPromise = import("../cashu/wallet.js").then((m) => {
			walletModLoaded = m;
			return m;
		});
	return walletModPromise;
}

// balance, per-mint lines, backup nag, history - everything that reads wallet state
async function renderWallet() {
	let W;
	try {
		W = await walletMod();
	} catch {
		return;
	}
	const bals = W.balances();
	const main = bals[0];
	walletBalance.textContent = formatAmount(main ? main.amount : 0, main ? main.unit : "sat");
	walletMints.innerHTML = bals
		.flatMap((b) => b.mints.map((m) => `<span>${escapeHtml(formatAmount(m.amount, b.unit))} · ${escapeHtml(mintHost(m.mint))}</span>`))
		.join("");
	const holding = bals.some((b) => b.amount > 0);
	walletBackup.hidden = !holding || W.isBackedUp() || !walletPhrase.hidden;
	walletPhraseShow.hidden = !W.hasPhrase() || !walletPhrase.hidden;
	// the mint box appears only when a deposit needs it (see RECEIVE), and goes once the
	// wallet has a mint - never shown to somebody who has not asked for anything yet
	if (depositMint(W)) walletDepositMint.hidden = true;
	const owed = W.paymentsInFlight();
	walletInFlight.hidden = !owed;
	walletInFlight.textContent = owed ? t("wallet.in_flight", { amount: formatAmount(owed, "sat") }) : "";
	const rows = W.history().slice(0, 30);
	const sent = new Map(W.sentList().map((x) => [x.id, x]));
	// nothing yet: no heading and no "nothing yet" - an empty wallet is just the two rows
	walletActivityLabel.hidden = walletHistory.hidden = !rows.length;
	walletHistory.innerHTML = rows.length
		? rows
				.map((h) => {
					const out = h.dir === "out";
					const x = out ? sent.get(h.sentId) : null;
					// a send says what became of it; one nobody has claimed can be taken back here
					const fate = x ? t(`wallet.hist_${x.state === "pending" ? "unclaimed" : x.state}`) : h.lightning && h.to ? t("wallet.hist_zap", { name: h.to }) + (h.fee ? `, ${t("wallet.hist_fee", { fee: formatAmount(h.fee, h.unit) })}` : "") : h.lightning ? (h.fee ? t("wallet.hist_paid_fee", { fee: formatAmount(h.fee, h.unit) }) : t("wallet.hist_paid")) : h.deposit ? t("wallet.hist_deposit") : "";
					const btn = x && x.state === "pending" ? `<button class="walletHistBtn" type="button" data-reclaim="${escapeHtml(x.id)}">${escapeHtml(t("wallet.reclaim"))}</button>` : "";
					const meta = [fate, h.memo ? `"${h.memo}"` : "", mintHost(h.mint), relativeAge(h.at)].filter(Boolean).join(" · ");
					return (
						`<div class="walletHistRow"><span class="walletHistAmt${out ? " walletHistOut" : ""}">${out ? "-" : "+"}${escapeHtml(formatAmount(h.amount, h.unit))}</span>` +
						`<span class="walletHistMeta">${escapeHtml(meta)}</span>${btn}</div>`
					);
				})
				.join("")
		: "";
}

function relativeAge(ms) {
	const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
	if (s < 60) return t("wallet.age_now");
	if (s < 3600) return t("wallet.age_min", { n: Math.floor(s / 60) });
	if (s < 86400) return t("wallet.age_hour", { n: Math.floor(s / 3600) });
	return t("wallet.age_day", { n: Math.floor(s / 86400) });
}

async function showRecoveryPhrase() {
	const W = await walletMod();
	const words = W.recoveryPhrase().split(" ");
	walletWords.innerHTML = words.map((w) => `<li>${escapeHtml(w)}</li>`).join("");
	walletPhrase.hidden = false;
	walletBackup.hidden = true;
	walletPhraseShow.hidden = true;
	walletPhrase.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

walletBackupBtn.addEventListener("click", showRecoveryPhrase);
walletPhraseShow.addEventListener("click", showRecoveryPhrase);
// the words, to paste into a password manager - the button says so once they are on the
// clipboard, and nothing else is changed: copying is not the same as having saved them
const walletPhraseCopy = document.getElementById("walletPhraseCopy");
walletPhraseCopy.addEventListener("click", async () => {
	const words = [...walletWords.querySelectorAll("li")].map((li) => li.textContent).join(" ");
	if (!words) return;
	flashCopy(walletPhraseCopy, words);
});

// copy, and say so on the button for a moment
function flashCopy(btn, text) {
	navigator.clipboard.writeText(text).then(
		() => {
			btn.textContent = t("wallet.copied");
			setTimeout(() => (btn.textContent = t("wallet.copy")), 1500);
		},
		() => {},
	);
}

walletPhraseDone.addEventListener("click", async () => {
	const W = await walletMod();
	W.markBackedUp();
	walletPhrase.hidden = true;
	walletWords.innerHTML = ""; // off the page as soon as it has been read
	renderWallet();
});

// [CLAIM]: swap the token at its mint for ecash only this wallet holds
walletTokenClaim.addEventListener("click", async () => {
	if (!walletRaw || walletTokenClaim.disabled) return;
	const raw = walletRaw;
	walletTokenClaim.disabled = true;
	walletTokenState.dataset.state = "checking";
	walletTokenState.textContent = t("wallet.claiming");
	let msg;
	let state = "unknown";
	try {
		const W = await walletMod();
		const r = await W.claim(raw);
		msg = r.fee ? t("wallet.claimed_fee", { amount: formatAmount(r.amount, r.unit), fee: formatAmount(r.fee, r.unit) }) : t("wallet.claimed_ok", { amount: formatAmount(r.amount, r.unit) });
		state = "mine";
		if (bareToken(walletReceiveInput.value.trim()) === raw) walletReceiveInput.value = ""; // spent: no use in the box
	} catch (e) {
		const code = e && e.code;
		if (code === "claimed") state = "claimed";
		msg =
			code === "mint" && e.message && e.message !== "mint"
				? t("wallet.err_mint_said", { detail: clipText(e.message, 80) })
				: t(`wallet.err_${code && ["claimed", "locked", "too_small", "bad_token", "multi_mint", "mint", "interrupted"].includes(code) ? code : "mint"}`);
	}
	if (raw !== walletRaw) return; // another token is on show now
	walletTokenState.dataset.state = state;
	walletTokenState.textContent = msg;
	walletTokenClaim.hidden = state === "mine" || state === "claimed";
	walletTokenClaim.disabled = false;
	renderWallet();
});
export let walletRaw = ""; // the token on show
let walletAsk = 0; // bumped per inspection, so a slow mint's late answer is dropped

export function openWallet({ token = "", invoice = "" } = {}) {
	walletPhrase.hidden = true;
	walletWords.innerHTML = "";
	walletRestore.hidden = true;
	walletNotice.hidden = true;
	walletGate.classList.add("show");
	renderWallet();
	recoverInterrupted();
	if (token) {
		walletReceiveInput.value = "";
		inspectToken(token);
	} else if (invoice) {
		walletPayTo.value = "";
		inspectInvoice(invoice);
	}
}

export function closeWallet() {
	walletGate.classList.remove("show");
	walletAsk++;
	stopDepositWatch();
	stopScan();
}

function walletShowError(key) {
	walletToken.hidden = true;
	walletError.hidden = !key;
	walletError.textContent = key ? t(key) : "";
}

// read a token and show it, then ask its mint where it stands
async function inspectToken(raw) {
	const tok = parseToken(raw);
	const ask = ++walletAsk;
	if (!tok) {
		walletRaw = "";
		walletShowError("wallet.bad_token");
		return;
	}
	walletRaw = bareToken(raw);
	walletShowError("");
	walletToken.hidden = false;
	walletTokenAmount.textContent = formatAmount(tok.amount, tok.unit);
	walletTokenMint.textContent = t("wallet.from_mint", { mint: mintHost(tok.mint) }) + (tok.multiMint ? ` · ${t("wallet.multi_mint")}` : "");
	walletTokenMemo.hidden = !tok.memo;
	walletTokenMemo.textContent = tok.memo ? `"${tok.memo}"` : "";
	walletTokenCopy.textContent = t("wallet.copy");
	walletTokenClaim.hidden = true;
	walletTokenClaim.disabled = false;
	walletTokenPost.hidden = true;
	walletTokenReclaim.hidden = true;
	walletCardPlain();
	walletOwnSent = null;
	walletTokenState.dataset.state = "checking";
	walletTokenState.textContent = t("wallet.state_checking");
	// one of OURS: it offers taking it back, never claiming - claiming your own payment
	// would quietly cancel it
	try {
		const W = await walletMod();
		const own = W.sentFor(raw);
		if (own) {
			if (own.state === "pending") await W.refreshSent();
			if (ask !== walletAsk) return;
			showOwnSent(W.sentFor(raw));
			return;
		}
	} catch {}
	if (ask !== walletAsk) return;
	let state = "unknown";
	try {
		// loaded on first use: the curve code is only needed once somebody opens a token
		const { tokenState } = await import("../cashu/mint.js");
		state = await tokenState(tok);
	} catch {
		state = "unknown";
	}
	if (ask !== walletAsk) return; // another token was opened while the mint thought
	walletTokenState.dataset.state = state;
	walletTokenState.textContent = t(`wallet.state_${state}`);
	// claimable unless the mint says it is gone - "couldn't reach the mint" still lets
	// you try, since the claim asks the mint anyway
	walletTokenClaim.hidden = state === "claimed";
}

// --- lightning: paying an invoice, and depositing by having one paid -----------------
//
// Both go to the mint straight from the browser like everything else here. Paying asks
// the mint holding the most what it costs first (the quote) and shows the fee before
// anything moves; depositing asks for an invoice locked to this wallet's key, shows it
// as a QR code, and mints the ecash as soon as the mint says it was paid.
const walletTokenPay = document.getElementById("walletTokenPay");
const walletTokenQr = document.getElementById("walletTokenQr");
const walletDepositMint = document.getElementById("walletDepositMint");
const walletInFlight = walletNotice.cloneNode(); // its own line: "a payment is on its way"
walletInFlight.id = "walletInFlight";
walletNotice.after(walletInFlight);
let walletPayQuote = null; // the quote on show in the card, waiting for [PAY]
let walletPayName = ""; // ...and who it pays, when it is a person
let depositWatch = null; // { quote, timer } while an invoice of ours is on show

const isInvoice = (v) => /^(lightning:)?ln(bc|tb|bcrt)[0-9a-z]+$/i.test(String(v || "").trim());

// the card back to its token shape: no QR, no [PAY]
function walletCardPlain({ keepZap = false } = {}) {
	walletTokenQr.hidden = true;
	walletTokenQr.innerHTML = "";
	walletTokenPay.hidden = true;
	walletTokenCopy.hidden = false;
	walletPayQuote = null;
	stopDepositWatch();
	if (!keepZap) {
		walletZapAmounts.hidden = true;
		walletZap = null;
	}
}

// an invoice to pay: its amount straight away, then the mint's price for paying it
async function inspectInvoice(raw, { zap = null } = {}) {
	const ask = ++walletAsk;
	const invoice = String(raw).trim().replace(/^lightning:/i, "").toLowerCase();
	walletRaw = invoice;
	walletOwnSent = null;
	walletShowError("");
	walletToken.hidden = false;
	walletCardPlain({ keepZap: !!zap });
	walletTokenClaim.hidden = walletTokenPost.hidden = walletTokenReclaim.hidden = true;
	const sats = bolt11Sats(invoice);
	walletTokenAmount.textContent = sats ? formatAmount(sats, "sat") : t("payment.lightning");
	walletTokenMint.textContent = t("payment.lightning");
	walletTokenMemo.hidden = true;
	walletTokenCopy.textContent = t("wallet.copy");
	walletTokenState.dataset.state = "checking";
	walletTokenState.textContent = t("wallet.pay_quoting");
	let q;
	try {
		const W = await walletMod();
		q = await W.quotePayment(invoice);
	} catch (err) {
		if (ask !== walletAsk) return;
		const code = err && err.code;
		walletTokenState.dataset.state = "claimed";
		walletTokenState.textContent = t(code === "insufficient" ? "wallet.err_insufficient" : code === "bad_invoice" ? "wallet.err_bad_invoice" : "wallet.err_mint");
		return;
	}
	if (ask !== walletAsk) return;
	walletTokenAmount.textContent = formatAmount(q.amount, q.unit);
	walletTokenMint.textContent = (zap ? zapLabel(zap) + " · " : "") + t("wallet.pay_from", { mint: mintHost(q.mint) });
	if (!q.enough) {
		walletTokenState.dataset.state = "claimed";
		walletTokenState.textContent = t("wallet.pay_short", { amount: formatAmount(q.amount + q.feeReserve, q.unit) });
		return;
	}
	walletPayQuote = q;
	walletPayName = zap ? zap.name || "anon" : "";
	walletTokenState.dataset.state = "unclaimed";
	walletTokenState.textContent = q.feeReserve ? t("wallet.pay_fee", { fee: formatAmount(q.feeReserve, q.unit) }) : t("wallet.pay_nofee");
	walletTokenPay.hidden = false;
	walletTokenPay.disabled = false;
}

walletTokenPay.addEventListener("click", async () => {
	const q = walletPayQuote;
	if (!q || walletTokenPay.disabled) return;
	walletTokenPay.disabled = true;
	walletTokenState.dataset.state = "checking";
	walletTokenState.textContent = t("wallet.paying");
	let msg;
	let state = "claimed";
	try {
		const W = await walletMod();
		const zappedNote = walletZap?.eventId || "";
		const r = await W.pay(q, { to: walletPayName });
		// a zapped note's receipt lands a moment after the payment: look again then
		if (r.state === "paid" && zappedNote) setTimeout(() => recheckNoteZaps(zappedNote), 6000);
		if (r.state === "paid") {
			msg = r.fee ? t("wallet.paid_fee", { amount: formatAmount(r.amount, r.unit), fee: formatAmount(r.fee, r.unit) }) : t("wallet.paid", { amount: formatAmount(r.amount, r.unit) });
			state = "mine";
		} else {
			msg = t("wallet.pay_pending");
			state = "checking";
		}
		walletTokenPay.hidden = true;
		walletPayQuote = null;
		walletZapAmounts.hidden = true; // done: no second zap by a stray tap
	} catch (err) {
		const code = err && err.code;
		msg = t(["insufficient", "interrupted", "pay_failed"].includes(code) ? `wallet.err_${code}` : "wallet.err_mint");
		if (code === "interrupted") {
			walletTokenPay.hidden = true; // it may have gone through: never offer it twice
			walletPayQuote = null;
		}
	}
	walletTokenState.dataset.state = state;
	walletTokenState.textContent = msg;
	walletTokenPay.disabled = false;
	renderWallet();
});

// RECEIVE an amount: it becomes an invoice at the mint we already use (the one holding
// the most). The first time there is none yet, so the mint field shows up and asks.
function depositMint(W) {
	const top = W.balances()[0]?.mints?.[0]?.mint;
	return top || W.knownMints()[0] || "";
}

// [RECEIVE]: pasted ecash is claimed; an amount becomes an invoice to be paid
walletReceiveForm.addEventListener("submit", async (e) => {
	e.preventDefault();
	if (walletReceiveGo.disabled) return;
	const v = walletReceiveInput.value.trim();
	if (bareToken(v)) return receiveToken(v);
	if (isInvoice(v)) return inspectInvoice(v); // an invoice is something to pay, wherever it was pasted
	const amount = Number(v);
	if (!Number.isSafeInteger(amount) || amount <= 0) {
		walletShowError(v ? "wallet.err_bad_receive" : "wallet.err_bad_amount");
		return;
	}
	walletReceiveGo.disabled = true;
	walletShowError("");
	walletAsk++;
	try {
		const W = await walletMod();
		const mint = depositMint(W) || walletDepositMint.value.trim();
		if (!mint) {
			walletDepositMint.hidden = false;
			walletDepositMint.focus();
			walletShowError("wallet.err_need_mint");
		} else {
			const d = await W.requestDeposit(mint, amount);
			walletReceiveInput.value = "";
			await showDeposit(d);
		}
	} catch (err) {
		const code = err && err.code;
		walletShowError(["bad_amount", "bad_mint"].includes(code) ? `wallet.err_${code}` : "wallet.err_mint");
	}
	walletReceiveGo.disabled = false;
});

// ecash given to RECEIVE: look at it, and claim it unless the mint says it is gone -
// receiving it is what was asked
async function receiveToken(raw) {
	await inspectToken(raw);
	if (walletRaw === bareToken(raw) && !walletTokenClaim.hidden && !walletTokenClaim.disabled) walletTokenClaim.click();
}

// the invoice, as a QR code and a [COPY]; watched until it is paid or the wallet closes
async function showDeposit(d) {
	walletShowError("");
	walletToken.hidden = false;
	walletCardPlain();
	walletOwnSent = null;
	walletRaw = d.request;
	walletTokenClaim.hidden = walletTokenPost.hidden = walletTokenReclaim.hidden = true;
	walletTokenAmount.textContent = formatAmount(d.amount, d.unit);
	walletTokenMint.textContent = t("wallet.deposit_to", { mint: mintHost(d.mint) });
	walletTokenMemo.hidden = true;
	walletTokenCopy.textContent = t("wallet.copy");
	walletTokenState.dataset.state = "checking";
	walletTokenState.textContent = t("wallet.deposit_waiting");
	try {
		const { default: qrcode } = await import("https://esm.sh/qrcode-generator@1.4.4");
		const qr = qrcode(0, "M");
		qr.addData(d.request.toUpperCase(), "Alphanumeric"); // upper case packs denser
		qr.make();
		walletTokenQr.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
		walletTokenQr.hidden = false;
	} catch {} // no QR: the invoice still copies
	walletToken.scrollIntoView({ block: "nearest", behavior: "smooth" });
	stopDepositWatch();
	const watch = { quote: d.quote, timer: 0 };
	depositWatch = watch;
	const tick = async () => {
		if (depositWatch !== watch) return;
		let got = 0;
		try {
			got = await (await walletMod()).checkDeposits();
		} catch {}
		if (depositWatch !== watch) return;
		const now = (await walletMod()).deposits().find((x) => x.quote === d.quote);
		if (now && now.state === "issued") {
			walletTokenQr.hidden = true;
			walletTokenState.dataset.state = "mine";
			walletTokenState.textContent = t("wallet.deposit_done", { amount: formatAmount(now.amount, now.unit) });
			depositWatch = null;
			renderWallet();
			return;
		}
		if (now && now.state === "expired") {
			walletTokenQr.hidden = true;
			walletTokenState.dataset.state = "claimed";
			walletTokenState.textContent = t("wallet.deposit_expired");
			depositWatch = null;
			return;
		}
		if (got) renderWallet();
		watch.timer = setTimeout(tick, 3000);
	};
	watch.timer = setTimeout(tick, 3000);
}
function stopDepositWatch() {
	if (depositWatch) clearTimeout(depositWatch.timer);
	depositWatch = null;
}
// tapping the code copies it too - on a phone, the QR is the thing you are looking at
walletTokenQr.addEventListener("click", () => walletTokenCopy.click());

// --- zaps (NIP-57) ----------------------------------------------------------------------
//
// A zap is a lightning payment to somebody's lightning address, with a signed note
// attached saying who it is from and - for a note - what it is for. Their service
// turns that into a public receipt. Here it is: pick an amount (one tap), see the fee,
// [PAY]. The invoice is checked to ask for exactly the amount picked before it is shown.
const walletZapAmounts = document.getElementById("walletZapAmounts");
const ZAP_AMOUNTS = [21, 100, 500, 1000];
let walletZap = null; // { pubkey, address, name, eventId } on show in the card

const zapLabel = (z) => t("wallet.zap_to", { name: z.name || "anon" });

export function openZap(z, sats = 0) {
	openWallet();
	walletAsk++;
	walletShowError("");
	walletToken.hidden = false;
	walletCardPlain();
	walletZap = z;
	walletOwnSent = null;
	walletRaw = "";
	walletTokenClaim.hidden = walletTokenPost.hidden = walletTokenReclaim.hidden = true;
	walletTokenCopy.hidden = true; // nothing to copy until there is an invoice
	walletTokenAmount.textContent = zapLabel(z);
	walletTokenMint.textContent = z.name === z.address ? "" : z.address; // said once, not twice
	walletTokenMemo.hidden = true;
	walletTokenState.dataset.state = "unknown";
	walletTokenState.textContent = t("wallet.zap_pick");
	walletZapAmounts.innerHTML = ZAP_AMOUNTS.map((n) => `<button class="walletBtn" type="button" data-zap="${n}" aria-pressed="false">[${escapeHtml(n.toLocaleString())}]</button>`).join("");
	walletZapAmounts.hidden = false;
	walletToken.scrollIntoView({ block: "nearest", behavior: "smooth" });
	if (sats) zapAmount(z, sats); // an amount already typed: straight to the price
}

walletZapAmounts.addEventListener("click", (e) => {
	const b = e.target.closest("[data-zap]");
	if (b && walletZap && !walletTokenPay.disabled) zapAmount(walletZap, Number(b.dataset.zap));
});

async function zapAmount(z, sats) {
	for (const x of walletZapAmounts.querySelectorAll("[data-zap]")) x.setAttribute("aria-pressed", String(Number(x.dataset.zap) === sats));
	const ask = ++walletAsk;
	walletTokenPay.hidden = true;
	walletPayQuote = null;
	walletTokenAmount.textContent = formatAmount(sats, "sat");
	walletTokenState.dataset.state = "checking";
	walletTokenState.textContent = t("wallet.zap_asking", { host: z.address.split("@")[1] || z.address });
	let r;
	try {
		r = await zapInvoice({
			address: z.address,
			sats,
			pubkey: z.pubkey,
			eventId: z.eventId || "",
			relays: authorNotesRelays().slice(0, 8),
			sign: (ev) => signNostrEvent(ev, identity.sk),
		});
	} catch (err) {
		if (ask !== walletAsk || walletZap !== z) return;
		const code = err && err.code;
		walletTokenState.dataset.state = "claimed";
		walletTokenState.textContent = code === "out_of_range" ? t("wallet.zap_range", { range: err.message }) : t(["refused", "bad_invoice", "bad_address"].includes(code) ? `wallet.zap_err_${code}` : "wallet.zap_err_unreachable");
		return;
	}
	if (ask !== walletAsk || walletZap !== z) return;
	z.zap = r.zap;
	walletPayTo.value = "";
	walletPayAmount.value = "";
	inspectInvoice(r.invoice, { zap: z });
}

walletClose.addEventListener("click", closeWallet);
walletGate.addEventListener("click", (e) => {
	if (e.target === walletGate) closeWallet();
});
// pasting IS the request: ecash pasted to receive is claimed, an invoice pasted to pay
// is priced, straight away
walletReceiveInput.addEventListener("paste", () => {
	setTimeout(() => {
		const v = walletReceiveInput.value.trim();
		if (bareToken(v)) receiveToken(v);
		else if (isInvoice(v)) inspectInvoice(v);
	}, 0);
});
walletPayTo.addEventListener("paste", () => {
	setTimeout(() => {
		const v = walletPayTo.value.trim();
		if (isInvoice(v)) inspectInvoice(v);
		else if (bareToken(v)) receiveToken(v);
	}, 0);
});

// --- [SCAN] and [PASTE]: the same routing, from a camera or the clipboard -------------

// What a QR code or the clipboard holds, handled as if it had been typed into the right
// row: ecash is received, an invoice or a lightning address is paid. -> handled?
function routeWalletInput(raw) {
	let v = String(raw || "").trim();
	// a bitcoin: payment link (BIP-21) carries its invoice as ?lightning=
	const bip21 = v.match(/^bitcoin:[^?]*\?(.*)$/i);
	if (bip21) v = new URLSearchParams(bip21[1]).get("lightning") || v;
	if (bareToken(v)) {
		receiveToken(v);
		return true;
	}
	if (isInvoice(v)) {
		inspectInvoice(v);
		return true;
	}
	const addr = v.replace(/^lightning:/i, "");
	if (addressUrl(addr)) {
		openZap({ pubkey: "", address: addr, name: addr });
		return true;
	}
	return false;
}

const walletPasteBtn = document.getElementById("walletPasteBtn");
walletPasteBtn.addEventListener("click", async () => {
	let text = "";
	try {
		text = await navigator.clipboard.readText();
	} catch {
		walletShowError("wallet.err_clipboard");
		return;
	}
	if (!routeWalletInput(text)) walletShowError(text.trim() ? "wallet.err_nothing" : "wallet.err_clipboard_empty");
});

// the restore form's [PASTE]: the words, however they were copied (numbered, one a line)
const walletRestorePaste = document.getElementById("walletRestorePaste");
walletRestorePaste.addEventListener("click", async () => {
	let text = "";
	try {
		text = await navigator.clipboard.readText();
	} catch {
		walletRestoreStatus.dataset.state = "claimed";
		walletRestoreStatus.textContent = t("wallet.err_clipboard");
		return;
	}
	const words = text.toLowerCase().replace(/\d+[.)]?/g, " ").replace(/[^a-z\s]/g, " ").trim().split(/\s+/).filter(Boolean);
	walletRestoreWords.value = words.join(" ");
	walletRestoreStatus.textContent = "";
});

// The camera. BarcodeDetector where the browser has one (Android, macOS); a small
// decoder from esm.sh where it does not (iOS, desktop Linux and Windows). Frames are read
// here and nowhere else - nothing from the camera leaves the page.
const walletScan = document.getElementById("walletScan");
const walletScanner = document.getElementById("walletScanner");
const walletScanVideo = document.getElementById("walletScanVideo");
const walletScanCancel = document.getElementById("walletScanCancel");
const walletScanHint = document.getElementById("walletScanHint");
// A big token is shown as a MOVING QR: a run of "ur:bytes/..." frames (BC-UR, fountain
// coded - enough of any frames rebuild it, so frames the camera misses do not matter).
// The decoder is the one cashu.me encodes with, loaded the first time one is seen.
const UR_LIB = "https://esm.sh/@gandlaf21/bc-ur@1.1.12";

// a finished UR -> the text it carries (a token is UTF-8 bytes in a "bytes" UR)
function urText(ur) {
	const v = ur.decodeCBOR();
	if (typeof v === "string") return v;
	return new TextDecoder().decode(v instanceof Uint8Array ? v : Uint8Array.from(v));
}
let scanStream = null;
let scanTimer = 0;

async function startScan() {
	stopScan();
	walletShowError("");
	if (!navigator.mediaDevices?.getUserMedia) {
		walletShowError("wallet.err_camera");
		return;
	}
	let stream;
	try {
		stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
	} catch {
		walletShowError("wallet.err_camera");
		return;
	}
	scanStream = stream;
	walletScanHint.textContent = t("wallet.scan_hint");
	walletScanner.hidden = false;
	walletScanVideo.srcObject = stream;
	walletScanVideo.play().catch(() => {});
	walletScanner.scrollIntoView({ block: "nearest", behavior: "smooth" });
	let detect = null;
	if ("BarcodeDetector" in window) {
		try {
			const bd = new BarcodeDetector({ formats: ["qr_code"] });
			detect = async () => (await bd.detect(walletScanVideo))[0]?.rawValue || "";
		} catch {}
	}
	if (!detect) {
		try {
			const { default: jsQR } = await import("https://esm.sh/jsqr@1.4.0");
			const c = document.createElement("canvas");
			const ctx = c.getContext("2d", { willReadFrequently: true });
			detect = async () => {
				const w = walletScanVideo.videoWidth;
				const h = walletScanVideo.videoHeight;
				if (!w || !h) return "";
				const k = Math.min(1, 1024 / Math.max(w, h)); // an ecash QR is dense: keep the detail
				c.width = Math.round(w * k);
				c.height = Math.round(h * k);
				ctx.drawImage(walletScanVideo, 0, 0, c.width, c.height);
				return jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: "dontInvert" })?.data || "";
			};
		} catch {
			stopScan();
			walletShowError("wallet.err_camera");
			return;
		}
	}
	let ur = null; // the moving QR's decoder, once one is in view
	const tick = async () => {
		if (scanStream !== stream) return;
		let text = "";
		try {
			text = await detect();
		} catch {}
		if (scanStream !== stream) return;
		if (/^ur:/i.test(text)) {
			// one frame of a moving QR: keep reading until the whole token is in
			try {
				if (!ur) ur = new (await import(UR_LIB)).URDecoder();
				ur.receivePart(text.toLowerCase());
			} catch {}
			if (scanStream !== stream) return;
			if (ur && ur.isComplete()) {
				stopScan();
				let out = "";
				try {
					if (ur.isSuccess()) out = urText(ur.resultUR());
				} catch {}
				if (!out) walletShowError("wallet.err_animated");
				else if (!routeWalletInput(out)) walletShowError("wallet.err_nothing");
				return;
			}
			if (ur) walletScanHint.textContent = t("wallet.scan_reading", { pct: Math.min(99, Math.round(ur.estimatedPercentComplete() * 100)) });
		} else if (text) {
			stopScan();
			if (!routeWalletInput(text)) walletShowError("wallet.err_nothing");
			return;
		}
		scanTimer = setTimeout(tick, 80);
	};
	tick();
}

function stopScan() {
	clearTimeout(scanTimer);
	if (scanStream) for (const tr of scanStream.getTracks()) tr.stop();
	scanStream = null;
	walletScanVideo.srcObject = null;
	walletScanner.hidden = true;
}

walletScan.addEventListener("click", () => (scanStream ? stopScan() : startScan()));
walletScanCancel.addEventListener("click", stopScan);
