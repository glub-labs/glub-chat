// How often a direct message, and a stranger's above all, may ask for attention.

// --- may a REQUEST raise the pill right now? ---------------------------------
//
// Strangers used to be silent, full stop: their messages landed in the inbox and
// on the requests bar and raised nothing. That is safe and it is also wrong most
// of the time - the overwhelming majority of first messages are somebody saying
// hello, and a notification you only see if you go looking for it is not a
// notification.
//
// So the first one always gets through, and every one after that costs more:
// 30s of silence, then a minute, two, four, eight, sixteen, thirty-two. An
// ordinary stranger pays nothing (there is no second message a minute later); a
// flood pays everything, and after half a dozen it is buying half an hour of
// quiet per bubble.
//
// GLOBAL, not per sender, and that is the whole point. A flood mints a fresh key
// per message - the same reason isKnownSender does not treat "has posted before"
// as a floor - so a per-sender backoff would hand every new key a free bubble and
// stop nothing at all.
//
// The escalation is forgiven once you have been quiet for three times the
// cooldown you just served: an evening of abuse should not silence next week's
// first hello, but nor should serving one 32-minute cooldown reset you to zero.
//
// Persisted, because the level living only in memory would make a reload the
// cheapest way through it - and a reload is exactly what somebody being flooded
// does.
const DM_REQUEST_NOTIFY_BASE_MS = 30_000; // the cooldown after the very first one
const DM_REQUEST_NOTIFY_MAX_LEVEL = 6; // 30s << 6 = 32 minutes, the ceiling
const DM_REQUEST_NOTIFY_FORGIVE = 3; // quiet for this many cooldowns and the level resets
const STORAGE_DM_REQ_NOTIFY_KEY = "glub_dm_req_notify";

const dmRequestNotify = loadRequestNotify();

function loadRequestNotify() {
	try {
		const v = JSON.parse(localStorage.getItem(STORAGE_DM_REQ_NOTIFY_KEY) || "null");
		if (v && typeof v === "object") {
			return {
				level: Math.min(DM_REQUEST_NOTIFY_MAX_LEVEL, Math.max(0, Number(v.level) || 0)),
				nextAt: Number(v.nextAt) || 0,
				forgiveAt: Number(v.forgiveAt) || 0,
			};
		}
	} catch {}
	return { level: 0, nextAt: 0, forgiveAt: 0 };
}

function saveRequestNotify() {
	try {
		localStorage.setItem(STORAGE_DM_REQ_NOTIFY_KEY, JSON.stringify(dmRequestNotify));
	} catch {}
}

function requestNotifyCooldownMs(level) {
	return DM_REQUEST_NOTIFY_BASE_MS * 2 ** Math.min(level, DM_REQUEST_NOTIFY_MAX_LEVEL);
}

export function allowRequestNotify(now = Date.now()) {
	// A clock that jumped backwards (or a stored future timestamp) would otherwise
	// lock the pill out until it caught up.
	if (dmRequestNotify.nextAt > now + requestNotifyCooldownMs(DM_REQUEST_NOTIFY_MAX_LEVEL)) {
		dmRequestNotify.nextAt = 0;
		dmRequestNotify.forgiveAt = 0;
	}
	if (now < dmRequestNotify.nextAt) return false;

	dmRequestNotify.level = now >= dmRequestNotify.forgiveAt ? 0 : Math.min(dmRequestNotify.level + 1, DM_REQUEST_NOTIFY_MAX_LEVEL);
	const cool = requestNotifyCooldownMs(dmRequestNotify.level);
	dmRequestNotify.nextAt = now + cool;
	dmRequestNotify.forgiveAt = now + cool * DM_REQUEST_NOTIFY_FORGIVE;
	saveRequestNotify();
	return true;
}

// token bucket for the in-feed DM notices (see onDmMessage)
const dmNotifyBucket = { tokens: 3, last: Date.now() };
export function allowDmNotify() {
	const now = Date.now();
	dmNotifyBucket.tokens = Math.min(3, dmNotifyBucket.tokens + ((now - dmNotifyBucket.last) / 1000) * 0.05);
	dmNotifyBucket.last = now;
	if (dmNotifyBucket.tokens < 1) return false;
	dmNotifyBucket.tokens -= 1;
	return true;
}
