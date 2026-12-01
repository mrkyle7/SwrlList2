import { MAX_LABELS_PER_SWRL, addLabel, cleanLabel, hasLabel, sortLabels } from './labels';

/**
 * The sheet that follows "Add to list" in search (components/addDetailsSheet.js):
 * what to save and what to say. Pure; tested in test/addDetails.test.js.
 */

/**
 * The labels to keep on the swrl: the ones picked, plus anything typed in the
 * box but not added yet, at most MAX_LABELS_PER_SWRL.
 *
 * @param {string[]} picked
 * @param {string} typed
 * @return {string[]}
 */
export function labelsToSave(picked, typed) {
    let labels = sortLabels(picked.slice(0, MAX_LABELS_PER_SWRL));
    const extra = cleanLabel(typed);
    if (extra && !hasLabel(labels, extra)) labels = addLabel(labels, extra) || labels;
    return labels;
}

/**
 * Whether saving changes anything.
 *
 * @param {string[]} before the swrl's labels when the sheet opened
 * @param {string[]} after
 * @param {string} note
 * @return {boolean}
 */
export function anythingToSave(before, after, note) {
    const same = before.length === after.length && after.every(label => hasLabel(before, label));
    return !same || note.trim() !== '';
}

/**
 * The toast after saving: "Saved your note and 2 labels for Past Lives".
 *
 * @param {string} title
 * @param {boolean} noted
 * @param {number} labelCount labels now on the swrl
 * @return {string}
 */
export function savedMessage(title, noted, labelCount) {
    const labels = labelCount === 1 ? '1 label' : `${labelCount} labels`;
    const what = noted && labelCount > 0 ? `your note and ${labels}`
        : noted ? 'your note' : labelCount > 0 ? labels : 'your labels';
    return `Saved ${what} for ${title}`;
}
