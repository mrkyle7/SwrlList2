import { DetailGetter } from "./detailGetter";
import { Details } from "../model/details";
import { Link } from "../model/link";
import { applePodcastMusic } from "../model/music";

export class ItunesPodcastGetter extends DetailGetter {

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
                const url = `/api/v1/itunes/lookup?id=${id}&entity=podcast`;
                // its latest episodes too, side by side; the page does without them if they fail
                const [response, episodes] = await Promise.all([
                    fetch(url, { signal }),
                    fetch(`/api/v1/itunes/lookup?id=${id}&entity=podcastEpisode&limit=10`, { signal })
                        .then(answer => answer.ok ? answer.json() : { results: [] })
                        .catch(() => ({ results: [] }))
                ]);
                const results = await response.json();
                const result = results.results[0];
                const details = new Details(result.collectionId,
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
                    undefined)
                details.music = applePodcastMusic(result, episodes.results || []);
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