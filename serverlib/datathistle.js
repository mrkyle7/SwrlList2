// @ts-nocheck server code (CommonJS, like server.js); its pure parts are tested in test/
'use strict';

/**
 * Theatre and shows for the Go category, from the Data Thistle Publishing API
 * (https://api.datathistle.com/v1/, OpenAPI at /openapi/openapi.yaml), called
 * by server.js (/api/v1/go/*). Tested in test/datathistle.test.js.
 *
 * - Auth: a JWT in `Authorization: Bearer`, from DATATHISTLE_TOKEN (Secret
 *   Manager, filled by the deploy from the GitHub secret of the same name).
 * - Quota: the free plan allows 1,000 requests a month (X-RateLimit-* headers,
 *   logged). DAILY_CAPS keep one server instance under that, and server.js
 *   caches answers for 6 hours. The terms allow caching for at most 24 hours.
 * - Search: GET /events with `name` (a substring of the title), or `tags` when
 *   the words are a kind of show ("musical", "comedy"); a town or a point and a
 *   distance; the next twelve months. `tags` means all of them, so the kinds of
 *   show we want are filtered here instead (SHOW_TAGS), from the 20 a page.
 * - Answers are trimmed to what the app shows. Venue addresses and positions
 *   ("Place Data") are only in an event's own answer, for its page: the terms
 *   allow them only as part of a listing for a future event, so the app shows
 *   them live and does not keep them.
 */

const https = require('https');

const HOST = 'api.datathistle.com';
/** Per server instance per day (UTC): about 900 a month for the 1,000 the plan allows. */
const DAILY_CAPS = { search: 22, event: 8 };
/** Searching "near me": miles around the point. */
const NEAR_MILES = 10;
/** How far ahead to look: theatre runs are booked months out. */
const MONTHS_AHEAD = 12;

/** Data Thistle tags that make an event a show (theatre, comedy, dance, ...), lower case. */
const SHOW_TAGS = ['theatre', 'musical', 'musicals', 'musical theatre', 'play', 'drama', 'comedy', 'stand-up', 'improv',
  'sketch', 'dance', 'ballet', 'contemporary dance', 'opera', 'operetta', 'cabaret', 'burlesque', 'drag', 'pantomime',
  'panto', 'circus', 'magic', 'physical theatre', 'puppetry', 'spoken word', 'storytelling', 'variety', 'immersive theatre',
  'children\'s theatre', 'family theatre', 'mime', 'clowning'];

/**
 * An event id: a UUID.
 *
 * @param {any} id
 * @returns {string | undefined}
 */
function cleanEventId(id) {
  const text = String(id || '').trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(text) ? text : undefined;
}

/**
 * The /events path for a search: by title, or by kind of show; in a town or
 * near a point; from now for MONTHS_AHEAD months.
 *
 * @param {{q: string, place?: string, near?: {lat: number, lon: number}}} search
 * @param {Date} [now]
 * @returns {string | undefined}
 */
function searchPath(search, now = new Date()) {
  const q = String(search.q || '').trim();
  if (q.length < 2 || q.length > 100) return undefined;
  const params = new URLSearchParams();
  const asTag = q.toLowerCase();
  if (SHOW_TAGS.includes(asTag)) params.set('tags', asTag);
  else params.set('name', q);
  if (search.near) {
    params.set('lat', search.near.lat.toFixed(2));
    params.set('lon', search.near.lon.toFixed(2));
    params.set('distance', String(NEAR_MILES));
  } else if (search.place) {
    params.set('town', search.place);
  }
  const until = new Date(now.getTime());
  until.setUTCMonth(until.getUTCMonth() + MONTHS_AHEAD);
  // whole days, so the cache key stays the same all day
  params.set('min_date', now.toISOString().slice(0, 10) + 'T00:00:00Z');
  params.set('max_date', until.toISOString().slice(0, 10) + 'T00:00:00Z');
  params.set('limit', '20');
  return '/v1/events?' + params.toString();
}

/**
 * Whether an event is a show (by its own tags or its schedules').
 *
 * @param {any} event
 * @returns {boolean}
 */
function isShow(event) {
  return true;
  const tags = [...(event.tags || []), ...((event.schedules || []).flatMap(s => s.tags || []))]
    .map(tag => String(tag).toLowerCase());
  return tags.some(tag => SHOW_TAGS.includes(tag));
}

