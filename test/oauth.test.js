import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
// @ts-ignore node built-in; the project's type-check has no node types
import crypto from 'node:crypto';
import express from 'express';
import { generateKeyPair, exportJWK, importJWK, jwtVerify, SignJWT, calculateJwkThumbprint } from 'jose';
// @ts-ignore CommonJS module shared with server.js
import oauth from '../serverlib/oauth.js';
// @ts-ignore
import discoveryLib from '../serverlib/discovery.js';
// @ts-ignore
import mcpAuthLib from '../serverlib/mcpAuth.js';
// @ts-ignore CommonJS module shared with server.js
import adapter from '../serverlib/oauthAdapter.js';
import { FakeFirestore } from './fakeAdminFirestore.js';

const ORIGIN = 'https://swrl-list.com';
const RESOURCE = ORIGIN + '/mcp';
const AGENT = 'https://agent.example.com/client.json';
const REDIRECT = 'https://agent.example.com/callback';
const VERIFIED_AGENT = 'https://muse.example.org/client.json';

/** @param {string} id @param {Object} [extra] */
const clientDocument = (id, extra = {}) => ({
    client_id: id,
    client_name: 'Test Agent',
    redirect_uris: [REDIRECT],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...extra
});

/** @type {Record<string, any>} */
let documents;

/** @type {any} */
let server;
/** @type {string} */
let base;
/** @type {FakeFirestore} */
let db;
/** @type {any} */
let testConfig;
/** @type {any} */
let publicKey;
/** @type {any} */
let routerUnderTest;
const realFetch = globalThis.fetch;

/** @param {any} config */
function buildApp(config) {
    const app = express();
    app.set('trust proxy', true);
    routerUnderTest = oauth.oauthRouter({
        config,
        rateLimits: { ip: 100000, approve: 100000, deviceStart: 100000 },
        getDb: () => db,
        getAuth: () => ({
            verifyIdToken: async (/** @type {string} */ token) => {
                if (token === 'kyle') return { uid: 'uid-kyle', firebase: { sign_in_provider: 'google.com' } };
                if (token === 'sam') return { uid: 'uid-sam', firebase: { sign_in_provider: 'password' } };
                if (token === 'anon') return { uid: 'uid-anon', firebase: { sign_in_provider: 'anonymous' } };
                throw new Error('bad token');
            }
        })
    });
    app.use(routerUnderTest);
    return app;
}

