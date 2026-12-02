import { describe, it, expect } from 'vitest';
import { albumsFromTracks, isExactAlbum, searchWords } from '../src/model/itunesAlbums';

// what iTunes' track search returns for "antimai": the album's tracks, and a
// track of another album with the word in its title
const track = (artistName, collectionId, collectionName, trackName) =>
    ({ artistName, collectionId, collectionName, trackName, artworkUrl100: `https://x/${collectionId}/100x100bb.jpg`, releaseDate: '2022-07-01T12:00:00Z', primaryGenreName: 'Alternative' });
const tracks = [
    track('The Dear Hunter', 2, 'The Indigo Child', 'Disruptor Sphere  Sprawl  Antimai'),
    track('The Dear Hunter', 1, 'Antimai', 'Ring 7 - Industry'),
    track('The Dear Hunter', 1, 'Antimai', 'Ring 6 - LoTown'),
    track('The Dear Hunter', 1, 'Antimai', 'Ring 1 - Tower')
];

describe('albums Apple\'s album search misses', () => {
    it('splits a search into plain words', () => {
        expect(searchWords('Antimai by The Dear Hunter')).toEqual(['antimai', 'by', 'the', 'dear', 'hunter']);
        expect(searchWords('Beyoncé: Lemonade!')).toEqual(['beyonce', 'lemonade']);
        expect(searchWords(undefined)).toEqual([]);
    });

    it('finds the album once, from its tracks, by name', () => {
        const found = albumsFromTracks(tracks, 'antimai');
        expect(found.map(a => a.collectionName)).toEqual(['Antimai']);
        expect(found[0]).toMatchObject({ collectionId: 1, artistName: 'The Dear Hunter', releaseDate: '2022-07-01T12:00:00Z', primaryGenreName: 'Alternative' });
        expect(found[0].artworkUrl100).toContain('/1/');
    });

    it('finds it by artist and name together, with "by" and "the" left out of it', () => {
        expect(albumsFromTracks(tracks, 'antimai by the dear hunter').map(a => a.collectionId)).toEqual([1]);
        expect(albumsFromTracks(tracks, 'the dear hunter antimai').map(a => a.collectionId)).toEqual([1]);
    });

    it('leaves out albums that only have a track with the word in its title', () => {
        expect(albumsFromTracks(tracks, 'antimai').some(a => a.collectionName === 'The Indigo Child')).toBe(false);
    });

    it('leaves out albums the album search already found', () => {
        expect(albumsFromTracks(tracks, 'antimai', [1])).toEqual([]);
        expect(albumsFromTracks(tracks, 'antimai', ['1'])).toEqual([]);
    });

    it('needs every word, and has nothing to go on without one', () => {
        expect(albumsFromTracks(tracks, 'antimai taylor swift')).toEqual([]);
        expect(albumsFromTracks(tracks, 'by the')).toEqual([]);
        expect(albumsFromTracks(tracks, '')).toEqual([]);
        expect(albumsFromTracks([], 'antimai')).toEqual([]);
    });

    it('skips tracks without an album', () => {
        // @ts-ignore deliberately incomplete
        expect(albumsFromTracks([{ artistName: 'X', trackName: 'Y' }, null], 'x')).toEqual([]);
    });

    it('knows an album named exactly what was typed', () => {
        const antimai = { collectionName: 'Antimai', artistName: 'The Dear Hunter' };
        expect(isExactAlbum(antimai, 'antimai')).toBe(true);
        expect(isExactAlbum(antimai, 'Antimai by The Dear Hunter')).toBe(true);
        expect(isExactAlbum(antimai, 'the dear hunter antimai')).toBe(true);
        expect(isExactAlbum({ collectionName: 'The Dark Side of the Moon', artistName: 'Pink Floyd' }, 'dark side of the moon')).toBe(true);
        expect(isExactAlbum({ collectionName: 'The Dark Side of the Moon - EP', artistName: 'ALMA' }, 'dark side of the moon')).toBe(false);
        expect(isExactAlbum({ collectionName: 'Love', artistName: 'Atlas Ocean' }, 'love songs')).toBe(false);
        expect(isExactAlbum(antimai, 'by the')).toBe(false);
    });
});
