// @ts-nocheck server code (CommonJS, like server.js); tested in test/linkPageServer.test.js
'use strict';

/**
 * Reading any web page someone pastes or shares (/api/v1/link): fetches it the
 * way a link preview does and answers only the facts it states about itself
 * (title, picture, description, schema.org data), never the page. What it is
 * (which category, which title) is decided by the app: src/model/linkPage.js.
 *
 * The address comes from anyone, so nothing about it is trusted:
 *  - https on port 443 only (http is tried as https), no credentials
 *  - every name, on every redirect, must resolve to public addresses only, and
 *    the connection goes to the address that was checked (safeFetch.js)
 *  - HTML only, the first 1.5 MB (after unzipping), 8 seconds in all
 */

const https = require('https');
const net = require('net');
const zlib = require('zlib');
const { isPublicAddress, publicLookup } = require('./safeFetch');

const MAX_BYTES = 1536 * 1024;
const TOTAL_MS = 8000;
const MAX_REDIRECTS = 5;
const MAX_URL = 2000;
/** Per server instance per day: far above real use, a stop for abuse. */
const DAILY_CAPS = { page: 3000 };
const PER_MINUTE = 20;

/**
 * An address we may fetch, or undefined.
 *
 * @param {any} value
 * @param {URL} [base] for a relative redirect
 * @returns {URL | undefined}
 */
function cleanUrl(value, base) {
  if (typeof value !== 'string' || value.length > MAX_URL) return undefined;
  let url;
  try { url = new URL(value.trim(), base); } catch (error) { return undefined; }
  if (url.protocol === 'http:' && !url.port) url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // https does not look an IP address up, so publicLookup would never see it
  if (net.isIP(host) ? !isPublicAddress(host) : !host.includes('.')) return undefined;
  url.hash = '';
  return url;
}

/**
 * @param {URL} url
 * @param {number} deadline
 * @param {{request?: Function, lookup?: Function}} options
 * @returns {Promise<{redirect?: string, html?: string}>}
 */
function getOnce(url, deadline, options) {
  return new Promise((resolve, reject) => {
    const left = deadline - Date.now();
    if (left <= 0) return reject(new Error('timed out'));
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve(value);
      request.destroy();
    };
    const timer = setTimeout(() => finish(new Error('timed out')), left);
    const request = (options.request || https.request)(url, {
      method: 'GET',
      lookup: options.lookup || publicLookup,
      headers: {
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-GB,en;q=0.8',
        'Accept-Encoding': 'gzip, br, deflate',
        'User-Agent': 'Mozilla/5.0 (compatible; SwrlList/2; +https://swrl-list.com)'
      }
    }, response => {
      const status = response.statusCode || 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        return finish(undefined, { redirect: response.headers.location });
      }
      const type = String(response.headers['content-type'] || '');
      if (status !== 200) return finish(new Error('answered ' + status));
      if (!/^\s*(text\/html|application\/xhtml\+xml)/i.test(type)) return finish(new Error('not a web page'));
      const encoding = String(response.headers['content-encoding'] || '').toLowerCase();
      const unzip = encoding === 'gzip' || encoding === 'x-gzip' ? zlib.createGunzip()
        : encoding === 'br' ? zlib.createBrotliDecompress()
          : encoding === 'deflate' ? zlib.createInflate() : undefined;
      const body = unzip ? response.pipe(unzip) : response;
      const chunks = [];
      let size = 0;
      const done = () => finish(undefined, { html: decode(Buffer.concat(chunks), type) });
      body.on('data', chunk => {
        if (settled) return;
        chunks.push(chunk);
        size += chunk.length;
        // what a page says about itself is at the top: enough is enough
        if (size >= MAX_BYTES) done();
      });
      body.on('end', done);
      body.on('error', finish);
      response.on('error', finish);
    });
    request.on('error', finish);
    request.end();
  });
}

/** @param {Buffer} buffer @param {string} contentType */
function decode(buffer, contentType) {
  const said = /charset=["']?([\w-]+)/i.exec(contentType) || /<meta[^>]+charset=["']?([\w-]+)/i.exec(buffer.subarray(0, 2048).toString('latin1'));
  try {
    return new TextDecoder(said ? said[1] : 'utf-8').decode(buffer);
  } catch (error) {
    return buffer.toString('utf8');
  }
}

/**
 * @param {string} address
 * @param {{request?: Function, lookup?: Function}} [options] stand-ins for tests
 * @returns {Promise<{url: string, html: string}>} the page and where it ended up
 */
async function fetchPage(address, options = {}) {
  const deadline = Date.now() + TOTAL_MS;
  let url = cleanUrl(address);
  for (let hop = 0; url && hop <= MAX_REDIRECTS; hop++) {
    const answer = await getOnce(url, deadline, options);
    if (answer.html !== undefined) return { url: url.toString(), html: answer.html };
    url = cleanUrl(answer.redirect, url);
  }
  throw new Error('address not allowed or redirected too often');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', eacute: 'é', egrave: 'è', pound: '£', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™' };

/** @param {any} value @param {number} max @returns {string | undefined} plain text on one line */
function plain(value, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const decodeOnce = text => text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|\w{2,8});/gi, (whole, name) => {
    if (name[0] === '#') {
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    }
    return ENTITIES[name] || ENTITIES[name.toLowerCase()] || whole;
  });
  // cut first: nothing below should ever work on megabytes
  const text = decodeOnce(decodeOnce(String(value).slice(0, max * 4)))
    .replace(/<[^<>]*>/g, ' ').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return text ? (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text) : undefined;
}

