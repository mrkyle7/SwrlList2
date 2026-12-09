// @ts-nocheck server code (CommonJS); tested in test/poppySession.test.js
// Poppy 1.0 Poppy-Session verification (spec section 5.2 and 5.3), for the
// requests of agents that signed in with private_key_jwt.
//
// The Session JWT is NOT signed by a key the agent published. The agent
// publishes keys at its jwks_uri; one of them signs a short "delegation" JWT
// (poppy_dlg, typ poppy-delegation+jwt, at most 24 hours) that carries the
// public key (cnf.jwk) which then signs the Session JWT of each request:
//
//   Poppy-Session: <typ poppy-session+jwt, ES256, kid = cnf.jwk thumbprint,
//                   header poppy_dlg = the delegation>
//   claims: iss = the agent's client_id, aud = our identifier, sid, sub (an ID
//           the AGENT gives its user; we only keep it opaque and consistent),
//           htm, htu, iat, jti, ath = base64url SHA-256 of the access token
//
// A Session JWT signed directly by a jwks_uri key is refused. Failures answer
// HTTP 400 {"error": "invalid_session"} (never 401, so the agent keeps its
// valid access token). Replays of a jti inside the iat window are refused (per
// instance, in memory). Verified delegations are cached until they expire.

const nodeCrypto = require('crypto');
const { fetchPublicJson } = require('./safeFetch');

const IAT_WINDOW_SECONDS = 60;
const MAX_DELEGATION_SECONDS = 24 * 60 * 60;
const META_CACHE_MS = 5 * 60 * 1000;
const MAX_CACHE = 500;
const MAX_FIELD = 256;
const SESSION_TYP = 'poppy-session+jwt';
const DELEGATION_TYP = 'poppy-delegation+jwt';
const DELEGATION_ALGS = ['ES256', 'PS384'];

class SessionError extends Error {
  /** @param {'invalid_session' | 'version_unsupported'} code @param {string} [description] */
  constructor(code, description) {
    super(description || code);
    this.code = code;
  }
}

/** @param {string} value */
function sha256Base64Url(value) {
  return nodeCrypto.createHash('sha256').update(value, 'utf8').digest('base64url');
}

/** @param {Map<any, any>} map */
function trim(map) {
  while (map.size > MAX_CACHE) map.delete(map.keys().next().value);
}

/**
 * @param {Object} deps
 * @param {string[]} deps.audiences our identifiers an agent may use as `aud`
 * @param {string} deps.resource the exact /mcp URL, the `htu`
 * @param {() => Promise<any>} deps.getJose
 * @param {(url: string) => Promise<any>} [deps.fetchJson]
 * @param {() => number} [deps.now] milliseconds
 */
