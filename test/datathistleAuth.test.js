// @ts-nocheck fakes for server code (Buffer, loose option objects)
import { describe, it, expect } from 'vitest';
// @ts-ignore CommonJS server code
import auth from '../serverlib/datathistleAuth.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 2);
/** @param {number} expiresInDays @param {string} [tag] */
const jwt = (expiresInDays, tag = 'a') => {
    const part = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${part({ alg: 'HS256' })}.${part({ exp: Math.round((NOW + expiresInDays * DAY) / 1000), tag })}.sig`;
};

/** A keeper with fake Secret Manager and Auth API. */
function keeper({ initial, stored, refreshAnswer, refreshToken } = {}) {
    const calls = { refresh: [], saved: [], logs: [] };
    const store = { value: stored, version: '3' };
    const k = new auth.TokenKeeper({
        initial,
        refreshToken,
        readLatest: async () => store.value === undefined ? undefined : { value: store.value, version: store.version },
        save: async (value, replaces) => { calls.saved.push({ value: JSON.parse(value), replaces }); store.value = value; store.version = '4'; return '4'; },
        refresh: async token => { calls.refresh.push(token); return typeof refreshAnswer === 'function' ? refreshAnswer(token) : refreshAnswer; },
        now: () => NOW,
        log: message => calls.logs.push(message)
    });
    return { k, calls, store };
}

describe('Data Thistle tokens', () => {
    it('reads a JWT expiry, and stored values in both forms', () => {
        expect(auth.jwtExpiry(jwt(30))).toBe(NOW + 30 * DAY);
        expect(auth.jwtExpiry('not a jwt')).toBeUndefined();
        expect(auth.parseStored('not-set')).toEqual({});
        expect(auth.parseStored('')).toEqual({});
        expect(auth.parseStored('abc.def.ghi')).toEqual({ access: 'abc.def.ghi' });
        expect(auth.parseStored(JSON.stringify({ access: 'A', refresh: 'R', seed: 's' }))).toEqual({ access: 'A', refresh: 'R', seed: 's' });
        expect(auth.parseStored('{broken')).toEqual({});
    });

    it('is due a week before the access token expires', () => {
        expect(auth.needsRefresh({ access: jwt(30) }, NOW)).toBe(false);
        expect(auth.needsRefresh({ access: jwt(8) }, NOW)).toBe(false);
        expect(auth.needsRefresh({ access: jwt(6) }, NOW)).toBe(true);
        expect(auth.needsRefresh({ access: jwt(-1) }, NOW)).toBe(true);
        expect(auth.needsRefresh({}, NOW)).toBe(true);
        expect(auth.needsRefresh({ access: 'opaque' }, NOW)).toBe(false);
    });

    it('uses a fresh token without calling anything', async () => {
        const access = jwt(20);
        const { k, calls } = keeper({ initial: JSON.stringify({ access, refresh: 'R1' }) });
        expect(await k.accessToken()).toBe(access);
        expect(calls.refresh).toEqual([]);
    });

    it('renews a token that is due, keeps the new refresh token and the seed, and stores the pair', async () => {
        const fresh = jwt(30, 'new');
        const initial = JSON.stringify({ access: jwt(3), refresh: 'R1', seed: 'abc' });
        const { k, calls, store } = keeper({ initial, stored: initial, refreshAnswer: { status: 200, json: { accessToken: fresh, refreshToken: 'R2' } } });
        expect(await k.accessToken()).toBe(fresh);
        expect(calls.refresh).toEqual(['R1']);
        expect(calls.saved).toEqual([{ value: { access: fresh, refresh: 'R2', seed: 'abc' }, replaces: '3' }]);
        // the next renewal uses the new refresh token and replaces the new version
        k.tokens = { ...k.tokens, access: jwt(2) };
        store.value = JSON.stringify(k.tokens);
        calls.refresh.length = 0;
        await k.accessToken();
        expect(calls.refresh).toEqual(['R2']);
        expect(calls.saved[1].replaces).toBe('4');
    });

    it('takes a newer pair another instance stored instead of refreshing', async () => {
        const theirs = jwt(29, 'theirs');
        const { k, calls } = keeper({ initial: JSON.stringify({ access: jwt(2), refresh: 'OLD' }), stored: JSON.stringify({ access: theirs, refresh: 'NEW' }) });
        expect(await k.accessToken()).toBe(theirs);
        expect(k.tokens.refresh).toBe('NEW');
        expect(calls.refresh).toEqual([]);
    });

    it('refreshes once when many requests arrive together', async () => {
        let n = 0;
        const { k, calls } = keeper({ initial: JSON.stringify({ access: jwt(1), refresh: 'R1' }), refreshAnswer: () => ({ status: 200, json: { accessToken: jwt(30, String(++n)), refreshToken: 'R' + (n + 1) } }) });
        const tokens = await Promise.all([k.accessToken(), k.accessToken(), k.accessToken()]);
        expect(calls.refresh.length).toBe(1);
        expect(new Set(tokens).size).toBe(1);
    });

    it('renews when Data Thistle refuses a token that looked fine, and gives a different one to retry with', async () => {
        const used = jwt(20, 'revoked');
        const fresh = jwt(30, 'fresh');
        const { k, calls } = keeper({ initial: JSON.stringify({ access: used, refresh: 'R1' }), refreshAnswer: { status: 200, json: { accessToken: fresh, refreshToken: 'R2' } } });
        expect(await k.refused(used)).toBe(fresh);
        expect(calls.refresh).toEqual(['R1']);
    });

    it('says what to do when the refresh token is refused, and does not hammer the Auth API', async () => {
        const { k, calls } = keeper({ initial: JSON.stringify({ access: jwt(-2), refresh: 'DEAD' }), refreshAnswer: { status: 401, json: {} } });
        expect(await k.accessToken()).toBeUndefined(); // expired: not worth a request
        await k.accessToken();
        expect(calls.refresh.length).toBe(1);
        expect(calls.logs.some(l => /DATATHISTLE_REFRESH_TOKEN/.test(l))).toBe(true);
        expect(calls.saved).toEqual([]);
    });

    it('still works with a plain token and no refresh token (it just cannot renew)', async () => {
        const access = jwt(3);
        const { k, calls } = keeper({ initial: access });
        expect(k.configured()).toBe(true);
        expect(await k.accessToken()).toBe(access);
        expect(calls.refresh).toEqual([]);
        expect(calls.logs.some(l => /no refresh token/.test(l))).toBe(true);
    });

    it('a refresh token alone (local runs) gets an access token', async () => {
        const fresh = jwt(30);
        const { k } = keeper({ initial: undefined, refreshToken: 'R1', refreshAnswer: { status: 200, json: { accessToken: fresh, refreshToken: 'R2' } } });
        expect(k.configured()).toBe(true);
        expect(await k.accessToken()).toBe(fresh);
    });

    it('is not configured with only the placeholder', () => {
        expect(keeper({ initial: 'not-set' }).k.configured()).toBe(false);
    });

    it('keeps the renewed pair in memory when it cannot be stored', async () => {
        const fresh = jwt(30);
        const k = new auth.TokenKeeper({
            initial: JSON.stringify({ access: jwt(1), refresh: 'R1' }),
            readLatest: async () => { throw new Error('no metadata server'); },
            save: async () => { throw new Error('no metadata server'); },
            refresh: async () => ({ status: 200, json: { accessToken: fresh, refreshToken: 'R2' } }),
            now: () => NOW,
            log: () => {}
        });
        expect(await k.accessToken()).toBe(fresh);
        expect(k.tokens.refresh).toBe('R2');
    });
});