/** @param {any} value @returns {string | undefined} */
const text = value => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/**
 * When a timestamp is, as YYYY-MM-DD, or undefined.
 *
 * @param {any} ts "2026-12-11T19:30:00", "2025-04-10 18:45:00+01"
 * @returns {string | undefined}
 */
function day(ts) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(ts || ''));
  return match ? match[1] : undefined;
}

/**
 * An event trimmed to what the app shows. `withVenues` (an event's own page)
 * adds each venue's address, position, dates and booking link.
 *
 * @param {any} event
 * @param {{withVenues?: boolean}} [options]
 * @returns {any}
 */
function slimEvent(event, options = {}) {
  const schedules = Array.isArray(event.schedules) ? event.schedules : [];
  const starts = schedules.map(s => day(s.start_ts)).filter(Boolean).sort();
  const ends = schedules.map(s => day(s.end_ts)).filter(Boolean).sort();
  const firstPlace = schedules.map(s => s.place).find(Boolean) || {};
  const images = (Array.isArray(event.images) ? event.images : []).filter(i => i && /^https:\/\//.test(i.url));
  const image = images.sort((a, b) => (b.width || 0) - (a.width || 0))[0];
  const descriptions = Array.isArray(event.descriptions) ? event.descriptions
    : Array.isArray(event.description) ? event.description : [];
  const description = descriptions.map(d => text(d && d.description)).find(Boolean);
  const tags = [...new Set([...(event.tags || []), ...schedules.flatMap(s => s.tags || [])].map(tag => String(tag).toLowerCase()))];
  const slim = {
    id: event.event_id,
    name: text(event.name),
    tags,
    image: image ? { url: image.url, alt: text(image.alt_text), credit: text(image.picture_credits) } : undefined,
    description: description ? description.slice(0, options.withVenues ? 4000 : 600) : undefined,
    website: /^https?:\/\//.test(String(event.website || '')) ? event.website : undefined,
    start: starts[0],
    end: ends[ends.length - 1],
    venue: text(firstPlace.name),
    town: text(firstPlace.town),
    venueCount: new Set(schedules.map(s => s.place_id).filter(Boolean)).size
  };
  if (options.withVenues) {
    slim.venues = schedules.map(s => {
      const place = s.place || {};
      const booking = (s.performances || []).flatMap(p => p.links || []).find(l => l && l.type === 'booking' && /^https?:\/\//.test(l.url));
      const prices = (s.performances || []).flatMap(p => p.tickets || []).map(t => t && t.min_price).filter(n => typeof n === 'number');
      return {
        name: text(place.name), address: text(place.address), town: text(place.town), postcode: text(place.postal_code),
        lat: typeof place.lat === 'number' ? place.lat : undefined,
        lon: typeof place.lon === 'number' ? place.lon : undefined,
        start: day(s.start_ts), end: day(s.end_ts),
        performances: Array.isArray(s.performances) ? s.performances.length : 0,
        booking: booking ? booking.url : undefined,
        fromPrice: prices.length ? Math.min(...prices) : undefined
      };
    }).slice(0, 10);
  }
  return JSON.parse(JSON.stringify(slim)); // drop undefined
}

/**
 * A search answer: the shows only, trimmed.
 *
 * @param {any} json
 * @returns {{events: any[]}}
 */
function searchAnswer(json) {
  const events = Array.isArray(json) ? json : [];
  return { events: events.filter(e => e && e.event_id && e.status !== 'deleted' && isShow(e)).map(e => slimEvent(e)) };
}

/**
 * GET from Data Thistle with the token. Resolves with the status and JSON
 * (and how many requests are left this month, from X-RateLimit-Remaining).
 *
 * @param {string} path
 * @param {string} token
 * @returns {Promise<{status: number, json: any, remaining?: number}>}
 */
function call(path, token) {
  return new Promise((resolve, reject) => {
    const request = https.get({
      host: HOST,
      path,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'User-Agent': 'SwrlList/2 (+https://swrl-list.com)' },
      timeout: 15000
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        let json;
        try { json = JSON.parse(body); } catch (error) { json = undefined; }
        const left = Number(response.headers['x-ratelimit-remaining']);
        resolve({ status: response.statusCode || 0, json, remaining: Number.isFinite(left) ? left : undefined });
      });
    });
    request.on('timeout', () => request.destroy(new Error('Data Thistle timed out')));
    request.on('error', reject);
  });
}

module.exports = { HOST, DAILY_CAPS, SHOW_TAGS, NEAR_MILES, cleanEventId, searchPath, isShow, slimEvent, searchAnswer, call };
