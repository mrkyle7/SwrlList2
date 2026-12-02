import { zip } from '../utils/zip';
import { ALBUM, PODCAST } from '../constants/Type';
import { LISTEN } from '../constants/Category';
import { Swrl } from '../model/swrl';
import { Details } from '../model/details';
import { Search } from './search';
import { Link } from '../model/link';
import { getJson, settle } from './settle';
import { albumsFromTracks, isExactAlbum } from '../model/itunesAlbums';
import { getMusicSource } from '../model/musicChoice';
import { APPLE, SPOTIFY, SPOTIFY_ALBUM_PREFIX, SPOTIFY_SHOW_PREFIX } from '../model/musicSource';
import { detailsFromSearch, spotifyAlbumDetails, spotifyShowDetails } from '../model/spotifyMusic';
import { appleAlbumMusic, applePodcastMusic } from '../model/music';

/** Spotify's search shares a quota (Development Mode), so it starts at this many letters. */
export const SPOTIFY_MIN_LETTERS = 3;

/**
 * Fetches JSON from our Spotify routes; a refusal says why in `reason`
 * ('not set up', or 'unavailable' for a rate limit, the quota or an outage).
 *
 * @param {string} url
 * @param {AbortSignal} signal
 * @return {Promise<any>}
 */
async function spotifyJson(url, signal) {
    const response = await fetch(url, { signal });
    if (response.ok) return response.json();
    let reason = 'unavailable';
    try {
        const body = await response.json();
        if (body && body.reason) reason = body.reason;
    } catch (error) {
        // no body: unavailable
    }
    const error = new Error(`${url.split('?')[0]} answered HTTP ${response.status}`);
    // @ts-ignore a reason for the caller
    error.reason = reason;
    throw error;
}

export class ListenSearch extends Search {

    constructor() {
        super();
    }

    /**
     * Searches the source I chose: Apple Music, or Spotify (which falls back
     * to Apple Music, and says so, when Spotify cannot answer).
     *
     * @param {string} query
     * @param {AbortSignal} signal
     * @param {number} id
     * @return {Promise<{id: number, results: Swrl[], failed?: string[], source: import('../model/musicSource').MusicSource, fellBack?: string}>}
     */
    async run(query, signal, id) {
        if (getMusicSource() === SPOTIFY) {
            if (query.trim().length < SPOTIFY_MIN_LETTERS) return { id, results: [], source: SPOTIFY };
            const spotify = await this.spotifyRun(query, signal, id);
            if (spotify.result) return spotify.result;
            if (signal && signal.aborted) return { id, results: [], source: SPOTIFY };
            // Spotify could not answer: Apple Music instead, and the search says so
            const apple = await this.appleRun(query, signal, id);
            return { ...apple, fellBack: spotify.reason };
        }
        return this.appleRun(query, signal, id);
    }

    /**
     * @param {string} query
     * @param {AbortSignal} signal
     * @param {number} id
     * @return {Promise<{id: number, results: Swrl[], failed?: string[], source: import('../model/musicSource').MusicSource}>}
     */
    async appleRun(query, signal, id) {
        const encodedQuery = encodeURIComponent(query);
        const { results, failed } = await settle([
            { name: 'albums', run: () => this.albumSearch(encodedQuery, signal, query) },
            { name: 'podcasts', run: () => this.podcastSearch(encodedQuery, signal) }
        ], signal);
        return { id: id, results: zip(...results), failed, source: APPLE };
    }

