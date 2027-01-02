// The small line icons a list marks its rows with. Same strokes as the menu's (.menuIcon).
const PATHS = {
	person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c.5-4.5 3.5-6.5 7.5-6.5s7 2 7.5 6.5"/>',
	group: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19.5c.4-4 3-5.8 6.5-5.800s6.1 1.8 6.5 5.800M16 5.200a3.5 3.5 0 0 1 0 6.600M18 14.200c2 .8 3.2 2.5 3.5 5.3"/>',
	guild: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M15.5 7.5l3 3"/>',
	bookmark: '<path d="M6 4h12v16l-6-4.500L6 20z"/>',
	chat: '<path d="M4 5h16v11H10l-4.5 4v-4H4z"/><path d="M8 9h8M8 12h5"/>',
};
export const icon = (kind, cls = "rowIcon") => `<svg class="menuIcon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[kind]}</svg>`;
