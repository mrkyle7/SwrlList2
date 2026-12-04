/**
 * What an album or podcast has that nothing else does (Listen, from Apple
 * Music or Spotify): its release date, what kind it is, how many tracks and
 * how long, its label, whether it is explicit, and the tracks (or the latest
 * episodes). Kept on Details as `music`; the track and episode lists are shown
 * live on the swrl page and not saved with the shared swrl (Details.toJSON
 * leaves them out). Pure; tested in test/music.test.js.
 */

/**
 * @typedef {Object} Track
 * @property {number} [n] its number on the disc
 * @property {number} [disc]
 * @property {string} name
 * @property {number} [ms]
 * @property {boolean} [explicit]
 */

/**
 * @typedef {Object} Episode
 * @property {string} name
 * @property {string} [date] YYYY-MM-DD
 * @property {number} [ms]
 * @property {boolean} [explicit]
 */

/**
 * @typedef {Object} MusicInfo
 * @property {string} [kind] "Album", "Single", "EP", "Compilation", "Podcast"
 * @property {string} [released] "2022-07-01", "2022-07" or "2022" (as precise as the source knows)
 * @property {number} [trackCount] tracks, or a podcast's episodes
 * @property {number} [durationMs] all the tracks together
 * @property {string} [label] the label or copyright line ("℗ 2022 Cave & Canary Goods")
 * @property {boolean} [explicit]
 * @property {string} [latest] a podcast's newest episode, YYYY-MM-DD
 * @property {Track[]} [tracks] page only, never saved
 * @property {Episode[]} [episodes] page only, never saved
 * @property {string} [appleId] Apple Music's id for it (Listen merges both services)
 * @property {string} [spotifyId] Spotify's id for it
 */

/** At most this many tracks and episodes are kept for the page. */
export const MAX_TRACKS = 60;
export const MAX_EPISODES = 10;

/**
 * "2022-07-01T07:00:00Z" → "2022-07-01"; "2022-07" and "2022" stay as they are.
 *
 * @param {any} value
 * @return {string | undefined}
 */
export function releaseDay(value) {
    const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(String(value || ''));
    if (!match) return undefined;
    return [match[1], match[2], match[3]].filter(Boolean).join('-');
}

/**
 * "1 July 2022", "July 2022" or "2022".
 *
 * @param {string | undefined} day
 * @return {string}
 */
