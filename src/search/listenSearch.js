import { zip } from '../utils/zip';
import { ALBUM, PODCAST } from '../constants/Type';
import { LISTEN } from '../constants/Category';
import { Swrl } from '../model/swrl';
import { Search } from './search';
import { getJson } from './settle';
import { albumsFromTracks, isExactAlbum } from '../model/itunesAlbums';
import { detailsFromSearch, spotifyAlbumDetails, spotifyShowDetails } from '../model/spotifyMusic';
import { appleAlbumDetails, applePodcastDetails } from '../model/appleMusic';
import { mergeResults, musicSwrlID } from '../model/musicMerge';
import { legacyMusicIDs, ownedMusicID } from '../model/musicIdentity';

/** Spotify's search shares a quota (Development Mode), so it starts at this many letters. */
export const SPOTIFY_MIN_LETTERS = 3;

/**
 * How long Spotify may take after Apple Music has answered. Later than that
 * and the results show without it (the swrl page finds it by title and artist
 * when opened), so a slow Spotify never holds up the list.
 */
export const SPOTIFY_GRACE_MS = 2500;

/**
 * Whether I already have an entry under a swrlID. Set by the search view
 * (this file stays free of Firestore, so tests can load it).
 *
 * @type {(swrlID: string) => any}
 */
let hasEntry = () => undefined;

/**
 * @param {(swrlID: string) => any} lookup my entry for a swrlID, if I have one
 */
export function useOwnedEntries(lookup) {
    hasEntry = lookup;
}

/**
 * The swrl for an album or podcast's details: the shared id, or the older one
 * I already saved it under.
 *
 * @param {'album' | 'podcast'} kind
 * @param {import('../model/details').Details} details
 * @return {Swrl}
 */
export function musicSwrl(kind, details) {
    const music = details.music || {};
    const legacy = legacyMusicIDs(kind, { apple: music.appleId, spotify: music.spotifyId });
    return new Swrl(kind === 'album' ? ALBUM : PODCAST, LISTEN, ownedMusicID(musicSwrlID(kind, details), legacy, hasEntry), details);
}

/**
 * Resolves with the promise's value, or with the fallback after `ms`.
 *
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {T} fallback
 * @return {Promise<T>}
 */
function within(promise, ms, fallback) {
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve(fallback), ms);
        promise.then(value => { clearTimeout(timer); resolve(value); });
    });
}

/**
 * Albums and podcasts from Apple Music and Spotify, as one list: the same
 * album on both is one result, with one swrlID (model/musicIdentity.js) and
 * the details of both (model/musicMerge.js). Either service failing, or
 * Spotify being skipped (too few letters) or slow, leaves the other's
 * results, and a swrl made from them is the same swrl either way.
 */
export class ListenSearch extends Search {

    constructor() {
        super();
    }

    /**
     * @param {string} query
     * @param {AbortSignal} signal
     * @param {number} id
     * @return {Promise<{id: number, results: Swrl[], failed?: string[]}>}
     */
    async run(query, signal, id) {
        const applePromise = this.appleSide(query, signal);
        const spotifyPromise = query.trim().length < SPOTIFY_MIN_LETTERS
            ? Promise.resolve({ albums: null, shows: null })
            : this.spotifySide(query, signal);
        const apple = await applePromise;
        const spotify = await within(spotifyPromise, SPOTIFY_GRACE_MS, { albums: null, shows: null });
        const failed = [];
        if (!apple.albums && !spotify.albums) failed.push('albums');
        if (!apple.podcasts && !spotify.shows) failed.push('podcasts');
        const albums = mergeResults('album', apple.albums || [], spotify.albums || [])
            .map(result => this.swrlOf('album', result));
        const podcasts = mergeResults('podcast', apple.podcasts || [], spotify.shows || [])
            .map(result => this.swrlOf('podcast', result));
        return { id, results: zip(albums, podcasts), failed };
    }

