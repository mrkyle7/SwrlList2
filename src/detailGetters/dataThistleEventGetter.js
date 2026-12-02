import { DetailGetter } from './detailGetter';
import { Details } from '../model/details';
import { showDetails } from '../model/show';

/**
 * A show from Data Thistle, by its event id, through server.js
 * (/api/v1/go/event): the full description, every venue with its dates,
 * address and booking link, and the lowest price. Asked for when the swrl's
 * page opens; the page saves what comes back, except the venues (see
 * model/show.js).
 */
export class DataThistleEventGetter extends DetailGetter {
    /**
     * @param {string} id
     * @param {AbortSignal} signal
     * @param {number} searchId
     * @return {Promise<{id: number, details: Details}>}
     */
    async get(id, signal, searchId) {
        const response = await fetch(`/api/v1/go/event?id=${encodeURIComponent(id)}`, { signal });
        if (!response.ok) throw new Error(`Data Thistle lookup of ${id} answered HTTP ${response.status}`);
        const details = showDetails(await response.json());
        if (!details) throw new Error(`Data Thistle has no event ${id}`);
        return { id: searchId, details };
    }
}
