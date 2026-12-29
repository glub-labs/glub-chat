// Developer mode's box showing a signed event.

import { t } from "../i18n/index.js";

const jsonGate = document.getElementById("jsonGate");
const jsonBody = document.getElementById("jsonBody");
const jsonRelay = document.getElementById("jsonRelay");
const jsonCopy = document.getElementById("jsonCopy");
const jsonClose = document.getElementById("jsonClose");

// The event as a relay handed it over, with the fields in NIP-01's own order.
//
// Written out field by field rather than handed to JSON.stringify whole, for two
// reasons.
//
// Order: stringify emits keys in insertion order, which is whatever order the parser
// happened to see them in - so the same event could print differently depending on
// which relay sent it, and the id could end up somewhere in the middle. NIP-01 names
// an order; using it means the box always looks the same and always opens with the id.
//
// Tags: at indent 2, stringify puts every tag on four lines of its own, so a perfectly
// ordinary message with four tags fills the whole box with ["g",\n "9q5"\n] and pushes
// the content and the signature off the bottom. A tag is a short flat array and reads
// as one line. Still valid JSON either way - this is the thing you paste into a relay
// query, so it has to survive being parsed again.
function eventJson(ev) {
	const q = (v) => JSON.stringify(v); // the escaping rules are not ours to reinvent
	const tags = (Array.isArray(ev.tags) ? ev.tags : []).map((tag) => "\t\t" + q(tag));
	return [
		"{",
		`\t"id": ${q(ev.id)},`,
		`\t"pubkey": ${q(ev.pubkey)},`,
		`\t"created_at": ${Number(ev.created_at)},`,
		`\t"kind": ${Number(ev.kind)},`,
		tags.length ? `\t"tags": [\n${tags.join(",\n")}\n\t],` : `\t"tags": [],`,
		`\t"content": ${q(typeof ev.content === "string" ? ev.content : "")},`,
		`\t"sig": ${q(ev.sig)}`,
		"}",
	].join("\n");
}

// The box itself, for anything holding an event: the action popup above.
export function showJsonView(raw, host = "") {
	show(eventJson(raw), host, true);
}

// The same box for an event that has to be fetched first: open at once and saying so, then
// filled in. `find` resolves to { raw, host }, or null when nobody has it any more.
export async function showJsonWhenFound(find) {
	show(t("actions.json_finding"), "", false);
	const mine = showing;
	const got = await find.catch(() => null);
	if (mine !== showing) return; // closed since, or showing something else
	if (got?.raw) showJsonView(got.raw, got.host);
	else show(t("actions.json_missing"), "", false);
}

let showing = 0;
function show(text, host, copyable) {
	showing++;
	jsonRelay.textContent = host;
	jsonRelay.hidden = !host;
	jsonCopy.hidden = !copyable;
	jsonBody.textContent = text;
	jsonBody.scrollTop = 0;
	jsonBody.scrollLeft = 0;
	jsonGate.classList.add("show");
}

function closeJsonView() {
	showing++;
	jsonGate.classList.remove("show");
	jsonBody.textContent = ""; // nothing left holding an event once the box is shut
	jsonRelay.textContent = "";
	jsonRelay.hidden = true;
}
jsonClose.addEventListener("click", closeJsonView);
jsonGate.addEventListener("click", (e) => {
	if (e.target === jsonGate) closeJsonView();
});
jsonCopy.addEventListener("click", async () => {
	const text = jsonBody.textContent || "";
	if (!text) return;
	// the button says what happened rather than a toast over the box you are reading,
	// and puts its own label back so a second copy still reads as an action
	const label = t("actions.json_copy");
	try {
		await navigator.clipboard.writeText(text);
		jsonCopy.textContent = t("actions.json_copied");
	} catch {
		jsonCopy.textContent = t("actions.json_copy_failed");
	}
	setTimeout(() => {
		jsonCopy.textContent = label;
	}, 1400);
});
