import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '../src/constants/Category'; // loads first, as in the app (Category and the searches import each other)
import { ListenSearch, useOwnedEntries, SPOTIFY_GRACE_MS, musicSwrl } from '../src/search/listenSearch';
import { MusicDetailGetter, knownIds } from '../src/detailGetters/musicGetter';
import { DetailGetter } from '../src/detailGetters/detailGetter';
import { appleAlbumDetails } from '../src/model/appleMusic';
import { spotifyAlbumDetails } from '../src/model/spotifyMusic';
import { albumSwrlID } from '../src/model/musicIdentity';
import { Details } from '../src/model/details';

const SID = '4aawyAB9vmqN3uQ7FjRGTy';
const SID2 = '5aawyAB9vmqN3uQ7FjRGTy';

/** Details with only the fields a test cares about. */
const blank = (id, title, fields = {}) => Object.assign(
    new Details(id, title, undefined, undefined, undefined, undefined, [], [], undefined, undefined, [], [], undefined, [], [], undefined, undefined, undefined, undefined, [], [], [], [], undefined, undefined, undefined),
    fields);

const apple = {
    album: [
        { collectionId: 1, collectionName: 'Antimai', artistName: 'The Dear Hunter', primaryGenreName: 'Alternative', artworkUrl100: 'https://x/100x100.jpg' },
        { collectionId: 2, collectionName: 'Act IV', artistName: 'The Dear Hunter' }
    ],
    podcast: [{ collectionId: 9, trackName: 'Making Sense', artistName: 'Sam Harris' }]
};
const spotify = {
    album: { items: [{ id: SID, name: 'Antimai', artists: ['The Dear Hunter'], image: 'https://i.scdn.co/i' }, { id: SID2, name: 'Act V', artists: ['The Dear Hunter'] }] },
    show: { items: [{ id: SID, name: 'Making Sense' }] }
};

/** A fetch that answers like our server, unless told a route fails. */
function fakeFetch(fail = {}) {
    return vi.fn(async (url) => {
        const u = String(url);
        const reply = body => ({ ok: true, status: 200, json: async () => body });
        if (u.includes('/spotify/search')) {
            if (fail.spotify) return { ok: false, status: 503, json: async () => ({ reason: 'unavailable' }) };
            return reply(u.includes('type=show') ? spotify.show : spotify.album);
        }
        if (u.includes('entity=album')) {
            if (fail.appleAlbums) return { ok: false, status: 500, json: async () => ({}) };
            return reply({ results: apple.album });
        }
        if (u.includes('entity=song')) return reply({ results: [] });
        if (u.includes('entity=podcast')) {
            if (fail.applePodcasts) return { ok: false, status: 500, json: async () => ({}) };
            return reply({ results: apple.podcast });
        }
        throw new Error('unexpected ' + u);
    });
}

