import { getMusicSource } from '../model/musicChoice';
import { APPLE, SPOTIFY, MusicSource } from '../model/musicSource';
import setMusicSource from '../actions/setMusicSource';
import { showToasterMessage } from './toaster';

/**
 * The "Search with  Apple Music | Spotify" row on the Listen search
 * (#musicSource in www/index.html): which source the search uses, and a tap
 * switches it (kept on my profile, so it is also a setting). When Spotify
 * could not answer and Apple Music was searched instead, the note under the
 * chips says so. Search everything has no such row; it uses the same choice.
 */

/**
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {() => void} changed called after the choice changes, to search again
 */
export function initMusicSource(firestore, changed) {
    const control = document.getElementById('musicSource');
    const buttons = /** @type {[MusicSource, HTMLButtonElement][]} */ ([
        [APPLE, /** @type {HTMLButtonElement} */ (document.getElementById('musicSourceApple'))],
        [SPOTIFY, /** @type {HTMLButtonElement} */ (document.getElementById('musicSourceSpotify'))]
    ]);

    buttons.forEach(([source, button]) => button.addEventListener('click', () => {
        if (getMusicSource() === source) return;
        showMusicNote('');
        setMusicSource(source, firestore).catch(error => {
            console.error('Could not save where Listen searches');
            console.error(error);
            showToasterMessage("Couldn't save that choice, but it works for now");
        });
        showMusicSource(true);
        changed();
    }));
    // another tab or the Settings screen may have changed it
    control.addEventListener('focusin', () => showMusicSource(true));
    showMusicSource(true);
    showMusicSource(false);
}

/**
 * Shows the row (only on the Listen search) with the current choice ticked.
 *
 * @param {boolean} visible
 */
export function showMusicSource(visible) {
    const control = document.getElementById('musicSource');
    control.classList.toggle('hidden', !visible);
    const current = getMusicSource();
    [[APPLE, 'musicSourceApple'], [SPOTIFY, 'musicSourceSpotify']].forEach(([source, id]) => {
        document.getElementById(/** @type {string} */ (id)).setAttribute('aria-pressed', String(current === source));
    });
    if (!visible) showMusicNote('');
}

/**
 * The line under the chips ('' clears it); the results make room for it.
 *
 * @param {string} text
 */
export function showMusicNote(text) {
    document.getElementById('musicSourceNote').textContent = text;
    document.body.classList.toggle('musicNoted', text !== '');
}
