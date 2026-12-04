// The planning half of scripts/migrate-music-ids.js: pure, no Firestore, tested
// in test/musicMigration.test.js.
//
// Albums and podcasts used to be saved under their service's own id
// (ITUNESALBUM_<id>, ITUNESPODCAST_<id>, SPOTIFYALBUM_<id>, SPOTIFYSHOW_<id>).
// Listen now joins Apple Music and Spotify, and a swrl's id comes from its
// title and artist (src/model/musicIdentity.js). This works out which old swrls
// become which new one, and what each user's merged entry looks like.

/** The ids from before the services were joined, with what each says. */
const LEGACY = [
    { prefix: 'ITUNESALBUM_', kind: 'album', service: 'apple' },
    { prefix: 'SPOTIFYALBUM_', kind: 'album', service: 'spotify' },
    { prefix: 'ITUNESPODCAST_', kind: 'podcast', service: 'apple' },
    { prefix: 'SPOTIFYSHOW_', kind: 'podcast', service: 'spotify' }
];

const UNIFIED_PREFIXES = ['MUSICALBUM_', 'MUSICPODCAST_'];

/** From most private to least. */
const VISIBILITY_ORDER = ['private', 'friends', 'public'];

/**
 * What an old id says: album or podcast, which service, and that service's own id.
 *
 * @param {string} swrlID
 * @return {{kind: 'album' | 'podcast', service: 'apple' | 'spotify', serviceId: string} | undefined}
 */
function legacyOf(swrlID) {
    const found = LEGACY.find(l => String(swrlID).startsWith(l.prefix));
    return found ? { kind: /** @type {'album' | 'podcast'} */ (found.kind), service: /** @type {'apple' | 'spotify'} */ (found.service), serviceId: String(swrlID).slice(found.prefix.length) } : undefined;
}

/**
 * Whether an id is one of the new shared ones.
 *
 * @param {string} swrlID
 * @return {boolean}
 */
function isUnified(swrlID) {
    return UNIFIED_PREFIXES.some(prefix => String(swrlID).startsWith(prefix));
}

/**
 * Milliseconds of a Firestore Timestamp, a Date or a number; undefined for none.
 *
 * @param {any} value
 * @return {number | undefined}
 */
function millis(value) {
    if (value === undefined || value === null) return undefined;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (value instanceof Date) return value.getTime();
    return typeof value === 'number' ? value : undefined;
}

/**
 * @template T
 * @param {T[]} values
 * @return {T[]} each once, in order
 */
function unique(values) {
    return [...new Set(values)];
}

/**
 * The earliest and latest of some timestamps (as stored, so they stay timestamps).
 *
 * @param {any[]} values
 * @param {'earliest' | 'latest'} which
 * @return {any}
 */
function pickTime(values, which) {
    const have = values.filter(v => millis(v) !== undefined);
    if (have.length === 0) return undefined;
    return have.reduce((a, b) => (which === 'earliest' ? millis(b) < millis(a) : millis(b) > millis(a)) ? b : a);
}

/**
 * The first of these that is not empty.
 *
 * @param {...any} values
 * @return {any}
 */
function firstOf(...values) {
    return values.find(v => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0));
}

/**
 * Whether two podcasts could have the same publisher (or one is not known).
 *
 * @param {any} a details
 * @param {any} b details
 * @param {(text: any) => string[]} words
 * @return {boolean}
 */
function samePublisher(a, b, words) {
    const x = new Set(words(a && a.author));
    const y = words(b && b.author);
    return x.size === 0 || y.length === 0 || y.some(word => x.has(word));
}

/**
 * The details of the new swrl: what is already saved under the new id if
 * anything, else the Apple one (its genres and cover are the better ones),
 * with every link, both services' ids and any gap filled from the others.
 * The page asks both services again the first time it opens and refreshes
 * the rest.
 *
 * @param {{service: 'apple' | 'spotify', serviceId: string, details: any}[]} members the old swrls, Apple first
 * @param {any} [existing] the swrl doc already under the new id
 * @return {any}
 */
