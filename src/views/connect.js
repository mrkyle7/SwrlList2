import { getAuth, onAuthStateChanged } from 'firebase/auth';
import { UIView } from './UIView';
import { StateController } from './stateController';
import { swrlUser } from '../firebase/login';
import showRequireLoginScreen from '../components/requireLoginScreen';
import { approveConnect, denyConnect, loadConnectRequest } from '../actions/connections';
import { canConnect, changeNote, introSentence, verifiedLabel } from '../model/connect';

/**
 * The consent screen (/connect/<id>): an AI agent (Meta's Muse, Claude, ...) has
 * sent the person here to ask for access to their list. It shows who is asking
 * and what for, and the person ticks what to allow, or says no. Everything the
 * agent says about itself is shown as plain text. See serverlib/oauth.js.
 */
export class Connect extends UIView {
    /**
     * @param {StateController} stateController
     */
    constructor(stateController) {
        super(stateController, stateController.connectScreen);
    }

    show() {
        showConnect(this.stateController.currentState.connectId);
    }

    destroy() {
        destroyConnect();
    }
}

/** @param {string} id */
const byId = (id) => /** @type {any} */ (document.getElementById(id));

let bound = false;
/** Bumped on every show/destroy so a late answer for an old visit is dropped. */
let visit = 0;
/** @type {(() => void) | undefined} */
let stopWatchingLogin;
/** @type {import('../model/connect').ConnectRequest | undefined} */
let request;
/** @type {string | undefined} */
let requestId;

/** @param {'status' | 'login' | 'request'} part */
function showPart(part) {
    byId('connectStatus').classList.toggle('hidden', part !== 'status');
    byId('connectLogin').classList.toggle('hidden', part !== 'login');
    byId('connectRequest').classList.toggle('hidden', part !== 'request');
}

/** @param {string} words */
function say(words) {
    byId('connectStatus').textContent = words;
    showPart('status');
}

/** @param {string | undefined} id */
function showConnect(id) {
    byId('connectView').classList.remove('hidden');
    const thisVisit = ++visit;
    requestId = id;
    request = undefined;
    if (!bound) {
        bind();
        bound = true;
    }
    if (!id) return say('This is not a connection request. Go back to your agent and start again.');
    say('Checking this request…');
    const signedIn = () => !!(swrlUser && !swrlUser.isAnonymous);
    if (signedIn()) {
        load(thisVisit);
    } else {
        showPart('login');
    }
    // log in on this screen, and carry straight on
    stopWatchingLogin = onAuthStateChanged(getAuth(), user => {
        if (visit !== thisVisit || request || !user || user.isAnonymous) return;
        load(thisVisit);
    });
}

function destroyConnect() {
    visit++;
    byId('connectView').classList.add('hidden');
    if (stopWatchingLogin) stopWatchingLogin();
    stopWatchingLogin = undefined;
    request = undefined;
}

/** @param {number} thisVisit */
function load(thisVisit) {
    if (!requestId) return;
    say('Checking this request…');
    loadConnectRequest(requestId)
        .then(answer => {
            if (visit !== thisVisit) return;
            request = answer;
            render(answer);
        })
        .catch(error => {
            if (visit !== thisVisit) return;
            console.error('Could not load the connection request');
            console.error(error);
            const status = error && error.status;
            if (status === 401 || status === 403) return showPart('login');
            if (status === 410 || status === 400) {
                return say('This request has expired. Go back to your agent and start again.');
            }
            say("Couldn't load this request. Check your connection, then go back to your agent and start again.");
        });
}

