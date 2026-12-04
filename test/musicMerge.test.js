import { describe, it, expect } from 'vitest';
import { mergeMusic, mergeResults, musicSwrlID, hasSpotifyData, hasSpotifyArtwork } from '../src/model/musicMerge';
import { appleAlbumDetails, applePodcastDetails } from '../src/model/appleMusic';
import { spotifyAlbumDetails, spotifyShowDetails } from '../src/model/spotifyMusic';
import { albumSwrlID, podcastSwrlID } from '../src/model/musicIdentity';

const SID = '4aawyAB9vmqN3uQ7FjRGTy';
const appleAlbum = {
    collectionId: 1621578284, collectionName: 'Antimai', artistName: 'The Dear Hunter', primaryGenreName: 'Alternative',
    artworkUrl100: 'https://is1.mzstatic.com/image/100x100bb.jpg', releaseDate: '2022-07-01T07:00:00Z', trackCount: 8,
    collectionType: 'Album', copyright: '℗ 2022 Equal Vision'
};
const appleTracks = [
    { wrapperType: 'track', kind: 'song', trackName: 'Apple one', trackNumber: 1, trackTimeMillis: 1000 }
];
const spotifyAlbum = {
    id: SID, name: 'Antimai', artists: ['The Dear Hunter'], image: 'https://i.scdn.co/image/640', year: '2022', kind: 'album', tracks: 8,
    genres: ['progressive rock'], released: '2022-07-01', label: '℗ 2022 Cave & Canary',
    trackList: [{ n: 1, name: 'Spotify one', ms: 200000 }, { n: 2, name: 'Spotify two', ms: 300000, explicit: true }]
};

describe('one album from both services', () => {
    const apple = appleAlbumDetails(appleAlbum);
    const spotify = spotifyAlbumDetails(spotifyAlbum);
    const merged = mergeMusic('album', { apple, spotify });

    it('links to both', () => {
        expect(merged.links.map(l => l.name)).toEqual(['Apple Music', 'Listen on Spotify']);
    });

    it('takes the genres from Apple Music', () => {
        expect(merged.genres).toEqual(['Alternative']);
    });

    it('takes the tracks from Spotify', () => {
        expect(merged.music.tracks.map(t => t.name)).toEqual(['Spotify one', 'Spotify two']);
        expect(merged.music.durationMs).toBe(500000);
    });

    it('falls back to Apple\'s tracks when Spotify has none, and to Spotify\'s genres when Apple has none', () => {
        const noTracks = spotifyAlbumDetails({ ...spotifyAlbum, trackList: undefined });
        const withTracks = appleAlbumDetails(appleAlbum);
        withTracks.music.tracks = [{ n: 1, name: 'Apple one', ms: 1000 }];
        expect(mergeMusic('album', { apple: withTracks, spotify: noTracks }).music.tracks.map(t => t.name)).toEqual(['Apple one']);
        const noGenre = appleAlbumDetails({ ...appleAlbum, primaryGenreName: undefined });
        expect(mergeMusic('album', { apple: noGenre, spotify }).genres).toEqual(['Progressive rock']);
    });

    it('uses Apple\'s cover (which fills the poster), Spotify\'s only without one', () => {
        expect(merged.imageUrl).toContain('600x600');
        expect(mergeMusic('album', { spotify }).imageUrl).toBe('https://i.scdn.co/image/640');
        const noArt = appleAlbumDetails({ ...appleAlbum, artworkUrl100: undefined });
        expect(mergeMusic('album', { apple: noArt, spotify }).imageUrl).toBe('https://i.scdn.co/image/640');
    });

    it('keeps each service\'s id, and the first of them as the details id', () => {
        expect(merged.music.appleId).toBe('1621578284');
        expect(merged.music.spotifyId).toBe(SID);
        expect(merged.id).toBe('1621578284');
        expect(mergeMusic('album', { spotify }).id).toBe(SID);
    });

    it('takes the more exact date, the label, the count, and EP over Album', () => {
        expect(merged.music.released).toBe('2022-07-01');
        expect(merged.music.label).toBe('℗ 2022 Equal Vision');
        expect(merged.music.trackCount).toBe(8);
        const ep = appleAlbumDetails({ ...appleAlbum, collectionName: 'Antimai - EP' });
        expect(mergeMusic('album', { apple: ep, spotify }).music.kind).toBe('EP');
        expect(merged.music.kind).toBe('Album');
        expect(merged.music.explicit).toBe(true);
    });

    it('is the Spotify title and artist as Spotify gives them', () => {
        const single = appleAlbumDetails({ ...appleAlbum, collectionName: 'Antimai - Single' });
        expect(mergeMusic('album', { apple: single, spotify }).title).toBe('Antimai');
        expect(mergeMusic('album', { apple: single }).title).toBe('Antimai - Single');
    });

    it('is whatever one service has when the other has nothing', () => {
        expect(mergeMusic('album', { apple }).links.map(l => l.name)).toEqual(['Apple Music']);
        expect(mergeMusic('album', { apple }).music.spotifyId).toBeUndefined();
        expect(mergeMusic('album', {})).toBeUndefined();
    });

    it('survives being saved and read back', () => {
        const json = JSON.parse(JSON.stringify(merged.toJSON()));
        expect(json.music.appleId).toBe('1621578284');
        expect(json.music.spotifyId).toBe(SID);
        expect(json.music.tracks).toBeUndefined(); // lists are shown live, never saved
    });
});

