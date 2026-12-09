// @ts-nocheck server code (CommonJS); tested in test/mcpAuth.test.js
// Who is calling /mcp. Two kinds of bearer token are accepted, and both end the
// same way, with req.uid, req.scopes and req.tokenId set from the token's own
// data (never from anything the caller sends), so the tools never know which
// it was:
//
//   swrl_pat_<64 hex>   a personal access token (serverlib/auth.js requirePat),
//                       unchanged. Only its 401 challenge gains resource_metadata
//                       once OAuth is on.
//   a JWT               an OAuth access token this server issued (serverlib/oauth.js):
//                       ES256, typ at+jwt, our issuer, aud exactly the /mcp URL,
//                       unexpired, AND its grant still there: each request looks
//                       the grant up, so Disconnect in Settings works at once.
//
// An agent that signed in with private_key_jwt (a Poppy agent) must also send
// Poppy-Session (serverlib/poppySession.js); a public PKCE client need not.
//
// Answers (RFC 6750 / 9728 and Poppy 1.0 section 5.3):
//   401 invalid_token       no, bad or expired token, or the grant is gone
//   400 invalid_session     Poppy-Session missing or wrong (400 so the agent
//                           does not throw away a good token)
//   403 insufficient_scope  the tool called needs a scope the token lacks

const auth = require('./auth');
const adapterLib = require('./oauthAdapter');
const { createSessionVerifier, SessionError } = require('./poppySession');

const nodeCrypto = require('crypto');

/**
 * Poppy Sessions (5.3-5.5). A Session is (agent, sid, the agent's user ID). The
 * first request with a new one starts it; we remember it in oauthArtifacts as
 * PoppySession:<hash> with the account it acts for. It ends after a day without
 * use, and the ending is remembered for a week (then TTL deletes it and the sid
 * may start afresh, which the spec allows). A Session used with another
 * account's access token is refused as session_ended (5.4), so the agent starts
 * a new one rather than mixing two accounts in one Session.
 */
const SESSION_IDLE_MS = 24 * 60 * 60 * 1000;
const SESSION_REMEMBER_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_TOUCH_MS = 10 * 60 * 1000;
const SESSION_CACHE_MS = 60 * 1000;
const SESSION_CACHE_MAX = 1000;

const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const GRANT_ID = /^[A-Za-z0-9_-]{20,64}$/;
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'oth'];

/**
 * @param {Object} config readConfig() of serverlib/oauth.js
 * @param {{error?: string, scope?: string}} [parts]
 * @returns {string} a WWW-Authenticate value
 */
function challenge(config, parts = {}) {
  const fields = ['realm="swrl-list"'];
  if (parts.error) fields.push(`error="${parts.error}"`);
  if (parts.scope) fields.push(`scope="${parts.scope}"`);
  if (config.enabled) fields.push(`resource_metadata="${config.origin}/.well-known/oauth-protected-resource/mcp"`);
  return 'Bearer ' + fields.join(', ');
}

/**
 * The scope a request needs: the called tools' (from a tools/call or a batch), else swrls:read.
 * @param {any} body @param {Record<string, string>} [scopeOf]
 */
function neededScope(body, scopeOf = {}) {
  const needs = new Set();
  for (const message of Array.isArray(body) ? body : [body]) {
    const name = message && message.method === 'tools/call' && message.params && message.params.name;
    if (name && Object.prototype.hasOwnProperty.call(scopeOf, name)) needs.add(scopeOf[name]);
  }
  return needs.size ? [...needs].join(' ') : 'swrls:read';
}

/** @param {any[]} jwks private signing keys @returns {any[]} their public halves */
function publicKeys(jwks) {
  return jwks.filter(key => key && key.kty === 'EC' && (!key.alg || key.alg === 'ES256') && (!key.use || key.use === 'sig'))
    .map(key => Object.fromEntries(Object.entries(key).filter(([name]) => !PRIVATE_MEMBERS.includes(name))));
}

/**
 * @param {Object} deps
 * @param {() => any} deps.getDb
 * @param {any} deps.fieldValue
 * @param {any} deps.config readConfig()
 * @param {() => Promise<any>} [deps.getJose]
 * @param {() => number} [deps.now]
 * @param {(url: string) => Promise<any>} [deps.fetchJson]
 * @param {Record<string, string>} [deps.scopeOf] tool name -> the scope it needs
 */