describe('the Listen search', () => {
    beforeEach(() => { useOwnedEntries(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => {}); });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    const run = (query = 'dear hunter') => new ListenSearch().run(query, new AbortController().signal, 1);

    it('is one list: the album on both services is one result with the shared id and both links', async () => {
        vi.stubGlobal('fetch', fakeFetch());
        const { results, failed } = await run();
        const titles = results.map(r => r.details.title);
        expect(titles.filter(t => t === 'Antimai')).toHaveLength(1);
        const antimai = results.find(r => r.details.title === 'Antimai');
        expect(antimai.swrlID).toBe(albumSwrlID('Antimai', 'The Dear Hunter'));
        expect(antimai.details.links.map(l => l.name)).toEqual(['Apple Music', 'Listen on Spotify']);
        expect(antimai.details.genres).toEqual(['Alternative']);
        expect(antimai.details.music.appleId).toBe('1');
        expect(antimai.details.music.spotifyId).toBe(SID);
        expect(failed).toEqual([]);
    });

    it('has no two results with the same swrlID', async () => {
        vi.stubGlobal('fetch', fakeFetch());
        const { results } = await run();
        const ids = results.map(r => r.swrlID);
        expect(new Set(ids).size).toBe(ids.length);
        expect(results.map(r => r.details.title).sort()).toEqual(['Act IV', 'Act V', 'Antimai', 'Making Sense']);
    });

    it('still has everything from Apple Music when Spotify is down, with the same ids', async () => {
        vi.stubGlobal('fetch', fakeFetch());
        const both = (await run()).results.find(r => r.details.title === 'Antimai').swrlID;
        vi.stubGlobal('fetch', fakeFetch({ spotify: true }));
        const { results, failed } = await run();
        expect(results.map(r => r.details.title).sort()).toEqual(['Act IV', 'Antimai', 'Making Sense']);
        expect(results.find(r => r.details.title === 'Antimai').swrlID).toBe(both);
        expect(failed).toEqual([]); // Spotify being away is not worth a warning
    });

    it('still has Spotify\'s when Apple Music is down, and says what both lacked', async () => {
        vi.stubGlobal('fetch', fakeFetch({ appleAlbums: true }));
        const { results, failed } = await run();
        expect(results.map(r => r.details.title).sort()).toEqual(['Act V', 'Antimai', 'Making Sense']);
        expect(failed).toEqual([]);
        vi.stubGlobal('fetch', fakeFetch({ appleAlbums: true, spotify: true }));
        const none = await run();
        expect(none.failed).toEqual(['albums']);
        expect(none.results.map(r => r.details.title)).toEqual(['Making Sense']);
    });

    it('does not ask Spotify for fewer than three letters', async () => {
        const fetcher = fakeFetch();
        vi.stubGlobal('fetch', fetcher);
        const { results, failed } = await run('de');
        expect(fetcher.mock.calls.some(([url]) => String(url).includes('/spotify/'))).toBe(false);
        expect(results.length).toBeGreaterThan(0);
        expect(failed).toEqual([]);
    });

    it('does not wait for a slow Spotify', async () => {
        vi.useFakeTimers();
        try {
            const base = fakeFetch();
            vi.stubGlobal('fetch', vi.fn((url, init) => String(url).includes('/spotify/') ? new Promise(() => {}) : base(url)));
            const pending = run();
            await vi.advanceTimersByTimeAsync(SPOTIFY_GRACE_MS + 50);
            const { results } = await pending;
            expect(results.map(r => r.details.title)).toContain('Antimai');
        } finally {
            vi.useRealTimers();
        }
    });

    it('gives a result the id I already saved it under, so it is never added twice', async () => {
        vi.stubGlobal('fetch', fakeFetch());
        useOwnedEntries(id => id === 'SPOTIFYALBUM_' + SID ? {} : undefined);
        const { results } = await run();
        expect(results.find(r => r.details.title === 'Antimai').swrlID).toBe('SPOTIFYALBUM_' + SID);
        expect(results.find(r => r.details.title === 'Act IV').swrlID).toBe(albumSwrlID('Act IV', 'The Dear Hunter'));
    });

    it('gives a swrl from details the same way (a shared link)', () => {
        const details = spotifyAlbumDetails({ id: SID, name: 'Antimai', artists: ['The Dear Hunter'] });
        details.music.spotifyId = SID;
        expect(musicSwrl('album', details).swrlID).toBe(albumSwrlID('Antimai', 'The Dear Hunter'));
        useOwnedEntries(id => id === 'SPOTIFYALBUM_' + SID ? {} : undefined);
        expect(musicSwrl('album', details).swrlID).toBe('SPOTIFYALBUM_' + SID);
    });
});

/** A getter that answers with fixed details, or fails. */
class Fixed extends DetailGetter {
    constructor(details) { super(); this.details = details; this.asked = []; }
    async get(id) {
        this.asked.push(id);
        if (!this.details) throw new Error('down');
        return { id: 0, details: this.details };
    }
}

