// @ts-nocheck server code (CommonJS, like server.js); its logic is tested in test/oauthAdapter.test.js
// Where oidc-provider keeps what it must remember between requests (codes,
// tokens, grants, sessions, device codes, sign-in requests in progress):
// Firestore, through firebase-admin, in one collection.
//
//   oauthArtifacts/{Model:id} = { model, id, payload, expiresAt, consumed?,
//                                 grantId?, accountId?, sessionUid?, userCode? }
//
// A Cloud Run instance forgets everything between requests, so nothing here
// may live only in memory. `expiresAt` is a real date so a Firestore TTL policy
// on it can clear old documents (an owner step, docs/mcp.md); until it does,
// find() treats an expired document as missing, so correctness never depends on
// the TTL. firestore.rules deny every client read and write of the collection;
// only this server touches it. `accountId` is the person's Firebase uid: it is
// what "disconnect an agent" and account deletion (functions/deleteUserData.js)
// look people's artifacts up by.
//
// GrantInfo:{grantId} is ours, not oidc-provider's: what the Settings list
// shows about an agent (its name, host, logo and what it may do), kept beside
// the grant so listing connections never has to fetch the agent's metadata.

const COLLECTION = 'oauthArtifacts';
/** Models whose artifacts belong to one grant, so revoking the grant removes them. */
const GRANT_MEMBERS = new Set(['AccessToken', 'AuthorizationCode', 'RefreshToken', 'DeviceCode', 'BackchannelAuthenticationRequest', 'PreAuthorizedCode']);
const BATCH_SIZE = 400;
/** GrantInfo lives as long as a grant can (oidc-provider's default Grant TTL is a year), plus a day. */
const GRANT_INFO_TTL_SECONDS = 366 * 24 * 60 * 60;

/** @param {string} model @param {string} id */
function docId(model, id) {
  return encodeURIComponent(`${model}:${id}`);
}

/** @param {any} value a Date, a Firestore Timestamp or nothing */
function millisOf(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return 0;
}

/**
 * @param {any} data a stored document
 * @param {number} now
 * @returns {any} the payload oidc-provider gave us, or undefined when it has expired
 */
function payloadOf(data, now) {
  if (!data) return undefined;
  const expires = millisOf(data.expiresAt);
  if (expires && expires <= now) return undefined;
  return data.consumed ? { ...data.payload, consumed: data.consumed } : data.payload;
}

/**
 * @param {any} db
 * @param {any[]} refs
 * @returns {Promise<void>} deletes them in batches
 */
async function deleteAll(db, refs) {
  for (let i = 0; i < refs.length; i += BATCH_SIZE) {
    const batch = db.batch();
    refs.slice(i, i + BATCH_SIZE).forEach(ref => batch.delete(ref));
    await batch.commit();
  }
}

/**
 * The adapter class oidc-provider wants: `new Adapter(modelName)`.
 *
 * @param {() => any} getDb firebase-admin Firestore
 * @param {() => number} [now]
 */
function createAdapterClass(getDb, now = Date.now) {
  return class FirestoreAdapter {
    /** @param {string} model */
    constructor(model) {
      this.model = model;
    }

    /** @param {string} id */
    ref(id) {
      return getDb().doc(`${COLLECTION}/${docId(this.model, id)}`);
    }

    /**
     * @param {string} id
     * @param {any} payload
     * @param {number} [expiresIn] seconds
     */
    async upsert(id, payload, expiresIn) {
      const data = {
        model: this.model,
        id,
        // plain JSON: Firestore refuses undefined
        payload: JSON.parse(JSON.stringify(payload)),
        expiresAt: typeof expiresIn === 'number' ? new Date(now() + expiresIn * 1000) : null
      };
      if (payload.grantId) data.grantId = payload.grantId;
      if (payload.accountId) data.accountId = payload.accountId;
      if (this.model === 'Session' && payload.uid) data.sessionUid = payload.uid;
      if (payload.userCode) data.userCode = payload.userCode;
      // a whole new document: nothing consumed carries over
      await this.ref(id).set(data);
    }

    /** @param {string} id */
    async find(id) {
      // clients are found from their metadata documents (or configured), never stored
      if (this.model === 'Client') return undefined;
      const snapshot = await this.ref(id).get();
      return snapshot.exists ? payloadOf(snapshot.data(), now()) : undefined;
    }

    /** @param {string} uid */
    async findByUid(uid) {
      const found = await getDb().collection(COLLECTION)
        .where('model', '==', this.model).where('sessionUid', '==', uid).get();
      return found.docs.map(doc => payloadOf(doc.data(), now())).find(Boolean);
    }

    /** @param {string} userCode */
    async findByUserCode(userCode) {
      const found = await getDb().collection(COLLECTION)
        .where('model', '==', this.model).where('userCode', '==', userCode).get();
      return found.docs.map(doc => payloadOf(doc.data(), now())).find(Boolean);
    }

    /** @param {string} id */
    async destroy(id) {
      await deleteAll(getDb(), [this.ref(id)]);
    }

    /** @param {string} id */
    async consume(id) {
      await this.ref(id).update({ consumed: Math.floor(now() / 1000) });
    }

    /** @param {string} grantId */
    async revokeByGrantId(grantId) {
      await revokeByGrantId(getDb(), grantId);
    }
  };
}