const MAX_TAG = 4000;
const MAX_TAGS = 400;
const isSpace = code => code === 32 || (code >= 9 && code <= 13);

/**
 * Reads a tag's attributes, one pass and no regular expressions: pages are
 * anybody's, and a crafted one must not be able to keep the server busy.
 *
 * @param {string} html
 * @param {number} at just after the tag's name
 * @returns {{attrs: Object<string, string>, end: number}} end: just after its ">"
 */
function readTag(html, at) {
  const attrs = Object.create(null);
  const stop = Math.min(html.length, at + MAX_TAG);
  let i = at;
  while (i < stop && html[i] !== '>') {
    while (i < stop && (isSpace(html.charCodeAt(i)) || html[i] === '/')) i++;
    const from = i;
    while (i < stop && !isSpace(html.charCodeAt(i)) && html[i] !== '=' && html[i] !== '>') i++;
    const name = html.slice(from, i).toLowerCase();
    while (i < stop && isSpace(html.charCodeAt(i))) i++;
    if (html[i] !== '=') continue;
    i++;
    while (i < stop && isSpace(html.charCodeAt(i))) i++;
    const quote = html[i] === '"' || html[i] === "'" ? html[i++] : '';
    const start = i;
    while (i < stop && (quote ? html[i] !== quote : !isSpace(html.charCodeAt(i)) && html[i] !== '>')) i++;
    if (name && !(name in attrs)) attrs[name] = html.slice(start, i);
    if (quote) i++;
  }
  return { attrs, end: i + 1 };
}

/**
 * The parts of a page that say what it is, in one pass.
 *
 * @param {string} html
 */
function scan(html) {
  const found = { metas: [], links: [], data: [], title: undefined, heading: undefined };
  let tags = 0;
  for (let at = html.indexOf('<'); at !== -1 && tags < MAX_TAGS; at = html.indexOf('<', at)) {
    const name = (/^(?:meta|link|title|script|style|h1)(?=[\s/>])|^!--/i.exec(html.slice(at + 1, at + 8)) || [''])[0].toLowerCase();
    at++;
    if (!name) continue;
    if (name === '!--') {
      const end = html.indexOf('-->', at);
      if (end === -1) break;
      at = end;
      continue;
    }
    const { attrs, end } = readTag(html, at + name.length);
    at = end;
    if (name === 'meta') { tags++; found.metas.push(attrs); continue; }
    if (name === 'link') { if (/canonical/i.test(attrs.rel || '')) { tags++; found.links.push(attrs); } continue; }
    // the rest have words inside: up to their closing tag, or there is nothing more to read
    const close = html.indexOf('</', at);
    if (close === -1) break;
    if (name === 'script' || name === 'style') {
      let finish = close;
      while (finish !== -1 && html.slice(finish + 2, finish + 2 + name.length).toLowerCase() !== name) finish = html.indexOf('</', finish + 2);
      if (finish === -1) break;
      if (/^application\/ld\+json/i.test((attrs.type || '').trim())) { tags++; found.data.push(html.slice(at, finish)); }
      at = finish;
    } else if (name === 'title') {
      if (found.title === undefined) found.title = html.slice(at, Math.min(close, at + 1000));
    } else if (found.heading === undefined) {
      const finish = html.slice(at, at + 1000).search(/<\/h1/i);
      found.heading = html.slice(at, finish === -1 ? close : at + finish);
    }
  }
  return found;
}

/** @param {any} value @returns {any} the first, if it is a list */
const first = value => (Array.isArray(value) ? value[0] : value);
/** @param {any} value @returns {any[]} */
const list = value => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

/** @param {any} value a name, a {name}, or a list of either */
function names(value) {
  const found = list(value).slice(0, 5).map(item => plain(item && typeof item === 'object' ? first(item.name) : item, 100)).filter(Boolean);
  return found.length ? [...new Set(found)].join(', ') : undefined;
}

