import { DetailGetter } from "./detailGetter";
import { Details } from "../model/details";
import { isSpotifyId } from "../model/musicSource";
import { mergeMusic, musicKey } from "../model/musicMerge";
import { appleAlbumDetails, applePodcastDetails } from "../model/appleMusic";
import { detailsFromSearch, spotifyAlbumDetails, spotifyShowDetails } from "../model/spotifyMusic";
import { getJson } from "../search/settle";

/**
 * One getter for an album or podcast: it asks Apple Music and Spotify for it,
 * side by side, and hands back the best of both (model/musicMerge.js). Which
 * ids to ask for come from the saved details (`music.appleId`, `music.spotifyId`),
 * or, for a swrl saved before the two were joined, from the shape of its id
 * (numbers are Apple's, 22 letters and digits are Spotify's). When only one
 * service is known, the other is found by the title and artist (best effort:
 * the page shows what it has if that fails) and remembered with the swrl.
 */
export class MusicDetailGetter extends DetailGetter {
    /**
     * @param {'album' | 'podcast'} kind
     * @param {DetailGetter} apple
     * @param {DetailGetter} spotify
     */
    constructor(kind, apple, spotify) {
        super();
        this.kind = kind;
        this.apple = apple;
        this.spotify = spotify;
    }

    /**
     * @param {string} id
     * @param {AbortSignal} signal
     * @param {number} searchId
     * @param {Details} [known] what is saved for it, which says each service's id
     * @return {Promise<{id: number, details: Details}>}
     */
    async get(id, signal, searchId, known) {
        const ids = knownIds(id, known);
        const [a, s] = await Promise.allSettled([
            ids.apple ? this.apple.get(ids.apple, signal, searchId) : undefined,
            ids.spotify ? this.spotify.get(ids.spotify, signal, searchId) : undefined
        ]);
        let apple = a.status === 'fulfilled' && a.value ? a.value.details : undefined;
        let spotify = s.status === 'fulfilled' && s.value ? s.value.details : undefined;
        if (!apple && !spotify) throw (a.status === 'rejected' ? a.reason : s.status === 'rejected' ? s.reason : new Error('No such ' + this.kind));
        if (signal && signal.aborted) throw new Error('aborted');
        // the other service, found by title and artist; only when its id was never known
        if (!ids.apple && spotify) apple = await this.findApple(spotify, signal).catch(() => undefined);
        if (!ids.spotify && apple) spotify = await this.findSpotify(apple, signal).catch(() => undefined);
        const merged = mergeMusic(this.kind, { apple, spotify });
        keepSaved(merged, known);
        return { id: searchId, details: merged };
    }

    /**
     * The Spotify album or show with the same title and artist, in full.
     *
     * @param {Details} like
     * @param {AbortSignal} signal
     * @return {Promise<Details | undefined>}
     */
    async findSpotify(like, signal) {
        const album = this.kind === 'album';
        const answer = await getJson(`/api/v1/spotify/search?q=${encodeURIComponent(searchText(like))}&type=${album ? 'album' : 'show'}`, signal);
        const found = detailsFromSearch(answer, album ? spotifyAlbumDetails : spotifyShowDetails)
            .find(details => sameThing(this.kind, details, like));
        if (!found) return undefined;
        // the full record has the tracks; the search result will do if that fails
        return (await this.spotify.get(found.id, signal, 0).catch(() => ({ details: found }))).details;
    }

    /**
     * The Apple Music album or podcast with the same title and artist, in full.
     *
     * @param {Details} like
     * @param {AbortSignal} signal
     * @return {Promise<Details | undefined>}
     */
    async findApple(like, signal) {
        const album = this.kind === 'album';
        const media = album ? 'media=music&entity=album' : 'media=podcast&entity=podcast';
        const answer = await getJson(`/api/v1/itunes/search?term=${encodeURIComponent(searchText(like))}&${media}`, signal);
        const found = (answer.results || [])
            .map(/** @param {any} result */ result => (album ? appleAlbumDetails : applePodcastDetails)(result))
            .find(/** @param {Details | undefined} details */ details => details && sameThing(this.kind, details, like));
        if (!found) return undefined;
        return (await this.apple.get(found.id, signal, 0).catch(() => ({ details: found }))).details;
    }
}

/**
 * Each service's id for what is being asked for.
 *
 * @param {any} id the id the swrl page has (Apple's, Spotify's, or either)
 * @param {Details} [known]
 * @return {{apple?: string, spotify?: string}}
 */
export function knownIds(id, known) {
    const music = (known && known.music) || {};
    const ids = { apple: music.appleId, spotify: music.spotifyId };
    if (!ids.apple && !ids.spotify && id !== undefined && id !== null && id !== '') {
        if (isSpotifyId(String(id))) ids.spotify = String(id);
        else ids.apple = String(id);
    }
    return ids;
}

/**
 * @param {Details} details
 * @return {string} what to search for to find it again on the other service
 */
function searchText(details) {
    return [details.title, details.artist || details.author].filter(Boolean).join(' ');
}

/**
 * @param {'album' | 'podcast'} kind
 * @param {Details} a
 * @param {Details} b
 * @return {boolean}
 */
function sameThing(kind, a, b) {
    const key = musicKey(kind, a);
    return key !== '' && key === musicKey(kind, b);
}

/**
 * When a service did not answer this time, what was saved of it (its link and
 * id) stays, so a page that loads while Spotify is down does not forget it.
 *
 * @param {Details} merged
 * @param {Details} [known]
 */
function keepSaved(merged, known) {
    if (!known) return;
    const have = new Set(merged.links.map(link => link.url));
    (known.links || []).forEach(link => {
        if (link && link.url && !have.has(link.url)) merged.links.push(link);
    });
    const saved = known.music || {};
    if (saved.appleId && !merged.music.appleId) merged.music.appleId = saved.appleId;
    if (saved.spotifyId && !merged.music.spotifyId) merged.music.spotifyId = saved.spotifyId;
}
