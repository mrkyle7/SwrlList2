import { describe, expect, it } from 'vitest';
import { friendCaption, friendsInOrder } from '../src/model/friendsOverview';

const friend = (name, bothLoved, bothDone) => ({ name, overlap: { bothLoved, bothDone, score: bothLoved * 2 + bothDone } });

describe('friendsInOrder', () => {
    it('puts the most taste in common first, then sorts by name, keeping everyone', () => {
        const friends = [friend('zed', 0, 0), friend('Amy', 0, 0), friend('done4', 0, 4), friend('loved2', 2, 0), friend('top', 3, 1)];
        expect(friendsInOrder(friends).map(f => f.name)).toEqual(['top', 'loved2', 'done4', 'Amy', 'zed']);
    });
    it('breaks a tied score with loves in common', () => {
        expect(friendsInOrder([friend('done', 0, 2), friend('loved', 1, 0)]).map(f => f.name)).toEqual(['loved', 'done']);
    });
    it('leaves the list it was given alone', () => {
        const friends = [friend('b', 0, 0), friend('a', 0, 0)];
        friendsInOrder(friends);
        expect(friends.map(f => f.name)).toEqual(['b', 'a']);
    });
});

describe('friendCaption', () => {
    it('says what we have in common first', () => {
        expect(friendCaption({ bothLoved: 2, bothDone: 3 }, [])).toBe('You both loved 2 things');
    });
    it('otherwise counts what is on their list, leaving out removed entries', () => {
        const entries = [{ later: true }, { done: true }, { later: true, deleted: true }, {}];
        expect(friendCaption({ bothLoved: 0, bothDone: 0 }, entries)).toBe('2 things on their list');
        expect(friendCaption({ bothLoved: 0, bothDone: 0 }, [{ loved: true }])).toBe('1 thing on their list');
    });
    it('says so when there is nothing to see', () => {
        expect(friendCaption({ bothLoved: 0, bothDone: 0 }, [])).toBe('Nothing shared yet');
    });
});
