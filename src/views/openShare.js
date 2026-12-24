import { doc } from 'firebase/firestore';
import { getDocFast } from '../firebase/cacheFirst';
import { Collection } from '../constants/Collection';
import { ALL, PLAY } from '../constants/Category';
import { State } from '../model/state';
import { Swrl } from '../model/swrl';
import { parseShare } from '../model/share';
import { knownLink } from '../search/linkLookup';
import { showToasterMessage } from '../components/toaster';
import { StateController } from './stateController';

/** @type {AbortController | undefined} */
let opening;

/**
 * Opens what another app shared (the manifest's share_target), or a link
 * pasted into any search box:
 *
 * - a link one of our sources knows by id (IMDb, TMDB, Amazon books, Apple
 *   Music, Spotify, BoardGameGeek, ...): that swrl's page, ready to add;
 * - one whose address has the title in it (Goodreads, Letterboxd): a search of
 *   that category for it;
 * - any other link: "Add from a link" (views/addFromLink.js), which reads the
 *   page, guesses what it is and looks for the same thing here already;
 * - no link: a search of every source for the words.
 *
 * @param {{title?: string | null, text?: string | null, url?: string | null}} shared
 * @param {StateController} stateController
 * @param {import('../constants/Category').Category} [from] the category it was pasted into, a hint of what it is
 */
export async function openShare(shared, stateController, from) {
    const { link, query, url } = parseShare(shared);
    const loading = document.getElementById('loadingView');
    if (opening) opening.abort();
    const { signal } = opening = new AbortController();
    const startedOn = stateController.currentState;
    /** @param {State} state */
    const open = (state) => {
        loading.classList.add('hidden');
        // gone somewhere else while it was being looked up: stay there
        if (signal.aborted || stateController.currentState !== startedOn) return;
        stateController.changeState(state);
    };
    /** @param {import('../constants/Category').Category} category @param {string} words */
    const search = (category, words) => {
        const state = new State(stateController.searchView);
        state.selectedCategory = category;
        state.searchTerms = words;
        open(state);
    };

    if (!url) {
        if (!query) showToasterMessage("Couldn't find anything to search for in what was shared");
        return search(ALL, query);
    }
    if (link) {
        loading.classList.remove('hidden');
        try {
            const target = await knownLink(url, signal);
            // games cannot be searched for now (BGG_PAUSED), so theirs are read as pages
            if (target && target.search && target.search.category !== PLAY) {
                return search(target.search.category, target.search.query);
            }
            if (target && target.swrl) {
                // The stored doc, when someone already has it, carries the counts.
                const saved = await getDocFast(doc(stateController.firestore, Collection.SWRLS, target.swrl.swrlID)).catch(() => undefined);
                const state = new State(stateController.swrlView);
                state.swrl = saved && saved.exists() ? Swrl.fromFirestore(saved.data()) : target.swrl;
                state.selectedCategory = state.swrl.category;
                return open(state);
            }
        } catch (error) {
            if (signal.aborted) return loading.classList.add('hidden');
            console.error(error);
        }
    }
    const state = new State(stateController.linkView);
    state.link = { url, words: query, categoryID: from && from !== ALL ? from.id : undefined };
    open(state);
}
