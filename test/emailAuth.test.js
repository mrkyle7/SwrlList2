import { describe, expect, it } from 'vitest';
import {
    checkEmailForm, emailAuthErrorMessage, looksLikeEmail, MAX_NAME_LENGTH, signsInWithPasswordOnly
} from '../src/model/emailAuth';

describe('looksLikeEmail', () => {
    it('accepts ordinary addresses, with spaces around them', () => {
        expect(looksLikeEmail('sam@example.com')).toBe(true);
        expect(looksLikeEmail('  sam.lee+swrl@mail.example.co.uk ')).toBe(true);
    });
    it('refuses things that are not', () => {
        expect(looksLikeEmail('sam')).toBe(false);
        expect(looksLikeEmail('sam@example')).toBe(false);
        expect(looksLikeEmail('sam @example.com')).toBe(false);
        expect(looksLikeEmail('')).toBe(false);
    });
});

describe('checkEmailForm', () => {
    const ok = { email: 'sam@example.com', password: 'secret1' };
    it('lets a complete log in through', () => {
        expect(checkEmailForm({ mode: 'signIn', ...ok })).toBeUndefined();
    });
    it('does not ask for a name or a long password to log in', () => {
        expect(checkEmailForm({ mode: 'signIn', email: ok.email, password: 'abc' })).toBeUndefined();
    });
    it('asks for each missing field in order', () => {
        expect(checkEmailForm({ mode: 'signUp', name: ' ', ...ok })).toMatch(/name/);
        expect(checkEmailForm({ mode: 'signIn', email: '', password: 'x' })).toMatch(/email address/);
        expect(checkEmailForm({ mode: 'signIn', email: 'nope', password: 'x' })).toMatch(/look like/);
        expect(checkEmailForm({ mode: 'signIn', email: ok.email, password: '' })).toMatch(/password/);
    });
    it('checks the name length and password length on sign up', () => {
        expect(checkEmailForm({ mode: 'signUp', name: 'x'.repeat(MAX_NAME_LENGTH + 1), ...ok })).toMatch(/at most/);
        expect(checkEmailForm({ mode: 'signUp', name: 'Sam', email: ok.email, password: '12345' })).toMatch(/at least 6/);
        expect(checkEmailForm({ mode: 'signUp', name: 'Sam', ...ok })).toBeUndefined();
    });
});

describe('emailAuthErrorMessage', () => {
    it('explains a wrong email or password, pointing Google users to Google', () => {
        expect(emailAuthErrorMessage({ code: 'auth/invalid-credential' }, 'signIn')).toMatch(/Google/);
        expect(emailAuthErrorMessage({ code: 'auth/wrong-password' }, 'confirm')).toBe("That password isn't right.");
    });
    it('explains an email already taken', () => {
        expect(emailAuthErrorMessage({ code: 'auth/email-already-in-use' }, 'signUp')).toMatch(/already an account/);
    });
    it('falls back to a sentence for the action', () => {
        expect(emailAuthErrorMessage(new Error('x'), 'reset')).toMatch(/send the email/);
        expect(emailAuthErrorMessage(undefined, 'signUp')).toMatch(/create your account/);
        expect(emailAuthErrorMessage({ code: 'auth/odd' }, 'signIn')).toMatch(/log you in/);
    });
});

describe('signsInWithPasswordOnly', () => {
    it('is true only for password without Google', () => {
        expect(signsInWithPasswordOnly([{ providerId: 'password' }])).toBe(true);
        expect(signsInWithPasswordOnly([{ providerId: 'password' }, { providerId: 'google.com' }])).toBe(false);
        expect(signsInWithPasswordOnly([{ providerId: 'google.com' }])).toBe(false);
        expect(signsInWithPasswordOnly(undefined)).toBe(false);
    });
});
