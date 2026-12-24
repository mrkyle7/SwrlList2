// @ts-nocheck server code (CommonJS, like server.js); its logic is tested in test/mcp.test.js
// The MCP (Model Context Protocol) server at /mcp: lets a person's own AI
// assistant search, read and change their Swrl List, with a personal access
// token (serverlib/auth.js) made on the Settings screen.
//
// Security: firebase-admin bypasses firestore.rules, so every read and write
// here is built from the token's uid (ctx.uid) and nothing else. No tool takes
// a uid; swrl ids from tool input are checked against SWRL_ID before they are
// used in a path; friends are looked up in the caller's own friends list.
// Each tool needs a scope; a token only sees, and may only call, the tools its
// scopes allow.
//
// The app's own logic (searches, list states, labels, the picker, the write
// shapes) comes in as `lib`: dist-server/swrlLib.cjs, built from
// src/mcp/swrlLib.js. Tests pass src/mcp/swrlLib.js and a fake Firestore.
//
// Stateless Streamable HTTP with JSON answers: a fresh McpServer per request,
// so any Cloud Run instance can answer any call.

const express = require('express');
const { z } = require('zod');
const auth = require('./auth');
const { createMcpAuth } = require('./mcpAuth');

const CATEGORY_IDS = Object.freeze({ Watch: 1, Read: 2, Listen: 3, Play: 4, Eat: 6, Go: 7 });
const CATEGORY_NAMES = /** @type {[string, ...string[]]} */ (Object.keys(CATEGORY_IDS));
const STATUSES = /** @type {const} */ (['Later', 'In progress', 'Done', 'Loved']);
const NEW_STATUSES = /** @type {const} */ (['Later', 'In progress', 'Done', 'Loved', 'Not loved']);
/** The same ids server.js accepts for link previews. */
const SWRL_ID = /^[\w.~:-]{1,200}$/;
const MAX_SEARCH_RESULTS = 10;
/** Search results kept for add_swrl, newest first. */
const SEARCH_CACHE_SIZE = 100;
const MAX_LIST_ITEMS = 200;
const DEFAULT_LIST_ITEMS = 50;
const MAX_MESSAGE = 1000;
const MAX_FRIENDS_PER_SWRL = 10;
/** Recommendations one person may send through MCP per day (per instance). */
const MAX_SWRLS_TO_FRIENDS_PER_DAY = 50;
const REQUESTS_PER_MINUTE = 120;
/** All of one agent's callers together, and one person's calls through every token and agent. */
const CLIENT_REQUESTS_PER_MINUTE = 1000;
const PERSON_REQUESTS_PER_MINUTE = 300;

/** A mistake the assistant can put right: its message is shown to it. */
class ToolError extends Error {}

/**
 * Where one person's data lives. Every path in this file comes from here.
 *
 * @param {string} uid
 */
function pathsFor(uid) {
  const user = `swrlers/${uid}`;
  return {
    profile: user,
    entries: `${user}/listEntries`,
    labels: `${user}/labels`,
    friends: `${user}/friends`,
    /** what search_media and look_up_link last found, so add_swrl never takes details from the assistant */
    searchCache: `${user}/mcp/searchResults`,
    /** @param {string} swrlID */
    comments: (swrlID) => `${user}/privateComments/${swrlID}/comments`
  };
}

/**
 * @param {any} swrlID
 * @returns {string}
 */
function checkSwrlID(swrlID) {
  if (typeof swrlID !== 'string' || !SWRL_ID.test(swrlID)) {
    throw new ToolError('That is not a swrlID. Use one from search_media, look_up_link or get_my_list.');
  }
  return swrlID;
}

/** @param {any} value a Firestore Timestamp, Date or nothing */
function millis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return 0;
}

/** @param {any} value */
function isoDate(value) {
  const ms = millis(value);
  return ms ? new Date(ms).toISOString().slice(0, 10) : undefined;
}

/**
 * Where an entry is on my list, in the words the app uses.
 *
 * @param {any} lib
 * @param {any} entry stored list entry
 * @returns {'Later' | 'In progress' | 'Done' | 'Removed' | 'Not on list'}
 */
function statusOf(lib, entry) {
  if (!entry) return 'Not on list';
  if (entry.deleted) return 'Removed';
  if (entry.done) return 'Done';
  if (lib.inListState(entry, lib.LIST_IN_PROGRESS)) return 'In progress';
  if (lib.inListState(entry, lib.LIST_LATER)) return 'Later';
  return 'Not on list';
}

/**
 * @param {any} lib
 * @param {any} entry
 * @param {string} status one of STATUSES
 */
function hasStatus(lib, entry, status) {
  if (status === 'Loved') return entry.loved === true;
  if (status === 'Done') return entry.done === true;
  if (status === 'In progress') return lib.inListState(entry, lib.LIST_IN_PROGRESS);
  return lib.inListState(entry, lib.LIST_LATER);
}

/**
 * My labels, by swrlID.
 *
 * @param {Context} ctx
 * @returns {Promise<Map<string, string[]>>}
 */
async function loadLabels(ctx) {
  const snapshot = await ctx.db.collection(pathsFor(ctx.uid).labels).get();
  const labels = new Map();
  snapshot.docs.forEach(doc => labels.set(doc.id, ctx.lib.labelsFromFirestore(doc.data())));
  return labels;
}