describe('the album page\'s getter', () => {
    beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    const appleFull = () => appleAlbumDetails(apple.album[0]);
    const spotifyFull = () => {
        const d = spotifyAlbumDetails({ id: SID, name: 'Antimai', artists: ['The Dear Hunter'], trackList: [{ n: 1, name: 'First' }] });
        return d;
    };

    it('picks each service\'s id from the saved details, or by the id\'s shape for an older swrl', () => {
        const saved = blank('1', 't');
        saved.music = { appleId: '1', spotifyId: SID };
        expect(knownIds('1', saved)).toEqual({ apple: '1', spotify: SID });
        expect(knownIds('1621578284', undefined)).toEqual({ apple: '1621578284', spotify: undefined });
        expect(knownIds(SID, undefined)).toEqual({ apple: undefined, spotify: SID });
    });

    it('asks both when both are known, and merges: Spotify\'s tracks, Apple\'s genres', async () => {
        const a = new Fixed(appleFull());
        const s = new Fixed(spotifyFull());
        const saved = blank('1', 'Antimai');
        saved.music = { appleId: '1', spotifyId: SID };
        const { details } = await new MusicDetailGetter('album', a, s).get('1', undefined, 7, saved);
        expect(a.asked).toEqual(['1']);
        expect(s.asked).toEqual([SID]);
        expect(details.music.tracks.map(t => t.name)).toEqual(['First']);
        expect(details.genres).toEqual(['Alternative']);
        expect(details.links.map(l => l.name)).toEqual(['Apple Music', 'Listen on Spotify']);
    });

    it('finds the other service by title and artist when only one is known (an older swrl)', async () => {
        const fetcher = fakeFetch();
        vi.stubGlobal('fetch', fetcher);
        const a = new Fixed(appleFull());
        const s = new Fixed(spotifyFull());
        const { details } = await new MusicDetailGetter('album', a, s).get('1', undefined, 7);
        expect(s.asked).toEqual([SID]); // found by search, then asked for in full
        expect(details.music.spotifyId).toBe(SID);
        expect(details.music.appleId).toBe('1');
        const searched = fetcher.mock.calls.map(([url]) => decodeURIComponent(String(url)));
        expect(searched.some(u => u.includes('/spotify/search?q=Antimai The Dear Hunter&type=album'))).toBe(true);
    });

    it('finds the Apple album for a Spotify one', async () => {
        vi.stubGlobal('fetch', fakeFetch());
        const a = new Fixed(appleFull());
        const s = new Fixed(spotifyFull());
        const { details } = await new MusicDetailGetter('album', a, s).get(SID, undefined, 7);
        expect(a.asked).toEqual(['1']);
        expect(details.genres).toEqual(['Alternative']);
    });

    it('shows what it has when the other service cannot be found', async () => {
        vi.stubGlobal('fetch', fakeFetch({ spotify: true }));
        const a = new Fixed(appleFull());
        const s = new Fixed(spotifyFull());
        const { details } = await new MusicDetailGetter('album', a, s).get('1', undefined, 7);
        expect(s.asked).toEqual([]);
        expect(details.links.map(l => l.name)).toEqual(['Apple Music']);
    });

    it('does not mistake a different album for the twin', async () => {
        vi.stubGlobal('fetch', fakeFetch());
        const a = new Fixed(appleAlbumDetails(apple.album[1])); // Act IV: Spotify's search has only Act V
        const s = new Fixed(spotifyFull());
        const { details } = await new MusicDetailGetter('album', a, s).get('2', undefined, 7);
        expect(s.asked).toEqual([]);
        expect(details.music.spotifyId).toBeUndefined();
    });

    it('keeps the saved link and id of a service that does not answer this time', async () => {
        const a = new Fixed(appleFull());
        const s = new Fixed(undefined); // Spotify down
        const saved = blank('1', 'Antimai', { links: [{ name: 'Listen on Spotify', url: 'https://open.spotify.com/album/' + SID }] });
        saved.music = { appleId: '1', spotifyId: SID };
        const { details } = await new MusicDetailGetter('album', a, s).get('1', undefined, 7, saved);
        expect(details.links.map(l => l.name)).toEqual(['Apple Music', 'Listen on Spotify']);
        expect(details.music.spotifyId).toBe(SID);
    });

    it('fails when neither service has it', async () => {
        const saved = blank('1', 'Antimai');
        saved.music = { appleId: '1', spotifyId: SID };
        await expect(new MusicDetailGetter('album', new Fixed(undefined), new Fixed(undefined)).get('1', undefined, 7, saved)).rejects.toThrow('down');
    });
});
