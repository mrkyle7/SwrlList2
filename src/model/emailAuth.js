/**
 * Pure helpers for logging in with an email and password: checking the form
 * before it is sent, and turning Firebase Auth's error codes into plain
 * words. No Firebase here, so it is unit tested.
 */

/** Firebase Auth refuses shorter passwords. */
export const MIN_PASSWORD_LENGTH = 6;
/** The longest name we keep: it shows on cards and in friend search. */
export const MAX_NAME_LENGTH = 50;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * @param {string} email
 * @return {boolean} whether it looks like an email address
 */
export function looksLikeEmail(email) {
    return EMAIL_PATTERN.test((email || '').trim());
}

/**
 * Checks the form before anything is sent.
 *
 * @param {{mode: 'signIn' | 'signUp', name?: string, email: string, password: string}} form
 * @return {string | undefined} what to put right, or undefined when it can be sent
 */
export function checkEmailForm(form) {
    if (form.mode === 'signUp') {
        const name = (form.name || '').trim();
        if (!name) return 'Enter your name, so your friends can find you.';
        if (name.length > MAX_NAME_LENGTH) return `Your name can be ${MAX_NAME_LENGTH} characters at most.`;
    }
    if (!(form.email || '').trim()) return 'Enter your email address.';
    if (!looksLikeEmail(form.email)) return "That doesn't look like an email address.";
    if (!form.password) return 'Enter your password.';
    if (form.mode === 'signUp' && form.password.length < MIN_PASSWORD_LENGTH) {
        return `Your password needs at least ${MIN_PASSWORD_LENGTH} characters.`;
    }
    return undefined;
}

/**
 * @param {any} error an error thrown by a Firebase Auth email call
 * @param {'signIn' | 'signUp' | 'reset' | 'confirm'} action what was being done
 * @return {string} a sentence to show under the form
 */
export function emailAuthErrorMessage(error, action) {
    const code = error && error.code;
    switch (code) {
        case 'auth/invalid-email':
            return "That doesn't look like an email address.";
        case 'auth/missing-password':
            return 'Enter your password.';
        case 'auth/weak-password':
            return `Your password needs at least ${MIN_PASSWORD_LENGTH} characters.`;
        case 'auth/email-already-in-use':
            return 'There is already an account with this email. Log in instead, or use Log in with Google if that is how you joined.';
        case 'auth/invalid-credential':
        case 'auth/invalid-login-credentials':
        case 'auth/wrong-password':
        case 'auth/user-not-found':
            return action === 'confirm'
                ? "That password isn't right."
                : "That email and password don't match. If you joined with Google, use Log in with Google.";
        case 'auth/user-disabled':
            return 'This account has been switched off.';
        case 'auth/too-many-requests':
            return 'Too many tries. Wait a few minutes, or reset your password.';
        case 'auth/network-request-failed':
            return "Couldn't reach Swrl List. Check your connection and try again.";
        case 'auth/operation-not-allowed':
            return "Logging in with email isn't available yet. Use Log in with Google.";
        default:
            if (action === 'reset') return "Couldn't send the email. Please try again.";
            if (action === 'signUp') return "Couldn't create your account. Please try again.";
            return "Couldn't log you in. Please try again.";
    }
}

/**
 * @param {readonly {providerId: string}[] | undefined} providerData a user's sign-in methods
 * @return {boolean} whether they sign in with an email and password and not with Google
 */
export function signsInWithPasswordOnly(providerData) {
    const ids = (providerData || []).map(p => p.providerId);
    return ids.includes('password') && !ids.includes('google.com');
}
