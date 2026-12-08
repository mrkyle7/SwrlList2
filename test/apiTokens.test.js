import { describe, it, expect } from 'vitest';
import { scopeSummary, whenWords, tokenHint, TOKEN_SCOPES } from '../src/model/apiTokens.js';
// @ts-ignore CommonJS module shared with server.js
import auth from '../serverlib/auth.js';

describe('API token wording', () => {
    it('lists the same scopes as the server, in its order', () => {
        expect(TOKEN_SCOPES.map(s => s.id)).toEqual(auth.SCOPES);
    });

    it('says what a token may do', () => {
        expect(scopeSummary(['swrls:read'])).toBe('Can see your list');
        expect(scopeSummary(['swrls:social', 'swrls:read'])).toBe('Can see your list and swrl to friends');
        expect(scopeSummary(['swrls:read', 'swrls:write', 'swrls:social'])).toBe('Can see your list, add and change and swrl to friends');
        expect(scopeSummary([])).toBe('Can do nothing');
    });

    it('says when, in plain words', () => {
        const now = new Date(2026, 11, 8, 12);
        expect(whenWords(new Date(2026, 11, 8, 1).toISOString(), now)).toBe('today');
        expect(whenWords(new Date(2026, 11, 7, 23).toISOString(), now)).toBe('yesterday');
        expect(whenWords(new Date(2026, 11, 5).toISOString(), now)).toBe('3 days ago');
        expect(whenWords(new Date(2026, 10, 1).toISOString(), now)).toBe('1 Nov 2026');
        expect(whenWords(undefined, now)).toBeUndefined();
        expect(whenWords('nonsense', now)).toBeUndefined();
    });

    it('puts it together under the token\'s name', () => {
        const now = new Date(2026, 11, 8, 12);
        expect(tokenHint({ id: 'x', label: 'A', scopes: ['swrls:read'], createdAt: new Date(2026, 11, 8, 9).toISOString() }, now))
            .toBe('Can see your list · made today · never used');
        expect(tokenHint({ id: 'x', label: 'A', scopes: ['swrls:write'], createdAt: new Date(2026, 10, 1).toISOString(), lastUsedAt: new Date(2026, 11, 7, 9).toISOString() }, now))
            .toBe('Can add and change · made 1 Nov 2026 · last used yesterday');
    });
});
