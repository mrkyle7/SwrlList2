import { describe, it, expect } from 'vitest';
import { cleanTitle, compareTitles, guessLink, linkDetails, linkFrom, linkMatches, linkSwrlID, pageKey, publicUrl, runIn, unreadPage } from '../src/model/linkPage';
import { linkHeading, linkHint } from '../src/model/linkWords';
import { Details } from '../src/model/details';
import { Swrl } from '../src/model/swrl';
import { LINK, swrlKind } from '../src/constants/Type';
import { GO } from '../src/constants/Category';
import { linkSwrl } from '../src/search/linkLookup';

const LTD = {
    url: 'https://www.londontheatredirect.com/experience/larger-than-life-tickets',
    site: 'London Theatre Direct',
    title: 'Larger Than Life: Starring Wallace and Gromit, Shaun and More Tickets | London Theatre Direct',
    description: 'Celebrate the 50th anniversary of Aardman in this immersive experience. Booking until 21 February 2027.',
    image: 'https://img.example/ltl.jpg', ogType: 'activity', things: []
};

/** @param {string} url @param {Object} [facts] */
const page = (url, facts = {}) => guessLink({ url, things: [], ...facts });

describe('guessing what a page is', () => {
    it('an exhibition from a ticket site, with its town and dates', () => {
        const guess = guessLink(LTD);
        expect(guess).toMatchObject({ categoryID: 7, confidence: 'sure', title: 'Larger Than Life: Starring Wallace and Gromit, Shaun and More', town: 'London', end: '2027-02-21' });
    });
    it('believes the page\'s own data first', () => {
        const guess = page('https://example.com/x', { title: 'Dishoom | Book a table', things: [{ types: ['Restaurant'], name: 'Dishoom', town: 'Manchester', genres: ['Indian'] }] });
        expect(guess).toMatchObject({ categoryID: 6, title: 'Dishoom', town: 'Manchester', confidence: 'sure' });
        expect(guess.kinds[6]).toBe('Restaurant');
        expect(page('https://cinema.example/whats-on/dune', { things: [{ types: ['Movie'], name: 'Dune' }] }).categoryID).toBe(1);
        expect(page('https://shop.example/p/1', { things: [{ types: ['Product', 'Book'], name: 'Piranesi', by: 'Susanna Clarke' }] })).toMatchObject({ categoryID: 2, by: 'Susanna Clarke' });
    });
    it.each([
        ['https://www.netflix.com/gb/title/81767635', { title: 'Watch Ripley | Netflix Official Site', site: 'Netflix' }, 1, 'Ripley'],
        ['https://www.waterstones.com/book/orbital/samantha-harvey/9781529922936', { title: 'Orbital by Samantha Harvey | Waterstones' }, 2, 'Orbital by Samantha Harvey'],
        ['https://bigthief.bandcamp.com/album/double-infinity', { title: 'Double Infinity, by Big Thief', ogType: 'album' }, 3, 'Double Infinity, by Big Thief'],
        ['https://www.nintendo.com/en-gb/Games/Nintendo-Switch-games/Hades-1.html', { title: 'Hades | Nintendo Switch games | Games | Nintendo' }, 4, 'Hades'],
        ['https://www.opentable.co.uk/r/padella-london', { title: 'Padella Restaurant - London' }, 6, 'Padella Restaurant'],
        ['https://www.theguardian.com/science/2026/dec/01/why-we-sleep', { title: 'Why we sleep', ogType: 'article', site: 'the Guardian' }, 2, 'Why we sleep'],
        ['https://www.tate.org.uk/whats-on/tate-modern/hockney', { title: 'Hockney | Tate Modern', site: 'Tate' }, 7, 'Hockney'],
        ['https://www.youtube.com/watch?v=abc', { title: 'How bridges work', ogType: 'video.other', things: [{ types: ['VideoObject'], name: 'How bridges work' }] }, 1, 'How bridges work']
    ])('%s', (url, facts, categoryID, title) => {
        const guess = page(url, facts);
        expect(guess.categoryID).toBe(categoryID);
        expect(guess.title).toBe(title);
    });
    it('says so when it does not know', () => {
        const guess = page('https://example.com/about-us', { title: 'Something nice' });
        expect(guess.categoryID).toBe(undefined);
        expect(guess.confidence).toBe('unsure');
        expect(linkHint(guess, undefined, false)).toBe('Pick where it belongs on your lists.');
        expect(linkHint(guess, 7, false)).toContain('best guess is Go');
        expect(linkHint(guess, 7, true)).toBe('');
    });
    it('uses the address, and what was shared, when the page cannot be read', () => {
        const url = 'https://www.ticketmaster.co.uk/larger-than-life-tickets/artist/5760077';
        expect(guessLink(unreadPage(url))).toMatchObject({ title: 'Larger than life', categoryID: 7, unread: true });
        expect(guessLink(unreadPage(url), 'Larger Than Life at Lightroom').title).toBe('Larger Than Life at Lightroom');
        expect(guessLink(unreadPage('https://example.com/')).title).toBe('');
    });
});

