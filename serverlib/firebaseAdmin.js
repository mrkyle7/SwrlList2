// @ts-nocheck server code (CommonJS, like server.js); its logic is used through serverlib/auth.js and serverlib/mcp.js
// firebase-admin for server.js, started on first use. On Cloud Run it runs as
// the service's own account (Application Default Credentials), which terraform
// gives Firestore access (roles/datastore.user, terraform/app.tf). The admin
// SDK bypasses firestore.rules: everything that uses it must scope its reads
// and writes to the caller's own uid itself (serverlib/auth.js, serverlib/mcp.js).
// FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST point it at the emulators.

const fs = require('fs');
const os = require('os');
const path = require('path');

/** @type {any} */
let app;

/**
 * Whether Firestore can have credentials here: on Cloud Run (K_SERVICE), with
 * the emulator, a key file, or `gcloud auth application-default login`.
 * Without any, the Google auth library rejects promises nobody can catch and
 * Node stops the whole server, so getDb refuses first (the routes answer 503).
 */
function hasCredentials() {
  const env = process.env;
  if (env.K_SERVICE || env.FIRESTORE_EMULATOR_HOST || env.GOOGLE_APPLICATION_CREDENTIALS) return true;
  const gcloud = env.CLOUDSDK_CONFIG || path.join(os.homedir(), '.config', 'gcloud');
  return fs.existsSync(path.join(gcloud, 'application_default_credentials.json'));
}

function ensureApp() {
  if (!app) {
    const { initializeApp, getApps } = require('firebase-admin/app');
    app = getApps()[0] || initializeApp({ projectId: process.env.FIREBASE_PROJECT || 'swrl-1118' });
  }
  return app;
}

/** @returns {import('firebase-admin/firestore').Firestore} */
function getDb() {
  if (!hasCredentials()) throw new Error('No Google credentials for Firestore here (see serverlib/firebaseAdmin.js)');
  return require('firebase-admin/firestore').getFirestore(ensureApp());
}

/** @returns {import('firebase-admin/auth').Auth} */
function getAuth() {
  return require('firebase-admin/auth').getAuth(ensureApp());
}

/** serverTimestamp and arrayUnion, as the handlers take them (tests pass plain markers). */
const fieldValue = {
  serverTimestamp: () => require('firebase-admin/firestore').FieldValue.serverTimestamp(),
  /** @param {...any} values */
  arrayUnion: (...values) => require('firebase-admin/firestore').FieldValue.arrayUnion(...values)
};

module.exports = { getDb, getAuth, fieldValue };
