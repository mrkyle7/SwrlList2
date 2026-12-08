import { getAuth } from 'firebase/auth';

/**
 * The Settings screen's calls to the server for personal access tokens
 * (serverlib/auth.js): signed in with the person's Firebase ID token, never
 * cached. Only a signed-in, non-anonymous person can use them.
 *
 * Uses Firebase Auth's own user, once Auth has answered: straight after start
 * `swrlUser` may still be the copy saved on the device (firebase/bootCache.js),
 * which cannot make an ID token.
 */

/**
 * @param {string} method
 * @param {string} path after /api/v1/tokens
 * @param {Object} [body]
 * @return {Promise<any>} the answer's JSON, or undefined for an empty one
 */
async function call(method, path, body) {
    const auth = getAuth();
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user || user.isAnonymous) throw new Error('Log in first');
    const idToken = await user.getIdToken();
    const response = await fetch('/api/v1/tokens' + path, {
        method,
        headers: { 'Authorization': 'Bearer ' + idToken, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store'
    });
    const json = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (!response.ok) throw new Error((json && json.error) || `The server answered ${response.status}`);
    return json;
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
