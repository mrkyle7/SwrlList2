import { Details } from './details';
import { Link } from './link';
import { fingerprint } from './musicIdentity';
import { normaliseTitle } from './listMatches';
import { slugWords } from './share';

/**
 * Adding something from any web page (a pasted or shared link). The server
 * says what the page states about itself (serverlib/linkPage.js); this works
 * out what it is: a clean title, the category, the kind of thing, and whether
 * something we already have is the same thing. Pure; used by the app and, in
 * dist-server/swrlLib.cjs, by the MCP tools. Tested in test/linkPage.test.js.
 *
 * Everything here is a guess the person can change.
 */

/**
 * @typedef {Object} PageThing a schema.org thing on the page
 * @property {string[]} types
 * @property {string} [name]
 * @property {string} [description]
 * @property {string} [image]
 * @property {string} [by]
 * @property {string} [year]
 * @property {string} [start] YYYY-MM-DD
 * @property {string} [end] YYYY-MM-DD
 * @property {string} [venue]
 * @property {string} [town]
 * @property {string[]} [genres]
 */

/**
 * @typedef {Object} PageFacts as /api/v1/link sends them
 * @property {string} url
 * @property {string} [site]
 * @property {string} [title]
 * @property {string} [pageTitle]
 * @property {string} [heading]
 * @property {string} [description]
 * @property {string} [image]
 * @property {string} [ogType]
 * @property {PageThing[]} [things]
 * @property {boolean} [unread] the page could not be read: only its address is known
 */

/**
 * @typedef {'sure' | 'likely' | 'unsure'} Confidence
 *
 * @typedef {Object} LinkGuess
 * @property {string} url
 * @property {string} site the site's name, for people
 * @property {string} title '' when there is nothing to go on
 * @property {number | undefined} categoryID undefined when nothing says
 * @property {Confidence} confidence in the category
 * @property {Object<number, string>} kinds what to call it in each category ("Exhibition")
 * @property {string} [by] author or artist
 * @property {string} [year]
 * @property {string} [description]
 * @property {string} [image]
 * @property {string[]} genres
 * @property {string} [start]
 * @property {string} [end]
 * @property {string} [venue]
 * @property {string} [town]
 * @property {boolean} unread
 */

const [WATCH, READ, LISTEN, PLAY, EAT, GO] = [1, 2, 3, 4, 6, 7];

/** What to call a page's thing when nothing more exact is known. */
const DEFAULT_KINDS = { [WATCH]: 'Video', [READ]: 'Reading', [LISTEN]: 'Audio', [PLAY]: 'Game', [EAT]: 'Place to eat', [GO]: 'Event' };

/** Shown when the page has no picture of its own. */
const DEFAULT_IMAGES = { [EAT]: 'img/place-placeholder.svg', [GO]: 'img/show-placeholder.svg' };
const NO_IMAGE = 'img/NoPoster.jpg';

/** The swrl id: LINK_<category>_<words>_<hash of the address and title>. */
export const LINK_ID_PREFIX = 'LINK_';

/**
 * schema.org types, the best evidence there is. The first that fits wins.
 * @type {[RegExp, number, string][]}
 */
const THING_KINDS = [
    [/^(Movie|ScreeningEvent)$/, WATCH, 'Film'],
    [/^(TVSeries|TVSeason|TVEpisode|CreativeWorkSeries)$/, WATCH, 'TV show'],
    [/^VideoObject$/, WATCH, 'Video'],
    [/^Audiobook$/, READ, 'Audiobook'],
    [/^Book$/, READ, 'Book'],
    [/^(ComicStory|ComicIssue|ComicSeries)$/, READ, 'Comic'],
    [/^(PodcastSeries|PodcastEpisode)$/, LISTEN, 'Podcast'],
    [/^MusicAlbum$/, LISTEN, 'Album'],
    [/^(MusicRecording|MusicComposition)$/, LISTEN, 'Song'],
    [/^MusicPlaylist$/, LISTEN, 'Playlist'],
    [/^MusicGroup$/, LISTEN, 'Artist'],
    [/^(VideoGame|VideoGameSeries)$/, PLAY, 'Video game'],
    [/^Game$/, PLAY, 'Game'],
    [/^(CafeOrCoffeeShop)$/, EAT, 'Café'],
    [/^(BarOrPub)$/, EAT, 'Pub'],
    [/^(Restaurant|FoodEstablishment|FastFoodRestaurant|Bakery|IceCreamShop|Brewery|Winery)$/, EAT, 'Restaurant'],
    [/^ExhibitionEvent$/, GO, 'Exhibition'],
    [/^MusicEvent$/, GO, 'Concert'],
    [/^ComedyEvent$/, GO, 'Comedy'],
    [/^DanceEvent$/, GO, 'Dance'],
    [/^Festival$/, GO, 'Festival'],
    [/^(TheaterEvent|Play)$/, GO, 'Theatre'],
    [/^(TouristAttraction|Museum|Zoo|AmusementPark)$/, GO, 'Day out'],
    [/Event$|^EventSeries$/, GO, 'Event']
];
/** Weak ones: many pages of every sort carry them. */
const ARTICLE_TYPE = /^(Article|NewsArticle|BlogPosting|Report|ScholarlyArticle|TechArticle)$/;

