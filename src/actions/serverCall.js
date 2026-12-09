import { getAuth } from 'firebase/auth';

/**
 * A call to one of our own server's signed-in routes (personal access tokens,
 * connected agents, the consent screen): carries the person's Firebase ID token,
 * is never cached, and turns the server's `{error}` into an Error with its words.
 * Only a signed-in, non-anonymous person can use it.
 *
 * Uses Firebase Auth's own user, once Auth has answered: straight after start
 * `swrlUser` may still be the copy saved on the device (firebase/bootCache.js),
 * which cannot make an ID token.
 *
 * @param {string} method
 * @param {string} url
 * @param {Object} [body]
 * @return {Promise<any>} the answer's JSON, or undefined for an empty one
 */
export async function callServer(method, url, body) {
    const auth = getAuth();
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user || user.isAnonymous) throw new Error('Log in first');
    const idToken = await user.getIdToken();
    const response = await fetch(url, {
        method,
        headers: { 'Authorization': 'Bearer ' + idToken, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store'
    });
    const json = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (!response.ok) {
        const error = new Error((json && (json.error || json.message)) || `The server answered ${response.status}`);
        // @ts-ignore the status lets a screen tell "expired" from "try again"
        error.status = response.status;
        throw error;
    }
    return json;
}
