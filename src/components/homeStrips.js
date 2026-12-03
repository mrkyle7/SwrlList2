import { swrlUser } from '../firebase/login';
import { getSwrlerCached } from '../firebase/swrler';
import { getFriends, whenFriendsReady } from '../listeners/friends';
import { getAllListEntries, whenListEntriesReady } from '../listeners/listEntries';
import { bestMatches, inProgressEntries, SHOWCASE } from '../model/homeStrips';
import { progressWords } from '../model/progress';
import { State } from '../model/state';
import { tasteLine } from '../model/taste';
import { friendsInto, friendTastes, strip, tasteIn } from './categoryStrips';
import showRequireLoginScreen from './requireLoginScreen';
import { avatar } from './swrlPageSections';

const ROW_SIZE = 12;
const SVG = 'http://www.w3.org/2000/svg';

/**
 * The rows at the foot of the home screen (desktop, and phones with the Cards
 * layout): an overview of what Swrl List is doing for me, sideways-scrolling
 * like the rows at the top of Discover, across every category.
 *
 * Signed in: "Carry on" (what I have started), "Loved by friends with your
 * taste", "Your best matches" (friends by taste in common) and "Friends'
 * recent activity", each only when it has something; with no friends yet, a
 * card that leads to Friends. Signed out: what Swrl List does, and Log in.
 *
 * @param {HTMLElement} container emptied and filled; hidden when nothing shows
 * @param {import('../views/stateController').StateController} stateController
 * @param {() => boolean} isCurrent false once the home screen has moved on
 */
export async function renderHomeStrips(container, stateController, isCurrent) {
    const signedIn = swrlUser && !swrlUser.isAnonymous;
    if (!signedIn) {
        container.dataset.shown = '';
        container.replaceChildren(showcase());
        container.classList.remove('hidden');
        return;
    }
    try {
        await Promise.all([whenFriendsReady(), whenListEntriesReady()]);
        if (!isCurrent()) return;
        const firestore = stateController.firestore;
        const started = inProgressEntries(getAllListEntries(), ROW_SIZE)
            .map(entry => ({ swrl: entry.toSwrl(), caption: progressWords(entry.category.id).now }));
        /** @type {HTMLElement[]} */
        const rows = [];
        if (started.length > 0) rows.push(strip('Carry on', started, stateController));
        if (getFriends().length === 0) {
            rows.push(friendsNudge(stateController));
        } else {
            const tastes = await friendTastes(firestore);
            const [taste, activity, matches] = await Promise.all([
                tasteIn(undefined, firestore, tastes),
                friendsInto(undefined, firestore),
                matchTiles(tastes, stateController)
            ]);
            // a swrl shows once: the taste row is the more telling
            const inTaste = new Set(taste.map(item => item.swrl.swrlID));
            const activityOnly = activity.filter(item => !inTaste.has(item.swrl.swrlID));
            if (taste.length > 0) rows.push(strip('Loved by friends with your taste', taste, stateController));
            if (matches) rows.push(matches);
            if (activityOnly.length > 0) rows.push(strip("Friends' recent activity", activityOnly, stateController));
        }
        if (!isCurrent()) return;
        // the same rows as last time: keep them, and where each was scrolled to
        const key = rows.map(row => row.textContent).join('|');
        if (key === container.dataset.shown && !container.classList.contains('hidden')) return;
        container.dataset.shown = key;
        container.replaceChildren(...rows);
        container.classList.toggle('hidden', rows.length === 0);
    } catch (error) {
        console.error('Could not show the home screen rows');
        console.error(error);
    }
}

/**
 * "Your best matches": friends with the most taste in common, as faces;
 * each opens the friend's list.
 *
 * @param {Awaited<ReturnType<typeof friendTastes>>} tastes
 * @param {import('../views/stateController').StateController} stateController
 * @return {Promise<HTMLElement | undefined>} undefined when nobody has anything in common yet
 */
