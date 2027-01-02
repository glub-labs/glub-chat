// Your people on one page: whoever you have added on bitchat, which is a thing you did on
// purpose, then whoever added you, then whoever you follow on nostr. The ones about right
// now come first in each.
//
// One field does everything that gets somebody onto it: type and it searches, paste an
// npub and there they are, paste a contact link and they are added.

import { identity } from "../core/session.js";
import { clipText, escapeHtml } from "../core/text.js";
import { t } from "../i18n/index.js";
import { askConfirm } from "../ui/confirm.js";
import { wirePaste } from "../ui/paste.js";
import { icon } from "../ui/icons.js";
import { copyMyLink, drawMyCode, groups, useFriendLink } from "./groups.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let app = null;
export function wireContacts(fns) {
	app = fns;
}

export const contactsGate = document.getElementById("contactsGate");
const find = document.getElementById("contactsFind");
const state = document.getElementById("contactsState");
const list = document.getElementById("contactsList");
const mine = document.getElementById("contactsMine");
const code = document.getElementById("contactsQr");
const copy = document.getElementById("contactsCopy");
const share = document.getElementById("contactsShare");

const ROWS_MAX = 200; // follows drawn at a time
const LOOK_UP = 40; // names asked for each time the page opens
const REFRESH_MS = 15_000;
const shown = () => contactsGate.classList.contains("show");

// -> [{ pk, who, bitchat, seen: { geo, ts } | null }], the ones about now first
function people() {
	const by = new Map();
	for (const f of app.follows()) by.set(f.pubkey, { pk: f.pubkey, who: f.petname || app.nameOf(f.pubkey), bitchat: false, group: "follow" });
	for (const c of groups.contacts()) {
		const p = by.get(c.pk) || { pk: c.pk, who: "", group: "them" };
		// opening your link is something anybody can do, so that alone does not put them on top
		by.set(c.pk, { ...p, who: p.who || app.nameOf(c.pk) || c.name, bitchat: true, group: c.added ? "you" : p.group });
	}
	by.delete(identity.pk);
	const seen = app.seenNow();
	return [...by.values()]
		.filter((p) => !app.isBlocked(p.pk))
		.map((p) => ({ ...p, seen: seen.get(p.pk) || null }))
		// by name; somebody with none yet goes after everybody who has one
		.sort((a, b) => !!b.seen - !!a.seen || !!b.who - !!a.who || a.who.localeCompare(b.who));
}

export const contactsAbout = () => people().filter((p) => p.seen).length;

function rowHtml(p, avatars) {
	const tag = p.seen ? t("contacts.seen", { geo: clipText(p.seen.geo, 10), ago: app.ago(p.seen.ts) }) : "";
	return `<div class="contactRow" data-contact="${escapeHtml(p.pk)}">` +
		(app.avatar(p.pk) || (avatars ? '<span class="avatar avatarBlank"></span>' : "")) +
		`<span class="contactName">${app.handle(p.who || "anon", p.pk)}</span>` +
		`<span class="contactTag">${escapeHtml(tag)}</span>` +
		(p.bitchat && (p.group !== "follow" || !app.cards()) ? `<button type="button" class="guildForget contactDrop" data-contact-drop="${escapeHtml(p.pk)}">${escapeHtml(t("groups.remove"))}</button>` : "") +
		`<button type="button" class="contactDm" data-contact-dm="${escapeHtml(p.pk)}" aria-label="${escapeHtml(t("actions.dm"))}">${icon("chat")}</button></div>`;
}

// The rows for what has been typed. Also the "person" page of a new chat.
export function peopleHtml(typed, { max = ROWS_MAX, more = false } = {}) {
	const q = String(typed || "").trim().replace(/^@/, "").toLowerCase();
	const all = people();
	const key = app.keyOf(typed);
	let hits = !q ? all : all.filter((p) => p.who.toLowerCase().includes(q) || p.pk.startsWith(q) || (key && p.pk === key));
	const stranger = key && !hits.length && key !== identity.pk; // somebody new
	if (stranger) hits = [{ pk: key, who: app.nameOf(key), bitchat: false, seen: null }];
	if (!hits.length) return `<div class="contactsNone">${escapeHtml(t(all.length ? "contacts.no_match" : "contacts.empty"))}</div>`;
	// whoever you added yourself leads, every one of them; your follows come last
	const you = hits.filter((p) => p.group === "you");
	const them = hits.filter((p) => p.group === "them");
	const rest = hits.filter((p) => !you.includes(p) && !them.includes(p));
	const rows = rest.slice(0, max);
	const avatars = [...you, ...them, ...rows].some((p) => app.avatar(p.pk));
	const head = (k) => `<div class="usersBarrier">${escapeHtml(t(k))}</div>`;
	const draw = (ps) => ps.map((p) => rowHtml(p, avatars)).join("");
	const left = rest.length - rows.length;
	return (you.length ? head("contacts.added") + draw(you) : "") +
		(them.length ? head("contacts.added_you") + draw(them) : "") +
		(rows.length ? (stranger ? "" : head("added.list_mine")) + draw(rows) : "") +
		(!left ? "" : more ? `<button type="button" class="idBtn addedMore" data-contacts-more>${escapeHtml(t("added.by_more"))}</button>`
			: `<div class="contactsNone">${escapeHtml(t("contacts.more", { count: left }))}</div>`);
}

