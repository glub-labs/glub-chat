// Editing your own nostr profile.

import { makeProfileEvent } from "../nostr/protocol.js";
import { t } from "../i18n/index.js";
import { outbox } from "../nostr/outbox.js";
import { UPLOAD_MAX_BYTES, UPLOAD_MAX_MB, uploadToBlossom } from "../nostr/blossom.js";
import { fetchProfileMetadata, profileRelayUrls, publishProfileMetadata } from "../nostr/profileEdit.js";
import { getProfilesEnabled, outgoingClient } from "../core/prefs.js";
import { askConfirm } from "../ui/confirm.js";
import { identity } from "../core/session.js";

// The app's own functions this calls. app.js hands them over before anything here runs.
let bustSelfProfile, closeSettings, uploadFailText;
export function wireProfileEdit(app) {
	({ bustSelfProfile, closeSettings, uploadFailText } = app);
}

const profileEditSection = document.getElementById("profileEditSection");
const profileEditBannerImg = document.getElementById("profileEditBannerImg");
const profileEditBannerBtn = document.getElementById("profileEditBannerBtn");
const profileEditAvatarImg = document.getElementById("profileEditAvatarImg");
const profileEditAvatarBtn = document.getElementById("profileEditAvatarBtn");
const profileEditUploadStatus = document.getElementById("profileEditUploadStatus");
const profileEditName = document.getElementById("profileEditName");
const profileEditAbout = document.getElementById("profileEditAbout");
const profileEditLud16 = document.getElementById("profileEditLud16");
const profileEditNip05 = document.getElementById("profileEditNip05");
const profileEditWebsite = document.getElementById("profileEditWebsite");
const profileEditSave = document.getElementById("profileEditSave");
const profileEditStatus = document.getElementById("profileEditStatus");
const profileEditFile = document.getElementById("profileEditFile");

// --- nostr profile editing (kind-0 metadata) --------------------------------
// Edit your own public nostr profile from settings: display name / bio / zap
// address (lud16) / nip05 / website, plus an avatar + banner uploaded to
// the upload host. A save MERGES onto your current kind-0 (so fields set in other
// clients aren't clobbered) and republishes the whole directory to the profile
// relays - see nostr/profileEdit.js. Gated on the "nostr profiles" setting;
// publishing works relay-direct regardless of server assist.

let profileEditLoaded = false; // has the form been prefilled this session?
export let profileEditLoadedPk = null; // the identity that prefill belongs to
export let loadedProfileContent = {}; // the full kind-0 json we merge onto at save
let profileRead = false; // ...and it is what the relays hold, not just what could not be found
let profilePicUrl = ""; // current avatar url (prefilled / freshly uploaded)
let profileBannerUrl = ""; // current banner url
let profileUploadTarget = null; // "picture" | "banner" while the file dialog is open
let profileUploadBusy = false;
let profileSaveBusy = false;

// show/hide the editor with the profiles setting; kick a one-time prefill when
// it first becomes visible.
export function syncProfileEditVisibility() {
	const show = getProfilesEnabled();
	profileEditSection.hidden = !show;
	if (show) loadProfileEdit();
}

function renderProfileImages() {
	profileEditAvatarImg.hidden = !profilePicUrl;
	if (profilePicUrl) profileEditAvatarImg.src = profilePicUrl;
	profileEditBannerImg.hidden = !profileBannerUrl;
	if (profileBannerUrl) profileEditBannerImg.src = profileBannerUrl;
}

function setProfileEditStatus(text, kind) {
	profileEditStatus.textContent = text || "";
	profileEditStatus.className = `profileEditSaveStatus ${kind || ""}`;
}

function setProfileUploadStatus(text, isError) {
	profileEditUploadStatus.textContent = text || "";
	profileEditUploadStatus.classList.toggle("error", !!isError);
}

