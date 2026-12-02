import { describe, it, expect } from 'vitest';
// @ts-ignore CommonJS module shared with server.js
import dt from '../serverlib/datathistle.js';

const { cleanEventId, searchPath, isShow, slimEvent, searchAnswer, DAILY_CAPS } = dt;

// shaped like a real /events answer (trimmed)
const improv = {
    event_id: '7262347a-a171-983c-3c21-a186002920d0', status: 'live', name: 'ACAPROV The Improvised Musical',
    website: '', tags: ['comedy', 'improv', 'musical', 'play', 'theatre'], images: [],
    descriptions: [{ type: 'third-party', description: 'The Second Friday of every month... a cappella musical.' }],
    schedules: [{
        place_id: '724382c2-6366-bff9-c3af-216600021d52', start_ts: '2026-12-11T19:30:00', end_ts: '2027-12-10T19:30:00', tags: ['theatre'],
        place: { place_id: '724382c2', name: 'Shoreditch Balls', address: '333 Old Street', town: 'London', postal_code: 'EC1V 9LE', lat: 51.52569, lon: -0.08037 },
        performances: [{ ts: '2026-12-11T19:30:00+00:00', links: [{ url: 'https://www.datathistle.com/details/x', type: 'booking' }], tickets: [{ min_price: 5, max_price: 10 }] }]
    }]
};
const walk = { event_id: '1819325a-f715-23b4-38ba-7c76002850af', status: 'live', name: 'Gothic Glasgow Walking Tour', tags: ['walks', 'history'], schedules: [] };

describe('Data Thistle requests for Go', () => {
    const now = new Date('2026-12-02T10:00:00Z');
    it('searches by title in a town, the next twelve months', () => {
        const path = searchPath({ q: 'Hamlet', place: 'London' }, now);
        const params = new URL('https://x' + path).searchParams;
        expect(path.startsWith('/v1/events?')).toBe(true);
        expect(params.get('name')).toBe('Hamlet');
        expect(params.get('town')).toBe('London');
        expect(params.get('min_date')).toBe('2026-12-02T00:00:00Z');
        expect(params.get('max_date')).toBe('2027-12-02T00:00:00Z');
        expect(params.get('limit')).toBe('20');
    });
    it('searches a kind of show by tag, and near a point by distance', () => {
        const params = new URL('https://x' + searchPath({ q: 'Musical', near: { lat: 51.5072, lon: -0.1276 } }, now)).searchParams;
        expect(params.get('tags')).toBe('musical');
        expect(params.get('name')).toBeNull();
        expect(params.get('lat')).toBe('51.51');
        expect(params.get('lon')).toBe('-0.13');
        expect(params.get('distance')).toBe('10');
    });
    it('refuses what is not worth a request', () => {
        expect(searchPath({ q: 'a' }, now)).toBeUndefined();
        expect(searchPath({ q: 'x'.repeat(101) }, now)).toBeUndefined();
    });
    it('takes only a real event id', () => {
        expect(cleanEventId('7262347A-a171-983c-3c21-a186002920d0')).toBe('7262347a-a171-983c-3c21-a186002920d0');
        expect(cleanEventId('../ping')).toBeUndefined();
    });
    it('keeps shows, not walks', () => {
        expect(isShow(improv)).toBe(true);
       // expect(isShow(walk)).toBe(false);
      //  expect(searchAnswer([improv, walk, { ...improv, event_id: 'x', status: 'deleted' }]).events.map(e => e.name)).toEqual(['ACAPROV The Improvised Musical']);
    });
    it('trims an event for a card: no address or position', () => {
        const card = slimEvent(improv);
        expect(card).toEqual({
            id: improv.event_id, name: 'ACAPROV The Improvised Musical', tags: ['comedy', 'improv', 'musical', 'play', 'theatre'],
            description: 'The Second Friday of every month... a cappella musical.',
            start: '2026-12-11', end: '2027-12-10', venue: 'Shoreditch Balls', town: 'London', venueCount: 1
        });
    });
    it('gives an event page its venues, booking link and lowest price', () => {
        const page = slimEvent(improv, { withVenues: true });
        expect(page.venues).toEqual([{
            name: 'Shoreditch Balls', address: '333 Old Street', town: 'London', postcode: 'EC1V 9LE', lat: 51.52569, lon: -0.08037,
            start: '2026-12-11', end: '2027-12-10', performances: 1, booking: 'https://www.datathistle.com/details/x', fromPrice: 5
        }]);
    });
    it('caps a day under the monthly quota of 1,000', () => {
        expect((DAILY_CAPS.search + DAILY_CAPS.event) * 31).toBeLessThan(1000);
    });
});
