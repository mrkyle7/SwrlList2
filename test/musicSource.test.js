import { describe, it, expect } from 'vitest';
import {
    APPLE, SPOTIFY, DEFAULT_MUSIC_SOURCE, musicSourceFromId, isSpotifyId, sourceOfSwrl, spotifyUrl, fallbackNote,
    SPOTIFY_ALBUM_PREFIX, SPOTIFY_SHOW_PREFIX, spotifyItemOf
} from '../src/model/musicSource';

describe('music source', () => {
    it('defaults to Apple Music, which every swrl saved so far came from', () => {
        expect(DEFAULT_MUSIC_SOURCE).toBe(APPLE);
        expect(musicSourceFromId(undefined)).toBe(APPLE);
        expect(musicSourceFromId('nonsense')).toBe(APPLE);
    });

    it('reads the stored values', () => {
        expect(musicSourceFromId('apple')).toBe(APPLE);
        expect(musicSourceFromId('spotify')).toBe(SPOTIFY);
    });

    it('tells a Spotify id from an iTunes one', () => {
        expect(isSpotifyId('4aawyAB9vmqN3uQ7FjRGTy')).toBe(true);
        expect(isSpotifyId('1621578284')).toBe(false);
        expect(isSpotifyId(1621578284)).toBe(false);
        expect(isSpotifyId('short')).toBe(false);
        expect(isSpotifyId('4aawyAB9vmqN3uQ7FjRGTy!!')).toBe(false);
        expect(isSpotifyId(undefined)).toBe(false);
        // 22 digits is still not Spotify's: its ids always mix letters in
        expect(isSpotifyId('1234567890123456789012')).toBe(false);
    });

    it('finds where a swrl came from by its id, so old swrls keep working', () => {
        expect(sourceOfSwrl({ swrlID: 'ITUNESALBUM_1621578284' })).toBe(APPLE);
        expect(sourceOfSwrl({ swrlID: 'ITUNESPODCAST_12345' })).toBe(APPLE);
        expect(sourceOfSwrl({ swrlID: SPOTIFY_ALBUM_PREFIX + '4aawyAB9vmqN3uQ7FjRGTy' })).toBe(SPOTIFY);
        expect(sourceOfSwrl({ swrlID: SPOTIFY_SHOW_PREFIX + '4aawyAB9vmqN3uQ7FjRGTy' })).toBe(SPOTIFY);
        expect(sourceOfSwrl({ swrlID: 'TMDBMOVIE_5' })).toBe(APPLE);
        expect(sourceOfSwrl(undefined)).toBe(APPLE);
    });

    it('links back to Spotify', () => {
        expect(spotifyUrl('album', 'abc')).toBe('https://open.spotify.com/album/abc');
        expect(spotifyUrl('show', 'abc')).toBe('https://open.spotify.com/show/abc');
    });

    it('says why it fell back, in plain words', () => {
        expect(fallbackNote('not set up')).toMatch(/not set up/);
        expect(fallbackNote('unavailable')).toMatch(/isn't answering/);
        expect(fallbackNote('unavailable')).toMatch(/Apple Music/);
    });

    it('reads an album or podcast from a shared Spotify link, and nothing else', () => {
        const id = '4aawyAB9vmqN3uQ7FjRGTy';
        expect(spotifyItemOf(`https://open.spotify.com/album/${id}`)).toEqual({ kind: 'album', id });
        expect(spotifyItemOf(`https://open.spotify.com/album/${id}?si=abc123`)).toEqual({ kind: 'album', id });
        expect(spotifyItemOf(`https://open.spotify.com/intl-fr/show/${id}`)).toEqual({ kind: 'show', id });
        expect(spotifyItemOf(`https://open.spotify.com/track/${id}`)).toBeUndefined();
        expect(spotifyItemOf(`https://open.spotify.com/episode/${id}`)).toBeUndefined();
        expect(spotifyItemOf(`https://example.com/album/${id}`)).toBeUndefined();
        expect(spotifyItemOf('https://open.spotify.com/album/short')).toBeUndefined();
        expect(spotifyItemOf('not a link')).toBeUndefined();
    });
});
