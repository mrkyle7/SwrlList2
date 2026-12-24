import { describe, it, expect, beforeEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
// @ts-ignore CommonJS module shared with server.js
import mcp from '../serverlib/mcp.js';
// @ts-ignore CommonJS module shared with server.js
import auth from '../serverlib/auth.js';
import * as lib from '../src/mcp/swrlLib.js';
import { guessLink } from '../src/model/linkPage.js';
import { linkSwrl } from '../src/search/linkLookup.js';
import { pickWeighted as appPickWeighted, SWRLED_WEIGHT } from '../src/model/taste.js';
import { FakeFirestore, FakeTimestamp, fakeFieldValue } from './fakeAdminFirestore.js';

const ALL_SCOPES = ['swrls:read', 'swrls:write', 'swrls:social'];

const details = (id, title, extra = {}) => ({ id, title, imageUrl: 'https://image.example/' + id + '.jpg', ...extra });

/**
 * @param {string} uid
 * @param {string} swrlID
 * @param {number} type
 * @param {number} category
 * @param {Object} flags
 * @param {number} updated
 */
const entry = (uid, swrlID, type, category, flags, updated) => ({
    swrlID, uid, type, category, details: details(swrlID, 'Title ' + swrlID),
    later: false, inProgress: false, done: false, loved: false, deleted: false,
    visibility: 'friends', visibilityOverride: false,
    added: new FakeTimestamp(Date.UTC(2025, 0, 1)), updated: new FakeTimestamp(updated), ...flags
});

function seed() {
    return new FakeFirestore({
        'swrlers/alice': { uid: 'alice', displayName: 'Alice', defaultVisibility: 'private' },
        'swrlers/bob': { uid: 'bob', displayName: 'Bob' },
        'swrlers/carol': { uid: 'carol', displayName: 'Carol' },
        'swrlers/carol2': { uid: 'carol2', displayName: 'carol' },
        'swrlers/dave': { uid: 'dave', displayName: 'Dave' },
        'swrlers/alice/friends/bob': { uid: 'bob' },
        'swrlers/alice/friends/carol': { uid: 'carol' },
        'swrlers/bob/friends/alice': { uid: 'alice' },
        'swrlers/alice/listEntries/TMDBMOVIE_1': entry('alice', 'TMDBMOVIE_1', 1, 1, { later: true }, 1000),
        'swrlers/alice/listEntries/TMDBTV_2': entry('alice', 'TMDBTV_2', 2, 1, { later: true, inProgress: true }, 2000),
        'swrlers/alice/listEntries/OPENLIBRARY-ISBN_3': entry('alice', 'OPENLIBRARY-ISBN_3', 3, 2, { done: true, loved: true }, 3000),
        'swrlers/alice/listEntries/TMDBMOVIE_4': entry('alice', 'TMDBMOVIE_4', 1, 1, { later: true }, 4000),
        'swrlers/alice/listEntries/TMDBMOVIE_5': entry('alice', 'TMDBMOVIE_5', 1, 1, { deleted: true }, 5000),
        'swrlers/bob/listEntries/TMDBMOVIE_9': entry('bob', 'TMDBMOVIE_9', 1, 1, { later: true }, 9000),
        'swrlers/alice/labels/TMDBMOVIE_1': { labels: ['Comedy', 'With kids'] },
        'swrls/TMDBMOVIE_4': { swrlID: 'TMDBMOVIE_4', type: 1, category: 1, details: details('TMDBMOVIE_4', 'Shared title'), laterCount: 3 },
        'recommendations/r1': { from: 'bob', to: ['alice'], swrlID: 'TMDBMOVIE_4', message: 'Watch it', created: new FakeTimestamp(10) },
        'recommendations/r2': { from: 'bob', to: ['dave'], swrlID: 'TMDBMOVIE_1', message: '', created: new FakeTimestamp(11) }
    });
}

const searchResults = [
    { swrlID: 'TMDBMOVIE_100', type: 1, category: 1, details: details('100', 'Alien', { releaseYear: '1979', director: 'Ridley Scott' }) },
    { swrlID: 'TMDBMOVIE_1', type: 1, category: 1, details: details('1', 'Already mine') },
    { swrlID: 'bad/id', type: 1, category: 1, details: details('x', 'Bad') }
];

/**
 * @param {FakeFirestore} db
 * @param {string[]} scopes
 * @param {Object} [extra]
 */
function context(db, scopes, extra = {}) {
    return {
        db, uid: 'alice', scopes, lib, fieldValue: fakeFieldValue,
        search: async () => ({ results: searchResults, failed: [] }),
        random: () => 0, socialLimit: new mcp.DailyCounter(50), ...extra
    };
}

/** @param {any} ctx */
async function connect(ctx) {
    const server = mcp.buildServer(ctx, 'test');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientTransport);
    return client;
}