function mergeDetails(members, existing) {
    const apple = members.find(m => m.service === 'apple');
    const spotify = members.find(m => m.service === 'spotify');
    const sources = [existing && existing.details, ...members.map(m => m.details)].filter(Boolean);
    const base = sources[0] || {};
    /** @type {any} */
    const details = { ...base };
    sources.slice(1).forEach(other => {
        Object.keys(other).forEach(key => {
            if (key === 'links' || key === 'music') return;
            if (firstOf(details[key]) === undefined && firstOf(other[key]) !== undefined) details[key] = other[key];
        });
    });
    // the Apple cover fills the poster; Spotify's is only used when it is all there is
    const appleImage = apple && apple.details && apple.details.imageUrl;
    if (!existing && appleImage && appleImage !== 'img/NoPoster.jpg') details.imageUrl = appleImage;
    const seen = new Set();
    details.links = sources.flatMap(s => s.links || []).filter(link => link && link.url && !seen.has(link.url) && seen.add(link.url));
    const music = {};
    [spotify && spotify.details && spotify.details.music, apple && apple.details && apple.details.music, existing && existing.details && existing.details.music]
        .filter(Boolean).forEach(m => Object.assign(music, m));
    if (apple) music.appleId = (existing && existing.details && existing.details.music && existing.details.music.appleId) || apple.serviceId;
    if (spotify) music.spotifyId = (existing && existing.details && existing.details.music && existing.details.music.spotifyId) || spotify.serviceId;
    delete music.tracks;
    delete music.episodes;
    if (Object.keys(music).length > 0) details.music = music;
    // the details id is Apple's when there is one, as the search makes it
    details.id = String((music.appleId) || (existing && existing.details && existing.details.id) || base.id || (spotify && spotify.serviceId));
    return details;
}

/**
 * One user's entry for the new swrl from their entries for the old ones (and
 * the entry already there, if any). Never loses anything:
 * - on a list if any of them was (flags are ORed over the ones not removed);
 *   only if every one was removed is the merged one removed
 * - the most private visibility of them all, an override if any was
 * - added the earliest, updated the latest, my genres together
 *
 * @param {{uid: string, newID: string, type: any, category: any, details: any, sources: any[]}} input sources are entry data
 * @return {any} the entry data to write
 */
function mergeEntries(input) {
    const { uid, newID, type, category, details, sources } = input;
    const active = sources.filter(s => s.deleted !== true);
    const counted = active.length > 0 ? active : sources;
    const flag = (/** @type {string} */ name) => counted.some(s => s[name] === true);
    const visibilities = sources.map(s => s.visibility).filter(v => VISIBILITY_ORDER.includes(v));
    const visibility = visibilities.length > 0
        ? VISIBILITY_ORDER[Math.min(...visibilities.map(v => VISIBILITY_ORDER.indexOf(v)))]
        : 'friends';
    /** @type {any} */
    const entry = {
        swrlID: newID,
        uid,
        type,
        category,
        details,
        later: flag('later'),
        inProgress: flag('inProgress') && flag('later') && !flag('done'),
        done: flag('done'),
        loved: flag('loved'),
        deleted: active.length === 0,
        visibility,
        visibilityOverride: sources.some(s => s.visibilityOverride === true)
    };
    const added = pickTime(sources.map(s => s.added), 'earliest');
    const updated = pickTime(sources.map(s => s.updated), 'latest');
    if (added !== undefined) entry.added = added;
    if (updated !== undefined) entry.updated = updated;
    const genresAdded = unique(sources.flatMap(s => Array.isArray(s.genresAdded) ? s.genresAdded : []));
    const genresRemoved = unique(sources.flatMap(s => Array.isArray(s.genresRemoved) ? s.genresRemoved : []));
    if (genresAdded.length > 0) entry.genresAdded = genresAdded;
    if (genresRemoved.length > 0) entry.genresRemoved = genresRemoved;
    return entry;
}