beforeAll(async () => {
    const { publicKey: pub, privateKey } = await generateKeyPair('ES256', { extractable: true });
    const privateJwk = { ...(await exportJWK(privateKey)), kid: 'k1', use: 'sig', alg: 'ES256' };
    publicKey = await importJWK({ ...(await exportJWK(pub)), alg: 'ES256' }, 'ES256');
    const config = {
        enabled: true,
        origin: ORIGIN,
        issuer: ORIGIN + '/oauth',
        resource: RESOURCE,
        jwks: [privateJwk],
        cookieKeys: ['test-cookie-key-one', 'test-cookie-key-two'],
        verifiedHosts: ['muse.example.org']
    };
    testConfig = config;
    db = new FakeFirestore();
    server = buildApp(config).listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
    // the library fetches an agent's metadata document with the global fetch
    globalThis.fetch = /** @type {any} */ (async (/** @type {any} */ input, /** @type {any} */ init) => {
        const url = String(input && input.url ? input.url : input);
        if (documents[url]) {
            return new Response(JSON.stringify(documents[url]), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (url.startsWith(base)) return realFetch(input, init);
        return new Response('not found', { status: 404 });
    });
});

afterAll(async () => {
    globalThis.fetch = realFetch;
    await new Promise(resolve => server.close(resolve));
});

beforeEach(() => {
    db.store.clear();
    documents = {
        [AGENT]: clientDocument(AGENT),
        [VERIFIED_AGENT]: clientDocument(VERIFIED_AGENT, { client_name: 'Muse', redirect_uris: ['https://muse.example.org/cb'], grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'], logo_uri: 'https://muse.example.org/logo.png' })
    };
});

/** A tiny browser: remembers cookies per request, never follows redirects. */
class Browser {
    constructor() {
        /** @type {Map<string, string>} */
        this.cookies = new Map();
    }

    /** @param {Response} response */
    remember(response) {
        for (const line of response.headers.getSetCookie()) {
            const [pair] = line.split(';');
            const [name, ...rest] = pair.split('=');
            const value = rest.join('=');
            if (value === '' || /expires=Thu, 01 Jan 1970/i.test(line)) this.cookies.delete(name.trim());
            else this.cookies.set(name.trim(), value);
        }
    }

    /**
     * @param {string} path
     * @param {{method?: string, headers?: Record<string, string>, body?: any, json?: any}} [options]
     */
    async request(path, options = {}) {
        const headers = {
            'x-forwarded-proto': 'https',
            cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '),
            ...(options.headers || {})
        };
        let body = options.body;
        if (options.json !== undefined) {
            body = JSON.stringify(options.json);
            headers['content-type'] = 'application/json';
        }
        const response = await fetch(base + path, { method: options.method || 'GET', headers, body, redirect: 'manual' });
        this.remember(response);
        return response;
    }
}

const pkce = () => {
    const verifier = crypto.randomBytes(32).toString('base64url');
    return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
};

/**
 * @param {Object} [overrides] query parameters (undefined removes one)
 */
function authorizeQuery(overrides = {}) {
    const { challenge } = pkce();
    /** @type {Record<string, any>} */
    const params = {
        client_id: AGENT, response_type: 'code', redirect_uri: REDIRECT,
        scope: 'swrls:read swrls:write', state: 'xyz',
        code_challenge: challenge, code_challenge_method: 'S256', ...overrides
    };
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => { if (value !== undefined) query.set(key, value); });
    return '/oauth/auth?' + query;
}

/**
 * Starts a sign-in as an agent would and returns where the browser is sent.
 *
 * @param {Browser} browser
 * @param {Object} [overrides]
 */
async function start(browser, overrides = {}) {
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const response = await browser.request(authorizeQuery({ code_challenge: challenge, ...overrides }));
    return { response, verifier, location: response.headers.get('location') || '' };
}

/** @param {string} token */
const bearer = token => ({ authorization: 'Bearer ' + token });

/**
 * Runs a whole sign-in and returns the code.
 *
 * @param {Browser} browser
 * @param {{scopes?: string[], overrides?: Object, token?: string, confirmSocial?: boolean}} [options]
 */
async function signIn(browser, options = {}) {
    const started = await start(browser, options.overrides);
    expect(started.response.status).toBe(303);
    const uid = started.location.replace(/^.*\/connect\//, '');
    const approve = await browser.request(`/connect/${uid}/approve`, {
        method: 'POST', headers: bearer(options.token || 'kyle'),
        json: { scopes: options.scopes || ['swrls:read', 'swrls:write'], confirmSocial: options.confirmSocial }
    });
    const approved = await approve.json();
    expect(approve.status).toBe(200);
    const resume = await browser.request(new URL(approved.redirectTo, base).pathname);
    expect(resume.status).toBe(303);
    const back = new URL(resume.headers.get('location') || '');
    return { started, back, code: back.searchParams.get('code') || '', verifier: started.verifier };
}

/**
 * @param {Object} form
 */
async function token(form) {
    const response = await fetch(base + '/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https' },
        body: new URLSearchParams(/** @type {any} */ (form))
    });
    return { status: response.status, body: await response.json() };
}

describe('helpers', () => {
    it('reads its config from the environment', () => {
        const config = oauth.readConfig({ OAUTH_ENABLED: 'true', OAUTH_COOKIE_KEYS: 'a, b', OAUTH_VERIFIED_AGENT_HOSTS: 'Muse.Meta.com, x.y' });
        expect(config.enabled).toBe(true);
        expect(config.issuer).toBe('https://swrl-list.com/oauth');
        expect(config.resource).toBe('https://swrl-list.com/mcp');
        expect(config.cookieKeys).toEqual(['a', 'b']);
        expect(config.verifiedHosts).toEqual(['muse.meta.com', 'x.y']);
        expect(oauth.readConfig({}).enabled).toBe(false);
        // a bad or placeholder secret never stops the site starting
        expect(oauth.readConfig({ OAUTH_JWKS: '{nope' }).jwksError).toMatch(/OAUTH_JWKS/);
        const placeholder = oauth.readConfig({ OAUTH_JWKS: 'not-set', OAUTH_COOKIE_KEYS: 'not-set' });
        expect(placeholder.jwks).toEqual([]);
        expect(placeholder.jwksError).toBeUndefined();
        expect(placeholder.cookieKeys).toEqual([]);
    });

    it('only fetches agent documents from public-looking websites', () => {
        expect(oauth.isPublicHostname('muse.meta.com')).toBe(true);
        for (const bad of ['localhost', '127.0.0.1', '10.0.0.4', '[::1]', 'intranet', 'printer.local', 'db.internal', '', 'a.localhost']) {
            expect(oauth.isPublicHostname(bad)).toBe(false);
        }
    });

    it('points an agent that names the site, or nothing, at /mcp', () => {
        const config = { origin: ORIGIN, resource: RESOURCE };
        expect(oauth.normaliseResource(undefined, config)).toBe(RESOURCE);
        expect(oauth.normaliseResource(ORIGIN, config)).toBe(RESOURCE);
        expect(oauth.normaliseResource(ORIGIN + '/', config)).toBe(RESOURCE);
        expect(oauth.normaliseResource(RESOURCE, config)).toBe(RESOURCE);
        expect(oauth.normaliseResource('https://evil.example/mcp', config)).toBe('https://evil.example/mcp');
    });

    it('escapes what it puts in a page', () => {
        expect(oauth.esc('<b onclick="x">&\'')).toBe('&lt;b onclick=&quot;x&quot;&gt;&amp;&#39;');
    });
});

describe('switched off', () => {
    it('answers 404 to everything until OAUTH_ENABLED is true', async () => {
        const off = express();
        off.use(oauth.oauthRouter({ config: oauth.readConfig({}), getDb: () => db, getAuth: () => ({}) }));
        const listener = off.listen(0);
        await new Promise(resolve => listener.once('listening', resolve));
        const port = listener.address().port;
        for (const path of ['/oauth/auth', '/oauth/token', '/connect/abcdefgh1234/details', '/oauth/.well-known/openid-configuration']) {
            const response = await realFetch(`http://127.0.0.1:${port}${path}`);
            expect(response.status).toBe(404);
        }
        await new Promise(resolve => listener.close(resolve));
    });
});

describe('signing in from an agent', () => {
    it('sends the person to the consent screen, asks every time, and issues a short-lived JWT for /mcp only', async () => {
        const browser = new Browser();
        const started = await start(browser);
        expect(started.response.status).toBe(303);
        expect(started.location).toMatch(/^\/connect\/[A-Za-z0-9_-]{8,}$/);
        const uid = started.location.replace('/connect/', '');

        // what the screen shows
        const details = await browser.request(`/connect/${uid}/details`, { headers: bearer('kyle') });
        expect(details.status).toBe(200);
        const shown = await details.json();
        expect(shown.client).toMatchObject({ id: AGENT, name: 'Test Agent', host: 'agent.example.com', verified: false, kind: 'public' });
        expect(shown.client.logoUri).toBeUndefined();
        expect(shown.scopes.map((/** @type {any} */ s) => s.scope)).toEqual(['swrls:read', 'swrls:write']);
        expect(shown.needsSocialConfirm).toBe(false);

        // approving fewer scopes than asked for is allowed
        const approve = await browser.request(`/connect/${uid}/approve`, { method: 'POST', headers: bearer('kyle'), json: { scopes: ['swrls:read'] } });
        expect(approve.status).toBe(200);
        const { redirectTo } = await approve.json();
        const resume = await browser.request(new URL(redirectTo, base).pathname);
        expect(resume.status).toBe(303);
        const back = new URL(resume.headers.get('location') || '');
        expect(back.origin + back.pathname).toBe(REDIRECT);
        expect(back.searchParams.get('state')).toBe('xyz');
        expect(back.searchParams.get('iss')).toBe(ORIGIN + '/oauth');
        const code = back.searchParams.get('code') || '';
        expect(code.length).toBeGreaterThan(10);

        // the code is worthless without the PKCE verifier
        const wrong = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: AGENT, code_verifier: 'x'.repeat(50) });
        expect(wrong.status).toBe(400);

        const fresh = await signIn(new Browser(), { scopes: ['swrls:read'] });
        const issued = await token({ grant_type: 'authorization_code', code: fresh.code, redirect_uri: REDIRECT, client_id: AGENT, code_verifier: fresh.verifier });
        expect(issued.status).toBe(200);
        expect(issued.body.token_type).toBe('Bearer');
        expect(issued.body.expires_in).toBe(900);
        expect(issued.body.scope).toBe('swrls:read');
        expect(issued.body.refresh_token).toBeTruthy();

        const { payload, protectedHeader } = await jwtVerify(issued.body.access_token, publicKey, {
            issuer: ORIGIN + '/oauth', audience: RESOURCE, typ: 'at+jwt', algorithms: ['ES256']
        });
        expect(protectedHeader.alg).toBe('ES256');
        expect(payload.sub).toBe('uid-kyle');
        expect(payload.client_id).toBe(AGENT);
        expect(payload.scope).toBe('swrls:read');
        expect(payload.aud).toBe(RESOURCE);
        expect(typeof payload.grant_id).toBe('string');
        expect((payload.exp || 0) - (payload.iat || 0)).toBe(900);

        // and /mcp's own check accepts exactly what this server issued, as long as the grant stands
        const gate = mcpAuthLib.createMcpAuth({ getDb: () => db, fieldValue: {}, config: testConfig });
        const run = async (/** @type {string} */ bearer) => {
            const req = /** @type {any} */ ({ headers: { authorization: 'Bearer ' + bearer }, method: 'POST' });
            const res = /** @type {any} */ ({ setHeader() {}, status(/** @type {number} */ code) { res.code = code; return res; }, json() { return res; } });
            let passed = false;
            await gate.middleware(req, res, () => { passed = true; });
            return { passed, req, code: res.code };
        };
        const accepted = await run(issued.body.access_token);
        expect(accepted.passed).toBe(true);
        expect(accepted.req.uid).toBe('uid-kyle');
        expect(accepted.req.scopes).toEqual(['swrls:read']);
        await adapter.disconnect(db, 'uid-kyle', payload.grant_id);
        const afterDisconnect = await run(issued.body.access_token);
        expect(afterDisconnect.passed).toBe(false);
        expect(afterDisconnect.code).toBe(401);
    });

    it('serves the endpoints the published metadata names, and offers no DPoP', async () => {
        const provider = await (await realFetch(base + '/oauth/.well-known/openid-configuration')).json();
        const published = discoveryLib.authorizationServerDocument(testConfig);
        expect(published.issuer).toBe(provider.issuer);
        // the library builds these from the address it was called on (the test's), so compare the paths
        const path = (/** @type {string} */ url) => new URL(url).pathname;
        for (const field of ['authorization_endpoint', 'token_endpoint', 'revocation_endpoint', 'device_authorization_endpoint', 'jwks_uri']) {
            expect(path(published[field]), field).toBe(path(provider[field]));
        }
        expect(provider.dpop_signing_alg_values_supported).toBeUndefined();
        expect(provider.code_challenge_methods_supported).toEqual(published.code_challenge_methods_supported);
        expect(provider.grant_types_supported).toEqual(expect.arrayContaining(published.grant_types_supported));
    });

    it('asks again for an agent the person has already connected', async () => {
        const first = await signIn(new Browser());
        expect(first.code).toBeTruthy();
        const again = new Browser();
        const second = await start(again);
        expect(second.location).toMatch(/^\/connect\//);
    });

    it('requires PKCE with S256', async () => {
        const noChallenge = await new Browser().request(authorizeQuery({ code_challenge: undefined, code_challenge_method: undefined }));
        expect(noChallenge.status).toBe(303);
        expect(noChallenge.headers.get('location')).toContain('error=invalid_request');
        const plain = await new Browser().request(authorizeQuery({ code_challenge_method: 'plain' }));
        expect(plain.headers.get('location')).toContain('error=');
        expect(plain.headers.get('location')).not.toMatch(/\/connect\//);
    });

    it('never signs a token for any other resource', async () => {
        const other = await new Browser().request(authorizeQuery({ resource: 'https://evil.example/mcp' }));
        expect(other.headers.get('location')).toContain('error=invalid_target');
        const root = await signIn(new Browser(), { overrides: { resource: ORIGIN } });
        const issued = await token({ grant_type: 'authorization_code', code: root.code, redirect_uri: REDIRECT, client_id: AGENT, code_verifier: root.verifier });
        const { payload } = await jwtVerify(issued.body.access_token, publicKey, { audience: RESOURCE });
        expect(payload.aud).toBe(RESOURCE);
    });

    it('refuses a client_id that is not a public https address, and a document that lies', async () => {
        const ip = await new Browser().request(authorizeQuery({ client_id: 'https://127.0.0.1/client.json' }));
        expect(ip.status).toBeGreaterThanOrEqual(400);
        expect(ip.status).not.toBe(303);
        documents['https://liar.example.com/client.json'] = clientDocument('https://other.example.com/client.json');
        const liar = await new Browser().request(authorizeQuery({ client_id: 'https://liar.example.com/client.json' }));
        expect(liar.status).toBeGreaterThanOrEqual(400);
        expect(liar.status).not.toBe(303);
        documents['https://secret.example.com/client.json'] = clientDocument('https://secret.example.com/client.json', { token_endpoint_auth_method: 'client_secret_basic' });
        const secret = await new Browser().request(authorizeQuery({ client_id: 'https://secret.example.com/client.json' }));
        expect(secret.status).toBeGreaterThanOrEqual(400);
        expect(secret.status).not.toBe(303);
    });

    it('rotates refresh tokens, and a replayed one ends the whole grant', async () => {
        const run = await signIn(new Browser());
        const issued = await token({ grant_type: 'authorization_code', code: run.code, redirect_uri: REDIRECT, client_id: AGENT, code_verifier: run.verifier });
        const first = issued.body.refresh_token;
        const refreshed = await token({ grant_type: 'refresh_token', refresh_token: first, client_id: AGENT });
        expect(refreshed.status).toBe(200);
        expect(refreshed.body.refresh_token).not.toBe(first);
        expect(refreshed.body.scope).toBe('swrls:read swrls:write');
        const { payload } = await jwtVerify(refreshed.body.access_token, publicKey, { audience: RESOURCE });
        expect(payload.aud).toBe(RESOURCE);
        // replaying the old one is a theft signal: it fails and so does its successor
        const replay = await token({ grant_type: 'refresh_token', refresh_token: first, client_id: AGENT });
        expect(replay.status).toBe(400);
        const successor = await token({ grant_type: 'refresh_token', refresh_token: refreshed.body.refresh_token, client_id: AGENT });
        expect(successor.status).toBe(400);
    });

    it('cannot use a code twice', async () => {
        const run = await signIn(new Browser());
        const params = { grant_type: 'authorization_code', code: run.code, redirect_uri: REDIRECT, client_id: AGENT, code_verifier: run.verifier };
        expect((await token(params)).status).toBe(200);
        expect((await token(params)).status).toBe(400);
    });
});

describe('the consent screen API', () => {
    it('needs a signed-in, non-anonymous person', async () => {
        const browser = new Browser();
        const started = await start(browser);
        const uid = started.location.replace('/connect/', '');
        expect((await browser.request(`/connect/${uid}/details`)).status).toBe(401);
        expect((await browser.request(`/connect/${uid}/details`, { headers: bearer('nonsense') })).status).toBe(401);
        const anonymous = await browser.request(`/connect/${uid}/details`, { headers: bearer('anon') });
        expect(anonymous.status).toBe(403);
        expect((await anonymous.json()).error).toMatch(/connect an agent/);
        const approve = await browser.request(`/connect/${uid}/approve`, { method: 'POST', headers: bearer('anon'), json: { scopes: ['swrls:read'] } });
        expect(approve.status).toBe(403);
    });

    it('needs the browser that started the sign-in', async () => {
        const started = await start(new Browser());
        const uid = started.location.replace('/connect/', '');
        const stranger = await new Browser().request(`/connect/${uid}/details`, { headers: bearer('kyle') });
        expect(stranger.status).toBe(410);
        const bad = await new Browser().request('/connect/short/details', { headers: bearer('kyle') });
        expect(bad.status).toBe(400);
    });

    it('is the account that pressed Approve that is connected, whatever else the browser holds', async () => {
        const browser = new Browser();
        const first = await signIn(browser, { token: 'kyle' });
        expect(first.code).toBeTruthy();
        const second = await signIn(browser, { token: 'sam' });
        const issued = await token({ grant_type: 'authorization_code', code: second.code, redirect_uri: REDIRECT, client_id: AGENT, code_verifier: second.verifier });
        const { payload } = await jwtVerify(issued.body.access_token, publicKey, { audience: RESOURCE });
        expect(payload.sub).toBe('uid-sam');
    });

    it('only approves what the agent asked for, and at least one thing', async () => {
        const browser = new Browser();
        const started = await start(browser);
        const uid = started.location.replace('/connect/', '');
        const approve = (/** @type {any} */ json) => browser.request(`/connect/${uid}/approve`, { method: 'POST', headers: bearer('kyle'), json });
        expect((await approve({ scopes: [] })).status).toBe(400);
        expect((await approve({})).status).toBe(400);
        expect((await approve({ scopes: ['swrls:social'] })).status).toBe(400);
        expect((await approve({ scopes: ['swrls:read', 'admin'] })).status).toBe(400);
        expect((await approve({ scopes: ['swrls:read'] })).status).toBe(200);
    });

    it('makes the person confirm "swrl to friends" for an agent nobody has verified', async () => {
        const browser = new Browser();
        const started = await start(browser, { scope: 'swrls:read swrls:social' });
        const uid = started.location.replace('/connect/', '');
        const details = await (await browser.request(`/connect/${uid}/details`, { headers: bearer('kyle') })).json();
        expect(details.needsSocialConfirm).toBe(true);
        const without = await browser.request(`/connect/${uid}/approve`, { method: 'POST', headers: bearer('kyle'), json: { scopes: ['swrls:read', 'swrls:social'] } });
        expect(without.status).toBe(400);
        const confirmed = await browser.request(`/connect/${uid}/approve`, { method: 'POST', headers: bearer('kyle'), json: { scopes: ['swrls:read', 'swrls:social'], confirmSocial: true } });
        expect(confirmed.status).toBe(200);
    });

    it('does not ask a verified agent to confirm, and shows its logo', async () => {
        const browser = new Browser();
        const started = await start(browser, { client_id: VERIFIED_AGENT, redirect_uri: 'https://muse.example.org/cb', scope: 'swrls:read swrls:social' });
        const uid = started.location.replace('/connect/', '');
        const details = await (await browser.request(`/connect/${uid}/details`, { headers: bearer('kyle') })).json();
        expect(details.client).toMatchObject({ name: 'Muse', verified: true, logoUri: 'https://muse.example.org/logo.png' });
        expect(details.needsSocialConfirm).toBe(false);
    });

    it('answers a "no" by telling the agent access was denied', async () => {
        const browser = new Browser();
        const started = await start(browser);
        const uid = started.location.replace('/connect/', '');
        const deny = await browser.request(`/connect/${uid}/deny`, { method: 'POST', headers: bearer('kyle'), json: {} });
        expect(deny.status).toBe(200);
        const { redirectTo } = await deny.json();
        const resume = await browser.request(new URL(redirectTo, base).pathname);
        const back = new URL(resume.headers.get('location') || '');
        expect(back.searchParams.get('error')).toBe('access_denied');
        expect(back.searchParams.get('code')).toBeNull();
    });

    it('keeps every answer out of caches and out of frames', async () => {
        const response = await new Browser().request(authorizeQuery());
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    });
});

describe('connected agents', () => {
    it('lists them for the person, and disconnecting kills the tokens', async () => {
        const run = await signIn(new Browser());
        const issued = await token({ grant_type: 'authorization_code', code: run.code, redirect_uri: REDIRECT, client_id: AGENT, code_verifier: run.verifier });
        const mine = await adapter.listConnections(db, 'uid-kyle');
        expect(mine).toHaveLength(1);
        expect(mine[0]).toMatchObject({ clientId: AGENT, name: 'Test Agent', host: 'agent.example.com', verified: false, kind: 'public', scopes: ['swrls:read', 'swrls:write'] });
        expect(await adapter.listConnections(db, 'uid-sam')).toEqual([]);

        // someone else cannot disconnect it
        expect(await adapter.disconnect(db, 'uid-sam', mine[0].id)).toBe(false);
        expect((await token({ grant_type: 'refresh_token', refresh_token: issued.body.refresh_token, client_id: AGENT })).status).toBe(200);

        const latest = (await adapter.listConnections(db, 'uid-kyle'))[0];
        expect(await adapter.disconnect(db, 'uid-kyle', latest.id)).toBe(true);
        expect(await adapter.listConnections(db, 'uid-kyle')).toEqual([]);
        // nothing that grant made is left to be used or looked up
        const left = [...db.store.keys()].filter(path => /AccessToken|RefreshToken|AuthorizationCode|Grant/.test(decodeURIComponent(path)));
        expect(left).toEqual([]);
    });
});

describe('the Firestore adapter', () => {
    it('treats an expired document as missing', async () => {
        let now = Date.UTC(2026, 11, 9);
        const Adapter = adapter.createAdapterClass(() => db, () => now);
        const tokens = new Adapter('RefreshToken');
        await tokens.upsert('abc', { grantId: 'g1', accountId: 'u1' }, 60);
        expect(await tokens.find('abc')).toMatchObject({ grantId: 'g1' });
        now += 61 * 1000;
        expect(await tokens.find('abc')).toBeUndefined();
    });

    it('marks consumed and finds by uid and user code', async () => {
        const Adapter = adapter.createAdapterClass(() => db, () => Date.UTC(2026, 11, 9));
        await new Adapter('AuthorizationCode').upsert('c1', { grantId: 'g' }, 60);
        await new Adapter('AuthorizationCode').consume('c1');
        expect((await new Adapter('AuthorizationCode').find('c1')).consumed).toBeTypeOf('number');
        await new Adapter('Session').upsert('s1', { uid: 'u-1', accountId: 'a' }, 60);
        expect(await new Adapter('Session').findByUid('u-1')).toMatchObject({ accountId: 'a' });
        await new Adapter('DeviceCode').upsert('d1', { userCode: 'ABCD-EFGH', grantId: 'g' }, 60);
        expect(await new Adapter('DeviceCode').findByUserCode('ABCD-EFGH')).toMatchObject({ grantId: 'g' });
        expect(await new Adapter('Client').find('anything')).toBeUndefined();
        // ids that look like paths cannot reach another document
        await new Adapter('Interaction').upsert('../../apiTokens/x', { a: 1 }, 60);
        expect([...db.store.keys()].every(path => path.split('/').length === 2)).toBe(true);
    });
});

describe('the device flow (an agent that cannot open a browser)', () => {
    it('shows a code, takes it on a page of ours, and ends in the same consent screen', async () => {
        const started = await fetch(base + '/oauth/device/auth', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https' },
            body: new URLSearchParams({ client_id: VERIFIED_AGENT, scope: 'swrls:read' })
        });
        const device = await started.json();
        expect(started.status).toBe(200);
        expect(device.user_code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
        expect(device.verification_uri).toContain('/oauth/device');

        const waiting = await token({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device.device_code, client_id: VERIFIED_AGENT });
        expect(waiting.body.error).toBe('authorization_pending');

        const browser = new Browser();
        const entry = await browser.request('/oauth/device');
        expect(entry.status).toBe(200);
        const html = await entry.text();
        expect(html).toContain('Enter the code');
        expect(entry.headers.get('content-security-policy')).toContain("default-src 'none'");
        const xsrf = (html.match(/name="xsrf" value="([^"]+)"/) || [])[1];
        expect(xsrf).toBeTruthy();

        const submit = await browser.request('/oauth/device', {
            method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ xsrf: xsrf || '', user_code: device.user_code })
        });
        expect(submit.status).toBe(200);
        const confirmPage = await submit.text();
        expect(confirmPage).toContain('Is this your agent?');
        expect(confirmPage).toContain('Muse');
        const confirmXsrf = (confirmPage.match(/name="xsrf" value="([^"]+)"/) || [])[1];

        const action = (confirmPage.match(/<form[^>]*id="op.deviceConfirmForm"[^>]*action="([^"]+)"/) || confirmPage.match(/<form[^>]*action="([^"]+)"[^>]*id="op.deviceConfirmForm"/) || [])[1] || '';
        expect(action).toBeTruthy();
        const confirm = await browser.request(new URL(action, base).pathname, {
            method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ xsrf: confirmXsrf || '', user_code: device.user_code, confirm: 'yes' })
        });
        expect(confirm.status).toBe(303);
        const consentPath = confirm.headers.get('location') || '';
        expect(consentPath).toMatch(/^\/connect\/[A-Za-z0-9_-]+$/);
        const uid = consentPath.replace('/connect/', '');

        const approve = await browser.request(`/connect/${uid}/approve`, { method: 'POST', headers: bearer('kyle'), json: { scopes: ['swrls:read'] } });
        expect(approve.status).toBe(200);
        const { redirectTo } = await approve.json();
        const resume = await browser.request(new URL(redirectTo, base).pathname);
        expect(resume.status).toBe(200);
        expect(await resume.text()).toContain('You are connected');

        const issued = await token({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: device.device_code, client_id: VERIFIED_AGENT });
        expect(issued.status).toBe(200);
        const { payload } = await jwtVerify(issued.body.access_token, publicKey, { audience: RESOURCE, issuer: ORIGIN + '/oauth' });
        expect(payload.sub).toBe('uid-kyle');
        expect(payload.scope).toBe('swrls:read');
    });

    it('is slowed down when someone guesses codes', async () => {
        const browser = new Browser();
        const entry = await (await browser.request('/oauth/device')).text();
        const xsrf = (entry.match(/name="xsrf" value="([^"]+)"/) || [])[1] || '';
        const statuses = [];
        for (let i = 0; i < 14; i++) {
            const response = await browser.request('/oauth/device', {
                method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '203.0.113.9' },
                body: new URLSearchParams({ xsrf, user_code: 'AAAA-BBBB' })
            });
            statuses.push(response.status);
        }
        expect(statuses).toContain(429);
    });
});


