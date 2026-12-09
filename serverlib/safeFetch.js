// @ts-nocheck server code (CommonJS); tested in test/safeFetch.test.js
// Fetches a small JSON document from a public website for the agent checks
// (an agent's metadata and its keys). Nothing is trusted about the address:
//  - https only, no credentials in the URL, no redirects followed
//  - the name is looked up here and EVERY address it gives must be public, and
//    the connection is made to exactly the address checked (so a name that
//    changes its answer between the check and the connection gains nothing)
//  - 5 seconds, 64 KB, application/json (or +json) only

const dns = require('dns');
const https = require('https');
const net = require('net');

const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5000;

/**
 * Whether an IP address is somewhere on the public internet.
 * @param {string} address
 */
function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const [a, b] = address.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && address.startsWith('192.0.0.')) || (b === 0 && address.startsWith('192.0.2.')))) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && address.startsWith('198.51.100.')))) return false;
    if (a === 203 && address.startsWith('203.0.113.')) return false;
    return true;
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    if (lower === '::' || lower === '::1') return false;
    if (/^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith('ff') || lower.startsWith('2001:db8')) return false;
    return true;
  }
  return false;
}

/**
 * A dns lookup for https.request that refuses non-public addresses.
 * @param {string} hostname
 * @param {any} options
 * @param {Function} callback
 */
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || !addresses.every(entry => isPublicAddress(entry.address))) {
      return callback(new Error('address is not public'));
    }
    const first = addresses[0];
    if (options && options.all) return callback(null, addresses);
    return callback(null, first.address, first.family);
  });
}

/**
 * @param {string} url
 * @param {{lookup?: Function}} [options]
 * @returns {Promise<any>} the parsed JSON
 */
function fetchPublicJson(url, options = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (error) {
      return reject(new Error('bad url'));
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) {
      return reject(new Error('url not allowed'));
    }
    const request = https.request(parsed, {
      method: 'GET',
      lookup: options.lookup || publicLookup,
      headers: { accept: 'application/json', 'user-agent': 'swrl-list-agent-check' },
      timeout: TIMEOUT_MS
    }, response => {
      const type = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (response.statusCode !== 200 || !(type === 'application/json' || type.endsWith('+json'))) {
        response.resume();
        return reject(new Error('unexpected response ' + response.statusCode));
      }
      /** @type {Buffer[]} */
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          request.destroy(new Error('too large'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (error) {
          reject(new Error('not json'));
        }
      });
      response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error('timed out')));
    request.on('error', reject);
    request.end();
  });
}

module.exports = { fetchPublicJson, isPublicAddress, publicLookup, MAX_BYTES };
