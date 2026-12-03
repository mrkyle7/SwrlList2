import { collection, getDocs } from 'firebase/firestore';
import { UIView } from './UIView';
import { StateController } from './stateController';
import { Collection } from '../constants/Collection';
import { swrlUser } from '../firebase/login';
import { getSwrler } from '../firebase/swrler';
import {
    addFriendsChangeListener, getFriends, getIncomingRequests, getSentRequests, isAccepting, isFriend, isFriendsReady,
    whenFriendsReady
} from '../listeners/friends';
import { MAX_SEARCH_RESULTS, MIN_SEARCH_LENGTH, findSwrlersByName } from '../model/friendRequest';
import { State } from '../model/state';
import { button, label, renderFriendControl } from '../components/friendControl';
import acceptFriendRequest from '../actions/acceptFriendRequest';
import declineFriendRequest from '../actions/declineFriendRequest';
import cancelFriendRequest from '../actions/cancelFriendRequest';
import removeFriend from '../actions/removeFriend';
import { renderFriendsOverview } from '../components/friendsOverview';
import { avatar } from '../components/swrlPageSections';

export class Friends extends UIView {
    /**
     * @param {StateController} stateController
     */
    constructor(stateController) {
        super(stateController, stateController.friendsScreen);
    }

    show() {
        showFriends(this.firestore, this.stateController);
    }

    destroy() {
        destroyFriends();
    }
}

const friendsView = document.getElementById('friendsView');
/** @type {HTMLInputElement} */
// @ts-ignore
const searchInput = document.getElementById('friendSearch');
/** @type {HTMLTemplateElement} */
// @ts-ignore
const rowTemplate = document.getElementById('friendRow');

/** Profiles (swrlers docs) by uid: everyone loaded for the search, plus any fetched singly. */
/** @type {Object<string, any>} */
const profiles = {};
/** @type {any[]} */
let allSwrlers = [];
/** @type {Set<string>} */
const fetching = new Set();
let searchLoadFailed = false;
let unsubscribe;
/** Bumped on every show/destroy so late answers for an old visit are dropped. */
let visit = 0;
/** Bumped on every drawing of the overview, so only the latest one shows. */
let overviewDrawing = 0;
let searchBound = false;

/**
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
function showFriends(firestore, stateController) {
    friendsView.classList.remove('hidden');
    const thisVisit = ++visit;
    searchInput.value = '';
    searchLoadFailed = false;
    if (!searchBound) {
        searchInput.addEventListener('input', () => renderSearch(firestore, stateController));
        document.getElementById('friendSearchForm').addEventListener('submit', e => e.preventDefault());
        searchBound = true;
    }

    const loading = document.getElementById('friendsLoading');
    loading.classList.toggle('hidden', isFriendsReady());
    const render = () => {
        renderAll(firestore, stateController);
        renderOverview(stateController);
    };
    unsubscribe = addFriendsChangeListener(render);
    render();
    whenFriendsReady().then(() => {
        if (visit !== thisVisit) return;
        loading.classList.add('hidden');
        render();
    });

    // Same approach as the recommend screen: load the swrlers once, filter here.
    getDocs(collection(firestore, Collection.SWRLERS))
        .then(querySnapshot => {
            if (visit !== thisVisit) return;
            allSwrlers = [];
            querySnapshot.forEach(docSnapshot => {
                const swrler = docSnapshot.data();
                const profile = { ...swrler, uid: swrler.uid || docSnapshot.id };
                profiles[profile.uid] = profile;
                allSwrlers.push(profile);
            });
            render();
        })
        .catch(error => {
            console.error('Could not load swrlers to search');
            console.error(error);
            searchLoadFailed = true;
            if (visit === thisVisit) render();
        });
}

function destroyFriends() {
    visit++;
    friendsView.classList.add('hidden');
    if (unsubscribe) unsubscribe();
    unsubscribe = undefined;
    ['friendRequestsList', 'friendsList', 'friendSearchResults', 'friendSentList'].forEach(clear);
    const overview = document.getElementById('friendsOverview');
    overview.replaceChildren();
    overview.dataset.shown = '';
    overview.classList.add('hidden');
}

/**
 * Faces and rows of what friends are up to (components/friendsOverview.js).
 *
 * @param {StateController} stateController
 */
function renderOverview(stateController) {
    if (!swrlUser) return;
    const thisVisit = visit;
    const thisDrawing = ++overviewDrawing;
    renderFriendsOverview(document.getElementById('friendsOverview'), stateController,
        () => visit === thisVisit && overviewDrawing === thisDrawing, goToSearch);
}

/** The "Add a friend" tile: the search box, in view and ready to type in. */
function goToSearch() {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('friendAddSection').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    searchInput.focus({ preventScroll: true });
}

