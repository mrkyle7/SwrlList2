import { Categories, EAT, GO, READ, LISTEN } from '../constants/Category';
import { LINK, RESTAURANT, SHOW } from '../constants/Type';
import { categoryFromId } from '../constants/Category';
import { Swrl } from '../model/swrl';
import { recogniseLink } from '../model/share';
import { guessLink, linkDetails, linkSwrlID, mainTitle, unreadPage } from '../model/linkPage';
import { placesFromSearch, PLACE_ID_PREFIX } from '../model/restaurant';
import { showsFromSearch, SHOW_ID_PREFIX } from '../model/show';
import { GO_MIN_LETTERS } from './goSearch';
import { resolveSharedLink } from './sharedLink';
import { getJson } from './settle';

/**
 * Finding out what a link is, for the app (views/addFromLink.js) and for the
 * MCP tools (src/mcp/swrlLib.js): never the DOM here. The guessing itself is
 * pure, in model/linkPage.js.
 */

/**
 * A link to something a source of ours knows by id (IMDb, Apple Music, an
 * Amazon book, ...): that very swrl, or a category to search.
 *
 * @param {string} url
 * @param {AbortSignal} [signal]
 * @return {Promise<import('./sharedLink').SharedLinkTarget | undefined>} undefined when we do not know the site, or it did not answer
 */
export async function knownLink(url, signal) {
    const link = recogniseLink(url);
    if (!link) return undefined;
    try {
        return await resolveSharedLink(link, signal);
    } catch (error) {
        if (signal && signal.aborted) throw error;
        console.error('Could not open a known link; reading its page instead');
        console.error(error);
        return undefined;
    }
}

/**
 * Reads a page and guesses what it is about. Never fails: a page that cannot
 * be read (some shops and streaming sites refuse) leaves its address and
 * whatever the sharing app said.
 *
 * @param {string} url
 * @param {string} [sharedWords]
 * @param {AbortSignal} [signal]
 * @return {Promise<import('../model/linkPage').LinkGuess>}
 */
export async function readLink(url, sharedWords, signal) {
    /** @type {import('../model/linkPage').PageFacts} */
    let page;
    try {
        page = await getJson(`/api/v1/link?url=${encodeURIComponent(url)}`, signal);
        if (!page || typeof page.url !== 'string') throw new Error('Nothing in the answer');
    } catch (error) {
        if (signal && signal.aborted) throw error;
        console.error(error);
        page = unreadPage(url);
    }
    return guessLink(page, sharedWords);
}

/**
 * The page itself as a swrl, in a category and with a title.
 *
 * @param {import('../model/linkPage').LinkGuess} guess
 * @param {number} categoryID
 * @param {string} title
 * @return {Swrl}
 */
export function linkSwrl(guess, categoryID, title) {
    return new Swrl(LINK, categoryFromId(categoryID), linkSwrlID(guess.url, categoryID, title), linkDetails(guess, categoryID, title));
}

/**
 * What our sources have by that title in that category, to save theirs (more
 * details, and what friends have) instead of the bare page.
 *
 * @param {import('../model/linkPage').LinkGuess} guess
 * @param {number} categoryID
 * @param {string} title
 * @param {Object<string, string>} [where] Eat and Go: where to look when the page names no town ({place} or {near})
 * @param {AbortSignal} [signal]
 * @return {Promise<Swrl[]>} never fails: a source that does not answer has none
 */
export async function sourceCandidates(guess, categoryID, title, where, signal) {
    const category = Categories.find(c => c.id === categoryID);
    const query = mainTitle(title);
    if (!category || !query) return [];
    try {
        if (category === EAT || category === GO) {
            const place = guess.town ? { place: guess.town } : where;
            if (!place || (category === GO && query.length < GO_MIN_LETTERS)) return [];
            const params = new URLSearchParams({ q: query, ...place });
            if (category === EAT) {
                return placesFromSearch(await getJson(`/api/v1/eat/search?${params}`, signal))
                    .map(details => new Swrl(RESTAURANT, EAT, PLACE_ID_PREFIX + details.id, details));
            }
            return showsFromSearch(await getJson(`/api/v1/go/search?${params}`, signal))
                .map(details => new Swrl(SHOW, GO, SHOW_ID_PREFIX + details.id, details));
        }
        const words = guess.by && (category === READ || category === LISTEN) ? `${query} ${guess.by}` : query;
        return (await category.search.run(words, signal, 0)).results || [];
    } catch (error) {
        if (!(signal && signal.aborted)) console.error(error);
        return [];
    }
}
