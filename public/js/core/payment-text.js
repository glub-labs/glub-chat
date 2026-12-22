// Payments found in text: invoices, tokens and addresses, and the chips drawn for them.

import { t } from "../i18n/index.js";
import { bolt11Sats, formatAmount, mintHost, parseToken } from "../cashu/token.js";
import { escapeHtml } from "./text.js";

// payment instruments bitchat surfaces in chat: cashu ecash tokens and
// bolt11 / lnurl / lightning: invoices. the raw strings are long unreadable
// blobs, so we swap each for a compact tap-to-copy chip (see richBody). Patterns
// mirror bitchat's own detector so the two clients agree on what counts.
const PAYMENT_SPECS = [
	{ kind: "cashu", re: /\bcashu[AB][A-Za-z0-9._-]{40,}/g },
	{ kind: "lightning", re: /\blightning:[^\s]+/gi }, // scheme-prefixed (matched first so it wins over the bare bolt11 inside it)
	{ kind: "lightning", re: /\bln(?:bc|tb|bcrt)[0-9][a-z0-9]{50,}/gi }, // bare bolt11
	{ kind: "lnurl", re: /\blnurl1[a-z0-9]{20,}/gi },
];

// find payment tokens in raw (un-escaped) text, as [{ start, end, raw, kind }]
// sorted by position with overlaps dropped (the earliest, longest match wins),
// capped so a paste-bomb of tokens can't spray hundreds of chips.
export function paymentTokens(text) {
	const hits = [];
	for (const { kind, re } of PAYMENT_SPECS) {
		re.lastIndex = 0;
		let m;
		while ((m = re.exec(text))) {
			let raw = m[0];
			// a trailing sentence mark shouldn't ride along in a copied invoice
			if (kind === "lightning" && /^lightning:/i.test(raw)) raw = raw.replace(/[.,;:!?)\]}>]+$/, "");
			hits.push({ start: m.index, end: m.index + raw.length, raw, kind });
			if (hits.length > 200) break;
		}
	}
	hits.sort((a, b) => a.start - b.start || b.end - a.end);
	const out = [];
	let lastEnd = 0;
	for (const h of hits) {
		if (h.start < lastEnd) continue; // overlaps an earlier chip
		out.push(h);
		lastEnd = h.end;
		if (out.length >= 6) break;
	}
	return out;
}

export function payChipHtml(tk) {
	const icon = tk.kind === "cashu" ? "" : "⚡"; // ⚡ already reads as lightning in-app (profile zap line)
	return (
		`<button type="button" class="payChip" data-kind="${tk.kind}" data-invoice="${escapeHtml(tk.raw)}">` +
		(icon ? `<span class="payChipIcon" aria-hidden="true">${icon}</span>` : "") +
		`<span class="payChipLabel">${escapeHtml(payChipLabel(tk))}</span>` +
		`</button>`
	);
}

// What a chip says. An ecash token is read locally - no network - and says what it
// holds and where from: "21 sat · mint.example.com". Anything it cannot read keeps the
// generic word. Cached, because rows re-render far more often than tokens change.
const tokenLabelCache = new Map();
function payChipLabel(tk) {
	if (tk.kind === "lightning") {
		const sats = bolt11Sats(tk.raw); // an invoice says what it asks for: "⚡ 21 sat"
		return sats ? formatAmount(sats, "sat") : t("payment.lightning");
	}
	if (tk.kind !== "cashu") return t("payment." + tk.kind);
	let label = tokenLabelCache.get(tk.raw);
	if (label === undefined) {
		const tok = parseToken(tk.raw);
		label = tok ? `${formatAmount(tok.amount, tok.unit)} · ${mintHost(tok.mint)}` : "";
		if (tokenLabelCache.size > 500) tokenLabelCache.delete(tokenLabelCache.keys().next().value);
		tokenLabelCache.set(tk.raw, label);
	}
	return label || t("payment.cashu");
}