/**
 * What friends swrled to me: by swrlID, who sent it, newest first.
 *
 * @param {Context} ctx
 * @returns {Promise<Map<string, string[]>>}
 */
async function loadInbox(ctx) {
  const snapshot = await ctx.db.collection('recommendations').where('to', 'array-contains', ctx.uid).get();
  const recommendations = snapshot.docs.map(doc => doc.data())
    .filter(data => data && typeof data.swrlID === 'string' && typeof data.from === 'string')
    .sort((a, b) => millis(b.created) - millis(a.created));
  /** @type {Map<string, string[]>} */
  const inbox = new Map();
  recommendations.forEach(data => {
    const from = inbox.get(data.swrlID) || [];
    if (!from.includes(data.from)) from.push(data.from);
    inbox.set(data.swrlID, from);
  });
  return inbox;
}

/**
 * Display names from public profiles (never anything else from them).
 *
 * @param {Context} ctx
 * @param {string[]} uids
 * @returns {Promise<Map<string, string>>}
 */
async function loadNames(ctx, uids) {
  const unique = [...new Set(uids)].filter(uid => typeof uid === 'string' && /^[\w-]{1,128}$/.test(uid));
  const names = new Map();
  if (unique.length === 0) return names;
  const docs = await ctx.db.getAll(...unique.map(uid => ctx.db.doc(`swrlers/${uid}`)));
  docs.forEach((doc, i) => {
    const name = doc.exists && doc.data().displayName;
    names.set(unique[i], typeof name === 'string' && name ? name : 'A friend');
  });
  return names;
}

/**
 * My friends, with their display names.
 *
 * @param {Context} ctx
 * @returns {Promise<{friendId: string, displayName: string}[]>}
 */
