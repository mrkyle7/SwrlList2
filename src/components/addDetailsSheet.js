import { getAllMyLabels, getLabelsFor } from '../listeners/labels';
import { addLabel, cleanLabel, hasLabel, removeLabel, sortLabels } from '../model/labels';
import { anythingToSave, labelsToSave, savedMessage } from '../model/addDetails';
import { PrivateComment } from '../model/privateComment';
import setSwrlLabels from '../actions/setSwrlLabels';
import addPrivateComment from '../actions/addPrivateComment';
import { rememberNotes } from '../listeners/privateComments';
import { showToasterMessage } from './toaster';

/**
 * Right after "Add to list" on a search result: a sheet (a dialog on desktop)
 * saying it was added, with an optional note and labels, so the reason it is
 * on my list is kept while it is fresh. The swrl is already on my list: Skip,
 * a tap outside or Esc just closes. Save adds the note (one more of my notes,
 * like the Notes tab) and sets the labels picked. Both are private.
 *
 * On phones the keyboard does not open by itself, so Skip is one tap.
 */

const sheet = document.getElementById('addDetailsSheet');
const backdrop = document.getElementById('addDetailsBackdrop');
const title = document.getElementById('addDetailsTitle');
const note = /** @type {HTMLTextAreaElement} */ (document.getElementById('addDetailsNote'));
const chips = document.getElementById('addDetailsLabels');
const labelForm = document.getElementById('addDetailsLabelForm');
const labelInput = /** @type {HTMLInputElement} */ (document.getElementById('addDetailsLabelInput'));

/** @type {{swrl: import('../model/swrl').Swrl, firestore: import('firebase/firestore').Firestore, before: string[], picked: string[], offered: string[], opener: Element | null} | undefined} */
let open;

/**
 * @param {import('../model/swrl').Swrl} swrl just added to my list
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {Element | null} [returnTo] where focus goes after (the card's "On your list" button)
 */
export function openAddDetails(swrl, firestore, returnTo) {
    const before = getLabelsFor(swrl.swrlID);
    open = {
        swrl, firestore, before,
        picked: [...before],
        // my labels to pick from, the swrl's own first time round included
        offered: sortLabels([...getAllMyLabels(), ...before.filter(label => !hasLabel(getAllMyLabels(), label))]),
        opener: returnTo || document.activeElement
    };
    title.textContent = `Added ${swrl.details.title} to your list`;
    note.value = '';
    labelInput.value = '';
    drawChips();
    sheet.classList.remove('hidden');
    backdrop.classList.remove('hidden');
    // a mouse and keyboard: start in the note; a phone: no keyboard until asked for
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) note.focus();
    else sheet.focus();
}

function drawChips() {
    if (!open) return;
    const { offered, picked } = open;
    chips.replaceChildren();
    offered.forEach((label, i) => {
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = 'addDetailsLabel' + i;
        input.checked = hasLabel(picked, label);
        input.addEventListener('change', () => {
            open.picked = input.checked ? (addLabel(open.picked, label) || open.picked) : removeLabel(open.picked, label);
        });
        const text = document.createElement('label');
        text.htmlFor = input.id;
        text.textContent = label;
        chips.append(input, text);
    });
    chips.classList.toggle('hidden', offered.length === 0);
    labelInput.placeholder = offered.length === 0 ? 'Add a label, e.g. Date night' : 'New label';
}

function close() {
    sheet.classList.add('hidden');
    backdrop.classList.add('hidden');
    const opener = open && open.opener;
    open = undefined;
    if (opener instanceof HTMLElement && document.body.contains(opener)) opener.focus();
}

// a new label: added to the choices, picked
labelForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!open) return;
    const label = cleanLabel(labelInput.value);
    labelInput.value = '';
    if (!label) return;
    if (!hasLabel(open.offered, label)) open.offered = sortLabels([...open.offered, label]);
    open.picked = addLabel(open.picked, label) || open.picked;
    drawChips();
    labelInput.focus();
});

document.getElementById('addDetailsSave').addEventListener('click', () => {
    if (!open) return;
    const { swrl, firestore, before, picked } = open;
    const labels = labelsToSave(picked, labelInput.value);
    const text = PrivateComment.clean(note.value) || '';
    close();
    if (!anythingToSave(before, labels, text)) return;
    const labelsChanged = anythingToSave(before, labels, '');
    Promise.all([
        labelsChanged ? setSwrlLabels(swrl.swrlID, labels, firestore) : Promise.resolve(),
        text ? addPrivateComment(swrl, text, firestore) : Promise.resolve()
    ]).catch(error => {
        console.error('Could not save the note or labels');
        console.error(error);
        showToasterMessage(`Couldn't save the note or labels for ${swrl.details.title}`, { kind: 'warning' });
    });
    // the cards show my latest note: this one, straight away
    if (text) rememberNotes(swrl.swrlID, [new PrivateComment('new', text, new Date())]);
    showToasterMessage(savedMessage(swrl.details.title, Boolean(text), labels.length));
});
document.getElementById('addDetailsSkip').addEventListener('click', close);
backdrop.addEventListener('click', close);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) close();
});