/** @param {import('../model/connect').ConnectRequest} answer */
function render(answer) {
    const client = answer.client;
    byId('connectTitle').textContent = `Connect ${client.name}?`;
    byId('connectHost').textContent = client.host;
    const badge = byId('connectBadge');
    badge.textContent = verifiedLabel(client.verified);
    badge.className = 'connectBadge ' + (client.verified ? 'connectBadgeVerified' : 'connectBadgeUnverified');
    byId('connectIntro').textContent = introSentence(client.name);

    // the agent's logo, only for an agent the owner has verified (the server leaves it out otherwise)
    const icon = byId('connectIcon');
    const picture = icon.querySelector('img');
    if (picture) picture.remove();
    icon.querySelector('svg').classList.remove('hidden');
    if (client.logoUri && /^https:\/\//.test(client.logoUri)) {
        const image = document.createElement('img');
        image.alt = '';
        image.referrerPolicy = 'no-referrer';
        image.src = client.logoUri;
        image.addEventListener('load', () => icon.querySelector('svg').classList.add('hidden'));
        image.addEventListener('error', () => image.remove());
        icon.appendChild(image);
    }

    const list = byId('connectScopes');
    while (list.firstChild) list.removeChild(list.firstChild);
    answer.scopes.forEach(scope => {
        const row = document.createElement('label');
        row.className = 'settingsOption';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.name = 'connectScope';
        input.value = scope.scope;
        // what cannot be taken back starts unticked unless the owner has verified the agent
        input.checked = scope.changes !== 'irreversible' || client.verified;
        input.addEventListener('change', update);
        const text = document.createElement('span');
        text.className = 'settingsOptionText';
        const title = document.createElement('span');
        title.className = 'settingsOptionTitle';
        title.textContent = scope.title;
        const hint = document.createElement('span');
        hint.className = 'settingsOptionHint';
        hint.textContent = scope.description;
        text.append(title, hint);
        const note = changeNote(scope.changes);
        if (note) {
            const warning = document.createElement('span');
            warning.className = 'connectScopeNote';
            warning.textContent = note;
            text.appendChild(warning);
        }
        row.append(input, text);
        list.appendChild(row);
    });

    byId('connectConfirmText').textContent = `I understand that ${client.name} is not verified and can send recommendations to my friends as me.`;
    byId('connectConfirmBox').checked = false;
    byId('connectAccount').textContent = swrlUser && swrlUser.displayName ? `Connecting to the account of ${swrlUser.displayName}.` : '';
    hideError();
    update();
    showPart('request');
    byId('connectTitle').focus();
}

/** @return {string[]} */
function selectedScopes() {
    /** @type {NodeListOf<HTMLInputElement>} */
    const boxes = document.querySelectorAll('input[name="connectScope"]');
    return [...boxes].filter(box => box.checked).map(box => box.value);
}

/** The extra confirmation shows only when it is needed; Connect waits for it. */
function update() {
    if (!request) return;
    const selected = selectedScopes();
    const asking = request.needsSocialConfirm && selected.includes('swrls:social');
    byId('connectConfirm').classList.toggle('hidden', !asking);
    byId('connectApprove').disabled = !canConnect({
        selected,
        needsSocialConfirm: request.needsSocialConfirm,
        socialConfirmed: byId('connectConfirmBox').checked
    });
}

/** @param {string} words */
function showError(words) {
    const error = byId('connectError');
    error.textContent = words;
    error.classList.remove('hidden');
}

function hideError() {
    byId('connectError').classList.add('hidden');
}

/**
 * @param {Promise<{redirectTo: string}>} sending
 * @param {string} done what to say while the browser is sent back
 * @param {number} thisVisit
 */
function finish(sending, done, thisVisit) {
    byId('connectApprove').disabled = true;
    byId('connectDeny').disabled = true;
    hideError();
    sending
        .then(answer => {
            if (visit !== thisVisit) return;
            say(done);
            window.location.assign(answer.redirectTo);
        })
        .catch(error => {
            if (visit !== thisVisit) return;
            console.error(error);
            if (error && error.status === 410) return say('This request has expired. Go back to your agent and start again.');
            byId('connectDeny').disabled = false;
            update();
            showError((error && error.message) || "Couldn't finish. Try again.");
        });
}

function bind() {
    byId('connectApprove').addEventListener('click', () => {
        if (!request || !requestId) return;
        const selected = selectedScopes();
        if (!canConnect({ selected, needsSocialConfirm: request.needsSocialConfirm, socialConfirmed: byId('connectConfirmBox').checked })) return;
        finish(approveConnect(requestId, selected, byId('connectConfirmBox').checked), `Connected. Taking you back to ${request.client.name}…`, visit);
    });
    byId('connectDeny').addEventListener('click', () => {
        if (!requestId) return;
        finish(denyConnect(requestId), 'Cancelled. Taking you back…', visit);
    });
    byId('connectConfirmBox').addEventListener('change', update);
    byId('connectLoginButton').addEventListener('click', () => showRequireLoginScreen('to connect an agent to your list'));
}
