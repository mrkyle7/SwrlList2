import { UIView } from './UIView';
import { StateController } from './stateController';
import { State } from '../model/state';
import { swrlUser } from '../firebase/login';
import { getDefaultVisibility, getHomeLayout, getPageLayout, getQuickAdd, whenListEntriesReady } from '../listeners/listEntries';
import { Visibility, visibilityFromId } from '../constants/Visibility';
import setDefaultVisibility from '../actions/setDefaultVisibility';
import setSwrlPageLayout from '../actions/setSwrlPageLayout';
import { PageLayout, pageLayoutFromId } from '../model/swrlPage';
import setHomeLayout from '../actions/setHomeLayout';
import { HomeLayout, homeLayoutFromId } from '../model/homeLayout';
import setQuickAdd from '../actions/setQuickAdd';
import { QuickAddMode, quickAddFromId } from '../model/quickAdd';
import deleteAccount from '../actions/deleteAccount';
import { showToasterMessage } from '../components/toaster';
import { latestVersion, refreshApp } from '../components/updateCheck';
import { shortVersion } from '../model/update';
import { emailAuthErrorMessage, signsInWithPasswordOnly } from '../model/emailAuth';
import { createApiToken, listApiTokens, revokeApiToken } from '../actions/apiTokens';
import { tokenHint } from '../model/apiTokens';
import { disconnectAgent, listConnections } from '../actions/connections';
import { connectionHint } from '../model/connect';

export class Settings extends UIView {
    /**
     * @param {StateController} stateController
     */
    constructor(stateController) {
        super(stateController, stateController.settingsScreen);
    }

    show() {
        showSettings(this.firestore, this.stateController);
    }

    destroy() {
        destroySettings();
    }
}

const settingsView = document.getElementById('settingsView');
/** @type {NodeListOf<HTMLInputElement>} */
const radios = document.querySelectorAll('input[name="defaultVisibility"]');
/** @type {NodeListOf<HTMLInputElement>} */
const layoutRadios = document.querySelectorAll('input[name="swrlPageLayout"]');
/** @type {NodeListOf<HTMLInputElement>} */
const homeRadios = document.querySelectorAll('input[name="homeLayout"]');
/** @type {NodeListOf<HTMLInputElement>} */
const quickRadios = document.querySelectorAll('input[name="quickAddButton"]');
/** @type {NodeListOf<HTMLInputElement>} */
/** @type {HTMLButtonElement} */
// @ts-ignore
const deleteStart = document.getElementById('deleteAccountStart');
/** @type {HTMLButtonElement} */
// @ts-ignore
const deleteConfirmButton = document.getElementById('deleteAccountConfirmButton');
/** @type {HTMLButtonElement} */
// @ts-ignore
const deleteCancel = document.getElementById('deleteAccountCancel');
const deleteConfirm = document.getElementById('deleteAccountConfirm');
const deletePasswordField = document.getElementById('deleteAccountPasswordField');
/** @type {HTMLInputElement} */
// @ts-ignore
const deletePassword = document.getElementById('deleteAccountPassword');
/** @type {HTMLButtonElement} */
// @ts-ignore
const refreshButton = document.getElementById('appRefresh');

const tokenList = document.getElementById('apiTokenList');
/** @type {HTMLFormElement} */
// @ts-ignore
const tokenForm = document.getElementById('apiTokenForm');
/** @type {HTMLInputElement} */
// @ts-ignore
const tokenName = document.getElementById('apiTokenName');
/** @type {NodeListOf<HTMLInputElement>} */
const tokenScopes = document.querySelectorAll('input[name="apiTokenScope"]');
/** @type {HTMLButtonElement} */
// @ts-ignore
const tokenCreate = document.getElementById('apiTokenCreate');
const tokenError = document.getElementById('apiTokenError');
const tokenMade = document.getElementById('apiTokenMade');
const tokenValue = document.getElementById('apiTokenValue');
/** @type {HTMLButtonElement} */
// @ts-ignore
const tokenCopy = document.getElementById('apiTokenCopy');
/** @type {HTMLButtonElement} */
// @ts-ignore
const tokenDone = document.getElementById('apiTokenDone');

