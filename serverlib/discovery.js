// @ts-nocheck server code (CommonJS); tested in test/discovery.test.js
// The documents an agent finds before it ever signs in (Poppy 1.0 section 3,
// RFC 9728, RFC 8414). All are public, GET only, readable from any website
// (CORS *), and answer 404 while OAUTH_ENABLED is not true, so a site that has
// not turned OAuth on advertises nothing:
//
//   /.well-known/poppy.json                           what Swrl List offers an agent
//   /.well-known/oauth-protected-resource             resource = the site, names our issuer
//   /.well-known/oauth-protected-resource/mcp         resource = the /mcp URL (our 401 points here)
//   /.well-known/oauth-authorization-server/oauth     RFC 8414 metadata of the issuer
//
// The Poppy company identifier is the issuer; poppy.json leaves auth.issuer
// out because there is only one authorization server. /mcp accepts either as
// a Poppy-Session `aud` (serverlib/mcpAuth.js).

const express = require('express');
const scopesLib = require('./oauthScopes');

const CLIENT_AUTH_ALGS = ['ES256', 'ES384', 'PS256', 'PS384', 'RS256', 'EdDSA'];
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

/** @param {{origin: string}} config the host, with a port only when it is not 443 */
function organizationDomain(config) {
  const url = new URL(config.origin);
  return url.port && url.port !== '443' ? `${url.hostname}:${url.port}` : url.hostname;
}

/** @param {any} config readConfig() @returns {any} */
function poppyDocument(config) {
  const scopes = {};
  const hints = {};
  for (const scope of scopesLib.SCOPES) {
    scopes[scope] = scopesLib.SCOPE_INFO[scope].description;
    hints[scope] = { changes: scopesLib.SCOPE_INFO[scope].changes, personal_data: scopesLib.SCOPE_INFO[scope].personal_data };
  }
  return {
    protocol_version: '1.0',
    organization: {
      name: 'Swrl List',
      domain: organizationDomain(config),
      logo_uri: `${config.origin}/img/icon-512.png`
    },
    auth: { scopes, scope_hints: hints },
    apis: [{
      type: 'mcp',
      url: config.resource,
      description: 'Search for things to watch, read, listen to, play, eat at and go and see; read and add to your Swrl List; recommend things to friends.'
    }]
  };
}

/** @param {any} config @returns {any} */
function protectedResourceDocument(config, resource) {
  return {
    resource,
    authorization_servers: [config.issuer],
    scopes_supported: [...scopesLib.SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Swrl List'
  };
}

/** @param {any} config @returns {any} */
function authorizationServerDocument(config) {
  const base = config.issuer;
  return {
    issuer: base,
    authorization_endpoint: base + '/auth',
    token_endpoint: base + '/token',
    revocation_endpoint: base + '/token/revocation',
    device_authorization_endpoint: base + '/device/auth',
    jwks_uri: base + '/jwks',
    scopes_supported: [...scopesLib.SCOPES],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token', DEVICE_GRANT],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    token_endpoint_auth_signing_alg_values_supported: CLIENT_AUTH_ALGS,
    revocation_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    revocation_endpoint_auth_signing_alg_values_supported: CLIENT_AUTH_ALGS,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    // the one site and the one API this server protects; a Poppy agent checks the first
    protected_resources: [config.origin, config.resource]
  };
}

/**
 * @param {{config: any}} deps
 */
function discoveryRouter(deps) {
  const config = deps.config;
  const router = express.Router();
  /** @param {() => any} build */
  const serve = build => (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (!config.enabled) return res.status(404).json({ error: 'not_found' });
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.type('application/json').send(JSON.stringify(build()));
  };
  router.options(/^\/\.well-known\//, (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.status(204).end();
  });
  router.get('/.well-known/oauth-protected-resource', serve(() => protectedResourceDocument(config, config.origin)));
  router.get('/.well-known/oauth-protected-resource/mcp', serve(() => protectedResourceDocument(config, config.resource)));
  router.get('/.well-known/oauth-authorization-server/oauth', serve(() => authorizationServerDocument(config)));
  // last of all, and the one that makes agents try Swrl List: only after the three above exist
  router.get('/.well-known/poppy.json', serve(() => poppyDocument(config)));
  return router;
}

module.exports = { discoveryRouter, poppyDocument, protectedResourceDocument, authorizationServerDocument, organizationDomain };
