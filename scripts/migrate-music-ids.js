#!/usr/bin/env node
// Migration for Listen's joined search (3.42.0): albums and podcasts saved under
// a service's own id (ITUNESALBUM_<id>, ITUNESPODCAST_<id>, SPOTIFYALBUM_<id>,
// SPOTIFYSHOW_<id>) move to the shared id made from their title and artist
// (MUSICALBUM_..., MUSICPODCAST_...; src/model/musicIdentity.js), so the same
// album saved from Apple Music and from Spotify is one swrl, with one count.
//
// SAFE BY DEFAULT: nothing is written unless you pass --apply. Without it every
// mode only reports what it would do.
//
// Usage (needs admin credentials, e.g. `gcloud auth application-default login`,
// and Node 22 or newer: firebase-admin needs it, and on an older Node npm quietly skips
// its Firestore library, giving "Cannot find module '@google-cloud/firestore'"):
//   (cd functions && npm ci)   # once, installs firebase-admin ("Cannot find module 'firebase-admin/app'" means this was not run)
//   ./scripts/migrate-music-ids.js                     report the plan, change nothing
//   ./scripts/migrate-music-ids.js --apply             1. COPY (nothing is deleted)
//   ./scripts/migrate-music-ids.js --recount --apply   2. wait a minute, then set the counts
//   ./scripts/migrate-music-ids.js --cleanup --apply   3. repoint recommendations and shares,
//                                                         delete the old entries, labels and notes
//
//   1. COPY (default mode with --apply). For every old album or podcast: writes
//      the new swrls/{MUSIC...} doc (details of both services joined), and for
//      every user who has it writes one swrlers/{uid}/listEntries/{MUSIC...}
//      entry merged from their old ones (on a list if any was; the most private
//      visibility; the earliest added; my genres together), copies their labels
//      and private notes to the new id. Old entries are left alone, so run it
//      as often as you like: it is idempotent, and run it once more just before
//      step 3 to catch anything saved in between.
//   2. --recount sets laterCount / doneCount / lovedCount on the new swrls from
//      the entries. The listEntryCounts Cloud Function also reacts to every
//      write above, so wait a minute for it to settle first.
//   3. --cleanup, only once you have looked at the result in the app: points
//      every recommendation and shared link at the new id, then deletes each
//      old entry, label and note whose copy exists. The old swrls/{id} docs are
//      KEPT (so a link someone sent before still opens, and the function that
//      lowers their counts has a doc to write to).
//
// Podcasts are matched by title alone (Spotify no longer says who publishes a
// show). Two podcasts with one title and different publishers are not merged:
// the second keeps its old id, and the report names it.
//
// Set FIRESTORE_EMULATOR_HOST to run against the emulator instead.
const path = require('path');
const fs = require('fs');
// firebase-admin is a dependency of functions/, not of the root package.
const functionsDir = path.join(__dirname, '..', 'functions');
const functionsModules = { paths: [functionsDir] };
const { initializeApp } = require(require.resolve('firebase-admin/app', functionsModules));
const { getFirestore, FieldValue } = require(require.resolve('firebase-admin/firestore', functionsModules));
const { addToCounts } = require(path.join(functionsDir, 'listEntries.js'));
const { legacyOf, isUnified, mergeEntries, planGroups } = require('./lib/musicMigration');

const BATCH_SIZE = 400;
const IN_LIMIT = 30;

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const recountOnly = args.includes('--recount');
const cleanup = args.includes('--cleanup');
const known = ['--apply', '--recount', '--cleanup'];
const unknown = args.filter(a => !known.includes(a));
if (unknown.length > 0 || (recountOnly && cleanup)) {
    console.error(`Usage: ${path.basename(__filename)} [--recount | --cleanup] [--apply]`);
    process.exit(2);
}

/**
 * Runs operations in batches of at most BATCH_SIZE.
 *
 * @param {FirebaseFirestore.Firestore} db
 * @param {Array<(batch: FirebaseFirestore.WriteBatch) => void>} operations
 */
