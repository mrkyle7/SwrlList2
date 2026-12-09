import { callServer } from './serverCall';

/**
 * The calls behind "Connected agents" (Settings) and the consent screen
 * (/connect/<id>): AI agents a person has let into their list with OAuth
 * (serverlib/oauth.js, serverlib/connections.js). All are signed in with the
 * person's Firebase ID token (`callServer`).
 */

/**
 * @return {Promise<{enabled: boolean, connections: import('../model/connect').Connection[]}>}
 */
export async function listConnections() {
    const answer = await callServer('GET', '/api/v1/connections');
    return { enabled: !!(answer && answer.enabled), connections: (answer && answer.connections) || [] };
}

/**
 * Cuts an agent off: its next request is refused.
 *
 * @param {string} id
 * @return {Promise<void>}
 */
export async function disconnectAgent(id) {
    await callServer('DELETE', '/api/v1/connections/' + encodeURIComponent(id));
}

/**
 * What an agent is asking for, for the consent screen.
 *
 * @param {string} uid the sign-in request's id (from the address)
 * @return {Promise<import('../model/connect').ConnectRequest>}
 */
export function loadConnectRequest(uid) {
    return callServer('GET', `/connect/${encodeURIComponent(uid)}/details`);
}

/**
 * @param {string} uid
 * @param {string[]} scopes what the person allowed
 * @param {boolean} confirmSocial they confirmed "swrl to friends" for an agent we have not verified
 * @return {Promise<{redirectTo: string}>} where to send the browser: back to the agent
 */
export function approveConnect(uid, scopes, confirmSocial) {
    return callServer('POST', `/connect/${encodeURIComponent(uid)}/approve`, { scopes, ...(confirmSocial ? { confirmSocial: true } : {}) });
}

/**
 * @param {string} uid
 * @return {Promise<{redirectTo: string}>}
 */
export function denyConnect(uid) {
    return callServer('POST', `/connect/${encodeURIComponent(uid)}/deny`, {});
}
