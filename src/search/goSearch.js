import { Search } from './search';
import { Swrl } from '../model/swrl';
import { SHOW } from '../constants/Type';
import { GO } from '../constants/Category';
import { showsFromSearch, SHOW_ID_PREFIX } from '../model/show';
import { eatSearchScope } from '../components/eatWhere';
import { getJson } from './settle';

/** Searches start at this many letters: the free plan allows 1,000 requests a month. */
export const GO_MIN_LETTERS = 3;

/**
 * Theatre and shows from Data Thistle, through server.js (/api/v1/go/search):
 * by title, or by a kind of show ("musical", "comedy"), in a town or near me
 * (the same choice as Eat, components/eatWhere.js), for the next twelve months.
 */
export class GoSearch extends Search {
    /**
     * @param {string} query
     * @param {AbortSignal} signal
     * @param {number} id
     * @return {Promise<{id: number, results: Swrl[], failed?: string[]}>}
     */
    async run(query, signal, id) {
        if (query.trim().length < GO_MIN_LETTERS) return { id, results: [] };
        try {
            const scope = await eatSearchScope();
            const params = new URLSearchParams({ q: query.trim(), ...scope.params });
            const answer = await getJson(`/api/v1/go/search?${params}`, signal);
            return { id, results: showsFromSearch(answer).map(details => new Swrl(SHOW, GO, SHOW_ID_PREFIX + details.id, details)) };
        } catch (error) {
            if (signal && signal.aborted) return { id, results: [] };
            console.error(error);
            return { id, results: [], failed: ['shows'] };
        }
    }
}
