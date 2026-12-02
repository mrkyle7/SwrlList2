// @ts-nocheck server code (CommonJS, like server.js); its logic is tested in test/datathistleAuth.test.js
'use strict';

/**
 * Keeps a working Data Thistle access token for server.js (/api/v1/go/*).
 *
 * Data Thistle's Auth API (https://auth.datathistle.com/v1/, OpenAPI at
 * /openapi.yaml) issues an access token (about 30 days) and a refresh token
 * (about 60 days). POST /refresh, with the refresh token as the Bearer, answers
 * with a NEW access token AND a NEW refresh token, so the latest pair has to
 * be kept somewhere every instance and every restart can read:
 *
 * - Secret Manager secret swrl-list-datathistle-token (DATATHISTLE_SECRET_ID on
 *   Cloud Run) holds JSON {"access", "refresh", "seed"}. A plain token (no
 *   JSON) still works, without refreshing.
 * - The deploy workflow writes the pair from the GitHub secrets
 *   DATATHISTLE_TOKEN and DATATHISTLE_REFRESH_TOKEN only when they change
 *   (`seed` is a hash of them), so it never puts back a pair this server has
 *   already used up.
 * - The server refreshes REFRESH_BEFORE_MS before the access token runs out
 *   (checked on any request, not only Go's, so a quiet month does not break
 *   the chain), and once more if Data Thistle refuses the token. Before
 *   refreshing it reads the secret again, in case another instance already
 *   did. The new pair is added as a new secret version and the one it
 *   replaces destroyed (version 1 is terraform's placeholder and stays).
 * - Locally (no metadata server) the pair lives in memory only: set
 *   DATATHISTLE_TOKEN and, to try refreshing, DATATHISTLE_REFRESH_TOKEN.
 */

const https = require('https');

const AUTH_HOST = 'auth.datathistle.com';
/** Refresh this long before the access token expires. */
const REFRESH_BEFORE_MS = 7 * 24 * 60 * 60 * 1000;
/** After a failed refresh, wait this long before trying again (refused tokens stay refused). */
const RETRY_AFTER_MS = 15 * 60 * 1000;

/**
 * When a JWT expires, in ms since 1970, or undefined when it cannot tell.
 *
 * @param {string | undefined} token
 * @returns {number | undefined}
 */
function jwtExpiry(token) {
  const part = String(token || '').split('.')[1];
  if (!part) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : undefined;
  } catch (error) {
    return undefined;
  }
}

/**
 * The stored value: JSON {access, refresh, seed}, or a plain access token.
 * "not-set" (terraform's placeholder) and empty mean nothing.
 *
 * @param {string | undefined} value
 * @returns {{access?: string, refresh?: string, seed?: string}}
 */
function parseStored(value) {
  const text = String(value || '').trim();
  if (!text || text === 'not-set') return {};
  if (text.startsWith('{')) {
    try {
      const json = JSON.parse(text);
      return {
        access: typeof json.access === 'string' && json.access ? json.access : undefined,
        refresh: typeof json.refresh === 'string' && json.refresh ? json.refresh : undefined,
        seed: typeof json.seed === 'string' ? json.seed : undefined
      };
    } catch (error) {
      return {};
    }
  }
  return { access: text };
}

/**
 * Whether the access token should be renewed now: missing, or expiring within
 * REFRESH_BEFORE_MS (a token we cannot read the expiry of is left alone).
 *
 * @param {{access?: string}} tokens
 * @param {number} now
 * @returns {boolean}
 */
function needsRefresh(tokens, now) {
  if (!tokens.access) return true;
  const expires = jwtExpiry(tokens.access);
  return expires !== undefined && expires - REFRESH_BEFORE_MS <= now;
}

/**
 * The later-expiring of two pairs (another instance may have refreshed).
 *
 * @param {{access?: string}} a
 * @param {{access?: string}} b
 */
