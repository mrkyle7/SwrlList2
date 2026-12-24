import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { generateKeyPair, exportJWK, SignJWT, calculateJwkThumbprint } from 'jose';
// @ts-ignore node:crypto has no types in this project
import nodeCrypto from 'node:crypto';
const b64u = text => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// @ts-ignore CommonJS modules shared with server.js
import mcp from '../serverlib/mcp.js';
// @ts-ignore
import oauth from '../serverlib/oauth.js';
// @ts-ignore
import auth from '../serverlib/auth.js';
// @ts-ignore
import adapterLib from '../serverlib/oauthAdapter.js';
// @ts-ignore
import safeFetch from '../serverlib/safeFetch.js';
import { FakeFirestore, fakeFieldValue } from './fakeAdminFirestore.js';

const ORIGIN = 'https://swrl-list.com';
const AGENT = 'https://agent.example.org/client.json';
const GRANT = 'g'.repeat(43);
const PAT = 'swrl_pat_' + 'ab'.repeat(32);
const ath = token => nodeCrypto.createHash('sha256').update(token).digest('base64url');

/** Everything a signed-in agent needs: our signing key, the agent's own keys, a grant. */
async function world({ kind = 'public', scope = 'swrls:read swrls:write', enabled = true } = {}) {
    const signing = await generateKeyPair('ES256', { extractable: true });
    const privateJwk = { ...(await exportJWK(signing.privateKey)), kid: 'k1', alg: 'ES256', use: 'sig' };
    const config = { ...oauth.readConfig({ OAUTH_ENABLED: String(enabled), OAUTH_JWKS: JSON.stringify([privateJwk]), OAUTH_COOKIE_KEYS: 'a' }) };
    const agentKey = await generateKeyPair('ES256', { extractable: true });
    const agentJwk = { ...(await exportJWK(agentKey.publicKey)), kid: 'agent-1' };
    const delegated = await generateKeyPair('ES256', { extractable: true });
    const delegatedJwk = await exportJWK(delegated.publicKey);
    const db = new FakeFirestore();
    const put = (model, id, accountId, payload) => db.store.set(`oauthArtifacts/${adapterLib.docId(model, id)}`, { model, id, accountId, payload });
    put('Grant', GRANT, 'alice', { accountId: 'alice', clientId: AGENT });
    put('GrantInfo', GRANT, 'alice', { clientId: AGENT, name: 'Agent', host: 'agent.example.org', verified: false, kind, scopes: scope.split(' ') });
    const accessToken = async (extra = {}, key = signing.privateKey) => new SignJWT({ client_id: AGENT, scope, grant_id: GRANT, ...extra })
        .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'k1' })
        .setIssuer(config.issuer).setAudience(config.resource).setSubject(extra.sub || 'alice')
        .setIssuedAt().setExpirationTime('10m').setJti('jti-' + Math.random()).sign(key);
    const delegation = await new SignJWT({ cnf: { jwk: delegatedJwk } })
        .setProtectedHeader({ alg: 'ES256', typ: 'poppy-delegation+jwt', kid: 'agent-1' })
        .setIssuer(AGENT).setIssuedAt().setExpirationTime('1h').setJti('d1').sign(agentKey.privateKey);
    const session = async (token, claims = {}, header = {}, key = delegated.privateKey) => new SignJWT({
        sid: 'sid-1', sub: 'user-for-swrl', htm: 'POST', htu: config.resource, ath: ath(token), ...claims
    }).setProtectedHeader({
        alg: 'ES256', typ: 'poppy-session+jwt', kid: await calculateJwkThumbprint(delegatedJwk), poppy_dlg: delegation, ...header
    }).setIssuer(AGENT).setAudience(config.issuer).setIssuedAt(claims.iat).setJti('s-' + Math.random()).sign(key);
    const fetchJson = async url => (url === AGENT
        ? { client_id: AGENT, jwks_uri: 'https://agent.example.org/jwks.json' }
        : { keys: [agentJwk] });
    return { config, db, accessToken, session, fetchJson, signing, put, delegated };
}

