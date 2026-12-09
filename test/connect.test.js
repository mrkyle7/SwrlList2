import { describe, it, expect } from 'vitest';
import { connectIdFromPath, canConnect, changeNote, verifiedLabel, introSentence, connectionHint } from '../src/model/connect.js';
import { TOKEN_SCOPES } from '../src/model/apiTokens.js';
// @ts-ignore CommonJS module shared with server.js
import scopes from '../serverlib/oauthScopes.js';

describe('the consent screen address', () => {
    it('reads the id from /connect/<id> only', () => {
        expect(connectIdFromPath('/connect/AbC123_-xyzXYZ')).toBe('AbC123_-xyzXYZ');
        expect(connectIdFromPath('/connect/AbC123_-xyzXYZ/')).toBe('AbC123_-xyzXYZ');
        for (const bad of ['/connect', '/connect/', '/connect/short', '/connect/a b c d e f g h', '/connect/abcdefgh/details', '/settings', '/connect/abcdefgh?x=1']) {
            expect(connectIdFromPath(bad)).toBeUndefined();
        }
    });
});

describe('when Connect may be pressed', () => {
    it('needs at least one permission', () => {
        expect(canConnect({ selected: [], needsSocialConfirm: false, socialConfirmed: false })).toBe(false);
        expect(canConnect({ selected: ['swrls:read'], needsSocialConfirm: false, socialConfirmed: false })).toBe(true);
    });

    it('makes the person confirm "swrl to friends" for an agent that is not verified', () => {
        const base = { selected: ['swrls:read', 'swrls:social'], needsSocialConfirm: true };
        expect(canConnect({ ...base, socialConfirmed: false })).toBe(false);
        expect(canConnect({ ...base, socialConfirmed: true })).toBe(true);
        // not asking for it, or leaving it unticked, needs no confirmation
        expect(canConnect({ selected: ['swrls:read'], needsSocialConfirm: true, socialConfirmed: false })).toBe(true);
    });
});

describe('the words', () => {
    it('warns about what cannot be undone', () => {
        expect(changeNote('irreversible')).toMatch(/undone/);
        expect(changeNote('reversible')).toBeUndefined();
        expect(changeNote('none')).toBeUndefined();
    });

    it('says whether an agent is verified, in words and not colour alone', () => {
        expect(verifiedLabel(true)).toBe('Verified by Swrl List');
        expect(verifiedLabel(false)).toBe('Not verified by Swrl List');
    });

    it('introduces the agent by name', () => {
        expect(introSentence('Muse')).toMatch(/^Muse wants to use your Swrl List/);
    });

    it("describes an agent in Settings", () => {
        const now = new Date(2026, 11, 9, 12);
        const hint = connectionHint({ id: 'g', clientId: 'https://muse.meta.com/c.json', name: 'Muse', host: 'muse.meta.com', verified: true, kind: 'poppy', scopes: ['swrls:read', 'swrls:write'], connectedAt: new Date(2026, 11, 8, 12).toISOString() }, now);
        expect(hint).toBe('muse.meta.com · Verified by Swrl List · Can see your list and add and change · connected yesterday');
        expect(connectionHint({ id: 'g', clientId: 'x', name: 'x', host: 'x.example', verified: false, kind: 'public', scopes: ['swrls:read'] }, now))
            .toBe('x.example · Not verified by Swrl List · Can see your list');
    });
});

describe('the scopes the screens know', () => {
    it('are the ones the server offers, in the same order', () => {
        expect(TOKEN_SCOPES.map(scope => scope.id)).toEqual(scopes.SCOPES);
        expect(Object.keys(scopes.SCOPE_INFO)).toEqual(scopes.SCOPES);
    });
});