function createSessionVerifier(deps) {
  const fetchJson = deps.fetchJson || fetchPublicJson;
  const now = deps.now || Date.now;
  /** @type {Map<string, {keys: any[], at: number}>} */
  const metadata = new Map();
  /** @type {Map<string, {key: any, thumbprint: string, subject?: string, exp: number}>} */
  const delegations = new Map();
  /** @type {Map<string, number>} jti -> when it may be forgotten */
  const seen = new Map();

  /** @param {string} clientId */
  async function agentKeys(clientId) {
    const cached = metadata.get(clientId);
    if (cached && now() - cached.at < META_CACHE_MS) return cached.keys;
    const doc = await fetchJson(clientId);
    if (!doc || doc.client_id !== clientId || typeof doc.jwks_uri !== 'string') throw new SessionError('invalid_session', 'agent metadata');
    const jwksUrl = new URL(doc.jwks_uri);
    const clientUrl = new URL(clientId);
    // the keys must live on the agent's own site, so a document cannot point at somebody else's keys
    if (jwksUrl.hostname !== clientUrl.hostname) throw new SessionError('invalid_session', 'agent keys');
    const jwks = await fetchJson(doc.jwks_uri);
    if (!jwks || !Array.isArray(jwks.keys)) throw new SessionError('invalid_session', 'agent keys');
    metadata.set(clientId, { keys: jwks.keys, at: now() });
    trim(metadata);
    return jwks.keys;
  }

  /**
   * @param {string} delegationJwt
   * @param {string} clientId
   */
  async function checkDelegation(delegationJwt, clientId) {
    const cacheKey = sha256Base64Url(delegationJwt);
    const cached = delegations.get(cacheKey);
    if (cached && cached.exp * 1000 > now()) return cached;
    const jose = await deps.getJose();
    const header = jose.decodeProtectedHeader(delegationJwt);
    if (header.typ !== DELEGATION_TYP || !DELEGATION_ALGS.includes(header.alg) || typeof header.kid !== 'string') {
      throw new SessionError('invalid_session', 'delegation header');
    }
    const keys = await agentKeys(clientId);
    const jwk = keys.find(candidate => candidate && candidate.kid === header.kid);
    if (!jwk) throw new SessionError('invalid_session', 'delegation key');
    const signer = await jose.importJWK(jwk, header.alg);
    const { payload } = await jose.jwtVerify(delegationJwt, signer, {
      typ: DELEGATION_TYP, algorithms: DELEGATION_ALGS, issuer: clientId, clockTolerance: 5,
      currentDate: new Date(now())
    });
    if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number' || typeof payload.jti !== 'string') {
      throw new SessionError('invalid_session', 'delegation claims');
    }
    if (payload.exp - payload.iat > MAX_DELEGATION_SECONDS) throw new SessionError('invalid_session', 'delegation too long');
    const cnf = payload.cnf && payload.cnf.jwk;
    if (!cnf || typeof cnf !== 'object' || ['d', 'p', 'q', 'dp', 'dq', 'qi', 'k'].some(member => member in cnf)) {
      throw new SessionError('invalid_session', 'delegated key');
    }
    const key = await jose.importJWK(cnf, 'ES256');
    const entry = { key, thumbprint: await jose.calculateJwkThumbprint(cnf), subject: undefined, exp: payload.exp };
    delegations.set(cacheKey, entry);
    trim(delegations);
    return entry;
  }

  /**
   * @param {Object} request
   * @param {string | undefined} request.session the Poppy-Session header
   * @param {string | undefined} request.version the Poppy-Version header
   * @param {string} request.method
   * @param {string} request.accessToken
   * @param {string} request.clientId the client the access token was issued to
   * @returns {Promise<{sid: string, sub: string}>}
   * @throws {SessionError}
   */
  async function verify(request) {
    if (typeof request.session !== 'string' || !request.session || request.session.length > 8192) {
      throw new SessionError('invalid_session', 'missing');
    }
    // Poppy 3.4: an endpoint that checks the Session header MUST check Poppy-Version: missing or not 1.x is refused
    if (typeof request.version !== 'string' || !/^1\.\d+$/.test(request.version.trim())) {
      throw new SessionError('version_unsupported', 'Poppy-Version');
    }
    const jose = await deps.getJose();
    try {
      const header = jose.decodeProtectedHeader(request.session);
      if (header.typ !== SESSION_TYP || header.alg !== 'ES256' || typeof header.kid !== 'string' || typeof header.poppy_dlg !== 'string') {
        throw new SessionError('invalid_session', 'session header');
      }
      const delegation = await checkDelegation(header.poppy_dlg, request.clientId);
      if (header.kid !== delegation.thumbprint) throw new SessionError('invalid_session', 'session key');
      const { payload } = await jose.jwtVerify(request.session, delegation.key, {
        typ: SESSION_TYP, algorithms: ['ES256'], issuer: request.clientId,
        audience: deps.audiences, currentDate: new Date(now()), clockTolerance: 0
      });
      // aud must be one single string, compared exactly (jose accepted it from the list)
      if (typeof payload.aud !== 'string') throw new SessionError('invalid_session', 'aud');
      for (const claim of ['sid', 'sub', 'htm', 'htu', 'jti']) {
        if (typeof payload[claim] !== 'string' || !payload[claim] || payload[claim].length > MAX_FIELD) {
          throw new SessionError('invalid_session', claim);
        }
      }
      const iat = payload.iat;
      const nowSeconds = Math.floor(now() / 1000);
      if (typeof iat !== 'number' || Math.abs(nowSeconds - iat) > IAT_WINDOW_SECONDS) throw new SessionError('invalid_session', 'iat');
      if (payload.htm !== request.method) throw new SessionError('invalid_session', 'htm');
      if (payload.htu !== deps.resource && payload.htu !== deps.resource + '/') throw new SessionError('invalid_session', 'htu');
      if (payload.ath !== sha256Base64Url(request.accessToken)) throw new SessionError('invalid_session', 'ath');
      // one delegated key speaks for one user while the delegation lasts
      if (delegation.subject !== undefined && delegation.subject !== payload.sub) throw new SessionError('invalid_session', 'sub');
      delegation.subject = payload.sub;
      // a jti is good once
      const nowMs = now();
      for (const [jti, until] of seen) {
        if (until > nowMs) break;
        seen.delete(jti);
      }
      const replayKey = request.clientId + ' ' + payload.jti;
      if (seen.has(replayKey)) throw new SessionError('invalid_session', 'jti');
      seen.set(replayKey, nowMs + (IAT_WINDOW_SECONDS * 2 + 5) * 1000);
      trim(seen);
      return { sid: payload.sid, sub: payload.sub };
    } catch (error) {
      if (error instanceof SessionError) throw error;
      throw new SessionError('invalid_session', 'verification failed');
    }
  }

  return { verify };
}

module.exports = { createSessionVerifier, SessionError, sha256Base64Url, IAT_WINDOW_SECONDS };