async function inBatches(db, operations) {
    for (let i = 0; i < operations.length; i += BATCH_SIZE) {
        const batch = db.batch();
        operations.slice(i, i + BATCH_SIZE).forEach(operation => operation(batch));
        await batch.commit();
    }
}

/**
 * Everything the plan needs, read once.
 *
 * @param {FirebaseFirestore.Firestore} db
 */
async function load(db) {
    const [swrlSnapshot, entrySnapshot] = await Promise.all([
        db.collection('swrls').get(),
        db.collectionGroup('listEntries').get()
    ]);
    const swrls = swrlSnapshot.docs.map(d => ({ id: d.id, data: d.data() }));
    const entries = entrySnapshot.docs.map(d => ({ uid: d.ref.parent.parent.id, id: d.id, data: d.data(), ref: d.ref }));
    // src/ is ES modules in a package that is not marked as one, which only Node 22.12+ imports
    // by itself: load the file (it imports nothing) as a module from its text, so Node 20 works too
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'model', 'musicIdentity.js'), 'utf8');
    const identity = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
    const plan = planGroups({ swrls, entries, identity });
    return { swrls, entries, plan };
}

/**
 * @param {ReturnType<typeof planGroups>} plan
 * @return {Map<string, import('./lib/musicMigration').Group>} old swrlID -> its group
 */
function groupsByOldID(plan) {
    const map = new Map();
    plan.groups.forEach(group => group.members.forEach(m => map.set(m.id, group)));
    return map;
}

/** Prints what the plan is, so it can be read before anything is applied. */
function report(plan, entries) {
    const byOld = groupsByOldID(plan);
    const merging = plan.groups.filter(g => g.members.length > 1);
    console.log(`${plan.groups.reduce((n, g) => n + g.members.length, 0)} old album/podcast swrls become ${plan.groups.length} shared ones `
        + `(${merging.length} of them join an Apple Music and a Spotify swrl)`);
    merging.forEach(g => console.log(`  join  ${g.members.map(m => m.id).join(' + ')}\n     -> ${g.newID}  "${g.details.title}"`));
    const users = new Set(entries.filter(e => byOld.has(e.id)).map(e => e.uid));
    console.log(`${entries.filter(e => byOld.has(e.id)).length} old entries of ${users.size} users`);
    plan.skipped.forEach(s => console.log(`  SKIPPED ${s.id}: ${s.reason}`));
}

/**
 * 1. Writes the new swrl docs, the merged entries, labels and notes.
 *
 * @param {FirebaseFirestore.Firestore} db
 * @param {Awaited<ReturnType<typeof load>>} loaded
 */
