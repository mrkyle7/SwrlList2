#!/usr/bin/env node
// Makes the two secrets the OAuth server (serverlib/oauth.js) needs, and prints
// them for you to paste into GitHub (Settings -> Secrets and variables ->
// Actions). Nothing is written to disk, so nothing can be committed by accident.
//
//   node scripts/generate-oauth-keys.js
//
//   OAUTH_JWKS         one ES256 private key (a JWK Set), which signs the access
//                      tokens agents carry. Its public half is published at
//                      /oauth/jwks. To rotate: run this again, put the NEW key
//                      FIRST in the array and keep the old one after it for 15
//                      minutes (the longest an access token lives), then drop it.
//   OAUTH_COOKIE_KEYS  random strings that sign the sign-in cookies, comma
//                      separated. The first signs; later ones only verify, so to
//                      rotate put a new one first and leave the old one for a day.
//
// Keep both secret: whoever holds OAUTH_JWKS can make tokens for any account.

const crypto = require('crypto');

const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = privateKey.export({ format: 'jwk' });
const kid = new Date().toISOString().slice(0, 10) + '-' + crypto.randomBytes(4).toString('hex');
const jwks = { keys: [{ ...jwk, kid, use: 'sig', alg: 'ES256' }] };

console.log('OAUTH_JWKS (a GitHub Actions secret, one line):');
console.log(JSON.stringify(jwks));
console.log('');
console.log('OAUTH_COOKIE_KEYS (a GitHub Actions secret):');
console.log(crypto.randomBytes(32).toString('base64url'));