describe('one podcast from both services', () => {
    const apple = applePodcastDetails({ collectionId: 99, trackName: 'Making Sense', artistName: 'Sam Harris', genres: ['Society', 'Podcasts'], artworkUrl100: 'https://x/100x100.jpg', trackCount: 300, releaseDate: '2024-05-01T00:00:00Z' });
    const spotify = spotifyShowDetails({ id: SID, name: 'Making Sense', description: 'Conversations.', image: 'https://i.scdn.co/s', episodes: 310, episodeList: [{ name: 'New', date: '2024-06-01' }] });
    const merged = mergeMusic('podcast', { apple, spotify });

    it('has both links, Apple\'s genres, the story and the newer episode list', () => {
        expect(merged.links.map(l => l.name)).toEqual(['Apple Podcasts', 'Listen on Spotify']);
        expect(merged.genres).toEqual(['Society', 'Podcasts']);
        expect(merged.overview).toBe('Conversations.');
        expect(merged.music.episodes.map(e => e.name)).toEqual(['New']);
        expect(merged.music.trackCount).toBe(310);
        expect(merged.music.latest).toBe('2024-06-01');
        expect(merged.music.kind).toBe('Podcast');
    });

    it('keeps the publisher Apple gives', () => {
        expect(merged.author).toBe('Sam Harris');
    });
});

describe('merging two lists of results', () => {
    const a = (name, artist, id = Math.floor(Math.random() * 1e9)) => appleAlbumDetails({ collectionId: id, collectionName: name, artistName: artist });
    const s = (name, artists, id) => spotifyAlbumDetails({ id, name, artists });
    const sid = n => String(n).padStart(22, 'a');

    it('joins the same album found on both, and shows it where it first appears', () => {
        const merged = mergeResults('album',
            [a('One', 'X', 1), a('Two', 'X', 2), a('Three - Single', 'Y & Z', 3)],
            [s('Zero', ['W'], sid(0)), s('Three', ['Y', 'Z'], sid(3)), s('One', ['X'], sid(1))]);
        expect(merged.map(r => r.details.title)).toEqual(['One', 'Zero', 'Two', 'Three']);
        expect(merged.map(r => [!!r.apple, !!r.spotify])).toEqual([[true, true], [false, true], [true, false], [true, true]]);
    });

    it('has no repeats, so no duplicate swrls', () => {
        const merged = mergeResults('album',
            [a('One', 'X', 1), a('One', 'X', 5)],
            [s('One', ['X'], sid(1)), s('One', ['X'], sid(9))]);
        expect(merged).toHaveLength(1);
        expect(merged[0].apple.id).toBe('1');
        const ids = mergeResults('album', [a('One', 'X', 1), a('Two', 'X', 2)], [s('Two', ['X'], sid(2))]).map(r => musicSwrlID('album', r.details));
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('gives the same id whichever services found it', () => {
        const both = mergeResults('album', [a('One - EP', 'X & Y', 1)], [s('One', ['X', 'Y'], sid(1))])[0];
        const onlyApple = mergeResults('album', [a('One - EP', 'X & Y', 1)], [])[0];
        const onlySpotify = mergeResults('album', [], [s('One', ['X', 'Y'], sid(1))])[0];
        const id = albumSwrlID('One', 'X Y');
        expect([both, onlyApple, onlySpotify].map(r => musicSwrlID('album', r.details))).toEqual([id, id, id]);
    });

    it('drops results with no title', () => {
        expect(mergeResults('album', [a('', 'X', 1)], [])).toEqual([]);
    });

    it('keeps two podcasts that share a title but not a publisher apart', () => {
        const pa = (title, who, id) => applePodcastDetails({ collectionId: id, trackName: title, artistName: who });
        const merged = mergeResults('podcast', [pa('Stories', 'Alice Smith', 1), pa('Stories', 'Bob Jones', 2)], []);
        expect(merged).toHaveLength(2);
        expect(merged.map(r => !!r.standalone)).toEqual([false, true]);
        // and joins a Spotify show (which names no publisher) to the first
        const sp = spotifyShowDetails({ id: sid(7), name: 'Stories' });
        const joined = mergeResults('podcast', [pa('Stories', 'Alice Smith', 1)], [sp]);
        expect(joined).toHaveLength(1);
        expect(joined[0].spotify).toBeDefined();
        expect(musicSwrlID('podcast', joined[0].details)).toBe(podcastSwrlID('Stories'));
    });
});

describe('which swrls carry Spotify\'s data', () => {
    it('has it by id, by saved id or by link', () => {
        expect(hasSpotifyData({ swrlID: 'SPOTIFYALBUM_' + SID })).toBe(true);
        expect(hasSpotifyData({ swrlID: 'MUSICALBUM_x', details: { music: { spotifyId: SID } } })).toBe(true);
        expect(hasSpotifyData({ swrlID: 'MUSICALBUM_x', details: { links: [{ url: 'https://open.spotify.com/album/' + SID }] } })).toBe(true);
        expect(hasSpotifyData({ swrlID: 'MUSICALBUM_x', details: { music: { appleId: '1' }, links: [{ url: 'https://music.apple.com/gb/album/1' }] } })).toBe(false);
        expect(hasSpotifyData({ swrlID: 'ITUNESALBUM_1' })).toBe(false);
        expect(hasSpotifyData(undefined)).toBe(false);
    });

    it('shows a Spotify cover whole and any other cropped', () => {
        expect(hasSpotifyArtwork({ details: { imageUrl: 'https://i.scdn.co/image/abc' } })).toBe(true);
        expect(hasSpotifyArtwork({ details: { imageUrl: 'https://is1.mzstatic.com/x/600x600.jpg' } })).toBe(false);
        expect(hasSpotifyArtwork({})).toBe(false);
    });
});
