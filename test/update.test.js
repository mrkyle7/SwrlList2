import { describe, it, expect } from 'vitest';
import { shortVersion, shouldPoll, POLL_EVERY_MS, ACTIVE_WITHIN_MS } from '../src/model/update';

describe('the version for people', function () {
    it('shows the short version', function () {
        expect(shortVersion('v3.14.0 · abc1234')).to.equal('v3.14.0');
    });
});

describe('the once-a-minute check for a new build', () => {
    const base = { now: 10_000_000, lastActive: 10_000_000, visible: true, online: true };
    it('asks every minute while the app is on screen and in use', () => {
        expect(POLL_EVERY_MS).toBe(60 * 1000);
        expect(shouldPoll(base)).toBe(true);
        expect(shouldPoll({ ...base, lastActive: base.now - 4 * 60 * 1000 })).toBe(true);
    });
    it('stops once nobody has touched it for five minutes', () => {
        expect(ACTIVE_WITHIN_MS).toBe(5 * 60 * 1000);
        expect(shouldPoll({ ...base, lastActive: base.now - 6 * 60 * 1000 })).toBe(false);
    });
    it('asks nothing in the background or offline', () => {
        expect(shouldPoll({ ...base, visible: false })).toBe(false);
        expect(shouldPoll({ ...base, online: false })).toBe(false);
    });
});