describe('titles and dates', () => {
    it('leaves out the site and the sales talk', () => {
        expect(cleanTitle('Buy tickets for Hamilton | Victoria Palace | ATG Tickets', 'ATG Tickets', 'atgtickets.com')).toBe('Hamilton');
        expect(cleanTitle('Spider-Man: Brand New Day – review', 'the Guardian', 'theguardian.com')).toBe('Spider-Man: Brand New Day');
        expect(cleanTitle('Tickets', '', 'example.com')).toBe('Tickets');
    });
    it('reads a run written in words', () => {
        expect(runIn('14 Oct 2026 - 21 Feb 2027')).toEqual({ start: '2026-10-14', end: '2027-02-21' });
        expect(runIn('Booking until Sunday 21st February 2027')).toEqual({ end: '2027-02-21' });
        expect(runIn('until 4 January')).toEqual({});
    });
});

describe('one page, one swrl', () => {
    it('ignores how the link was shared', () => {
        const key = pageKey('https://example.com/a');
        ['https://www.example.com/a/', 'http://m.example.com/a?utm_source=x&fbclid=1#top', 'https://example.com/a?ref=share'].forEach(link => expect(pageKey(link)).toBe(key));
        expect(pageKey('https://example.com/a?id=2')).not.toBe(key);
        expect(pageKey('https://youtu.be/abc?si=1')).toBe(pageKey('https://www.youtube.com/watch?v=abc&t=3'));
        expect(pageKey('javascript:alert(1)')).toBe('');
    });
    it('never saves what could open someone\'s account or booking', () => {
        expect(publicUrl('https://x.com/a?id=1&token=abc&email=a%40b.c&utm_medium=y#z')).toBe('https://x.com/a?id=1');
        expect(guessLink({ ...LTD, url: LTD.url + '?booking_id=77' }).url).toBe(LTD.url);
    });
    it('gives a corrected title or category its own id, so nobody else\'s changes', () => {
        const id = linkSwrlID(LTD.url, 7, 'Larger Than Life');
        expect(id).toMatch(/^LINK_7_larger-than-life_[a-z0-9]+$/);
        expect(id).toMatch(/^[\w.~:-]{1,200}$/);
        expect(linkSwrlID(LTD.url + '?utm_source=a', 7, 'larger than life ')).toBe(id);
        expect(linkSwrlID(LTD.url, 1, 'Larger Than Life')).not.toBe(id);
        expect(linkSwrlID(LTD.url, 7, 'Aardman')).not.toBe(id);
        expect(linkSwrlID(LTD.url, 7, '東京')).toMatch(/^LINK_7_[a-z0-9]+$/);
    });
    it('knows a link in a box from words', () => {
        expect(linkFrom(' https://example.com/x ')).toBe('https://example.com/x');
        expect(linkFrom('www.example.com/x')).toBe('https://www.example.com/x');
        ['Dune', 'https://', 'http://localhost/x', 'see https://example.com', 'M*A*S*H', 'www.', 'javascript:alert(1)'].forEach(text => expect(linkFrom(text), text).toBe(undefined));
    });
    it('saves and reads back, with nothing undefined for Firestore', () => {
        const swrl = linkSwrl(guessLink(LTD), 7, 'Larger Than Life');
        const data = swrl.toPartialFireStoreData();
        expect(JSON.parse(JSON.stringify(data))).toEqual(data);
        const back = Swrl.fromFirestore(data);
        expect(back.type).toBe(LINK);
        expect(back.category).toBe(GO);
        expect(back.details.page).toMatchObject({ key: pageKey(LTD.url), titleKey: 'larger than life' });
        expect(back.details.show).toMatchObject({ town: 'London', end: '2027-02-21' });
        expect(swrlKind(back.type, back.details)).toBe(guessLink(LTD).kinds[7]);
        // as something else: none of Go's facts
        expect(linkDetails(guessLink(LTD), 1, 'Larger Than Life').show).toBe(undefined);
    });
});

