/**
 * Where Listen searches for music and podcasts: Apple Music (iTunes, the
 * original) or Spotify. The choice is kept on the user's profile
 * (`musicSource`) and shown, and switchable, on the Listen search. Pure;
 * tested in test/musicSource.test.js.
 *
 * Swrls remember where they came from in their id, so a swrl saved from one
 * source keeps working whichever is chosen later:
 *   ITUNESALBUM_<collectionId>, ITUNESPODCAST_<collectionId>  (numbers)
 *   SPOTIFYALBUM_<albumId>, SPOTIFYSHOW_<showId>              (22 letters and digits)
 */

export class MusicSource {
    /**
     * @param {'apple' | 'spotify'} id the stored value
     * @param {string} label on Settings and the search screen
     * @param {string} hint one line under the label on Settings
     */
    constructor(id, label, hint) {
        this.id = id;
        this.label = label;
        this.hint = hint;
        Object.freeze(this);
    }
}

export const APPLE = new MusicSource('apple', 'Apple Music',
    'Albums and podcasts from Apple, with long lists of results');
export const SPOTIFY = new MusicSource('spotify', 'Spotify',
    'Albums and podcasts from Spotify, a short list of the best matches');

export const musicSources = Object.freeze([APPLE, SPOTIFY]);

/** Until I choose: Apple, which is where every swrl saved so far came from. */
export const DEFAULT_MUSIC_SOURCE = APPLE;

/**
 * Looks up a source from its stored value. Unknown or missing values give the
 * default, so a hand-edited profile never breaks the search.
 *
 * @param {any} [id]
 * @return {MusicSource}
 */
export function musicSourceFromId(id) {
    return musicSources.find(source => source.id === id) || DEFAULT_MUSIC_SOURCE;
}

export const SPOTIFY_ALBUM_PREFIX = 'SPOTIFYALBUM_';
export const SPOTIFY_SHOW_PREFIX = 'SPOTIFYSHOW_';

/**
 * Whether an id is a Spotify one (22 letters and digits) and not an iTunes
 * one (only digits).
 *
 * @param {any} id
 * @return {boolean}
 */
export function isSpotifyId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9]{22}$/.test(id) && !/^\d+$/.test(id);
}

/**
 * Where a swrl's data comes from, by its id: Spotify for SPOTIFYALBUM_ and
 * SPOTIFYSHOW_, Apple for everything else in Listen.
 *
 * @param {{swrlID?: string} | undefined} swrl
 * @return {MusicSource}
 */
export function sourceOfSwrl(swrl) {
    const id = swrl && swrl.swrlID ? swrl.swrlID : '';
    return id.startsWith(SPOTIFY_ALBUM_PREFIX) || id.startsWith(SPOTIFY_SHOW_PREFIX) ? SPOTIFY : APPLE;
}

/**
 * The link to a Spotify album or show (Spotify asks for one wherever its
 * data and artwork are shown).
 *
 * @param {'album' | 'show'} kind
 * @param {string} id
 * @return {string}
 */
export function spotifyUrl(kind, id) {
    return `https://open.spotify.com/${kind}/${id}`;
}

/**
 * The words under the source chips when Spotify could not be used and Apple
 * Music was searched instead.
 *
 * @param {string} reason 'unavailable' | 'not set up'
 * @return {string}
 */
export function fallbackNote(reason) {
    return reason === 'not set up'
        ? 'Spotify search is not set up yet, so these are from Apple Music.'
        : "Spotify isn't answering right now, so these are from Apple Music.";
}

/**
 * The album or podcast a shared open.spotify.com link names, if it is one
 * (a track or an episode is not: those are found by their title instead).
 *
 * @param {string} url
 * @return {{kind: 'album' | 'show', id: string} | undefined}
 */
export function spotifyItemOf(url) {
    let path;
    try {
        const parsed = new URL(url);
        if (parsed.hostname !== 'open.spotify.com') return undefined;
        path = parsed.pathname;
    } catch (error) {
        return undefined;
    }
    const match = /^\/(?:intl-[a-z-]+\/)?(album|show)\/([A-Za-z0-9]{22})\/?$/.exec(path);
    return match ? { kind: /** @type {'album' | 'show'} */ (match[1]), id: match[2] } : undefined;
}