async function matchTiles(tastes, stateController) {
    const matches = bestMatches(tastes, ROW_SIZE);
    if (matches.length === 0) return undefined;
    const people = (await Promise.all(matches.map(async match => ({
        match, swrler: await getSwrlerCached(match.uid, stateController.firestore)
    })))).filter(person => person.swrler && person.swrler.displayName);
    if (people.length === 0) return undefined;
    const { section, row } = stripFrame('Your best matches');
    people.forEach(({ match, swrler }) => row.appendChild(personTile(swrler, tasteLine(match.overlap), stateController)));
    return section;
}

/**
 * A friend as a round face over their name and a line about them; it opens
 * their list.
 *
 * @param {import('firebase/auth').User} swrler a swrler's profile (typed as State.swrler is)
 * @param {string} caption
 * @param {import('../views/stateController').StateController} stateController
 * @return {HTMLButtonElement}
 */
export function personTile(swrler, caption, stateController) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'stripTile stripPerson';
    const name = document.createElement('span');
    name.className = 'stripTitle';
    // textContent: names come from other people
    name.textContent = swrler.displayName;
    const why = document.createElement('span');
    why.className = 'stripCaption';
    why.textContent = caption;
    tile.append(avatar(swrler.displayName, swrler.photoURL, 'avatarStrip'), name, why);
    tile.setAttribute('aria-label', caption ? `${swrler.displayName}. ${caption}` : swrler.displayName);
    tile.addEventListener('click', () => {
        const state = new State(stateController.swrlerLaterView);
        state.swrler = swrler;
        stateController.changeState(state);
    });
    return tile;
}

/**
 * For someone with no friends yet: what friends bring, and the way to Friends.
 *
 * @param {import('../views/stateController').StateController} stateController
 * @return {HTMLElement}
 */
function friendsNudge(stateController) {
    const card = document.createElement('section');
    card.className = 'homeNudge';
    const heading = document.createElement('h3');
    heading.textContent = 'Swrl List is better with friends';
    const text = document.createElement('p');
    text.textContent = 'See what your friends are watching, reading and loving, swrl things to each other, and find out whose taste is most like yours.';
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'homeNudgeButton';
    go.textContent = 'Find your friends';
    go.addEventListener('click', () => stateController.changeState(new State(stateController.friendsView)));
    card.append(heading, text, go);
    return card;
}

/**
 * For someone not logged in: what Swrl List does, as a row of cards, and Log in.
 *
 * @return {HTMLElement}
 */
function showcase() {
    const { section, row } = stripFrame('What you can do with Swrl List');
    section.classList.add('homeShowcase');
    SHOWCASE.forEach(item => {
        const card = document.createElement('div');
        card.className = 'showcaseCard';
        const icon = document.createElementNS(SVG, 'svg');
        icon.setAttribute('viewBox', '0 0 24 24');
        icon.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(SVG, 'path');
        path.setAttribute('d', item.icon);
        icon.appendChild(path);
        const title = document.createElement('h4');
        title.textContent = item.title;
        const text = document.createElement('p');
        text.textContent = item.text;
        card.append(icon, title, text);
        row.appendChild(card);
    });
    const login = document.createElement('button');
    login.type = 'button';
    login.className = 'homeNudgeButton';
    login.textContent = 'Log in to start your list';
    login.addEventListener('click', () => showRequireLoginScreen('to start your list'));
    section.appendChild(login);
    return section;
}

/**
 * An empty titled row, styled like the Discover rows.
 *
 * @param {string} title
 * @return {{section: HTMLElement, row: HTMLElement}}
 */
export function stripFrame(title) {
    const section = document.createElement('section');
    section.className = 'strip';
    const head = document.createElement('div');
    head.className = 'stripHead';
    const heading = document.createElement('h3');
    heading.textContent = title;
    head.appendChild(heading);
    const row = document.createElement('div');
    row.className = 'stripRow';
    section.append(head, row);
    return { section, row };
}
