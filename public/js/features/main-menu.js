// The menu's rows: what each has to say for itself right now, and the wallet's balance.
//
// A row's grey line is its description until there is something better to put there:
// what is unread, how many are talking, who is live. Nothing here is fetched except the
// streams, and those not more than once every few minutes.

import { formatAmount } from "../cashu/token.js";
import { t } from "../i18n/index.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let about, askStreams, handle, hasProfile, streamsLive, talking, unread;
export function wireMainMenu(app) {
	({ about, askStreams, handle, hasProfile, streamsLive, talking, unread } = app);
}

const gate = document.getElementById("nameGate");
const list = document.getElementById("menuList");
const eye = document.getElementById("menuWalletEye");

const STORAGE_SHOW = "glub_menu_balance"; // "1" = shown; people look at each other's screens
const REFRESH_MS = 5000;

const showing = () => {
	try {
		return localStorage.getItem(STORAGE_SHOW) === "1";
	} catch {
		return false;
	}
};

// Read from storage, as the panic button does: the wallet's own code is not loaded until
// the wallet is opened, and a menu is not a reason to.
function held() {
	const by = new Map();
	try {
		const w = JSON.parse(localStorage.getItem("glub_wallet_v1") || "null");
		for (const p of w?.proofs || []) by.set(p.unit, (by.get(p.unit) || 0) + (Number(p.amount) || 0));
	} catch {}
	const [unit, amount] = [...by].sort((a, b) => b[1] - a[1])[0] || ["sat", 0];
	return amount > 0 ? formatAmount(amount, unit) : "";
}

// `now` is the live line, or "" for the description. `hot` is something waiting for you.
function say(key, now, hot = false) {
	const el = list.querySelector(`[data-menu="${key}"] .menuHint`);
	if (!el) return;
	const text = now || t(`menu.${key}_hint`);
	if (el.textContent !== text) el.textContent = text;
	el.classList.toggle("hot", hot);
}

export function syncMenu() {
	if (!gate.classList.contains("show")) return;
	const mail = unread();
	say("messages", mail ? t("menu.unread", { count: mail }) : "", mail > 0);
	const near = about();
	say("contacts", near ? t("menu.about_now", { count: near }) : "");
	const people = talking();
	say("map", people ? t("menu.talking", { count: people }) : "");
	const live = streamsLive();
	say("live", live ? t("menu.live_now", { count: live }) : "");
	const amount = held();
	const show = showing();
	say("wallet", amount && (show ? amount : t("menu.balance_hidden")));
	eye.hidden = !amount; // nothing in it: nothing to hide
	eye.setAttribute("aria-pressed", show ? "true" : "false");
	eye.setAttribute("aria-label", t(show ? "menu.balance_hide" : "menu.balance_show"));
	list.querySelector('[data-menu="profile"]').hidden = !hasProfile();
	say("profile", handle());
}

let timer = 0;
export function menuOpened() {
	syncMenu();
	askStreams().then(syncMenu, () => {});
	clearInterval(timer);
	timer = setInterval(() => {
		if (!gate.classList.contains("show")) return void clearInterval(timer);
		syncMenu();
	}, REFRESH_MS);
}

eye.addEventListener("click", () => {
	try {
		if (showing()) localStorage.removeItem(STORAGE_SHOW);
		else localStorage.setItem(STORAGE_SHOW, "1");
	} catch {}
	syncMenu();
});
