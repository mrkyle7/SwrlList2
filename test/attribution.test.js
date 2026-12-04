import { describe, it, expect } from 'vitest';
import { attributionFor, pageAttributionFor, SPOTIFY_ATTRIBUTION, DATATHISTLE_ATTRIBUTION, TMDB_ATTRIBUTION } from '../src/constants/Attribution';

const spotifyId = '4aawyAB9vmqN3uQ7FjRGTy';
const albumType = { attribution: undefined };
const filmType = { attribution: TMDB_ATTRIBUTION };

describe('which credit a swrl needs', () => {
    it('is its type\'s, for everything saved from the usual sources', () => {
        expect(attributionFor({ type: filmType, swrlID: 'TMDBMOVIE_1' })).toBe(TMDB_ATTRIBUTION);
        expect(attributionFor({ type: { attribution: DATATHISTLE_ATTRIBUTION }, swrlID: 'DTEVENT_x' })).toBe(DATATHISTLE_ATTRIBUTION);
    });

    it('is none for an album saved from Apple Music, as before', () => {
        expect(attributionFor({ type: albumType, swrlID: 'ITUNESALBUM_1621578284' })).toBeUndefined();
    });

    it('is Spotify\'s for an album or podcast saved from Spotify, though its type has none', () => {
        expect(attributionFor({ type: albumType, swrlID: 'SPOTIFYALBUM_' + spotifyId })).toBe(SPOTIFY_ATTRIBUTION);
        expect(attributionFor({ type: albumType, swrlID: 'SPOTIFYSHOW_' + spotifyId })).toBe(SPOTIFY_ATTRIBUTION);
    });

    it('is Spotify\'s for a joined album that has Spotify\'s data, whatever its id', () => {
        const merged = { type: albumType, swrlID: 'MUSICALBUM_x_1', details: { music: { spotifyId }, links: [] } };
        expect(attributionFor(merged)).toBe(SPOTIFY_ATTRIBUTION);
        expect(attributionFor({ type: albumType, swrlID: 'MUSICALBUM_x_1', details: { links: [{ url: 'https://open.spotify.com/album/' + spotifyId }] } })).toBe(SPOTIFY_ATTRIBUTION);
        // joined, but Spotify never answered: nothing of Spotify's to credit
        expect(attributionFor({ type: albumType, swrlID: 'MUSICALBUM_x_1', details: { music: { appleId: '1' }, links: [] } })).toBeUndefined();
    });

    it('has Spotify\'s full logo, hosted here, with words for a screen reader', () => {
        expect(SPOTIFY_ATTRIBUTION.logo).toBe('img/spotify-logo.svg');
        expect(SPOTIFY_ATTRIBUTION.altText).toBe('Spotify');
        expect(SPOTIFY_ATTRIBUTION.logoOnDark).toBe(false);
    });
});

describe('the credit on a swrl\'s own page', () => {
    const url = `https://open.spotify.com/album/${spotifyId}`;
    const swrl = { type: albumType, swrlID: 'SPOTIFYALBUM_' + spotifyId, details: { links: [{ url }] } };

    it('links Spotify\'s logo to that very album, with "Listen on Spotify" beside it', () => {
        const credit = pageAttributionFor(swrl);
        expect(credit.url).toBe(url);
        expect(credit.logo).toBe('img/spotify-logo.svg');
        expect(credit.extraLinks).toEqual([{ label: 'Listen on Spotify', url }]);
    });

    it('falls back to Spotify\'s general credit when the swrl has no Spotify link', () => {
        expect(pageAttributionFor({ ...swrl, details: { links: [] } })).toBe(SPOTIFY_ATTRIBUTION);
        expect(pageAttributionFor({ ...swrl, details: { links: [{ url: 'https://evil.example/x' }] } })).toBe(SPOTIFY_ATTRIBUTION);
    });

    it('leaves every other credit as it was', () => {
        expect(pageAttributionFor({ type: filmType, swrlID: 'TMDBMOVIE_1' })).toBe(TMDB_ATTRIBUTION);
        expect(pageAttributionFor({ type: albumType, swrlID: 'ITUNESALBUM_1' })).toBeUndefined();
    });
});
