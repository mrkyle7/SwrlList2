// @ts-nocheck server code (CommonJS, like server.js); its logic is tested in test/auth.test.js
// Personal access tokens (PATs) for the MCP endpoint, and the two ways a
// request proves who it is:
//
//   requireFirebaseUser  a Firebase ID token (the app, signed in, not anonymous):
//                        the /api/v1/tokens routes that make, list and revoke tokens
//   requirePat           Authorization: Bearer swrl_pat_<64 hex>: /mcp
//
// Only the SHA-256 of a token is stored, as the id of apiTokens/{hash}:
// { uid, label, scopes, createdAt, lastUsedAt, revoked }. The token itself is
// shown once, when it is made. firestore.rules refuse every client read and
// write of apiTokens; only this server (firebase-admin) touches them.
//
// Tested in test/auth.test.js with a fake Firestore.

const nodeCrypto = require('crypto');
const express = require('express');

const TOKEN_PREFIX = 'swrl_pat_';
const TOKEN_PATTERN = /^swrl_pat_[0-9a-f]{64}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const COLLECTION = 'apiTokens';

/** What a token may do. */
const SCOPES = Object.freeze(['swrls:read', 'swrls:write', 'swrls:social']);
/** Tokens one person may have at once (not revoked). */
const MAX_ACTIVE_TOKENS = 20;
const MAX_LABEL_LENGTH = 60;
/** lastUsedAt is written at most this often per token, not on every call. */
const LAST_USED_EVERY_MS = 10 * 60 * 1000;

/** @returns {string} a new token: swrl_pat_ and 32 random bytes as hex */
function generateToken() {
  return TOKEN_PREFIX + nodeCrypto.randomBytes(32).toString('hex');
}

/**
 * @param {string} token
 * @returns {string} its SHA-256, hex: the apiTokens doc id
 */
