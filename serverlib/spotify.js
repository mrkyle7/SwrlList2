// @ts-nocheck server code (CommonJS, like server.js); its logic is tested in test/spotify.test.js
'use strict';

/**
 * Spotify as a source for Listen (albums and podcasts), called by server.js
 * (/api/v1/spotify/*).
 *
 * - Auth: the client credentials flow (no user signs in): POST
 *   accounts.spotify.com/api/token with the app's Client ID and Secret
 *   (SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET, from Secret Manager). The
 *   token lasts an hour; TokenCache keeps it, renews it a minute early, once at
 *   a time, and renews it when Spotify refuses it.
 * - Limits (as of Feb 2026, "Development Mode", which is what a personal app
 *   is): search answers at most 10 results a request; the batch endpoints are
 *   gone (one album or show per request); popularity, label, publisher and
 *   similar fields are gone. Dev-mode apps also have a quota shared by every
 *   app of the developer, and a rolling 30 second rate limit. Both answer 429.
 *   Cooldown makes the server stop calling for a while after one, so the
 *   client falls back to Apple Music at once instead of waiting on a refusal.
 * - Terms: Spotify's data must be shown with the Spotify logo and a link back
 *   to it, and artwork uncropped (the client does that; see Attribution.js).
 *   Answers are cached for an hour at most (server.js).
 */

const https = require('https');

const API_HOST = 'api.spotify.com';
const ACCOUNTS_HOST = 'accounts.spotify.com';
/** Search answers at most this many (Development Mode). */
const SEARCH_LIMIT = 10;
/** Spotify's catalogue differs by country; our people are in the UK. */
const DEFAULT_MARKET = 'GB';
/** Renew the token this long before it runs out. */
const RENEW_BEFORE_MS = 60 * 1000;
/** After a rate limit (no Retry-After given), stop calling for this long. */
const DEFAULT_COOLDOWN_S = 60;
/** After the quota is used up, stop for this long (it counts over a longer time). */
const QUOTA_COOLDOWN_S = 15 * 60;
/** Never wait longer than this on a Retry-After. */
const MAX_COOLDOWN_S = 60 * 60;

/**
 * A Spotify id: 22 letters and digits.
 *
 * @param {any} id
 * @returns {string | undefined}
 */
function cleanId(id) {
  const text = String(id || '').trim();
  return /^[A-Za-z0-9]{22}$/.test(text) ? text : undefined;
}

/**
 * The /search path for albums or shows.
 *
 * @param {{q: string, type: string, market?: string}} search
 * @returns {string | undefined} undefined when the words or the kind are not acceptable
 */
function searchPath(search) {
  const q = String(search.q || '').trim();
  if (q.length < 2 || q.length > 100) return undefined;
  if (search.type !== 'album' && search.type !== 'show') return undefined;
  const params = new URLSearchParams({
    q,
    type: search.type,
    limit: String(SEARCH_LIMIT),
    market: /^[A-Z]{2}$/.test(search.market || '') ? search.market : DEFAULT_MARKET
  });
  return '/v1/search?' + params.toString();
}

/** @param {any} value @returns {string | undefined} */
const text = value => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/**
 * The biggest picture, as Spotify gives it (never altered: its terms).
 *
 * @param {any} images [{url, width, height}, ...]
 * @returns {string | undefined}
 */
