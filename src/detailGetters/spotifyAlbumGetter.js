import { DetailGetter } from "./detailGetter";
import { Details } from "../model/details";
import { spotifyAlbumDetails } from "../model/spotifyMusic";

/** One album from Spotify, through server.js (/api/v1/spotify/album). */
export class SpotifyAlbumGetter extends DetailGetter {
    /**
     * @param {string} id
     * @param {AbortSignal} signal
     * @param {number} searchId
     * @return {Promise<{id: number, details: Details}>}
     */
    async get(id, signal, searchId) {
        try {
            const response = await fetch(`/api/v1/spotify/album?id=${encodeURIComponent(id)}`, { signal });
            if (!response.ok) throw new Error(`Spotify album answered HTTP ${response.status}`);
            const details = spotifyAlbumDetails(await response.json());
            if (!details) throw new Error('Spotify sent no album');
            return { id: searchId, details };
        } catch (err) {
            if (!(signal && signal.aborted)) {
                console.error('Error getting details from Spotify for album ID: ' + id);
                console.error(err);
            }
            throw err;
        }
    }
}