let bound = false;
/** Bumped on every show/destroy so a late answer for an old visit is dropped. */
let visit = 0;

/**
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
function showSettings(firestore, stateController) {
    settingsView.classList.remove('hidden');
    const thisVisit = ++visit;
    if (!bound) {
        bind(firestore, stateController);
        bound = true;
    }
    const signedIn = swrlUser && !swrlUser.isAnonymous;
    document.getElementById('settingsSignedOut').classList.toggle('hidden', !!signedIn);
    document.getElementById('settingsContent').classList.toggle('hidden', !signedIn);
    if (!signedIn) return;

    hideConfirmation();
    showAppVersion(thisVisit);
    hideMadeToken();
    showTokens(thisVisit);
    showAgents(thisVisit);
    // the default is read with my entries; wait so the radio is not shown wrongly
    setRadios(undefined);
    setLayoutRadios(undefined);
    setHomeRadios(undefined);
    setQuickRadios(undefined);
    quickRadios.forEach(radio => radio.disabled = true);
    radios.forEach(radio => radio.disabled = true);
    layoutRadios.forEach(radio => radio.disabled = true);
    homeRadios.forEach(radio => radio.disabled = true);
    whenListEntriesReady().then(() => {
        if (visit !== thisVisit) return;
        radios.forEach(radio => radio.disabled = false);
        layoutRadios.forEach(radio => radio.disabled = false);
        homeRadios.forEach(radio => radio.disabled = false);
        setRadios(getDefaultVisibility());
        setLayoutRadios(getPageLayout());
        setHomeRadios(getHomeLayout());
        quickRadios.forEach(radio => radio.disabled = false);
        setQuickRadios(getQuickAdd());
    });
}

function destroySettings() {
    visit++;
    settingsView.classList.add('hidden');
    hideConfirmation();
    // a new token is shown once: never left on a screen that is gone
    hideMadeToken();
}

/**
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
function bind(firestore, stateController) {
    radios.forEach(radio => radio.addEventListener('change', () => {
        if (!radio.checked) return;
        saveDefault(visibilityFromId(radio.value), firestore);
    }));
    layoutRadios.forEach(radio => radio.addEventListener('change', () => {
        if (!radio.checked) return;
        saveLayout(pageLayoutFromId(radio.value), firestore);
    }));
    homeRadios.forEach(radio => radio.addEventListener('change', () => {
        if (!radio.checked) return;
        saveHomeLayout(homeLayoutFromId(radio.value), firestore);
    }));
    quickRadios.forEach(radio => radio.addEventListener('change', () => {
        if (!radio.checked) return;
        saveQuickAdd(quickAddFromId(radio.value), firestore);
    }));
    refreshButton.addEventListener('click', () => {
        refreshButton.disabled = true;
        refreshApp(words => { refreshButton.textContent = words; });
    });
    deleteStart.addEventListener('click', () => {
        // an email account confirms with its password (Firebase may ask for a recent sign-in)
        const askPassword = passwordOnly();
        deletePasswordField.classList.toggle('hidden', !askPassword);
        // the account the password is for, so a password manager fills the right one
        /** @type {HTMLInputElement} */ (document.getElementById('deleteAccountUsername')).value =
            askPassword && swrlUser.email ? swrlUser.email : '';
        deletePassword.value = '';
        deleteConfirm.classList.remove('hidden');
        deleteStart.classList.add('hidden');
        if (askPassword) deletePassword.focus();
    });
    deleteCancel.addEventListener('click', hideConfirmation);
    // Enter in the password box confirms, like the button (with the hidden
    // username box beside it the form does not submit by itself)
    deletePasswordField.addEventListener('submit', (e) => e.preventDefault());
    deletePassword.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (!deleteConfirmButton.disabled) removeAccount(firestore, stateController);
    });
    deleteConfirmButton.addEventListener('click', () => removeAccount(firestore, stateController));
    tokenForm.addEventListener('submit', (e) => {
        e.preventDefault();
        makeToken();
    });
    tokenName.addEventListener('input', () => tokenError.classList.add('hidden'));
    tokenScopes.forEach(box => box.addEventListener('change', () => tokenError.classList.add('hidden')));
    tokenCopy.addEventListener('click', copyToken);
    tokenDone.addEventListener('click', () => {
        hideMadeToken();
        tokenName.focus();
    });
}

