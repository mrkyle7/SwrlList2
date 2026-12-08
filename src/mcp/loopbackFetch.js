/**
 * `fetch` for the server's copy of the app's search code (src/mcp/swrlLib.js,
 * built by webpack into dist-server/swrlLib.cjs). The app asks its own server
 * for third-party data with relative URLs ("/api/v1/tmdb/..."); on the server
 * those go to the same Express app over loopback, so the MCP tools get the
 * same keys, caches, daily caps and cooldowns as the app. Absolute URLs (Open
 * Library) are fetched as they are.
 *
 * webpack's ProvidePlugin puts this in place of every free `fetch` in that
 * bundle only; the browser bundle and server.js keep the real one.
 */

let base = 'http://127.0.0.1:8080';

/**
 * @param {string} url where the server listens, e.g. http://127.0.0.1:8080
 */
export function setApiBase(url) {
    base = url.replace(/\/+$/, '');
}

/**
 * @param {string | URL | Request} input
 * @param {RequestInit} [init]
 * @return {Promise<Response>}
 */
export function loopbackFetch(input, init) {
    const target = typeof input === 'string' && input.startsWith('/') ? base + input : input;
    return globalThis.fetch(target, init);
}
