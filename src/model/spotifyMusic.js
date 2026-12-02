import { Details } from './details';
import { Link } from './link';
import { spotifyUrl } from './musicSource';
import { spotifyAlbumMusic, spotifyShowMusic } from './music';

/**
 * Albums and podcasts from Spotify through server.js (/api/v1/spotify/*,
 * trimmed by serverlib/spotify.js): turning them into swrl details. Pure;
 * tested in test/spotifyMusic.test.js.
 *
 * Spotify's terms: titles and names exactly as Spotify gives them, the
 * artwork as given (never altered), and a link back to Spotify.
 */

/** When there is no cover. */
const NO_COVER = 'img/NoPoster.jpg';

/**
 * @typedef {Object} SlimSpotifyAlbum
 * @property {string} id
 * @property {string} name
 * @property {string[]} [artists]
 * @property {string} [image]
 * @property {string} [year]
 * @property {string} [kind]
 * @property {number} [tracks]
 * @property {string[]} [genres]
 * @property {string} [url]
 * @property {string} [released]
 * @property {string} [label]
 * @property {number} [discs]
 * @property {{n?: number, disc?: number, name: string, ms?: number, explicit?: boolean}[]} [trackList]
 */

/**
 * @typedef {Object} SlimSpotifyShow
 * @property {string} id
 * @property {string} name
 * @property {string} [publisher]
 * @property {string} [description]
 * @property {string} [image]
 * @property {number} [episodes]
 * @property {string} [url]
 * @property {boolean} [explicit]
 * @property {{name: string, date?: string, ms?: number}[]} [episodeList]
 */

/**
 * "progressive rock" is shown as "Progressive rock", like Apple's genres.
 *
 * @param {string[] | undefined} genres
 * @return {string[]}
 */
export function genreNames(genres) {
    return [...new Set((genres || []).filter(Boolean).map(genre => genre.charAt(0).toUpperCase() + genre.slice(1)))];
}

/**
 * @param {string} kind
 * @param {string} id
 * @param {string | undefined} url Spotify's own link, if it gave one
 * @return {Link}
 */
function spotifyLink(kind, id, url) {
    return new Link(url && /^https:\/\/open\.spotify\.com\//.test(url) ? url : spotifyUrl(/** @type {'album' | 'show'} */ (kind), id),
        'Listen on Spotify', undefined);
}

/**
 * Details for an album, or undefined without an id or a name.
 *
 * @param {SlimSpotifyAlbum} album
 * @return {Details | undefined}
 */
export function spotifyAlbumDetails(album) {
    if (!album || !album.id || !album.name) return undefined;
    const details = new Details(album.id, album.name, album.image || NO_COVER,
        (album.artists || []).join(', ') || 'Unknown', undefined, album.year,
        genreNames(album.genres), [spotifyLink('album', album.id, album.url)],
        undefined, undefined, [], [], undefined, [], [], undefined,
        undefined, undefined, undefined, [], [], [], [], undefined, undefined, undefined);
    details.music = spotifyAlbumMusic(album);
    return details;
}

/**
 * Details for a podcast, or undefined without an id or a name.
 *
 * @param {SlimSpotifyShow} show
 * @return {Details | undefined}
 */
export function spotifyShowDetails(show) {
    if (!show || !show.id || !show.name) return undefined;
    const details = new Details(show.id, show.name, show.image || NO_COVER,
        undefined, show.publisher, undefined,
        [], [spotifyLink('show', show.id, show.url)],
        undefined, show.description, [], [], undefined, [], [], undefined,
        undefined, undefined, undefined, [], [], [], [], undefined, undefined, undefined);
    details.music = spotifyShowMusic(show);
    return details;
}

/**
 * Details for every item of a search answer, each once, in Spotify's order.
 *
 * @template T
 * @param {{items?: T[]} | undefined} answer
 * @param {(item: T) => Details | undefined} toDetails
 * @return {Details[]}
 */
export function detailsFromSearch(answer, toDetails) {
    const seen = new Set();
    /** @type {Details[]} */
    const found = [];
    ((answer && answer.items) || []).forEach(item => {
        const details = toDetails(item);
        if (details && !seen.has(details.id)) {
            seen.add(details.id);
            found.push(details);
        }
    });
    return found;
}
