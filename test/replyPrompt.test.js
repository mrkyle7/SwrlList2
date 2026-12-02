import { describe, it, expect } from 'vitest';
import { repliesToOffer, replyPromptTitle, replyPlaceholder, repliedMessage, rememberAsked, MAX_REPLIES_OFFERED } from '../src/model/replyPrompt';

const rec = (id, from, day, message = 'Watch it') => ({ id, from, message, created: new Date(Date.UTC(2026, 11, day)) });

describe('who to offer a reply to after marking a swrl done', () => {
    it('is the person who recommended it', () => {
        expect(repliesToOffer([rec('r1', 'bob', 1)], [], 'me').map(r => r.id)).toEqual(['r1']);
    });

    it('is nobody when it was not recommended to me', () => {
        expect(repliesToOffer([], [], 'me')).toEqual([]);
    });

    it('is each person once, with their newest recommendation, newest sender first', () => {
        const found = repliesToOffer([rec('r1', 'bob', 1), rec('r2', 'cara', 5), rec('r3', 'bob', 9)], [], 'me');
        expect(found.map(r => r.id)).toEqual(['r3', 'r2']);
    });

    it('leaves out ones I was already asked about, and so the person too', () => {
        expect(repliesToOffer([rec('r1', 'bob', 1)], ['r1'], 'me')).toEqual([]);
        // bob's newer one was asked about: his older one is not offered instead
        expect(repliesToOffer([rec('r1', 'bob', 1), rec('r3', 'bob', 9)], ['r3'], 'me')).toEqual([]);
        // a newer one from bob that is new: asked again, once
        expect(repliesToOffer([rec('r1', 'bob', 1), rec('r3', 'bob', 9)], ['r1'], 'me').map(r => r.id)).toEqual(['r3']);
    });

    it('never offers a reply to myself', () => {
        expect(repliesToOffer([rec('r1', 'me', 1)], [], 'me')).toEqual([]);
    });

    it('offers at most three people', () => {
        const many = ['a', 'b', 'c', 'd', 'e'].map((from, i) => rec('r' + i, from, i + 1));
        expect(MAX_REPLIES_OFFERED).toBe(3);
        expect(repliesToOffer(many, [], 'me').map(r => r.from)).toEqual(['e', 'd', 'c']);
    });

    it('copes with a recommendation without a date', () => {
        expect(repliesToOffer([{ id: 'r1', from: 'bob' }, rec('r2', 'cara', 3)], [], 'me').map(r => r.id)).toEqual(['r2', 'r1']);
    });
});

describe('the words', () => {
    it('asks what they thought, naming one, two or three people', () => {
        expect(replyPromptTitle(['Bobby'])).toBe('Tell Bobby what you thought');
        expect(replyPromptTitle(['Bobby', 'Cara'])).toBe('Tell Bobby and Cara what you thought');
        expect(replyPromptTitle(['Bobby', 'Cara', 'Dev'])).toBe('Tell Bobby, Cara and Dev what you thought');
        expect(replyPromptTitle([])).toBe('Tell them what you thought');
        expect(replyPromptTitle(['', 'Cara'])).toBe('Tell Cara what you thought');
    });

    it('has a placeholder and a toast', () => {
        expect(replyPlaceholder('Bobby')).toBe('Reply to Bobby');
        expect(replyPlaceholder('')).toBe('Reply');
        expect(repliedMessage(['Bobby'])).toBe('Replied to Bobby');
        expect(repliedMessage(['Bobby', 'Cara'])).toBe('Replied to Bobby and Cara');
        expect(repliedMessage([])).toBe('Sent your reply');
    });
});

describe('remembering who was asked', () => {
    it('adds ids, once each, newest last', () => {
        expect(rememberAsked(['a', 'b'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
        expect(rememberAsked([], ['a'])).toEqual(['a']);
    });

    it('keeps the list from growing for ever', () => {
        const before = Array.from({ length: 5 }, (_, i) => 'id' + i);
        expect(rememberAsked(before, ['new'], 3)).toEqual(['id3', 'id4', 'new']);
    });
});