/**
 * @param {Client} client
 * @param {string} name
 * @param {Object} args
 */
async function call(client, name, args = {}) {
    const result = /** @type {any} */ (await client.callTool({ name, arguments: args }));
    const text = result.content[0].text;
    return result.isError ? { error: text } : JSON.parse(text);
}

/** Every write stays inside the caller's own data, the shared swrl docs or a recommendation they send. */
function expectOnlyOwnWrites(db) {
    db.writes.forEach(write => {
        expect(write.path.startsWith('swrlers/alice/') || write.path.startsWith('swrls/') || write.path.startsWith('recommendations/'), write.path).toBe(true);
    });
}

/** No write to a shared swrl ever carries a uid, a legacy array or a count. */
function expectCleanSharedWrites(db) {
    db.writes.filter(write => write.path.startsWith('swrls/')).forEach(write => {
        ['laterCount', 'doneCount', 'lovedCount', 'later', 'done', 'deleted', 'loved', 'isRecommended', 'uid']
            .forEach(field => expect(write.data, field).not.toHaveProperty(field));
    });
}

describe('scopes', () => {
    it('a token sees only the tools its scopes allow', async () => {
        const db = seed();
        const names = async (scopes) => (await (await connect(context(db, scopes))).listTools()).tools.map(t => t.name).sort();
        expect(await names(['swrls:read'])).toEqual(['get_my_list', 'look_up_link', 'pick_three_for_me', 'search_media']);
        expect(await names(['swrls:write'])).toEqual(['add_swrl', 'update_swrl_status']);
        expect(await names(['swrls:social'])).toEqual(['list_friends', 'swrl_to_friend']);
        expect(await names(ALL_SCOPES)).toHaveLength(8);
    });

    it('and cannot call the others, even directly', async () => {
        const db = seed();
        const addSwrl = mcp.TOOLS.find(t => t.name === 'add_swrl');
        const result = await mcp.runTool(addSwrl, context(db, ['swrls:read']), { swrlID: 'TMDBMOVIE_100' });
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('swrls:write');
        expect(db.writes).toEqual([]);
    });

    it('marks swrling to a friend as destructive and the reads as read-only', async () => {
        const tools = (await (await connect(context(seed(), ALL_SCOPES))).listTools()).tools;
        const byName = Object.fromEntries(tools.map(t => [t.name, t]));
        expect(byName.swrl_to_friend.annotations).toMatchObject({ destructiveHint: true, readOnlyHint: false });
        ['search_media', 'look_up_link', 'get_my_list', 'pick_three_for_me', 'list_friends'].forEach(name => expect(byName[name].annotations.readOnlyHint).toBe(true));
    });

    it('no tool takes a uid', () => {
        mcp.TOOLS.forEach(tool => {
            Object.keys(tool.config.inputSchema).forEach(key => expect(key.toLowerCase()).not.toMatch(/uid|userid|user_id/));
        });
    });
});