/**
 * Removes every token, code and device code that belongs to a grant.
 *
 * @param {any} db
 * @param {string} grantId
 */
async function revokeByGrantId(db, grantId) {
  const found = await db.collection(COLLECTION).where('grantId', '==', grantId).get();
  await deleteAll(db, found.docs.filter(doc => GRANT_MEMBERS.has(doc.data().model)).map(doc => doc.ref));
}

/**
 * Saves what Settings shows about an agent a person connected.
 *
 * @param {any} db
 * @param {string} grantId
 * @param {{accountId: string, clientId: string, name: string, host: string, logoUri?: string, verified: boolean, scopes: string[]}} info
 * @param {() => number} [now]
 */
async function saveGrantInfo(db, grantId, info, now = Date.now) {
  await db.doc(`${COLLECTION}/${docId('GrantInfo', grantId)}`).set({
    model: 'GrantInfo',
    id: grantId,
    accountId: info.accountId,
    payload: {
      clientId: info.clientId,
      name: info.name,
      host: info.host,
      ...(info.logoUri ? { logoUri: info.logoUri } : {}),
      verified: info.verified,
      kind: info.kind || 'public',
      scopes: info.scopes,
      connectedAt: new Date(now()).toISOString()
    },
    expiresAt: new Date(now() + GRANT_INFO_TTL_SECONDS * 1000)
  });
}

/**
 * The agents a person has connected: one per grant, newest first.
 *
 * @param {any} db
 * @param {string} uid
 * @param {() => number} [now]
 * @returns {Promise<{id: string, clientId: string, name: string, host: string, logoUri?: string, verified: boolean, kind: string, scopes: string[], connectedAt?: string}[]>}
 */
async function listConnections(db, uid, now = Date.now) {
  const grants = await db.collection(COLLECTION).where('model', '==', 'Grant').where('accountId', '==', uid).get();
  const live = grants.docs.filter(doc => payloadOf(doc.data(), now()));
  const infos = live.length === 0 ? [] : await db.getAll(...live.map(doc => db.doc(`${COLLECTION}/${docId('GrantInfo', doc.data().id)}`)));
  return live.map((doc, i) => {
    const grant = payloadOf(doc.data(), now());
    const info = infos[i].exists ? infos[i].data().payload : undefined;
    const scopes = info && Array.isArray(info.scopes) ? info.scopes
      : Object.values(grant.resources || {}).join(' ').split(' ').filter(Boolean);
    let host = info && info.host;
    if (!host) {
      try { host = new URL(grant.clientId).host; } catch (error) { host = String(grant.clientId).slice(0, 80); }
    }
    return {
      id: doc.data().id,
      clientId: grant.clientId,
      name: (info && info.name) || host,
      host,
      ...(info && info.logoUri ? { logoUri: info.logoUri } : {}),
      verified: !!(info && info.verified),
      kind: (info && info.kind) || 'public',
      scopes,
      ...(info && info.connectedAt ? { connectedAt: info.connectedAt } : {})
    };
  }).sort((a, b) => (b.connectedAt || '').localeCompare(a.connectedAt || ''));
}

/**
 * Disconnects an agent: its grant, and every token and code made under it.
 * Someone else's grant, or one that does not exist, reads as not found.
 *
 * @param {any} db
 * @param {string} uid
 * @param {string} grantId
 * @returns {Promise<boolean>} whether it was theirs (and is now gone)
 */
async function disconnect(db, uid, grantId) {
  const ref = db.doc(`${COLLECTION}/${docId('Grant', grantId)}`);
  const snapshot = await ref.get();
  if (!snapshot.exists || snapshot.data().accountId !== uid) return false;
  await revokeByGrantId(db, grantId);
  await deleteAll(db, [ref, db.doc(`${COLLECTION}/${docId('GrantInfo', grantId)}`)]);
  return true;
}

module.exports = {
  COLLECTION, GRANT_MEMBERS, docId, createAdapterClass, revokeByGrantId, saveGrantInfo, listConnections, disconnect
};
