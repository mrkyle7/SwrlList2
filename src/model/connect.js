import { scopeSummary, whenWords } from './apiTokens';

/**
 * Words and rules for connecting an AI agent with OAuth: the consent screen
 * (/connect/<id>) and Settings' "Connected agents". The server decides
 * everything (serverlib/oauth.js); this is only what the screens say and when
 * Connect may be pressed. Pure; tested in test/connect.test.js.
 */

/**
 * What the consent screen is shown, from GET /connect/<id>/details.
 *
 * @typedef {{
 *   client: {id: string, name: string, host: string, verified: boolean, kind: string, logoUri?: string},
 *   scopes: {scope: string, title: string, description: string, changes: string}[],
 *   needsSocialConfirm: boolean
 * }} ConnectRequest
 */

/**
 * An agent in Settings' list, from GET /api/v1/connections.
 *
 * @typedef {{id: string, clientId: string, name: string, host: string, logoUri?: string, verified: boolean, kind: string, scopes: string[], connectedAt?: string}} Connection
 */

/** The address of a consent screen: /connect/<id>. */
const CONNECT_PATH = /^\/connect\/([A-Za-z0-9_-]{8,64})\/?$/;

/**
 * @param {string} pathname
 * @return {string | undefined} the sign-in request's id
 */
export function connectIdFromPath(pathname) {
    const match = CONNECT_PATH.exec(pathname);
    return match ? match[1] : undefined;
}

/**
 * Whether Connect may be pressed: something is ticked, and for an agent we have
 * not verified, "swrl to friends" has been confirmed if it is ticked.
 *
 * @param {{selected: string[], needsSocialConfirm: boolean, socialConfirmed: boolean}} choice
 * @return {boolean}
 */
export function canConnect(choice) {
    if (choice.selected.length === 0) return false;
    if (choice.selected.includes('swrls:social') && choice.needsSocialConfirm && !choice.socialConfirmed) return false;
    return true;
}

/**
 * A line under a permission that cannot be put right afterwards.
 *
 * @param {string} changes the server's hint: none, reversible or irreversible
 * @return {string | undefined}
 */
export function changeNote(changes) {
    return changes === 'irreversible' ? "Can't be undone once sent" : undefined;
}

/**
 * "Verified by Swrl List" or a plain warning.
 *
 * @param {boolean} verified
 * @return {string}
 */
export function verifiedLabel(verified) {
    return verified ? 'Verified by Swrl List' : 'Not verified by Swrl List';
}

/**
 * The sentence above the permissions.
 *
 * @param {string} name
 * @return {string}
 */
export function introSentence(name) {
    return `${name} wants to use your Swrl List. Choose what it may do. You can disconnect it at any time in Settings.`;
}

/**
 * The hint under an agent in Settings: where it is from, what it may do, when it was connected.
 *
 * @param {Connection} connection
 * @param {Date} now
 * @return {string}
 */
export function connectionHint(connection, now) {
    const when = whenWords(connection.connectedAt, now);
    return [
        connection.host,
        verifiedLabel(connection.verified),
        scopeSummary(connection.scopes),
        when && `connected ${when}`
    ].filter(Boolean).join(' · ');
}
