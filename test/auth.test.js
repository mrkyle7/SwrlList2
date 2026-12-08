import { describe, it, expect, vi } from 'vitest';
// @ts-ignore CommonJS module shared with server.js
import auth from '../serverlib/auth.js';
import { FakeFirestore, FakeTimestamp, fakeFieldValue } from './fakeAdminFirestore.js';

const {
    generateToken, hashToken, isTokenFormat, cleanScopes, cleanTokenLabel, hasScope, bearer,
    createToken, listTokens, revokeToken, requirePat, requireFirebaseUser, RateLimit, MAX_ACTIVE_TOKENS, LAST_USED_EVERY_MS
} = auth;

/** A minimal Express response that records what was sent. */
function fakeResponse() {
    const res = {
        statusCode: 200, body: undefined, headers: {},
        status(code) { res.statusCode = code; return res; },
        json(body) { res.body = body; return res; },
        setHeader(name, value) { res.headers[name] = value; },
        end() { return res; }
    };
    return res;
}

/**
 * @param {Function} middleware
 * @param {Object} headers
 */
async function run(middleware, headers) {
    const req = { headers };
    const res = fakeResponse();
    const next = vi.fn();
    await middleware(req, res, next);
    return { req, res, next };
}

describe('tokens', () => {
    it('look like swrl_pat_ and 64 hex characters, and never repeat', () => {
        const a = generateToken();
        const b = generateToken();
        expect(a).toMatch(/^swrl_pat_[0-9a-f]{64}$/);
        expect(isTokenFormat(a)).toBe(true);
        expect(a).not.toBe(b);
        expect(isTokenFormat('swrl_pat_' + 'g'.repeat(64))).toBe(false);
        expect(isTokenFormat('swrl_pat_abc')).toBe(false);
        expect(isTokenFormat(undefined)).toBe(false);
    });

    it('are stored by their SHA-256', async () => {
        const token = 'swrl_pat_' + '0'.repeat(64);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
        expect(hashToken(token)).toBe([...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join(''));
        expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    });

    it('read the bearer from an Authorization header', () => {
        expect(bearer('Bearer abc')).toBe('abc');
        expect(bearer('bearer  abc ')).toBe('abc');
        expect(bearer('Basic abc')).toBeUndefined();
        expect(bearer(undefined)).toBeUndefined();
    });
});

describe('scopes and labels', () => {
    it('keeps known scopes once, in a fixed order, and refuses anything else', () => {
        expect(cleanScopes(['swrls:social', 'swrls:read', 'swrls:read'])).toEqual(['swrls:read', 'swrls:social']);
        expect(cleanScopes(['swrls:read', 'swrls:admin'])).toBeUndefined();
        expect(cleanScopes([])).toBeUndefined();
        expect(cleanScopes('swrls:read')).toBeUndefined();
    });

    it('checks a scope', () => {
        expect(hasScope(['swrls:read'], 'swrls:read')).toBe(true);
        expect(hasScope(['swrls:read'], 'swrls:write')).toBe(false);
        expect(hasScope(undefined, 'swrls:read')).toBe(false);
    });

    it('cleans a token name', () => {
        expect(cleanTokenLabel('  My   assistant ')).toBe('My assistant');
        expect(cleanTokenLabel('')).toBeUndefined();
        expect(cleanTokenLabel('x'.repeat(61))).toBeUndefined();
        expect(cleanTokenLabel(5)).toBeUndefined();
    });
});

describe('making, listing and revoking', () => {
    it('stores only the hash, never the token', async () => {
        const db = new FakeFirestore();
        const made = await createToken(db, 'alice', { label: 'Assistant', scopes: ['swrls:read'] }, fakeFieldValue);
        expect('token' in made && made.token).toMatch(/^swrl_pat_/);
        if (!('token' in made)) return;
        expect(made.id).toBe(hashToken(made.token));
        const stored = db.data('apiTokens/' + made.id);
        expect(stored).toMatchObject({ uid: 'alice', label: 'Assistant', scopes: ['swrls:read'], revoked: false, lastUsedAt: null });
        expect(JSON.stringify([...db.store.entries()])).not.toContain(made.token);
    });

    it('refuses a token past the limit, not counting revoked ones', async () => {
        const seed = {};
        for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) seed[`apiTokens/${'a'.repeat(63)}${i.toString(16)}`] = { uid: 'alice', revoked: i === 0 };
        const db = new FakeFirestore(seed);
        const first = await createToken(db, 'alice', { label: 'One more', scopes: ['swrls:read'] }, fakeFieldValue);
        expect('token' in first).toBe(true);
        const second = await createToken(db, 'alice', { label: 'Too many', scopes: ['swrls:read'] }, fakeFieldValue);
        expect(second).toMatchObject({ status: 409 });
    });

    it('lists my own tokens that are not revoked, newest first, without hashes of others', async () => {
        const db = new FakeFirestore({
            ['apiTokens/' + '1'.repeat(64)]: { uid: 'alice', label: 'Old', scopes: ['swrls:read'], createdAt: new FakeTimestamp(1000), revoked: false },
            ['apiTokens/' + '2'.repeat(64)]: { uid: 'alice', label: 'New', scopes: ['swrls:read', 'swrls:write'], createdAt: new FakeTimestamp(2000), lastUsedAt: new FakeTimestamp(3000), revoked: false },
            ['apiTokens/' + '3'.repeat(64)]: { uid: 'alice', label: 'Gone', scopes: [], createdAt: new FakeTimestamp(4000), revoked: true },
            ['apiTokens/' + '4'.repeat(64)]: { uid: 'bob', label: 'Bob', scopes: [], createdAt: new FakeTimestamp(5000), revoked: false }
        });
        const list = await listTokens(db, 'alice');
        expect(list.map(t => t.label)).toEqual(['New', 'Old']);
        expect(list[0]).toEqual({ id: '2'.repeat(64), label: 'New', scopes: ['swrls:read', 'swrls:write'],
            createdAt: new Date(2000).toISOString(), lastUsedAt: new Date(3000).toISOString() });
    });

    it('revokes only my own token', async () => {
        const id = '5'.repeat(64);
        const db = new FakeFirestore({ ['apiTokens/' + id]: { uid: 'alice', revoked: false } });
        expect(await revokeToken(db, 'bob', id, fakeFieldValue)).toBe(false);
        expect(db.data('apiTokens/' + id).revoked).toBe(false);
        expect(await revokeToken(db, 'alice', 'not-a-hash', fakeFieldValue)).toBe(false);
        expect(await revokeToken(db, 'alice', id, fakeFieldValue)).toBe(true);
        expect(db.data('apiTokens/' + id).revoked).toBe(true);
    });
});

