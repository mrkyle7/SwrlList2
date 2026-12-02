import { doc, setDoc, arrayUnion, arrayRemove } from 'firebase/firestore';
import { markWholeArtwork } from './artwork';
import { getDocFast } from '../firebase/cacheFirst';
import { INBOX, SENT } from '../constants/View';
import { swrlUser } from '../firebase/login';
import { addStats } from './stats';
import { addLoveButton, addAddButton, addRecommendButton, addDoneButton, addProgressBadge } from './buttons';
import { Collection } from '../constants/Collection';
import { markRecommendationAsRead } from '../actions/markRecommendationAsRead';
import { showToasterMessage } from './toaster';
import { Constant } from '../constants/Constant';
import { Recommendation } from '../model/recommendation';
import { StateController } from '../views/stateController';
import { getSwrler } from '../firebase/swrler';
import { State } from '../model/state';
import { Swrl } from '../model/swrl';
import { swrlKind } from '../constants/Type';
import { whenListEntriesReady } from '../listeners/listEntries';
import { addReplies } from './recommendationReplies';
import { hasUnreadReply } from '../listeners/recommendations';
import { addDetailedParts, showNote } from './swrl';
import { makeKeyboardClickable } from './keyboard';
import { cardMeta } from '../model/listView';
import { nameList } from '../model/activity';

/**
 * 
 * @param {StateController} stateController
 * @param {Constant} view 
 * @param {Recommendation} recommendation 
 * @param {import('firebase/firestore').Firestore} firestore 
 * @param {HTMLElement} container 
 * @return {Promise<DocumentFragment | undefined>} undefined for one I dismissed
 */