async function copy(db, loaded) {
    const { plan, entries } = loaded;
    const byOld = groupsByOldID(plan);
    report(plan, entries);

    // the shared swrl docs
    const swrlOps = plan.groups.map(group => batch => {
        const legacyDocs = loaded.swrls.filter(s => group.members.some(m => m.id === s.id));
        const recommendations = [...new Set([
            ...((group.existing && group.existing.recommendations) || []),
            ...legacyDocs.flatMap(s => s.data.recommendations || [])
        ])];
        const data = {
            type: group.type, category: group.category, swrlID: group.newID,
            details: group.details, recommendations
        };
        if (!group.existing) {
            const times = legacyDocs.map(s => s.data.added).filter(Boolean);
            if (times.length > 0) data.added = times.reduce((a, b) => (b.toMillis() < a.toMillis() ? b : a));
            data.updated = FieldValue.serverTimestamp();
        }
        batch.set(db.collection('swrls').doc(group.newID), data, { merge: true });
    });
    console.log(`${apply ? 'Writing' : 'Would write'} ${swrlOps.length} shared swrl docs`);
    if (apply) await inBatches(db, swrlOps);

    // one merged entry per user and new swrl, from fresh reads
    /** @type {Map<string, {uid: string, group: any}>} */
    const wanted = new Map();
    entries.forEach(e => {
        const group = byOld.get(e.id);
        if (group) wanted.set(`${e.uid}/${group.newID}`, { uid: e.uid, group });
    });
    let written = 0;
    for (const { uid, group } of wanted.values()) {
        const newRef = db.doc(`swrlers/${uid}/listEntries/${group.newID}`);
        const oldRefs = group.members.map(m => db.doc(`swrlers/${uid}/listEntries/${m.id}`));
        if (!apply) { written++; continue; }
        await db.runTransaction(async tx => {
            const snaps = await tx.getAll(newRef, ...oldRefs);
            const sources = snaps.filter(s => s.exists).map(s => s.data());
            if (sources.length === 0) return;
            tx.set(newRef, mergeEntries({ uid, newID: group.newID, type: group.type, category: group.category, details: group.details, sources }));
        });
        written++;
    }
    console.log(`${apply ? 'Wrote' : 'Would write'} ${written} merged entries`);

    // labels and private notes follow the swrl
    const labelSnapshot = await db.collectionGroup('labels').get();
    const labelOps = [];
    const merged = new Map();
    labelSnapshot.docs.forEach(d => {
        const group = byOld.get(d.id);
        if (!group) return;
        const uid = d.ref.parent.parent.id;
        const key = `${uid}/${group.newID}`;
        const data = merged.get(key) || { uid, group, labels: [], updated: undefined };
        data.labels = [...new Set([...data.labels, ...(d.data().labels || [])])];
        data.updated = d.data().updated || data.updated;
        merged.set(key, data);
    });
    merged.forEach(({ uid, group, labels, updated }) => {
        labelOps.push(batch => batch.set(db.doc(`swrlers/${uid}/labels/${group.newID}`), updated ? { labels, updated } : { labels }, { merge: true }));
    });
    console.log(`${apply ? 'Copying' : 'Would copy'} labels for ${labelOps.length} (user, swrl) pairs`);
    if (apply) await inBatches(db, labelOps);

    const commentSnapshot = await db.collectionGroup('comments').get();
    const commentOps = [];
    commentSnapshot.docs.forEach(d => {
        // swrlers/{uid}/privateComments/{swrlID}/comments/{id}
        const swrlDoc = d.ref.parent.parent;
        const owner = swrlDoc && swrlDoc.parent && swrlDoc.parent.parent;
        if (!swrlDoc || swrlDoc.parent.id !== 'privateComments' || !owner) return;
        const group = byOld.get(swrlDoc.id);
        if (!group) return;
        commentOps.push(batch => batch.create(db.doc(`swrlers/${owner.id}/privateComments/${group.newID}/comments/${d.id}`), d.data()));
    });
    console.log(`${apply ? 'Copying' : 'Would copy'} ${commentOps.length} private notes`);
    if (apply) {
        // create() fails on one already copied (a rerun): do those one by one and skip them
        for (const op of commentOps) {
            try { await inBatches(db, [op]); } catch (err) { if (err.code !== 6) throw err; }
        }
    }
    if (apply) console.log('\nNext: wait a minute, then run with --recount --apply');
    else console.log('\nNothing was written: add --apply to do it.');
}

/**
 * 2. Sets the counts of the new swrls from the entries.
 *
 * @param {FirebaseFirestore.Firestore} db
 */
async function recount(db) {
    const totals = {};
    const entrySnapshot = await db.collectionGroup('listEntries').get();
    entrySnapshot.forEach(s => { if (isUnified(s.id) || legacyOf(s.id)) addToCounts(totals, s.id, s.data()); });
    const swrlSnapshot = await db.collection('swrls').get();
    const operations = [];
    swrlSnapshot.docs.forEach(d => {
        if (!isUnified(d.id) && !legacyOf(d.id)) return;
        const counts = totals[d.id] || { laterCount: 0, doneCount: 0, lovedCount: 0 };
        const data = d.data();
        if (data.laterCount === counts.laterCount && data.doneCount === counts.doneCount && data.lovedCount === counts.lovedCount) return;
        operations.push(batch => batch.set(d.ref, counts, { merge: true }));
    });
    console.log(`${apply ? 'Updating' : 'Would update'} counts on ${operations.length} album and podcast swrls`);
    if (apply) await inBatches(db, operations);
    else console.log('Nothing was written: add --apply to do it.');
}