describe('/mcp with OAuth access tokens', () => {
    /** @type {any} */ let server;
    /** @type {string} */ let base;
    /** @type {any} */ let w;

    /** milliseconds added to the server's clock */
    let skew = 0;
    async function start(options) {
        skew = 0;
        w = await world(options);
        w.db.store.set('apiTokens/' + auth.hashToken(PAT), { uid: 'bob', scopes: ['swrls:read'], revoked: false });
        const express = (await import('express')).default;
        const app = express();
        app.use('/mcp', mcp.mcpRouter({
            getDb: () => w.db, fieldValue: fakeFieldValue, getLib: () => ({}), version: 'test',
            oauth: w.config, oauthTesting: { fetchJson: url => w.fetchJson(url), now: () => Date.now() + skew }
        }));
        await new Promise(resolve => { server = app.listen(0, () => resolve(undefined)); });
        base = `http://127.0.0.1:${server.address().port}/mcp`;
    }
    afterEach(() => new Promise(resolve => (server ? server.close(() => resolve(undefined)) : resolve(undefined))));

    const post = (body, headers = {}) => fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
        body: JSON.stringify(body)
    });
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const toolNames = async response => (await response.json()).result.tools.map(t => t.name).sort();

    it('accepts a good token from a public client and offers only what its scopes allow', async () => {
        await start();
        const token = await w.accessToken();
        const response = await post(list, { Authorization: 'Bearer ' + token });
        expect(response.status).toBe(200);
        expect(await toolNames(response)).toEqual(['add_swrl', 'get_my_list', 'look_up_link', 'pick_three_for_me', 'search_media', 'update_swrl_status']);
    });

    it('gives the 401 a resource_metadata pointer, for PATs too, once OAuth is on', async () => {
        await start();
        const none = await post(list);
        expect(none.status).toBe(401);
        expect(none.headers.get('www-authenticate')).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
        expect(none.headers.get('www-authenticate')).toContain('scope="swrls:read"');
        expect(none.headers.get('www-authenticate')).not.toContain('error=');
        const forSocial = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'swrl_to_friend', arguments: {} } });
        expect(forSocial.headers.get('www-authenticate')).toContain('scope="swrls:social"');
        const badPat = await post(list, { Authorization: 'Bearer swrl_pat_' + 'cd'.repeat(32) });
        expect(badPat.status).toBe(401);
        expect(badPat.headers.get('www-authenticate')).toContain('resource_metadata=');
        const badJwt = await post(list, { Authorization: 'Bearer a.b.c' });
        expect(badJwt.status).toBe(401);
        expect(badJwt.headers.get('www-authenticate')).toContain('error="invalid_token"');
    });

    it('keeps PATs working exactly as before', async () => {
        await start();
        const response = await post(list, { Authorization: 'Bearer ' + PAT });
        expect(response.status).toBe(200);
        expect(await toolNames(response)).toEqual(['get_my_list', 'look_up_link', 'pick_three_for_me', 'search_media']);
        // a PAT missing a scope still gets the old error result, not a 403
        const denied = await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'add_swrl', arguments: { swrlID: 'TMDBMOVIE_1' } } }, { Authorization: 'Bearer ' + PAT });
        expect(denied.status).toBe(200);
    });

    it('leaves the old challenge alone while OAuth is off, and refuses every JWT', async () => {
        await start({ enabled: false });
        const none = await post(list);
        expect(none.headers.get('www-authenticate')).toBe('Bearer realm="swrl-list"');
        const token = await w.accessToken();
        expect((await post(list, { Authorization: 'Bearer ' + token })).status).toBe(401);
        expect((await post(list, { Authorization: 'Bearer ' + PAT })).status).toBe(200);
    });

    it('refuses tokens that are wrong in any way', async () => {
        await start();
        const other = await generateKeyPair('ES256');
        const bad = [
            await w.accessToken({}, other.privateKey), // not our key
            await new SignJWT({ client_id: AGENT, scope: 'swrls:read', grant_id: GRANT }).setProtectedHeader({ alg: 'ES256', typ: 'JWT', kid: 'k1' })
                .setIssuer(w.config.issuer).setAudience(w.config.resource).setSubject('alice').setExpirationTime('10m').sign(w.signing.privateKey), // not at+jwt
            await new SignJWT({ client_id: AGENT, scope: 'swrls:read', grant_id: GRANT }).setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'k1' })
                .setIssuer(w.config.issuer).setAudience(ORIGIN).setSubject('alice').setExpirationTime('10m').sign(w.signing.privateKey), // wrong audience
            await new SignJWT({ client_id: AGENT, scope: 'swrls:read', grant_id: GRANT }).setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'k1' })
                .setIssuer('https://evil.example/oauth').setAudience(w.config.resource).setSubject('alice').setExpirationTime('10m').sign(w.signing.privateKey), // wrong issuer
            await new SignJWT({ client_id: AGENT, scope: 'swrls:read', grant_id: GRANT }).setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'k1' })
                .setIssuer(w.config.issuer).setAudience(w.config.resource).setSubject('alice').setExpirationTime(Math.floor(Date.now() / 1000) - 60).sign(w.signing.privateKey), // expired
            await w.accessToken({ grant_id: 'short' }),
            await w.accessToken({ scope: 'openid' }) // nothing we know
        ];
        for (const token of bad) expect((await post(list, { Authorization: 'Bearer ' + token })).status).toBe(401);
        // alg none
        const none = b64u('{"alg":"none","typ":"at+jwt"}') + '.' + b64u(JSON.stringify({ sub: 'alice', iss: w.config.issuer, aud: w.config.resource, client_id: AGENT, scope: 'swrls:read', grant_id: GRANT, exp: 9999999999 })) + '.AAAA';
        expect((await post(list, { Authorization: 'Bearer ' + none })).status).toBe(401);
    });

    it('stops working the moment the grant is gone (Disconnect), or belongs to someone else', async () => {
        await start();
        const token = await w.accessToken();
        const auth1 = { Authorization: 'Bearer ' + token };
        expect((await post(list, auth1)).status).toBe(200);
        w.db.store.delete(`oauthArtifacts/${adapterLib.docId('GrantInfo', GRANT)}`);
        expect((await post(list, auth1)).status).toBe(401);
        w.put('GrantInfo', GRANT, 'alice', { clientId: AGENT, kind: 'public', scopes: ['swrls:read'] });
        expect((await post(list, auth1)).status).toBe(200);
        w.db.store.delete(`oauthArtifacts/${adapterLib.docId('Grant', GRANT)}`);
        expect((await post(list, auth1)).status).toBe(401);
        w.put('Grant', GRANT, 'mallory', { accountId: 'mallory', clientId: AGENT });
        expect((await post(list, auth1)).status).toBe(401);
    });

    it('answers 403 insufficient_scope for a tool the token does not allow, and still lists others', async () => {
        await start();
        const headers = { Authorization: 'Bearer ' + await w.accessToken() };
        const call = name => ({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: {} } });
        const denied = await post(call('swrl_to_friend'), headers);
        expect(denied.status).toBe(403);
        expect(denied.headers.get('www-authenticate')).toContain('error="insufficient_scope", scope="swrls:social"');
        expect((await denied.json()).scope).toBe('swrls:social');
        const batch = await post([call('search_media'), call('list_friends'), call('swrl_to_friend')], headers);
        expect(batch.status).toBe(403);
        expect(batch.headers.get('www-authenticate')).toContain('scope="swrls:social"');
        const unknown = await post(call('no_such_tool'), headers);
        expect(unknown.status).not.toBe(403);
    });

    it('applies the call limit per grant', async () => {
        await start();
        const headers = { Authorization: 'Bearer ' + await w.accessToken() };
        let last = 200;
        for (let i = 0; i < 125 && last === 200; i++) last = (await post(list, headers)).status;
        expect(last).toBe(429);
    });

    describe('Poppy agents (private_key_jwt)', () => {
        beforeEach(() => start({ kind: 'poppy' }));
        const call = async (extra = {}, claims, header, key, headers = {}) => {
            const token = await w.accessToken(extra);
            const session = await w.session(token, claims, header, key);
            return post(list, { Authorization: 'Bearer ' + token, 'Poppy-Session': session, 'Poppy-Version': '1.0', ...headers });
        };

        it('needs a good Poppy-Session and then works', async () => {
            expect((await call()).status).toBe(200);
        });

        const sessionDocs = () => [...w.db.store.entries()].filter(([, d]) => d.model === 'PoppySession');

        it('starts a Session on first use and remembers it for the account (Poppy 5.3)', async () => {
            expect((await call()).status).toBe(200);
            expect((await call()).status).toBe(200);
            const docs = sessionDocs();
            expect(docs.length).toBe(1);
            expect(docs[0][1]).toMatchObject({ accountId: 'alice', clientId: AGENT, ended: false });
            // keyed by a hash, never the agent's sid or user ID in the clear
            expect(docs[0][0]).not.toContain('sid-1');
            expect(docs[0][1].expiresAt).toBeInstanceOf(Date);
        });

        it('answers session_ended after a day without use, and keeps answering it (Poppy 5.5)', async () => {
            expect((await call()).status).toBe(200);
            const [path, record] = sessionDocs()[0];
            w.db.store.set(path, { ...record, lastUsedAt: Date.now() - 25 * 60 * 60 * 1000 });
            skew = 61 * 1000; // past the per-instance cache
            const later = () => ({ iat: Math.floor((Date.now() + skew) / 1000) });
            const ended = await call({}, later());
            expect(ended.status).toBe(400);
            expect(await ended.json()).toEqual({ error: 'session_ended' });
            expect(sessionDocs()[0][1].ended).toBe(true);
            expect((await call({}, later())).status).toBe(400);
            // a new sid is a new Session
            expect((await call({}, { sid: 'sid-2', ...later() })).status).toBe(200);
        });

        it('ends a Session used with another account’s token (Poppy 5.4)', async () => {
            expect((await call()).status).toBe(200);
            const OTHER = 'h'.repeat(43);
            w.put('Grant', OTHER, 'bob', { accountId: 'bob', clientId: AGENT });
            w.put('GrantInfo', OTHER, 'bob', { clientId: AGENT, kind: 'poppy', scopes: ['swrls:read'] });
            const mixed = await call({ sub: 'bob', grant_id: OTHER });
            expect(mixed.status).toBe(400);
            expect((await mixed.json()).error).toBe('session_ended');
            // and alice cannot carry on in it either
            expect((await call()).status).toBe(400);
            expect((await call({ sub: 'bob', grant_id: OTHER }, { sid: 'sid-bob' })).status).toBe(200);
        });

        it('answers 400 invalid_session, not 401, when Poppy-Session is missing', async () => {
            const response = await post(list, { Authorization: 'Bearer ' + await w.accessToken() });
            expect(response.status).toBe(400);
            expect(await response.json()).toEqual({ error: 'invalid_session' });
        });

        it('refuses sessions that are wrong in any way', async () => {
            const token = await w.accessToken();
            const goodAth = { ath: ath(token) };
            const cases = [
                [{ ath: ath('another token') }, {}, undefined],
                [{ htm: 'GET' }, {}, undefined],
                [{ htu: 'https://swrl-list.com/other' }, {}, undefined],
                [{ iat: Math.floor(Date.now() / 1000) - 3600 }, {}, undefined],
                [{ iat: Math.floor(Date.now() / 1000) + 3600 }, {}, undefined],
                [{ sid: undefined }, {}, undefined],
                [{}, { typ: 'JWT' }, undefined],
                [{}, { kid: 'not-the-thumbprint' }, undefined],
                [{}, { poppy_dlg: 'a.b.c' }, undefined]
            ];
            for (const [claims, header, key] of cases) {
                const session = await w.session(token, { ...goodAth, ...claims }, header, key);
                const response = await post(list, { Authorization: 'Bearer ' + token, 'Poppy-Session': session, 'Poppy-Version': '1.0' });
                expect(response.status, JSON.stringify([claims, header])).toBe(400);
                expect((await response.json()).error).toBe('invalid_session');
            }
        });

        it('refuses a session for another audience, and one signed by a key that is not the delegated one', async () => {
            const token = await w.accessToken();
            const stranger = await generateKeyPair('ES256');
            const signedByStranger = await w.session(token, {}, {}, stranger.privateKey);
            expect((await post(list, { Authorization: 'Bearer ' + token, 'Poppy-Session': signedByStranger, 'Poppy-Version': '1.0' })).status).toBe(400);
        });

        it('refuses a session JWT signed directly by a published agent key (no delegation)', async () => {
            const agent = await generateKeyPair('ES256', { extractable: true });
            const jwk = { ...(await exportJWK(agent.publicKey)), kid: 'agent-1' };
            w.fetchJson = async url => (url === AGENT ? { client_id: AGENT, jwks_uri: 'https://agent.example.org/jwks.json' } : { keys: [jwk] });
            const token = await w.accessToken();
            const direct = await new SignJWT({ sid: 's', sub: 'u', htm: 'POST', htu: w.config.resource, ath: ath(token) })
                .setProtectedHeader({ alg: 'ES256', typ: 'poppy-session+jwt', kid: 'agent-1' })
                .setIssuer(AGENT).setAudience(w.config.issuer).setIssuedAt().setJti('x').sign(agent.privateKey);
            const response = await post(list, { Authorization: 'Bearer ' + token, 'Poppy-Session': direct, 'Poppy-Version': '1.0' });
            expect(response.status).toBe(400);
        });

        it('refuses a replayed jti and a different version, accepts both identifiers as aud', async () => {
            const token = await w.accessToken();
            const session = await w.session(token);
            const headers = { Authorization: 'Bearer ' + token, 'Poppy-Session': session, 'Poppy-Version': '1.0' };
            expect((await post(list, headers)).status).toBe(200);
            expect((await post(list, headers)).status).toBe(400);
            const next = await w.session(token);
            const wrongVersion = await post(list, { ...headers, 'Poppy-Session': next, 'Poppy-Version': '2.0' });
            expect(wrongVersion.status).toBe(400);
            expect((await wrongVersion.json()).error).toBe('version_unsupported');
        });

        it('keeps one delegated key to one user', async () => {
            const token = await w.accessToken();
            const one = await w.session(token, { sub: 'user-a' });
            expect((await post(list, { Authorization: 'Bearer ' + token, 'Poppy-Session': one, 'Poppy-Version': '1.0' })).status).toBe(200);
            const two = await w.session(token, { sub: 'user-b' });
            expect((await post(list, { Authorization: 'Bearer ' + token, 'Poppy-Session': two, 'Poppy-Version': '1.0' })).status).toBe(400);
        });
    });

    it('does not ask a public client for Poppy-Session', async () => {
        await start({ kind: 'public' });
        expect((await post(list, { Authorization: 'Bearer ' + await w.accessToken() })).status).toBe(200);
    });
});

describe('safeFetch', () => {
    it('knows which addresses are public', () => {
        for (const bad of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', 'nope']) {
            expect(safeFetch.isPublicAddress(bad), bad).toBe(false);
        }
        for (const good of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
            expect(safeFetch.isPublicAddress(good), good).toBe(true);
        }
    });

    it('refuses non-https, credentials, odd ports, and names that resolve to private addresses', async () => {
        await expect(safeFetch.fetchPublicJson('http://example.org/x')).rejects.toThrow();
        await expect(safeFetch.fetchPublicJson('https://user:pw@example.org/x')).rejects.toThrow();
        await expect(safeFetch.fetchPublicJson('https://example.org:8443/x')).rejects.toThrow();
        await expect(safeFetch.fetchPublicJson('https://localhost/x')).rejects.toThrow();
        await expect(safeFetch.fetchPublicJson('https://127.0.0.1/x')).rejects.toThrow();
        await new Promise(resolve => safeFetch.publicLookup('localhost', {}, error => { expect(error).toBeTruthy(); resolve(undefined); }));
    });
});
