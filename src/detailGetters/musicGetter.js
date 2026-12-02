import { DetailGetter } from "./detailGetter";
import { Details } from "../model/details";
import { isSpotifyId } from "../model/musicSource";

/**
 * One getter for an album or podcast whichever source it came from, so a swrl
 * saved from Apple Music keeps working after switching to Spotify and the
 * other way round: the id says where it is from (numbers are Apple's,
 * 22 letters and digits are Spotify's). Never decided by the current choice.
 */
export class MusicDetailGetter extends DetailGetter {
    /**
     * @param {DetailGetter} apple
     * @param {DetailGetter} spotify
     */
    constructor(apple, spotify) {
        super();
        this.apple = apple;
        this.spotify = spotify;
    }

    /**
     * @param {string} id
     * @param {AbortSignal} signal
     * @param {number} searchId
     * @return {Promise<{id: number, details: Details}>}
     */
    get(id, signal, searchId) {
        return (isSpotifyId(String(id)) ? this.spotify : this.apple).get(id, signal, searchId);
    }
}