/** @type {[RegExp, number, string][]} og:type */
const OG_KINDS = [
    [/^video\.movie$/, WATCH, 'Film'],
    [/^video\.(tv_show|episode)$/, WATCH, 'TV show'],
    [/^books?(\.|$)/, READ, 'Book'],
    [/^music\.album$/, LISTEN, 'Album'],
    [/^music\.song$/, LISTEN, 'Song'],
    [/^music\.playlist$/, LISTEN, 'Playlist'],
    [/^restaurant/, EAT, 'Restaurant'],
    [/^(game|games\.)/, PLAY, 'Game'],
    [/^event/, GO, 'Event']
];

/**
 * Sites that are about one category. Matched on the end of the host name.
 * @type {[number, string, string[]][]}
 */
const SITES = [
    [WATCH, '', ['netflix.com', 'disneyplus.com', 'primevideo.com', 'justwatch.com', 'rottentomatoes.com', 'mubi.com', 'channel4.com', 'itv.com',
        'tv.apple.com', 'hulu.com', 'max.com', 'hbomax.com', 'paramountplus.com', 'nowtv.com', 'crunchyroll.com', 'trakt.tv', 'curzon.com', 'bfi.org.uk', 'thetvdb.com', 'sky.com']],
    [WATCH, 'Video', ['youtube.com', 'youtu.be', 'vimeo.com', 'twitch.tv', 'ted.com']],
    [READ, 'Book', ['waterstones.com', 'bookshop.org', 'blackwells.co.uk', 'foyles.co.uk', 'penguin.co.uk', 'penguinrandomhouse.com', 'thestorygraph.com', 'worldofbooks.com',
        'wob.com', 'barnesandnoble.com', 'kobo.com', 'books.google.com', 'books.apple.com', 'librarything.com', 'hive.co.uk', 'harpercollins.co.uk', 'panmacmillan.com', 'faber.co.uk']],
    [READ, 'Audiobook', ['audible.co.uk', 'audible.com', 'libro.fm']],
    [READ, 'Article', ['medium.com', 'substack.com', 'longreads.com', 'newyorker.com', 'theatlantic.com', 'aeon.co']],
    [LISTEN, '', ['bandcamp.com', 'soundcloud.com', 'tidal.com', 'deezer.com', 'music.amazon.com', 'music.amazon.co.uk', 'music.youtube.com', 'discogs.com', 'last.fm', 'mixcloud.com', 'song.link', 'album.link', 'qobuz.com']],
    [LISTEN, 'Podcast', ['pca.st', 'pocketcasts.com', 'overcast.fm', 'castbox.fm', 'podbean.com', 'acast.com', 'podchaser.com', 'buzzsprout.com']],
    [PLAY, 'Video game', ['steampowered.com', 'steamcommunity.com', 'nintendo.com', 'nintendo.co.uk', 'playstation.com', 'xbox.com', 'epicgames.com', 'gog.com', 'itch.io', 'igdb.com', 'howlongtobeat.com', 'rawg.io', 'humblebundle.com']],
    [PLAY, 'Board game', ['boardgamearena.com', 'zatu.com', 'board-game.co.uk', 'boardgameatlas.com', 'asmodee.co.uk', 'gamefound.com']],
    [EAT, '', ['opentable.co.uk', 'opentable.com', 'resy.com', 'thefork.co.uk', 'thefork.com', 'sevenrooms.com', 'hot-dinners.com', 'squaremeal.co.uk', 'guide.michelin.com', 'deliveroo.co.uk', 'ubereats.com', 'just-eat.co.uk', 'theinfatuation.com', 'bookatable.co.uk', 'dishcult.com']],
    [GO, '', ['ticketmaster.co.uk', 'ticketmaster.ie', 'ticketmaster.com', 'londontheatre.co.uk', 'londontheatredirect.com', 'todaytix.com', 'seetickets.com', 'atgtickets.com', 'officiallondontheatre.com',
        'eventbrite.co.uk', 'eventbrite.com', 'dice.fm', 'skiddle.com', 'ticketweb.uk', 'gigsandtours.com', 'axs.com', 'ents24.com', 'songkick.com', 'bandsintown.com', 'feverup.com', 'edfringe.com',
        'lightroom.uk', 'visitlondon.com', 'nationaltheatre.org.uk', 'southbankcentre.co.uk', 'barbican.org.uk', 'royalalberthall.com', 'oldvictheatre.com', 'delfontmackintosh.co.uk', 'lwtheatres.co.uk',
        'sadlerswells.com', 'rsc.org.uk', 'shakespearesglobe.com', 'tate.org.uk', 'vam.ac.uk', 'britishmuseum.org', 'nhm.ac.uk', 'sciencemuseum.org.uk', 'kingscross.co.uk', 'westendtheatre.com', 'broadway.com']]
];

