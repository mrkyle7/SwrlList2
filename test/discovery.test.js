import { describe, it, expect, afterEach } from 'vitest';
import express from 'express';
// @ts-ignore CommonJS modules shared with server.js
import discovery from '../serverlib/discovery.js';
// @ts-ignore
import oauth from '../serverlib/oauth.js';

const config = oauth.readConfig({ OAUTH_ENABLED: 'true', PUBLIC_ORIGIN: 'https://swrl-list.com' });

/** @type {any} */
let server;
async function start(cfg) {
    const app = express();
    app.use(discovery.discoveryRouter({ config: cfg }));
    await new Promise(resolve => { server = app.listen(0, () => resolve(undefined)); });
    return `http://127.0.0.1:${server.address().port}`;
}
afterEach(() => new Promise(resolve => (server ? server.close(() => resolve(undefined)) : resolve(undefined))));

describe('the discovery documents', () => {
    it('publish poppy.json the way Poppy 1.0 section 3.1 asks', async () => {
        const base = await start(config);
        const response = await fetch(base + '/.well-known/poppy.json');
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('application/json');
        expect(response.headers.get('access-control-allow-origin')).toBe('*');
        const doc = await response.json();
        expect(doc.protocol_version).toBe('1.0');
        expect(doc.organization.domain).toBe('swrl-list.com');
        expect(doc.organization.name).toBe('Swrl List');
        expect(doc.organization.logo_uri).toBe('https://swrl-list.com/img/icon-512.png');
        // one authorization server, so no auth.issuer; it needs at least one of agent, apis, web
        expect(doc.auth.issuer).toBeUndefined();
        expect(doc.apis).toEqual([expect.objectContaining({ type: 'mcp', url: 'https://swrl-list.com/mcp' })]);
        expect(Object.keys(doc.auth.scopes)).toEqual(['swrls:read', 'swrls:write', 'swrls:social']);
        expect(doc.auth.scope_hints).toEqual({
            'swrls:read': { changes: 'none', personal_data: true },
            'swrls:write': { changes: 'reversible', personal_data: true },
            'swrls:social': { changes: 'irreversible', personal_data: true }
        });
        for (const hint of Object.values(doc.auth.scope_hints)) {
            expect(['none', 'reversible', 'irreversible']).toContain(hint.changes);
            expect(typeof hint.personal_data).toBe('boolean');
        }
    });

    it('publish both protected resource documents, each exactly naming its resource', async () => {
        const base = await start(config);
        const root = await (await fetch(base + '/.well-known/oauth-protected-resource')).json();
        expect(root.resource).toBe('https://swrl-list.com');
        expect(root.authorization_servers).toEqual(['https://swrl-list.com/oauth']);
        const mcp = await (await fetch(base + '/.well-known/oauth-protected-resource/mcp')).json();
        expect(mcp.resource).toBe('https://swrl-list.com/mcp');
        expect(mcp.authorization_servers).toEqual(['https://swrl-list.com/oauth']);
        expect(mcp.scopes_supported).toEqual(['swrls:read', 'swrls:write', 'swrls:social']);
        expect(mcp.bearer_methods_supported).toEqual(['header']);
    });

    it('publish the authorization server metadata with what Poppy requires', async () => {
        const base = await start(config);
        const doc = await (await fetch(base + '/.well-known/oauth-authorization-server/oauth')).json();
        expect(doc.issuer).toBe('https://swrl-list.com/oauth');
        expect(doc.protected_resources).toContain('https://swrl-list.com');
        expect(doc.protected_resources.every(r => !r.endsWith('/') || r.length === 0)).toBe(true);
        expect(doc.grant_types_supported).toEqual(expect.arrayContaining(['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code']));
        for (const field of ['token_endpoint', 'revocation_endpoint', 'authorization_endpoint', 'device_authorization_endpoint']) {
            expect(doc[field]).toMatch(/^https:\/\/swrl-list\.com\/oauth\//);
        }
        expect(doc.token_endpoint_auth_signing_alg_values_supported).toEqual(expect.arrayContaining(['ES256', 'PS384']));
        expect(doc.code_challenge_methods_supported).toEqual(['S256']);
        expect(doc.client_id_metadata_document_supported).toBe(true);
        expect(doc.dpop_signing_alg_values_supported).toBeUndefined();
    });

    it('answer 404 for all of them while OAuth is off, and allow reading from any site', async () => {
        const base = await start({ ...config, enabled: false });
        for (const path of ['/.well-known/poppy.json', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server/oauth']) {
            const response = await fetch(base + path);
            expect(response.status, path).toBe(404);
        }
        const preflight = await fetch(base + '/.well-known/poppy.json', { method: 'OPTIONS' });
        expect(preflight.status).toBe(204);
        expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
    });

    it('write the domain with its port only when it is not 443', () => {
        expect(discovery.organizationDomain({ origin: 'https://swrl-list.com' })).toBe('swrl-list.com');
        expect(discovery.organizationDomain({ origin: 'https://swrl-list.com:443' })).toBe('swrl-list.com');
        expect(discovery.organizationDomain({ origin: 'http://localhost:8080' })).toBe('localhost:8080');
    });
});