describe('a Poppy agent (private_key_jwt) from sign-in to /mcp', () => {
    const POPPY = 'https://poppy.example.org/client.json';
    const POPPY_CB = 'https://poppy.example.org/cb';
    const JWKS = 'https://poppy.example.org/jwks.json';
    /** @type {any} */ let agentKey;
    /** @type {any} */ let agentJwk;

    beforeAll(async () => {
        agentKey = await generateKeyPair('ES256', { extractable: true });
        agentJwk = { ...(await exportJWK(agentKey.publicKey)), kid: 'agent-1', alg: 'ES256', use: 'sig' };
    });
    beforeEach(() => {
        documents[POPPY] = clientDocument(POPPY, {
            client_name: 'Poppy Agent', redirect_uris: [POPPY_CB],
            grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'],
            token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_signing_alg: 'ES256', jwks_uri: JWKS
        });
        documents[JWKS] = { keys: [agentJwk] };
    });

    /** @param {string} [aud] */
    const assertion = (aud = testConfig.issuer) => new SignJWT({})
        .setProtectedHeader({ alg: 'ES256', kid: 'agent-1' })
        .setIssuer(POPPY).setSubject(POPPY).setAudience(aud)
        .setJti(crypto.randomUUID()).setIssuedAt().setExpirationTime('5m').sign(agentKey.privateKey);
    const assertionFields = async (/** @type {string} */ aud = testConfig.issuer) => ({
        client_id: POPPY, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: await assertion(aud)
    });

    it('signs in with a client assertion whose aud is exactly the issuer, and nothing else', async () => {
        const signed = await signIn(new Browser(), { overrides: { client_id: POPPY, redirect_uri: POPPY_CB } });
        expect(signed.back.searchParams.get('iss')).toBe(testConfig.issuer);
        const grantDocs = [...db.store.values()].filter(d => d.model === 'GrantInfo');
        expect(grantDocs[0].payload.kind).toBe('poppy');

        // Poppy 4.1: the assertion's aud MUST be the issuer as a single string, never the token endpoint URL
        const viaEndpoint = await token({ grant_type: 'authorization_code', code: signed.code, redirect_uri: POPPY_CB, code_verifier: signed.verifier, ...(await assertionFields(base.replace('http:', 'https:') + '/oauth/token')) });
        expect(viaEndpoint.status).toBe(401);
        expect(viaEndpoint.body.error).toBe('invalid_client');
        const fresh = await signIn(new Browser(), { overrides: { client_id: POPPY, redirect_uri: POPPY_CB } });
        const noAssertion = await token({ grant_type: 'authorization_code', code: fresh.code, redirect_uri: POPPY_CB, client_id: POPPY, code_verifier: fresh.verifier });
        expect(noAssertion.status).toBe(401);
        const again = await signIn(new Browser(), { overrides: { client_id: POPPY, redirect_uri: POPPY_CB } });
        const issued = await token({ grant_type: 'authorization_code', code: again.code, redirect_uri: POPPY_CB, code_verifier: again.verifier, ...(await assertionFields()) });
        expect(issued.status).toBe(200);
        expect(issued.body.token_type).toBe('Bearer');

        // refreshing needs the assertion too, and rotates
        const refreshed = await token({ grant_type: 'refresh_token', refresh_token: issued.body.refresh_token, ...(await assertionFields()) });
        expect(refreshed.status).toBe(200);
        expect(refreshed.body.refresh_token).not.toBe(issued.body.refresh_token);
        const unsigned = await token({ grant_type: 'refresh_token', refresh_token: refreshed.body.refresh_token, client_id: POPPY });
        expect(unsigned.status).toBe(401);

        // and the token works on /mcp only with a Poppy-Session and Poppy-Version
        const delegated = await generateKeyPair('ES256', { extractable: true });
        const delegatedJwk = await exportJWK(delegated.publicKey);
        const dlg = await new SignJWT({ cnf: { jwk: delegatedJwk } })
            .setProtectedHeader({ alg: 'ES256', typ: 'poppy-delegation+jwt', kid: 'agent-1' })
            .setIssuer(POPPY).setIssuedAt().setExpirationTime('1h').setJti('d1').sign(agentKey.privateKey);
        const accessToken = refreshed.body.access_token;
        const session = async () => new SignJWT({
            sid: 'sid-1', sub: 'agent-user-7', htm: 'POST', htu: testConfig.resource,
            ath: crypto.createHash('sha256').update(accessToken).digest('base64url')
        }).setProtectedHeader({ alg: 'ES256', typ: 'poppy-session+jwt', kid: await calculateJwkThumbprint(delegatedJwk), poppy_dlg: dlg })
            .setIssuer(POPPY).setAudience(testConfig.issuer).setIssuedAt().setJti(crypto.randomUUID()).sign(delegated.privateKey);
        const gate = mcpAuthLib.createMcpAuth({
            getDb: () => db, fieldValue: {}, config: testConfig,
            fetchJson: async (/** @type {string} */ url) => documents[url]
        });
        const run = async (/** @type {Record<string, string>} */ headers) => {
            const req = /** @type {any} */ ({ headers: { authorization: 'Bearer ' + accessToken, ...headers }, method: 'POST' });
            const res = /** @type {any} */ ({ setHeader() {}, status(/** @type {number} */ code) { res.code = code; return res; }, json(/** @type {any} */ body) { res.body = body; return res; } });
            let passed = false;
            await gate.middleware(req, res, () => { passed = true; });
            return { passed, req, res };
        };
        const ok = await run({ 'poppy-session': await session(), 'poppy-version': '1.0' });
        expect(ok.passed).toBe(true);
        expect(ok.req.uid).toBe('uid-kyle');
        expect(ok.req.sid).toBe('sid-1');
        const noSession = await run({ 'poppy-version': '1.0' });
        expect(noSession.res.code).toBe(400);
        expect(noSession.res.body.error).toBe('invalid_session');
        // Poppy 3.4: a missing Poppy-Version is version_unsupported
        const noVersion = await run({ 'poppy-session': await session() });
        expect(noVersion.res.code).toBe(400);
        expect(noVersion.res.body.error).toBe('version_unsupported');
    });

    it('is refused scopes it did not ask for properly: unknown or none is invalid_scope (Poppy 4.7)', async () => {
        for (const scope of ['swrls:read admin', undefined]) {
            const started = await start(new Browser(), { client_id: POPPY, redirect_uri: POPPY_CB, scope });
            const back = new URL(started.location, base);
            expect(back.origin + back.pathname, String(scope)).toBe(POPPY_CB);
            expect(back.searchParams.get('error')).toBe('invalid_scope');
            expect(back.searchParams.get('iss')).toBe(testConfig.issuer);
        }
    });

    it('is refused bad scopes at /device/auth, before any code is shown', async () => {
        for (const scope of ['swrls:read admin', undefined]) {
            const form = { ...(await assertionFields()), ...(scope ? { scope } : {}) };
            const response = await fetch(base + '/oauth/device/auth', {
                method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https' },
                body: new URLSearchParams(/** @type {any} */ (form))
            });
            expect(response.status, String(scope)).toBe(400);
            const body = await response.json(); expect(body.error, JSON.stringify(body)).toBe('invalid_scope');
        }
        const good = await fetch(base + '/oauth/device/auth', {
            method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https' },
            body: new URLSearchParams(/** @type {any} */ ({ ...(await assertionFields()), scope: 'swrls:read' }))
        });
        expect(good.status).toBe(200);
        expect((await good.json()).user_code).toBeTruthy();
    });

    it('carries iss on a refusal too', async () => {
        const browser = new Browser();
        const started = await start(browser, { client_id: POPPY, redirect_uri: POPPY_CB });
        const uid = started.location.replace('/connect/', '');
        const { redirectTo } = await (await browser.request(`/connect/${uid}/deny`, { method: 'POST', headers: bearer('kyle'), json: {} })).json();
        const back = new URL((await browser.request(new URL(redirectTo, base).pathname)).headers.get('location') || '');
        expect(back.searchParams.get('error')).toBe('access_denied');
        expect(back.searchParams.get('iss')).toBe(testConfig.issuer);
    });
});