/**
 * Words in the address's path, then in the title and description.
 * @type {[RegExp, number, string][]}
 */
const PATH_WORDS = [
    [/\/(films?|movies?)(\/|$|-)/, WATCH, 'Film'],
    [/\/(tv|tv-shows?|series|iplayer)(\/|$|-)/, WATCH, 'TV show'],
    [/\/(books?|novels?)(\/|$)/, READ, 'Book'],
    [/\/(articles?|blog|news|opinion|commentisfree|longread|stories)(\/|$)/, READ, 'Article'],
    [/\/albums?(\/|$)/, LISTEN, 'Album'],
    [/\/(podcasts?|sounds)(\/|$)/, LISTEN, 'Podcast'],
    [/\/(board-?games?)(\/|$|-)/, PLAY, 'Board game'],
    [/\/(video-?games?|games?)(\/|$|-)/, PLAY, 'Video game'],
    [/\/(restaurants?|restaurant_review[^/]*|cafes?|pubs?|menus?|food-and-drink|book-a-table)(\/|$|-)/, EAT, 'Restaurant'],
    [/\/(exhibitions?)(\/|$|-)/, GO, 'Exhibition'],
    [/\/(musicals?)(\/|$|-)/, GO, 'Musical'],
    [/-(tickets?|exhibition|tour)(\/|$|\.)/, GO, 'Event'],
    [/\/(events?|shows?|theatre|whats-?on|tickets?|experiences?|attractions?|gigs?|concerts?)(\/|$|-)/, GO, 'Event']
];

/** @type {[RegExp, number, string][]} */
const TEXT_WORDS = [
    [/\b(film|movie|feature film|starring|box office|in cinemas)\b/i, WATCH, 'Film'],
    [/\b(tv (show|series)|television series|season \d+|episodes? \d+|mini-?series|sitcom)\b/i, WATCH, 'TV show'],
    [/\b(novel|paperback|hardback|hardcover|bestselling author|memoir|isbn|debut novel|audiobook)\b/i, READ, 'Book'],
    [/\b(min(ute)?s? read)\b/i, READ, 'Article'],
    [/\b(album|ep|tracklist|discography|vinyl)\b/i, LISTEN, 'Album'],
    [/\b(podcast)\b/i, LISTEN, 'Podcast'],
    [/\b(board ?game|card game|tabletop|dice game)\b/i, PLAY, 'Board game'],
    [/\b(video ?game|gameplay|nintendo switch|playstation|xbox|multiplayer|on steam)\b/i, PLAY, 'Video game'],
    [/\b(restaurant|bistro|brasserie|trattoria|tasting menu|cuisine|book a table|small plates|gastropub|pizzeria)\b/i, EAT, 'Restaurant'],
    [/\b(café|cafe|coffee shop)\b/i, EAT, 'Café'],
    [/\b(exhibition|gallery)\b/i, GO, 'Exhibition'],
    [/\b(musical|west end)\b/i, GO, 'Musical'],
    [/\b(immersive (experience|show|animated)|theatre|matinee|live on stage|book (your )?tickets|tickets (from|on sale)|ballet|opera|pantomime|stand-?up|gig|concert|festival)\b/i, GO, 'Event']
];

