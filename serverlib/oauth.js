// @ts-nocheck server code (CommonJS, like server.js); its logic is tested in test/oauth.test.js
// The OAuth 2.1 authorization server that lets a person's own AI agent (Meta's
// Muse, Claude, ChatGPT, ...) sign in to /mcp without a hand-made personal
// access token. oidc-provider does the protocol (PKCE, codes, JWT access
// tokens, rotating refresh tokens with reuse detection, the device flow,
// Client ID Metadata Documents); this file only configures it and adds the
// parts that are ours: who the person is (their Firebase sign-in), the consent
// screen's API, and the guard rails. See docs/mcp.md ("Signing in with OAuth").
//
//   /oauth/*                 oidc-provider (issuer https://swrl-list.com/oauth)
//   /connect/:uid            the consent screen, a page of the app (src/screens/connectScreen.js)
//   /connect/:uid/details    what is being asked, for that screen
//   /connect/:uid/approve    the person said yes (a Firebase ID token proves who they are)
//   /connect/:uid/deny       the person said no
//
// Everything here is switched off (404) unless OAUTH_ENABLED=true, so the code
// can ship dark and be turned on after the owner steps.
//
// Rules this file keeps:
//  - agents are open to anyone (no allowlist), but only through a Client ID
//    Metadata Document; there is no dynamic registration endpoint
//  - PKCE S256 on every code request; no client secrets; no implicit flow
//  - every access token is a JWT whose `aud` is exactly the /mcp URL; an agent
//    that names another `resource` gets invalid_target, one that names none gets
//    /mcp (agents omit it at sign-in)
//  - the person is asked EVERY time, even for an agent they already connected,
//    and may approve fewer scopes than asked for
//  - the account is always the Firebase uid of the signed-in person who pressed
//    approve (never an existing browser session), and never an anonymous user
//  - the agent's name, logo and address are the agent's own claim: the screen
//    shows its host, and the logo only for agents the owner has verified

const express = require('express');
const auth = require('./auth');
const scopesLib = require('./oauthScopes');
const adapterLib = require('./oauthAdapter');

const ACCESS_TOKEN_SECONDS = 15 * 60;
const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;
const SESSION_SECONDS = 24 * 60 * 60;
const INTERACTION_SECONDS = 15 * 60;
const DEVICE_CODE_SECONDS = 10 * 60;
const UID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

/**
 * @param {Record<string, string | undefined>} [env]
 */
function readConfig(env = process.env) {
  const origin = (env.PUBLIC_ORIGIN || 'https://swrl-list.com').replace(/\/+$/, '');
  // terraform creates each secret with the placeholder "not-set" until the deploy fills it in
  const given = (/** @type {string | undefined} */ value) => (value && value !== 'not-set' ? value : '');
  /** @type {any[]} */
  let jwks = [];
  /** @type {string | undefined} */
  let jwksError;
  if (given(env.OAUTH_JWKS)) {
    // a bad value must not stop the whole site starting: it makes /oauth answer 503 instead
    try {
      const parsed = JSON.parse(given(env.OAUTH_JWKS));
      jwks = Array.isArray(parsed) ? parsed : Array.isArray(parsed.keys) ? parsed.keys : [parsed];
    } catch (error) {
      jwksError = 'OAUTH_JWKS is not valid JSON (make it with scripts/generate-oauth-keys.js)';
    }
  }
  return {
    jwksError,
    enabled: env.OAUTH_ENABLED === 'true',
    origin,
    issuer: origin + '/oauth',
    resource: origin + '/mcp',
    jwks,
    cookieKeys: given(env.OAUTH_COOKIE_KEYS).split(',').map(key => key.trim()).filter(Boolean),
    verifiedHosts: (env.OAUTH_VERIFIED_AGENT_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean)
  };
}

/**
 * Whether an agent's address looks like a public website: not an IP address,
 * not localhost, not a name that only exists on a private network. (The
 * library also refuses to fetch private addresses; this keeps the fetches we
 * make, and the ones we log, to real sites.)
 *
 * @param {string} hostname
 */
function isPublicHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host || host.includes(':') || host.startsWith('[')) return false;
  if (/^[0-9.]+$/.test(host)) return false;
  if (!host.includes('.')) return false;
  return !/\.(local|localhost|internal|lan|home|corp|intranet|test|invalid|example)$/.test(host);
}

