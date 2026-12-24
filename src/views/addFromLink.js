import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { UIView } from './UIView';
import { StateController } from './stateController';
import { Collection } from '../constants/Collection';
import { Categories } from '../constants/Category';
import { SEARCH } from '../constants/View';
import { State } from '../model/state';
import { Swrl } from '../model/swrl';
import { linkMatches, mainTitle, pageKey } from '../model/linkPage';
import { normaliseTitle } from '../model/listMatches';
import { linkHeading, linkHint } from '../model/linkWords';
import { linkSwrl, readLink, sourceCandidates } from '../search/linkLookup';
import { eatSearchScope } from '../components/eatWhere';
import { openAddDetails } from '../components/addDetailsSheet';
import { renderSwrl } from '../components/swrl';
import { showToasterMessage } from '../components/toaster';
import showRequireLoginScreen from '../components/requireLoginScreen';
import addSwrlToList from '../actions/addSwrlToList';
import { swrlUser } from '../firebase/login';
import { getAllListEntries, whenListEntriesReady } from '../listeners/listEntries';

/**
 * "Add from a link" (/share?url=...): any web page, pasted into a search box or
 * shared from another app. It reads the page, guesses its title and category
 * (model/linkPage.js), and shows what we already have that may be the same
 * thing, so nothing is added twice. Everything guessed can be changed before
 * it is added.
 */
export class AddFromLink extends UIView {
    /**
     * @param {StateController} stateController
     */
    constructor(stateController) {
        super(stateController, stateController.linkScreen);
    }

    show() {
        showLink(this.stateController);
    }

    destroy() {
        leave();
    }
}

/** @param {string} id */
const byId = (id) => /** @type {any} */ (document.getElementById(id));

/** @type {AbortController | undefined} aborted when the screen goes */
let visit;
/** @type {AbortController | undefined} aborted when the title or category changes */
let matching;
/** @type {StateController} */
let controller;
/** @type {import('../model/linkPage').LinkGuess | undefined} */
let guess;
/** The category picked, by the guess or by hand. @type {number | undefined} */
let categoryID;
/** Whether the person picked the category themselves. */
let picked = false;
/** Whether this very page, with this title and category, is on my list. */
let added = false;
let bound = false;

/** @param {StateController} stateController */
function showLink(stateController) {
    controller = stateController;
    byId('linkView').classList.remove('hidden');
    if (!bound) bind();
    bound = true;
    visit = new AbortController();
    const { signal } = visit;
    const { url, words, categoryID: hint, choice } = stateController.currentState.link;
    guess = undefined;
    byId('linkForm').classList.add('hidden');
    clearMatches();
    byId('linkStatus').textContent = 'Reading the page…';
    byId('linkStatus').classList.remove('hidden');
    readLink(url, words, signal).then(found => {
        if (signal.aborted) return;
        guess = found;
        // back on this screen: keep what was chosen before
        picked = Boolean(choice && choice.picked);
        categoryID = choice ? choice.categoryID : guess.confidence === 'unsure' && hint ? hint : guess.categoryID;
        byId('linkTitle').value = choice ? choice.title : guess.title;
        render();
        refreshMatches();
    }).catch(error => {
        if (!signal.aborted) console.error(error);
    });
}

function leave() {
    if (guess && controller.currentState.link) {
        controller.currentState.link.choice = { categoryID, title: title(), picked };
    }
    if (visit) visit.abort();
    if (matching) matching.abort();
    byId('linkView').classList.add('hidden');
    clearMatches();
}

/** @return {string} */
const title = () => byId('linkTitle').value.trim();

function render() {
    byId('linkStatus').classList.add('hidden');
    byId('linkForm').classList.remove('hidden');
    byId('linkSite').textContent = guess.site;
    const image = byId('linkImage');
    image.src = guess.image || 'img/NoPoster.jpg';
    byId('linkNote').textContent = guess.unread ? "That site wouldn't let us read the page, so check the title." : '';
    byId('linkNote').classList.toggle('hidden', !guess.unread);
    update();
}

/** What depends on the category and title. */
function update() {
    document.querySelectorAll('input[name="linkCategory"]').forEach((/** @type {HTMLInputElement} */ input) => {
        input.checked = Number(input.value) === categoryID;
    });
    byId('linkHint').textContent = linkHint(guess, categoryID, picked);
    const ready = Boolean(categoryID && title());
    byId('linkAdd').disabled = !ready || added;
    byId('linkOpen').disabled = !ready;
}

function clearMatches() {
    added = false;
    byId('linkMatches').classList.add('hidden');
    byId('linkMatchList').replaceChildren();
    byId('linkForm').classList.remove('linkSecond');
    byId('linkAdd').textContent = 'Add to your list';
}

/**
 * Looks for the same thing: on my lists (at once), saved by anyone from this
 * page or under this title, and in the category's own source.
 */
