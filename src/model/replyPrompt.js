/**
 * The popup after marking a swrl as done that was recommended to me
 * (components/replySheet.js): who to offer a reply to, and the words. Pure;
 * tested in test/replyPrompt.test.js.
 *
 * The people who recommended it want to hear what I thought, and "done" is
 * the moment I know. One offer per recommendation: marking it done again,
 * or on another device's reopened app, does not ask twice.
 */

/** At most this many people are offered a reply at once; the popup stays small. */
export const MAX_REPLIES_OFFERED = 3;

/**
 * @typedef {{id: string, from: string, message?: string, created?: Date}} Offerable
 */

/**
 * Whom to offer a reply to: the newest recommendation from each person who
 * sent me this swrl, leaving out any I was already asked about, newest
 * first, at most MAX_REPLIES_OFFERED.
 *
 * @template {Offerable} T
 * @param {T[]} recommendations the ones sent to me for this swrl
 * @param {Iterable<string>} asked ids of recommendations I was already offered a reply to
 * @param {string} myUid
 * @return {T[]}
 */
export function repliesToOffer(recommendations, asked, myUid) {
    const alreadyAsked = new Set(asked);
    const newestFirst = [...recommendations]
        .filter(recommendation => recommendation.from !== myUid)
        .sort((a, b) => (b.created ? b.created.getTime() : 0) - (a.created ? a.created.getTime() : 0));
    const senders = new Set();
    /** @type {T[]} */
    const offer = [];
    newestFirst.forEach(recommendation => {
        // one per person, their newest; if I was asked about that one, I was asked about them
        if (senders.has(recommendation.from)) return;
        senders.add(recommendation.from);
        if (alreadyAsked.has(recommendation.id)) return;
        offer.push(recommendation);
    });
    return offer.slice(0, MAX_REPLIES_OFFERED);
}

/**
 * "Tell Bobby what you thought" / "Tell Bobby and Cara what you thought".
 *
 * @param {string[]} names
 * @return {string}
 */
export function replyPromptTitle(names) {
    const known = names.filter(Boolean);
    const who = known.length === 0 ? 'them'
        : known.length === 1 ? known[0]
            : `${known.slice(0, -1).join(', ')} and ${known[known.length - 1]}`;
    return `Tell ${who} what you thought`;
}

/**
 * The box's placeholder: "Reply to Bobby".
 *
 * @param {string} name
 * @return {string}
 */
export function replyPlaceholder(name) {
    return name ? `Reply to ${name}` : 'Reply';
}

/**
 * The toast after sending: "Replied to Bobby" / "Replied to Bobby and Cara".
 *
 * @param {string[]} names who got one
 * @return {string}
 */
export function repliedMessage(names) {
    const known = names.filter(Boolean);
    if (known.length === 0) return 'Sent your reply';
    return `Replied to ${known.length === 1 ? known[0] : `${known.slice(0, -1).join(', ')} and ${known[known.length - 1]}`}`;
}

/**
 * The ids to remember as asked, keeping the newest `keep` so the stored list
 * cannot grow for ever.
 *
 * @param {string[]} before
 * @param {string[]} added
 * @param {number} [keep]
 * @return {string[]}
 */
export function rememberAsked(before, added, keep = 200) {
    const all = [...before.filter(id => !added.includes(id)), ...added];
    return all.slice(-keep);
}
