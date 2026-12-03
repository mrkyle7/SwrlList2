/**
 * Pure helpers for the faces row at the top of the Friends screen
 * (components/friendsOverview.js). Tested in test/friendsOverview.test.js.
 */
import { tasteLine } from './taste';

/**
 * Every friend, the most taste in common first, then by name. Unlike
 * `bestMatches` (home), friends with nothing in common stay in.
 *
 * @template {{name: string, overlap: {bothLoved: number, bothDone: number, score: number}}} F
 * @param {F[]} friends
 * @return {F[]}
 */
export function friendsInOrder(friends) {
    return [...friends].sort((a, b) =>
        b.overlap.score - a.overlap.score
        || b.overlap.bothLoved - a.overlap.bothLoved
        || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

/**
 * The line under a friend's face: what we have in common, or else how much
 * of their list I can see.
 *
 * @param {{bothLoved: number, bothDone: number}} overlap
 * @param {{deleted?: boolean, later?: boolean, done?: boolean, loved?: boolean}[]} entries their entries I may see
 * @return {string}
 */
export function friendCaption(overlap, entries) {
    const taste = tasteLine(overlap);
    if (taste) return taste;
    const count = entries.filter(entry => !entry.deleted && (entry.later || entry.done || entry.loved)).length;
    if (count === 0) return 'Nothing shared yet';
    return `${count} ${count === 1 ? 'thing' : 'things'} on their list`;
}
