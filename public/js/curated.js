// The curated list: who "curated" means, for the explore feed (the follows switch on
// your own feed) and for live streams.
//
// Left to itself the open network is whatever relays hand over - a lot of spam, bots
// and worse. Curated means: people on a few follow lists - the curator accounts below,
// whose kind-3s are hand-kept lists of accounts worth reading, merged - plus whoever
// YOU follow, minus the ones you blocked. The lists are public, so anybody can see
// what "curated" means.
export const CURATORS = [
	"afba415fa31944f579eaf8d291a1d76bc237a527a878e92d7e3b9fc669b14320",
	"703e3fcb8c3fb7e107f9b4c98e9c4606c7e81fd74369d56e993d5897b5ccdead", // npub1wqlrljuv87m7zpleknyca8zxqmr7s87hgd5a2m5e84vf0dwvm6ksd94mjt
];
// Accounts that are curated themselves, whoever follows them: their posts in the explore
// feed, their streams in the live list. (Being a curator only lends out your follows.)
export const CURATED_ALWAYS = [
	"703e3fcb8c3fb7e107f9b4c98e9c4606c7e81fd74369d56e993d5897b5ccdead", // npub1wqlrljuv87m7zpleknyca8zxqmr7s87hgd5a2m5e84vf0dwvm6ksd94mjt
];
// how many authors a curated query carries at most - ten filters of AUTHORS_PER_FILTER
export const CURATED_MAX = 1000;
// relays cap how many authors one filter may name; the list is split across filters,
// which a single REQ ORs together
export const AUTHORS_PER_FILTER = 100;

export function chunkAuthors(authors) {
	const out = [];
	for (let i = 0; i < authors.length; i += AUTHORS_PER_FILTER) out.push(authors.slice(i, i + AUTHORS_PER_FILTER));
	return out;
}
