// @ts-nocheck server code (CommonJS) and fakes
import { describe, it, expect } from 'vitest';
import sp from '../serverlib/spotify.js';

const { cleanId, searchPath, slimAlbum, slimShow, searchAnswer, bestImage, yearOf, TokenCache, Cooldown, SEARCH_LIMIT } = sp;

// shapes as Spotify documents them (search results for type=album and type=show)
const ALBUM_ID = '4aawyAB9vmqN3uQ7FjRGTy';
const album = {
    id: ALBUM_ID, name: 'Antimai', album_type: 'album', total_tracks: 8, release_date: '2022-07-01',
    artists: [{ id: '1Ca9m0vBnBdcJeN0aNZWTY', name: 'The Dear Hunter' }],
    images: [{ url: 'https://i.scdn.co/image/300', width: 300, height: 300 }, { url: 'https://i.scdn.co/image/640', width: 640, height: 640 }, { url: 'https://i.scdn.co/image/64', width: 64, height: 64 }],
    external_urls: { spotify: `https://open.spotify.com/album/${ALBUM_ID}` }
};
const show = {
    id: '5CfCWKI5pZ28U0uOzXkDHe', name: 'Making Sense', description: 'Conversations about the most important topics.',
    images: [{ url: 'https://i.scdn.co/image/show640', width: 640, height: 640 }], total_episodes: 400,
    external_urls: { spotify: 'https://open.spotify.com/show/5CfCWKI5pZ28U0uOzXkDHe' }
};

describe('Spotify requests for Listen', () => {
    it('accepts only 22-character ids', () => {
        expect(cleanId(ALBUM_ID)).toBe(ALBUM_ID);
        expect(cleanId(' ' + ALBUM_ID + ' ')).toBe(ALBUM_ID);
        expect(cleanId('1621578284')).toBeUndefined();
        expect(cleanId(ALBUM_ID + '/../x')).toBeUndefined();
        expect(cleanId(undefined)).toBeUndefined();
    });

    it('builds a search for albums or shows, 10 at most, in the UK', () => {
        const path = searchPath({ q: 'antimai', type: 'album' });
        expect(path).toBe('/v1/search?q=antimai&type=album&limit=10&market=GB');
        expect(SEARCH_LIMIT).toBe(10);
        expect(searchPath({ q: 'making sense', type: 'show' })).toContain('type=show');
        expect(searchPath({ q: 'a&b=c', type: 'album' })).toContain('q=a%26b%3Dc');
    });

    it('refuses what it should not send', () => {
        expect(searchPath({ q: 'a', type: 'album' })).toBeUndefined();
        expect(searchPath({ q: 'x'.repeat(101), type: 'album' })).toBeUndefined();
        expect(searchPath({ q: 'antimai', type: 'track' })).toBeUndefined();
        expect(searchPath({ q: 'antimai', type: undefined })).toBeUndefined();
    });

    it('takes the biggest picture and the year', () => {
        expect(bestImage(album.images)).toBe('https://i.scdn.co/image/640');
        expect(bestImage([{ url: 'http://insecure/x', width: 999 }])).toBeUndefined();
        expect(bestImage(undefined)).toBeUndefined();
        expect(yearOf('2022-07-01')).toBe('2022');
        expect(yearOf('1999')).toBe('1999');
        expect(yearOf(undefined)).toBeUndefined();
    });

    it('trims an album to what the app shows', () => {
        expect(slimAlbum(album)).toEqual({
            id: ALBUM_ID, name: 'Antimai', artists: ['The Dear Hunter'], image: 'https://i.scdn.co/image/640', year: '2022',
            released: '2022-07-01', kind: 'album', tracks: 8, url: `https://open.spotify.com/album/${ALBUM_ID}`
        });
    });

    it('an album\'s own answer: its tracks, discs, label (from the ℗ line) and full release date', () => {
        const full = { ...album, release_date: '2022-07', copyrights: [{ text: '© 2022 Cave & Canary Goods', type: 'C' }, { text: '℗ 2022 Cave & Canary Goods', type: 'P' }],
            tracks: { items: [
                { name: 'Ring 8 - Poverty', track_number: 1, disc_number: 1, duration_ms: 275400, explicit: true },
                { name: 'Ring 7 - Industry', track_number: 2, disc_number: 1, duration_ms: 300000, explicit: false },
                null, { name: '' }
            ] } };
        const slim = slimAlbum(full);
        expect(slim.released).toBe('2022-07');
        expect(slim.label).toBe('℗ 2022 Cave & Canary Goods');
        expect(slim.discs).toBe(1);
        expect(slim.trackList).toEqual([
            { n: 1, disc: 1, name: 'Ring 8 - Poverty', ms: 275400, explicit: true },
            { n: 2, disc: 1, name: 'Ring 7 - Industry', ms: 300000 }
        ]);
        expect(sp.releasedOf('nonsense')).toBeUndefined();
    });

    it('a show\'s own answer: its latest episodes and whether it is explicit', () => {
        const full = { ...show, explicit: true, episodes: { items: [{ name: 'Newest', release_date: '2026-12-01', duration_ms: 4000000 }, null, { name: 'Older', release_date: '2026-11-24' }] } };
        const slim = slimShow(full);
        expect(slim.explicit).toBe(true);
        expect(slim.episodeList).toEqual([{ name: 'Newest', date: '2026-12-01', ms: 4000000 }, { name: 'Older', date: '2026-11-24' }]);
    });

    it('adds the artist\'s genres when it has them (an album has none of its own)', () => {
        expect(slimAlbum(album, { genres: ['progressive rock', 'art rock'] }).genres).toEqual(['progressive rock', 'art rock']);
        expect(slimAlbum(album, { genres: [] }).genres).toBeUndefined();
    });

    it('links back to Spotify even when the answer has no link', () => {
        const bare = { ...album, external_urls: undefined };
        expect(slimAlbum(bare).url).toBe(`https://open.spotify.com/album/${ALBUM_ID}`);
    });

    it('copes with fields Development Mode no longer sends (label, popularity, publisher)', () => {
        const slim = slimShow(show);
        expect(slim).toEqual({
            id: '5CfCWKI5pZ28U0uOzXkDHe', name: 'Making Sense', description: 'Conversations about the most important topics.',
            image: 'https://i.scdn.co/image/show640', episodes: 400, url: 'https://open.spotify.com/show/5CfCWKI5pZ28U0uOzXkDHe'
        });
        expect(slimShow({ ...show, publisher: 'Sam Harris' }).publisher).toBe('Sam Harris');
    });

    it('drops items without an id or name, and the nulls Spotify can put in a list', () => {
        expect(slimAlbum({ id: ALBUM_ID })).toBeUndefined();
        expect(slimAlbum({ id: 'short', name: 'X' })).toBeUndefined();
        expect(slimAlbum(null)).toBeUndefined();
        expect(searchAnswer({ albums: { items: [album, null, { id: 'bad', name: 'Y' }] } }, 'album').items.map(a => a.name)).toEqual(['Antimai']);
        expect(searchAnswer({ shows: { items: [show, null] } }, 'show').items.map(s => s.name)).toEqual(['Making Sense']);
        expect(searchAnswer({}, 'album')).toEqual({ items: [] });
        expect(searchAnswer(undefined, 'show')).toEqual({ items: [] });
    });
});

