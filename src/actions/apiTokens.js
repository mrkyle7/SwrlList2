import { callServer } from './serverCall';

/**
 * The Settings screen's calls to the server for personal access tokens
 * (serverlib/auth.js, /api/v1/tokens), through `callServer`.
 */

/**
 * @param {string} method
 * @param {string} path after /api/v1/tokens
 * @param {Object} [body]
 * @return {Promise<any>} the answer's JSON, or undefined for an empty one
 */
function call(method, path, body) {
    return callServer(method, '/api/v1/tokens' + path, body);
}

/** @return {Promise<import('../model/apiTokens').ApiTokenInfo[]>} */
export async function listApiTokens() {
    const answer = await call('GET', '');
    return (answer && answer.tokens) || [];
}

/**
 * @param {string} label
 * @param {string[]} scopes
 * @return {Promise<{token: string, id: string, label: string, scopes: string[]}>} the token, shown once
 */
export function createApiToken(label, scopes) {
    return call('POST', '', { label, scopes });
}

/**
 * @param {string} id
 * @return {Promise<void>}
 */
export async function revokeApiToken(id) {
    await call('DELETE', '/' + encodeURIComponent(id));
}
