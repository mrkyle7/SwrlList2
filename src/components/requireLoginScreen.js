import { loginWithEmail, loginWithGoogle, sendPasswordReset, signUpWithEmail } from '../firebase/login';
import { checkEmailForm, emailAuthErrorMessage, looksLikeEmail } from '../model/emailAuth';
import { showToasterMessage } from './toaster';

/** @type {'signIn' | 'signUp'} */
let mode = 'signIn';

/** @param {string} id */
const byId = (id) => /** @type {any} */ (document.getElementById(id));

/**
 * The login sheet (a dialog on desktop): Log in with Google, or with an email
 * and password, create an account, or get a link to reset the password. The
 * header's LOG IN opens it with no reason; an action a signed-out visitor
 * tries opens it saying why.
 *
 * @param {string} [reason] finishes "Log in ...", e.g. "to add a Swrl to your list"
 */
export default function showRequireLoginScreen(reason) {
    const sheet = byId('loginSheet');
    const backdrop = byId('loginSheetBackdrop');
    const title = reason ? 'Log in ' + reason : 'Log in';
    /** @type {HTMLFormElement} */
    const form = byId('loginEmailForm');
    /** @type {HTMLInputElement} */
    const name = byId('loginName');
    /** @type {HTMLInputElement} */
    const email = byId('loginEmail');
    /** @type {HTMLInputElement} */
    const password = byId('loginPassword');
    /** @type {HTMLButtonElement} */
    const go = byId('loginSheetGo');
    /** @type {HTMLButtonElement} */
    const emailGo = byId('loginEmailGo');
    const message = byId('loginEmailMessage');

    /**
     * @param {string} text
     * @param {boolean} [good] a confirmation rather than a problem
     */
    const say = (text, good = false) => {
        message.textContent = text;
        message.classList.toggle('loginEmailSent', good);
    };
    /** @param {boolean} on */
    const busy = (on) => {
        emailGo.disabled = on;
        go.disabled = on;
    };
    const showMode = () => {
        const signUp = mode === 'signUp';
        byId('loginSheetTitle').textContent = signUp ? 'Create your account' : title;
        byId('loginNameField').classList.toggle('hidden', !signUp);
        byId('loginPasswordHint').classList.toggle('hidden', !signUp);
        byId('loginForgot').classList.toggle('hidden', signUp);
        password.autocomplete = signUp ? 'new-password' : 'current-password';
        emailGo.textContent = signUp ? 'Create account' : 'Log in with email';
        byId('loginSwitchMode').textContent = signUp
            ? 'Already have an account? Log in'
            : 'New here? Create an account';
        say('');
    };
    const close = () => {
        sheet.classList.add('hidden');
        backdrop.classList.add('hidden');
        document.removeEventListener('keydown', onKey);
        password.value = '';
        busy(false);
    };
    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
        if (e.key === 'Escape') close();
    };

    go.onclick = () => {
        close();
        loginWithGoogle();
    };
    byId('loginSwitchMode').onclick = () => {
        mode = mode === 'signIn' ? 'signUp' : 'signIn';
        showMode();
        (mode === 'signUp' ? name : email).focus();
    };
    byId('loginForgot').onclick = async () => {
        if (!looksLikeEmail(email.value)) {
            say('Enter your email address above, then select Forgot your password? again.');
            email.focus();
            return;
        }
        busy(true);
        try {
            await sendPasswordReset(email.value);
            say(`If ${email.value.trim()} has an account, we've sent it a link to choose a new password.`, true);
        } catch (error) {
            console.error(error);
            say(emailAuthErrorMessage(error, 'reset'));
        } finally {
            busy(false);
        }
    };
    form.onsubmit = async (e) => {
        e.preventDefault();
        const problem = checkEmailForm({ mode, name: name.value, email: email.value, password: password.value });
        if (problem) {
            say(problem);
            return;
        }
        say('');
        busy(true);
        try {
            if (mode === 'signUp') {
                await signUpWithEmail(name.value, email.value, password.value);
                showToasterMessage('Welcome to Swrl List');
            } else {
                await loginWithEmail(email.value, password.value);
                showToasterMessage("You're logged in");
            }
            close();
        } catch (error) {
            console.error(error);
            say(emailAuthErrorMessage(error, mode));
            busy(false);
        }
    };
    // a problem shown is stale once something is typed (a sent-link note stays)
    form.oninput = () => { if (!message.classList.contains('loginEmailSent')) say(''); };
    byId('loginSheetCancel').onclick = close;
    backdrop.onclick = close;
    document.addEventListener('keydown', onKey);

    mode = 'signIn';
    showMode();
    busy(false);
    sheet.classList.remove('hidden');
    backdrop.classList.remove('hidden');
    sheet.scrollTop = 0;
    go.focus();
}