async function refreshMatches() {
    if (matching) matching.abort();
    const { signal } = matching = new AbortController();
    clearMatches();
    const [now, chosen] = [title(), categoryID];
    if (!guess) return;
    update();
    if (!now) return;
    await whenListEntriesReady();
    if (signal.aborted) return;
    const mine = getAllListEntries().filter(entry => !entry.deleted && (entry.later || entry.done || entry.loved));
    const mineIDs = new Set(mine.map(entry => entry.swrlID));
    const isMine = (/** @type {string} */ swrlID) => mineIDs.has(swrlID);
    const own = chosen ? linkSwrl(guess, chosen, now).swrlID : '';
    /** @type {Swrl[]} */
    const candidates = mine.map(entry => entry.toSwrl());
    let shown = '';
    /** @param {Swrl[]} more */
    const show = (more) => {
        if (signal.aborted) return;
        candidates.push(...more);
        const found = linkMatches(guess, now, chosen, candidates, isMine)
            // the very swrl the button below makes: only worth showing when I have it
            .filter(item => item.swrl.swrlID !== own || item.mine);
        // nothing new: leave the cards alone, one may be being tapped
        const ids = found.map(item => item.swrl.swrlID).join(' ');
        if (ids === shown || found.length === 0) return;
        shown = ids;
        const list = byId('linkMatchList');
        list.replaceChildren();
        found.forEach(item => renderSwrl(controller, SEARCH, item.swrl, controller.firestore, list));
        byId('linkMatchHeading').textContent = linkHeading(found);
        byId('linkMatches').classList.remove('hidden');
        // one filled button per screen: the cards are the better choice now
        const same = found.some(item => item.match === 'same');
        byId('linkForm').classList.toggle('linkSecond', same);
        added = isMine(own);
        byId('linkAdd').textContent = added ? 'On your list' : same ? 'Add this page anyway' : 'Add to your list';
        update();
    };
    show([]);
    savedByOthers(guess.url, now).then(show);
    if (chosen) {
        const scope = chosen > 5 && !guess.town ? (await eatSearchScope()).params : undefined;
        if (signal.aborted) return;
        // @ts-ignore params is {place} or {near}
        sourceCandidates(guess, chosen, now, scope, signal).then(show);
    }
}

/**
 * @param {string} url
 * @param {string} now
 * @return {Promise<Swrl[]>}
 */
async function savedByOthers(url, now) {
    const swrls = collection(controller.firestore, Collection.SWRLS);
    const answers = await Promise.allSettled([
        getDocs(query(swrls, where('details.page.key', '==', pageKey(url)), limit(10))),
        getDocs(query(swrls, where('details.page.titleKey', '==', normaliseTitle(mainTitle(now))), limit(10)))
    ]);
    return answers.flatMap(answer => (answer.status === 'fulfilled' ? answer.value.docs : [])).flatMap(found => {
        try {
            return [Swrl.fromFirestore(found.data())];
        } catch (error) {
            return [];
        }
    });
}

function bind() {
    const choices = byId('linkCategories');
    Categories.forEach(category => {
        const label = document.createElement('label');
        label.className = 'linkCategory';
        label.style.setProperty('--category', category.colour);
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'linkCategory';
        input.value = String(category.id);
        input.addEventListener('change', () => {
            categoryID = category.id;
            picked = true;
            update();
            refreshMatches();
        });
        const icon = document.createElement('img');
        icon.src = category.image;
        icon.alt = '';
        const name = document.createElement('span');
        name.textContent = category.displayName;
        label.append(input, icon, name);
        choices.appendChild(label);
    });
    byId('linkImage').addEventListener('error', () => {
        if (!/NoPoster/.test(byId('linkImage').src)) byId('linkImage').src = 'img/NoPoster.jpg';
    });
    byId('linkTitle').addEventListener('input', update);
    byId('linkTitle').addEventListener('change', refreshMatches);
    byId('linkForm').addEventListener('submit', (/** @type {Event} */ e) => {
        e.preventDefault();
        // Enter in the title box: done typing, not "add"
        byId('linkTitle').blur();
    });
    byId('linkAdd').addEventListener('click', add);
    byId('linkOpen').addEventListener('click', () => openPage());
}

/** @return {Swrl} the page as a swrl, as it is on the screen now */
const chosenSwrl = () => linkSwrl(guess, categoryID, title());

/** Its own page, where it can be swrled to a friend, loved or shared. @param {Swrl} [swrl] */
function openPage(swrl = chosenSwrl()) {
    const state = new State(controller.swrlView);
    state.swrl = swrl;
    state.selectedCategory = swrl.category;
    controller.changeState(state);
}

function add() {
    if (!guess || !categoryID || !title()) return;
    if (!swrlUser || swrlUser.isAnonymous) return showRequireLoginScreen('to add a Swrl to your list');
    const swrl = chosenSwrl();
    addSwrlToList(swrl, controller.firestore).catch(error => {
        console.error('Could not add to list');
        console.error(error);
        showToasterMessage(`Couldn't add ${swrl.details.title}`, { kind: 'warning' });
    });
    openPage(swrl);
    openAddDetails(swrl, controller.firestore);
}
