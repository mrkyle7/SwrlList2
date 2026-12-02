import { DetailGetter } from "./detailGetter";
import { Details } from "../model/details";
import { spotifyShowDetails } from "../model/spotifyMusic";

/** One podcast (a Spotify "show"), through server.js (/api/v1/spotify/show). */
export class SpotifyShowGetter extends DetailGetter {
    /**
     * @param {string} id
     * @param {AbortSignal} signal
     * @param {number} searchId
     * @return {Promise<{id: number, details: Details}>}
     */
    async get(id, signal, searchId) {
        try {
            const response = await fetch(`/api/v1/spotify/show?id=${encodeURIComponent(id)}`, { signal });
            if (!response.ok) throw new Error(`Spotify show answered HTTP ${response.status}`);
            const details = spotifyShowDetails(await response.json());
            if (!details) throw new Error('Spotify sent no show');
            return { id: searchId, details };
        } catch (err) {
            if (!(signal && signal.aborted)) {
                console.error('Error getting details from Spotify for show ID: ' + id);
                console.error(err);
            }
            throw err;
        }
    }
}