/**
 * Works out which old swrls become which new one.
 *
 * @param {Object} input
 * @param {{id: string, data: any}[]} input.swrls every swrls doc
 * @param {{uid: string, id: string, data: any}[]} input.entries every list entry
 * @param {{albumSwrlID: (title: any, artist: any) => string, podcastSwrlID: (title: any) => string, words: (text: any) => string[]}} input.identity src/model/musicIdentity.js
 * @return {{groups: Group[], skipped: {id: string, reason: string}[]}}
 *
 * @typedef {Object} Group
 * @property {string} newID
 * @property {'album' | 'podcast'} kind
 * @property {{id: string, service: 'apple' | 'spotify', serviceId: string, details: any, fromEntry?: boolean}[]} members the old swrls (Apple first)
 * @property {any} existing the swrl doc already under the new id, if any
 * @property {any} type
 * @property {any} category
 * @property {any} details the details to write on the new swrl
 */
function planGroups(input) {
    const { swrls, entries, identity } = input;
    /** @type {{id: string, service: 'apple' | 'spotify', serviceId: string, kind: 'album' | 'podcast', details: any, data: any, fromEntry?: boolean}[]} */
    const candidates = [];
    /** @type {{id: string, reason: string}[]} */
    const skipped = [];
    const swrlIds = new Set(swrls.map(s => s.id));
    swrls.forEach(s => {
        const legacy = legacyOf(s.id);
        if (legacy) candidates.push({ id: s.id, ...legacy, details: s.data.details || {}, data: s.data });
    });
    // an entry whose shared swrl doc is gone still names the album: its own copy of the details will do
    entries.forEach(e => {
        const legacy = legacyOf(e.id);
        if (legacy && !swrlIds.has(e.id) && !candidates.some(c => c.id === e.id)) {
            candidates.push({ id: e.id, ...legacy, details: (e.data && e.data.details) || {}, data: e.data, fromEntry: true });
        }
    });
    /** How many people have it, as the swrl doc counts them (an entry-only one has no count). */
    const saved = (/** @type {{data: any}} */ c) => ((c.data && c.data.laterCount) || 0) + ((c.data && c.data.doneCount) || 0);
    const existingById = new Map(swrls.filter(s => isUnified(s.id)).map(s => [s.id, s.data]));
    /** @type {Map<string, typeof candidates>} */
    const byNew = new Map();
    candidates
        // Apple first; the most saved first (it wins a title two podcasts share), then by id
        .sort((a, b) => (a.service !== b.service ? (a.service === 'apple' ? -1 : 1)
            : (saved(b) - saved(a)) || a.id.localeCompare(b.id, 'en', { numeric: true })))
        .forEach(c => {
            const details = c.details;
            const newID = c.kind === 'album'
                ? identity.albumSwrlID(details.title, details.artist)
                : identity.podcastSwrlID(details.title);
            if (!newID) {
                skipped.push({ id: c.id, reason: 'no title, so no shared id' });
                return;
            }
            if (!byNew.has(newID)) byNew.set(newID, []);
            byNew.get(newID).push(c);
        });
    /** @type {Group[]} */
    const groups = [];
    byNew.forEach((all, newID) => {
        let members = all;
        if (all[0].kind === 'podcast') {
            // two podcasts with one title and different publishers are not the same podcast:
            // the first (Apple's first) group migrates, the rest keep their old ids, as the search does
            const first = all[0];
            members = all.filter(c => samePublisher(first.details, c.details, identity.words));
            all.filter(c => !members.includes(c)).forEach(c =>
                skipped.push({ id: c.id, reason: `another podcast called "${c.details.title}" (a different publisher) already takes the shared id` }));
        }
        // one service's id twice (a duplicate on the same service): keep both, they merge
        const existing = existingById.get(newID);
        const sorted = members.map(c => ({ id: c.id, service: c.service, serviceId: c.serviceId, details: c.details, fromEntry: c.fromEntry }));
        groups.push({
            newID,
            kind: members[0].kind,
            members: sorted,
            existing,
            type: firstOf(existing && existing.type, members[0].data && members[0].data.type),
            category: firstOf(existing && existing.category, members[0].data && members[0].data.category),
            details: mergeDetails(sorted, existing)
        });
    });
    return { groups, skipped };
}

module.exports = { legacyOf, isUnified, mergeDetails, mergeEntries, planGroups, millis, LEGACY, UNIFIED_PREFIXES };