function createMcpAuth(deps) {
  const config = deps.config;
  const now = deps.now || Date.now;
  const getJose = deps.getJose || (() => import('jose'));
  const pat = auth.requirePat(deps.getDb, deps.fieldValue, { now, challenge: () => challenge(config) });
  const sessions = createSessionVerifier({
    audiences: [config.origin, config.issuer], resource: config.resource, getJose, fetchJson: deps.fetchJson, now
  });
  /** @type {Promise<any> | undefined} */
  let keySet;

  function localKeys() {
    if (!keySet) {
      keySet = getJose().then(jose => jose.createLocalJWKSet({ keys: publicKeys(config.jwks) }));
    }
    return keySet;
  }

  /** @param {import('express').Response} res @param {{error: string, scope?: string}} parts */
  function refuse(res, parts) {
    res.setHeader('WWW-Authenticate', challenge(config, parts));
    return res.status(401).json({ error: parts.error === 'invalid_token' ? 'A valid Swrl List access token is required' : 'Unauthorized' });
  }

  /** @param {string} token @returns {Promise<any | null>} the claims of a token we issued, or null */
  async function verifyJwt(token) {
    if (!config.enabled || config.jwksError || config.jwks.length === 0) return null;
    try {
      const jose = await getJose();
      const { payload } = await jose.jwtVerify(token, await localKeys(), {
        typ: 'at+jwt', algorithms: ['ES256'], issuer: config.issuer, audience: config.resource,
        clockTolerance: 5, currentDate: new Date(now())
      });
      // a sender-constrained token (DPoP, mTLS) would need its proof checked here: refuse rather than treat it as a plain bearer
      if (payload.cnf) return null;
      if (typeof payload.sub !== 'string' || !payload.sub || typeof payload.client_id !== 'string'
        || typeof payload.grant_id !== 'string' || !GRANT_ID.test(payload.grant_id) || typeof payload.scope !== 'string') return null;
      return payload;
    } catch (error) {
      return null;
    }
  }

  /** @returns {Promise<{grant: any, info: any} | null>} */
  async function loadGrant(claims) {
    const db = deps.getDb();
    const [grant, info] = await db.getAll(
      db.doc(`${adapterLib.COLLECTION}/${adapterLib.docId('Grant', claims.grant_id)}`),
      db.doc(`${adapterLib.COLLECTION}/${adapterLib.docId('GrantInfo', claims.grant_id)}`)
    );
    const live = (/** @type {any} */ snapshot) => {
      if (!snapshot.exists) return null;
      const data = snapshot.data();
      const expires = data.expiresAt && (typeof data.expiresAt.toMillis === 'function' ? data.expiresAt.toMillis() : data.expiresAt instanceof Date ? data.expiresAt.getTime() : 0);
      return expires && expires <= now() ? null : data;
    };
    const grantData = live(grant);
    const infoData = live(info);
    // both must still be there, and belong to the person the token names
    if (!grantData || !infoData || infoData.accountId !== claims.sub) return null;
    if (grantData.payload && grantData.payload.accountId !== claims.sub) return null;
    if (grantData.payload && grantData.payload.clientId !== claims.client_id) return null;
    return { grant: grantData, info: infoData.payload || {} };
  }

  /** @type {Map<string, {record: any, at: number}>} */
  const sessionCache = new Map();

  /**
   * Starts, continues or refuses a Poppy Session.
   * @param {{clientId: string, sid: string, sub: string, uid: string}} key
   * @returns {Promise<'ok' | 'ended'>}
   */
  async function sessionState(key) {
    const id = nodeCrypto.createHash('sha256').update([key.clientId, key.sid, key.sub].join('\n')).digest('base64url');
    const ref = deps.getDb().doc(`${adapterLib.COLLECTION}/${adapterLib.docId('PoppySession', id)}`);
    const nowMs = now();
    const cached = sessionCache.get(id);
    let record = cached && nowMs - cached.at < SESSION_CACHE_MS ? cached.record : undefined;
    if (!record) {
      const snapshot = await ref.get();
      record = snapshot.exists ? snapshot.data() : null;
    }
    const remember = (/** @type {any} */ value) => {
      sessionCache.set(id, { record: value, at: nowMs });
      while (sessionCache.size > SESSION_CACHE_MAX) sessionCache.delete(sessionCache.keys().next().value);
    };
    const expiresAt = (/** @type {number} */ from) => new Date(from + SESSION_IDLE_MS + SESSION_REMEMBER_MS);
    if (!record) {
      record = { model: 'PoppySession', id, accountId: key.uid, clientId: key.clientId, lastUsedAt: nowMs, ended: false, expiresAt: expiresAt(nowMs) };
      await ref.set(record);
      remember(record);
      return 'ok';
    }
    if (record.ended) return 'ended';
    if (record.accountId !== key.uid || nowMs - record.lastUsedAt > SESSION_IDLE_MS) {
      record = { ...record, ended: true, expiresAt: new Date(nowMs + SESSION_REMEMBER_MS) };
      // the ending is remembered whatever the account, so the sid cannot be taken over by switching accounts
      await ref.set(record);
      remember(record);
      return 'ended';
    }
    if (nowMs - record.lastUsedAt > SESSION_TOUCH_MS) {
      record = { ...record, lastUsedAt: nowMs, expiresAt: expiresAt(nowMs) };
      await ref.set(record);
    }
    remember(record);
    return 'ok';
  }

  /** The middleware: sets req.uid, req.scopes, req.tokenId, req.clientId, req.sid and req.viaOAuth. */
  async function middleware(req, res, next) {
    const token = (/^Bearer +(\S+)$/i.exec(String(req.headers.authorization || '')) || [])[1];
    if (token && auth.isTokenFormat(token)) return pat(req, res, next);
    // Poppy section 7 / RFC 6750 3.1: with no token, the challenge names the scope needed (OAuth on only, so a PAT-only site answers as before)
    if (!token) return refuse(res, config.enabled ? { scope: neededScope(req.body, deps.scopeOf) } : {});
    if (!JWT_PATTERN.test(token)) return refuse(res, { error: 'invalid_token' });
    const claims = await verifyJwt(token);
    if (!claims) return refuse(res, { error: 'invalid_token' });
    let granted;
    try {
      granted = await loadGrant(claims);
    } catch (error) {
      console.error('Grant check failed: ' + error.message);
      return res.status(503).json({ error: 'Try again shortly' });
    }
    if (!granted) return refuse(res, { error: 'invalid_token' });
    const tokenScopes = new Set(claims.scope.split(' '));
    // what the person approved, narrowed to scopes we know
    req.scopes = auth.SCOPES.filter(scope => tokenScopes.has(scope));
    if (req.scopes.length === 0) return refuse(res, { error: 'invalid_token' });
    req.uid = claims.sub;
    req.tokenId = 'grant:' + claims.grant_id;
    req.clientId = claims.client_id;
    req.viaOAuth = true;
    if (granted.info.kind === 'poppy') {
      try {
        const session = await sessions.verify({
          session: req.headers['poppy-session'], version: req.headers['poppy-version'],
          method: req.method, accessToken: token, clientId: claims.client_id
        });
        req.sid = session.sid;
        const state = await sessionState({ clientId: claims.client_id, sid: session.sid, sub: session.sub, uid: claims.sub });
        if (state !== 'ok') return res.status(400).json({ error: 'session_ended' });
      } catch (error) {
        if (!(error instanceof SessionError)) {
          console.error('Poppy-Session check failed: ' + error.message);
          return res.status(400).json({ error: 'invalid_session' });
        }
        return res.status(400).json({ error: error.code });
      }
    }
    next();
  }

  /**
   * For OAuth callers only: a tools/call (or every one in a batch) for a tool
   * the token's scopes do not allow is a 403 with a scope challenge, before the
   * MCP transport runs. (PATs keep the older answer, an error result.)
   *
   * @param {Record<string, string>} scopeOf tool name -> the scope it needs
   */
  function scopeCheck(scopeOf) {
    return function (req, res, next) {
      if (!req.viaOAuth) return next();
      const messages = Array.isArray(req.body) ? req.body : [req.body];
      const missing = [];
      for (const message of messages) {
        if (!message || message.method !== 'tools/call' || !message.params) continue;
        const needs = Object.prototype.hasOwnProperty.call(scopeOf, message.params.name) ? scopeOf[message.params.name] : undefined;
        if (needs && !auth.hasScope(req.scopes, needs) && !missing.includes(needs)) missing.push(needs);
      }
      if (missing.length === 0) return next();
      res.setHeader('WWW-Authenticate', challenge(config, { error: 'insufficient_scope', scope: missing.join(' ') }));
      return res.status(403).json({ error: 'insufficient_scope', scope: missing.join(' ') });
    };
  }

  return { middleware, scopeCheck, verifyJwt, sessions };
}

module.exports = { createMcpAuth, challenge, publicKeys, neededScope, JWT_PATTERN };
