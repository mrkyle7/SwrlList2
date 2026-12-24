import { categoryFromId } from '../constants/Category';

/**
 * What "Add from a link" says about its guesses. Pure; tested in
 * test/linkPage.test.js.
 */

/**
 * @param {import('./linkPage').LinkGuess} guess
 * @param {number | undefined} categoryID the category picked now
 * @param {boolean} picked by the person
 * @return {string}
 */
export function linkHint(guess, categoryID, picked) {
    if (!categoryID) return 'Pick where it belongs on your lists.';
    if (picked) return '';
    const name = categoryFromId(categoryID).displayName;
    if (guess.confidence === 'unsure' || guess.categoryID !== categoryID) return `Our best guess is ${name}. Change it if that's wrong.`;
    return `This looks like ${name}. Change it if that's wrong.`;
}

/**
 * @param {{match: 'same' | 'maybe', mine: boolean}[]} matches best first
 * @return {string}
 */
export function linkHeading(matches) {
    if (matches.some(item => item.match === 'same' && item.mine)) return 'You already have this';
    if (matches.some(item => item.match === 'same')) return 'We already know this one';
    return matches.length === 1 ? 'Is it this?' : 'Is it one of these?';
}