function newer(a, b) {
  return (jwtExpiry(b.access) || 0) > (jwtExpiry(a.access) || 0) ? b : a;
}

/**
 * Holds the pair and renews it. Everything that touches the network is passed
 * in, so the logic can be tested.
 */
class TokenKeeper {
  /**
   * @param {Object} options
   * @param {string | undefined} options.initial the value Cloud Run started with (DATATHISTLE_TOKEN)
   * @param {string} [options.refreshToken] a refresh token from the environment (local runs)
   * @param {() => Promise<{value: string, version?: string} | undefined>} [options.readLatest] the secret's latest version
   * @param {(value: string, replaces?: string) => Promise<string | void>} [options.save] add a version (and destroy the one it replaces); resolves with the new version
   * @param {(refreshToken: string) => Promise<{status: number, json: any}>} options.refresh POST /refresh
   * @param {() => number} [options.now]
   * @param {(message: string) => void} [options.log]
   */
  constructor(options) {
    this.tokens = parseStored(options.initial);
    if (!this.tokens.refresh && options.refreshToken) this.tokens.refresh = options.refreshToken;
    this.version = undefined;
    this.readLatest = options.readLatest || (async () => undefined);
    this.save = options.save || (async () => {});
    this.refreshCall = options.refresh;
    this.now = options.now || Date.now;
    this.log = options.log || console.log;
    this.renewing = undefined;
    this.failedAt = 0;
  }

  /** Whether there is anything to call Data Thistle with. */
  configured() {
    return Boolean(this.tokens.access || this.tokens.refresh);
  }

  /**
   * An access token to use now, renewed first when it is due.
   *
   * @returns {Promise<string | undefined>}
   */
  async accessToken() {
    if (needsRefresh(this.tokens, this.now())) await this.renew(false);
    // a token known to have expired would only spend a request on a 401
    const expires = jwtExpiry(this.tokens.access);
    return expires !== undefined && expires <= this.now() ? undefined : this.tokens.access;
  }

  /** Renews in the background when due; for every request, so the chain never lapses. */
  checkSoon() {
    if (this.tokens.refresh && needsRefresh(this.tokens, this.now())) {
      this.renew(false).catch(error => this.log(`Data Thistle token check failed: ${error.message}`));
    }
  }

  /**
   * Data Thistle refused the token we used: renew it (once at a time).
   *
   * @param {string} used the access token that was refused
   * @returns {Promise<string | undefined>} a different token to try, or undefined
   */
  async refused(used) {
    if (this.tokens.access === used) await this.renew(true);
    return this.tokens.access && this.tokens.access !== used ? this.tokens.access : undefined;
  }

  /** @param {boolean} force renew even if the token is not due */
  renew(force) {
    if (!this.renewing) {
      this.renewing = this._renew(force).finally(() => { this.renewing = undefined; });
    }
    return this.renewing;
  }

