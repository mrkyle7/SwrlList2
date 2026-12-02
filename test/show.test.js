import { describe, it, expect } from 'vitest';
import { DEFAULT_SHOW_IMAGE, runDates, runEnded, showDetails, showGenres, showKind, showMeta, showsFromSearch, venueMapUrl } from '../src/model/show';
import { Details } from '../src/model/details';

const event = {
    id: '7262347a-a171-983c-3c21-a186002920d0', name: 'ACAPROV The Improvised Musical',
    tags: ['comedy', 'improv', 'musical', 'play', 'theatre'], description: 'An a cappella musical.',
    start: '2026-12-11', end: '2027-12-10', venue: 'Shoreditch Balls', town: 'London', venueCount: 1,
    venues: [{ name: 'Shoreditch Balls', address: '333 Old Street', town: 'London', postcode: 'EC1V 9LE', lat: 51.5, lon: -0.08, booking: 'https://www.datathistle.com/details/x' }]
};

describe('theatre and shows (Go)', () => {
    it('names the kind of show by its most telling tag', () => {
        expect(showKind(['comedy', 'musical', 'theatre'])).toBe('Musical');
        expect(showKind(['play', 'theatre'])).toBe('Theatre');
        expect(showKind(['pantomime', 'kids'])).toBe('Panto');
        expect(showKind(['stand-up'])).toBe('Comedy');
        expect(showKind(['something'])).toBe('Show');
    });
    it('keeps the genres worth showing', () => {
        expect(showGenres(['comedy', 'improv', 'musical', 'theatre', 'lgbt'])).toEqual(['Comedy', 'Improv', 'Musical']);
        expect(showGenres(['pantomime', 'kids', 'theatre'])).toEqual(['Pantomime', 'Family']);
    });
    it('says the run in words', () => {
        const now = new Date('2026-12-02T10:00:00Z');
        expect(runDates('2026-12-11', '2027-12-10', now)).toBe('11 Dec 2026 – 10 Dec 2027');
        expect(runDates('2026-12-11', '2026-12-30', now)).toBe('11 Dec – 30 Dec 2026');
        expect(runDates('2026-11-01', '2027-01-10', now)).toBe('Until 10 Jan 2027');
        expect(runDates('2026-12-11', '2026-12-11', now)).toBe('11 Dec 2026');
        expect(runDates('2026-01-01', '2026-03-01', now)).toBe('Ended 1 Mar 2026');
        expect(runDates(undefined, undefined, now)).toBe('');
        expect(runEnded({ end: '2026-12-01' }, now)).toBe(true);
        expect(runEnded({ end: '2026-12-02' }, now)).toBe(false);
    });
    it('makes a swrl of an event, with a placeholder when it has no picture', () => {
        const details = showDetails(event);
        expect(details.title).toBe('ACAPROV The Improvised Musical');
        expect(details.imageUrl).toBe(DEFAULT_SHOW_IMAGE);
        expect(details.genres).toEqual(['Comedy', 'Improv', 'Musical', 'Play']);
        expect(details.overview).toBe('An a cappella musical.');
        expect(details.links.map(l => l.name)).toEqual(['Book tickets']);
        expect(showMeta(details.show)).toBe('Musical · Shoreditch Balls, London');
        expect(showDetails({ id: 'x', name: ' ' })).toBeUndefined();
    });
    it('never saves the venues (addresses, positions): they are shown live', () => {
        const json = showDetails(event).toJSON();
        expect(json.show).toEqual({ kind: 'Musical', venue: 'Shoreditch Balls', town: 'London', venueCount: 1, start: '2026-12-11', end: '2027-12-10' });
        expect(JSON.stringify(json)).not.toContain('333 Old Street');
        expect(Details.fromJSON(json).show.kind).toBe('Musical');
    });
    it('takes each show once from a search', () => {
        // @ts-ignore an event with no name is skipped
        expect(showsFromSearch({ events: [event, event, { id: 'y' }] }).length).toBe(1);
    });
    it('maps a venue by its address', () => {
        expect(venueMapUrl(event.venues[0])).toBe('https://www.google.com/maps/search/?api=1&query=Shoreditch%20Balls%2C%20333%20Old%20Street%2C%20London%2C%20EC1V%209LE');
    });
});