/**
 * My tokens (never the tokens themselves), each with Revoke.
 *
 * @param {number} thisVisit
 */
function showTokens(thisVisit) {
    listApiTokens()
        .then(tokens => {
            if (visit !== thisVisit) return;
            while (tokenList.firstChild) tokenList.removeChild(tokenList.firstChild);
            if (tokens.length === 0) {
                tokenList.appendChild(tokenRow('No tokens yet', 'Make one below to connect an AI assistant.'));
                return;
            }
            const now = new Date();
            tokens.forEach(token => {
                const row = tokenRow(token.label, tokenHint(token, now));
                const revoke = document.createElement('button');
                revoke.type = 'button';
                revoke.className = 'settingsRefresh apiTokenRevoke';
                revoke.textContent = 'Revoke';
                revoke.setAttribute('aria-label', `Revoke ${token.label}`);
                revoke.addEventListener('click', () => revokeToken(token.id, token.label, revoke, thisVisit));
                row.appendChild(revoke);
                tokenList.appendChild(row);
            });
        })
        .catch(error => {
            if (visit !== thisVisit) return;
            console.error('Could not load the API tokens');
            console.error(error);
            while (tokenList.firstChild) tokenList.removeChild(tokenList.firstChild);
            tokenList.appendChild(tokenRow("Couldn't load your tokens", 'Check your connection and open Settings again.'));
        });
}

const agentsSection = document.getElementById('connectedAgentsSection');
const agentsList = document.getElementById('connectedAgentsList');

/**
 * Connected agents: the AI agents let in by logging in (OAuth), each with Disconnect.
 * The whole section stays hidden while the server has OAuth switched off.
 *
 * @param {number} thisVisit
 */
function showAgents(thisVisit) {
    listConnections()
        .then(({ enabled, connections }) => {
            if (visit !== thisVisit) return;
            agentsSection.classList.toggle('hidden', !enabled);
            if (!enabled) return;
            while (agentsList.firstChild) agentsList.removeChild(agentsList.firstChild);
            if (connections.length === 0) {
                agentsList.appendChild(tokenRow('No agents connected', 'When an AI agent asks to use your list, it shows up here.'));
                return;
            }
            const now = new Date();
            connections.forEach(connection => {
                const row = tokenRow(connection.name, connectionHint(connection, now));
                const disconnect = document.createElement('button');
                disconnect.type = 'button';
                disconnect.className = 'settingsRefresh apiTokenRevoke';
                disconnect.textContent = 'Disconnect';
                disconnect.setAttribute('aria-label', `Disconnect ${connection.name}`);
                disconnect.addEventListener('click', () => disconnectOne(connection.id, connection.name, disconnect, thisVisit));
                row.appendChild(disconnect);
                agentsList.appendChild(row);
            });
        })
        .catch(error => {
            if (visit !== thisVisit) return;
            // the section is an extra: if it cannot load, leave it out rather than show a broken one
            console.error('Could not load the connected agents');
            console.error(error);
            agentsSection.classList.add('hidden');
        });
}

/**
 * Disconnects an agent, after asking: it stops working at once.
 *
 * @param {string} id
 * @param {string} name
 * @param {HTMLButtonElement} button
 * @param {number} thisVisit
 */
