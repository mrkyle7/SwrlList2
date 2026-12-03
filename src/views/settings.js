import { UIView } from './UIView';
import { StateController } from './stateController';
import { State } from '../model/state';
import { swrlUser } from '../firebase/login';
import { getDefaultVisibility, getHomeLayout, getPageLayout, getQuickAdd, whenListEntriesReady } from '../listeners/listEntries';
import { getMusicSource } from '../model/musicChoice';
import { Visibility, visibilityFromId } from '../constants/Visibility';
import setDefaultVisibility from '../actions/setDefaultVisibility';
import setSwrlPageLayout from '../actions/setSwrlPageLayout';
import { PageLayout, pageLayoutFromId } from '../model/swrlPage';
import setHomeLayout from '../actions/setHomeLayout';
import { HomeLayout, homeLayoutFromId } from '../model/homeLayout';
import setQuickAdd from '../actions/setQuickAdd';
import setMusicSource from '../actions/setMusicSource';
import { MusicSource, musicSourceFromId } from '../model/musicSource';
import { QuickAddMode, quickAddFromId } from '../model/quickAdd';
import deleteAccount from '../actions/deleteAccount';
import { showToasterMessage } from '../components/toaster';
import { latestVersion, refreshApp } from '../components/updateCheck';
import { shortVersion } from '../model/update';
import { emailAuthErrorMessage, signsInWithPasswordOnly } from '../model/emailAuth';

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
const musicRadios = document.querySelectorAll('input[name="musicSource"]');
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
    // the default is read with my entries; wait so the radio is not shown wrongly
    setRadios(undefined);
    setLayoutRadios(undefined);
    setHomeRadios(undefined);
    setQuickRadios(undefined);
    setMusicRadios(undefined);
    musicRadios.forEach(radio => radio.disabled = true);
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
        musicRadios.forEach(radio => radio.disabled = false);
        setMusicRadios(getMusicSource());
    });
}

function destroySettings() {
    visit++;
    settingsView.classList.add('hidden');
    hideConfirmation();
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
    musicRadios.forEach(radio => radio.addEventListener('change', () => {
        if (!radio.checked) return;
        saveMusicSource(musicSourceFromId(radio.value), firestore);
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
 * Saves where Listen searches. On failure the radio goes back to what is
 * stored and the user is told.
 *
 * @param {MusicSource} source
 * @param {import('firebase/firestore').Firestore} firestore
 */
function saveMusicSource(source, firestore) {
    const thisVisit = visit;
    // disabled while saving, which drops the focus: put it back on the choice afterwards
    const restoreFocus = keepFocus(musicRadios);
    musicRadios.forEach(radio => radio.disabled = true);
    setMusicSource(source, firestore)
        .then(() => showToasterMessage(`Listen now searches ${source.label}`))
        .catch(error => {
            console.error('Could not change where Listen searches');
            console.error(error);
            showToasterMessage("Couldn't save where Listen searches. It will go back when you reopen the app");
        })
        .finally(() => {
            if (visit !== thisVisit) return;
            musicRadios.forEach(radio => radio.disabled = false);
            setMusicRadios(getMusicSource());
            restoreFocus();
        });
}

/**
 * @param {MusicSource | undefined} source the one to tick; undefined clears them all
 */
function setMusicRadios(source) {
    musicRadios.forEach(radio => radio.checked = source !== undefined && radio.value === source.id);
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