let room = ROWS_MAX;
let drawTimer = 0;
export function renderContacts() {
	if (!shown()) return;
	const html = peopleHtml(find.value, { max: room, more: true });
	if (list.dataset.html === html) return;
	list.dataset.html = html;
	list.innerHTML = html;
}
// names land one at a time, and each is a repaint
export const renderContactsSoon = (also) => {
	drawTimer ||= setTimeout(() => {
		drawTimer = 0;
		renderContacts();
		also?.();
	}, 250);
};

function tell(text = "", bad = false) {
	state.hidden = !text;
	state.textContent = text;
	state.dataset.bad = bad ? "1" : "0";
}

// A contact link (bitchat's invite link), wherever it was pasted: -> { text, bad } to say, or null for anything else
export function takeLink(raw) {
	if (!/bitchat/i.test(raw)) return null;
	const got = useFriendLink(raw);
	if (!got) return /:\/\//.test(raw) ? { text: t("groups.link_bad"), bad: true } : null;
	return got.own ? { text: t("groups.link_own"), bad: true } : { text: t("groups.link_added", { name: clipText(got.name, 24) }), bad: false };
}

find.addEventListener("input", () => {
	const got = takeLink(find.value);
	if (got && !got.bad) find.value = "";
	tell(got?.text, got?.bad);
	renderContacts();
	const key = app.keyOf(find.value);
	if (key) app.lookUp(key).then(() => renderContactsSoon(), () => {});
});

wirePaste(document.getElementById("contactsFindBtn"), find, (text) => tell(text, true));

// names for the ones we have none for, a page's worth at a time
export function lookUpNames(done) {
	for (const p of people().filter((x) => !x.who).slice(0, LOOK_UP)) app.lookUp(p.pk).then(() => renderContactsSoon(done), () => {});
}

// your link and its code, open or shut; the button says which a tap does
function showMine(on) {
	mine.hidden = !on;
	code.hidden = true;
	share.dataset.i18n = on ? "contacts.share_hide" : "contacts.share"; // re-read on a change of language
	share.textContent = t(share.dataset.i18n);
	share.setAttribute("aria-expanded", String(on));
	if (on) drawMyCode(code);
}

let timer = 0;
export function openContacts() {
	find.value = "";
	room = ROWS_MAX;
	tell();
	showMine(false);
	contactsGate.classList.add("show");
	list.scrollTop = 0;
	delete list.dataset.html;
	renderContacts();
	app.loadFollows().then((ok) => {
		if (!shown()) return;
		if (!ok) tell(t("contacts.unreachable"), true);
		renderContacts();
		lookUpNames();
	});
	clearInterval(timer);
	timer = setInterval(() => (shown() ? renderContacts() : clearInterval(timer)), REFRESH_MS);
}

let scrolled = 0;
export function closeContacts() {
	if (shown()) scrolled = list.scrollTop; // a page that is not drawn forgets it
	contactsGate.classList.remove("show");
}

// out of a conversation opened from here: the search, the rows and the place as they were
export function backToContacts() {
	contactsGate.classList.add("show");
	renderContacts();
	list.scrollTop = scrolled;
	clearInterval(timer);
	timer = setInterval(() => (shown() ? renderContacts() : clearInterval(timer)), REFRESH_MS);
}

// a tap on a row, on either page; true when it was one
export function contactTap(e) {
	const el = e.target.closest("[data-contact-dm], [data-contact-drop], [data-contact]");
	if (!el) return false;
	const { contactDm, contactDrop, contact } = el.dataset;
	if (contactDrop) askToDrop(contactDrop);
	else if (contactDm || !app.cards()) app.openDm(contactDm || contact);
	else app.openCard(contact);
	return true;
}

export const isBitchatContact = (pk) => groups.isContact(pk);
export function dropBitchat(pk) {
	const c = groups.contacts().find((x) => x.pk === pk);
	if (c) groups.removeContact(c.fp);
}

async function askToDrop(pk) {
	const c = groups.contacts().find((x) => x.pk === pk);
	if (!c) return;
	const yes = await askConfirm({
		title: t("contacts.drop_confirm"),
		preview: `${clipText(app.nameOf(pk) || c.name || "anon", 24)}\n${t("contacts.drop_note")}`,
		ok: t("groups.remove"),
	});
	if (!yes) return;
	dropBitchat(pk);
	renderContacts();
}

list.addEventListener("click", (e) => {
	if (!e.target.closest("[data-contacts-more]")) return contactTap(e);
	room += ROWS_MAX;
	renderContacts();
});
document.getElementById("contactsClose").addEventListener("click", closeContacts);
share.addEventListener("click", () => showMine(mine.hidden));
copy.addEventListener("click", () => copyMyLink(copy));