describe('finding the same thing', () => {
    /** @param {string} id @param {string} title @param {number} category @param {Object} [extra] */
    const known = (id, title, category, extra = {}) => ({ swrlID: id, category: { id: category }, details: Object.assign(Details.fromJSON({ id, title, imageUrl: '' }), extra) });
    const guess = guessLink(LTD);
    const title = guess.title;
    const none = () => false;

    it('compares titles the way people do', () => {
        expect(compareTitles('Larger Than Life', title)).toBe('same');
        expect(compareTitles('The Lion King', 'Lion King')).toBe('same');
        expect(compareTitles('Dune', 'Dune: Part Two')).toBe(undefined);
        expect(compareTitles('Dune Part Two', 'Dune: Part Two')).toBe('same');
        expect(compareTitles('Life', 'Larger Than Life')).toBe(undefined);
    });
    it('puts mine first, then our sources, then other saved pages', () => {
        const found = linkMatches(guess, title, 7, [
            known('LINK_7_x', 'Larger Than Life', 7), known('DTEVENT_1', 'Larger Than Life', 7),
            known('TMDBMOVIE_2', 'Larger Than Life', 1), known('DTEVENT_3', 'Hamilton', 7), known('DTEVENT_1', 'Larger Than Life', 7)
        ], none);
        expect(found.map(item => [item.swrl.swrlID, item.match])).toEqual([['DTEVENT_1', 'same'], ['LINK_7_x', 'same'], ['TMDBMOVIE_2', 'maybe']]);
        expect(linkHeading(found)).toBe('We already know this one');
        expect(linkHeading(linkMatches(guess, title, 7, [known('LINK_7_x', 'Larger Than Life', 7)], () => true))).toBe('You already have this');
    });
    it('the same page is the same thing whatever it was called', () => {
        const saved = known('LINK_7_y', 'Aardman show', 7, { page: { key: pageKey(LTD.url) } });
        expect(linkMatches(guess, title, 7, [saved], none)[0].match).toBe('same');
    });
    it('only asks about a remake, another town, and never offers another author\'s book', () => {
        const film = page('https://x.example/film/dune', { things: [{ types: ['Movie'], name: 'Dune', year: '2021' }] });
        expect(linkMatches(film, 'Dune', 1, [known('A', 'Dune', 1, { releaseYear: '1984' })], none)[0].match).toBe('maybe');
        expect(linkMatches(film, 'Dune', 1, [known('A', 'Dune', 1, { releaseYear: '2021' })], none)[0].match).toBe('same');
        expect(linkMatches(guess, title, 7, [known('B', 'Larger Than Life', 7, { show: { town: 'Leeds' } })], none)[0].match).toBe('maybe');
        const book = page('https://x.example/book/dune', { things: [{ types: ['Book'], name: 'Emma', by: 'Jane Austen' }] });
        expect(linkMatches(book, 'Emma', 2, [known('C', 'Emma', 2, { author: 'Someone Else' })], none)).toEqual([]);
    });
});