describe('look_up_link', () => {
    const URL = 'https://tickets.example/experience/larger-than-life?utm_source=x';
    const guess = guessLink({ url: URL, title: 'Larger Than Life tickets', site: 'Tickets', things: [{ types: ['ExhibitionEvent'], name: 'Larger Than Life', town: 'London' }] });
    const page = linkSwrl(guess, 7, guess.title).toPartialFireStoreData();
    const theirs = { swrlID: 'DTEVENT_1', type: 9, category: 7, details: { ...details('1', 'Larger Than Life'), show: { kind: 'Exhibition', town: 'London' } } };
    const looking = (found) => ({ lookUpLink: async () => ({ guess, categoryId: 7, page, candidates: [], ...found }) });

    it('gives the page a swrlID that add_swrl takes, with details only from the page', async () => {
        const db = seed();
        const client = await connect(context(db, ALL_SCOPES, looking({})));
        const answer = await call(client, 'look_up_link', { url: URL, title: 'Injected' });
        expect(answer.page).toMatchObject({ title: 'Larger Than Life', category: 'Go', type: 'Exhibition', onMyList: 'Not on list', categoryConfidence: 'sure', link: 'https://tickets.example/experience/larger-than-life' });
        expect(answer.next).toContain('add_swrl');
        expect(await call(client, 'add_swrl', { swrlID: answer.page.swrlID })).toMatchObject({ added: true, status: 'Later' });
        expect(db.data('swrls/' + answer.page.swrlID).details.title).toBe('Larger Than Life');
        expectOnlyOwnWrites(db);
        expectCleanSharedWrites(db);
        // and again: nothing to add
        expect((await call(client, 'look_up_link', { url: URL })).next).toContain('already on the list');
    });

    it('prefers the same thing from a source, and says when it is mine', async () => {
        const db = seed();
        const client = await connect(context(db, ALL_SCOPES, looking({ candidates: [theirs] })));
        const answer = await call(client, 'look_up_link', { url: URL });
        expect(answer.alreadyKnown[0]).toMatchObject({ swrlID: 'DTEVENT_1', match: 'probably the same', onMyList: 'Not on list' });
        expect(answer.next).toContain('DTEVENT_1');
        await call(client, 'add_swrl', { swrlID: 'DTEVENT_1' });
        expect((await call(client, 'look_up_link', { url: URL })).next).toBe('It is already on the list as DTEVENT_1: nothing to add.');
    });

    it('finds what someone else saved from that page, but never whose it is', async () => {
        const db = seed();
        db.store.set('swrls/LINK_7_other', { ...page, swrlID: 'LINK_7_other', details: { ...page.details, title: 'Aardman show' } });
        const answer = await call(await connect(context(db, ['swrls:read'], looking({}))), 'look_up_link', { url: URL });
        expect(answer.alreadyKnown).toHaveLength(1);
        expect(answer.alreadyKnown[0].swrlID).toBe('LINK_7_other');
        expect(JSON.stringify(answer)).not.toContain('bob');
    });

    it('asks when it cannot tell, and says what is wrong', async () => {
        const db = seed();
        const unknown = await call(await connect(context(db, ALL_SCOPES, looking({ page: undefined, categoryId: undefined }))), 'look_up_link', { url: URL });
        expect(unknown.next).toContain('with a category');
        const client = await connect(context(db, ALL_SCOPES, { lookUpLink: async () => { throw new Error('secret detail'); } }));
        expect((await call(client, 'look_up_link', { url: 'Dune' })).error).toContain('https://');
        expect((await call(client, 'look_up_link', { url: URL })).error).not.toContain('secret');
        expect((await call(client, 'search_media', { query: URL, category: 'Go' })).error).toContain('look_up_link');
    });

    it('an exact link is that very thing', async () => {
        const answer = await call(await connect(context(seed(), ALL_SCOPES, { lookUpLink: async () => ({ exact: searchResults[0], candidates: [] }) })), 'look_up_link', { url: 'https://www.imdb.com/title/tt0078748/' });
        expect(answer.bestMatch).toMatchObject({ swrlID: 'TMDBMOVIE_100', match: 'exact', onMyList: 'Not on list' });
    });
});

