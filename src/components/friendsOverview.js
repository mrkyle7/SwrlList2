import { getSwrlerCached } from '../firebase/swrler';
import { getFriends, whenFriendsReady } from '../listeners/friends';
import { whenListEntriesReady } from '../listeners/listEntries';
import { inboxReady } from '../listeners/recommendations';
import { friendCaption, friendsInOrder } from '../model/friendsOverview';
import { State } from '../model/state';
import { friendsInto, friendTastes, newForYouIn, strip, tasteIn } from './categoryStrips';
import { personTile, stripFrame } from './homeStrips';

const SVG = 'http://www.w3.org/2000/svg';
/** How long to wait for the inbox before showing "Swrled to you" without it. */
const INBOX_WAIT_MILLIS = 4000;

/**
 * The top of the Friends screen, like the rows on home and Discover but all
 * about friends, across every category: "Your friends" (every friend as a
 * face, most taste in common first, then a tile to add one), "Swrled to you",
 * "Loved by friends with your taste" and "Friends' recent activity", each
 * only when it has something. Nothing shows with no friends: the screen's
 * own empty card says what to do.
 *
 * Drawn again only when what it shows changes, so rows keep where they were
 * scrolled to.
 *
 * @param {HTMLElement} container emptied and filled; hidden when nothing shows
 * @param {import('../views/stateController').StateController} stateController
 * @param {() => boolean} isCurrent false once this drawing is out of date
 * @param {() => void} addFriend the "Add a friend" tile: goes to the search
 */
export async function renderFriendsOverview(container, stateController, isCurrent, addFriend) {
    try {
        await Promise.all([whenFriendsReady(), whenListEntriesReady(), inboxSettled()]);
        if (!isCurrent()) return;
        if (getFriends().length === 0) {
            show(container, []);
            return;
        }
        const firestore = stateController.firestore;
        const tastes = await friendTastes(firestore);
        const [faces, fresh, taste, activity] = await Promise.all([
            friendFaces(tastes, stateController, addFriend),
            newForYouIn(undefined, firestore),
            tasteIn(undefined, firestore, tastes),
            friendsInto(undefined, firestore)
        ]);
        if (!isCurrent()) return;
        // a swrl shows once: what was swrled to me, then the taste row, are the more telling
        const shown = new Set([...fresh, ...taste].map(item => item.swrl.swrlID));
        const freshIDs = new Set(fresh.map(item => item.swrl.swrlID));
        const tasteOnly = taste.filter(item => !freshIDs.has(item.swrl.swrlID));
        const activityOnly = activity.filter(item => !shown.has(item.swrl.swrlID));
        /** @type {HTMLElement[]} */
        const rows = [faces];
        if (fresh.length > 0) {
            rows.push(strip('Swrled to you', fresh, stateController,
                () => stateController.changeState(new State(stateController.inboxView))));
        }
        if (tasteOnly.length > 0) rows.push(strip('Loved by friends with your taste', tasteOnly, stateController));
        if (activityOnly.length > 0) rows.push(strip("Friends' recent activity", activityOnly, stateController));
        show(container, rows);
    } catch (error) {
        console.error('Could not show what friends are up to');
        console.error(error);
    }
}

/**
 * @param {HTMLElement} container
 * @param {HTMLElement[]} rows
 */
function show(container, rows) {
    // the same rows as last time: keep them, and where each was scrolled to
    const key = rows.map(row => row.textContent).join('|');
    if (key === container.dataset.shown) return;
    container.dataset.shown = key;
    container.replaceChildren(...rows);
    container.classList.toggle('hidden', rows.length === 0);
}

/**
 * "Your friends": every friend as a face that opens their list, then a tile
 * that goes to the search.
 *
 * @param {Awaited<ReturnType<typeof friendTastes>>} tastes
 * @param {import('../views/stateController').StateController} stateController
 * @param {() => void} addFriend
 * @return {Promise<HTMLElement>}
 */
async function friendFaces(tastes, stateController, addFriend) {
    const people = (await Promise.all(tastes.map(async taste => {
        const swrler = await getSwrlerCached(taste.uid, stateController.firestore);
        return { ...taste, swrler, name: swrler && swrler.displayName ? swrler.displayName : '' };
    }))).filter(person => person.name);
    const { section, row } = stripFrame('Your friends');
    section.classList.add('friendsFaces');
    friendsInOrder(people).forEach(person =>
        row.appendChild(personTile(person.swrler, friendCaption(person.overlap, person.entries), stateController)));
    row.appendChild(addTile(addFriend));
    return section;
}

/**
 * A dashed circle with a plus: "Add a friend".
 *
 * @param {() => void} addFriend
 * @return {HTMLButtonElement}
 */
function addTile(addFriend) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'stripTile stripPerson friendsAddTile';
    const circle = document.createElement('span');
    circle.className = 'avatar avatarStrip friendsAddCircle';
    const icon = document.createElementNS(SVG, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', 'M12 5v14M5 12h14');
    icon.appendChild(path);
    circle.appendChild(icon);
    const name = document.createElement('span');
    name.className = 'stripTitle';
    name.textContent = 'Add a friend';
    const why = document.createElement('span');
    why.className = 'stripCaption';
    why.textContent = 'Find people by name';
    tile.append(circle, name, why);
    tile.addEventListener('click', addFriend);
    return tile;
}

/**
 * Resolves once the inbox has loaded, or after a few seconds if it is slow:
 * "Swrled to you" needs it, the other rows should not wait long for it.
 *
 * @return {Promise<void>}
 */
function inboxSettled() {
    if (inboxReady) return Promise.resolve();
    return new Promise(resolve => {
        const started = Date.now();
        const check = () => {
            if (inboxReady || Date.now() - started > INBOX_WAIT_MILLIS) resolve();
            else setTimeout(check, 200);
        };
        check();
    });
}