  async _renew(force) {
    const stale = this.tokens.access;
    // another instance (or a deploy) may have stored a newer pair
    try {
      const latest = await this.readLatest();
      if (latest) {
        const stored = parseStored(latest.value);
        this.version = latest.version;
        const before = this.tokens;
        this.tokens = newer(this.tokens, stored);
        if (!this.tokens.refresh && stored.refresh) this.tokens.refresh = stored.refresh;
        if (this.tokens !== before && this.tokens.access && this.tokens.access !== stale && !needsRefresh(this.tokens, this.now())) {
          this.log('Data Thistle: using the token another instance stored');
          return;
        }
      }
    } catch (error) {
      this.log(`Data Thistle: could not read the stored token (${error.message})`);
    }
    if (!force && !needsRefresh(this.tokens, this.now())) return;
    if (!this.tokens.refresh) {
      this.log('Data Thistle: no refresh token, so the access token cannot be renewed (set DATATHISTLE_REFRESH_TOKEN)');
      return;
    }
    if (this.now() - this.failedAt < RETRY_AFTER_MS) return;
    let answer;
    try {
      answer = await this.refreshCall(this.tokens.refresh);
    } catch (error) {
      this.failedAt = this.now();
      this.log(`Data Thistle refresh failed: ${error.message}`);
      return;
    }
    const json = answer && answer.json;
    if (!answer || answer.status !== 200 || !json || typeof json.accessToken !== 'string' || !json.accessToken) {
      this.failedAt = this.now();
      this.log(`Data Thistle refresh answered ${answer ? answer.status : 'nothing'}` +
        (answer && answer.status === 401 ? ': the refresh token has expired or was used up; put a new pair in the GitHub secrets DATATHISTLE_TOKEN and DATATHISTLE_REFRESH_TOKEN and deploy' : ''));
      return;
    }
    this.failedAt = 0;
    this.tokens = {
      access: json.accessToken,
      refresh: typeof json.refreshToken === 'string' && json.refreshToken ? json.refreshToken : this.tokens.refresh,
      seed: this.tokens.seed
    };
    const expires = jwtExpiry(this.tokens.access);
    this.log(`Data Thistle: token renewed${expires ? ', valid until ' + new Date(expires).toISOString().slice(0, 10) : ''}`);
    try {
      const saved = await this.save(JSON.stringify(this.tokens), this.version);
      if (saved) this.version = saved;
    } catch (error) {
      this.log(`Data Thistle: could not store the renewed token (${error.message}); this instance keeps it in memory`);
    }
  }
}

/**
 * POST /v1/refresh with the refresh token.
 *
 * @param {string} refreshToken
 * @returns {Promise<{status: number, json: any}>}
 */
function refreshCall(refreshToken) {
  return request({ host: AUTH_HOST, path: '/v1/refresh', method: 'POST',
    headers: { Authorization: 'Bearer ' + refreshToken, Accept: 'application/json', 'Content-Length': 0, 'User-Agent': 'SwrlList/2 (+https://swrl-list.com)' } });
}

/**
 * A small HTTPS request that resolves with the status and JSON.
 *
 * @param {https.RequestOptions} options
 * @param {string} [body]
 * @returns {Promise<{status: number, json: any}>}
 */
function request(options, body) {
  return new Promise((resolve, reject) => {
    const req = https.request({ timeout: 15000, ...options }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        let json;
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (error) { json = undefined; }
        resolve({ status: response.statusCode || 0, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/**
 * Secret Manager calls for one secret, as the Cloud Run service account.
 *
 * @param {string} secretId e.g. swrl-list-datathistle-token
 * @param {() => Promise<{token: string, project: string}>} serviceAccount
 */
function secretStore(secretId, serviceAccount) {
  const call = async (method, path, payload) => {
    const { token, project } = await serviceAccount();
    const body = payload ? JSON.stringify(payload) : undefined;
    const answer = await request({ host: 'secretmanager.googleapis.com', method,
      path: `/v1/projects/${project}/secrets/${secretId}${path}`,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, body);
    if (answer.status !== 200) throw new Error(`Secret Manager answered ${answer.status}`);
    return answer.json;
  };
  return {
    async readLatest() {
      const json = await call('GET', '/versions/latest:access');
      return { value: Buffer.from(json.payload.data, 'base64').toString('utf8'), version: String(json.name || '').split('/').pop() };
    },
    async save(value, replaces) {
      const added = await call('POST', ':addVersion', { payload: { data: Buffer.from(value, 'utf8').toString('base64') } });
      // only six active versions are free; version 1 is terraform's placeholder
      if (replaces && replaces !== '1') {
        await call('POST', `/versions/${replaces}:destroy`, {}).catch(() => {});
      }
      return String((added && added.name) || '').split('/').pop() || undefined;
    }
  };
}

module.exports = { REFRESH_BEFORE_MS, RETRY_AFTER_MS, jwtExpiry, parseStored, needsRefresh, TokenKeeper, refreshCall, secretStore };