describe('search_media', () => {
    it('returns results with swrlIDs and whether they are on my list, and remembers them', async () => {
        const db = seed();
        const client = await connect(context(db, ['swrls:read']));
        const answer = await call(client, 'search_media', { query: 'alien', category: 'Watch' });
        expect(answer.results).toEqual([
            { swrlID: 'TMDBMOVIE_100', category: 'Watch', type: 'film', title: 'Alien', year: '1979', by: 'Ridley Scott',
                imageUrl: 'https://image.example/100.jpg', onMyList: 'Not on list' },
            { swrlID: 'TMDBMOVIE_1', category: 'Watch', type: 'film', title: 'Already mine', imageUrl: 'https://image.example/1.jpg', onMyList: 'Later' }
        ]);
        const cache = db.data('swrlers/alice/mcp/searchResults');
        expect(cache.results.map(r => r.swrlID)).toEqual(['TMDBMOVIE_100', 'TMDBMOVIE_1']);
        expectOnlyOwnWrites(db);
    });

    it('asks where for Eat and Go, and says which sources failed', async () => {
        const db = seed();
        const client = await connect(context(db, ['swrls:read'], { search: async () => ({ results: [], failed: ['board games'] }) }));
        expect((await call(client, 'search_media', { query: 'pizza', category: 'Eat' })).error).toContain('where');
        const answer = await call(client, 'search_media', { query: 'catan', category: 'Play' });
        expect(answer).toMatchObject({ results: [], unavailable: ['board games'] });
    });

    it('searches the app\'s categories through the app\'s own code', async () => {
        const calls = [];
        const realFetch = globalThis.fetch;
        lib.setApiBase('http://swrl.test');
        globalThis.fetch = /** @type {any} */ (async (url) => {
            calls.push(String(url));
            return new Response(JSON.stringify({ results: [{ id: 7, title: 'Dune', release_date: '2021-09-15', poster_path: '/d.jpg' }] }), { status: 200 });
        });
        try {
            // the vitest copy uses the real fetch with relative URLs: only the bundle swaps it for loopbackFetch
            const { loopbackFetch } = await import('../src/mcp/loopbackFetch.js');
            expect(String((await loopbackFetch('/api/v1/x'), calls.pop()))).toBe('http://swrl.test/api/v1/x');
            calls.length = 0;
            globalThis.fetch = /** @type {any} */ (async (url) => {
                calls.push(String(url));
                return new Response(JSON.stringify({ results: [{ id: 7, title: 'Dune', release_date: '2021-09-15', poster_path: '/d.jpg' }] }), { status: 200 });
            });
            const answer = await lib.searchMedia({ categoryId: 1, query: 'dune' });
            expect(calls.sort()).toEqual(['/api/v1/tmdb/search/movie?query=dune', '/api/v1/tmdb/search/tv?query=dune']);
            expect(answer.results[0]).toMatchObject({ swrlID: 'TMDBMOVIE_7', type: 1, category: 1, details: { title: 'Dune', releaseYear: '2021' } });
            await expect(lib.searchMedia({ categoryId: 6, query: 'pizza' })).rejects.toThrow('where');
        } finally {
            globalThis.fetch = realFetch;
        }
    });
});

describe('get_my_list', () => {
    it('lists my own entries, newest first, without removed ones or anyone else\'s', async () => {
        const client = await connect(context(seed(), ['swrls:read']));
        const answer = await call(client, 'get_my_list', {});
        expect(answer.total).toBe(4);
        expect(answer.items.map(i => i.swrlID)).toEqual(['TMDBMOVIE_4', 'OPENLIBRARY-ISBN_3', 'TMDBTV_2', 'TMDBMOVIE_1']);
        expect(answer.items[0]).toMatchObject({ status: 'Later', swrledToYouBy: ['Bob'], visibility: 'friends' });
        expect(answer.items[3]).toMatchObject({ labels: ['Comedy', 'With kids'] });
    });

    it('filters by category, status, labels and what was swrled to me', async () => {
        const client = await connect(context(seed(), ['swrls:read']));
        const ids = async (args) => (await call(client, 'get_my_list', args)).items.map(i => i.swrlID);
        expect(await ids({ category: 'Read' })).toEqual(['OPENLIBRARY-ISBN_3']);
        expect(await ids({ status: 'In progress' })).toEqual(['TMDBTV_2']);
        expect(await ids({ status: 'Later' })).toEqual(['TMDBMOVIE_4', 'TMDBMOVIE_1']);
        expect(await ids({ status: 'Loved' })).toEqual(['OPENLIBRARY-ISBN_3']);
        expect(await ids({ status: 'Done' })).toEqual(['OPENLIBRARY-ISBN_3']);
        expect(await ids({ labels: ['comedy'] })).toEqual(['TMDBMOVIE_1']);
        expect(await ids({ swrledToMe: true })).toEqual(['TMDBMOVIE_4']);
        expect(await ids({ limit: 1 })).toEqual(['TMDBMOVIE_4']);
    });

    it('ignores a uid slipped into the arguments', async () => {
        const client = await connect(context(seed(), ['swrls:read']));
        const answer = await call(client, 'get_my_list', { uid: 'bob', userId: 'bob' });
        expect(answer.items.map(i => i.swrlID)).not.toContain('TMDBMOVIE_9');
    });
});

