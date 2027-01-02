// Private groups that bitchat users can be in too: the screens. What a group IS lives in
// nostr/bcGroups.js, the bytes in nostr/bcProtocol.js. A group is read and written in the
// ordinary chat view, through the same slot a guild uses (see focusGuild in app.js).

import { identity, name } from "../core/session.js";
import { clipText, escapeHtml } from "../core/text.js";
import { t } from "../i18n/index.js";
import { askConfirm } from "../ui/confirm.js";
import { icon } from "../ui/icons.js";
import { wirePaste } from "../ui/paste.js";
import { createGroups } from "../nostr/bcGroups.js";
import { acceptanceText, friendLink, parseAcceptance, parseFriendLink, groupNameOk } from "../nostr/bcProtocol.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let app = {};
export function wireGroups(fns) {
	app = fns;
}

export const groups = createGroups({
	getIdentity: () => identity,
	getName: () => name || "anon",
	send: (kind, payload, to) => app.sendGroupPacket(kind, payload, to, groups.myId().peerId),
	isBlocked: (pk) => !!app.isBlocked?.(pk),
	onChange: () => {
		renderGroupGate();
		app.onGroupsChanged?.();
	},
	onMessage: (g, msg) => app.onGroupMessage?.(g, msg),
	onNotice(what, d) {
		if (what === "joined" && !d.mine) app.say(t("groups.joined", { name: clipText(d.group.name, 24), who: clipText(d.by, 24) }));
		else if (what === "invited") app.onGroupInvite?.(d.invite);
		else if (what === "removed") {
			app.say(t("groups.removed", { name: clipText(d.group.name, 24) }));
			app.leftGroup(d.group.gid);
		}
	},
});

const gate = document.getElementById("groupGate");
const title = document.getElementById("groupTitle");
const body = document.getElementById("groupBody");
const paste = document.getElementById("groupPaste");
const pasteState = document.getElementById("groupPasteState");
const copyBtn = document.getElementById("groupLinkCopy");
const qrBtn = document.getElementById("groupLinkQr");
const qrBox = document.getElementById("groupQr");
const leaveBtn = document.getElementById("groupLeave");
export const groupGate = gate;

let gid = ""; // the group on show

export function openGroupGate(id) {
	if (!groups.get(id)) return;
	gid = id;
	paste.value = "";
	pasteState.hidden = true;
	qrBox.hidden = true;
	codeLabel(qrBtn, qrBox, "groups.code");
	copyBtn.textContent = t("groups.link_copy");
	gate.classList.add("show");
	renderGroupGate();
}

export function closeGroupGate() {
	gate.classList.remove("show");
}

const handle = (who, pk) => `<span class="groupWho">${escapeHtml(clipText(who || "anon", 24))}</span><span class="sfx">#${escapeHtml(String(pk || "").slice(-4))}</span>`;
const act = (kind, fp, label, danger = false) => `<button type="button" class="${danger ? "guildForget" : "guildShow"}" data-group-${kind}="${escapeHtml(fp)}">${escapeHtml(label)}</button>`;

export function renderGroupGate() {
	if (!gate.classList.contains("show")) return;
	const g = groups.get(gid);
	if (!g) return closeGroupGate(); // left, or removed while it was open
	title.textContent = clipText(g.name, 24);
	leaveBtn.hidden = false;
	const admin = groups.isAdmin(g);
	const people = groups.contacts().sort((a, b) => a.name.localeCompare(b.name));
	let html = `<div class="groupHead">${escapeHtml(t("groups.members", { count: g.members.length }))}</div>`;
	html += g.members.map((m) => {
		const me = groups.isMe(m);
		const tag = me ? t("groups.you") : m.fp === g.creator || g.admins.includes(m.fp) ? t("groups.admin") : "";
		return `<div class="groupRow">${handle(m.nick, m.pk || m.fp)}<span class="groupTag">${escapeHtml(tag)}</span>` +
			(admin && !me && m.fp !== g.creator ? act("remove", m.fp, t("groups.remove"), true) : "") + `</div>`;
	}).join("");
	if (admin) {
		const rest = people.filter((c) => !g.members.some((m) => m.fp === c.fp));
		if (rest.length || !people.length) html += `<div class="groupHead">${escapeHtml(t("groups.add_people"))}</div>`;
		html += rest.map((c) => `<div class="groupRow">${handle(c.name, c.pk)}<span class="groupTag"></span>` +
			act("add", c.fp, t("groups.add")) + `</div>`).join("");
		if (!people.length) html += `<div class="guildIntro groupNone">${escapeHtml(t("groups.no_contacts"))}</div>`;
	}
	body.innerHTML = html;
	document.getElementById("groupPeople").hidden = !admin;
}

