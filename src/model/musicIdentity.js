/**
 * Who an album or podcast is, whichever service it came from. Listen searches
 * Apple Music and Spotify together; the same album found on both must be one
 * swrl, so its id comes from what both services agree on: the title and the
 * artist, never a service's own id. Pure; tested in test/musicIdentity.test.js.
 *
 *   MUSICALBUM_<readable words>_<hash>      albums (title + artist)
 *   MUSICPODCAST_<readable words>_<hash>    podcasts (title only)
 *
 * A podcast has no artist to go by: Spotify's Development Mode no longer says
 * who publishes a show. So two different podcasts with the very same title
 * cannot be told apart by id; the search keeps the second one under its own
 * service's id (`mergeResults`).
 *
 * Swrls saved before this keep their own ids (ITUNESALBUM_, ITUNESPODCAST_,
 * SPOTIFYALBUM_, SPOTIFYSHOW_, model/musicSource.js) and keep working; a
 * search result for something already on my list takes that id
 * (`ownedMusicID`) so it is never added twice.
 */

export const MUSIC_ALBUM_PREFIX = 'MUSICALBUM_';
export const MUSIC_PODCAST_PREFIX = 'MUSICPODCAST_';

/** Words that say nothing about which artist is meant. */
const ARTIST_FILLER = new Set(['the', 'a', 'an', 'and', 'feat', 'featuring', 'ft', 'with', 'x', 'vs']);

/**
 * Lower case, accents gone, "&" read as "and", punctuation dropped, as words
 * (letters and numbers of any alphabet).
 *
 * @param {any} text
 * @return {string[]}
 */
export function words(text) {
    return String(text || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
}

/**
 * A title without what only one service adds: Apple writes "Name - Single"
 * and "Name - EP".
 *
 * @param {any} title
 * @return {string[]}
 */
export function titleWords(title) {
    return words(String(title || '').replace(/\s+-\s+(single|ep)\s*$/i, ''));
}

/**
 * The artist as a set of words, so "A & B" (Apple), "A, B" (Spotify) and
 * "B and A" are the same artist.
 *
 * @param {any} artist a name, or a list of names
 * @return {string[]} sorted, each once
 */
export function artistWords(artist) {
    const text = Array.isArray(artist) ? artist.join(' ') : artist;
    return [...new Set(words(text).filter(word => !ARTIST_FILLER.has(word)))].sort();
}

/**
 * A short fingerprint of text that may be in any alphabet (cyrb53, base 36).
 *
 * @param {string} text
 * @return {string}
 */
export function fingerprint(text) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ code, 2654435761);
        h2 = Math.imul(h2 ^ code, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * What makes an album the same album: its title and artist words.
 *
 * @param {any} title
 * @param {any} artist a name, or a list of names
 * @return {string} '' when there is no title
 */
export function albumKey(title, artist) {
    const t = titleWords(title);
    if (t.length === 0) return '';
    return `${t.join(' ')}|${artistWords(artist).join(' ')}`;
}

/**
 * What makes a podcast the same podcast: its title.
 *
 * @param {any} title
 * @return {string} '' when there is no title
 */
export function podcastKey(title) {
    return titleWords(title).join(' ');
}

/**
 * @param {string} prefix
 * @param {string} key
 * @return {string}
 */
function idFromKey(prefix, key) {
    if (!key) return '';
    const readable = key.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
    return `${prefix}${readable ? readable + '_' : ''}${fingerprint(key)}`;
}

/**
 * The swrlID of an album.
 *
 * @param {any} title
 * @param {any} artist
 * @return {string} '' when there is no title
 */
export function albumSwrlID(title, artist) {
    return idFromKey(MUSIC_ALBUM_PREFIX, albumKey(title, artist));
}

/**
 * The swrlID of a podcast.
 *
 * @param {any} title
 * @return {string} '' when there is no title
 */
export function podcastSwrlID(title) {
    return idFromKey(MUSIC_PODCAST_PREFIX, podcastKey(title));
}

/**
 * Whether an id is one of these (not a legacy one).
 *
 * @param {any} swrlID
 * @return {boolean}
 */
export function isUnifiedMusicID(swrlID) {
    return typeof swrlID === 'string'
        && (swrlID.startsWith(MUSIC_ALBUM_PREFIX) || swrlID.startsWith(MUSIC_PODCAST_PREFIX));
}

/**
 * The ids this album or podcast had before ids were shared between services:
 * the ones an older save of it would have.
 *
 * @param {'album' | 'podcast'} kind
 * @param {{apple?: any, spotify?: any}} ids each service's own id
 * @return {string[]}
 */
export function legacyMusicIDs(kind, ids) {
    const out = [];
    if (ids.apple) out.push((kind === 'album' ? 'ITUNESALBUM_' : 'ITUNESPODCAST_') + ids.apple);
    if (ids.spotify) out.push((kind === 'album' ? 'SPOTIFYALBUM_' : 'SPOTIFYSHOW_') + ids.spotify);
    return out;
}

/**
 * The id to give a search result: the one I already saved it under (an older
 * id), if I have it on a list, otherwise the shared one. That way adding
 * something already on my list changes that entry, and never makes a second.
 *
 * @param {string} unifiedID
 * @param {string[]} legacyIDs
 * @param {(swrlID: string) => any} hasEntry whether I have an entry under that id
 * @return {string}
 */
export function ownedMusicID(unifiedID, legacyIDs, hasEntry) {
    if (hasEntry(unifiedID)) return unifiedID;
    return legacyIDs.find(id => hasEntry(id)) || unifiedID;
}