function disconnectOne(id, name, button, thisVisit) {
    if (!window.confirm(`Disconnect ${name}? It stops working at once. You can connect it again later.`)) return;
    button.disabled = true;
    button.textContent = 'Disconnecting…';
    disconnectAgent(id)
        .then(() => {
            showToasterMessage(`Disconnected ${name}`);
            if (visit === thisVisit) showAgents(thisVisit);
        })
        .catch(error => {
            console.error(error);
            showToasterMessage(`Couldn't disconnect ${name}`);
            button.disabled = false;
            button.textContent = 'Disconnect';
        });
}

/**
 * @param {string} title
 * @param {string} hint
 * @return {HTMLElement}
 */
function tokenRow(title, hint) {
    const row = document.createElement('div');
    row.className = 'settingsRow';
    const text = document.createElement('span');
    text.className = 'settingsOptionText';
    const name = document.createElement('span');
    name.className = 'settingsOptionTitle';
    name.textContent = title;
    const small = document.createElement('span');
    small.className = 'settingsOptionHint';
    small.textContent = hint;
    text.append(name, small);
    row.appendChild(text);
    return row;
}

/**
 * Revokes a token, after asking: an assistant using it stops working at once.
 *
 * @param {string} id
 * @param {string} label
 * @param {HTMLButtonElement} button
 * @param {number} thisVisit
 */
function revokeToken(id, label, button, thisVisit) {
    if (!window.confirm(`Revoke “${label}”? Anything using it stops working at once.`)) return;
    button.disabled = true;
    button.textContent = 'Revoking…';
    revokeApiToken(id)
        .then(() => {
            showToasterMessage(`Revoked ${label}`);
            if (visit === thisVisit) showTokens(thisVisit);
        })
        .catch(error => {
            console.error(error);
            showToasterMessage(`Couldn't revoke ${label}`);
            button.disabled = false;
            button.textContent = 'Revoke';
        });
}

function makeToken() {
    const label = tokenName.value.trim().replace(/\s+/g, ' ');
    const scopes = [...tokenScopes].filter(box => box.checked).map(box => box.value);
    if (!label) return showTokenError('Give the token a name, so you know which is which.');
    if (scopes.length === 0) return showTokenError('Choose at least one thing it may do.');
    const thisVisit = visit;
    tokenCreate.disabled = true;
    tokenCreate.textContent = 'Making…';
    createApiToken(label, scopes)
        .then(made => {
            if (visit !== thisVisit) return;
            tokenValue.textContent = made.token;
            tokenMade.classList.remove('hidden');
            tokenForm.classList.add('hidden');
            tokenName.value = '';
            tokenCopy.textContent = 'Copy';
            tokenCopy.focus();
            showTokens(thisVisit);
        })
        .catch(error => {
            console.error(error);
            if (visit === thisVisit) showTokenError(error.message || "Couldn't make the token. Try again.");
        })
        .finally(() => {
            tokenCreate.disabled = false;
            tokenCreate.textContent = 'Make a token';
        });
}

/** @param {string} words */
function showTokenError(words) {
    tokenError.textContent = words;
    tokenError.classList.remove('hidden');
}

function copyToken() {
    navigator.clipboard.writeText(tokenValue.textContent)
        .then(() => {
            tokenCopy.textContent = 'Copied';
            showToasterMessage('Token copied');
        })
        .catch(() => {
            // no clipboard (an old browser or plain http): select it, to copy by hand
            const range = document.createRange();
            range.selectNodeContents(tokenValue);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            showToasterMessage('Select the token and copy it');
        });
}

function hideMadeToken() {
    tokenValue.textContent = '';
    tokenMade.classList.add('hidden');
    tokenForm.classList.remove('hidden');
    tokenError.classList.add('hidden');
}

/**
 * Saves a new default at once. On failure the radio goes back to what is
 * stored and the user is told.
 *
 * @param {Visibility} visibility
 * @param {import('firebase/firestore').Firestore} firestore
 */
