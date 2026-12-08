/**
 * Personal access tokens, as the Settings screen shows them ("AI & API
 * tokens"). The server makes, lists and revokes them (serverlib/auth.js,
 * /api/v1/tokens); this is only the wording. Pure; tested in
 * test/apiTokens.test.js.
 */

/** @typedef {'swrls:read' | 'swrls:write' | 'swrls:social'} TokenScope */

/**
 * A token as GET /api/v1/tokens lists it (never the token itself).
 *
 * @typedef {{id: string, label: string, scopes: string[], createdAt?: string, lastUsedAt?: string}} ApiTokenInfo
 */

/** Every scope, in the order the screen lists them, with the words it uses. */
export const TOKEN_SCOPES = Object.freeze([
    { id: 'swrls:read', short: 'see your list' },
    { id: 'swrls:write', short: 'add and change' },
    { id: 'swrls:social', short: 'swrl to friends' }
]);

/**
 * "Can see your list, add and change": what a token may do, in a few words.
 *
 * @param {string[]} scopes
 * @return {string}
 */
export function scopeSummary(scopes) {
    const words = TOKEN_SCOPES.filter(scope => (scopes || []).includes(scope.id)).map(scope => scope.short);
    if (words.length === 0) return 'Can do nothing';
    const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
    return 'Can ' + list;
}

/**
 * "today", "yesterday", "3 days ago", "8 Dec 2026".
 *
 * @param {string | undefined} iso
 * @param {Date} now
 * @return {string | undefined}
 */
export function whenWords(iso, now) {
    if (!iso) return undefined;
    const date = new Date(iso);
    if (isNaN(date.getTime())) return undefined;
    const day = (/** @type {Date} */ d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    const days = Math.round((day(now) - day(date)) / 86400000);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 7) return `${days} days ago`;
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * The hint under a token's name: what it may do, when it was made and last used.
 *
 * @param {ApiTokenInfo} token
 * @param {Date} now
 * @return {string}
 */
export function tokenHint(token, now) {
    const made = whenWords(token.createdAt, now);
    const used = whenWords(token.lastUsedAt, now);
    return [scopeSummary(token.scopes), made && `made ${made}`, used ? `last used ${used}` : 'never used'].filter(Boolean).join(' · ');
}