export function releaseText(day) {
    const parts = String(day || '').split('-');
    if (!parts[0]) return '';
    if (parts.length === 1) return parts[0];
    const date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2] || 1), 12));
    return date.toLocaleDateString('en-GB', parts.length === 2
        ? { month: 'long', year: 'numeric', timeZone: 'UTC' }
        : { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * A track's length: "4:35", "1:02:03".
 *
 * @param {number | undefined} ms
 * @return {string}
 */
export function trackTime(ms) {
    if (typeof ms !== 'number' || !(ms > 0)) return '';
    const total = Math.round(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * The length of a whole album or episode in words: "41 min", "1 hr 12 min".
 *
 * @param {number | undefined} ms
 * @return {string}
 */
export function totalTime(ms) {
    if (typeof ms !== 'number' || !(ms > 0)) return '';
    const minutes = Math.round(ms / 60000);
    if (minutes < 60) return `${Math.max(1, minutes)} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

/**
 * What kind of release it is, from Apple's collection or Spotify's album_type.
 *
 * @param {{name?: string, appleType?: string, spotifyType?: string}} source
 * @return {string}
 */
export function albumKind(source) {
    if (source.spotifyType === 'single') return 'Single';
    if (source.spotifyType === 'compilation' || source.appleType === 'Compilation') return 'Compilation';
    const suffix = /\s-\s(Single|EP)$/.exec(String(source.name || ''));
    return suffix ? suffix[1] : 'Album';
}

/**
 * @param {Track[]} tracks
 * @return {number | undefined}
 */
function sumMs(tracks) {
    const total = tracks.reduce((sum, track) => sum + (typeof track.ms === 'number' ? track.ms : 0), 0);
    return total > 0 ? total : undefined;
}

/**
 * The same object without its empty fields (Firestore refuses undefined).
 *
 * @template T
 * @param {T} music
 * @return {T}
 */
function tidy(music) {
    /** @type {any} */
    const out = {};
    Object.keys(music).forEach(key => {
        const value = music[key];
        if (value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)) out[key] = value;
    });
    return out;
}

/**
 * An album from Apple: its lookup's collection and tracks (entity=song), or a
 * search result with no tracks.
 *
 * @param {any} collection
 * @param {any[]} [tracks]
 * @return {MusicInfo}
 */
export function appleAlbumMusic(collection, tracks = []) {
    const list = (tracks || [])
        .filter(t => t && (t.wrapperType === 'track' || t.kind === 'song') && t.trackName)
        .map(t => tidy({ n: t.trackNumber, disc: t.discCount > 1 ? t.discNumber : undefined, name: t.trackName, ms: t.trackTimeMillis, explicit: t.trackExplicitness === 'explicit' || undefined }))
        .sort((a, b) => ((a.disc || 1) - (b.disc || 1)) || ((a.n || 0) - (b.n || 0)))
        .slice(0, MAX_TRACKS);
    return tidy({
        kind: albumKind({ name: collection.collectionName, appleType: collection.collectionType }),
        released: releaseDay(collection.releaseDate),
        trackCount: typeof collection.trackCount === 'number' ? collection.trackCount : (list.length || undefined),
        durationMs: sumMs(list),
        label: typeof collection.copyright === 'string' ? collection.copyright.trim() : undefined,
        explicit: collection.collectionExplicitness === 'explicit' || undefined,
        tracks: list
    });
}

/**
 * A podcast from Apple: its lookup (entity=podcast), and its latest episodes
 * (entity=podcastEpisode) when asked for.
 *
 * @param {any} podcast
 * @param {any[]} [episodes]
 * @return {MusicInfo}
 */
export function applePodcastMusic(podcast, episodes = []) {
    const list = (episodes || [])
        .filter(e => e && e.wrapperType === 'podcastEpisode' && e.trackName)
        .map(e => tidy({ name: e.trackName, date: releaseDay(e.releaseDate), ms: Number(e.trackTimeMillis) || undefined }))
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
        .slice(0, MAX_EPISODES);
    return tidy({
        kind: 'Podcast',
        trackCount: typeof podcast.trackCount === 'number' ? podcast.trackCount : undefined,
        latest: releaseDay(podcast.releaseDate) || (list[0] && list[0].date),
        explicit: podcast.contentAdvisoryRating === 'Explicit' || podcast.collectionExplicitness === 'explicit' || undefined,
        episodes: list
    });
}

/**
 * An album from Spotify, as server.js trims it (serverlib/spotify.js).
 *
 * @param {any} album
 * @return {MusicInfo}
 */
export function spotifyAlbumMusic(album) {
    const list = (Array.isArray(album.trackList) ? album.trackList : [])
        .filter(t => t && t.name)
        .map(t => tidy({ n: t.n, disc: album.discs > 1 ? t.disc : undefined, name: t.name, ms: t.ms, explicit: t.explicit || undefined }))
        .slice(0, MAX_TRACKS);
    return tidy({
        kind: albumKind({ name: album.name, spotifyType: album.kind }),
        released: album.released,
        trackCount: typeof album.tracks === 'number' ? album.tracks : (list.length || undefined),
        durationMs: sumMs(list),
        label: album.label,
        explicit: list.some(t => t.explicit) || undefined,
        tracks: list
    });
}

/**
 * A podcast (Spotify "show"), as server.js trims it.
 *
 * @param {any} show
 * @return {MusicInfo}
 */
export function spotifyShowMusic(show) {
    const list = (Array.isArray(show.episodeList) ? show.episodeList : [])
        .filter(e => e && e.name)
        .map(e => tidy({ name: e.name, date: e.date, ms: e.ms }))
        .slice(0, MAX_EPISODES);
    return tidy({
        kind: 'Podcast',
        trackCount: typeof show.episodes === 'number' ? show.episodes : undefined,
        latest: list[0] && list[0].date,
        explicit: show.explicit || undefined,
        episodes: list
    });
}

/**
 * The facts on the swrl page.
 *
 * @param {MusicInfo} music
 * @return {{label: string, value: string}[]}
 */
export function musicFacts(music) {
    /** @type {{label: string, value: string}[]} */
    const facts = [];
    const add = (/** @type {string} */ label, /** @type {string | undefined} */ value) => { if (value) facts.push({ label, value }); };
    if (music.kind === 'Podcast') {
        add('Episodes', typeof music.trackCount === 'number' ? music.trackCount.toLocaleString('en-GB') : undefined);
        add('Latest episode', releaseText(music.latest));
    } else {
        add('Released', releaseText(music.released));
        const count = typeof music.trackCount === 'number' ? (music.trackCount === 1 ? '1 track' : `${music.trackCount} tracks`) : '';
        add('Tracks', [count, totalTime(music.durationMs)].filter(Boolean).join(' · '));
        add('Label', music.label);
    }
    if (music.explicit) add('Content', 'Explicit');
    return facts;
}

/**
 * The tracks grouped by disc, for an album on more than one ("Disc 1", ...).
 *
 * @param {Track[]} tracks
 * @return {{disc: number | undefined, tracks: Track[]}[]}
 */
export function tracksByDisc(tracks) {
    /** @type {{disc: number | undefined, tracks: Track[]}[]} */
    const groups = [];
    (tracks || []).forEach(track => {
        const disc = track.disc;
        const last = groups[groups.length - 1];
        if (last && last.disc === disc) last.tracks.push(track);
        else groups.push({ disc, tracks: [track] });
    });
    return groups;
}
