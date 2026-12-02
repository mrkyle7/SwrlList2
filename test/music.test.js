import { describe, it, expect } from 'vitest';
import {
    releaseDay, releaseText, trackTime, totalTime, albumKind, appleAlbumMusic, applePodcastMusic,
    spotifyAlbumMusic, spotifyShowMusic, musicFacts, tracksByDisc, MAX_EPISODES
} from '../src/model/music';

// Apple's lookup for Antimai (entity=song), cut down
const collection = { wrapperType: 'collection', collectionType: 'Album', collectionName: 'Antimai', releaseDate: '2022-07-01T07:00:00Z', trackCount: 8, copyright: '℗ 2022 Cave & Canary Goods', collectionExplicitness: 'explicit' };
const appleTrack = (n, name, ms, explicit = false) => ({ wrapperType: 'track', kind: 'song', trackNumber: n, discNumber: 1, discCount: 1, trackName: name, trackTimeMillis: ms, trackExplicitness: explicit ? 'explicit' : 'notExplicit' });

describe('dates and lengths', () => {
    it('keeps the release date as precise as the source knows', () => {
        expect(releaseDay('2022-07-01T07:00:00Z')).toBe('2022-07-01');
        expect(releaseDay('2022-07')).toBe('2022-07');
        expect(releaseDay('1999')).toBe('1999');
        expect(releaseDay(undefined)).toBeUndefined();
        expect(releaseText('2022-07-01')).toBe('1 July 2022');
        expect(releaseText('2022-07')).toBe('July 2022');
        expect(releaseText('1999')).toBe('1999');
        expect(releaseText(undefined)).toBe('');
    });

    it('writes lengths like a music app', () => {
        expect(trackTime(275400)).toBe('4:35');
        expect(trackTime(3723000)).toBe('1:02:03');
        expect(trackTime(0)).toBe('');
        expect(totalTime(41 * 60000 + 20000)).toBe('41 min');
        expect(totalTime(72 * 60000)).toBe('1 hr 12 min');
        expect(totalTime(120 * 60000)).toBe('2 hr');
        expect(totalTime(undefined)).toBe('');
    });

    it('knows singles, EPs and compilations from either source', () => {
        expect(albumKind({ name: 'The Right Wrong - Single' })).toBe('Single');
        expect(albumKind({ name: 'Black - EP' })).toBe('EP');
        expect(albumKind({ name: 'Hits', appleType: 'Compilation' })).toBe('Compilation');
        expect(albumKind({ name: 'Antimai', appleType: 'Album' })).toBe('Album');
        expect(albumKind({ spotifyType: 'single' })).toBe('Single');
        expect(albumKind({ spotifyType: 'compilation' })).toBe('Compilation');
        expect(albumKind({ spotifyType: 'album' })).toBe('Album');
    });
});

describe('Apple', () => {
    it('reads an album with its tracks, in order, and adds up the length', () => {
        const music = appleAlbumMusic(collection, [appleTrack(2, 'Ring 7 - Industry', 300000), appleTrack(1, 'Ring 8 - Poverty', 275400, true)]);
        expect(music).toMatchObject({ kind: 'Album', released: '2022-07-01', trackCount: 8, durationMs: 575400, label: '℗ 2022 Cave & Canary Goods', explicit: true });
        expect(music.tracks.map(t => [t.n, t.name])).toEqual([[1, 'Ring 8 - Poverty'], [2, 'Ring 7 - Industry']]);
        expect(music.tracks[0].explicit).toBe(true);
        expect(music.tracks[1].explicit).toBeUndefined();
        expect(music.tracks[0].disc).toBeUndefined(); // one disc: no disc numbers
    });

    it('a search result has the facts but no tracks', () => {
        const music = appleAlbumMusic({ ...collection, collectionExplicitness: 'notExplicit' });
        expect(music.tracks).toBeUndefined();
        expect(music.explicit).toBeUndefined();
        expect(music.released).toBe('2022-07-01');
    });

    it('numbers the discs of an album on more than one', () => {
        const two = [1, 2].flatMap(disc => [1, 2].map(n => ({ ...appleTrack(n, `D${disc}T${n}`, 1000), discNumber: disc, discCount: 2 })));
        const music = appleAlbumMusic(collection, two.reverse());
        expect(music.tracks.map(t => t.name)).toEqual(['D1T1', 'D1T2', 'D2T1', 'D2T2']);
        expect(tracksByDisc(music.tracks).map(g => [g.disc, g.tracks.length])).toEqual([[1, 2], [2, 2]]);
    });

    it('reads a podcast and its latest episodes, newest first', () => {
        const podcast = { collectionName: 'Show', trackCount: 2000, releaseDate: '2026-11-27T18:00:00Z', contentAdvisoryRating: 'Explicit' };
        const episodes = [
            { wrapperType: 'podcastEpisode', trackName: 'Older', releaseDate: '2026-11-20T10:00:00Z', trackTimeMillis: 3600000 },
            { wrapperType: 'podcastEpisode', trackName: 'Newest', releaseDate: '2026-12-01T18:00:00Z', trackTimeMillis: '6567000' },
            { wrapperType: 'podcast', collectionName: 'Show' }
        ];
        const music = applePodcastMusic(podcast, episodes);
        expect(music).toMatchObject({ kind: 'Podcast', trackCount: 2000, latest: '2026-11-27', explicit: true });
        expect(music.episodes.map(e => [e.name, e.date, e.ms])).toEqual([['Newest', '2026-12-01', 6567000], ['Older', '2026-11-20', 3600000]]);
    });

    it('keeps at most ten episodes', () => {
        const many = Array.from({ length: 15 }, (_, i) => ({ wrapperType: 'podcastEpisode', trackName: 'E' + i, releaseDate: `2026-01-${String(i + 1).padStart(2, '0')}` }));
        expect(applePodcastMusic({}, many).episodes.length).toBe(MAX_EPISODES);
    });
});

