/**
 * The app's own logic, for the server: the MCP tools (serverlib/mcp.js) use
 * the same searches, swrl ids, list states, labels, picker and write shapes as
 * the app, so what an assistant adds looks exactly like what a person adds.
 *
 * webpack builds this into dist-server/swrlLib.cjs (target node, CommonJS),
 * with src/mcp/loopbackFetch.js standing in for `fetch`; server.js requires
 * that. Tests import this file directly. Nothing here may touch the DOM.
 */
import { Categories, categoryFromId, EAT, GO } from '../constants/Category';
import { RESTAURANT, SHOW, typeFromId, typeLabel } from '../constants/Type';
import { visibilityFromId } from '../constants/Visibility';
import { Swrl } from '../model/swrl';
import { placesFromSearch, PLACE_ID_PREFIX } from '../model/restaurant';
import { showsFromSearch, SHOW_ID_PREFIX } from '../model/show';
import { GO_MIN_LETTERS } from '../search/goSearch';
import { getJson } from '../search/settle';

export { setApiBase } from './loopbackFetch';
export { pickWeighted, PICKS, SWRLED_WEIGHT } from '../model/taste';
export { inListState, LIST_LATER, LIST_IN_PROGRESS, LIST_DONE } from '../model/listStates';
export { cleanLabel, addLabel, hasLabel, matchesLabels, labelsFromFirestore, MAX_LABELS_PER_SWRL } from '../model/labels';
export { PrivateComment, MAX_PRIVATE_COMMENT_LENGTH } from '../model/privateComment';
export { buildEntryWrite, buildSharedSwrlWrite } from '../model/listEntryWrite';
export { categoryWords } from '../model/categoryWords';
export { Swrl, visibilityFromId, categoryFromId, typeFromId, typeLabel, Categories };

/** A swrl as it is stored: `{type, category, swrlID, details}`. @typedef {{type: number, category: number, swrlID: string, details: Object}} SwrlData */

/** A town or city ("Bristol"), or "lat,lon". */
const NEAR = /^-?\d{1,2}(\.\d+)?,\s*-?\d{1,3}(\.\d+)?$/;

/**
 * Searches one category the way the app does, and gives the results as they
 * would be stored. Eat and Go need somewhere to look: a town or city, or
 * "lat,lon".
 *
 * @param {{categoryId: number, query: string, where?: string}} search
 * @param {AbortSignal} [signal]
 * @return {Promise<{results: SwrlData[], failed: string[]}>} failed: sources that could not be reached, named for people
 */
export async function searchMedia(search, signal) {
    const category = Categories.find(c => c.id === search.categoryId);
    if (!category) throw new Error('Unknown category');
    const query = search.query.trim();
    /** @type {Swrl[]} */
    let results = [];
    /** @type {string[]} */
    let failed = [];
    if (category === EAT || category === GO) {
        const where = (search.where || '').trim();
        if (!where) throw new Error(`Say where to look: a town or city, or "lat,lon"`);
        if (category === GO && query.length < GO_MIN_LETTERS) return { results: [], failed: [] };
        const params = new URLSearchParams({ q: query, ...(NEAR.test(where) ? { near: where.replace(/\s/g, '') } : { place: where }) });
        try {
            if (category === EAT) {
                const answer = await getJson(`/api/v1/eat/search?${params}`, signal);
                results = placesFromSearch(answer).map(details => new Swrl(RESTAURANT, EAT, PLACE_ID_PREFIX + details.id, details));
            } else {
                const answer = await getJson(`/api/v1/go/search?${params}`, signal);
                results = showsFromSearch(answer).map(details => new Swrl(SHOW, GO, SHOW_ID_PREFIX + details.id, details));
            }
        } catch (error) {
            failed = [category === EAT ? 'places to eat' : 'shows'];
        }
    } else {
        const answer = await category.search.run(query, signal, 0);
        results = answer.results || [];
        failed = answer.failed || [];
    }
    return { results: results.map(swrl => swrl.toPartialFireStoreData()), failed };
}

/**
 * The few facts an assistant needs about a swrl.
 *
 * @param {SwrlData} data
 * @return {{swrlID: string, category: string, type: string, title: string, year?: string, by?: string, imageUrl?: string}}
 */
export function describeSwrl(data) {
    const details = /** @type {any} */ (data.details || {});
    const category = categoryFromId(data.category);
    const type = typeFromId(data.type);
    const by = details.author || details.artist || details.director
        || (details.place && details.place.area) || (details.show && details.show.venue) || undefined;
    const image = typeof details.imageUrl === 'string' && /^https:\/\//.test(details.imageUrl) ? details.imageUrl : undefined;
    return {
        swrlID: data.swrlID,
        category: category ? category.displayName : 'Unknown',
        type: type ? type.displayName : 'unknown',
        title: details.title || 'No title',
        ...(details.releaseYear && details.releaseYear !== 'unknown' ? { year: String(details.releaseYear) } : {}),
        ...(by && typeof by === 'string' ? { by } : {}),
        ...(image ? { imageUrl: image } : {})
    };
}