    /**
     * Albums and podcasts from Spotify. When neither answers, `reason` says
     * why and there is no result: the caller uses Apple Music. When one does,
     * its results show and the other is named as failed.
     *
     * @param {string} query
     * @param {AbortSignal} signal
     * @param {number} id
     * @return {Promise<{result?: {id: number, results: Swrl[], failed?: string[], source: import('../model/musicSource').MusicSource}, reason?: string}>}
     */
    async spotifyRun(query, signal, id) {
        const encoded = encodeURIComponent(query);
        const [albums, shows] = await Promise.allSettled([
            spotifyJson(`/api/v1/spotify/search?q=${encoded}&type=album`, signal),
            spotifyJson(`/api/v1/spotify/search?q=${encoded}&type=show`, signal)
        ]);
        if (albums.status === 'rejected' && shows.status === 'rejected') {
            if (!(signal && signal.aborted)) console.error(albums.reason);
            return { reason: albums.reason && albums.reason.reason === 'not set up' ? 'not set up' : 'unavailable' };
        }
        const failed = [];
        /** @type {Swrl[]} */
        let albumSwrls = [];
        /** @type {Swrl[]} */
        let showSwrls = [];
        if (albums.status === 'fulfilled') {
            albumSwrls = detailsFromSearch(albums.value, spotifyAlbumDetails)
                .map(details => new Swrl(ALBUM, LISTEN, SPOTIFY_ALBUM_PREFIX + details.id, details));
        } else failed.push('albums');
        if (shows.status === 'fulfilled') {
            showSwrls = detailsFromSearch(shows.value, spotifyShowDetails)
                .map(details => new Swrl(PODCAST, LISTEN, SPOTIFY_SHOW_PREFIX + details.id, details, undefined));
        } else failed.push('podcasts');
        return { result: { id, results: zip(albumSwrls, showSwrls), failed, source: SPOTIFY } };
    }

    /**
     * Albums by name, plus the albums Apple's album search misses but its track
     * search finds (see model/itunesAlbums.js). The track search is only extra:
     * if it fails the albums still show.
     *
     * @param {string} query encoded
     * @param {AbortSignal} signal
     * @param {string} [typed] what was typed
     * @return {Promise<Swrl[]>}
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
        return [...first, ...found, ...rest].map(result => this.albumSwrl(result));
    }

    /**
     * @param {{releaseDate?: string; primaryGenreName?: string; artworkUrl100?: string; collectionName?: any; artistName?: any; collectionId?: any; }} result
     * @return {Swrl}
     */
    albumSwrl(result) {
        const details = new Details(result.collectionId,
                result.collectionName || 'No title',
                getLargeImage(result) || 'img/NoPoster.jpg',
                result.artistName || 'Unknown',
                undefined,
                result.releaseDate ? result.releaseDate.substring(0, 4) : undefined,
                [result.primaryGenreName],
                [new Link(`https://music.apple.com/gb/album/${result.collectionId}`,
                    'Apple Music', undefined)],
                undefined,
                undefined,
                [],
                [],
                undefined,
                [],
                [],
                undefined,
                undefined,
                undefined,
                undefined,
                [],
                [],
                [],
                [],
                undefined,
                undefined,
                undefined);
        // when it came out, what kind, how many tracks: on the card and the page at once
        details.music = appleAlbumMusic(result);
        return new Swrl(ALBUM, LISTEN, 'ITUNESALBUM_' + result.collectionId, details);
    }

    /**
     * @param {string} query
     * @param {AbortSignal} signal
     * @return {Promise<Swrl[]>}
     */
    podcastSearch(query, signal) {
        return getJson('/api/v1/itunes/search?term=' + query + '&media=podcast&entity=podcast', signal)
            .then(data => (data.results || []).map(/**
                 * @param {any} result
                 * @return {Swrl}
                 */
                    function (result) {
                        const swrl = new Swrl(PODCAST, LISTEN, 'ITUNESPODCAST_' + result.collectionId,
                            new Details(result.collectionId,
                                result.trackName || 'No title',
                                getLargeImage(result) || 'img/NoPoster.jpg',
                                undefined,
                                result.artistName,
                                result.releaseDate ? result.releaseDate.substring(0, 4) : undefined,
                                result.genres,
                                [new Link(`https://podcasts.apple.com/gb/podcast/${result.collectionId}`,
                                    'Apple Podcasts', undefined)],
                                undefined,
                                undefined,
                                [],
                                [],
                                undefined,
                                [],
                                [],
                                undefined,
                                undefined,
                                undefined,
                                undefined,
                                [],
                                [],
                                [],
                                [],
                                undefined,
                                undefined,
                                undefined),
                            undefined);
                        // how many episodes, the latest one, explicit or not
                        swrl.details.music = applePodcastMusic(result);
                        return swrl;
                    }));
    }
}

/**
     * @param {{ artworkUrl100?: string; }} result
     */
const getLargeImage = (result) => {
    const smallerImage = result.artworkUrl100;
    return smallerImage ? smallerImage.replace('100x100', '600x600') : undefined;
}