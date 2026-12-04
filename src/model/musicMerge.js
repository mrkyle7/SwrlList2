import { Details } from './details';
import { Link } from './link';
import { albumSwrlID, podcastSwrlID, albumKey, podcastKey, words } from './musicIdentity';

/**
 * One album or podcast from what Apple Music and Spotify each know of it:
 * the best of both on one Details. Pure; tested in test/musicMerge.test.js.
 *
 * - links: both ("Apple Music" and "Listen on Spotify")
 * - genres: Apple's (an album has none on Spotify's own record), else Spotify's
 * - tracks: Spotify's, with Apple's when Spotify has none; a podcast's latest
 *   episodes: whichever list is the newer
 * - cover: Apple's (600px, fills the poster), else Spotify's, which is then
 *   shown whole as its terms say
 * - title, artist and publisher: Spotify's as it gives them, else Apple's
 * - release date: the more exact one; kind: "EP" and "Compilation" beat "Album"
 * - the rest (label, explicit, overview): the first that has it
 *
 * `details.music.appleId` and `.spotifyId` remember each service's own id, so
 * the swrl page can ask both again (detailGetters/musicGetter.js).
 */

/** The last resort when there is no cover at all. */
const NO_COVER = 'img/NoPoster.jpg';

/** Spotify's artwork lives here; it must be shown whole. */
const SPOTIFY_ART = /scdn\.co|spotifycdn\.com/;

/**
 * @param {any} value
 * @return {any} the value, unless it is empty
 */
function present(value) {
    return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0) ? undefined : value;
}

/**
 * The first of these that is not empty.
 *
 * @param {...any} values
 * @return {any}
 */
function first(...values) {
    return values.map(present).find(value => value !== undefined);
}

/**
 * @param {string | undefined} a
 * @param {string | undefined} b
 * @return {string | undefined} the longer, so the more exact, date
 */
function exactest(a, b) {
    return String(a || '').length >= String(b || '').length ? (a || b) : b;
}

/**
 * @param {string | undefined} a
 * @param {string | undefined} b
 * @return {string | undefined} the kind that says more than "Album"
 */
function kindOf(a, b) {
    return [a, b].find(kind => kind && kind !== 'Album') || a || b;
}

/**
 * Both services' links, each once.
 *
 * @param {Details | undefined} apple
 * @param {Details | undefined} spotify
 * @return {Link[]}
 */
function bothLinks(apple, spotify) {
    const seen = new Set();
    return [...((apple && apple.links) || []), ...((spotify && spotify.links) || [])]
        .filter(link => link && link.url && !seen.has(link.url) && seen.add(link.url));
}

/**
 * The music facts of both, best of each.
 *
 * @param {import('./music').MusicInfo | undefined} a Apple's
 * @param {import('./music').MusicInfo | undefined} s Spotify's
 * @param {boolean} podcast
 * @return {import('./music').MusicInfo}
 */
function mergeMusicInfo(a, s, podcast) {
    a = a || {};
    s = s || {};
    /** @type {any} */
    const music = {};
    const set = (/** @type {string} */ key, /** @type {any} */ value) => { if (present(value) !== undefined) music[key] = value; };
    set('kind', podcast ? 'Podcast' : kindOf(a.kind, s.kind));
    if (podcast) {
        // the newer list of latest episodes
        const newest = (/** @type {import('./music').MusicInfo} */ m) => String((m.episodes && m.episodes[0] && m.episodes[0].date) || m.latest || '');
        const episodes = newest(a) > newest(s) && present(a.episodes) ? a.episodes : first(s.episodes, a.episodes);
        set('episodes', episodes);
        set('latest', [a.latest, s.latest, newest(a), newest(s)].filter(Boolean).sort().pop());
        set('trackCount', Math.max(a.trackCount || 0, s.trackCount || 0) || undefined);
    } else {
        set('released', exactest(a.released, s.released));
        const tracks = first(s.tracks, a.tracks);
        set('tracks', tracks);
        // the list's own length and time when the list is the full one, else what either service counted
        const counted = Math.max(a.trackCount || 0, s.trackCount || 0, (tracks && tracks.length) || 0);
        set('trackCount', counted || undefined);
        set('durationMs', first(s.tracks && s.durationMs, a.tracks && a.durationMs, s.durationMs, a.durationMs));
        set('label', first(a.label, s.label));
    }
    set('explicit', a.explicit || s.explicit || undefined);
    return music;
}

/**
 * One album or podcast from its Apple and Spotify details (either may be
 * missing). Undefined when neither is given.
 *
 * @param {'album' | 'podcast'} kind
 * @param {{apple?: Details, spotify?: Details}} sources
 * @return {Details | undefined}
 */