    /**
     * The swrl for a merged result. Its id is the shared one, unless I already
     * have it under an older id (then that, so it is never added twice), or it
     * is a podcast sharing its title with another (then its own service's id).
     *
     * @param {'album' | 'podcast'} kind
     * @param {import('../model/musicMerge').MergedResult} result
     * @return {Swrl}
     */
    swrlOf(kind, result) {
        const { details, apple, spotify } = result;
        const legacy = legacyMusicIDs(kind, { apple: apple && apple.id, spotify: spotify && spotify.id });
        const swrlID = result.standalone
            ? legacy[0]
            : ownedMusicID(musicSwrlID(kind, details), legacy, hasEntry);
        return new Swrl(kind === 'album' ? ALBUM : PODCAST, LISTEN, swrlID, details);
    }

    /**
     * Apple Music's albums and podcasts; null for one that could not be searched.
     *
     * @param {string} query
     * @param {AbortSignal} signal
     * @return {Promise<{albums: import('../model/details').Details[] | null, podcasts: import('../model/details').Details[] | null}>}
     */
    async appleSide(query, signal) {
        const encoded = encodeURIComponent(query);
        const [albums, podcasts] = await Promise.allSettled([
            this.albumSearch(encoded, signal, query),
            this.podcastSearch(encoded, signal)
        ]);
        return { albums: this.answer('Apple Music albums', albums, signal), podcasts: this.answer('Apple Music podcasts', podcasts, signal) };
    }

    /**
     * Spotify's albums and shows; null for one that could not be searched
     * (not set up, rate limited, down). That is never worth a warning: the
     * Apple Music results stand on their own.
     *
     * @param {string} query
     * @param {AbortSignal} signal
     * @return {Promise<{albums: import('../model/details').Details[] | null, shows: import('../model/details').Details[] | null}>}
     */
    async spotifySide(query, signal) {
        const encoded = encodeURIComponent(query);
        const [albums, shows] = await Promise.allSettled([
            getJson(`/api/v1/spotify/search?q=${encoded}&type=album`, signal),
            getJson(`/api/v1/spotify/search?q=${encoded}&type=show`, signal)
        ]);
        return {
            albums: albums.status === 'fulfilled' ? detailsFromSearch(albums.value, spotifyAlbumDetails) : null,
            shows: shows.status === 'fulfilled' ? detailsFromSearch(shows.value, spotifyShowDetails) : null
        };
    }

    /**
     * @template T
     * @param {string} name
     * @param {PromiseSettledResult<T>} outcome
     * @param {AbortSignal} signal
     * @return {T | null}
     */
    answer(name, outcome, signal) {
        if (outcome.status === 'fulfilled') return outcome.value;
        if (!(signal && signal.aborted)) {
            console.error(`Search of ${name} failed`);
            console.error(outcome.reason);
        }
        return null;
    }

    /**
     * Albums by name, plus the albums Apple's album search misses but its track
     * search finds (see model/itunesAlbums.js). The track search is only extra:
     * if it fails the albums still show.
     *
     * @param {string} query encoded
     * @param {AbortSignal} signal
     * @param {string} [typed] what was typed
     * @return {Promise<import('../model/details').Details[]>}
     */
    async albumSearch(query, signal, typed = decodeURIComponent(query)) {
        // through our server: some phones and networks block Apple's API when the browser calls it
        const [albums, tracks] = await Promise.all([
            getJson('/api/v1/itunes/search?term=' + query + '&media=music&entity=album', signal),
            getJson('/api/v1/itunes/search?term=' + query + '&media=music&entity=song', signal).catch(() => ({ results: [] }))
        ]);
        const found = albums.results || [];
        const missed = albumsFromTracks(tracks.results || [], typed, found.map(/** @param {{collectionId?: number}} r */ r => r.collectionId));
        // an album named exactly what was typed goes first, the rest after Apple's own results
        const first = missed.filter(album => isExactAlbum(album, typed));
        const rest = missed.filter(album => !isExactAlbum(album, typed));
        return [...first, ...found, ...rest].map(result => appleAlbumDetails(result)).filter(details => details !== undefined);
    }

    /**
     * @param {string} query encoded
     * @param {AbortSignal} signal
     * @return {Promise<import('../model/details').Details[]>}
     */
    async podcastSearch(query, signal) {
        const data = await getJson('/api/v1/itunes/search?term=' + query + '&media=podcast&entity=podcast', signal);
        return (data.results || []).map(applePodcastDetails).filter(details => details !== undefined);
    }
}