async function loadFriends(ctx) {
  const snapshot = await ctx.db.collection(pathsFor(ctx.uid).friends).get();
  const ids = snapshot.docs.map(doc => doc.id);
  const names = await loadNames(ctx, ids);
  return ids.filter(id => names.has(id))
    .map(id => ({ friendId: id, displayName: names.get(id) }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/**
 * The write to the shared swrls/{id} doc that goes with a list action: the
 * details when nobody has saved it yet, otherwise only the times (details
 * already there are never replaced from here). Never counts or uids.
 *
 * @param {Context} ctx
 * @param {any} sharedSnapshot
 * @param {any} swrl lib.Swrl
 * @param {{added?: boolean, updated?: boolean}} times
 */
function sharedWrite(ctx, sharedSnapshot, swrl, times) {
  const now = ctx.fieldValue.serverTimestamp();
  if (sharedSnapshot.exists) {
    const data = {};
    if (times.updated) data.updated = now;
    return data;
  }
  return ctx.lib.buildSharedSwrlWrite(swrl, times, now);
}

/**
 * @param {any} lib
 * @param {any} data {type, category, swrlID, details}
 */
function toSwrl(lib, data) {
  return lib.Swrl.fromFirestore({ type: data.type, category: data.category, swrlID: data.swrlID, details: data.details });
}

/**
 * Adds labels to a swrl's (in a batch). Throws on a label the app would refuse.
 *
 * @param {Context} ctx
 * @param {any} batch
 * @param {string} swrlID
 * @param {string[]} current
 * @param {string[]} wanted
 * @returns {string[]} the labels it will have
 */
function addLabels(ctx, batch, swrlID, current, wanted) {
  let labels = current.slice();
  for (const input of wanted) {
    const label = ctx.lib.cleanLabel(input);
    if (!label) throw new ToolError(`"${String(input).slice(0, 40)}" is not a label: 1 to 30 characters.`);
    if (ctx.lib.hasLabel(labels, label)) continue;
    const next = ctx.lib.addLabel(labels, label);
    if (!next) throw new ToolError(`A swrl can have ${ctx.lib.MAX_LABELS_PER_SWRL} labels at most.`);
    labels = next;
  }
  if (labels.join('').length > 600) throw new ToolError('Those labels are too long altogether.');
  if (labels.length !== current.length) {
    batch.set(ctx.db.doc(`${pathsFor(ctx.uid).labels}/${swrlID}`), { labels, updated: ctx.fieldValue.serverTimestamp() });
  }
  return labels;
}

/**
 * Adds a private note (in a batch).
 *
 * @param {Context} ctx
 * @param {any} batch
 * @param {string} swrlID
 * @param {string} input
 */
function addNote(ctx, batch, swrlID, input) {
  const text = ctx.lib.PrivateComment.clean(input);
  if (!text) throw new ToolError(`A note is 1 to ${ctx.lib.MAX_PRIVATE_COMMENT_LENGTH} characters.`);
  batch.set(ctx.db.collection(pathsFor(ctx.uid).comments(swrlID)).doc(), { text, created: ctx.fieldValue.serverTimestamp() });
}

/**
 * One of my entries, as the assistant sees it.
 *
 * @param {Context} ctx
 * @param {any} entry
 * @param {string[]} labels
 * @param {string[] | undefined} swrledBy names
 */
function entryItem(ctx, entry, labels, swrledBy) {
  return {
    ...ctx.lib.describeSwrl(entry),
    status: statusOf(ctx.lib, entry),
    loved: entry.loved === true,
    visibility: entry.visibility || 'friends',
    ...(labels && labels.length ? { labels } : {}),
    ...(swrledBy && swrledBy.length ? { swrledToYouBy: swrledBy } : {}),
    ...(isoDate(entry.added) ? { added: isoDate(entry.added) } : {})
  };
}

// ---------------------------------------------------------------------------
// The tools. Each takes the context (whose list, from the token) and its
// checked arguments, and returns plain data.
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} Context
 * @property {any} db firebase-admin Firestore
 * @property {string} uid the token's owner: the only person this request may touch
 * @property {string[]} scopes
 * @property {any} lib dist-server/swrlLib.cjs (or src/mcp/swrlLib.js in tests)
 * @property {{serverTimestamp: () => any, arrayUnion: (...values: any[]) => any}} fieldValue
 * @property {(search: {categoryId: number, query: string, where?: string}) => Promise<{results: any[], failed: string[]}>} search
 * @property {(link: {url: string, categoryId?: number}) => Promise<any>} lookUpLink lib.lookUpLink
 * @property {() => number} random
 * @property {DailyCounter} [socialLimit]
 */

/**
 * Keeps what a source said, so add_swrl can save exactly that, and says what
 * my own entry for each is.
 *
 * @param {Context} ctx
 * @param {any[]} results {type, category, swrlID, details}, ids already checked
 * @returns {Promise<any[]>} my stored entry for each, or undefined
 */
async function rememberResults(ctx, results) {
  if (results.length === 0) return [];
  const paths = pathsFor(ctx.uid);
  const cacheRef = ctx.db.doc(paths.searchCache);
  const cached = await cacheRef.get();
  const before = cached.exists && Array.isArray(cached.data().results) ? cached.data().results : [];
  const ids = new Set(results.map(data => data.swrlID));
  const kept = [...results.map(data => ({ type: data.type, category: data.category, swrlID: data.swrlID, details: data.details })),
    ...before.filter(data => data && !ids.has(data.swrlID))].slice(0, SEARCH_CACHE_SIZE);
  await cacheRef.set({ results: kept, updated: ctx.fieldValue.serverTimestamp() });
  const entries = await ctx.db.getAll(...results.map(data => ctx.db.doc(`${paths.entries}/${data.swrlID}`)));
  return entries.map(entry => (entry && entry.exists ? entry.data() : undefined));
}

/** @param {any} data */
const usable = data => data && typeof data.swrlID === 'string' && SWRL_ID.test(data.swrlID) && data.details;

/** @param {Context} ctx @param {{query: string, category: string, where?: string}} args */
async function searchMediaTool(ctx, args) {
  if (ctx.lib.linkFrom(args.query)) throw new ToolError('That is a link: use look_up_link for it.');
  const categoryId = CATEGORY_IDS[args.category];
  if ((categoryId === CATEGORY_IDS.Eat || categoryId === CATEGORY_IDS.Go) && !(args.where || '').trim()) {
    throw new ToolError(`${args.category} needs "where": a town or city, or "lat,lon".`);
  }
  let answer;
  try {
    answer = await ctx.search({ categoryId, query: args.query, where: args.where });
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError('Search is not available right now: ' + String(error.message || error).slice(0, 200));
  }
  const results = (answer.results || [])
    .filter(usable)
    .slice(0, MAX_SEARCH_RESULTS);
  const entries = await rememberResults(ctx, results);
  return {
    results: results.map((data, i) => {
      return { ...ctx.lib.describeSwrl(data), onMyList: statusOf(ctx.lib, entries[i]) };
    }),
    ...(answer.failed && answer.failed.length ? { unavailable: answer.failed } : {}),
    ...(results.length === 0 ? { note: 'Nothing found. Try other words, or another category.' } : {})
  };
}

/** @param {number} id */
const categoryName = id => CATEGORY_NAMES.find(name => CATEGORY_IDS[name] === id);

/**
 * What a link is about, and whether we have that thing already. The app does
 * the same when a link is pasted or shared (src/views/addFromLink.js).
 *
 * The page's details come from the page (read by our server), never from the
 * assistant, which can only say which category it is.
 *
 * @param {Context} ctx
 * @param {{url: string, category?: string}} args
 */
async function lookUpLinkTool(ctx, args) {
  if (!ctx.lib.linkFrom(args.url)) throw new ToolError('That is not a web address. Send the whole link, starting https://');
  let found;
  try {
    found = await ctx.lookUpLink({ url: args.url, categoryId: args.category ? CATEGORY_IDS[args.category] : undefined });
  } catch (error) {
    throw new ToolError('That link cannot be looked up right now. Try search_media with its title.');
  }
  if (usable(found.exact)) {
    const [entry] = await rememberResults(ctx, [found.exact]);
    const status = statusOf(ctx.lib, entry);
    return {
      bestMatch: { ...ctx.lib.describeSwrl(found.exact), onMyList: status, match: 'exact' },
      next: ['Not on list', 'Removed'].includes(status) ? 'Add it with add_swrl and this swrlID.' : 'It is already on the list: nothing to add.'
    };
  }
  const guess = found.guess;
  const read = guess.unread ? { pageNotRead: 'The site did not let us read the page, so this comes from its address only.' } : {};
  if (!guess.title) {
    return { ...read, next: 'There is no title to go on. Ask the user what it is, then use search_media.' };
  }
  const about = { title: guess.title, link: guess.url, ...(guess.site ? { site: guess.site } : {}) };
  if (!usable(found.page)) {
    return { page: about, ...read, next: 'It is not clear what this is. Ask the user, or decide from what you know, and call look_up_link again with a category.' };
  }
  // what I have, then what others saved from this page or by this title, then our sources
  const paths = pathsFor(ctx.uid);
  const key = found.page.details.page;
  const [mine, samePage, sameTitle] = await Promise.all([
    ctx.db.collection(paths.entries).get(),
    ctx.db.collection('swrls').where('details.page.key', '==', key.key).limit(10).get(),
    ctx.db.collection('swrls').where('details.page.titleKey', '==', key.titleKey).limit(10).get()
  ]);
  const own = mine.docs.map(doc => doc.data()).filter(entry => usable(entry) && !['Not on list', 'Removed'].includes(statusOf(ctx.lib, entry)));
  const ownIDs = new Set(own.map(entry => entry.swrlID));
  const candidates = [...own, ...samePage.docs.map(doc => doc.data()), ...sameTitle.docs.map(doc => doc.data()), ...found.candidates]
    .filter(usable).map(data => ({ ...data, category: { id: data.category }, data }));
  const matches = ctx.lib.linkMatches(guess, guess.title, found.categoryId, candidates, id => ownIDs.has(id));
  const others = matches.filter(item => item.swrl.swrlID !== found.page.swrlID);
  const remembered = [found.page, ...others.map(item => item.swrl.data)];
  const entries = await rememberResults(ctx, remembered);
  const pageStatus = statusOf(ctx.lib, entries[0]);
  const same = others.find(item => item.match === 'same');
  const alreadyMine = same && same.mine ? same.swrl.swrlID : ownIDs.has(found.page.swrlID) ? found.page.swrlID : undefined;
  const sure = args.category ? 'chosen' : guess.confidence;
  return {
    page: { ...ctx.lib.describeSwrl(found.page), onMyList: pageStatus, categoryConfidence: sure },
    ...(others.length ? {
      alreadyKnown: others.map(item => ({
        ...ctx.lib.describeSwrl(item.swrl.data), onMyList: statusOf(ctx.lib, entries[remembered.indexOf(item.swrl.data)]),
        match: item.match === 'same' ? 'probably the same' : 'might be the same'
      }))
    } : {}),
    ...read,
    next: alreadyMine ? `It is already on the list as ${alreadyMine}: nothing to add.`
      : same ? `Add ${same.swrl.swrlID} rather than the page: it is the same thing with fuller details.`
        : others.length ? 'Check with the user whether one of alreadyKnown is the same thing; if not, add the page by its swrlID.'
          : 'Add the page by its swrlID with add_swrl.'
        + (sure === 'unsure' ? ' First check the category with the user; to change it, call look_up_link again with a category.' : '')
  };
}

/**
 * @param {Context} ctx
 * @param {{category?: string, status?: string, labels?: string[], swrledToMe?: boolean, limit?: number}} args
 */
async function getMyListTool(ctx, args) {
  let query = ctx.db.collection(pathsFor(ctx.uid).entries);
  if (args.category) query = query.where('category', '==', CATEGORY_IDS[args.category]);
  const [snapshot, labels, inbox] = await Promise.all([query.get(), loadLabels(ctx), loadInbox(ctx)]);
  const wantedLabels = (args.labels || []).map(label => ctx.lib.cleanLabel(label)).filter(Boolean);
  const entries = snapshot.docs.map(doc => doc.data())
    .filter(entry => entry && typeof entry.swrlID === 'string' && !entry.deleted && statusOf(ctx.lib, entry) !== 'Not on list')
    .filter(entry => !args.status || hasStatus(ctx.lib, entry, args.status))
    .filter(entry => ctx.lib.matchesLabels(labels.get(entry.swrlID) || [], wantedLabels))
    .filter(entry => !args.swrledToMe || inbox.has(entry.swrlID))
    .sort((a, b) => millis(b.updated) - millis(a.updated));
  const page = entries.slice(0, Math.min(args.limit || DEFAULT_LIST_ITEMS, MAX_LIST_ITEMS));
  const names = await loadNames(ctx, page.flatMap(entry => inbox.get(entry.swrlID) || []));
  return {
    total: entries.length,
    items: page.map(entry => entryItem(ctx, entry, labels.get(entry.swrlID),
      (inbox.get(entry.swrlID) || []).map(uid => names.get(uid)).filter(Boolean)))
  };
}

/**
 * The app's "Pick for me": three from what is on my list and not started,
 * at random, with swrls from friends SWRLED_WEIGHT times as likely.
 *
 * @param {Context} ctx
 * @param {{category?: string, type?: string, labels?: string[], swrledOnly?: boolean}} args
 */
async function pickThreeTool(ctx, args) {
  const lib = ctx.lib;
  let query = ctx.db.collection(pathsFor(ctx.uid).entries);
  if (args.category) query = query.where('category', '==', CATEGORY_IDS[args.category]);
  const [snapshot, labels, inbox] = await Promise.all([query.get(), loadLabels(ctx), loadInbox(ctx)]);
  const wantedLabels = (args.labels || []).map(label => lib.cleanLabel(label)).filter(Boolean);
  const type = (args.type || '').trim().toLowerCase();
  const onList = snapshot.docs.map(doc => doc.data())
    .filter(entry => entry && typeof entry.swrlID === 'string' && lib.inListState(entry, lib.LIST_LATER));
  const candidates = onList.filter(entry => {
    const entryType = lib.typeFromId(entry.type);
    return (!type || (entryType && entryType.displayName.toLowerCase() === type))
      && lib.matchesLabels(labels.get(entry.swrlID) || [], wantedLabels)
      && (!args.swrledOnly || inbox.has(entry.swrlID));
  });
  const picks = lib.pickWeighted(candidates.map(entry => ({ item: entry, weight: inbox.has(entry.swrlID) ? lib.SWRLED_WEIGHT : 1 })),
    lib.PICKS, ctx.random);
  if (picks.length === 0) {
    return { picks: [], note: onList.length === 0 ? 'Nothing is on the list yet. Add a few things first.' : 'Nothing on the list matches. Try fewer choices.' };
  }
  const names = await loadNames(ctx, picks.map(entry => (inbox.get(entry.swrlID) || [])[0]).filter(Boolean));
  return {
    picks: picks.map(entry => {
      const sender = (inbox.get(entry.swrlID) || [])[0];
      const since = millis(entry.added);
      const why = sender && names.get(sender) ? `Swrled by ${names.get(sender)}`
        : since ? 'On your list since ' + new Date(since).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
          : 'On your list';
      return { ...entryItem(ctx, entry, labels.get(entry.swrlID), undefined), why };
    }),
    ...(candidates.length > picks.length ? {} : { note: 'That is everything that matches.' })
  };
}

/**
 * @param {Context} ctx
 * @param {{swrlID: string, note?: string, labels?: string[]}} args
 */
async function addSwrlTool(ctx, args) {
  const swrlID = checkSwrlID(args.swrlID);
  const paths = pathsFor(ctx.uid);
  const entryRef = ctx.db.doc(`${paths.entries}/${swrlID}`);
  const sharedRef = ctx.db.doc(`swrls/${swrlID}`);
  const [entrySnap, sharedSnap, cacheSnap, profileSnap, labelsSnap] = await ctx.db.getAll(
    entryRef, sharedRef, ctx.db.doc(paths.searchCache), ctx.db.doc(paths.profile), ctx.db.doc(`${paths.labels}/${swrlID}`));
  const cached = cacheSnap.exists && Array.isArray(cacheSnap.data().results)
    ? cacheSnap.data().results.find(data => data && data.swrlID === swrlID) : undefined;
  // details only ever from the source (a search here) or from what is already saved
  const source = cached || (sharedSnap.exists ? sharedSnap.data() : undefined) || (entrySnap.exists ? entrySnap.data() : undefined);
  if (!source || source.swrlID !== swrlID || !source.details) {
    throw new ToolError('Find it first with search_media (or look_up_link for a web page), then add it by the swrlID that gives.');
  }
  const swrl = toSwrl(ctx.lib, source);
  const existing = entrySnap.exists ? entrySnap.data() : undefined;
  const before = statusOf(ctx.lib, existing);
  const alreadyOn = before === 'Later' || before === 'In progress' || before === 'Done';
  const batch = ctx.db.batch();
  let visibility = existing && existing.visibility;
  if (!alreadyOn) {
    const defaultVisibility = ctx.lib.visibilityFromId(profileSnap.exists ? profileSnap.data().defaultVisibility : undefined);
    const write = ctx.lib.buildEntryWrite(swrl, ctx.uid, { later: true, done: false, deleted: false },
      entrySnap.exists, defaultVisibility, ctx.fieldValue.serverTimestamp());
    batch.set(entryRef, write, { merge: true });
    batch.set(sharedRef, sharedWrite(ctx, sharedSnap, swrl, { added: true, updated: true }), { merge: true });
    visibility = write.visibility || visibility;
  }
  const currentLabels = ctx.lib.labelsFromFirestore(labelsSnap.exists ? labelsSnap.data() : undefined);
  const labels = args.labels && args.labels.length ? addLabels(ctx, batch, swrlID, currentLabels, args.labels) : currentLabels;
  if (args.note !== undefined) addNote(ctx, batch, swrlID, args.note);
  await batch.commit();
  return {
    ...ctx.lib.describeSwrl(source),
    ...(alreadyOn ? { alreadyOnList: true, status: before } : { added: true, status: 'Later' }),
    visibility: visibility || 'friends',
    ...(labels.length ? { labels } : {}),
    ...(args.note !== undefined ? { noteAdded: true } : {})
  };
}

/** The flags each new status sets, as the app's own actions do. */
const STATUS_FLAGS = {
  'Later': { flags: { later: true, inProgress: false, done: false, deleted: false }, times: { updated: true } },
  'In progress': { flags: { later: true, inProgress: true, done: false, deleted: false }, times: { updated: true } },
  'Done': { flags: { later: false, inProgress: false, done: true, deleted: false }, times: { updated: true } },
  'Loved': { flags: { loved: true }, times: { updated: true } },
  'Not loved': { flags: { loved: false }, times: {} }
};

/**
 * @param {Context} ctx
 * @param {{swrlID: string, status?: string, note?: string}} args
 */
async function updateSwrlStatusTool(ctx, args) {
  const swrlID = checkSwrlID(args.swrlID);
  if (!args.status && args.note === undefined) throw new ToolError('Say a new status, a note, or both.');
  const paths = pathsFor(ctx.uid);
  const entryRef = ctx.db.doc(`${paths.entries}/${swrlID}`);
  const sharedRef = ctx.db.doc(`swrls/${swrlID}`);
  const [entrySnap, sharedSnap] = await ctx.db.getAll(entryRef, sharedRef);
  const entry = entrySnap.exists ? entrySnap.data() : undefined;
  if (!entry || entry.deleted || statusOf(ctx.lib, entry) === 'Not on list') {
    throw new ToolError('That is not on your list. Add it first with add_swrl.');
  }
  const batch = ctx.db.batch();
  let after = entry;
  if (args.status) {
    const change = STATUS_FLAGS[args.status];
    const swrl = toSwrl(ctx.lib, entry);
    const write = ctx.lib.buildEntryWrite(swrl, ctx.uid, change.flags, true, ctx.lib.visibilityFromId(entry.visibility),
      ctx.fieldValue.serverTimestamp());
    batch.set(entryRef, write, { merge: true });
    const shared = sharedWrite(ctx, sharedSnap, swrl, change.times);
    if (Object.keys(shared).length > 0) batch.set(sharedRef, shared, { merge: true });
    after = { ...entry, ...change.flags };
  }
  if (args.note !== undefined) addNote(ctx, batch, swrlID, args.note);
  await batch.commit();
  return {
    ...ctx.lib.describeSwrl(entry),
    status: statusOf(ctx.lib, after),
    loved: after.loved === true,
    ...(args.note !== undefined ? { noteAdded: true } : {})
  };
}

/** @param {Context} ctx */
async function listFriendsTool(ctx) {
  const friends = await loadFriends(ctx);
  return { friends, ...(friends.length === 0 ? { note: 'No friends yet. Friends are added in the app.' } : {}) };
}

/**
 * @param {Context} ctx
 * @param {{swrlID: string, friends: string[], message?: string}} args
 */
async function swrlToFriendTool(ctx, args) {
  const swrlID = checkSwrlID(args.swrlID);
  const message = (args.message || '').trim();
  if (message.length > MAX_MESSAGE) throw new ToolError(`A message is ${MAX_MESSAGE} characters at most.`);
  const friends = await loadFriends(ctx);
  /** @type {{friendId: string, displayName: string}[]} */
  const to = [];
  for (const wanted of args.friends) {
    const text = String(wanted).trim();
    let match = friends.find(friend => friend.friendId === text);
    if (!match) {
      const named = friends.filter(friend => friend.displayName.toLocaleLowerCase() === text.toLocaleLowerCase());
      if (named.length > 1) throw new ToolError(`More than one friend is called "${text.slice(0, 60)}". Use their friendId from list_friends.`);
      match = named[0];
    }
    if (!match) throw new ToolError(`"${text.slice(0, 60)}" is not one of your friends. list_friends shows who is.`);
    if (!to.some(friend => friend.friendId === match.friendId)) to.push(match);
  }
  const paths = pathsFor(ctx.uid);
  const sharedRef = ctx.db.doc(`swrls/${swrlID}`);
  const [sharedSnap, entrySnap, cacheSnap] = await ctx.db.getAll(sharedRef, ctx.db.doc(`${paths.entries}/${swrlID}`), ctx.db.doc(paths.searchCache));
  const cached = cacheSnap.exists && Array.isArray(cacheSnap.data().results)
    ? cacheSnap.data().results.find(data => data && data.swrlID === swrlID) : undefined;
  const source = (sharedSnap.exists ? sharedSnap.data() : undefined) || (entrySnap.exists ? entrySnap.data() : undefined) || cached;
  if (!source || !source.details) throw new ToolError('Find it first with search_media (or look_up_link for a web page), then swrl it by the swrlID that gives.');
  if (ctx.socialLimit && !ctx.socialLimit.take(ctx.uid)) {
    throw new ToolError(`That is ${MAX_SWRLS_TO_FRIENDS_PER_DAY} swrls to friends today. Try again tomorrow.`);
  }
  const recommendationRef = ctx.db.collection('recommendations').doc();
  const batch = ctx.db.batch();
  // the same fields the app writes (firestore.rules allow no others)
  batch.set(recommendationRef, {
    from: ctx.uid,
    to: to.map(friend => friend.friendId),
    message,
    swrlID,
    created: ctx.fieldValue.serverTimestamp()
  });
  const swrl = toSwrl(ctx.lib, { ...source, swrlID });
  batch.set(sharedRef, {
    ...sharedWrite(ctx, sharedSnap, swrl, { updated: true }),
    recommendations: ctx.fieldValue.arrayUnion(recommendationRef.id)
  }, { merge: true });
  await batch.commit();
  return { sent: true, to: to.map(friend => friend.displayName), ...ctx.lib.describeSwrl({ ...source, swrlID }), ...(message ? { message } : {}) };
}

/** Counts per key per UTC day (in memory, per instance). */
class DailyCounter {
  /** @param {number} max @param {() => number} [now] */
  constructor(max, now = Date.now) {
    this.max = max;
    this.now = now;
    this.day = '';
    /** @type {Map<string, number>} */
    this.counts = new Map();
  }

  /** @param {string} key @returns {boolean} whether one more is allowed (and counts it) */
  take(key) {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    if (day !== this.day) { this.day = day; this.counts.clear(); }
    const count = (this.counts.get(key) || 0) + 1;
    if (count > this.max) return false;
    this.counts.set(key, count);
    return true;
  }
}

const categoryInput = z.enum(CATEGORY_NAMES);
const labelsInput = z.array(z.string().max(60)).max(20);

/** Every tool: the scope it needs, what an MCP client is told, and what it does. */
const TOOLS = [
  {
    name: 'search_media',
    scope: 'swrls:read',
    config: {
      title: 'Search for something to add',
      description: 'Search films and TV (Watch), books (Read), albums and podcasts (Listen), board and video games (Play), '
        + 'restaurants, cafés and pubs (Eat), or theatre and shows (Go). Results carry the swrlID that add_swrl, '
        + 'swrl_to_friend and update_swrl_status take, and whether it is already on the list. Eat and Go need "where".',
      inputSchema: {
        query: z.string().trim().min(1).max(200).describe('Title, author, artist, or for Eat a name or cuisine'),
        category: categoryInput,
        where: z.string().trim().max(100).optional().describe('Eat and Go only: a town or city, or "lat,lon"')
      },
      annotations: { readOnlyHint: true, openWorldHint: true }
    },
    handler: searchMediaTool
  },
  {
    name: 'look_up_link',
    scope: 'swrls:read',
    config: {
      title: 'Look up a link',
      description: 'For any web link the user gives or you found (an event, exhibition, article, shop, restaurant, film page, ...), '
        + 'above all for things search_media does not have. Reads the page, guesses its category and title, and says whether '
        + 'the same thing is already on the list or known here, so nothing is added twice. Returns swrlIDs for add_swrl and '
        + 'swrl_to_friend, and "next": what to do. Adds nothing itself. If the category is wrong, call it again with the right one.',
      inputSchema: {
        url: z.string().trim().min(4).max(2000).describe('The whole link'),
        category: categoryInput.optional().describe('Only to correct the guess, or when you know: Watch, Read, Listen, Play, Eat, or Go (events, shows, exhibitions, days out)')
      },
      annotations: { readOnlyHint: true, openWorldHint: true }
    },
    handler: lookUpLinkTool
  },
  {
    name: 'get_my_list',
    scope: 'swrls:read',
    config: {
      title: 'My list',
      description: 'What is on my Swrl List, most recently changed first. Filter by category, status (Later: not started; '
        + 'In progress; Done; Loved), labels (must have all of them) or only what friends swrled to me.',
      inputSchema: {
        category: categoryInput.optional(),
        status: z.enum(STATUSES).optional(),
        labels: labelsInput.optional(),
        swrledToMe: z.boolean().optional().describe('Only what friends recommended to me'),
        limit: z.number().int().min(1).max(MAX_LIST_ITEMS).optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    handler: getMyListTool
  },
  {
    name: 'pick_three_for_me',
    scope: 'swrls:read',
    config: {
      title: 'Pick three for me',
      description: 'Like the app\'s "Pick for me": three things from my list that I have not started, at random, '
        + 'with things friends swrled to me more likely. Narrow by category, type (e.g. "film", "TV show", "book", '
        + '"album", "podcast"), labels, or only what was swrled to me.',
      inputSchema: {
        category: categoryInput.optional(),
        type: z.string().trim().max(30).optional(),
        labels: labelsInput.optional(),
        swrledOnly: z.boolean().optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    handler: pickThreeTool
  },
  {
    name: 'add_swrl',
    scope: 'swrls:write',
    config: {
      title: 'Add to my list',
      description: 'Put something on my list (under Later), by a swrlID from search_media or look_up_link, with my default visibility. '
        + 'Optionally add a private note (only I see it) and labels. Something already on the list keeps its status.',
      inputSchema: {
        swrlID: z.string().max(200),
        note: z.string().max(2000).optional().describe('A private note, only for me'),
        labels: labelsInput.optional()
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    handler: addSwrlTool
  },
  {
    name: 'update_swrl_status',
    scope: 'swrls:write',
    config: {
      title: 'Update a swrl',
      description: 'Change where something on my list is: Later, In progress (started), Done, Loved or Not loved; '
        + 'and/or add a private note to it.',
      inputSchema: {
        swrlID: z.string().max(200),
        status: z.enum(NEW_STATUSES).optional(),
        note: z.string().max(2000).optional().describe('A private note to add, only for me')
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    handler: updateSwrlStatusTool
  },
  {
    name: 'list_friends',
    scope: 'swrls:social',
    config: {
      title: 'My friends',
      description: 'My friends on Swrl List (display names only), to choose whom to swrl something to.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    handler: listFriendsTool
  },
  {
    name: 'swrl_to_friend',
    scope: 'swrls:social',
    config: {
      title: 'Swrl to a friend',
      description: 'Recommend something to one or more of my friends, with an optional message. They get a notification '
        + 'at once and it cannot be taken back: check with me before sending.',
      inputSchema: {
        swrlID: z.string().max(200),
        friends: z.array(z.string().trim().min(1).max(128)).min(1).max(MAX_FRIENDS_PER_SWRL)
          .describe('friendId or exact display name, from list_friends'),
        message: z.string().max(MAX_MESSAGE).optional()
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }
    },
    handler: swrlToFriendTool
  }
];

/**
 * Runs one tool for a context: checks the scope, then answers as MCP wants.
 *
 * @param {typeof TOOLS[number]} tool
 * @param {Context} ctx
 * @param {any} args
 */
async function runTool(tool, ctx, args) {
  if (!auth.hasScope(ctx.scopes, tool.scope)) {
    return { isError: true, content: [{ type: 'text', text: `This token does not allow ${tool.name} (it needs ${tool.scope}).` }] };
  }
  try {
    const result = await tool.handler(ctx, args || {});
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  } catch (error) {
    if (error instanceof ToolError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    console.error(`MCP ${tool.name} failed: ${error && error.message}`);
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again shortly.' }] };
  }
}

/**
 * An McpServer with the tools this context's scopes allow.
 *
 * @param {Context} ctx
 * @param {string} version
 */
function buildServer(ctx, version) {
  const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
  const server = new McpServer({ name: 'swrl-list', version }, {
    instructions: 'Swrl List is the user\'s list of things to watch, read, listen to, play, eat at and go and see, '
      + 'and what friends recommended ("swrled") to them. Use search_media to find something and get its swrlID '
      + 'before adding or recommending it. When you have a web link, or search_media does not have it (exhibitions, '
      + 'one-off events, articles), use look_up_link with the page\'s address instead. Never swrl something to a friend without the user\'s go-ahead.'
  });
  TOOLS.filter(tool => auth.hasScope(ctx.scopes, tool.scope)).forEach(tool => {
    server.registerTool(tool.name, tool.config, (/** @type {any} */ args) => runTool(tool, ctx, args));
  });
  return server;
}

/**
 * The /mcp router: token check, rate limit, then one stateless MCP exchange.
 *
 * @param {Object} deps
 * @param {() => any} deps.getDb
 * @param {Context['fieldValue']} deps.fieldValue
 * @param {() => any} deps.getLib dist-server/swrlLib.cjs; throws when not built
 * @param {string} deps.version
 * @param {any} [deps.oauth] readConfig() of serverlib/oauth.js: when given, OAuth access tokens are accepted too
 * @param {{fetchJson?: Function, getJose?: Function, now?: () => number}} [deps.oauthTesting] fakes for tests
 */
function mcpRouter(deps) {
  const router = express.Router();
  const limit = new auth.RateLimit(REQUESTS_PER_MINUTE);
  const clientLimit = new auth.RateLimit(CLIENT_REQUESTS_PER_MINUTE);
  const sessionLimit = new auth.RateLimit(REQUESTS_PER_MINUTE);
  const personLimit = new auth.RateLimit(PERSON_REQUESTS_PER_MINUTE);
  const socialLimit = new DailyCounter(MAX_SWRLS_TO_FRIENDS_PER_DAY);
  router.use(express.json({ limit: '64kb' }));
  /** @type {any} */
  let mcpAuth;
  if (deps.oauth) {
    mcpAuth = createMcpAuth({
      getDb: deps.getDb, fieldValue: deps.fieldValue, config: deps.oauth,
      scopeOf: Object.fromEntries(TOOLS.map(tool => [tool.name, tool.scope])), ...(deps.oauthTesting || {})
    });
    router.use(mcpAuth.middleware);
  } else {
    router.use(auth.requirePat(deps.getDb, deps.fieldValue));
  }
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    // by token (or grant), by agent, by Poppy session and by person: a runaway assistant is stopped at the first
    const taken = limit.take(req.tokenId)
      && (!req.clientId || clientLimit.take(req.clientId))
      && (!req.sid || sessionLimit.take(req.clientId + ' ' + req.sid))
      && personLimit.take(req.uid);
    if (!taken) return res.status(429).json({ error: 'Too many requests. Slow down.' });
    next();
  });
  if (mcpAuth) {
    router.use(mcpAuth.scopeCheck(Object.fromEntries(TOOLS.map(tool => [tool.name, tool.scope]))));
  }

  router.post('/', async function (req, res) {
    let lib;
    let db;
    try {
      lib = deps.getLib();
      db = deps.getDb();
    } catch (error) {
      console.error('MCP not available: ' + error.message + ' (is dist-server/ built?)');
      return res.status(503).json({ error: 'Not available' });
    }
    /** @type {Context} */
    const ctx = {
      db, uid: req.uid, scopes: req.scopes, lib, fieldValue: deps.fieldValue,
      search: search => lib.searchMedia(search, AbortSignal.timeout(25000)),
      lookUpLink: link => lib.lookUpLink(link, AbortSignal.timeout(25000)),
      random: Math.random, socialLimit
    };
    const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
    const server = buildServer(ctx, deps.version);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error('MCP request failed: ' + (error && error.message));
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
      }
    }
  });

  // stateless: no sessions to stream to or end
  router.all('/', (req, res) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });
  });

  return router;
}

module.exports = {
  CATEGORY_IDS, STATUSES, SWRL_ID, MAX_SEARCH_RESULTS, SEARCH_CACHE_SIZE, MAX_SWRLS_TO_FRIENDS_PER_DAY,
  TOOLS, ToolError, DailyCounter, pathsFor, statusOf, runTool, buildServer, mcpRouter
};
