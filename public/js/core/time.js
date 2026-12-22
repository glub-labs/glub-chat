// The time beside a line, in the reader's own format.

import { formatDayAgo } from "../i18n/index.js";
import { escapeHtml } from "./text.js";

// [hh:mm:ss] in the device's local time, 24-hour. tsSec is in seconds.
//
// numberingSystem is pinned to latn on purpose. Locales like ar-EG default to
// Arabic-Indic digits, which would leave the clock column reading "١٩:٣٩:٢٤"
// while every other number on screen - counts, geohashes, key fragments - is
// still latin, because those come from plain interpolation rather than Intl.
// One script for all digits beats a correctly-localized clock nobody can line
// up against the rest of the log.
// One formatter, built once. toLocaleTimeString with options constructs a fresh
// Intl.DateTimeFormat on every call, which is the slow part by a wide margin - and
// this runs for every row drawn, every redraw.
const timeFormatter = new Intl.DateTimeFormat([], {
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hour12: false,
	numberingSystem: "latn",
});
export function formatTime(tsSec) {
	return timeFormatter.format(new Date(tsSec * 1000));
}

// [hh:mm:ss] for anything from today, [3d ago, hh:mm:ss] for anything older. A wall
// of bare clock times is unreadable the moment a backlog spans days - which guild
// history routinely does, since guilds are a stored kind and come back in full on
// re-entry - and the day is the part you're actually trying to work out. The age
// goes FIRST because it's the exceptional half: today's lines carry no marker at
// all, so the ones that do should announce it rather than hide it behind a clock
// you've already read a hundred of.
export function timeTag(tsSec) {
	const day = formatDayAgo(tsSec);
	const stamp = day ? `${escapeHtml(day)}, ${formatTime(tsSec)}` : formatTime(tsSec);
	return ` <span class="ts">[${stamp}]</span>`;
}
