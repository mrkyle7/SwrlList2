import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import express from 'express';
// @ts-ignore CommonJS module shared with server.js
import connectionsLib from '../serverlib/connections.js';
// @ts-ignore CommonJS module shared with server.js
import adapter from '../serverlib/oauthAdapter.js';
import { FakeFirestore } from './fakeAdminFirestore.js';

const GRANT_A = 'a'.repeat(43);
const GRANT_B = 'b'.repeat(43);

/** @type {FakeFirestore} */
let db;
/** @type {any} */
let server;
let base = '';
let enabled = true;

/** @param {string} uid @param {string} grantId @param {string} client */
function seedGrant(uid, grantId, client) {
    const grantDoc = adapter.docId('Grant', grantId);
    db.store.set('oauthArtifacts/' + grantDoc, {
        model: 'Grant', id: grantId, accountId: uid,
        payload: { jti: grantId, accountId: uid, clientId: client }, expiresAt: new Date(Date.UTC(2027, 5, 1))
    });
    db.store.set('oauthArtifacts/' + adapter.docId('GrantInfo', grantId), {
        model: 'GrantInfo', id: grantId, accountId: uid,
        payload: { clientId: client, name: 'Agent ' + grantId[0], host: new URL(client).host, verified: false, kind: 'public', scopes: ['swrls:read'], connectedAt: '2026-12-0' + (grantId[0] === 'a' ? '1' : '2') + 'T10:00:00.000Z' },
        expiresAt: new Date(Date.UTC(2027, 5, 1))
    });
    db.store.set('oauthArtifacts/' + adapter.docId('RefreshToken', 'rt-' + grantId[0]), {
        model: 'RefreshToken', id: 'rt-' + grantId[0], grantId, accountId: uid, payload: { grantId }, expiresAt: new Date(Date.UTC(2027, 5, 1))
    });
}

beforeAll(async () => {
    const app = express();
    app.use('/api/v1/connections', connectionsLib.connectionRoutes({
        getDb: () => db,
        get enabled() { return enabled; },
        now: () => Date.UTC(2026, 11, 9),
        getAuth: () => ({
            verifyIdToken: async (/** @type {string} */ token) => {
                if (token === 'kyle') return { uid: 'uid-kyle', firebase: { sign_in_provider: 'google.com' } };
                if (token === 'sam') return { uid: 'uid-sam', firebase: { sign_in_provider: 'password' } };
                if (token === 'anon') return { uid: 'anon', firebase: { sign_in_provider: 'anonymous' } };
                throw new Error('bad');
            }
        })
    }));
    server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port + '/api/v1/connections';
});

afterAll(async () => { await new Promise(resolve => server.close(resolve)); });

beforeEach(() => {
    enabled = true;
    db = new FakeFirestore();
    seedGrant('uid-kyle', GRANT_A, 'https://one.example.com/c.json');
    seedGrant('uid-kyle', GRANT_B, 'https://two.example.com/c.json');
    seedGrant('uid-sam', 'c'.repeat(43), 'https://three.example.com/c.json');
});

/** @param {string} path @param {string} [token] @param {string} [method] */
const call = (path, token, method = 'GET') => fetch(base + path, { method, headers: token ? { authorization: 'Bearer ' + token } : {} });

describe('/api/v1/connections', () => {
    it('lists only my agents, newest first', async () => {
        const response = await call('', 'kyle');
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('no-store');
        const body = await response.json();
        expect(body.enabled).toBe(true);
        expect(body.connections.map((/** @type {any} */ c) => c.host)).toEqual(['two.example.com', 'one.example.com']);
        expect(body.connections[0]).toMatchObject({ id: GRANT_B, name: 'Agent b', verified: false, kind: 'public', scopes: ['swrls:read'] });
        expect(JSON.stringify(body)).not.toContain('three.example.com');
    });

    it('needs a real, signed-in person', async () => {
        expect((await call('')).status).toBe(401);
        expect((await call('', 'nonsense')).status).toBe(401);
        expect((await call('', 'anon')).status).toBe(403);
    });

    it('disconnects an agent and everything it holds', async () => {
        expect((await call('/' + GRANT_A, 'kyle', 'DELETE')).status).toBe(204);
        const left = [...db.store.keys()].map(decodeURIComponent).join(' ');
        expect(left).not.toContain(GRANT_A);
        expect(left).not.toContain('RefreshToken:rt-a');
        expect(left).toContain(GRANT_B);
        expect((await (await call('', 'kyle')).json()).connections).toHaveLength(1);
    });

    it("cannot disconnect someone else's agent, or an id that is not a grant", async () => {
        expect((await call('/' + 'c'.repeat(43), 'kyle', 'DELETE')).status).toBe(404);
        expect((await call('/' + GRANT_A, 'sam', 'DELETE')).status).toBe(404);
        expect((await call('/..%2F..%2FapiTokens%2Fx', 'kyle', 'DELETE')).status).toBe(404);
        expect((await call('/nope', 'kyle', 'DELETE')).status).toBe(404);
        expect([...db.store.keys()].map(decodeURIComponent).join(' ')).toContain(GRANT_A);
    });

    it('is an empty list, and nothing to disconnect, while OAuth is switched off', async () => {
        enabled = false;
        expect(await (await call('', 'kyle')).json()).toEqual({ enabled: false, connections: [] });
        expect((await call('/' + GRANT_A, 'kyle', 'DELETE')).status).toBe(404);
    });
});
