import { Details } from './details';
import { Link } from './link';

/**
 * Theatre and shows (the Go category), from Data Thistle through server.js
 * (/api/v1/go/search and /api/v1/go/event, trimmed by serverlib/datathistle.js):
 * turning events into swrls. Pure; tested in test/show.test.js.
 *
 * What is kept with a swrl (details.show): the kind of show, the first
 * venue's name and town, the run's first and last dates. Venue addresses and
 * positions (Data Thistle's "Place Data") come with an event's own page, are
 * shown live there and never saved (`venues` is left out of Details.toJSON).
 */

/** The swrl id is this plus Data Thistle's event id. */
export const SHOW_ID_PREFIX = 'DTEVENT_';

/** When an event has no picture: Go's icon on its colour, so it is not taken for a photo of the show. */
export const DEFAULT_SHOW_IMAGE = 'img/show-placeholder.svg';

/**
 * @typedef {Object} ShowVenue a venue on an event's page (live only, never saved)
 * @property {string} [name]
 * @property {string} [address]
 * @property {string} [town]
 * @property {string} [postcode]
 * @property {number} [lat]
 * @property {number} [lon]
 * @property {string} [start] YYYY-MM-DD
 * @property {string} [end] YYYY-MM-DD
 * @property {number} [performances]
 * @property {string} [booking]
 * @property {number} [fromPrice] the lowest ticket price, in pounds
 */

/**
 * @typedef {Object} ShowInfo
 * @property {string} kind "Musical", "Comedy", "Theatre", ...
 * @property {string} [venue] the first venue's name
 * @property {string} [town]
 * @property {number} [venueCount] how many venues it is on at
 * @property {string} [start] the run's first day, YYYY-MM-DD
 * @property {string} [end] its last day
 * @property {string} [imageCredit]
 * @property {ShowVenue[]} [venues] page only, never saved
 */

/**
 * Kinds of show, from the most telling tag.
 * @type {[string[], string][]}
 */
const KINDS = [
    [['musical', 'musicals', 'musical theatre'], 'Musical'],
    [['opera', 'operetta'], 'Opera'],
    [['pantomime', 'panto'], 'Panto'],
    [['stand-up', 'comedy', 'improv', 'sketch'], 'Comedy'],
    [['cabaret', 'burlesque', 'drag', 'variety'], 'Cabaret'],
    [['ballet', 'dance', 'contemporary dance'], 'Dance'],
    [['circus', 'clowning'], 'Circus'],
    [['magic'], 'Magic'],
    [['spoken word', 'storytelling'], 'Spoken word'],
    [['theatre', 'play', 'drama', 'physical theatre', 'immersive theatre', 'puppetry', 'mime'], 'Theatre']
];

/** Tags that say nothing to someone choosing a show. */
const QUIET_TAGS = ['theatre', 'days out', 'activities', 'lgbt', 'clubs', 'party', 'kids'];

/**
 * @param {string[]} tags lower case
 * @return {string}
 */
export function showKind(tags) {
    for (const [words, kind] of KINDS) {
        if (tags.some(tag => words.includes(tag))) return kind;
    }
    return 'Show';
}

/**
 * The tags worth showing as genres: "Comedy", "Improv", "Musical".
 *
 * @param {string[]} tags lower case
 * @return {string[]}
 */
export function showGenres(tags) {
    const names = tags.filter(tag => !QUIET_TAGS.includes(tag))
        .map(tag => tag.charAt(0).toUpperCase() + tag.slice(1));
    const genres = [...new Set(names)].slice(0, 5);
    // a family show says so
    if (tags.includes('kids') && !genres.includes('Family')) genres.push('Family');
    return genres;
}

/** @param {string} isoDay */
function asDate(isoDay) {
    return new Date(isoDay + 'T12:00:00Z');
}

