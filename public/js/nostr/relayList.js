export const DEFAULT_RELAY_CSV_URL =
	"https://raw.githubusercontent.com/permissionlesstech/bitchat/main/relays/online_relays_gps.csv";

function normalizeRelayUrl(raw) {
	const r = raw.trim();
	if (!r) return "";
	if (r.startsWith("wss://") || r.startsWith("ws://")) return r;
	return "wss://" + r;
}

// "host", "host:443" and "host/" are the same endpoint; the CSV lists some
// relays in more than one spelling, and duplicate rows would silently waste
// slots in every nearest-N slice consumers take off this list.
//
// Exported because the relay blocklist keys by exactly this notion of "the same
// endpoint" (see relayblock.js). One definition, so a relay somebody blocks cannot
// come back under a spelling this file already considers a duplicate.
export function canonicalHost(url) {
	return url
		.replace(/^wss?:\/\//, "")
		.replace(/\/+$/, "")
		.replace(/:443$/, "");
}

const FETCH_TIMEOUT_MS = 10_000;

// returns [{ url, lat, lon }], deduped by url
export async function fetchRelayList(url = DEFAULT_RELAY_CSV_URL) {
	// a request that is never answered must not be waited on for ever: a whole launch was
	const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) throw new Error(`relay list fetch failed: HTTP ${res.status}`);

	const text = await res.text();
	const lines = text.split(/\r?\n/);
	const seen = new Set();
	const relays = [];

	// skip header row
	for (let i = 1; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line) continue;

		const [rawUrl, rawLat, rawLon] = line.split(",");
		const url = normalizeRelayUrl(rawUrl || "");
		if (!url) continue;
		const host = canonicalHost(url);
		if (!host || seen.has(host)) continue;

		const lat = Number(rawLat);
		const lon = Number(rawLon);
		if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

		seen.add(host);
		relays.push({ url, lat, lon });
	}

	return relays;
}