function saveDefault(visibility, firestore) {
    const thisVisit = visit;
    // disabled while saving, which drops the focus: put it back on the choice afterwards
    const restoreFocus = keepFocus(radios);
    radios.forEach(radio => radio.disabled = true);
    setDefaultVisibility(visibility, firestore)
        .then(() => showToasterMessage(`Your swrls are now visible to: ${visibility.label}`))
        .catch(error => {
            console.error('Could not change the default visibility');
            console.error(error);
            showToasterMessage("Couldn't change who can see your swrls");
        })
        .finally(() => {
            if (visit !== thisVisit) return;
            radios.forEach(radio => radio.disabled = false);
            // the in-memory default only changes when everything was written
            setRadios(getDefaultVisibility());
            restoreFocus();
        });
}

/**
 * Saves the swrl page layout at once. On failure the radio goes back to what
 * is stored and the user is told.
 *
 * @param {PageLayout} layout
 * @param {import('firebase/firestore').Firestore} firestore
 */
function saveLayout(layout, firestore) {
    const thisVisit = visit;
    // disabled while saving, which drops the focus: put it back on the choice afterwards
    const restoreFocus = keepFocus(layoutRadios);
    layoutRadios.forEach(radio => radio.disabled = true);
    setSwrlPageLayout(layout, firestore)
        .then(() => showToasterMessage(`Swrl pages now use the ${layout.label.toLowerCase()} layout`))
        .catch(error => {
            console.error('Could not change the swrl page layout');
            console.error(error);
            showToasterMessage("Couldn't change how swrl pages look");
        })
        .finally(() => {
            if (visit !== thisVisit) return;
            layoutRadios.forEach(radio => radio.disabled = false);
            setLayoutRadios(getPageLayout());
            restoreFocus();
        });
}

/**
 * Saves the phone home layout at once. On failure the radio goes back to
 * what is stored and the user is told.
 *
 * @param {HomeLayout} layout
 * @param {import('firebase/firestore').Firestore} firestore
 */
function saveHomeLayout(layout, firestore) {
    const thisVisit = visit;
    // disabled while saving, which drops the focus: put it back on the choice afterwards
    const restoreFocus = keepFocus(homeRadios);
    homeRadios.forEach(radio => radio.disabled = true);
    setHomeLayout(layout, firestore)
        .then(() => showToasterMessage(`Home screen set to ${layout.label.toLowerCase()}`))
        .catch(error => {
            console.error('Could not change the home layout');
            console.error(error);
            showToasterMessage("Couldn't change your home screen");
        })
        .finally(() => {
            if (visit !== thisVisit) return;
            homeRadios.forEach(radio => radio.disabled = false);
            setHomeRadios(getHomeLayout());
            restoreFocus();
        quickRadios.forEach(radio => radio.disabled = false);
        setQuickRadios(getQuickAdd());
        });
}

/**
 * Saves what the search button does. On failure the radio goes back to what
 * is stored and the user is told.
 *
 * @param {QuickAddMode} mode
 * @param {import('firebase/firestore').Firestore} firestore
 */
function saveQuickAdd(mode, firestore) {
    const thisVisit = visit;
    // disabled while saving, which drops the focus: put it back on the choice afterwards
    const restoreFocus = keepFocus(quickRadios);
    quickRadios.forEach(radio => radio.disabled = true);
    setQuickAdd(mode, firestore)
        .then(() => showToasterMessage(`Search button: ${mode.label.toLowerCase()}`))
        .catch(error => {
            console.error('Could not change the search button');
            console.error(error);
            showToasterMessage("Couldn't change the search button");
        })
        .finally(() => {
            if (visit !== thisVisit) return;
            quickRadios.forEach(radio => radio.disabled = false);
            setQuickRadios(getQuickAdd());
            restoreFocus();
        });
}

/**
 * @param {QuickAddMode | undefined} mode the one to tick; undefined clears them all
 */
function setQuickRadios(mode) {
    quickRadios.forEach(radio => radio.checked = mode !== undefined && radio.value === mode.id);
}

/**
 * @param {HomeLayout | undefined} layout the one to tick; undefined clears them all
 */
function setHomeRadios(layout) {
    homeRadios.forEach(radio => radio.checked = layout !== undefined && radio.value === layout.id);
}