/**
 * The /mcp URL is the only resource there is. An agent that names the site
 * itself is pointed at it; anything else is left to be refused.
 *
 * @param {string | undefined} requested
 * @param {{origin: string, resource: string}} config
 * @returns {string}
 */
function normaliseResource(requested, config) {
  if (!requested) return config.resource;
  const value = String(requested);
  return value === config.origin || value === config.origin + '/' ? config.resource : value;
}

/** @param {any} text */
function esc(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * The few server-made pages (the device code screens, errors): the app's look,
 * no scripts, nothing loaded from elsewhere.
 *
 * @param {string} title
 * @param {string} body html (already escaped where it holds data)
 */
function page(title, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} - Swrl List</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<style>
body{margin:0;background:#f4f4f6;color:#222;font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:420px;margin:40px auto;padding:24px;background:#fff;border-radius:16px;box-shadow:0 1px 4px rgba(0,0,0,.15)}
h1{font-size:22px;margin:0 0 12px}p{margin:0 0 16px}.brand{color:#d81b4f;font-weight:700;margin-bottom:8px}
.code{font-size:28px;font-weight:700;letter-spacing:.08em;text-align:center;margin:16px 0}
.error{color:#b3123f}.muted{color:#595959;font-size:14px}
input[type=text]{box-sizing:border-box;width:100%;height:48px;font-size:20px;text-align:center;text-transform:uppercase;letter-spacing:.08em;border:1px solid #bbb;border-radius:12px;margin-bottom:12px}
button{box-sizing:border-box;width:100%;min-height:48px;font-size:16px;font-weight:700;border-radius:24px;border:2px solid #d81b4f;background:#fff;color:#d81b4f;cursor:pointer;margin-bottom:8px}
button.main{background:#d81b4f;color:#fff}button:focus-visible,input:focus-visible{outline:3px solid #1769d6;outline-offset:2px}
</style></head><body><main><div class="brand">Swrl List</div><h1>${esc(title)}</h1>${body}</main></body></html>`;
}

/**
 * What the consent screen and Settings need to say about an agent.
 *
 * @param {any} client an oidc-provider Client
 * @param {{verifiedHosts: string[]}} config
 */
function describeClient(client, config) {
  let host = '';
  try { host = new URL(client.clientId).host; } catch (error) { host = String(client.clientId).slice(0, 80); }
  const verified = config.verifiedHosts.includes(host.toLowerCase());
  const name = String(client.clientName || host).slice(0, 80);
  return {
    id: client.clientId,
    name,
    host,
    verified,
    // a Poppy agent proves itself with a signed key; a plain MCP client is just PKCE
    kind: client.clientAuthMethod === 'private_key_jwt' ? 'poppy' : 'public',
    // the logo is the agent's own picture, so only an agent we have verified gets to show one
    ...(verified && client.logoUri ? { logoUri: String(client.logoUri) } : {})
  };
}

/**
 * Builds the oidc-provider instance.
 *
 * @param {ReturnType<typeof readConfig>} config
 * @param {{getDb: () => any, now?: () => number, limits?: {fetch?: any}}} deps
 */
async function createProvider(config, deps) {
  const { Provider, interactionPolicy, errors } = await import('oidc-provider');

  /**
   * Poppy 4.7: a Poppy agent asking for no scope, or one we do not offer, is refused (invalid_scope),
   * on Direct Sign-In (the redirect) and on Device Sign-In (at /device/auth, before any code is shown).
   * Public MCP clients may leave scope out and get the least (swrls:read).
   * @param {any} ctx
   */
  function checkPoppyScopes(ctx) {
    if (!ctx.oidc.client || ctx.oidc.client.clientAuthMethod !== 'private_key_jwt') return;
    const asked = String(ctx.oidc.params.scope || '').split(' ').filter(Boolean).filter(scope => scope !== 'offline_access');
    if (asked.length === 0 || asked.some(scope => !scopesLib.SCOPES.includes(scope))) {
      throw new errors.InvalidScope('ask for one or more of: ' + scopesLib.SCOPES.join(' '));
    }
  }
  if (config.jwksError) throw new Error(config.jwksError);
  if (config.jwks.length === 0) throw new Error('OAUTH_JWKS is not set (make keys with scripts/generate-oauth-keys.js)');
  if (config.cookieKeys.length === 0) throw new Error('OAUTH_COOKIE_KEYS is not set (make keys with scripts/generate-oauth-keys.js)');

  const fetchLimit = (deps.limits && deps.limits.fetch) || new auth.RateLimit(30, deps.now);
  const { Prompt, Check } = interactionPolicy;

  // The person signs in and consents on our own screen, and both are asked for
  // every time: an existing browser session is never trusted, so the account
  // that is connected is always the one that pressed Approve.
  const policy = interactionPolicy.base();
  policy.remove('login');
  policy.remove('consent');
  policy.add(new Prompt({ name: 'login', requestable: true },
    new Check('swrl_login', 'the person signs in every time', ctx => ctx.oidc.result && ctx.oidc.result.login ? Check.NO_NEED_TO_PROMPT : Check.REQUEST_PROMPT)));
  policy.add(new Prompt({ name: 'consent', requestable: true },
    new Check('swrl_consent', 'the person approves every time', ctx => ctx.oidc.result && ctx.oidc.result.consent ? Check.NO_NEED_TO_PROMPT : Check.REQUEST_PROMPT)));

  const provider = new Provider(config.issuer, {
    adapter: adapterLib.createAdapterClass(deps.getDb, deps.now),
    clients: [],
    jwks: { keys: config.jwks },
    cookies: { keys: config.cookieKeys },
    scopes: scopesLib.SCOPES,
    claims: {},
    clientAuthMethods: ['none', 'private_key_jwt'],
    // no id tokens are issued (no openid scope), but the schema still wants an alg we hold a key for.
    // Poppy agents prove themselves with ES256 or PS384 (both must be accepted).
    clientDefaults: { id_token_signed_response_alg: 'ES256' },
    enabledJWA: {
      idTokenSigningAlgValues: ['ES256'],
      clientAuthSigningAlgValues: ['ES256', 'ES384', 'PS256', 'PS384', 'RS256', 'EdDSA']
    },
    responseTypes: ['code'],
    pkce: { required: () => true },
    rotateRefreshToken: () => true,
    // every agent that can use refresh tokens gets them (and they rotate); no offline_access dance
    issueRefreshToken: async (ctx, client) => client.grantTypeAllowed('refresh_token'),
    // our sessions are throwaway: tokens must not die with them
    expiresWithSession: async () => false,
    findAccount: async (ctx, sub) => ({ accountId: sub, claims: async () => ({ sub }) }),
    extraTokenClaims: async (ctx, token) => (token.kind === 'AccessToken' && token.grantId ? { grant_id: token.grantId } : undefined),
    ttl: {
      AccessToken: ACCESS_TOKEN_SECONDS,
      AuthorizationCode: 60,
      DeviceCode: DEVICE_CODE_SECONDS,
      RefreshToken: REFRESH_TOKEN_SECONDS,
      Session: SESSION_SECONDS,
      Interaction: INTERACTION_SECONDS
    },
    clientBasedCORS: (ctx, origin, client) => {
      // a browser-based agent may call the token endpoint from its own page
      return (client.redirectUris || []).some(uri => { try { return new URL(uri).origin === origin; } catch (error) { return false; } });
    },
    // Poppy 4.1: a client assertion's aud MUST be the issuer, as one string (the library also takes the token endpoint URL)
    assertJwtClientAuthClaimsAndHeader: async (ctx, claims) => {
      if (claims.aud !== config.issuer) throw new errors.InvalidClientAuth('audience (aud) must be the issuer identifier, as a single string');
    },
    interactions: {
      policy,
      url: (ctx, interaction) => {
        checkPoppyScopes(ctx);
        return `/connect/${interaction.uid}`;
      }
    },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: false },
      registrationManagement: { enabled: false },
      introspection: { enabled: false },
      // tokens are plain bearer tokens: /mcp does not check DPoP proofs, so none may be issued bound to one
      dPoP: { enabled: false },
      userinfo: { enabled: false },
      revocation: { enabled: true },
      clientIdMetadataDocument: {
        enabled: true,
        ack: 'draft-03', // the draft this was built against; a library update that changes it warns
        allowFetch: async (ctx, clientId) => {
          let hostname;
          try { hostname = new URL(clientId).hostname; } catch (error) { return false; }
          if (!isPublicHostname(hostname)) return false;
          return fetchLimit.take(String((ctx.req && ctx.req.ip) || ctx.ip || 'unknown'));
        },
        allowClient: async (ctx, client) => {
          const method = client.clientAuthMethod;
          if (method !== 'none' && method !== 'private_key_jwt') return false;
          return (client.redirectUris || []).length > 0 || client.grantTypeAllowed(DEVICE_GRANT);
        }
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: async () => config.resource,
        useGrantedResource: async () => true,
        getResourceServerInfo: async (ctx, indicator) => {
          if (indicator !== config.resource) throw new errors.InvalidTarget();
          return {
            scope: scopesLib.SCOPES.join(' '),
            audience: config.resource,
            accessTokenTTL: ACCESS_TOKEN_SECONDS,
            accessTokenFormat: 'jwt',
            jwt: { sign: { alg: 'ES256' } }
          };
        }
      },
      deviceFlow: {
        enabled: true,
        deviceInfo: ctx => {
          checkPoppyScopes(ctx);
          return { ip: ctx.ip, ua: ctx.get('user-agent') };
        },
        charset: 'base-20',
        mask: '****-****',
        userCodeInputSource: async (ctx, form, out, err) => {
          let message = '<p>Enter the code your agent is showing.</p>';
          if (err && (err.userCode || err.name === 'NoCodeError')) message = '<p class="error">That code is not right. Check it and try again.</p>';
          else if (err && err.name === 'AbortedError') message = '<p class="error">The sign-in was cancelled.</p>';
          else if (err) message = '<p class="error">Something went wrong. Try again.</p>';
          ctx.type = 'html';
          ctx.body = page('Connect an agent', `${message}${form}<button class="main" type="submit" form="op.deviceInputForm">Continue</button>`);
        },
        userCodeConfirmSource: async (ctx, form, client, deviceInfo, userCode) => {
          const info = describeClient(ctx.oidc.client, config);
          ctx.type = 'html';
          ctx.body = page('Is this your agent?', `<p><strong>${esc(info.name)}</strong> (${esc(info.host)})${info.verified ? '' : ' - not verified by Swrl List'} wants to connect to your list.</p>
<p>It should be showing this code:</p><div class="code">${esc(userCode)}</div>
<p class="muted">If you did not start this, or the code is different, choose No.</p>${form}
<button class="main" type="submit" form="op.deviceConfirmForm">Yes, continue</button>
<button type="submit" form="op.deviceConfirmForm" name="abort" value="yes">No, cancel</button>`);
        },
        successSource: async ctx => {
          ctx.type = 'html';
          ctx.body = page('You are connected', '<p>You can close this page and go back to your agent.</p>');
        }
      }
    },
    renderError: async (ctx, out) => {
      ctx.type = 'html';
      const detail = out.error_description || out.error || 'Something went wrong';
      ctx.body = page('Something went wrong', `<p class="error">${esc(detail)}</p><p class="muted">Go back to your agent and start again.</p>`);
    }
  });
  provider.proxy = true;

  // The browser's own session is never trusted (login and consent are asked every time), so
  // there is nothing to keep once a sign-in is finished. Ending it also means a browser that
  // connects an agent for one account and then another is not sent through a "log out first" step.
  provider.use(async (ctx, next) => {
    await next();
    const route = ctx.oidc && ctx.oidc.route;
    if (route === 'resume' || route === 'device_resume') {
      try {
        const session = ctx.oidc.session;
        if (session && session.accountId) await session.destroy();
      } catch (error) {
        console.error('OAuth session cleanup failed:', error && error.message);
      }
    }
  });
  return provider;
}

/** The headers every /oauth and /connect answer carries. */
function securityHeaders(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  next();
}

/**
 * Agents leave `resource` out at sign-in, or name the site; either way the
 * token is for /mcp. Only the requests that start a sign-in are changed.
 *
 * @param {{origin: string, resource: string}} config
 */
function injectResource(config) {
  return function (req, res, next) {
    try {
      if (req.method === 'GET' && req.path === '/auth') {
        const url = new URL(req.url, 'http://x');
        const given = url.searchParams.getAll('resource');
        if (given.length === 0) url.searchParams.set('resource', config.resource);
        else if (given.length === 1) url.searchParams.set('resource', normaliseResource(given[0], config));
        req.url = url.pathname + url.search;
      } else if (req.method === 'POST' && (req.path === '/auth' || req.path === '/device/auth') && req.body) {
        const given = req.body.resource;
        req.body.resource = Array.isArray(given) ? given : normaliseResource(given, config);
      }
    } catch (error) {
      // a malformed request: the provider will refuse it in its own words
    }
    next();
  };
}

/**
 * @param {{
 *   config?: ReturnType<typeof readConfig>,
 *   getDb: () => any,
 *   getAuth: () => any,
 *   now?: () => number,
 *   rateLimits?: {ip?: number, device?: number, deviceStart?: number, approve?: number, fetch?: number},
 *   makeProvider?: (config: any, deps: any) => Promise<any>
 * }} deps
 * @returns {import('express').Router & {provider: () => Promise<any>}}
 */
function oauthRouter(deps) {
  const config = deps.config || readConfig();
  const router = express.Router();
  // requests a minute: per address for the protocol, per person for Approve
  const per = Object.assign({ ip: 120, device: 10, deviceStart: 20, approve: 10, fetch: 30 }, deps.rateLimits);
  const limits = {
    ip: new auth.RateLimit(per.ip, deps.now),
    device: new auth.RateLimit(per.device, deps.now),
    deviceStart: new auth.RateLimit(per.deviceStart, deps.now),
    approve: new auth.RateLimit(per.approve, deps.now),
    fetch: new auth.RateLimit(per.fetch, deps.now)
  };

  /** @type {Promise<any> | undefined} */
  let started;
  /** @type {any} */
  let callback;
  function getProvider() {
    if (!started) {
      started = (deps.makeProvider || createProvider)(config, { getDb: deps.getDb, now: deps.now, limits }).then(provider => {
        callback = provider.callback();
        return provider;
      }, error => {
        started = undefined;
        throw error;
      });
    }
    return started;
  }
  // @ts-ignore
  router.provider = getProvider;

  // /connect/:uid itself is a page of the app (the consent screen) and is not ours to answer;
  // only its API below it is.
  const gate = (req, res, next) => {
    if (!config.enabled) return res.status(404).json({ error: 'Not found' });
    next();
  };
  router.use('/oauth', gate, securityHeaders);

  // ---- /oauth: the protocol, by oidc-provider
  router.use('/oauth', (req, res, next) => {
    const ip = String(req.ip || 'unknown');
    if (!limits.ip.take(ip)) return res.status(429).json({ error: 'slow_down', error_description: 'Too many requests' });
    if (req.method === 'POST' && req.path === '/device' && !limits.device.take(ip)) {
      return res.status(429).send(page('Too many tries', '<p class="error">Wait a minute and try again.</p>'));
    }
    if (req.method === 'POST' && req.path === '/device/auth' && !limits.deviceStart.take(ip)) {
      return res.status(429).json({ error: 'slow_down', error_description: 'Too many requests' });
    }
    next();
  });
  router.use('/oauth', async (req, res, next) => {
    try {
      await getProvider();
    } catch (error) {
      console.error('OAuth server could not start:', error && error.message);
      return res.status(503).json({ error: 'temporarily_unavailable', error_description: 'Sign-in is not available right now' });
    }
    next();
  });
  const parseForm = express.urlencoded({ extended: false, limit: '16kb' });
  router.use('/oauth', (req, res, next) => {
    // only the requests we add a resource to are read here; the library reads the rest itself
    if (req.method === 'POST' && (req.path === '/auth' || req.path === '/device/auth')) return parseForm(req, res, next);
    next();
  }, injectResource(config), (req, res) => callback(req, res));

  // ---- /connect/:uid: the consent screen's API
  const connect = express.Router({ mergeParams: true });
  connect.use(gate, securityHeaders, auth.requireFirebaseUser(deps.getAuth, { anonymousMessage: 'Log in to connect an agent' }), express.json({ limit: '4kb' }));

  /**
   * @param {any} req
   * @param {any} res
   * @returns {Promise<{provider: any, interaction: any, client: any} | undefined>} undefined when it has answered
   */
  async function loadInteraction(req, res) {
    if (!UID_PATTERN.test(req.params.uid)) {
      res.status(400).json({ error: 'bad_request', message: 'That is not a connection request' });
      return undefined;
    }
    const provider = await getProvider();
    let interaction;
    try {
      interaction = await provider.interactionDetails(req, res);
    } catch (error) {
      res.status(410).json({ error: 'expired', message: 'This connection request has expired. Start again from your agent.' });
      return undefined;
    }
    if (interaction.uid !== req.params.uid) {
      res.status(400).json({ error: 'bad_request', message: 'That is not your connection request' });
      return undefined;
    }
    const client = await provider.Client.find(interaction.params.client_id);
    if (!client) {
      res.status(410).json({ error: 'expired', message: 'This agent could not be found. Start again from your agent.' });
      return undefined;
    }
    return { provider, interaction, client };
  }

  /** @param {any} interaction */
  function askedFor(interaction) {
    return scopesLib.requestedScopes(interaction.params.scope);
  }

  connect.get('/details', async (req, res) => {
    try {
      const found = await loadInteraction(req, res);
      if (!found) return;
      const info = describeClient(found.client, config);
      const asked = askedFor(found.interaction);
      res.json({
        client: info,
        scopes: scopesLib.describeScopes(asked),
        // an unverified agent has to be told, in so many words, that it can send things to friends
        needsSocialConfirm: asked.includes('swrls:social') && !info.verified
      });
    } catch (error) {
      console.error('connect details failed:', error && error.message);
      res.status(500).json({ error: 'Something went wrong' });
    }
  });

  connect.post('/approve', async (req, res) => {
    try {
      if (!limits.approve.take(req.uid)) return res.status(429).json({ error: 'Too many tries. Wait a minute.' });
      const found = await loadInteraction(req, res);
      if (!found) return;
      const { provider, interaction, client } = found;
      const info = describeClient(client, config);
      const asked = askedFor(interaction);
      const approved = Array.isArray(req.body && req.body.scopes) ? scopesLib.SCOPES.filter(scope => req.body.scopes.includes(scope)) : [];
      if (approved.length === 0 || req.body.scopes.some(scope => !asked.includes(scope))) {
        return res.status(400).json({ error: 'Choose at least one thing the agent may do, from what it asked for' });
      }
      if (approved.includes('swrls:social') && !info.verified && req.body.confirmSocial !== true) {
        return res.status(400).json({ error: 'Confirm that this agent may send things to your friends' });
      }
      const grant = new provider.Grant({ accountId: req.uid, clientId: client.clientId });
      grant.addResourceScope(config.resource, approved.join(' '));
      const grantId = await grant.save();
      await adapterLib.saveGrantInfo(deps.getDb(), grantId, {
        accountId: req.uid, clientId: client.clientId, name: info.name, host: info.host,
        logoUri: info.logoUri, verified: info.verified, kind: info.kind, scopes: approved
      }, deps.now);
      const redirectTo = await provider.interactionResult(req, res, {
        login: { accountId: req.uid, remember: false },
        consent: { grantId }
      }, { mergeWithLastSubmission: false });
      res.json({ redirectTo });
    } catch (error) {
      console.error('connect approve failed:', error && error.message);
      res.status(500).json({ error: 'Something went wrong' });
    }
  });

  connect.post('/deny', async (req, res) => {
    try {
      const found = await loadInteraction(req, res);
      if (!found) return;
      const redirectTo = await found.provider.interactionResult(req, res, {
        error: 'access_denied', error_description: 'The person did not allow this'
      }, { mergeWithLastSubmission: false });
      res.json({ redirectTo });
    } catch (error) {
      console.error('connect deny failed:', error && error.message);
      res.status(500).json({ error: 'Something went wrong' });
    }
  });

  router.use('/connect/:uid', (req, res, next) => (/^\/(details|approve|deny)\/?$/.test(req.path) ? connect(req, res, next) : next()));
  return router;
}

module.exports = {
  ACCESS_TOKEN_SECONDS, REFRESH_TOKEN_SECONDS,
  readConfig, isPublicHostname, normaliseResource, describeClient, createProvider, oauthRouter, injectResource, page, esc
};