export function mergeMusic(kind, sources) {
    const apple = sources.apple;
    const spotify = sources.spotify;
    const primary = spotify || apple;
    if (!primary) return undefined;
    const podcast = kind === 'podcast';
    const other = primary === apple ? undefined : apple;
    const image = [apple && apple.imageUrl, spotify && spotify.imageUrl].find(url => url && url !== NO_COVER);
    const merged = new Details(
        String((apple && apple.id) || (spotify && spotify.id)),
        primary.title || (other && other.title),
        image || NO_COVER,
        podcast ? undefined : first(primary.artist, other && other.artist),
        podcast ? first(primary.author, other && other.author) : undefined,
        first(apple && apple.releaseYear, spotify && spotify.releaseYear),
        first(apple && apple.genres, spotify && spotify.genres) || [],
        bothLinks(apple, spotify),
        undefined,
        first(spotify && spotify.overview, apple && apple.overview),
        [], [], undefined, [], [], undefined, undefined, undefined, undefined, [], [], [], [], undefined, undefined, undefined);
    merged.music = mergeMusicInfo(apple && apple.music, spotify && spotify.music, podcast);
    if (apple) merged.music.appleId = String(apple.id);
    if (spotify) merged.music.spotifyId = String(spotify.id);
    return merged;
}

/**
 * The shared swrlID of merged (or single-source) details.
 *
 * @param {'album' | 'podcast'} kind
 * @param {Details} details
 * @return {string} '' when it has no title
 */
export function musicSwrlID(kind, details) {
    return kind === 'album'
        ? albumSwrlID(details.title, details.artist)
        : podcastSwrlID(details.title);
}

/**
 * What makes two results the same album or podcast.
 *
 * @param {'album' | 'podcast'} kind
 * @param {Details} details
 * @return {string}
 */
export function musicKey(kind, details) {
    return kind === 'album' ? albumKey(details.title, details.artist) : podcastKey(details.title);
}

/**
 * @typedef {Object} MergedResult
 * @property {string} key
 * @property {Details} details
 * @property {Details} [apple]
 * @property {Details} [spotify]
 * @property {boolean} [standalone] a podcast that shares its title with another: it keeps its own service's id
 */

/**
 * Whether two podcast titles' publishers could be the same (or one is not known).
 *
 * @param {Details} a
 * @param {Details} b
 * @return {boolean}
 */
function samePublisher(a, b) {
    const x = new Set(words(a.author));
    const y = words(b.author);
    return x.size === 0 || y.length === 0 || y.some(word => x.has(word));
}

/**
 * Two lists of results (Apple's and Spotify's, each in its own order) as one:
 * the same album or podcast in both becomes one merged entry, at the place it
 * first appears when the lists are taken turn and turn about. Items with no
 * title are dropped. A repeat within one service is dropped too, except a
 * podcast whose publisher differs (another podcast with the same title),
 * which is kept on its own.
 *
 * @param {'album' | 'podcast'} kind
 * @param {Details[]} apple
 * @param {Details[]} spotify
 * @return {MergedResult[]}
 */
export function mergeResults(kind, apple, spotify) {
    /** @type {Map<string, {key: string, apple?: Details, spotify?: Details, standalone?: boolean}>} */
    const groups = new Map();
    let alone = 0;
    const take = (/** @type {Details} */ details, /** @type {'apple' | 'spotify'} */ from) => {
        const key = details ? musicKey(kind, details) : '';
        if (!key) return;
        const group = groups.get(key);
        if (!group) {
            groups.set(key, { key, [from]: details });
            return;
        }
        if (!group[from]) {
            const partner = group[from === 'apple' ? 'spotify' : 'apple'];
            if (kind === 'podcast' && partner && !samePublisher(partner, details)) {
                groups.set(`${key}#${alone++}`, { key, [from]: details, standalone: true });
            } else group[from] = details;
        } else if (kind === 'podcast' && !samePublisher(group[from], details)) {
            groups.set(`${key}#${alone++}`, { key, [from]: details, standalone: true });
        }
    };
    const length = Math.max(apple.length, spotify.length);
    for (let i = 0; i < length; i++) {
        if (i < apple.length) take(apple[i], 'apple');
        if (i < spotify.length) take(spotify[i], 'spotify');
    }
    return [...groups.values()].map(group => ({
        ...group,
        details: /** @type {Details} */ (mergeMusic(kind, group))
    }));
}

/**
 * Whether a swrl shows Spotify's data (so it needs Spotify's credit): its
 * record has a Spotify id or link, or it is an older Spotify-only swrl.
 *
 * @param {{swrlID?: string, details?: any}} swrl
 * @return {boolean}
 */
export function hasSpotifyData(swrl) {
    const id = (swrl && swrl.swrlID) || '';
    if (id.startsWith('SPOTIFYALBUM_') || id.startsWith('SPOTIFYSHOW_')) return true;
    const details = swrl && swrl.details;
    if (!details) return false;
    return Boolean((details.music && details.music.spotifyId)
        || (details.links || []).some(link => /^https:\/\/open\.spotify\.com\//.test(link.url)));
}

/**
 * Whether a swrl's cover is Spotify's, which its terms say is shown whole.
 *
 * @param {{details?: {imageUrl?: string}}} swrl
 * @return {boolean}
 */
export function hasSpotifyArtwork(swrl) {
    return Boolean(swrl && swrl.details && SPOTIFY_ART.test(swrl.details.imageUrl || ''));
}