describe('Spotify access token', () => {
    const clock = () => { let t = 1_000_000; return { now: () => t, advance: ms => { t += ms; } }; };
    const answerOf = (value, seconds = 3600) => ({ status: 200, json: { access_token: value, token_type: 'Bearer', expires_in: seconds } });

    it('asks once and reuses the token while it is good', async () => {
        const c = clock(); let asked = 0;
        const cache = new TokenCache({ fetchToken: async () => { asked++; return answerOf('T1'); }, now: c.now, log: () => {} });
        expect(await cache.token()).toBe('T1');
        c.advance(30 * 60 * 1000);
        expect(await cache.token()).toBe('T1');
        expect(asked).toBe(1);
    });

    it('renews a minute before it runs out', async () => {
        const c = clock(); let n = 0;
        const cache = new TokenCache({ fetchToken: async () => answerOf('T' + (++n)), now: c.now, log: () => {} });
        await cache.token();
        c.advance(3600 * 1000 - 61 * 1000);
        expect(await cache.token()).toBe('T1');
        c.advance(2000);
        expect(await cache.token()).toBe('T2');
    });

    it('asks once when many requests arrive together', async () => {
        let asked = 0;
        const cache = new TokenCache({ fetchToken: async () => { asked++; return answerOf('T1'); }, log: () => {} });
        const tokens = await Promise.all([cache.token(), cache.token(), cache.token()]);
        expect(asked).toBe(1);
        expect(new Set(tokens).size).toBe(1);
    });

    it('gets a new one after Spotify refuses the old', async () => {
        let n = 0;
        const cache = new TokenCache({ fetchToken: async () => answerOf('T' + (++n)), log: () => {} });
        const first = await cache.token();
        cache.refused('some other token'); // not ours: nothing happens
        expect(await cache.token()).toBe(first);
        cache.refused(first);
        expect(await cache.token()).toBe('T2');
    });

    it('rejects, and says to check the credentials, when Spotify will not give one', async () => {
        const logs = [];
        const cache = new TokenCache({ fetchToken: async () => ({ status: 400, json: { error: 'invalid_client' } }), log: m => logs.push(m) });
        await expect(cache.token()).rejects.toThrow(/token/);
        expect(logs.some(l => /SPOTIFY_CLIENT_ID/.test(l))).toBe(true);
        // and tries again next time, not remembering the failure as a token
        await expect(cache.token()).rejects.toThrow();
    });
});

describe('Spotify cooldown after a 429', () => {
    const clock = () => { let t = 5_000_000; return { now: () => t, advance: s => { t += s * 1000; } }; };

    it('holds off for a minute after a rate limit, or as long as Spotify says', () => {
        const c = clock();
        const cooldown = new Cooldown(c.now);
        expect(cooldown.active()).toBe(false);
        expect(cooldown.hit({})).toBe(60);
        expect(cooldown.active()).toBe(true);
        c.advance(59);
        expect(cooldown.active()).toBe(true);
        c.advance(2);
        expect(cooldown.active()).toBe(false);
        expect(cooldown.hit({ retryAfter: 300 })).toBe(300);
    });

    it('holds off much longer once the quota is used up', () => {
        const c = clock();
        const cooldown = new Cooldown(c.now);
        expect(cooldown.hit({ quota: true })).toBe(15 * 60);
        c.advance(14 * 60);
        expect(cooldown.active()).toBe(true);
    });

    it('never waits more than an hour, and never shortens a wait it already has', () => {
        const c = clock();
        const cooldown = new Cooldown(c.now);
        expect(cooldown.hit({ retryAfter: 999999 })).toBe(3600);
        cooldown.hit({}); // a shorter refusal later
        c.advance(3000);
        expect(cooldown.active()).toBe(true);
    });
});