export const renderRecommendation = async (stateController, view, recommendation, firestore, container) => {
    if (recommendation.dismissed && recommendation.dismissed.indexOf(swrlUser.uid) !== -1 && !hasUnreadReply(recommendation.id)) {
        return undefined;
    }
    if (!recommendation.swrl) {
        const swrlDoc = await getDocFast(doc(firestore, Collection.SWRLS, recommendation.swrlID));
        recommendation.swrl = Swrl.fromFirestore(swrlDoc.data());
    }
    const swrl = recommendation.swrl;

    // the same card as every list (the #swrl template and its styles), plus
    // who sent it and what they said, and a footer with the inbox's actions
    /** @type {HTMLTemplateElement} */
    // @ts-ignore
    const swrlTemplate = document.getElementById('swrl');
    /** @type {DocumentFragment} */
    // @ts-ignore
    const fragment = swrlTemplate.content.cloneNode(true);
    const card = /** @type {HTMLElement} */ (fragment.querySelector('.swrl'));
    card.classList.add('recommendationCard');
    const $ = (/** @type {string} */ selector) => /** @type {HTMLElement} */ (card.querySelector(selector));

    const image = /** @type {HTMLImageElement} */ ($('.swrlImage'));
    markWholeArtwork(card, swrl);
    image.src = swrl.details.imageUrl;
    image.addEventListener('error', () => { image.src = 'img/NoPoster.jpg'; }, { once: true });
    $('.swrlTitle').textContent = swrl.details.title;
    $('.swrlMeta').textContent = cardMeta(swrlKind(swrl.type, swrl.details), swrl.details);
    $('.swrlType').textContent = swrlKind(swrl.type, swrl.details);
    addDetailedParts(card, swrl);
    showNote(card, swrl, firestore);

    // "New" while unread, in the same pill as "Watching"
    const unreadPill = document.createElement('p');
    // not .swrlProgress: that class belongs to the "Watching" pill, whose words would overwrite "New"
    unreadPill.className = 'recommendationNew hidden';
    unreadPill.textContent = 'New';
    $('.swrlMeta').after(unreadPill);

    /** @type {HTMLTemplateElement} */
    // @ts-ignore
    const swrlButtonsTemplate = document.getElementById('swrlButtons');
    $('.swrlButtons').appendChild(swrlButtonsTemplate.content.cloneNode(true));

    // my own entries must have loaded, or the buttons would all say "not on my list"
    await whenListEntriesReady();
    addStats(card, swrl);
    addLoveButton(view, swrl, card, firestore, recommendation);
    addAddButton(view, card, swrl, firestore, null, recommendation);
    addRecommendButton(card, swrl, stateController);
    addDoneButton(card, swrl, firestore, null, view);
    addProgressBadge(card, swrl);

    const openSwrl = () => {
        const swrlFullPage = new State(stateController.swrlView);
        swrlFullPage.swrl = swrl;
        swrlFullPage.selectedCategory = stateController.currentState.selectedCategory;
        stateController.changeState(swrlFullPage);
    };
    makeKeyboardClickable(card, 'link');
    card.setAttribute('aria-label', swrl.details.title);
    card.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        openSwrl();
    });

    // the card's quick buttons (love, swrl to a friend, done, add) stay wired but hidden: the
    // inbox is about the recommendation, so it has one main action (below) and the rest are on the swrl's page
    $('.swrlButtons').classList.add('recommendationQuick');
    // the sender's own words are the point of the card: shown in full, not as one cut-off line
    $('.swrlReason').classList.add('hidden');
    const body = document.createElement('div');
    body.className = 'recommendationBody';
    const head = document.createElement('div');
    head.className = 'recommendationHead';
    const whenText = recommendation.created
        ? recommendation.created.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    const words = (recommendation.message || '').trim();
    /** @param {string} who */
    const headline = (who) => {
        const name = document.createElement('span');
        name.className = 'recommendationWho';
        name.textContent = who;
        head.appendChild(name);
        if (whenText) {
            const when = document.createElement('span');
            when.className = 'recommendationDate';
            when.textContent = whenText;
            head.appendChild(when);
        }
    };
    if (view === INBOX) {
        if (!recommendation.fromSwrler) recommendation.fromSwrler = await getSwrler(recommendation.from, firestore);
        const sender = recommendation.fromSwrler;
        if (sender) {
            // face and name are one 44px button: see their list
            const from = document.createElement('button');
            from.type = 'button';
            from.className = 'recommendationFrom';
            from.title = `See ${sender.displayName}'s list`;
            const face = document.createElement('img');
            face.className = 'recommendationFace';
            face.alt = '';
            face.src = sender.photoURL || 'img/emoji_people-24px.svg';
            face.addEventListener('error', () => { face.src = 'img/emoji_people-24px.svg'; }, { once: true });
            from.appendChild(face);
            const name = document.createElement('span');
            name.className = 'recommendationWho';
            name.textContent = sender.displayName;
            from.appendChild(name);
            from.addEventListener('click', (e) => {
                e.stopPropagation();
                e.preventDefault();
                const swrlerList = new State(stateController.swrlerLaterView);
                swrlerList.swrler = sender;
                stateController.changeState(swrlerList);
            });
            head.appendChild(from);
            if (whenText) {
                const when = document.createElement('span');
                when.className = 'recommendationDate';
                when.textContent = whenText;
                head.appendChild(when);
            }
        } else {
            headline('Swrled to you');
        }
    } else if (view === SENT) {
        if (!recommendation.toSwrlers) {
            recommendation.toSwrlers = await Promise.all(recommendation.to.map(async uid => {
                const swrler = await getSwrler(uid, firestore);
                return swrler ? swrler.displayName : undefined;
            }));
        }
        const names = nameList(recommendation.toSwrlers.filter(name => name !== undefined));
        headline(names ? `To ${names}` : 'Sent');
    }
    body.appendChild(head);
    if (words) {
        const message = document.createElement('p');
        message.className = 'recommendationMessage';
        message.textContent = words;
        body.appendChild(message);
    }
    card.appendChild(body);

    // the footer: the one main thing to do, Reply, and More for the rest
    const footer = document.createElement('div');
    footer.className = 'recommendationActions';
    /** @type {HTMLElement} */
    let moreRow;
    /** @type {HTMLButtonElement} */
    let moreButton;
    if (view === INBOX) {
        const action = (/** @type {string} */ className, /** @type {string} */ text) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'recommendationAction ' + className;
            button.textContent = text;
            return button;
        };
        const quick = (/** @type {string} */ selector) => /** @type {HTMLElement} */ ($(selector));
        const isHidden = (/** @type {string} */ selector) => quick(selector).classList.contains('hidden');

        // the main action: add it to my list, then it says so (select it again to take it back)
        const add = action('recommendationAdd', 'Add to your list');
        add.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            if (!isHidden('.swrlAdded')) quick('.swrlAdded').click();
            else if (!isHidden('.swrlDone')) quick('.swrlDone').click();
            else quick('.swrlNotAdded').click();
        });
        // More: read / unread, done, dismiss (a row of its own under the buttons)
        moreRow = document.createElement('div');
        moreRow.className = 'recommendationMore hidden';
        const markRead = action('markRead hidden', 'Mark as read');
        markRead.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            markRecommendationAsRead(card, recommendation, firestore);
            unreadPill.classList.add('hidden');
            showToasterMessage('Marked ' + swrl.details.title + ' as read');
        });
        const markUnread = action('markUnRead hidden', 'Mark as unread');
        markUnread.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            setDoc(doc(firestore, Collection.RECOMMENDATIONS, recommendation.id), {
                read: arrayRemove(swrlUser.uid)
            }, { merge: true });
            card.classList.add('unread');
            unreadPill.classList.remove('hidden');
            $('.markRead').classList.remove('hidden');
            $('.markUnRead').classList.add('hidden');
        });
        const done = action('recommendationDone', 'Mark as done');
        done.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            if (!isHidden('.swrlDone')) quick('.swrlDone').click();
            else {
                quick('.swrlNotDone').click();
                markRecommendationAsRead(card, recommendation, firestore);
                unreadPill.classList.add('hidden');
            }
        });
        const dismiss = action('dismiss', 'Dismiss');
        dismiss.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            const ref = doc(firestore, Collection.RECOMMENDATIONS, recommendation.id);
            setDoc(ref, { dismissed: arrayUnion(swrlUser.uid) }, { merge: true });
            const next = card.nextSibling;
            if (card.parentNode === container) container.removeChild(card);
            showToasterMessage('Dismissed ' + swrl.details.title, {
                action: {
                    label: 'Undo',
                    run: () => {
                        setDoc(ref, { dismissed: arrayRemove(swrlUser.uid) }, { merge: true });
                        if (!card.parentNode && container.isConnected) container.insertBefore(card, next && next.parentNode === container ? next : null);
                    }
                }
            });
        });
        [markRead, markUnread, done, dismiss].forEach(button => moreRow.appendChild(button));

        moreButton = document.createElement('button');
        moreButton.type = 'button';
        moreButton.className = 'recommendationMoreButton';
        moreButton.title = 'More';
        moreButton.setAttribute('aria-label', 'More');
        moreButton.setAttribute('aria-expanded', 'false');
        moreButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
        moreButton.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            const open = moreRow.classList.toggle('hidden') === false;
            moreButton.setAttribute('aria-expanded', String(open));
        });
        // Esc closes More from the button or from inside it, and puts the focus back on the button
        card.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !moreRow.classList.contains('hidden')) {
                e.stopPropagation();
                moreRow.classList.add('hidden');
                moreButton.setAttribute('aria-expanded', 'false');
                moreButton.focus();
            }
        });

        // the words follow whatever the (hidden) quick buttons say, wherever the change came from
        const sync = () => {
            const added = !isHidden('.swrlAdded');
            const finished = !added && !isHidden('.swrlDone');
            add.textContent = added ? 'On your list' : finished ? 'Done' : 'Add to your list';
            add.classList.toggle('isOn', added || finished);
            add.setAttribute('aria-pressed', String(added || finished));
            add.title = added ? 'On your list. Select to remove' : finished ? 'Done. Select to undo' : 'Add to your list';
            done.textContent = isHidden('.swrlDone') ? 'Mark as done' : 'Not done';
        };
        sync();
        new MutationObserver(sync).observe($('.swrlButtons'), { subtree: true, attributes: true, attributeFilter: ['class'] });
        footer.appendChild(add);
    }
    card.appendChild(footer);
    // clicks in the footer (and the replies under it) never open the swrl
    footer.addEventListener('click', e => e.stopPropagation());
    addReplies(card, recommendation, firestore);
    if (view === INBOX) {
        footer.appendChild(moreButton);
        card.appendChild(moreRow);
        moreRow.addEventListener('click', e => e.stopPropagation());
        // a choice made: More closes (captured, since the buttons stop the click themselves)
        moreRow.addEventListener('click', (e) => {
            if (e.target instanceof HTMLElement && e.target.closest('button')) {
                moreRow.classList.add('hidden');
                moreButton.setAttribute('aria-expanded', 'false');
            }
        }, true);
    }
    const replies = card.querySelector('.recommendationReplies');
    if (replies) replies.addEventListener('click', e => e.stopPropagation());
    showRead(view, recommendation, card);
    unreadPill.classList.toggle('hidden', !card.classList.contains('unread'));
    return fragment;
}

/**
 * 
 * @param {Constant} view 
 * @param {Recommendation} recommendation 
 * @param {HTMLElement} recommendationDiv 
 */
const showRead = (view, recommendation, recommendationDiv) => {
    if (view === SENT) {
        recommendationDiv.classList.remove('unread');
    } else if (recommendation.read && recommendation.read.indexOf(swrlUser.uid) !== -1) {
        recommendationDiv.classList.remove('unread');

        recommendationDiv.querySelector('.markRead').classList.add('hidden');
        recommendationDiv.querySelector('.markUnRead').classList.remove('hidden');
    } else {
        recommendationDiv.classList.add('unread');
        recommendationDiv.querySelector('.markRead').classList.remove('hidden');
        recommendationDiv.querySelector('.markUnRead').classList.add('hidden');
    }
}