import { describe, it, expect } from 'vitest';
import { legacyOf, isUnified, mergeEntries, mergeDetails, planGroups } from '../scripts/lib/musicMigration.js';
import * as identity from '../src/model/musicIdentity';

const SID = '4aawyAB9vmqN3uQ7FjRGTy';
const stamp = ms => ({ toMillis: () => ms, ms });

const appleDetails = { id: '1', title: 'Antimai', artist: 'The Dear Hunter', imageUrl: 'https://x/600x600.jpg', genres: ['Alternative'], releaseYear: '2022',
    links: [{ name: 'Apple Music', url: 'https://music.apple.com/gb/album/1' }], music: { kind: 'Album', released: '2022-07-01', trackCount: 8 } };
const spotifyDetails = { id: SID, title: 'Antimai', artist: 'The Dear Hunter', imageUrl: 'https://i.scdn.co/i', genres: ['Progressive rock'],
    links: [{ name: 'Listen on Spotify', url: 'https://open.spotify.com/album/' + SID }], music: { kind: 'Album', released: '2022-07-01', label: '℗ 2022 Cave' } };

const swrl = (id, details, extra = {}) => ({ id, data: { swrlID: id, type: 5, category: 3, details, ...extra } });
const entry = (uid, id, data = {}) => ({ uid, id, data: { swrlID: id, uid, type: 5, category: 3, details: {}, later: true, visibility: 'friends', ...data } });

const newID = identity.albumSwrlID('Antimai', 'The Dear Hunter');

describe('old ids', () => {
    it('knows what an old id says', () => {
        expect(legacyOf('ITUNESALBUM_1')).toEqual({ kind: 'album', service: 'apple', serviceId: '1' });
        expect(legacyOf('SPOTIFYALBUM_' + SID)).toEqual({ kind: 'album', service: 'spotify', serviceId: SID });
        expect(legacyOf('ITUNESPODCAST_9')).toEqual({ kind: 'podcast', service: 'apple', serviceId: '9' });
        expect(legacyOf('SPOTIFYSHOW_' + SID).kind).toBe('podcast');
        expect(legacyOf('TMDBMOVIE_5')).toBeUndefined();
        expect(legacyOf(newID)).toBeUndefined();
        expect(isUnified(newID)).toBe(true);
        expect(isUnified('ITUNESALBUM_1')).toBe(false);
    });
});

describe('which old swrls become which new one', () => {
    it('joins the Apple and Spotify copies of one album', () => {
        const { groups, skipped } = planGroups({
            swrls: [swrl('SPOTIFYALBUM_' + SID, spotifyDetails), swrl('ITUNESALBUM_1', appleDetails), swrl('TMDBMOVIE_1', { title: 'Film' })],
            entries: [], identity
        });
        expect(skipped).toEqual([]);
        expect(groups).toHaveLength(1);
        expect(groups[0].newID).toBe(newID);
        expect(groups[0].members.map(m => m.id)).toEqual(['ITUNESALBUM_1', 'SPOTIFYALBUM_' + SID]);
    });

    it('writes the details of both: links, genres and cover from Apple, ids of both', () => {
        const { details } = planGroups({ swrls: [swrl('ITUNESALBUM_1', appleDetails), swrl('SPOTIFYALBUM_' + SID, spotifyDetails)], entries: [], identity }).groups[0];
        expect(details.links.map(l => l.name)).toEqual(['Apple Music', 'Listen on Spotify']);
        expect(details.genres).toEqual(['Alternative']);
        expect(details.imageUrl).toBe('https://x/600x600.jpg');
        expect(details.music).toMatchObject({ appleId: '1', spotifyId: SID, label: '℗ 2022 Cave', trackCount: 8 });
        expect(details.id).toBe('1');
    });

    it('keeps a lone Spotify swrl as it is, with its id and link', () => {
        const { details } = planGroups({ swrls: [swrl('SPOTIFYALBUM_' + SID, spotifyDetails)], entries: [], identity }).groups[0];
        expect(details.imageUrl).toBe('https://i.scdn.co/i');
        expect(details.music.spotifyId).toBe(SID);
        expect(details.music.appleId).toBeUndefined();
        expect(details.id).toBe(SID);
    });

    it('does not touch other things, nor what is already migrated', () => {
        const { groups } = planGroups({ swrls: [swrl('TMDBMOVIE_1', { title: 'Film' }), swrl(newID, appleDetails)], entries: [], identity });
        expect(groups).toEqual([]);
    });

    it('adds to a shared swrl that already exists, keeping what it has', () => {
        const saved = { ...appleDetails, genres: ['Mine'], music: { appleId: '1', spotifyId: SID } };
        const { groups } = planGroups({ swrls: [swrl(newID, saved), swrl('SPOTIFYALBUM_' + SID, spotifyDetails)], entries: [], identity });
        expect(groups[0].existing.details.genres).toEqual(['Mine']);
        expect(groups[0].details.genres).toEqual(['Mine']);
        expect(groups[0].details.music.spotifyId).toBe(SID);
    });

    it('uses an entry\'s own details when the shared swrl doc is gone', () => {
        const { groups } = planGroups({ swrls: [], entries: [entry('u1', 'ITUNESALBUM_1', { details: appleDetails })], identity });
        expect(groups[0].newID).toBe(newID);
        expect(groups[0].members[0].fromEntry).toBe(true);
    });

    it('skips what has no title', () => {
        const { groups, skipped } = planGroups({ swrls: [swrl('ITUNESALBUM_7', { artist: 'X' })], entries: [], identity });
        expect(groups).toEqual([]);
        expect(skipped.map(s => s.id)).toEqual(['ITUNESALBUM_7']);
    });

    it('joins podcasts by title, but keeps a different podcast with the same title apart', () => {
        const a = swrl('ITUNESPODCAST_1', { id: '1', title: 'Stories', author: 'Alice Smith', links: [] });
        const b = swrl('ITUNESPODCAST_2', { id: '2', title: 'Stories', author: 'Bob Jones', links: [] });
        const s = swrl('SPOTIFYSHOW_' + SID, { id: SID, title: 'Stories', links: [] }); // no publisher on Spotify
        const { groups, skipped } = planGroups({ swrls: [b, a, s], entries: [], identity });
        expect(groups).toHaveLength(1);
        expect(groups[0].members.map(m => m.id)).toEqual(['ITUNESPODCAST_1', 'SPOTIFYSHOW_' + SID]);
        expect(skipped.map(x => x.id)).toEqual(['ITUNESPODCAST_2']);
    });

    it('gives a shared title to the podcast more people have saved, whatever its id', () => {
        const few = swrl('ITUNESPODCAST_9', { id: '9', title: 'Stories', author: 'Alice Smith', links: [] }, { laterCount: 1 });
        const many = swrl('ITUNESPODCAST_10', { id: '10', title: 'Stories', author: 'Bob Jones', links: [] }, { laterCount: 5, doneCount: 2 });
        const { groups, skipped } = planGroups({ swrls: [few, many], entries: [], identity });
        expect(groups[0].members.map(m => m.id)).toEqual(['ITUNESPODCAST_10']);
        expect(skipped.map(x => x.id)).toEqual(['ITUNESPODCAST_9']);
    });

    it('is the same plan when run again after a copy (idempotent inputs)', () => {
        const swrls = [swrl('ITUNESALBUM_1', appleDetails), swrl('SPOTIFYALBUM_' + SID, spotifyDetails)];
        const first = planGroups({ swrls, entries: [], identity });
        const again = planGroups({ swrls: [...swrls, { id: newID, data: { swrlID: newID, type: 5, category: 3, details: first.groups[0].details } }], entries: [], identity });
        expect(again.groups[0].newID).toBe(first.groups[0].newID);
        expect(again.groups[0].details).toEqual(first.groups[0].details);
    });
});

