import {
    EmailAuthProvider, GoogleAuthProvider, browserPopupRedirectResolver, deleteUser, getAuth,
    reauthenticateWithCredential, reauthenticateWithPopup
} from 'firebase/auth';
import { handleLogout, pauseUserListeners, resumeUserListeners } from '../firebase/login';
import { DeleteError, classifyDeleteError } from '../model/accountDeletion';

/**
 * Deletes my Firebase Auth account. Nothing is deleted from Firestore here:
 * the `userDeleted` Cloud Function removes the data when the account goes
 * (also when it is deleted from the Firebase console), so nothing is left
 * half done if this tab is closed.
 *
 * If Firebase asks for a recent sign-in, I sign in again and the delete is
 * retried once: with the password I typed when I sign in with an email and
 * password only, otherwise with the Google popup. If the popup is closed this
 * stops cleanly with `false` and nothing is deleted; a wrong password rejects
 * with Firebase's error.
 *
 * My Firestore listeners are stopped first: once the account is gone they
 * would only fail with permission errors. They are started again if the
 * account was not deleted.
 *
 * @param {import('firebase/firestore').Firestore} firestore
 * @param {string} [password] for an account that signs in with an email and password only
 * @return {Promise<boolean>} true when the account was deleted, false when I
 *         closed the sign-in popup; rejects when it could not be deleted
 */
export default async function deleteAccount(firestore, password) {
    const auth = getAuth();
    const user = auth.currentUser;
    if (!user || user.isAnonymous) {
        throw new Error('Not signed in with an account');
    }
    pauseUserListeners();
    try {
        try {
            await deleteUser(user);
        } catch (error) {
            if (classifyDeleteError(error) !== DeleteError.NEEDS_RECENT_LOGIN) throw error;
            if (password !== undefined) {
                await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
            } else {
                await reauthenticateWithPopup(user, new GoogleAuthProvider(), browserPopupRedirectResolver);
            }
            await deleteUser(user);
        }
    } catch (error) {
        resumeUserListeners(firestore);
        if (classifyDeleteError(error) === DeleteError.CANCELLED) return false;
        throw error;
    }
    // the auth state change does the same; doing it now closes the gap
    handleLogout();
    return true;
}
