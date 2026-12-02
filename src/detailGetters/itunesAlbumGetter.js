import { DetailGetter } from "./detailGetter";
import { Details } from "../model/details";
import { Link } from "../model/link";
import { appleAlbumMusic } from "../model/music";

export class ItunesAlbumGetter extends DetailGetter {

    constructor() {
        super();
    }

    /**
     * @param {string} id
     * @param {AbortSignal} signal
     * @param {number} searchId
     * @return {Promise<{id: number, details: Details}>}
     */
    get(id, signal, searchId) {
        // to be overidden
        return new Promise(async (resolve, reject) => {
            try {
                // the album and all its tracks (Apple lists 50 unless asked for more)
                const url = `/api/v1/itunes/lookup?id=${id}&entity=song&limit=200`;
                const response = await fetch(url, { signal });
                const results = await response.json();
                const result = results.results[0];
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
                    undefined)
                details.music = appleAlbumMusic(result, results.results.slice(1));
                resolve({
                    id: searchId,
                    details: details
                })

            } catch (err) {
                console.error('Error getting details from itunes for ID: ' + id);
                console.error(err);
                reject(err);
            }
        });
    }
}

/**
     * @param {{ artworkUrl100: string; }} result
     */
const getLargeImage = (result) => {
    const smallerImage = result.artworkUrl100;
    return smallerImage.replace('100x100', '600x600');
}