// fetch the current kind-0 and fill the form. Done once per identity per session
// (re-reading on every settings-open would hammer relays); a rotate/import that
// reloads the page resets it, and a changed identity re-fetches.
async function loadProfileEdit() {
	if (profileEditLoaded && profileEditLoadedPk === identity.pk) return;
	profileEditLoaded = true;
	profileEditLoadedPk = identity.pk;
	// Blank the form BEFORE the fetch, not after it lands. A profile belongs to a
	// key, and between rotating and the answer coming back we have nothing to say
	// about the new one - so leaving the old key's name and avatar sitting in the
	// boxes under "loading profile..." offers a save that would republish somebody
	// else's profile under this key, and told the mint warning there was a profile
	// here when there is not.
	loadedProfileContent = {};
	profileRead = false;
	fillProfileEditForm({});
	setProfileEditStatus(t("settings.profile_loading"));
	let content = {};
	let read = false;
	try {
		const res = await fetchProfileMetadata(identity.pk);
		content = res.content || {};
		read = res.reached;
	} catch {
		content = {};
	}
	if (profileEditLoadedPk !== identity.pk) return; // identity changed mid-fetch
	if (profileRead) return; // saved meanwhile, which read it itself
	profileRead = read;
	loadedProfileContent = content;
	fillProfileEditForm(content);
	setProfileEditStatus("");
}

// Put a kind-0's fields in the boxes. Shared by the prefill and by the revert an
// abandoned edit does, which were the same seven lines twice.
function fillProfileEditForm(content) {
	const c = content || {};
	const str = (v) => (typeof v === "string" ? v : "");
	profileEditName.value = str(c.name) || str(c.display_name);
	profileEditAbout.value = str(c.about);
	profileEditLud16.value = str(c.lud16);
	profileEditNip05.value = str(c.nip05);
	profileEditWebsite.value = str(c.website);
	profilePicUrl = str(c.picture);
	profileBannerUrl = str(c.banner);
	renderProfileImages();
}

async function uploadProfileImage(file, target) {
	if (!file || profileUploadBusy) return;
	if (!file.type.startsWith("image/")) return;
	if (file.size > UPLOAD_MAX_BYTES) {
		setProfileUploadStatus(t("notes.too_large", { max: UPLOAD_MAX_MB }), true);
		return;
	}
	profileUploadBusy = true;
	profileEditAvatarBtn.disabled = true;
	profileEditBannerBtn.disabled = true;
	setProfileUploadStatus(t("notes.uploading"));
	try {
		const { url } = await uploadToBlossom(file, identity);
		if (target === "banner") profileBannerUrl = url;
		else profilePicUrl = url;
		renderProfileImages();
		setProfileUploadStatus("");
	} catch (err) {
		console.error("[media] profile image upload failed:", err);
		setProfileUploadStatus(uploadFailText("notes.upload_failed", err), true);
	}
	profileUploadBusy = false;
	profileEditAvatarBtn.disabled = false;
	profileEditBannerBtn.disabled = false;
}

profileEditAvatarBtn.addEventListener("click", () => {
	profileUploadTarget = "picture";
	profileEditFile.click();
});
profileEditBannerBtn.addEventListener("click", () => {
	profileUploadTarget = "banner";
	profileEditFile.click();
});
profileEditFile.addEventListener("change", () => {
	const file = profileEditFile.files && profileEditFile.files[0];
	const target = profileUploadTarget;
	profileEditFile.value = ""; // reset so the same file can be re-picked
	if (file) uploadProfileImage(file, target);
});