describe('pick_three_for_me', () => {
    it('uses the app\'s picker and weight', () => {
        expect(lib.pickWeighted).toBe(appPickWeighted);
        expect(lib.SWRLED_WEIGHT).toBe(SWRLED_WEIGHT);
        expect(SWRLED_WEIGHT).toBe(3);
    });

    it('picks only what is on the list and not started, swrls from friends first', async () => {
        // random 0 always takes the first candidate in the pool: weights decide nothing here, so check the pool
        const client = await connect(context(seed(), ['swrls:read'], { random: () => 0.99 }));
        const answer = await call(client, 'pick_three_for_me', { category: 'Watch' });
        expect(answer.picks.map(p => p.swrlID).sort()).toEqual(['TMDBMOVIE_1', 'TMDBMOVIE_4']);
        expect(answer.picks.find(p => p.swrlID === 'TMDBMOVIE_4').why).toBe('Swrled by Bob');
        expect(answer.picks.find(p => p.swrlID === 'TMDBMOVIE_1').why).toBe('On your list since Jan 2025');
    });

    it('weights a swrl from a friend three to one', async () => {
        // two candidates: TMDBMOVIE_1 (weight 1) then TMDBMOVIE_4 (weight 3); a roll under 1/4 takes the first
        const first = async (roll) => (await call(await connect(context(seed(), ['swrls:read'], { random: () => roll })),
            'pick_three_for_me', { category: 'Watch' })).picks[0].swrlID;
        expect(await first(0.24)).toBe('TMDBMOVIE_1');
        expect(await first(0.26)).toBe('TMDBMOVIE_4');
    });

    it('narrows by type, labels and swrled only', async () => {
        const client = await connect(context(seed(), ['swrls:read']));
        expect((await call(client, 'pick_three_for_me', { type: 'TV show' })).picks).toEqual([]);
        expect((await call(client, 'pick_three_for_me', { labels: ['With kids'] })).picks.map(p => p.swrlID)).toEqual(['TMDBMOVIE_1']);
        expect((await call(client, 'pick_three_for_me', { swrledOnly: true })).picks.map(p => p.swrlID)).toEqual(['TMDBMOVIE_4']);
        expect((await call(client, 'pick_three_for_me', { category: 'Eat' })).note).toContain('Add a few things');
    });
});

describe('add_swrl', () => {
    it('refuses something it has not seen in a search or saved', async () => {
        const db = seed();
        const client = await connect(context(db, ALL_SCOPES));
        expect((await call(client, 'add_swrl', { swrlID: 'TMDBMOVIE_404' })).error).toContain('search_media');
        expect((await call(client, 'add_swrl', { swrlID: '../../swrlers/bob' })).error).toContain('not a swrlID');
        expect(db.writes).toEqual([]);
    });

    it('adds a search result with my default visibility, a note and labels, as the app would', async () => {
        const db = seed();
        const client = await connect(context(db, ALL_SCOPES));
        await call(client, 'search_media', { query: 'alien', category: 'Watch' });
        const answer = await call(client, 'add_swrl', { swrlID: 'TMDBMOVIE_100', note: 'Scary!', labels: ['Sci-fi', ' sci-fi '], uid: 'bob' });
        expect(answer).toMatchObject({ swrlID: 'TMDBMOVIE_100', title: 'Alien', added: true, status: 'Later', visibility: 'private', labels: ['Sci-fi'], noteAdded: true });
        expect(db.data('swrlers/alice/listEntries/TMDBMOVIE_100')).toMatchObject({
            swrlID: 'TMDBMOVIE_100', uid: 'alice', type: 1, category: 1, later: true, inProgress: false, done: false, loved: false,
            deleted: false, visibility: 'private', visibilityOverride: false, details: { title: 'Alien', director: 'Ridley Scott' }
        });
        expect(db.data('swrls/TMDBMOVIE_100')).toMatchObject({ swrlID: 'TMDBMOVIE_100', type: 1, category: 1, details: { title: 'Alien' } });
        expect(db.data('swrlers/alice/labels/TMDBMOVIE_100').labels).toEqual(['Sci-fi']);
        const notes = [...db.store.keys()].filter(path => path.startsWith('swrlers/alice/privateComments/TMDBMOVIE_100/comments/'));
        expect(notes).toHaveLength(1);
        expect(db.data(notes[0])).toMatchObject({ text: 'Scary!' });
        expect(db.store.has('swrlers/bob/listEntries/TMDBMOVIE_100')).toBe(false);
        expectOnlyOwnWrites(db);
        expectCleanSharedWrites(db);
    });

    it('keeps a shared swrl\'s details and counts, and something already on my list where it is', async () => {
        const db = seed();
        const client = await connect(context(db, ALL_SCOPES));
        const answer = await call(client, 'add_swrl', { swrlID: 'TMDBTV_2' });
        expect(answer).toMatchObject({ alreadyOnList: true, status: 'In progress' });
        expect(db.data('swrlers/alice/listEntries/TMDBTV_2')).toMatchObject({ inProgress: true });
        await call(client, 'add_swrl', { swrlID: 'TMDBMOVIE_4' });
        expect(db.data('swrls/TMDBMOVIE_4')).toMatchObject({ laterCount: 3, details: { title: 'Shared title' } });
        // removed before: back on the list
        const back = await call(client, 'add_swrl', { swrlID: 'TMDBMOVIE_5' });
        expect(back).toMatchObject({ added: true, status: 'Later' });
        expect(db.data('swrlers/alice/listEntries/TMDBMOVIE_5')).toMatchObject({ later: true, deleted: false, visibility: 'friends' });
        expectCleanSharedWrites(db);
    });

    it('refuses labels the app would refuse', async () => {
        const client = await connect(context(seed(), ALL_SCOPES));
        expect((await call(client, 'add_swrl', { swrlID: 'TMDBMOVIE_1', labels: ['x'.repeat(31)] })).error).toContain('not a label');
    });
});

