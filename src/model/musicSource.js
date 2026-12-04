/**
 * Spotify's ids and links. Listen searches Apple Music and Spotify together
 * (search/listenSearch.js) and a swrl made from either is one swrl with a
 * shared id (model/musicIdentity.js); these are for the swrls saved before
 * that, whose ids still say where they came from, and for the ids Spotify
 * and Apple give inside a merged swrl's `details.music`:
 *   ITUNESALBUM_<collectionId>, ITUNESPODCAST_<collectionId>  (numbers)
 *   SPOTIFYALBUM_<albumId>, SPOTIFYSHOW_<showId>              (22 letters and digits)
 * Pure; tested in test/musicSource.test.js.
 */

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
