// "paste", inside the end of a text box: what was copied goes in, and the box takes it from
// there as if it had been typed.

import { t } from "../i18n/index.js";

// `tell(text)` puts a line under the box when the clipboard gives nothing
export function wirePaste(btn, field, tell) {
	btn.addEventListener("click", async () => {
		let text = "";
		try {
			text = (await navigator.clipboard.readText()).trim();
		} catch {
			return tell(t("wallet.err_clipboard"));
		}
		if (!text) return tell(t("wallet.err_clipboard_empty"));
		field.value = text;
		field.dispatchEvent(new Event("input", { bubbles: true }));
	});
}
