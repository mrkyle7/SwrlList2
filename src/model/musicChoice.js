import { DEFAULT_MUSIC_SOURCE, MusicSource, musicSourceFromId } from './musicSource';

/**
 * Which source Listen searches right now (model/musicSource.js). Kept here,
 * with no dependencies, so the search can read it without pulling in
 * Firestore. The listeners (listeners/listEntries.js) set it from my profile
 * (`musicSource`) and the action (actions/setMusicSource.js) when I switch;
 * this device remembers the last one so the first search after starting, and a
 * signed-out visitor's, is the same.
 */

const STORE_KEY = 'swrlMusicSource';

/** @return {string | null} */
function readDevice() {
    try {
        return window.localStorage.getItem(STORE_KEY);
    } catch (error) {
        return null; // no storage (or no window): the default
    }
}

/** @type {MusicSource} */
let chosen = musicSourceFromId(readDevice());

/** @return {MusicSource} */
export function getMusicSource() {
    return chosen;
}

/**
 * @param {MusicSource} source
 * @return {boolean} whether it changed
 */
export function chooseMusicSource(source) {
    const changed = source !== chosen;
    chosen = source;
    try {
        window.localStorage.setItem(STORE_KEY, source.id);
    } catch (error) {
        // remembering is only a convenience
    }
    return changed;
}

export { DEFAULT_MUSIC_SOURCE };