describe('update_swrl_status', () => {
    it('sets the same flags as the app\'s buttons', async () => {
        const db = seed();
        const client = await connect(context(db, ['swrls:write']));
        const flags = () => {
            const e = db.data('swrlers/alice/listEntries/TMDBMOVIE_1');
            return { later: e.later, inProgress: e.inProgress, done: e.done, loved: e.loved, deleted: e.deleted };
        };
        expect(await call(client, 'update_swrl_status', { swrlID: 'TMDBMOVIE_1', status: 'In progress' })).toMatchObject({ status: 'In progress' });
        expect(flags()).toEqual({ later: true, inProgress: true, done: false, loved: false, deleted: false });
        expect(await call(client, 'update_swrl_status', { swrlID: 'TMDBMOVIE_1', status: 'Done' })).toMatchObject({ status: 'Done' });
        expect(flags()).toEqual({ later: false, inProgress: false, done: true, loved: false, deleted: false });
        expect(await call(client, 'update_swrl_status', { swrlID: 'TMDBMOVIE_1', status: 'Loved' })).toMatchObject({ status: 'Done', loved: true });
        expect(flags()).toEqual({ later: false, inProgress: false, done: true, loved: true, deleted: false });
        await call(client, 'update_swrl_status', { swrlID: 'TMDBMOVIE_1', status: 'Later' });
        expect(flags()).toEqual({ later: true, inProgress: false, done: false, loved: true, deleted: false });
        await call(client, 'update_swrl_status', { swrlID: 'TMDBMOVIE_1', status: 'Not loved', note: 'Seen half' });
        expect(flags().loved).toBe(false);
        // the shared doc's details were not on file: written once, from my entry
        expect(db.data('swrls/TMDBMOVIE_1')).toMatchObject({ swrlID: 'TMDBMOVIE_1', details: { title: 'Title TMDBMOVIE_1' } });
        expectOnlyOwnWrites(db);
        expectCleanSharedWrites(db);
    });

    it('needs something on my list, and something to change', async () => {
        const client = await connect(context(seed(), ['swrls:write']));
        expect((await call(client, 'update_swrl_status', { swrlID: 'TMDBMOVIE_9', status: 'Done' })).error).toContain('not on your list');
        expect((await call(client, 'update_swrl_status', { swrlID: 'TMDBMOVIE_5', status: 'Done' })).error).toContain('not on your list');
        expect((await call(client, 'update_swrl_status', { swrlID: 'TMDBMOVIE_1' })).error).toContain('status');
    });
});