// --- getting to know somebody --------------------------------------------------------

// their link, from wherever: they are kept, and told, so they can add you too
export function useFriendLink(raw) {
	const c = parseFriendLink(raw);
	if (!c) return null;
	if (c.pk === identity.pk) return { own: true };
	const kept = groups.addContact(c, { added: true });
	if (!kept) return null;
	app.sendContact(c.pk, acceptanceText(groups.myId(), { mutual: c.mutual }));
	return { name: kept.contact.name, pk: c.pk };
}

// bitchat's "you were added" message. Kept, so they can be picked from the list; an
// invitation from them still waits for a yes (see takeState).
export function takeFavorite(content, pk, who) {
	const c = parseAcceptance(content, pk, who);
	const kept = c && groups.addContact(c);
	return kept && kept.fresh ? kept.contact : null;
}

function tell(text, bad = false) {
	pasteState.hidden = !text;
	pasteState.textContent = text;
	pasteState.dataset.bad = bad ? "1" : "0";
}

wirePaste(document.getElementById("groupPasteBtn"), paste, (text) => tell(text, true));
paste.addEventListener("input", () => {
	const raw = paste.value.trim();
	if (!raw) return tell("");
	const got = useFriendLink(raw);
	if (!got) return tell(t("groups.link_bad"), true);
	if (got.own) return tell(t("groups.link_own"), true);
	paste.value = "";
	tell(t("groups.link_added", { name: clipText(got.name, 24) }));
});

// your own bitchat link, from here or the contacts page
export async function copyMyLink(btn) {
	let ok = true;
	try {
		await navigator.clipboard.writeText(friendLink(groups.myId(), name));
	} catch {
		ok = false;
	}
	btn.textContent = t(ok ? "guild.invite_copied" : "guild.pass_copy_failed");
	setTimeout(() => (btn.textContent = t("groups.link_copy")), 1800);
}
copyBtn.addEventListener("click", () => copyMyLink(copyBtn));

export async function drawMyCode(box) {
	try {
		const { default: qrcode } = await import("https://esm.sh/qrcode-generator@1.4.4");
		const qr = qrcode(0, "L");
		qr.addData(friendLink(groups.myId(), name, { app: true }));
		qr.make();
		box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
		box.hidden = false;
		box.scrollIntoView({ block: "nearest" });
	} catch {} // no QR: the link still copies
}
// A button that shows a code says "hide" while it is up: `key`, and `key`_hide. The key goes on the element,
// so a change of language re-reads the right one.
export function codeLabel(btn, box, key) {
	btn.dataset.i18n = box.hidden ? key : `${key}_hide`;
	btn.textContent = t(btn.dataset.i18n);
	btn.setAttribute("aria-expanded", String(!box.hidden));
}
qrBtn.addEventListener("click", async () => {
	if (qrBox.hidden) await drawMyCode(qrBox);
	else qrBox.hidden = true;
	codeLabel(qrBtn, qrBox, "groups.code");
});

body.addEventListener("click", async (e) => {
	const btn = e.target.closest("button");
	if (!btn) return;
	const { groupAdd, groupRemove } = btn.dataset;
	if (groupAdd) groups.addMember(gid, groupAdd);
	else if (groupRemove) {
		const g = groups.get(gid);
		const m = g?.members.find((x) => x.fp === groupRemove);
		if (!m) return;
		const yes = await askConfirm({
			title: t("groups.remove_confirm"),
			preview: `${clipText(m.nick, 24)}\n${t("groups.remove_note")}`,
			ok: t("groups.remove"),
		});
		if (yes) groups.removeMember(g.gid, m.fp);
	}
});

leaveBtn.addEventListener("click", async () => {
	const g = groups.get(gid);
	if (!g) return;
	const yes = await askConfirm({
		title: t("groups.leave_confirm"),
		preview: `${clipText(g.name, 40)}\n${t(groups.isAdmin(g) && g.members.length > 1 ? "groups.leave_note_admin" : "groups.leave_note")}`,
		ok: t("groups.leave"),
	});
	if (!yes) return;
	groups.leave(g.gid);
	closeGroupGate();
	app.leftGroup(g.gid);
});
document.getElementById("groupClose").addEventListener("click", closeGroupGate);

