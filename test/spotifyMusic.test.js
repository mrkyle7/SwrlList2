import { describe, it, expect } from 'vitest';
import { genreNames, spotifyAlbumDetails, spotifyShowDetails, detailsFromSearch } from '../src/model/spotifyMusic';
import { Details } from '../src/model/details';

const ID = '4aawyAB9vmqN3uQ7FjRGTy';
const album = { id: ID, name: 'Antimai', artists: ['The Dear Hunter'], image: 'https://i.scdn.co/image/640', year: '2022', kind: 'album', tracks: 8, genres: ['progressive rock', 'art rock'], url: `https://open.spotify.com/album/${ID}` };
const show = { id: '5CfCWKI5pZ28U0uOzXkDHe', name: 'Making Sense', publisher: 'Sam Harris', description: 'Conversations.', image: 'https://i.scdn.co/image/show', url: 'https://open.spotify.com/show/5CfCWKI5pZ28U0uOzXkDHe' };

describe('Spotify albums and podcasts as swrl details', () => {
    it('writes genres like Apple\'s: first letter capital, each once', () => {
        expect(genreNames(['progressive rock', 'art rock', 'progressive rock'])).toEqual(['Progressive rock', 'Art rock']);
        expect(genreNames(undefined)).toEqual([]);
    });

    it('turns an album into the same details Apple\'s albums have', () => {
        const details = spotifyAlbumDetails(album);
        expect(details).toBeInstanceOf(Details);
        expect(details).toMatchObject({ id: ID, title: 'Antimai', artist: 'The Dear Hunter', releaseYear: '2022', imageUrl: 'https://i.scdn.co/image/640' });
        expect(details.genres).toEqual(['Progressive rock', 'Art rock']);
    });

    it('joins several artists, as Apple\'s does, and links back to Spotify', () => {
        const details = spotifyAlbumDetails({ ...album, artists: ['A', 'B'] });
        expect(details.artist).toBe('A, B');
        expect(details.links.map(l => [l.name, l.url])).toEqual([['Listen on Spotify', `https://open.spotify.com/album/${ID}`]]);
    });

    it('builds the Spotify link itself when none came, and ignores a link to anywhere else', () => {
        expect(spotifyAlbumDetails({ ...album, url: undefined }).links[0].url).toBe(`https://open.spotify.com/album/${ID}`);
        expect(spotifyAlbumDetails({ ...album, url: 'https://evil.example/x' }).links[0].url).toBe(`https://open.spotify.com/album/${ID}`);
    });

    it('has a cover and an artist even when Spotify sends none', () => {
        const details = spotifyAlbumDetails({ id: ID, name: 'Antimai' });
        expect(details.imageUrl).toBe('img/NoPoster.jpg');
        expect(details.artist).toBe('Unknown');
    });

    it('turns a podcast into the same details Apple\'s have (the publisher is the author)', () => {
        const details = spotifyShowDetails(show);
        expect(details).toMatchObject({ id: show.id, title: 'Making Sense', author: 'Sam Harris', overview: 'Conversations.', imageUrl: 'https://i.scdn.co/image/show' });
        expect(details.links[0]).toMatchObject({ name: 'Listen on Spotify', url: 'https://open.spotify.com/show/5CfCWKI5pZ28U0uOzXkDHe' });
    });

    it('needs an id and a name', () => {
        expect(spotifyAlbumDetails(undefined)).toBeUndefined();
        expect(spotifyAlbumDetails({ id: '', name: 'X' })).toBeUndefined();
        expect(spotifyShowDetails({ id: ID, name: '' })).toBeUndefined();
    });

    it('lists a search answer once each, in order, skipping what cannot be shown', () => {
        const found = detailsFromSearch({ items: [album, { id: 'x', name: '' }, album, { ...album, id: 'AAAAAAAAAAAAAAAAAAAAAA', name: 'Other' }] }, spotifyAlbumDetails);
        expect(found.map(d => d.title)).toEqual(['Antimai', 'Other']);
        expect(detailsFromSearch(undefined, spotifyAlbumDetails)).toEqual([]);
    });
});
