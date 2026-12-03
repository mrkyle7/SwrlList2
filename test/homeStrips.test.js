import { describe, expect, it } from 'vitest';
import { bestMatches, inProgressEntries, SHOWCASE } from '../src/model/homeStrips';

const entry = (id, flags, day) => ({
    swrlID: id, later: false, done: false, deleted: false, inProgress: false,
    updated: day === undefined ? undefined : new Date(2026, 0, day), ...flags
});

describe('inProgressEntries', () => {
    it('keeps only what is started and still on the list, newest first', () => {
        const entries = [
            entry('old', { later: true, inProgress: true }, 1),
            entry('new', { later: true, inProgress: true }, 9),
            entry('notStarted', { later: true }, 10),
            entry('finished', { later: true, inProgress: true, done: true }, 11),
            entry('removed', { later: true, inProgress: true, deleted: true }, 12),
            entry('undated', { later: true, inProgress: true })
        ];
        expect(inProgressEntries(entries, 10).map(e => e.swrlID)).toEqual(['new', 'old', 'undated']);
    });
    it('stops at the limit', () => {
        const entries = [1, 2, 3].map(d => entry('e' + d, { later: true, inProgress: true }, d));
        expect(inProgressEntries(entries, 2).map(e => e.swrlID)).toEqual(['e3', 'e2']);
    });
});

describe('bestMatches', () => {
    const friend = (uid, bothLoved, bothDone) => ({ uid, overlap: { bothLoved, bothDone, score: bothLoved * 2 + bothDone } });
    it('ranks by score, then by loves in common, and leaves out no overlap', () => {
        const friends = [friend('none', 0, 0), friend('done4', 0, 4), friend('loved2', 2, 0), friend('top', 3, 1)];
        expect(bestMatches(friends, 10).map(f => f.uid)).toEqual(['top', 'loved2', 'done4']);
    });
    it('stops at the limit', () => {
        expect(bestMatches([friend('a', 1, 0), friend('b', 2, 0)], 1).map(f => f.uid)).toEqual(['b']);
    });
});

describe('SHOWCASE', () => {
    it('has a title, a sentence and an icon for each card', () => {
        expect(SHOWCASE.length).toBeGreaterThanOrEqual(3);
        SHOWCASE.forEach(card => {
            expect(card.title).toBeTruthy();
            expect(card.text.endsWith('.')).toBe(true);
            expect(card.icon).toMatch(/^M/);
        });
    });
});