/**
 * @param {PageLayout | undefined} layout the one to tick; undefined clears them all
 */
function setLayoutRadios(layout) {
    layoutRadios.forEach(radio => radio.checked = layout !== undefined && radio.value === layout.id);
}

/**
 * @param {Visibility | undefined} visibility the one to tick; undefined clears them all
 */
function setRadios(visibility) {
    radios.forEach(radio => radio.checked = visibility !== undefined && radio.value === visibility.id);
}

/** @return {boolean} whether I sign in with an email and password, not Google */
function passwordOnly() {
    return !!swrlUser && signsInWithPasswordOnly(swrlUser.providerData);
}

function hideConfirmation() {
    deletePassword.value = '';
    deleteConfirm.classList.add('hidden');
    deleteStart.classList.remove('hidden');
    deleteStart.disabled = false;
    deleteConfirmButton.disabled = false;
    deleteCancel.disabled = false;
}

/**
 * The second step of "Delete my account": the user has confirmed.
 *
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {StateController} stateController
 */
async function removeAccount(firestore, stateController) {
    const password = passwordOnly() ? deletePassword.value : undefined;
    if (password === '') {
        showToasterMessage('Enter your password first');
        deletePassword.focus();
        return;
    }
    deleteConfirmButton.disabled = true;
    deleteCancel.disabled = true;
    try {
        const deleted = await deleteAccount(firestore, password);
        if (deleted) {
            // back to the home screen with nothing of the old account to go back to
            stateController.changeState(new State(stateController.homeView));
            stateController.previousStates.length = 0;
            showToasterMessage('Your account was deleted');
        } else {
            hideConfirmation();
            showToasterMessage('Your account was not deleted');
        }
    } catch (error) {
        console.error('Could not delete the account');
        console.error(error);
        const code = error && error.code;
        if (password !== undefined && (code === 'auth/invalid-credential' || code === 'auth/wrong-password'
            || code === 'auth/invalid-login-credentials' || code === 'auth/too-many-requests')) {
            // stay on the confirmation so the password can be typed again
            deleteConfirmButton.disabled = false;
            deleteCancel.disabled = false;
            deletePassword.value = '';
            deletePassword.focus();
            showToasterMessage(emailAuthErrorMessage(error, 'confirm'));
            return;
        }
        hideConfirmation();
        showToasterMessage("Couldn't delete your account. Please try again.");
    }
}

/**
 * When the focus is on one of a group's radios, a way to put it back on the
 * chosen one once the group is enabled again (a disabled radio loses the
 * focus, which leaves a keyboard user nowhere).
 *
 * @param {NodeListOf<HTMLInputElement>} group
 * @return {() => void}
 */
function keepFocus(group) {
    const had = [...group].includes(/** @type {HTMLInputElement} */ (document.activeElement));
    return () => {
        if (!had) return;
        const chosen = [...group].find(radio => radio.checked) || group[0];
        if (chosen) chosen.focus({ preventScroll: true });
    };
}

/**
 * The App version card: the version running, whether a newer one is out,
 * and the Refresh button (filled when there is something to get).
 *
 * @param {number} thisVisit
 */
function showAppVersion(thisVisit) {
    const now = document.getElementById('appVersionNow');
    const status = document.getElementById('appVersionStatus');
    now.textContent = shortVersion(APP_VERSION);
    status.textContent = 'Checking for a newer version…';
    refreshButton.disabled = false;
    refreshButton.textContent = 'Refresh';
    refreshButton.classList.remove('isReady');
    latestVersion().then(({ live, newer }) => {
        if (visit !== thisVisit) return;
        if (!live) {
            status.textContent = "Couldn't check for a newer version just now";
        } else if (newer) {
            status.textContent = `${shortVersion(live)} is ready. Refresh to get it`;
            refreshButton.textContent = 'Update';
            refreshButton.classList.add('isReady');
        } else {
            status.textContent = 'This is the newest version';
        }
    });
}