/** @param {string} isoDay @param {boolean} [withYear] */
function dayText(isoDay, withYear = true) {
    return asDate(isoDay).toLocaleDateString('en-GB', withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
}

/**
 * The run in words: "11 Dec 2026" (one day), "11 Dec – 3 Jan 2027",
 * "Until 10 Dec 2027" (already on), "Ended 3 Jan 2026".
 *
 * @param {string | undefined} start YYYY-MM-DD
 * @param {string | undefined} end YYYY-MM-DD
 * @param {Date} [now]
 * @return {string}
 */
export function runDates(start, end, now = new Date()) {
    const today = now.toISOString().slice(0, 10);
    if (!start && !end) return '';
    if (end && end < today) return `Ended ${dayText(end)}`;
    if (!end || start === end) return dayText(start || end);
    if (start && start <= today) return `Until ${dayText(end)}`;
    const sameYear = start.slice(0, 4) === end.slice(0, 4);
    return `${dayText(start, !sameYear)} – ${dayText(end)}`;
}

/**
 * Whether the run has finished.
 *
 * @param {{end?: string}} show
 * @param {Date} [now]
 * @return {boolean}
 */
export function runEnded(show, now = new Date()) {
    return Boolean(show && show.end && show.end < now.toISOString().slice(0, 10));
}

/**
 * The line under a show's title on a card: "Musical · Shoreditch Balls, London".
 *
 * @param {ShowInfo} show
 * @return {string}
 */
export function showMeta(show) {
    const where = [show.venue, show.town].filter(Boolean).join(', ');
    return [show.kind, where].filter(Boolean).join(' · ');
}

/**
 * @typedef {Object} SlimEvent an event as server.js sends it
 * @property {string} id
 * @property {string} name
 * @property {string[]} [tags]
 * @property {{url: string, alt?: string, credit?: string}} [image]
 * @property {string} [description]
 * @property {string} [website]
 * @property {string} [start]
 * @property {string} [end]
 * @property {string} [venue]
 * @property {string} [town]
 * @property {number} [venueCount]
 * @property {ShowVenue[]} [venues]
 */

/**
 * Details for an event, or undefined without an id or a name.
 *
 * @param {SlimEvent} event
 * @return {Details | undefined}
 */
export function showDetails(event) {
    const name = event && typeof event.name === 'string' ? event.name.trim() : '';
    if (!event || !event.id || !name) return undefined;
    const tags = (event.tags || []).map(tag => String(tag).toLowerCase());
    const links = [];
    if (event.website) links.push(new Link(event.website, 'Website', undefined));
    const firstBooking = (event.venues || []).map(v => v.booking).find(Boolean);
    if (firstBooking) links.push(new Link(firstBooking, 'Book tickets', undefined));
    const details = new Details(event.id, name, event.image && event.image.url ? event.image.url : DEFAULT_SHOW_IMAGE,
        undefined, undefined, event.start ? event.start.slice(0, 4) : undefined, showGenres(tags), links,
        undefined, event.description,
        [], [], undefined, [], [], undefined, undefined, undefined, undefined, [], [], [], [], undefined, undefined, undefined);
    details.show = {
        kind: showKind(tags),
        venue: event.venue,
        town: event.town,
        venueCount: event.venueCount,
        start: event.start,
        end: event.end,
        imageCredit: event.image && event.image.credit ? event.image.credit : undefined,
        venues: Array.isArray(event.venues) ? event.venues : undefined
    };
    return details;
}

/**
 * Details for every show in a search answer, each once, in Data Thistle's order.
 *
 * @param {{events?: SlimEvent[]}} answer
 * @return {Details[]}
 */
export function showsFromSearch(answer) {
    const seen = new Set();
    const found = [];
    ((answer && answer.events) || []).forEach(event => {
        const details = showDetails(event);
        if (details && !seen.has(details.id)) {
            seen.add(details.id);
            found.push(details);
        }
    });
    return found;
}

/**
 * A map link for a venue, by its address (no position kept).
 *
 * @param {ShowVenue} venue
 * @return {string | undefined}
 */
export function venueMapUrl(venue) {
    const query = [venue.name, venue.address, venue.town, venue.postcode].filter(Boolean).join(', ');
    return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : undefined;
}
