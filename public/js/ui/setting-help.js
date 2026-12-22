// A setting's explanation, opened in place under its row.

import { t } from "../i18n/index.js";
import { formatDistance } from "../core/places.js";

export const settingsList = document.getElementById("settingsList");

// --- settings help, in place ------------------------------------------------------
//
// Tapping a setting's NAME unfolds its description directly under the row, and
// tapping the name again folds it away; the name lights up while it is open. One open
// at a time. The setting itself changes only from its control - the "[ on ]" switch,
// the select, the stepper - never from a tap on the words beside it.
//
// This replaced a panel pinned over the top of the list, which took a sixth of a
// phone screen before anything was touched, opened on a description nobody asked
// for, and answered a tap at the bottom of the list at the top of it.
//
// Rows are <label for=...>, so a tap ANYWHERE in one used to flip the switch. That
// default is cancelled for every tap that is not on the control itself (see the
// click handler below), which is what lets the name do something else.
function settingHelpRows() {
	return settingsList.querySelectorAll("[data-desc]");
}

// the name is the row's first child (its text is rewritten by the i18n pass on a
// language change, which leaves these attributes alone)
export function markSettingNames() {
	for (const row of settingHelpRows()) {
		const name = row.firstElementChild;
		if (!name || name.classList.contains("settingName")) continue;
		// Only words can be a name. A row that opens with a control - the panic button,
		// the key-mint field - has no label to tap, and making the control itself the
		// help toggle would hijack it (every tap on the field, or the wipe, would also
		// fold a tip open). Those rows simply have no tip.
		const CONTROL = "button, input, select, textarea, a";
		if (name.matches(CONTROL) || name.querySelector(CONTROL)) continue;
		name.classList.add("settingName");
		name.setAttribute("role", "button");
		name.setAttribute("tabindex", "0");
		name.setAttribute("aria-expanded", "false");
	}
}

export function closeSettingHelp() {
	for (const open of settingsList.querySelectorAll(".settingHelpText")) open.remove();
	for (const n of settingsList.querySelectorAll('.settingName[aria-expanded="true"]')) n.setAttribute("aria-expanded", "false");
}

// A tip's text. {region} is the size of a home region (a precision-2 geohash, ~1250 km
// across) in the reader's own units, through the same formatDistance the location
// labels use - "~1250 km" or "~777 mi".
function settingHelp(key) {
	return t(key, { region: formatDistance(1250) });
}

function toggleSettingHelp(name) {
	const row = name.closest("[data-desc]");
	if (!row) return;
	const wasOpen = name.getAttribute("aria-expanded") === "true";
	closeSettingHelp();
	if (wasOpen) return;
	const text = document.createElement("div");
	text.className = "settingHelpText";
	text.dataset.descKey = row.getAttribute("data-desc");
	text.textContent = settingHelp(text.dataset.descKey);
	// A one-line row takes its tip underneath it. A SECTION (the profile editor, the
	// identity block) has its name as a heading over a stack of fields, and a tip after
	// the whole section would land below all of them - so there it goes right under the
	// heading it explains.
	(row.classList.contains("settingRow") ? row : name).after(text);
	name.setAttribute("aria-expanded", "true");
	// on a phone the row may be at the foot of the screen; keep what just opened visible
	text.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

// a language change rewrites whatever is open
export function renderSettingHelp() {
	for (const open of settingsList.querySelectorAll(".settingHelpText")) open.textContent = settingHelp(open.dataset.descKey);
}
// A setting's name toggles its description; only the control changes the setting.
// See the settings help block for why the label's own default is cancelled.
const SETTING_CONTROLS = ".toggleVisual, input, select, textarea, button, a, .settingSelectWrap";
settingsList.addEventListener("click", (e) => {
	const name = e.target.closest(".settingName");
	if (name && settingsList.contains(name)) {
		e.preventDefault();
		toggleSettingHelp(name);
		return;
	}
	// anywhere else in a label row that is not the control: no longer a switch
	const row = e.target.closest("label.settingRow");
	if (row && !e.target.closest(SETTING_CONTROLS)) e.preventDefault();
});
// ...and from a keyboard: enter or space on a focused name
settingsList.addEventListener("keydown", (e) => {
	if (e.key !== "Enter" && e.key !== " ") return;
	const name = e.target.closest?.(".settingName");
	if (!name) return;
	e.preventDefault();
	toggleSettingHelp(name);
});