const WEIGHTS = { thing: 10, og: 7, site: 5, dates: 4, path: 3, title: 2, text: 1, article: 1 };

/** Towns worth finding in a page that does not name its venue's town properly. */
const TOWNS = ['London', 'Manchester', 'Birmingham', 'Edinburgh', 'Glasgow', 'Bristol', 'Liverpool', 'Leeds', 'Sheffield', 'Newcastle', 'Nottingham', 'Cardiff', 'Belfast', 'Dublin',
    'Brighton', 'Oxford', 'Cambridge', 'Leicester', 'Southampton', 'Plymouth', 'Norwich', 'Exeter', 'York', 'Aberdeen', 'Dundee', 'Swansea', 'Coventry', 'Canterbury', 'Winchester', 'Cheltenham'];

/**
 * @param {string} url
 * @return {string} the host without www, or ''
 */
export function siteHost(url) {
    try {
        return new URL(url).hostname.toLowerCase().replace(/^(www|m|mobile|amp)\./, '');
    } catch (error) {
        return '';
    }
}

/** Query parameters that say where a click came from, not which page it is. */
const TRACKING = /^(utm_.*|fbclid|gclid|gbraid|wbraid|dclid|msclkid|mc_[ce]id|igshid?|igsh|si|feature|ref|ref_src|ref_|referrer|source|share|shared|smid|cmpid|cid|_ga|_gl|spm|yclid|aff|affid|awc|clickref|irclickid|at_.*)$/i;

/** Query parameters that may let whoever has the link in as the person who shared it. */
const PRIVATE = /(token|session|^sid$|auth|signature|^sig$|password|passwd|^pwd$|secret|e-?mail|api_?key|^key$|^code$|booking_?(id|ref)|order_?(id|ref|number))/i;

/**
 * The address to save. Saved swrls can be read by anyone, so what tracks the
 * person or could open their account or booking is left out.
 *
 * @param {string} link
 * @return {string}
 */
export function publicUrl(link) {
    let url;
    try { url = new URL(link); } catch (error) { return link; }
    [...url.searchParams.keys()].filter(name => TRACKING.test(name) || PRIVATE.test(name)).forEach(name => url.searchParams.delete(name));
    url.hash = '';
    return url.toString();
}

/**
 * One address for one page: no www, tracking, fragment or trailing slash, so
 * the same page shared from two apps is the same swrl.
 *
 * @param {string} link
 * @return {string} '' when it is not a web address
 */
export function pageKey(link) {
    let url;
    try { url = new URL(link); } catch (error) { return ''; }
    if (!/^https?:$/.test(url.protocol)) return '';
    const host = siteHost(link);
    const query = [...url.searchParams].filter(([name]) => !TRACKING.test(name) && !PRIVATE.test(name))
        .sort(([a, x], [b, y]) => (a + x < b + y ? -1 : 1))
        .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('&');
    if (host === 'youtu.be') return `youtube.com/watch?v=${url.pathname.slice(1)}`;
    if (host === 'youtube.com' && url.pathname === '/watch' && url.searchParams.get('v')) return `youtube.com/watch?v=${url.searchParams.get('v')}`;
    return host + url.pathname.replace(/\/+$/, '') + (query ? '?' + query : '');
}

/**
 * A pasted or typed address, alone in a box: "https://example.com/x" or "www.example.com/x".
 *
 * @param {string} text
 * @return {string | undefined} the address
 */
export function linkFrom(text) {
    const typed = (text || '').trim();
    if (!/^(https?:\/\/|www\.)\S+$/i.test(typed)) return undefined;
    const link = /^www\./i.test(typed) ? 'https://' + typed : typed;
    return /^[^.]+(\.[^.]+)*\.[a-z]{2,}$/i.test(siteHost(link)) ? link : undefined;
}

