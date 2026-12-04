import { Details } from "../model/details";

export class DetailGetter {
    constructor() { }

    /**
     * @param {string} id
     * @param {AbortSignal} signal
     * @param {number} searchId
     * @param {Details} [known] what is already saved for it, when the page has it
     * @return {Promise<{id: number, details: Details}>}
     */
    get(id, signal, searchId, known) {
        // to be overidden
        return new Promise((resolve, reject) => reject('not overidden'));
    }
}