describe('friends', () => {
    it('lists my friends by display name only', async () => {
        const client = await connect(context(seed(), ['swrls:social']));
        expect(await call(client, 'list_friends')).toEqual({ friends: [{ friendId: 'bob', displayName: 'Bob' }, { friendId: 'carol', displayName: 'Carol' }] });
    });

    it('swrls to friends by id or name, with exactly the fields the app writes', async () => {
        const db = seed();
        const client = await connect(context(db, ['swrls:social']));
        const answer = await call(client, 'swrl_to_friend', { swrlID: 'TMDBMOVIE_1', friends: ['bob', 'CAROL'], message: ' You will love it ' });
        expect(answer).toMatchObject({ sent: true, to: ['Bob', 'Carol'], swrlID: 'TMDBMOVIE_1', message: 'You will love it' });
        const [path] = [...db.store.keys()].filter(p => p.startsWith('recommendations/') && !['recommendations/r1', 'recommendations/r2'].includes(p));
        const recommendation = db.data(path);
        expect(Object.keys(recommendation).sort()).toEqual(['created', 'from', 'message', 'swrlID', 'to']);
        expect(recommendation).toMatchObject({ from: 'alice', to: ['bob', 'carol'], message: 'You will love it', swrlID: 'TMDBMOVIE_1' });
        expect(db.data('swrls/TMDBMOVIE_1').recommendations).toEqual([path.split('/')[1]]);
        expectOnlyOwnWrites(db);
        expectCleanSharedWrites(db);
    });

    it('refuses anyone who is not my friend, and a swrl it does not know', async () => {
        const db = seed();
        const client = await connect(context(db, ['swrls:social']));
        expect((await call(client, 'swrl_to_friend', { swrlID: 'TMDBMOVIE_1', friends: ['dave'] })).error).toContain('not one of your friends');
        expect((await call(client, 'swrl_to_friend', { swrlID: 'TMDBMOVIE_1', friends: ['Dave'] })).error).toContain('not one of your friends');
        expect((await call(client, 'swrl_to_friend', { swrlID: 'NOPE_1', friends: ['bob'] })).error).toContain('search_media');
        expect(db.writes).toEqual([]);
    });

    it('stops after the daily limit', async () => {
        const db = seed();
        const client = await connect(context(db, ['swrls:social'], { socialLimit: new mcp.DailyCounter(1) }));
        expect((await call(client, 'swrl_to_friend', { swrlID: 'TMDBMOVIE_1', friends: ['bob'] })).sent).toBe(true);
        expect((await call(client, 'swrl_to_friend', { swrlID: 'TMDBMOVIE_1', friends: ['bob'] })).error).toContain('today');
    });
});

describe('the /mcp endpoint', () => {
    /** @type {any} */
    let server;
    let base;
    const token = 'swrl_pat_' + 'cd'.repeat(32);

    beforeEach(async () => {
        const express = (await import('express')).default;
        const db = seed();
        db.store.set('apiTokens/' + auth.hashToken(token), { uid: 'alice', scopes: ['swrls:read'], revoked: false });
        const app = express();
        app.use('/mcp', mcp.mcpRouter({ getDb: () => db, fieldValue: fakeFieldValue, getLib: () => lib, version: 'test' }));
        await new Promise(resolve => { server = app.listen(0, () => resolve(undefined)); });
        base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/mcp`;
        return () => new Promise(resolve => server.close(() => resolve(undefined)));
    });

    const post = (body, headers = {}) => fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', ...headers },
        body: JSON.stringify(body)
    });

    it('needs a token', async () => {
        const response = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        expect(response.status).toBe(401);
        expect((await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { Authorization: 'Bearer ' + 'swrl_pat_' + 'ef'.repeat(32) })).status).toBe(401);
    });

    it('answers MCP over HTTP with the tools the token allows', async () => {
        const headers = { Authorization: 'Bearer ' + token };
        const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }, headers);
        expect(init.status).toBe(200);
        expect((await init.json()).result.serverInfo.name).toBe('swrl-list');
        const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, headers);
        const tools = (await list.json()).result.tools.map(t => t.name).sort();
        expect(tools).toEqual(['get_my_list', 'look_up_link', 'pick_three_for_me', 'search_media']);
        const listed = await post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_my_list', arguments: { status: 'Done' } } }, headers);
        const body = await listed.json();
        expect(JSON.parse(body.result.content[0].text).items.map(i => i.swrlID)).toEqual(['OPENLIBRARY-ISBN_3']);
        expect((await fetch(base, { headers })).status).toBe(405);
    });
});
