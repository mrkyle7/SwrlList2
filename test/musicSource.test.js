import { describe, it, expect } from 'vitest';
import { isSpotifyId, spotifyUrl, spotifyItemOf } from '../src/model/musicSource';

describe('Spotify ids and links', () => {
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

    it('links back to Spotify', () => {
        expect(spotifyUrl('album', 'abc')).toBe('https://open.spotify.com/album/abc');
        expect(spotifyUrl('show', 'abc')).toBe('https://open.spotify.com/show/abc');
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
