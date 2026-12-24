import { DetailGetter } from './detailGetter';

/**
 * Something added from a web page has no source to ask again: what was saved
 * is what the person checked when they added it. The swrl page does not call
 * this (views/swrlFullPage.js, updateDetails); it answers with what is known.
 */
export class LinkPageGetter extends DetailGetter {
    /**
     * @param {string} id
     * @param {AbortSignal} signal
     * @param {number} searchId
     * @param {import('../model/details').Details} [known]
     * @return {Promise<{id: number, details: import('../model/details').Details}>}
     */
    get(id, signal, searchId, known) {
        return known ? Promise.resolve({ id: searchId, details: known }) : Promise.reject(new Error('Nothing more is known about a page'));
    }
}