async function saveProfile() {
	if (profileSaveBusy) return;
	profileSaveBusy = true;
	profileEditSave.disabled = true;
	setProfileEditStatus(t("settings.profile_saving"));

	// merge onto whatever we loaded (preserving keys we don't surface); a cleared
	// text field deletes its key rather than writing an empty string.
	//
	// If it could not be read when the form opened, it is read now: an empty box then
	// means "never shown", not "cleared", and with nothing to go by nothing is published.
	const shown = profileRead;
	if (!shown) {
		const pk = identity.pk;
		const res = await fetchProfileMetadata(pk).catch(() => null);
		if (!res?.reached || pk !== identity.pk) {
			setProfileEditStatus(t("settings.profile_save_failed"), "error");
			profileSaveBusy = false;
			profileEditSave.disabled = false;
			return;
		}
		loadedProfileContent = res.content;
		profileRead = true;
	}
	const merged = { ...loadedProfileContent };
	const setOrDel = (key, val) => {
		const v = (val || "").trim();
		if (v) merged[key] = v;
		else if (shown) delete merged[key];
	};
	setOrDel("name", profileEditName.value);
	setOrDel("about", profileEditAbout.value);
	setOrDel("lud16", profileEditLud16.value);
	setOrDel("nip05", profileEditNip05.value);
	setOrDel("website", profileEditWebsite.value);
	if (profilePicUrl) merged.picture = profilePicUrl;
	else if (shown) delete merged.picture;
	if (profileBannerUrl) merged.banner = profileBannerUrl;
	else if (shown) delete merged.banner;

	try {
		const event = makeProfileEvent({
			content: JSON.stringify(merged),
			sk: identity.sk,
			pk: identity.pk,
			client: outgoingClient(),
		});
		const { accepted } = await publishProfileMetadata(event);
		// held and re-sent until relays confirm it; a newer save replaces an older one
		// still waiting, since only the latest profile counts
		outbox.enqueue(event, profileRelayUrls(), { sentNow: accepted > 0, tag: "profile", supersede: true });
		loadedProfileContent = merged; // a follow-up save merges onto the new state
		if (accepted > 0) {
			setProfileEditStatus(t("settings.profile_saved", { count: accepted }), "ok");
			bustSelfProfile();
		} else {
			setProfileEditStatus(t("settings.profile_queued"), "ok");
		}
	} catch {
		setProfileEditStatus(t("settings.profile_save_failed"), "error");
	}
	profileSaveBusy = false;
	profileEditSave.disabled = false;
}

profileEditSave.addEventListener("click", saveProfile);

// What the form is currently saying, in the same shape saveProfile would publish.
// Compared against what was LOADED, so "dirty" means "differs from the copy on the
// relays" rather than "you touched a field" - retyping a name to what it already was
// is not an unsaved change, and should not be worth a popup.
function profileEditSnapshot() {
	const v = (el) => (el.value || "").trim();
	return JSON.stringify([
		v(profileEditName), v(profileEditAbout), v(profileEditLud16),
		v(profileEditNip05), v(profileEditWebsite), profilePicUrl || "", profileBannerUrl || "",
	]);
}

function loadedProfileSnapshot() {
	const c = loadedProfileContent || {};
	const s = (x) => (typeof x === "string" ? x.trim() : "");
	// name falls back to display_name exactly as the prefill does, or a profile that
	// only carries display_name would read as edited the moment settings opened
	return JSON.stringify([
		s(c.name) || s(c.display_name), s(c.about), s(c.lud16),
		s(c.nip05), s(c.website), s(c.picture), s(c.banner),
	]);
}

function profileEditDirty() {
	// nothing was ever loaded (profiles off, or the section never opened) so there is
	// nothing to have changed - and comparing against {} would call every field dirty
	if (!getProfilesEnabled() || !profileEditLoaded || profileEditLoadedPk !== identity.pk) return false;
	return profileEditSnapshot() !== loadedProfileSnapshot();
}

// Leaving settings with edits still in the form used to lose them silently: the
// panel closes, the fields keep their values in the DOM, and the next open re-reads
// nothing - but nothing was published either, so a profile you thought you had
// changed was unchanged everywhere that matters.
//
// Same question the guild forget asks, for the same reason: it is one tap, it is
// not obviously destructive, and you only find out later.
export async function closeSettingsChecked() {
	if (!profileEditDirty()) {
		closeSettings();
		return;
	}
	const yes = await askConfirm({
		title: t("settings.profile_unsaved"),
		preview: t("settings.profile_unsaved_note"),
		ok: t("settings.profile_unsaved_ok"),
	});
	if (!yes) return; // stay in settings, with the edits still in the form
	// leaving means abandoning them, so put the form back to what is actually
	// published - otherwise reopening shows edits that no longer exist anywhere
	revertProfileEdit();
	closeSettings();
}

function revertProfileEdit() {
	fillProfileEditForm(loadedProfileContent);
	setProfileEditStatus("");
}