// --- a new chat: one person, a group, or a guild ----------------------------------------------------

const guildForm = document.getElementById("guildForm");
const groupForm = document.getElementById("groupForm");
const personForm = document.getElementById("personForm");
const intro = document.getElementById("guildIntro");
const nameInput = document.getElementById("groupName");
const kinds = { person: document.getElementById("guildKindPerson"), people: document.getElementById("guildKindPeople"), pass: document.getElementById("guildKindPass") };
const STORAGE_KIND = "glub_new_room";

// which of the three is up; the last one used is where it opens
export function showRoomKind(kind = localStorage.getItem(STORAGE_KIND)) {
	if (!kinds[kind]) kind = "person";
	for (const [k, btn] of Object.entries(kinds)) btn.setAttribute("aria-selected", String(k === kind));
	personForm.hidden = kind !== "person";
	groupForm.hidden = kind !== "people";
	guildForm.hidden = kind !== "pass";
	intro.hidden = kind === "person"; // a search box needs no explaining
	intro.textContent = t(kind === "people" ? "groups.intro" : "guild.subtitle_1");
	nameInput.value = "";
	app.onRoomKind?.(kind);
}
for (const [k, btn] of Object.entries(kinds)) {
	btn.addEventListener("click", () => {
		localStorage.setItem(STORAGE_KIND, k);
		showRoomKind(k);
	});
}
groupForm.addEventListener("submit", (e) => {
	e.preventDefault();
	if (!groupNameOk(nameInput.value)) return nameInput.focus();
	const g = groups.create(nameInput.value);
	if (!g) return;
	nameInput.value = "";
	app.focusGroup(g);
	openGroupGate(g.gid); // an empty group's next step is always the same one
});

const unreadHtml = (g) => (g.unread ? `<span class="dmRowUnread">${g.unread}</span>` : "");
function inviteRow(i) {
	return `<div class="guildRow groupInvite"><span class="guildName">${escapeHtml(clipText(i.name, 24))}</span>` +
		`<span class="guildFreq">${escapeHtml(t("groups.invited_by", { who: `${clipText(i.by, 16)}#${i.pk.slice(-4)}` }))}</span>` +
		act("yes", i.gid, t("groups.join")) + act("no", i.gid, t("groups.decline"), true) + `</div>`;
}
// in the messages list: -> [{ ts, html }], to be sorted in with the people
export function groupInboxRows(ago) {
	return groups.list().map((g) => {
		const last = [...g.msgs].reverse().find((m) => !/^\[react:/.test(m.body));
		const ts = Math.floor((last?.ts || g.at) / 1000);
		const line = last ? `${last.pk === identity.pk ? "→" : clipText(last.nick, 12) + ":"} ${last.body.replace(/^> [^\n]*\n\n/, "")}` : t("groups.members", { count: g.members.length });
		return { ts, html: `<div class="dmRow" data-group="${escapeHtml(g.gid)}">${icon("group")}<span class="dmRowMain"><span class="dmRowName groupName">${escapeHtml(clipText(g.name, 24))}</span>` +
			`<span class="dmRowPreview">${escapeHtml(clipText(line, 40))}</span></span>` +
			`<span class="dmRowSide"><button type="button" class="dmRowInfo" data-group-info="${escapeHtml(g.gid)}">${escapeHtml(t("dm.info"))}</button><span class="dmRowTime">${escapeHtml(ago(ts))}</span>${unreadHtml(g)}</span></div>` };
	});
}
export const groupInvitesHtml = () => groups.invites().map(inviteRow).join("");

// a tap on any of those rows; true when it was one of ours
export function groupRowTap(e) {
	const el = e.target.closest("[data-group-yes], [data-group-no], [data-group-info], [data-group]");
	if (!el) return !!e.target.closest(".groupInvite");
	const { groupYes, groupNo, groupInfo, group } = el.dataset;
	if (groupYes) {
		groups.answerInvite(groupYes, true);
		const g = groups.get(groupYes);
		if (g) app.focusGroup(g);
	} else if (groupNo) groups.answerInvite(groupNo, false);
	else if (groupInfo) openGroupGate(groupInfo);
	else if (groups.get(group)) app.focusGroup(groups.get(group));
	return true;
}