describe('requirePat', () => {
    const token = 'swrl_pat_' + 'ab'.repeat(32);
    const seeded = (extra = {}) => new FakeFirestore({
        ['apiTokens/' + hashToken(token)]: { uid: 'alice', scopes: ['swrls:read', 'nonsense'], revoked: false, lastUsedAt: null, ...extra }
    });

    it('refuses a missing, malformed, unknown or revoked token with a plain 401', async () => {
        const db = seeded();
        const middleware = requirePat(() => db, fakeFieldValue);
        for (const header of [undefined, 'Bearer nope', 'Bearer swrl_pat_' + 'cd'.repeat(32), token]) {
            const { res, next } = await run(middleware, { authorization: header });
            expect(next).not.toHaveBeenCalled();
            expect(res.statusCode).toBe(401);
            expect(res.headers['WWW-Authenticate']).toContain('Bearer');
        }
        const revoked = requirePat(() => seeded({ revoked: true }), fakeFieldValue);
        const { res, next } = await run(revoked, { authorization: 'Bearer ' + token });
        expect(next).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(401);
    });

    it('lets a good token through with its uid and its known scopes', async () => {
        const db = seeded();
        const { req, next } = await run(requirePat(() => db, fakeFieldValue), { authorization: 'Bearer ' + token });
        expect(next).toHaveBeenCalled();
        expect(req.uid).toBe('alice');
        expect(req.scopes).toEqual(['swrls:read']);
        expect(req.tokenId).toBe(hashToken(token));
    });

    it('notes when a token was used, but not on every call', async () => {
        let now = Date.UTC(2026, 11, 8);
        const db = seeded();
        db.now = now;
        const middleware = requirePat(() => db, fakeFieldValue, { now: () => now });
        await run(middleware, { authorization: 'Bearer ' + token });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(db.writes.filter(w => w.op === 'update')).toHaveLength(1);
        now += LAST_USED_EVERY_MS - 1000;
        await run(middleware, { authorization: 'Bearer ' + token });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(db.writes.filter(w => w.op === 'update')).toHaveLength(1);
        now += 2000;
        await run(middleware, { authorization: 'Bearer ' + token });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(db.writes.filter(w => w.op === 'update')).toHaveLength(2);
    });
});

describe('requireFirebaseUser', () => {
    const authWith = (decoded) => () => ({ verifyIdToken: async (t) => { if (t !== 'good') throw new Error('bad'); return decoded; } });

    it('accepts a signed-in user', async () => {
        const { req, next } = await run(requireFirebaseUser(authWith({ uid: 'alice', firebase: { sign_in_provider: 'google.com' } })), { authorization: 'Bearer good' });
        expect(next).toHaveBeenCalled();
        expect(req.uid).toBe('alice');
    });

    it('refuses anonymous users, bad tokens and personal access tokens', async () => {
        const anonymous = await run(requireFirebaseUser(authWith({ uid: 'anon', firebase: { sign_in_provider: 'anonymous' } })), { authorization: 'Bearer good' });
        expect(anonymous.res.statusCode).toBe(403);
        const bad = await run(requireFirebaseUser(authWith({ uid: 'alice' })), { authorization: 'Bearer bad' });
        expect(bad.res.statusCode).toBe(401);
        const pat = await run(requireFirebaseUser(authWith({ uid: 'alice' })), { authorization: 'Bearer ' + generateToken() });
        expect(pat.res.statusCode).toBe(401);
        expect(pat.next).not.toHaveBeenCalled();
    });
});

describe('RateLimit', () => {
    it('allows so many a minute per key', () => {
        let now = 0;
        const limit = new RateLimit(2, () => now);
        expect([limit.take('a'), limit.take('a'), limit.take('a'), limit.take('b')]).toEqual([true, true, false, true]);
        now = 60000;
        expect(limit.take('a')).toBe(true);
    });
});