/**
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
function renderAll(firestore, stateController) {
    if (!swrlUser) return;
    renderRequests(firestore, stateController);
    renderFriends(firestore, stateController);
    renderSent(firestore, stateController);
    renderSearch(firestore, stateController);
}

/**
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
function renderRequests(firestore, stateController) {
    // an accepted request whose sender is already a friend is just waiting to be deleted
    const requests = getIncomingRequests().filter(request => !isFriend(request.from));
    const list = clear('friendRequestsList');
    document.getElementById('friendRequestsSection').classList.toggle('hidden', requests.length === 0);
    requests.forEach(request => {
        const { row, actions } = makeRow(request.from, firestore, stateController);
        if (request.isAccepted || isAccepting(request.from)) {
            // The accept is completed by a Cloud Function; don't look stuck if it is slow.
            actions.appendChild(label(isAccepting(request.from) ? 'Adding…' : 'Accepted, finishing up…', 'friendLabel'));
        } else {
            actions.appendChild(button('Accept', 'friendButton', () => acceptFriendRequest(request.from, firestore),
                'Could not accept the request'));
            actions.appendChild(button('Decline', 'friendButton friendButtonQuiet', () => declineFriendRequest(request.from, firestore),
                'Could not decline the request'));
        }
        list.appendChild(row);
    });
}

/**
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
function renderFriends(firestore, stateController) {
    const list = clear('friendsList');
    const friends = getFriends()
        .map(friend => ({ uid: friend.uid, name: displayName(friend.uid, firestore, stateController) }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    document.getElementById('friendsEmpty').classList.toggle('hidden', friends.length > 0 || !isFriendsReady());
    document.getElementById('friendsManage').classList.toggle('hidden', friends.length === 0);
    friends.forEach(friend => {
        const { row, actions } = makeRow(friend.uid, firestore, stateController);
        actions.appendChild(button('Remove', 'friendButton friendButtonQuiet', () => removeFriend(friend.uid, firestore),
            'Could not remove the friend', `Remove ${friend.name} from your friends?`));
        list.appendChild(row);
    });
}

/**
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
function renderSent(firestore, stateController) {
    const requests = getSentRequests().filter(request => !isFriend(request.to));
    const list = clear('friendSentList');
    document.getElementById('friendSentSection').classList.toggle('hidden', requests.length === 0);
    requests.forEach(request => {
        const { row, actions } = makeRow(request.to, firestore, stateController);
        if (request.isAccepted) {
            actions.appendChild(label('Accepted, finishing up…', 'friendLabel'));
        } else {
            actions.appendChild(button('Cancel', 'friendButton friendButtonQuiet', () => cancelFriendRequest(request.to, firestore),
                'Could not cancel the request'));
        }
        list.appendChild(row);
    });
}

/**
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
function renderSearch(firestore, stateController) {
    const list = clear('friendSearchResults');
    const hint = document.getElementById('friendSearchHint');
    const text = searchInput.value.trim();
    if (searchLoadFailed) {
        hint.innerText = "Couldn't load people to search. Try again later.";
        return;
    }
    if (text.length < MIN_SEARCH_LENGTH) {
        hint.innerText = `Type at least ${MIN_SEARCH_LENGTH} letters of their name.`;
        return;
    }
    const { matches, total } = findSwrlersByName(allSwrlers, text, swrlUser.uid);
    if (matches.length === 0) {
        hint.innerText = 'Nobody found with that name.';
        return;
    }
    hint.innerText = total > matches.length
        ? `Showing ${MAX_SEARCH_RESULTS} of ${total} people. Type more of the name to narrow it down.`
        : '';
    matches.forEach(swrler => {
        const { row, actions } = makeRow(swrler.uid, firestore, stateController);
        renderFriendControl(actions, swrler.uid, firestore);
        list.appendChild(row);
    });
}

/**
 * A row for one user: photo and name (tap to open their list), plus an empty
 * actions area for the caller.
 *
 * @param {string} uid
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 * @return {{row: HTMLElement, actions: HTMLElement}}
 */
function makeRow(uid, firestore, stateController) {
    /** @type {HTMLElement} */
    // @ts-ignore
    const row = rowTemplate.content.cloneNode(true).querySelector('.friendRow');
    const profile = profiles[uid];
    const name = displayName(uid, firestore, stateController);
    /** @type {HTMLElement} */
    const main = row.querySelector('.friendRowMain');
    main.prepend(avatar(name === '…' ? '' : name, profile && profile.photoURL, 'friendRowAvatar'));
    /** @type {HTMLElement} */
    const nameElement = row.querySelector('.friendRowName');
    nameElement.innerText = name;
    main.setAttribute('aria-label', `${name}: see their list`);
    main.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openSwrler(uid, firestore, stateController);
    });
    return { row, actions: row.querySelector('.friendRowActions') };
}

/**
 * The name to show, from the profiles loaded so far. A missing profile is
 * fetched and the screen rendered again when it arrives.
 *
 * @param {string} uid
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 * @return {string}
 */
function displayName(uid, firestore, stateController) {
    const profile = profiles[uid];
    if (profile) return profile.displayName || 'Mystery Swrler';
    if (!fetching.has(uid)) {
        fetching.add(uid);
        const thisVisit = visit;
        getSwrler(uid, firestore).then(swrler => {
            fetching.delete(uid);
            profiles[uid] = swrler || { uid, displayName: 'Mystery Swrler' };
            if (visit === thisVisit && unsubscribe) renderAll(firestore, stateController);
        });
    }
    return '…';
}

/**
 * Opens a swrler's list, the same way the name links on the full page do.
 *
 * @param {string} uid
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
async function openSwrler(uid, firestore, stateController) {
    const swrler = profiles[uid] || await getSwrler(uid, firestore);
    if (!swrler) return;
    const swrlerList = new State(stateController.swrlerLaterView);
    swrlerList.swrler = swrler;
    stateController.changeState(swrlerList);
}

/**
 * @param {string} id
 * @return {HTMLElement} the emptied element
 */
function clear(id) {
    const element = document.getElementById(id);
    while (element.firstChild) element.removeChild(element.firstChild);
    return element;
}
