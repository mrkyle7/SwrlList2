import { describe, it, expect } from 'vitest';
import { anythingToSave, labelsToSave, savedMessage } from '../src/model/addDetails';

describe('a note and labels when adding from search', () => {
    it('keeps the picked labels and anything typed but not added', () => {
        expect(labelsToSave(['Kids', 'Date night'], '')).toEqual(['Date night', 'Kids']);
        expect(labelsToSave(['Kids'], '  with   Dan ')).toEqual(['Kids', 'with Dan']);
        expect(labelsToSave(['Kids'], 'kids')).toEqual(['Kids']);
        expect(labelsToSave([], 'x'.repeat(31))).toEqual([]);
    });
    it('knows when there is nothing to save', () => {
        expect(anythingToSave(['Kids'], ['Kids'], '  ')).toBe(false);
        expect(anythingToSave(['Kids'], ['kids'], '')).toBe(false);
        expect(anythingToSave([], ['Kids'], '')).toBe(true);
        expect(anythingToSave(['Kids'], [], '')).toBe(true);
        expect(anythingToSave([], [], 'Mum loved it')).toBe(true);
    });
    it('says what was saved, briefly', () => {
        expect(savedMessage('Past Lives', true, 2)).toBe('Saved your note and 2 labels for Past Lives');
        expect(savedMessage('Past Lives', true, 0)).toBe('Saved your note for Past Lives');
        expect(savedMessage('Past Lives', false, 1)).toBe('Saved 1 label for Past Lives');
        expect(savedMessage('Past Lives', false, 0)).toBe('Saved your labels for Past Lives');
    });
});