function bestImage(images) {
  const usable = (Array.isArray(images) ? images : []).filter(i => i && /^https:\/\//.test(i.url));
  usable.sort((a, b) => (b.width || 0) - (a.width || 0));
  return usable.length ? usable[0].url : undefined;
}

/**
 * @param {any} release "2022-07-01", "2022-07", "2022"
 * @returns {string | undefined} the year
 */
function yearOf(release) {
  const match = /^(\d{4})/.exec(String(release || ''));
  return match ? match[1] : undefined;
}

/**
 * A release date as precise as Spotify knows it: "2022-07-01", "2022-07" or "2022".
 *
 * @param {any} release
 * @returns {string | undefined}
 */
function releasedOf(release) {
  const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(String(release || ''));
  return match ? [match[1], match[2], match[3]].filter(Boolean).join('-') : undefined;
}

/**
 * An album trimmed to what the app shows.
 *
 * @param {any} album
 * @param {{genres?: string[]}} [extra] the artist's genres (an album has none of its own)
 * @returns {any | undefined}
 */
function slimAlbum(album, extra = {}) {
  if (!album || !cleanId(album.id) || !text(album.name)) return undefined;
  // its tracks come with an album's own answer (not with search results)
  const items = album.tracks && Array.isArray(album.tracks.items) ? album.tracks.items.filter(t => t && text(t.name)) : [];
  const trackList = items.slice(0, 60).map(t => ({
    n: typeof t.track_number === 'number' ? t.track_number : undefined,
    disc: typeof t.disc_number === 'number' ? t.disc_number : undefined,
    name: text(t.name),
    ms: typeof t.duration_ms === 'number' ? t.duration_ms : undefined,
    explicit: t.explicit === true ? true : undefined
  }));
  const copyrights = Array.isArray(album.copyrights) ? album.copyrights.filter(c => c && text(c.text)) : [];
  const line = (copyrights.find(c => c.type === 'P') || copyrights[0] || {}).text;
  const slim = {
    id: album.id,
    name: text(album.name),
    artists: (Array.isArray(album.artists) ? album.artists : []).map(a => text(a && a.name)).filter(Boolean),
    image: bestImage(album.images),
    year: yearOf(album.release_date),
    released: releasedOf(album.release_date),
    kind: text(album.album_type),
    tracks: typeof album.total_tracks === 'number' ? album.total_tracks : undefined,
    genres: Array.isArray(extra.genres) && extra.genres.length ? extra.genres.filter(text).slice(0, 5) : undefined,
    // the label field is gone in Development Mode; the copyright lines name it
    label: text(line) || text(album.label),
    discs: trackList.length ? Math.max(...trackList.map(t => t.disc || 1)) : undefined,
    trackList: trackList.length ? trackList : undefined,
    url: text(album.external_urls && album.external_urls.spotify) || `https://open.spotify.com/album/${album.id}`
  };
  return JSON.parse(JSON.stringify(slim)); // drop undefined
}

/**
 * A show (podcast) trimmed to what the app shows.
 *
 * @param {any} show
 * @returns {any | undefined}
 */
function slimShow(show) {
  if (!show || !cleanId(show.id) || !text(show.name)) return undefined;
  // its latest episodes come with a show's own answer (not with search results)
  const items = show.episodes && Array.isArray(show.episodes.items) ? show.episodes.items.filter(e => e && text(e.name)) : [];
  const episodeList = items.slice(0, 10).map(e => ({
    name: text(e.name),
    date: releasedOf(e.release_date),
    ms: typeof e.duration_ms === 'number' ? e.duration_ms : undefined
  }));
  const slim = {
    id: show.id,
    name: text(show.name),
    publisher: text(show.publisher), // gone in Development Mode, kept if Spotify sends it
    description: text(show.description) ? text(show.description).slice(0, 1000) : undefined,
    image: bestImage(show.images),
    episodes: typeof show.total_episodes === 'number' ? show.total_episodes : undefined,
    explicit: show.explicit === true ? true : undefined,
    episodeList: episodeList.length ? episodeList : undefined,
    url: text(show.external_urls && show.external_urls.spotify) || `https://open.spotify.com/show/${show.id}`
  };
  return JSON.parse(JSON.stringify(slim));
}

/**
 * A search answer: the items, trimmed (Spotify may put nulls in the list).
 *
 * @param {any} json
 * @param {'album' | 'show'} type
 * @returns {{items: any[]}}
 */
function searchAnswer(json, type) {
  const list = type === 'show' ? json && json.shows : json && json.albums;
  const items = list && Array.isArray(list.items) ? list.items : [];
  return { items: items.map(type === 'show' ? slimShow : item => slimAlbum(item)).filter(Boolean) };
}

/**
 * Keeps the access token: asks for one when there is none or it is nearly
 * out, once at a time, and forgets it when told Spotify refused it.
 * Everything that touches the network is passed in, so it can be tested.
 */
class TokenCache {
  /**
   * @param {Object} options
   * @param {() => Promise<{status: number, json: any}>} options.fetchToken POST /api/token
   * @param {() => number} [options.now]
   * @param {(message: string) => void} [options.log]
   */
  constructor(options) {
    this.fetchToken = options.fetchToken;
    this.now = options.now || Date.now;
    this.log = options.log || console.log;
    this.current = undefined;
    this.pending = undefined;
  }

  /** @returns {Promise<string>} a token to use now; rejects when Spotify will not give one */
  token() {
    if (this.current && this.current.expires - RENEW_BEFORE_MS > this.now()) return Promise.resolve(this.current.value);
    if (!this.pending) {
      this.pending = this.renew().finally(() => { this.pending = undefined; });
    }
    return this.pending;
  }

  /** Spotify refused this token: the next call gets a new one. @param {string} value */
  refused(value) {
    if (this.current && this.current.value === value) this.current = undefined;
  }

  async renew() {
    const answer = await this.fetchToken();
    const json = answer && answer.json;
    if (!answer || answer.status !== 200 || !json || typeof json.access_token !== 'string') {
      this.log(`Spotify token request answered ${answer ? answer.status : 'nothing'}`
        + (answer && answer.status === 400 ? ' (check SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET)' : ''));
      throw new Error('Spotify would not give a token');
    }
    const seconds = Number(json.expires_in) > 0 ? Number(json.expires_in) : 3600;
    this.current = { value: json.access_token, expires: this.now() + seconds * 1000 };
    return this.current.value;
  }
}

/**
 * After a 429 (rate limit or quota), stop calling Spotify for a while: every
 * call in that time would be refused too, and would make the wait longer.
 */
class Cooldown {
  /** @param {() => number} [now] */
  constructor(now) {
    this.now = now || Date.now;
    this.until = 0;
  }

  /** @returns {boolean} whether to hold off now */
  active() {
    return this.now() < this.until;
  }

  /**
   * @param {{retryAfter?: number, quota?: boolean}} refusal Retry-After seconds, and whether it was the quota
   * @returns {number} seconds of cooldown set
   */
  hit(refusal = {}) {
    const asked = Number(refusal.retryAfter);
    const base = refusal.quota ? QUOTA_COOLDOWN_S : DEFAULT_COOLDOWN_S;
    const seconds = Math.min(MAX_COOLDOWN_S, Math.max(Number.isFinite(asked) && asked > 0 ? asked : 0, base));
    this.until = Math.max(this.until, this.now() + seconds * 1000);
    return seconds;
  }
}

/**
 * A small HTTPS request that resolves with the status, headers and JSON.
 *
 * @param {https.RequestOptions} options
 * @param {string} [body]
 * @returns {Promise<{status: number, headers: any, json: any}>}
 */
function request(options, body) {
  return new Promise((resolve, reject) => {
    const req = https.request({ timeout: 10000, ...options }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        let json;
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (error) { json = undefined; }
        resolve({ status: response.statusCode || 0, headers: response.headers, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Spotify timed out')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/**
 * POST /api/token (client credentials).
 *
 * @param {string} clientId
 * @param {string} clientSecret
 * @returns {Promise<{status: number, json: any}>}
 */
function fetchToken(clientId, clientSecret) {
  const body = 'grant_type=client_credentials';
  return request({
    host: ACCOUNTS_HOST,
    path: '/api/token',
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body),
      'User-Agent': 'SwrlList/2 (+https://swrl-list.com)'
    }
  }, body);
}

/**
 * GET from the Web API.
 *
 * @param {string} path
 * @param {string} token
 * @returns {Promise<{status: number, json: any, retryAfter?: number}>}
 */
async function call(path, token) {
  const answer = await request({
    host: API_HOST,
    path,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'User-Agent': 'SwrlList/2 (+https://swrl-list.com)' }
  });
  const retryAfter = Number(answer.headers && answer.headers['retry-after']);
  return { status: answer.status, json: answer.json, retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined };
}

module.exports = {
  SEARCH_LIMIT, DEFAULT_MARKET, DEFAULT_COOLDOWN_S, QUOTA_COOLDOWN_S,
  cleanId, searchPath, bestImage, yearOf, releasedOf, slimAlbum, slimShow, searchAnswer,
  TokenCache, Cooldown, fetchToken, call
};