/** @param {any} value @param {string} base @returns {string | undefined} an https address */
function httpsUrl(value, base) {
  const item = first(value);
  const text = item && typeof item === 'object' ? first(item.url || item.contentUrl || item['@id']) : item;
  if (typeof text !== 'string' || !text.trim()) return undefined;
  try {
    const url = new URL(plain(text, MAX_URL), base);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' && url.href.length <= MAX_URL ? url.href : undefined;
  } catch (error) {
    return undefined;
  }
}

/** @param {any} value @returns {string | undefined} YYYY-MM-DD */
function day(value) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(first(value) || ''));
  return match && !Number.isNaN(Date.parse(match[1])) ? match[1] : undefined;
}

/** Page furniture: says nothing about what the page is about. */
const FURNITURE = /^(WebPage|ItemPage|WebSite|Organization|Corporation|BreadcrumbList|ListItem|ImageObject|SearchAction|SiteNavigationElement|Person|FAQPage|Question|Answer|Offer|AggregateOffer|Review|AggregateRating|CollectionPage|ItemList|ReadAction|ViewAction|PostalAddress|WPHeader|WPFooter)$/;

/**
 * The schema.org things a page describes, trimmed. Only the page's own: things
 * in a list ("you may also like") are left out.
 *
 * @param {string[]} data the page's JSON-LD blocks
 * @param {string} base
 */
function structuredThings(data, base) {
  const things = [];
  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 4 || things.length >= 8) return;
    if (Array.isArray(node)) return node.slice(0, 30).forEach(item => visit(item, depth + 1));
    const types = list(node['@type']).map(type => String(type).replace(/^.*[/#:]/, '').slice(0, 40)).slice(0, 4);
    if (types.some(type => type && !FURNITURE.test(type))) things.push(slimThing(node, types, base));
    visit(node['@graph'], depth + 1);
    visit(node.mainEntity, depth + 1);
    if (types.includes('ItemPage') || types.includes('WebPage')) visit(node.about, depth + 1);
  };
  for (const text of data.slice(0, 20)) {
    try {
      visit(JSON.parse(text.trim().replace(/^<!--|-->$/g, '').replace(/[\u0000-\u001f]+/g, ' ')), 0);
    } catch (error) { /* a site's broken data: the rest of the page still helps */ }
  }
  return things;
}

function slimThing(node, types, base) {
  const place = first(node.location) || {};
  const address = first(place.address || node.address) || {};
  return {
    types,
    name: plain(first(node.name) || first(node.headline), 200),
    description: plain(first(node.description), 600),
    image: httpsUrl(node.image || node.thumbnailUrl, base),
    by: names(node.byArtist || node.author || node.creator),
    year: (/\d{4}/.exec(String(first(node.datePublished || node.dateCreated || node.copyrightYear) || '')) || [])[0],
    start: day(node.startDate),
    end: day(node.endDate),
    venue: plain(typeof place === 'string' ? place : first(place.name), 100),
    town: plain(address && typeof address === 'object' ? first(address.addressLocality) : undefined, 60),
    genres: list(node.genre || node.servesCuisine).slice(0, 5).map(genre => plain(genre, 40)).filter(Boolean),
    isbn: (/^[\dX-]{10,17}$/i.exec(String(first(node.isbn) || '')) || [])[0]
  };
}

/**
 * What a page says about itself. JSON-safe, nothing undefined.
 *
 * @param {string} html
 * @param {string} url where the page was in the end
 */
function pageFacts(html, url) {
  const { metas, links, data, title, heading } = scan(html);
  const meta = Object.create(null);
  metas.forEach(attrs => {
    const name = (attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    if (name && attrs.content && !(name in meta)) meta[name] = attrs.content;
  });
  const canonical = links.length > 0 ? links[0].href : undefined;
  return JSON.parse(JSON.stringify({
    url: sameSite(httpsUrl(canonical, url), url) || url,
    site: plain(meta['og:site_name'] || meta['application-name'], 60),
    title: plain(meta['og:title'] || meta['twitter:title'], 200),
    pageTitle: plain(title, 200),
    heading: plain(heading, 200),
    description: plain(meta['og:description'] || meta.description || meta['twitter:description'], 600),
    image: httpsUrl(meta['og:image:secure_url'] || meta['og:image'] || meta['twitter:image'] || meta['twitter:image:src'], url),
    ogType: plain(meta['og:type'], 40),
    things: structuredThings(data, url)
  }));
}

/** The page's own idea of its address, when it is on the same site and is not just the home page. */
function sameSite(canonical, url) {
  if (!canonical) return undefined;
  const bare = host => host.replace(/^(www|m|mobile)\./, '');
  const a = new URL(canonical);
  const b = new URL(url);
  if (bare(a.hostname) !== bare(b.hostname)) return undefined;
  return a.pathname === '/' && (b.pathname !== '/' || b.search) ? undefined : canonical;
}

module.exports = { DAILY_CAPS, PER_MINUTE, cleanUrl, fetchPage, pageFacts };