describe('Spotify', () => {
    it('reads an album as the server trims it', () => {
        const music = spotifyAlbumMusic({ name: 'Antimai', kind: 'album', released: '2022-07-01', tracks: 8, label: '℗ 2022 Cave & Canary Goods', discs: 1,
            trackList: [{ n: 1, disc: 1, name: 'Ring 8 - Poverty', ms: 275400, explicit: true }, { n: 2, disc: 1, name: 'Ring 7', ms: 300000 }] });
        expect(music).toMatchObject({ kind: 'Album', released: '2022-07-01', trackCount: 8, durationMs: 575400, label: '℗ 2022 Cave & Canary Goods', explicit: true });
        expect(music.tracks[0].disc).toBeUndefined();
    });

    it('a single, a search result, a release known only to the month', () => {
        expect(spotifyAlbumMusic({ name: 'X', kind: 'single', released: '2022-07', tracks: 1 })).toEqual({ kind: 'Single', released: '2022-07', trackCount: 1 });
    });

    it('reads a podcast with its latest episodes', () => {
        const music = spotifyShowMusic({ name: 'Show', episodes: 400, explicit: true, episodeList: [{ name: 'Newest', date: '2026-12-01', ms: 4000000 }, { name: 'Older', date: '2026-11-24' }] });
        expect(music).toMatchObject({ kind: 'Podcast', trackCount: 400, latest: '2026-12-01', explicit: true });
        expect(music.episodes.length).toBe(2);
    });
});

describe('the facts on the page', () => {
    it('an album: released, tracks and length, label, explicit', () => {
        expect(musicFacts({ kind: 'Album', released: '2022-07-01', trackCount: 8, durationMs: 41 * 60000, label: '℗ 2022 Cave & Canary Goods', explicit: true })).toEqual([
            { label: 'Released', value: '1 July 2022' },
            { label: 'Tracks', value: '8 tracks · 41 min' },
            { label: 'Label', value: '℗ 2022 Cave & Canary Goods' },
            { label: 'Content', value: 'Explicit' }
        ]);
    });

    it('a single with one track, nothing it does not know', () => {
        expect(musicFacts({ kind: 'Single', trackCount: 1 })).toEqual([{ label: 'Tracks', value: '1 track' }]);
    });

    it('a podcast: episodes and the latest one', () => {
        expect(musicFacts({ kind: 'Podcast', trackCount: 2000, latest: '2026-12-01' })).toEqual([
            { label: 'Episodes', value: '2,000' },
            { label: 'Latest episode', value: '1 December 2026' }
        ]);
    });
});

import { Details } from '../src/model/details';
import { detailFacts } from '../src/model/swrlPage';

describe('kept with the swrl', () => {
    const details = () => {
        const d = new Details('1621578284', 'Antimai', 'img', 'The Dear Hunter', undefined, '2022', ['Alternative'], [], undefined, undefined,
            [], [], undefined, [], [], undefined, undefined, undefined, undefined, [], [], [], [], undefined, undefined, undefined);
        d.music = appleAlbumMusic(collection, [appleTrack(1, 'Ring 8 - Poverty', 275400)]);
        return d;
    };

    it('saves the facts, not the track list (the page shows it live)', () => {
        const json = details().toJSON();
        expect(json.music).toEqual({ kind: 'Album', released: '2022-07-01', trackCount: 8, durationMs: 275400, label: '℗ 2022 Cave & Canary Goods', explicit: true });
        expect(JSON.stringify(json)).not.toContain('Ring 8');
    });

    it('reads them back', () => {
        const back = Details.fromJSON(JSON.parse(JSON.stringify(details().toJSON())));
        expect(back.music.released).toBe('2022-07-01');
        expect(back.music.tracks).toBeUndefined();
    });

    it('the page lists the music facts after the artist', () => {
        const facts = detailFacts(details()).map(f => f.label);
        expect(facts).toEqual(['Artist', 'Released', 'Tracks', 'Label', 'Content']);
    });
});
