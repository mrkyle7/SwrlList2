import { describe, it, expect } from 'vitest';
import {
    albumKey, albumSwrlID, podcastSwrlID, artistWords, titleWords, fingerprint,
    isUnifiedMusicID, legacyMusicIDs, ownedMusicID, MUSIC_ALBUM_PREFIX, MUSIC_PODCAST_PREFIX
} from '../src/model/musicIdentity';

describe('an album is its title and artist', () => {
    it('is the same album whichever service names it', () => {
        // Apple: "Name - Single", one artist string with "&"; Spotify: a list of artists
        expect(albumSwrlID('Rumours', 'Fleetwood Mac')).toBe(albumSwrlID('Rumours', ['Fleetwood Mac']));
        expect(albumSwrlID('Hello - Single', 'A & B')).toBe(albumSwrlID('Hello', ['A', 'B']));
        expect(albumSwrlID('Hello - EP', 'A')).toBe(albumSwrlID('Hello', ['A']));
    });

    it('ignores case, accents, punctuation, the order of artists and "feat."', () => {
        expect(albumSwrlID('Ágætis Byrjun!', 'Sigur Rós')).toBe(albumSwrlID('agætis byrjun', 'sigur ros'));
        expect(albumSwrlID('X', 'B, A')).toBe(albumSwrlID('X', 'A & B'));
        expect(albumSwrlID('X', 'A feat. B')).toBe(albumSwrlID('X', ['A', 'B']));
        expect(artistWords('The Dear Hunter')).toEqual(['dear', 'hunter']);
        expect(artistWords('Simon & Garfunkel')).toEqual(artistWords(['Simon', 'Garfunkel']));
    });

    it('tells different albums apart', () => {
        expect(albumSwrlID('Rumours', 'Fleetwood Mac')).not.toBe(albumSwrlID('Tusk', 'Fleetwood Mac'));
        expect(albumSwrlID('Greatest Hits', 'Queen')).not.toBe(albumSwrlID('Greatest Hits', 'ABBA'));
        // a different edition is a different release on both services
        expect(albumSwrlID('Rumours (Deluxe)', 'Fleetwood Mac')).not.toBe(albumSwrlID('Rumours', 'Fleetwood Mac'));
    });

    it('works for any alphabet', () => {
        const a = albumSwrlID('千と千尋の神隠し', '久石譲');
        const b = albumSwrlID('千尋', '久石譲');
        expect(a).toMatch(/^MUSICALBUM_[A-Za-z0-9_-]+$/);
        expect(a).not.toBe(b);
        expect(albumSwrlID('千と千尋の神隠し', '久石譲')).toBe(a);
    });

    it('makes ids a Firestore document id can hold, and a link can carry', () => {
        const id = albumSwrlID('A '.repeat(400), 'B '.repeat(400));
        expect(id.length).toBeLessThan(120);
        expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(id.startsWith(MUSIC_ALBUM_PREFIX)).toBe(true);
    });

    it('has no id without a title', () => {
        expect(albumSwrlID('', 'A')).toBe('');
        expect(albumSwrlID(undefined, 'A')).toBe('');
        expect(albumKey('!!!', 'A')).toBe('');
    });

    it('strips only the suffix Apple adds', () => {
        expect(titleWords('Name - Single')).toEqual(['name']);
        expect(titleWords('Name - EP')).toEqual(['name']);
        expect(titleWords('Single - The Album')).toEqual(['single', 'the', 'album']);
    });
});

describe('a podcast is its title', () => {
    it('is the same on both services, which cannot both say who publishes it', () => {
        expect(podcastSwrlID('The Rest Is History')).toBe(podcastSwrlID('the rest is history'));
        expect(podcastSwrlID('The Rest Is History').startsWith(MUSIC_PODCAST_PREFIX)).toBe(true);
        expect(podcastSwrlID('')).toBe('');
    });

    it('never collides with an album of the same name', () => {
        expect(podcastSwrlID('Stories')).not.toBe(albumSwrlID('Stories', ''));
    });
});

describe('fingerprint', () => {
    it('is stable and differs for different text', () => {
        expect(fingerprint('abc')).toBe(fingerprint('abc'));
        expect(fingerprint('abc')).not.toBe(fingerprint('abd'));
    });
});

describe('older ids', () => {
    it('knows the shared ids from the older ones', () => {
        expect(isUnifiedMusicID('MUSICALBUM_x_1')).toBe(true);
        expect(isUnifiedMusicID('MUSICPODCAST_x_1')).toBe(true);
        expect(isUnifiedMusicID('ITUNESALBUM_1')).toBe(false);
        expect(isUnifiedMusicID(undefined)).toBe(false);
    });

    it('lists the ids an older save would have', () => {
        expect(legacyMusicIDs('album', { apple: '1', spotify: 'S' })).toEqual(['ITUNESALBUM_1', 'SPOTIFYALBUM_S']);
        expect(legacyMusicIDs('podcast', { apple: '2', spotify: 'T' })).toEqual(['ITUNESPODCAST_2', 'SPOTIFYSHOW_T']);
        expect(legacyMusicIDs('album', { spotify: 'S' })).toEqual(['SPOTIFYALBUM_S']);
        expect(legacyMusicIDs('album', {})).toEqual([]);
    });

    it('keeps the id I already saved something under, so it is never added twice', () => {
        const mine = new Set(['SPOTIFYALBUM_S']);
        const has = id => mine.has(id);
        expect(ownedMusicID('MUSICALBUM_x', ['ITUNESALBUM_1', 'SPOTIFYALBUM_S'], has)).toBe('SPOTIFYALBUM_S');
        expect(ownedMusicID('MUSICALBUM_x', ['ITUNESALBUM_1'], has)).toBe('MUSICALBUM_x');
        mine.add('MUSICALBUM_x');
        expect(ownedMusicID('MUSICALBUM_x', ['SPOTIFYALBUM_S'], has)).toBe('MUSICALBUM_x');
    });
});
