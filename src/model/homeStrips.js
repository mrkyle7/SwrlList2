/**
 * Pure helpers for the rows at the foot of the home screen
 * (components/homeStrips.js): what I have started, and the friends whose
 * taste is most like mine. Tested in test/homeStrips.test.js.
 */

/**
 * What I have started and not finished, across every category, the most
 * recently touched first.
 *
 * @template {{inProgress?: boolean, later: boolean, done: boolean, deleted: boolean, updated?: Date}} E
 * @param {E[]} entries my list entries
 * @param {number} limit
 * @return {E[]}
 */
export function inProgressEntries(entries, limit) {
    return entries
        .filter(entry => entry.inProgress === true && entry.later && !entry.done && !entry.deleted)
        .sort((a, b) => time(b.updated) - time(a.updated))
        .slice(0, limit);
}

/**
 * My friends with the most taste in common, best first; friends with
 * nothing in common yet are left out.
 *
 * @template {{uid: string, overlap: {bothLoved: number, bothDone: number, score: number}}} F
 * @param {F[]} friends
 * @param {number} limit
 * @return {F[]}
 */
export function bestMatches(friends, limit) {
    return friends
        .filter(friend => friend.overlap.score > 0)
        .sort((a, b) => b.overlap.score - a.overlap.score || b.overlap.bothLoved - a.overlap.bothLoved)
        .slice(0, limit);
}

/**
 * What Swrl List does, for someone who has not logged in: one card each.
 * `icon` is the path data of a 24px line icon.
 *
 * @type {readonly {title: string, text: string, icon: string}[]}
 */
export const SHOWCASE = Object.freeze([
    {
        title: 'One list for everything',
        text: 'Films, TV, books, albums, podcasts, games, restaurants and shows, all in one place.',
        icon: 'M4 6h16M4 12h16M4 18h10'
    },
    {
        title: 'Swrl it to a friend',
        text: "Loved something? Send it to a friend with a note, and hear what they thought.",
        icon: 'M22 2 11 13M22 2l-7 20-4-9-9-4z'
    },
    {
        title: 'See what friends love',
        text: "Your friends' latest finds, and the ones whose taste is most like yours.",
        icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8'
    },
    {
        title: 'Never wonder what to pick',
        text: 'Pick for me chooses tonight’s film, book or game from your own list.',
        icon: 'M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z'
    }
]);

/** @param {Date | undefined} date */
function time(date) {
    return date ? date.getTime() : 0;
}