/** Around a title on ticket, shop and streaming pages. */
const BEFORE_TITLE = /^(book (theatre )?tickets (for|to)|buy (tickets (for|to)|now:?)|tickets (for|to)|watch|stream|listen to|official (site|website)( of)?:?|review:)\s+(?=\S)/i;
const AFTER_TITLE = /\s+((london|theatre|official|cheap|west end)\s+)*(tickets?|box office|official (site|website|trailer)|trailer|book now|review|reservations?|menu)(\s+(and|&)\s+(info|information|dates|tour dates))?(\s+20\d\d)?$/i;
/** A piece of a title that is only page furniture ("Buy tickets", "Official site"). */
const FURNITURE = /^(home|homepage|book( now| tickets| online)?|buy.*|official.*|tickets?.*|.*\btickets|watch (online|now|free).*|stream.*|free shipping.*|reviews?|menu|dates.*|what'?s on|events?|shows?|films?|books?|podcasts?|games?|london|(tv )?(episodes?|series)|trailer|full (movie|episodes?).*|imdb|paperback|hardback|hardcover|kindle.*|audiobook)$/i;

/** @param {string} text letters and digits only */
const squash = text => normaliseTitle(text).replace(/ /g, '');

/**
 * A page's title without its site's name and sales talk.
 *
 * @param {string} title
 * @param {string} site
 * @param {string} host
 * @return {string}
 */
export function cleanTitle(title, site, host) {
    const siteName = squash(site);
    const hostName = squash(host.split('.')[0]);
    const isSite = (/** @type {string} */ piece) => {
        const text = squash(piece);
        return text.length > 1 && (text === siteName || text === hostName || text === squash(host) || (hostName.length > 4 && text.length > 4 && hostName.includes(text)));
    };
    // "Title | Site", "Title - Buy tickets - Site": separators have spaces round them
    const pieces = (title || '').split(/\s+[|·•»—–-]\s+|\s*\|\s*/).map(piece => piece.trim()).filter(Boolean);
    let kept = pieces.filter(piece => !isSite(piece) && !FURNITURE.test(piece.replace(BEFORE_TITLE, '')));
    if (kept.length === 0) kept = pieces.slice(0, 1);
    // after a bar it is nearly always the page's furniture; after a dash it can be the title
    const bar = (title || '').split(/\s*\|\s*/)[0];
    const inFirst = kept.filter(piece => bar.includes(piece));
    let text = (inFirst.length > 0 ? inFirst : kept).join(' – ').trim();
    for (let i = 0; i < 3; i++) {
        const shorter = text.replace(BEFORE_TITLE, '').replace(AFTER_TITLE, '').trim();
        if (shorter === text || normaliseTitle(shorter).length < 2) break;
        text = shorter;
    }
    return text.replace(/\s+/g, ' ').slice(0, 150).trim();
}

/** The part of a title people know it by: before a colon, a bracket or a dash. @param {string} title */
export function mainTitle(title) {
    const main = (title || '').split(/\s*[:([–—]|\s-\s/)[0].trim();
    return normaliseTitle(main).length >= 3 ? main : (title || '').trim();
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE = '(\\d{1,2})(?:st|nd|rd|th)?\\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?,?(?:\\s+(20\\d\\d))?';

/** @param {string} d @param {string} month @param {string} year */
const isoDay = (d, month, year) => `${year}-${String(MONTHS.indexOf(month.toLowerCase().slice(0, 3)) + 1).padStart(2, '0')}-${d.padStart(2, '0')}`;

/**
 * A run written in words: "14 Oct 2026 - 21 Feb 2027", "until 21 February 2027".
 * Only when the last date has its year.
 *
 * @param {string} text
 * @return {{start?: string, end?: string}}
 */
export function runIn(text) {
    const range = new RegExp(DATE + '\\s*(?:-|–|—|to|until)\\s*' + DATE, 'i').exec(text || '');
    if (range && range[6]) {
        const start = isoDay(range[1], range[2], range[3] || range[6]);
        const end = isoDay(range[4], range[5], range[6]);
        return start <= end ? { start, end } : { end };
    }
    const until = new RegExp('\\b(?:until|till|closes|ends)\\s+(?:\\w+day,?\\s+)?' + DATE, 'i').exec(text || '');
    return until && until[3] ? { end: isoDay(until[1], until[2], until[3]) } : {};
}

/** @param {string} text @return {string | undefined} */
function townIn(text) {
    return TOWNS.find(town => new RegExp(`\\b${town}\\b`, 'i').test(text));
}

/**
 * What a page is about.
 *
 * @param {PageFacts} page
 * @param {string} [sharedWords] what the sharing app said with the link
 * @return {LinkGuess}
 */
export function guessLink(page, sharedWords = '') {
    // "Look at this": nothing about the page in it
    if (/^(this|that|it|here|link|hey|see|((check|look at|have a look at|try|found|seen) )?(this|it)( out)?)[.!:]*$/i.test(sharedWords.trim())) sharedWords = '';
    const url = publicUrl(page.url);
    const host = siteHost(url);
    let path = '';
    try { path = decodeURIComponent(new URL(url).pathname).toLowerCase(); } catch (error) { /* no path to go on */ }
    const things = page.things || [];

    /** @type {Map<number, number>} */
    const scores = new Map();
    /** @type {Object<number, string>} */
    const kinds = {};
    /** @param {number} category @param {string} kind @param {number} weight */
    const say = (category, kind, weight) => {
        scores.set(category, (scores.get(category) || 0) + weight);
        if (kind && !kinds[category]) kinds[category] = kind;
    };

    // the page's own data: the first kind in our list that it has
    let thing;
    for (const [pattern, category, kind] of THING_KINDS) {
        thing = things.find(candidate => candidate.types.some(type => pattern.test(type)));
        // a trailer or clip is on every sort of page: it only counts when it is all there is
        if (thing && kind === 'Video' && host !== 'youtube.com' && host !== 'vimeo.com') {
            say(category, kind, WEIGHTS.path);
            break;
        }
        if (thing) {
            say(category, kind, WEIGHTS.thing);
            break;
        }
    }
    const og = OG_KINDS.find(([pattern]) => pattern.test(page.ogType || ''));
    if (og) say(og[1], og[2], WEIGHTS.og);
    const site = SITES.find(([, , hosts]) => hosts.some(name => host === name || host.endsWith('.' + name)));
    if (site) say(site[0], site[1], WEIGHTS.site);
    const seenPath = new Set();
    PATH_WORDS.forEach(([pattern, category, kind]) => {
        if (pattern.test(path) && !seenPath.has(category)) {
            seenPath.add(category);
            say(category, kind, WEIGHTS.path);
        }
    });
    const rawTitle = [page.title, page.pageTitle, sharedWords].filter(Boolean).join(' ');
    TEXT_WORDS.forEach(([pattern, category, kind]) => {
        if (pattern.test(rawTitle)) say(category, kind, WEIGHTS.title);
        else if (pattern.test(page.description || '')) say(category, kind, WEIGHTS.text);
    });
    if (/\btickets?\b/i.test(rawTitle)) say(GO, '', WEIGHTS.title);
    if (page.ogType === 'article' || things.some(item => item.types.some(type => ARTICLE_TYPE.test(type)))) say(READ, 'Article', WEIGHTS.article);

    const words = [page.title, page.pageTitle, page.description].filter(Boolean).join(' . ');
    const run = thing && (thing.start || thing.end) ? { start: thing.start, end: thing.end } : runIn(words);
    if (run.end || run.start) say(GO, '', WEIGHTS.dates);

    const ranked = [...scores].sort((a, b) => b[1] - a[1]);
    const [best, second] = ranked;
    const lead = best ? best[1] - (second ? second[1] : 0) : 0;
    /** @type {Confidence} */
    const confidence = !best ? 'unsure' : best[1] >= 7 && lead >= 4 ? 'sure' : best[1] >= 3 && lead >= 2 ? 'likely' : 'unsure';

    Object.keys(DEFAULT_KINDS).forEach(id => { if (!kinds[id]) kinds[id] = DEFAULT_KINDS[id]; });

    const said = [thing && thing.name, page.title, page.heading, page.pageTitle, sharedWords].find(text => text && normaliseTitle(text).length > 1 && squash(text) !== squash(page.site || ''));
    const title = cleanTitle(said || '', page.site || '', host) || titleFromPath(path);
    const year = (thing && thing.year) || (/\((19\d\d|20\d\d)\)/.exec(rawTitle) || [])[1];
    return {
        url,
        site: page.site || host,
        title: title.replace(/\s*\((19|20)\d\d\)\s*$/, '').trim() || title,
        categoryID: best ? best[0] : undefined,
        confidence,
        kinds,
        by: thing && thing.by,
        year,
        description: (thing && thing.description) || page.description,
        image: page.image || (thing && thing.image),
        genres: (thing && thing.genres) || [],
        start: run.start,
        end: run.end,
        venue: thing && thing.venue,
        town: (thing && thing.town) || townIn([words, path.replace(/[-_/]/g, ' '), host].join(' ')) || (/^london|london\./.test(host) ? 'London' : undefined),
        unread: page.unread === true
    };
}

/**
 * The words in an address, when the page itself cannot be read.
 *
 * @param {string} path
 * @return {string}
 */
function titleFromPath(path) {
    const words = (/** @type {string} */ part) => part.split(/[-_+ ]/).length;
    // the piece with the most words is the title: /larger-than-life-tickets/artist/5760077
    const piece = path.split('/').filter(part => /[a-z]{3}/i.test(part) && !/^(watch|title|show|event|events|book|film|index|artist|en|gb|uk)$/i.test(part) && !/^(?=.*\d)[a-z0-9]{8,}$/i.test(part))
        .reverse().reduce((best, part) => (best && words(best) >= words(part) ? best : part), '');
    const text = piece ? slugWords(piece.replace(/\.(html?|php|aspx)$/i, '')).replace(/\s+\d{4,}$/, '').replace(AFTER_TITLE, '') : '';
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/**
 * What we know about a page that could not be read: its address only.
 *
 * @param {string} url
 * @return {PageFacts}
 */
export function unreadPage(url) {
    return { url, things: [], unread: true };
}

/**
 * The swrl id for a page as one kind of thing. The same page with the same
 * title and category is the same swrl for everyone; someone who corrects the
 * title or category gets their own, and never changes anybody else's.
 *
 * @param {string} url
 * @param {number} categoryID
 * @param {string} title
 * @return {string}
 */
export function linkSwrlID(url, categoryID, title) {
    const words = normaliseTitle(title);
    const readable = words.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
    return `${LINK_ID_PREFIX}${categoryID}_${readable ? readable + '_' : ''}${fingerprint(`${pageKey(url)}|${words}`)}`;
}

/**
 * The details to save for a page, as the category (and title) chosen.
 *
 * @param {LinkGuess} guess
 * @param {number} categoryID
 * @param {string} title
 * @return {Details}
 */
export function linkDetails(guess, categoryID, title) {
    const id = pageKey(guess.url);
    const musicOrBook = categoryID === LISTEN ? [guess.by, undefined] : categoryID === READ ? [undefined, guess.by] : [undefined, undefined];
    const details = new Details(id, title, guess.image || DEFAULT_IMAGES[categoryID] || NO_IMAGE, musicOrBook[0], musicOrBook[1], guess.year, guess.genres,
        [new Link(guess.url, guess.site || siteHost(guess.url), undefined)], undefined, guess.description,
        [], [], undefined, [], [], undefined, undefined, undefined, undefined, [], [], [], [], undefined, undefined, undefined);
    const kind = guess.kinds[categoryID] || DEFAULT_KINDS[categoryID];
    details.page = { url: guess.url, site: guess.site, kind, key: id, titleKey: normaliseTitle(mainTitle(title)) };
    if (categoryID === GO) {
        details.show = { kind, venue: guess.venue, town: guess.town, start: guess.start, end: guess.end };
    }
    if (categoryID === EAT) details.place = { kind, area: guess.town, website: guess.url };
    return details;
}

/** Words that do not tell two titles apart. */
const SMALL_WORDS = new Set(['the', 'a', 'an', 'and', 'of', 'in', 'at', 'on', 'for', 'to', 'with']);

/** @param {string} title @return {string[]} */
const titleWords = title => {
    const words = normaliseTitle((title || '').replace(/&/g, ' and ').replace(/['’]/g, '')).split(' ').filter(Boolean);
    const telling = words.filter(word => !SMALL_WORDS.has(word));
    return telling.length > 0 ? telling : words;
};

/**
 * How alike two titles are. 'same': the same words, or one is the other's main
 * title ("Larger Than Life" and "Larger Than Life: Starring Wallace & Gromit").
 * 'alike': nearly all the same words.
 *
 * @param {string} a
 * @param {string} b
 * @return {'same' | 'alike' | undefined}
 */
export function compareTitles(a, b) {
    const [x, y] = [titleWords(a), titleWords(b)];
    if (x.length === 0 || y.length === 0) return undefined;
    const same = (/** @type {string[]} */ p, /** @type {string[]} */ q) => p.join(' ') === q.join(' ');
    if (same(x, y)) return 'same';
    // a different number is a different thing: "Dune" part one and two, season 1 and 2
    const numbers = (/** @type {string[]} */ words) => words.filter(word => /^\d+$|^(one|two|three|four|five|ii|iii|iv)$/.test(word)).join(' ');
    if (numbers(x) !== numbers(y)) return undefined;
    if (same(titleWords(mainTitle(a)), y) || same(x, titleWords(mainTitle(b)))) return 'same';
    const shared = x.filter(word => y.includes(word)).length;
    return shared / new Set([...x, ...y]).size >= 0.75 ? 'alike' : undefined;
}

/**
 * Whether a swrl we already have is what the page is about.
 *
 * @param {LinkGuess} guess
 * @param {string} title as the person has it now
 * @param {number | undefined} categoryID as the person has it now
 * @param {{details: any, category?: {id: number}}} swrl
 * @return {'same' | 'maybe' | undefined}
 */
export function matchesLink(guess, title, categoryID, swrl) {
    const details = swrl.details || {};
    if (details.page && details.page.key && details.page.key === pageKey(guess.url)) return 'same';
    if ((details.links || []).some((/** @type {{url: string}} */ link) => link && pageKey(link.url) === pageKey(guess.url))) return 'same';
    const titles = compareTitles(title, details.title);
    if (!titles) return undefined;
    // two years that are both known and far apart: a remake, or something else with that name
    const years = [guess.year, details.releaseYear].map(Number);
    const otherYear = years.every(year => year > 1000) && Math.abs(years[0] - years[1]) > 1;
    const maker = details.author || details.artist;
    const otherMaker = Boolean(guess.by && maker) && !titleWords(guess.by).some(word => titleWords(maker).includes(word));
    const otherTown = Boolean(guess.town && details.show && details.show.town) && normaliseTitle(guess.town) !== normaliseTitle(details.show.town) && !(details.show.venueCount > 1);
    if (otherMaker) return undefined;
    // an album and a show can share a name: only a guess then, and only for the very same title
    const otherCategory = Boolean(categoryID && swrl.category && swrl.category.id !== categoryID);
    if (otherCategory) return titles === 'same' ? 'maybe' : undefined;
    return titles === 'same' && !otherYear && !otherTown ? 'same' : 'maybe';
}

/** How many possible matches are worth choosing from. */
export const MAX_LINK_MATCHES = 4;

/**
 * The swrls that may be the same thing, best first, each once.
 *
 * @template {{swrlID: string, details: any, category?: {id: number}}} S
 * @param {LinkGuess} guess
 * @param {string} title
 * @param {number | undefined} categoryID
 * @param {S[]} candidates
 * @param {(swrlID: string) => boolean} isMine
 * @return {{swrl: S, match: 'same' | 'maybe', mine: boolean}[]}
 */
export function linkMatches(guess, title, categoryID, candidates, isMine) {
    const seen = new Set();
    /** @type {{swrl: S, match: 'same' | 'maybe', mine: boolean}[]} */
    const found = [];
    candidates.forEach(swrl => {
        if (!swrl || seen.has(swrl.swrlID)) return;
        seen.add(swrl.swrlID);
        const match = matchesLink(guess, title, categoryID, swrl);
        if (match) found.push({ swrl, match, mine: isMine(swrl.swrlID) });
    });
    const rank = (/** @type {{swrl: S, match: string, mine: boolean}} */ item) => (item.match === 'same' ? 0 : 2) + (item.mine ? 0 : 1)
        // a source's own entry knows more than a saved page does
        + (item.swrl.swrlID.startsWith(LINK_ID_PREFIX) ? 0.5 : 0);
    return found.sort((a, b) => rank(a) - rank(b)).slice(0, MAX_LINK_MATCHES);
}
