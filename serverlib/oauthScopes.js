// @ts-nocheck server code (CommonJS, like server.js); its logic is tested in test/oauth.test.js
// What each scope means, in words people read on the consent screen and that
// agents read in poppy.json. The scope names are the same ones personal access
// tokens use (serverlib/auth.js SCOPES), so a PAT and an OAuth grant share one
// permission model and serverlib/mcp.js checks both the same way.

const auth = require('./auth');

/**
 * `changes` and `personal_data` are Poppy's scope hints (poppy.json
 * auth.scope_hints). A read changes nothing; a write can be put right; a
 * recommendation to a friend arrives at once and cannot be taken back.
 */
const SCOPE_INFO = Object.freeze({
  'swrls:read': Object.freeze({
    title: 'See your list',
    description: 'Search for things, read your list and what friends swrled to you, and pick something for you.',
    changes: 'none',
    personal_data: true
  }),
  'swrls:write': Object.freeze({
    title: 'Add and change',
    description: 'Add things to your list, mark them as started, done or loved, and add your private notes and labels.',
    changes: 'reversible',
    personal_data: true
  }),
  'swrls:social': Object.freeze({
    title: 'Swrl to friends',
    description: 'See your friends and send them recommendations. A recommendation reaches them at once and cannot be taken back.',
    changes: 'irreversible',
    personal_data: true
  })
});

/** The scopes an agent may ask for, in the order the consent screen lists them. */
const SCOPES = auth.SCOPES;

/** What an agent gets when it asks for no scope at all: the least. */
const DEFAULT_SCOPES = Object.freeze(['swrls:read']);

/**
 * @param {any} value a space separated scope string
 * @returns {string[]} the scopes we know, each once, in SCOPES order
 */
function parseScopes(value) {
  const asked = typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : [];
  return SCOPES.filter(scope => asked.includes(scope));
}

/**
 * What an agent asked for, or the default when it asked for nothing we offer.
 *
 * @param {any} value
 * @returns {string[]}
 */
function requestedScopes(value) {
  const known = parseScopes(value);
  return known.length > 0 ? known : [...DEFAULT_SCOPES];
}

/**
 * @param {string[]} scopes
 * @returns {{scope: string, title: string, description: string, changes: string}[]}
 */
function describeScopes(scopes) {
  return scopes.filter(scope => SCOPE_INFO[scope]).map(scope => ({
    scope,
    title: SCOPE_INFO[scope].title,
    description: SCOPE_INFO[scope].description,
    changes: SCOPE_INFO[scope].changes
  }));
}

module.exports = { SCOPES, SCOPE_INFO, DEFAULT_SCOPES, parseScopes, requestedScopes, describeScopes };
