import { Details } from './details';
import { Link } from './link';
import { appleAlbumMusic, applePodcastMusic } from './music';

/**
 * An iTunes search result as swrl details (albums and podcasts). Pure;
 * tested in test/appleMusic.test.js.
 */

/**
 * The 600px cover from the 100px one iTunes gives.
 *
 * @param {{artworkUrl100?: string}} result
 * @return {string | undefined}
 */
export function largeArtwork(result) {
    const small = result.artworkUrl100;
    return small ? small.replace('100x100', '600x600') : undefined;
}

/**
 * @param {any} result an iTunes album (collection)
 * @return {Details | undefined} undefined without an id or a name
 */
export function appleAlbumDetails(result) {
    if (!result || !result.collectionId || !result.collectionName) return undefined;
    const details = new Details(String(result.collectionId),
        result.collectionName,
        largeArtwork(result) || 'img/NoPoster.jpg',
        result.artistName || 'Unknown',
        undefined,
        result.releaseDate ? result.releaseDate.substring(0, 4) : undefined,
        [result.primaryGenreName].filter(Boolean),
        [new Link(`https://music.apple.com/gb/album/${result.collectionId}`, 'Apple Music', undefined)],
        undefined, undefined, [], [], undefined, [], [], undefined,
        undefined, undefined, undefined, [], [], [], [], undefined, undefined, undefined);
    // when it came out, what kind, how many tracks: on the card and the page at once
    details.music = appleAlbumMusic(result);
    return details;
}

/**
 * @param {any} result an iTunes podcast
 * @return {Details | undefined} undefined without an id or a name
 */
export function applePodcastDetails(result) {
    if (!result || !result.collectionId || !result.trackName) return undefined;
    const details = new Details(String(result.collectionId),
        result.trackName,
        largeArtwork(result) || 'img/NoPoster.jpg',
        undefined,
        result.artistName,
        result.releaseDate ? result.releaseDate.substring(0, 4) : undefined,
        result.genres,
        [new Link(`https://podcasts.apple.com/gb/podcast/${result.collectionId}`, 'Apple Podcasts', undefined)],
        undefined, undefined, [], [], undefined, [], [], undefined,
        undefined, undefined, undefined, [], [], [], [], undefined, undefined, undefined);
    // how many episodes, the latest one, explicit or not
    details.music = applePodcastMusic(result);
    return details;
}