/**
 * 3. Points recommendations and shared links at the new ids, then deletes the
 * old entries, labels and notes whose copy exists.
 *
 * @param {FirebaseFirestore.Firestore} db
 * @param {Awaited<ReturnType<typeof load>>} loaded
 */
async function clean(db, loaded) {
    const { plan, entries } = loaded;
    const byOld = groupsByOldID(plan);
    report(plan, entries);
    const haveNewSwrl = new Set(loaded.swrls.filter(s => isUnified(s.id)).map(s => s.id));
    const ready = [...byOld.entries()].filter(([, group]) => haveNewSwrl.has(group.newID));
    if (ready.length < byOld.size) console.log(`  ${byOld.size - ready.length} old swrls have no shared swrl yet: run step 1 first. They are left alone.`);
    const readyIDs = new Map(ready);

    // recommendations and shared links
    const repoint = [];
    for (const collection of ['recommendations', 'shares']) {
        const ids = [...readyIDs.keys()];
        for (let i = 0; i < ids.length; i += IN_LIMIT) {
            const snapshot = await db.collection(collection).where('swrlID', 'in', ids.slice(i, i + IN_LIMIT)).get();
            snapshot.docs.forEach(d => repoint.push(batch => batch.update(d.ref, { swrlID: readyIDs.get(d.data().swrlID).newID })));
        }
    }
    console.log(`${apply ? 'Repointing' : 'Would repoint'} ${repoint.length} recommendations and shared links`);
    if (apply) await inBatches(db, repoint);

    // old entries, only where the user's merged entry exists
    const have = new Set(entries.map(e => `${e.uid}/${e.id}`));
    const doomed = entries.filter(e => readyIDs.has(e.id) && have.has(`${e.uid}/${readyIDs.get(e.id).newID}`));
    const kept = entries.filter(e => readyIDs.has(e.id)).length - doomed.length;
    if (kept > 0) console.log(`  ${kept} old entries have no merged entry yet: run step 1 first. They are left alone.`);
    console.log(`${apply ? 'Deleting' : 'Would delete'} ${doomed.length} old entries`);
    if (apply) await inBatches(db, doomed.map(e => batch => batch.delete(e.ref)));

    const labelSnapshot = await db.collectionGroup('labels').get();
    const labels = labelSnapshot.docs.filter(d => readyIDs.has(d.id)
        && have.has(`${d.ref.parent.parent.id}/${readyIDs.get(d.id).newID}`));
    console.log(`${apply ? 'Deleting' : 'Would delete'} ${labels.length} old label docs`);
    if (apply) await inBatches(db, labels.map(d => batch => batch.delete(d.ref)));

    const commentSnapshot = await db.collectionGroup('comments').get();
    const comments = commentSnapshot.docs.filter(d => {
        const swrlDoc = d.ref.parent.parent;
        return swrlDoc && swrlDoc.parent.id === 'privateComments' && readyIDs.has(swrlDoc.id);
    });
    console.log(`${apply ? 'Deleting' : 'Would delete'} ${comments.length} old private notes`);
    if (apply) await inBatches(db, comments.map(d => batch => batch.delete(d.ref)));

    if (apply) console.log('\nDone. The old swrls/{id} docs are kept on purpose. Run --recount --apply after a minute to zero their counts.');
    else console.log('\nNothing was changed: add --apply to do it.');
}

async function main() {
    initializeApp({ projectId: 'swrl-1118' });
    const db = getFirestore();
    if (recountOnly) return recount(db);
    const loaded = await load(db);
    if (cleanup) return clean(db, loaded);
    return copy(db, loaded);
}

main().catch(err => { console.error(err); process.exit(1); });
