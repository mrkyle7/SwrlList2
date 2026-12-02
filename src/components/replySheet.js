import { swrlUser } from '../firebase/login';
import { getSwrler } from '../firebase/swrler';
import { inboxRecommendationsFor } from '../listeners/recommendations';
import replyToRecommendation from '../actions/replyToRecommendation';
import { cleanReplyText, MAX_REPLY_LENGTH } from '../model/recommendationReply';
import { rememberAsked, repliedMessage, replyPlaceholder, replyPromptTitle, repliesToOffer } from '../model/replyPrompt';
import { hideToasterMessage, showToasterMessage } from './toaster';

/**
 * Right after marking a swrl done that a friend recommended to me: a sheet (a
 * dialog on desktop) asking what I thought, with a box for each person who
 * sent it (up to three). Send replies on the recommendation, the same
 * conversation as Reply in the Swrls inbox and on the swrl's Friends tab.
 * Skip, a tap outside or Esc close it. I am asked once per recommendation.
 *
 * On phones the keyboard does not open by itself, so Skip is one tap.
 */

const sheet = document.getElementById('replySheet');
const backdrop = document.getElementById('replySheetBackdrop');
const title = document.getElementById('replySheetTitle');
const about = document.getElementById('replySheetSwrl');
const list = document.getElementById('replySheetList');
const sendButton = /** @type {HTMLButtonElement} */ (document.getElementById('replySheetSend'));

const ASKED_KEY = 'swrlReplyAsked';

/** @type {{firestore: import('firebase/firestore').Firestore, entries: {recommendation: import('../model/recommendation').Recommendation, name: string, box: HTMLTextAreaElement, row: HTMLElement}[], opener: Element | null} | undefined} */
let open;

/** @return {string[]} recommendations I was already offered a reply to (this device) */
function askedBefore() {
    try {
        const saved = JSON.parse(window.localStorage.getItem(ASKED_KEY) || '[]');
        return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : [];
    } catch (error) {
        return [];
    }
}

/** @param {string[]} ids */
function rememberOffered(ids) {
    try {
        window.localStorage.setItem(ASKED_KEY, JSON.stringify(rememberAsked(askedBefore(), ids)));
    } catch (error) {
        // remembering is only a convenience
    }
}

/**
 * Offers a reply to whoever recommended a swrl I have just marked as done.
 * Does nothing when nobody did, or I was already asked.
 *
 * @param {import('../model/swrl').Swrl} swrl
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {Element | null} [returnTo] where focus goes after
 * @return {Promise<void>}
 */
export async function offerReplyAfterDone(swrl, firestore, returnTo) {
    if (!swrlUser || swrlUser.isAnonymous || open) return;
    const offered = repliesToOffer(inboxRecommendationsFor(swrl.swrlID), askedBefore(), swrlUser.uid);
    if (offered.length === 0) return;
    // asked now, so a second tap or another card does not open it twice
    rememberOffered(offered.map(recommendation => recommendation.id));
    const entries = await Promise.all(offered.map(async recommendation => {
        let name = '';
        try {
            const swrler = await getSwrler(recommendation.from, firestore);
            name = swrler ? swrler.displayName : '';
        } catch (error) {
            console.error(error);
        }
        return { recommendation, name: name || 'Someone' };
    }));
    if (open) return;

    list.replaceChildren();
    const drawn = entries.map(({ recommendation, name }) => {
        const row = document.createElement('div');
        row.className = 'replySheetEntry';
        const who = document.createElement('p');
        who.className = 'replySheetWho';
        const strong = document.createElement('strong');
        strong.textContent = name;
        who.append(strong, ' swrled you this');
        row.appendChild(who);
        if (recommendation.message) {
            const quote = document.createElement('p');
            quote.className = 'quote replySheetQuote';
            quote.textContent = recommendation.message;
            row.appendChild(quote);
        }
        const box = document.createElement('textarea');
        box.className = 'commentInput replySheetBox';
        box.rows = 2;
        box.maxLength = MAX_REPLY_LENGTH;
        box.placeholder = replyPlaceholder(name);
        box.setAttribute('aria-label', replyPlaceholder(name));
        box.addEventListener('input', updateSend);
        row.appendChild(box);
        list.appendChild(row);
        return { recommendation, name, box, row };
    });
    open = { firestore, entries: drawn, opener: returnTo || document.activeElement };
    title.textContent = replyPromptTitle(drawn.map(entry => entry.name));
    about.textContent = `You've done ${swrl.details.title}.`;
    updateSend();
    // "Marked as done" sits where Send is, and the sheet says it anyway
    hideToasterMessage();
    sheet.classList.remove('hidden');
    backdrop.classList.remove('hidden');
    // a mouse and keyboard: start in the first box; a phone: no keyboard until asked for
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) drawn[0].box.focus();
    else sheet.focus();
}

/** Send is there to press only once something is written. */
function updateSend() {
    if (!open) return;
    sendButton.disabled = !open.entries.some(entry => cleanReplyText(entry.box.value));
}

function close() {
    sheet.classList.add('hidden');
    backdrop.classList.add('hidden');
    const opener = open && open.opener;
    open = undefined;
    list.replaceChildren();
    if (opener instanceof HTMLElement && document.body.contains(opener)) opener.focus();
}

sendButton.addEventListener('click', async () => {
    if (!open) return;
    const { firestore, entries } = open;
    const writing = entries.filter(entry => cleanReplyText(entry.box.value));
    if (writing.length === 0) return;
    sendButton.disabled = true;
    const outcomes = await Promise.allSettled(writing.map(entry =>
        replyToRecommendation(entry.recommendation.id, swrlUser.uid, entry.box.value, firestore)));
    const sent = writing.filter((entry, i) => outcomes[i].status === 'fulfilled');
    const failed = writing.filter((entry, i) => outcomes[i].status === 'rejected');
    if (failed.length === 0) {
        close();
        showToasterMessage(repliedMessage(sent.map(entry => entry.name)));
        return;
    }
    // keep the sheet, and what could not be sent, so nothing typed is lost
    failed.forEach(() => console.error('Could not send a reply'));
    sent.forEach(entry => entry.row.remove());
    open.entries = open.entries.filter(entry => !sent.includes(entry));
    updateSend();
    showToasterMessage(`Couldn't send your reply to ${failed.map(entry => entry.name).join(' and ')}. Try again`, { kind: 'warning' });
});
document.getElementById('replySheetSkip').addEventListener('click', close);
backdrop.addEventListener('click', close);
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) close();
});