function hashToken(token) {
  return nodeCrypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/** @param {any} token */
function isTokenFormat(token) {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

/**
 * @param {any} input
 * @returns {string[] | undefined} known scopes, each once, in SCOPES order;
 *   undefined when empty, not a list, or naming a scope that does not exist
 */
function cleanScopes(input) {
  if (!Array.isArray(input) || input.length === 0) return undefined;
  if (!input.every(scope => SCOPES.includes(scope))) return undefined;
  return SCOPES.filter(scope => input.includes(scope));
}

/**
 * @param {any} input
 * @returns {string | undefined} trimmed, inner whitespace collapsed, 1 to 60 characters
 */
function cleanTokenLabel(input) {
  const label = typeof input === 'string' ? input.trim().replace(/\s+/g, ' ') : '';
  return label.length > 0 && label.length <= MAX_LABEL_LENGTH ? label : undefined;
}

/**
 * @param {string[] | undefined} scopes
 * @param {string} scope
 */
function hasScope(scopes, scope) {
  return Array.isArray(scopes) && scopes.includes(scope);
}

/**
 * The bearer token in an Authorization header.
 *
 * @param {any} header
 * @returns {string | undefined}
 */
function bearer(header) {
  const match = typeof header === 'string' ? /^Bearer\s+(\S+)\s*$/i.exec(header) : null;
  return match ? match[1] : undefined;
}

/** @param {any} value a Firestore Timestamp, Date or nothing */
function iso(value) {
  if (!value) return undefined;
  const date = typeof value.toDate === 'function' ? value.toDate() : value instanceof Date ? value : undefined;
  return date && !isNaN(date.getTime()) ? date.toISOString() : undefined;
}

/**
 * Makes a token for a person. Refused when they already have MAX_ACTIVE_TOKENS.
 *
 * @param {any} db firebase-admin Firestore (or the test fake)
 * @param {string} uid
 * @param {{label: string, scopes: string[]}} request already cleaned
 * @param {{serverTimestamp: () => any}} fieldValue
 * @returns {Promise<{token: string, id: string, label: string, scopes: string[]} | {error: string, status: number}>}
 */
async function createToken(db, uid, request, fieldValue) {
  const existing = await db.collection(COLLECTION).where('uid', '==', uid).get();
  const active = existing.docs.filter(doc => doc.data().revoked !== true).length;
  if (active >= MAX_ACTIVE_TOKENS) {
    return { status: 409, error: `You have ${MAX_ACTIVE_TOKENS} tokens already. Revoke one first.` };
  }
  const token = generateToken();
  const id = hashToken(token);
  await db.collection(COLLECTION).doc(id).set({
    uid,
    label: request.label,
    scopes: request.scopes,
    createdAt: fieldValue.serverTimestamp(),
    lastUsedAt: null,
    revoked: false
  });
  return { token, id, label: request.label, scopes: request.scopes };
}

/**
 * A person's tokens that are not revoked, newest first. Never the token itself.
 *
 * @param {any} db
 * @param {string} uid
 * @returns {Promise<{id: string, label: string, scopes: string[], createdAt?: string, lastUsedAt?: string}[]>}
 */
async function listTokens(db, uid) {
  const snapshot = await db.collection(COLLECTION).where('uid', '==', uid).get();
  return snapshot.docs
    .map(doc => ({ id: doc.id, data: doc.data() }))
    .filter(({ data }) => data.revoked !== true)
    .map(({ id, data }) => ({
      id,
      label: data.label,
      scopes: Array.isArray(data.scopes) ? data.scopes : [],
      createdAt: iso(data.createdAt),
      lastUsedAt: iso(data.lastUsedAt)
    }))
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/**
 * Revokes one of a person's tokens. Someone else's token, or one that does not
 * exist, reads as not found.
 *
 * @param {any} db
 * @param {string} uid
 * @param {any} id the token's hash
 * @param {{serverTimestamp: () => any}} fieldValue
 * @returns {Promise<boolean>} whether it was theirs (and is now revoked)
 */
async function revokeToken(db, uid, id, fieldValue) {
  if (typeof id !== 'string' || !HASH_PATTERN.test(id)) return false;
  const ref = db.collection(COLLECTION).doc(id);
  const doc = await ref.get();
  if (!doc.exists || doc.data().uid !== uid) return false;
  await ref.update({ revoked: true, revokedAt: fieldValue.serverTimestamp() });
  return true;
}

/**
 * Express middleware: a Firebase ID token from a signed-in, non-anonymous
 * user. Sets req.uid.
 *
 * @param {() => {verifyIdToken: (token: string) => Promise<any>}} getAuth firebase-admin Auth
 * @param {{anonymousMessage?: string}} [options] what an anonymous visitor is told
 */
function requireFirebaseUser(getAuth, options = {}) {
  const anonymousMessage = options.anonymousMessage || 'Log in to make tokens';
  return async function (req, res, next) {
    const token = bearer(req.headers.authorization);
    // a PAT can never make or revoke tokens
    if (!token || token.startsWith(TOKEN_PREFIX)) {
      return res.status(401).json({ error: 'Sign in first' });
    }
    try {
      const decoded = await getAuth().verifyIdToken(token);
      if (!decoded || !decoded.uid || (decoded.firebase && decoded.firebase.sign_in_provider === 'anonymous')) {
        return res.status(403).json({ error: anonymousMessage });
      }
      req.uid = decoded.uid;
      next();
    } catch (error) {
      return res.status(401).json({ error: 'Sign in first' });
    }
  };
}

/**
 * Express middleware: Authorization: Bearer swrl_pat_..., not revoked. Sets
 * req.uid, req.scopes and req.tokenId. Every failure is the same plain 401.
 *
 * @param {() => any} getDb firebase-admin Firestore
 * @param {{serverTimestamp: () => any}} fieldValue
 * @param {{now?: () => number}} [options]
 */
function requirePat(getDb, fieldValue, options = {}) {
  const now = options.now || Date.now;
  return async function (req, res, next) {
    const refuse = () => {
      res.setHeader('WWW-Authenticate', options.challenge ? options.challenge() : 'Bearer realm="swrl-list"');
      return res.status(401).json({ error: 'A valid Swrl List access token is required' });
    };
    const token = bearer(req.headers.authorization);
    if (!isTokenFormat(token)) return refuse();
    const id = hashToken(token);
    let data;
    try {
      const ref = getDb().collection(COLLECTION).doc(id);
      const doc = await ref.get();
      if (!doc.exists) return refuse();
      data = doc.data();
      if (data.revoked === true || typeof data.uid !== 'string' || !data.uid) return refuse();
      const lastUsed = data.lastUsedAt && typeof data.lastUsedAt.toMillis === 'function' ? data.lastUsedAt.toMillis() : 0;
      if (now() - lastUsed > LAST_USED_EVERY_MS) {
        ref.update({ lastUsedAt: fieldValue.serverTimestamp() })
          .catch(error => console.error('Could not note a token was used: ' + error.message));
      }
    } catch (error) {
      console.error('Token check failed: ' + error.message);
      return res.status(503).json({ error: 'Try again shortly' });
    }
    req.uid = data.uid;
    req.scopes = Array.isArray(data.scopes) ? SCOPES.filter(scope => data.scopes.includes(scope)) : [];
    req.tokenId = id;
    next();
  };
}

/**
 * Requests per token per minute: a runaway assistant cannot run up reads,
 * writes or third-party calls. In memory, per instance.
 */
class RateLimit {
  /**
   * @param {number} perMinute
   * @param {() => number} [now]
   */
  constructor(perMinute, now = Date.now) {
    this.perMinute = perMinute;
    this.now = now;
    /** @type {Map<string, {start: number, count: number}>} */
    this.windows = new Map();
  }

  /**
   * @param {string} key
   * @returns {boolean} whether this request may go ahead
   */
  take(key) {
    const now = this.now();
    let window = this.windows.get(key);
    if (!window || now - window.start >= 60000) {
      if (this.windows.size > 10000) this.windows.clear();
      window = { start: now, count: 0 };
      this.windows.set(key, window);
    }
    window.count++;
    return window.count <= this.perMinute;
  }
}

/**
 * The routes the Settings screen uses: GET (list), POST (make) and DELETE
 * /:id (revoke), under /api/v1/tokens. Answers are never cached.
 *
 * @param {{getDb: () => any, getAuth: () => any, fieldValue: {serverTimestamp: () => any}}} deps
 * @returns {import('express').Router}
 */
function tokenRoutes(deps) {
  const router = express.Router();
  router.use(express.json({ limit: '4kb' }));
  router.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.use(requireFirebaseUser(deps.getAuth));

  router.get('/', async function (req, res) {
    try {
      res.json({ tokens: await listTokens(deps.getDb(), req.uid) });
    } catch (error) {
      console.error('Could not list tokens: ' + error.message);
      res.status(503).json({ error: 'Could not load your tokens' });
    }
  });

  router.post('/', async function (req, res) {
    const body = req.body || {};
    const label = cleanTokenLabel(body.label);
    const scopes = cleanScopes(body.scopes);
    if (!label || !scopes) {
      return res.status(400).json({ error: 'Give the token a name (up to 60 characters) and at least one permission' });
    }
    try {
      const made = await createToken(deps.getDb(), req.uid, { label, scopes }, deps.fieldValue);
      if ('error' in made) return res.status(made.status).json({ error: made.error });
      res.status(201).json(made);
    } catch (error) {
      console.error('Could not make a token: ' + error.message);
      res.status(503).json({ error: 'Could not make the token' });
    }
  });

  router.delete('/:id', async function (req, res) {
    try {
      const revoked = await revokeToken(deps.getDb(), req.uid, req.params.id, deps.fieldValue);
      if (!revoked) return res.status(404).json({ error: 'No such token' });
      res.status(204).end();
    } catch (error) {
      console.error('Could not revoke a token: ' + error.message);
      res.status(503).json({ error: 'Could not revoke the token' });
    }
  });

  return router;
}

module.exports = {
  TOKEN_PREFIX, SCOPES, COLLECTION, MAX_ACTIVE_TOKENS, LAST_USED_EVERY_MS,
  generateToken, hashToken, isTokenFormat, cleanScopes, cleanTokenLabel, hasScope, bearer,
  createToken, listTokens, revokeToken, requireFirebaseUser, requirePat, RateLimit, tokenRoutes
};
