/**
 * Albums that Apple's album search misses.
 *
 * iTunes' `entity=album` search does not return every album (The Dear Hunter's
 * "Antimai" is on iTunes: its tracks, its page and the artist's album list all
 * find it, but searching albums for it, even by its exact name, gives nothing).
 * A track search does find it, so Listen also runs one and keeps the albums
 * whose artist and title match every word that was typed. Pure; tested in
 * test/itunesAlbums.test.js.
 */

/** Words that say nothing about which album is meant ("antimai by the dear hunter"). */
const FILLER = new Set(['by', 'the', 'a', 'an', 'and', 'of', 'album']);

/**
 * Lower case, accents and punctuation gone, as separate words.
 *
 * @param {string | undefined} text
 * @return {string[]}
 */
export function searchWords(text) {
    return String(text || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
}

/**
 * @typedef {Object} ITunesResult
 * @property {number} [collectionId]
 * @property {string} [collectionName]
 * @property {string} [artistName]
 * @property {string} [artworkUrl100]
 * @property {string} [releaseDate]
 * @property {string} [primaryGenreName]
 */

/**
 * The albums behind a track search's results whose artist and name together
 * contain every word of the query (the words "by", "the", ... aside), each
 * once, in the order their first track appeared. Albums already found by the
 * album search (`knownIds`) are left out.
 *
 * @param {ITunesResult[]} tracks
 * @param {string} query
 * @param {Iterable<number | string>} [knownIds] collection ids the album search returned
 * @return {ITunesResult[]} shaped like album results
 */
export function albumsFromTracks(tracks, query, knownIds = []) {
    const wanted = searchWords(query).filter(word => !FILLER.has(word));
    if (wanted.length === 0) return [];
    const known = new Set([...knownIds].map(String));
    const seen = new Set();
    /** @type {ITunesResult[]} */
    const albums = [];
    (tracks || []).forEach(track => {
        if (!track || !track.collectionId || !track.collectionName) return;
        const id = String(track.collectionId);
        if (known.has(id) || seen.has(id)) return;
        seen.add(id);
        const words = new Set(searchWords(`${track.artistName || ''} ${track.collectionName}`));
        if (wanted.every(word => words.has(word))) {
            albums.push({
                collectionId: track.collectionId,
                collectionName: track.collectionName,
                artistName: track.artistName,
                artworkUrl100: track.artworkUrl100,
                releaseDate: track.releaseDate,
                primaryGenreName: track.primaryGenreName
            });
        }
    });
    return albums;
}

/**
 * Whether an album's name (or artist and name) is what was typed, filler words
 * aside: "dark side of the moon" is *The Dark Side of the Moon*; such an album
 * goes first, the others after Apple's own results.
 *
 * @param {ITunesResult} album
 * @param {string} query
 * @return {boolean}
 */
export function isExactAlbum(album, query) {
    const wanted = searchWords(query).filter(word => !FILLER.has(word)).join(' ');
    if (!wanted) return false;
    const name = searchWords(album.collectionName).filter(word => !FILLER.has(word)).join(' ');
    const withArtist = searchWords(`${album.artistName || ''} ${album.collectionName || ''}`).filter(word => !FILLER.has(word)).join(' ');
    const artistFirst = searchWords(`${album.collectionName || ''} ${album.artistName || ''}`).filter(word => !FILLER.has(word)).join(' ');
    return wanted === name || wanted === withArtist || wanted === artistFirst;
}