describe('one user\'s merged entry', () => {
    const base = { uid: 'u1', newID, type: 5, category: 3, details: { title: 'Antimai' } };

    it('copies a single entry, under the new id', () => {
        const e = mergeEntries({ ...base, sources: [{ later: true, done: false, loved: true, visibility: 'public', visibilityOverride: true, added: stamp(5), updated: stamp(9) }] });
        expect(e).toMatchObject({ swrlID: newID, uid: 'u1', later: true, loved: true, done: false, deleted: false, visibility: 'public', visibilityOverride: true });
        expect(e.added.ms).toBe(5);
        expect(e.updated.ms).toBe(9);
    });

    it('is on the list and loved if either copy was, done if either was', () => {
        const e = mergeEntries({ ...base, sources: [{ later: true, visibility: 'friends' }, { done: true, loved: true, visibility: 'friends' }] });
        expect(e).toMatchObject({ later: true, done: true, loved: true, deleted: false });
        expect(e.inProgress).toBe(false); // done clears in progress
    });

    it('is removed only when every copy was', () => {
        expect(mergeEntries({ ...base, sources: [{ later: true, deleted: true }, { done: true, deleted: true }] }))
            .toMatchObject({ deleted: true, later: true, done: true });
        const e = mergeEntries({ ...base, sources: [{ later: true, deleted: true }, { done: true }] });
        expect(e).toMatchObject({ deleted: false, done: true, later: false });
    });

    it('keeps the most private visibility, an override if any, the earliest added and latest updated', () => {
        const e = mergeEntries({ ...base, sources: [
            { later: true, visibility: 'public', added: stamp(10), updated: stamp(20) },
            { later: true, visibility: 'private', visibilityOverride: true, added: stamp(5), updated: stamp(30) }] });
        expect(e).toMatchObject({ visibility: 'private', visibilityOverride: true });
        expect(e.added.ms).toBe(5);
        expect(e.updated.ms).toBe(30);
    });

    it('keeps in progress only while on the list and not done, and my genres together', () => {
        const e = mergeEntries({ ...base, sources: [{ later: true, inProgress: true, genresAdded: ['a'] }, { later: true, genresAdded: ['a', 'b'], genresRemoved: ['c'] }] });
        expect(e.inProgress).toBe(true);
        expect(e.genresAdded).toEqual(['a', 'b']);
        expect(e.genresRemoved).toEqual(['c']);
    });

    it('never has an undefined field (Firestore refuses them)', () => {
        const e = mergeEntries({ ...base, sources: [{ later: true }] });
        expect(Object.values(e).some(v => v === undefined)).toBe(false);
        expect(e.visibility).toBe('friends');
    });

    it('can merge into an entry already under the new id', () => {
        const e = mergeEntries({ ...base, sources: [{ later: true, visibility: 'friends' }, { swrlID: newID, done: true, visibility: 'friends' }] });
        expect(e).toMatchObject({ later: true, done: true });
    });
});

describe('details merge', () => {
    it('has no track or episode lists to save', () => {
        const d = mergeDetails([{ service: 'apple', serviceId: '1', details: { ...appleDetails, music: { tracks: [{ name: 'x' }], episodes: [], kind: 'Album' } } }]);
        expect(d.music.tracks).toBeUndefined();
        expect(d.music.kind).toBe('Album');
    });
});
