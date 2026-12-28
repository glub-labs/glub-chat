// The four ships of sea battle, as line drawings.
//
// Drawn lying on their side in a box a hundred to the square, and in currentColor
// throughout, so they are whatever colour the theme and their state make them. Three
// layers: the hull, what stands on it, and the fine work - which the small sea leaves out,
// because at that size it is only fuzz.

const barrels = (from, to, ys) => ys.map((y) => `M${from} ${y}H${to}`).join("");

const SHIPS = [
	{
		// a carrier, seen from above, bow to the left
		len: 4,
		bowLeft: true,
		hull: "M6 41H10L33 31H73L89 23H309L323 29H384L394 36V63L385 69L309 79L307 83H95L84 72L33 68L10 60H6Z",
		deck: "M163 21H228V42H163ZM178 17H210V34H178ZM195 17V3M188 8H202M222 21V12",
		fine: "M10 41V60M44 31V69M113 24L92 76M345 29V73M242 80L263 36M139 23V20H157V23M145 83V87H183V83M258 23V29H288V23M121 29H129V36H121ZM240 30H249V34H240ZM202 24H207V30H202ZM167 26H172V37H167ZM359 38H369L376 45V55L369 62H359L352 55V45ZM361 45V55M367 45V55M361 50H367M288 50H340",
		bold: "M255 80L276 37M265 80L286 37",
		dash: "M107 60H246",
		text: ["CV-07", 48, 54],
	},
	{
		// a battleship, from above, bow to the right
		len: 3,
		hull: "M6 50C13 40 40 24 78 18H212C244 23 272 39 294 50C272 61 244 77 212 82H78C40 76 13 60 6 50Z",
		deck:
			"M82 36H93L97 41V59L93 64H82L77 59V41ZM202 36H213L218 41V59L213 64H202L198 59V41ZM126 32H178V67H126ZM135 32V14H167V32M137 67V85H174V67M126 40H112V60H126M178 41H188V59H178M134 38H155V56H134Z" +
			barrels(56, 83, [43, 50, 57]) + barrels(212, 238, [43, 50, 57]),
		fine: "M43 28V72M12 50H26M246 50H284M140 14V7H149V14M154 14V7H163V14M138 44L142 41H148L151 44V50L148 53H142L138 50ZM165 37H174V43H165ZM165 57H174V62H165ZM141 20H147V26H141ZM156 20H162V26H156ZM142 72H149V79H142ZM159 72H168V79H159ZM190 25H196V29H190ZM190 72H196V76H190ZM70 24H76V28H70ZM252 34L268 41M252 66L268 59M99 24V76",
	},
	{
		// a cruiser, from above, bow to the right
		len: 3,
		hull: "M6 37L61 23H219C248 28 274 40 294 50C274 60 248 72 219 77H61L6 63Z",
		deck:
			"M76 35H98V65H76ZM139 35H169V65H139ZM139 43H130L126 47V53L130 57H139M169 43H180L188 47V53L180 57H169M198 35H208L212 40V60L208 65H198L194 60V40ZM153 23V18H172V23M153 77V82H172V77M147 46L151 41H161L165 46V54L161 59H151L147 54Z" +
			barrels(206, 233, [43, 50, 57]),
		fine: "M13 36V64M63 23V77M13 50H61M22 38H49V62H22M80 39H94V47H80ZM80 53H94V61H80ZM107 38H115V43H107ZM107 57H115V62H107ZM101 23V28H110V23M101 77V72H110V77M222 24V36M222 64V76M244 30V70M252 50H282M148 35V31H166V35M148 65V69H166V65M129 48H134V52H129Z",
	},
	{
		// a submarine, from the side, bow to the left
		len: 2,
		bowLeft: true,
		hull: "M6 58C6 48 18 42 34 42H142C160 42 176 52 188 56V60C176 64 160 74 142 74H34C18 74 6 68 6 58Z",
		deck: "M71 42V29H97L104 42M85 29V13M92 29V13M165 48L170 34H182V53M165 68L170 82H182V63M188 53H192V63H188ZM79 29V22",
		fine: "M12 51H150M28 43V73M54 43V73M112 43V73M152 44V72M160 58H180M76 33H81V36H76ZM128 57H140V62H128ZM86 51V54H94V51",
		text: ["S-42", 59, 66],
	},
];

// ship 1 is the first; `down` stands it on end, with its bow up
export function shipSvg(number, down) {
	const s = SHIPS[number - 1];
	const long = s.len * 100;
	const turn = !down ? "" : s.bowLeft ? ` transform="translate(100 0) rotate(90)"` : ` transform="translate(0 ${long}) rotate(-90)"`;
	return (
		`<svg viewBox="0 0 ${down ? `100 ${long}` : `${long} 100`}" aria-hidden="true"><g${turn}>` +
		`<path class="shHull" d="${s.hull}"/><path class="shDeck" d="${s.deck}"/><g class="shFine"><path d="${s.fine}"/>` +
		(s.bold ? `<path class="shBold" d="${s.bold}"/>` : "") +
		(s.dash ? `<path class="shDash" d="${s.dash}"/>` : "") +
		(s.text ? `<text x="${s.text[1]}" y="${s.text[2]}">${s.text[0]}</text>` : "") +
		`</g></g></svg>`
	);
}

// The game in the list of games: two of them on a corner of the board, each square on the
// squares as in play, with a miss beside them. Drawn for forty pixels, so only what can
// still be made out at that size.
export const seaIconSvg =
	`<svg viewBox="0 0 40 40" aria-hidden="true">` +
	`<path class="icGrid" d="M13.500 .5V39.500M26.500 .5V39.500M.5 13.500H39.500M.5 26.500H39.500"/>` +
	`<rect class="icFrame" x=".5" y=".5" width="39" height="39" rx="2"/>` +
	`<path class="icHull" d="M7 2C9.300 5.200 11.200 9.500 11.200 14V26C11.200 30.500 9.300 34.800 7 38C4.700 34.800 2.800 30.500 2.800 26V14C2.800 9.500 4.700 5.200 7 2Z"/>` +
	`<path class="icDeck" d="M4.800 16.500H9.200V23.500H4.800ZM5 10.500H9V13.500H5ZM5 26.500H9V29.500H5Z"/>` +
	`<path class="icGuns" d="M6 10.500V7.500M8 10.500V7.500M6 29.500V32.500M8 29.500V32.500"/>` +
	`<path class="icHull" d="M15.500 33.500C15.500 31.200 17.500 30 20 30H22.500V28H26.500V30H31C34 30 36 31.500 38 33.500C36 35.500 34 37 31 37H20C17.500 37 15.500 35.800 15.500 33.500Z"/>` +
	`<circle class="icDeck" cx="33" cy="7" r="2"/>` +
	`</svg>`;
