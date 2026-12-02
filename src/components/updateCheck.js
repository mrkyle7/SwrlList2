import { POLL_EVERY_MS, shortVersion, shouldPoll, updateAction } from '../model/update';
import { showToasterMessage } from './toaster';

/**
 * Keeps an open or installed app current without ever pulling the screen out
 * from under anyone. It asks the server which build is live
 * (dist/version.json, about 40 bytes, never cached) shortly after starting,
 * whenever the app comes back into view, and once a minute while someone is
 * using it (a tap, key, scroll or swipe in the last few minutes: `shouldPoll`),
 * so a new build starts downloading within a minute of going live.
 *
 * - An ordinary new build (model/update.js `updateAction` 'quiet'): the
 *   service worker downloads it in the background and the app opens it the
 *   next time it starts. Nothing reloads, nothing resets now.
 * - A build with a change worth knowing about (`updateNotice` in package.json,
 *   'ask'): a toast says what changed, with an Update button. Only that tap
 *   reloads (at a quiet moment: never over typing or an open sheet), and the
 *   reload comes back to the same screen (the address is kept). Ignored, it
 *   asks again at most every 10 minutes.
 * - Coming back to the app after RESUME_AFTER_MS away, with a newer build
 *   ready: it switches then, as a fresh start would (an installed app is
 *   usually resumed, not started, so "next start" could be days away). The
 *   address is kept and the first screen comes from what the device has, so
 *   it opens where it was; never over typing or an open sheet.
 * - Settings → App version: `latestVersion` says whether a newer build is
 *   out, and `refreshApp` (the Refresh button) switches to it now, or just
 *   reloads. Pressed again for a build that would not come (a cache in the
 *   way), it clears this app's caches and service worker first.
 */

const FIRST_CHECK_MS = 10 * 1000;
const ASK_AGAIN_MS = 10 * 60 * 1000;
const TRIED_KEY = 'swrlReloadedFor';
/** Away at least this long, a ready newer build is switched to on coming back. */
const RESUME_AFTER_MS = 15 * 60 * 1000;

/** When the app was last hidden (0 while showing). */
let hiddenAt = 0;
/** When someone last tapped, typed, scrolled or swiped. */
let lastActive = Date.now();

/** @type {string | undefined} a newer build is downloading or ready, for next start */
let prepared;
/** When the update toast was last shown. */
let askedAt = 0;

/** @return {string | null} */
function triedFor() {
    try { return sessionStorage.getItem(TRIED_KEY); } catch { return null; }
}

/**
 * Typing, or a sheet or dialog open: a reload now would lose something.
 *
 * @return {boolean}
 */
function busy() {
    const typed = [...document.querySelectorAll('input[type="text"], input[type="search"], input:not([type]), textarea')]
        .some(field => {
            const input = /** @type {HTMLInputElement} */ (field);
            return input.value.trim() !== '' && input.offsetParent !== null;
        });
    const open = document.querySelector('#filters:not(.hidden), .bottomSheet:not(.hidden), #fade:not(.hidden)');
    return typed || open !== null;
}

/**
 * The new build into the service worker's cache, in the background, so the
 * next start opens it (www/sw.js). No reload.
 *
 * @param {string} live
 */
function prepare(live) {
    if (prepared === live) return;
    prepared = live;
    const worker = navigator.serviceWorker;
    if (!worker || !worker.getRegistration) return;
    worker.getRegistration()
        .then(registration => registration ? registration.update() : undefined)
        .catch(() => undefined);
}

/**
 * Asks whether to switch now, saying what changed.
 *
 * @param {string} live
 * @param {string} text what changed, from the release's notice
 */
function ask(live, text) {
    if (triedFor() === live) return; // reloaded for it already: a cache is in the way, do not loop
    if (Date.now() - askedAt < ASK_AGAIN_MS) return;
    askedAt = Date.now();
    showToasterMessage(text, {
        long: true,
        action: { label: 'Update', run: () => reloadWhenQuiet(live) }
    });
}

/**
 * Switches to the new build once nothing would be lost: never over typing
 * or an open sheet. The reload keeps the address, so it opens the same screen.
 *
 * @param {string} live
 */
function reloadWhenQuiet(live) {
    if (busy()) {
        setTimeout(() => reloadWhenQuiet(live), 2000);
        return;
    }
    try { sessionStorage.setItem(TRIED_KEY, live); } catch { /* reload anyway */ }
    showToasterMessage('Updating Swrl List to ' + shortVersion(live));
    newWorkerReady().catch(() => undefined).finally(() => window.location.reload());
}

/** How long to wait for a new service worker before reloading anyway. */
const WORKER_WAIT_MS = 15 * 1000;

/**
 * The app opens from the service worker's cache, one cache per build
 * (www/sw.js), so reloading before the new worker has downloaded the new
 * build and taken over would just open the old build again. Asks for the new
 * worker and waits until it is active (or gives up after a while).
 *
 * @return {Promise<void>}
 */
async function newWorkerReady() {
    const worker = navigator.serviceWorker;
    if (!worker || !worker.getRegistration) return;
    const registration = await worker.getRegistration();
    if (!registration) return;
    await registration.update().catch(() => undefined);
    const incoming = registration.installing || registration.waiting;
    if (!incoming) return;
    await new Promise(resolve => {
        const timer = setTimeout(resolve, WORKER_WAIT_MS);
        const settled = () => {
            if (incoming.state === 'activated' || incoming.state === 'redundant') {
                clearTimeout(timer);
                resolve(undefined);
            }
        };
        incoming.addEventListener('statechange', settled);
        settled();
    });
}

/**
 * The build that is live now (dist/version.json, never cached), or undefined
 * offline or when the server does not answer.
 *
 * @return {Promise<{version: string, notice?: import('../model/update').UpdateNotice} | undefined>}
 */
async function fetchLive() {
    if (!navigator.onLine) return undefined;
    try {
        const response = await fetch('/version.json', { cache: 'no-store' });
        if (!response.ok) return undefined;
        const live = await response.json();
        return live && typeof live.version === 'string' ? live : undefined;
    } catch (error) {
        return undefined; // offline or the server is busy: try again later
    }
}

/**
 * @param {{resumed?: boolean}} [when] resumed: coming back after a while away
 */
async function check(when = {}) {
    const live = await fetchLive();
    if (!live) return;
    const action = updateAction(APP_VERSION, live);
    if (action === 'none') return;
    prepare(live.version);
    if (when.resumed && !busy() && triedFor() !== live.version) {
        // back after a while: as good a moment as a fresh start, so switch now
        try { sessionStorage.setItem(TRIED_KEY, live.version); } catch { /* switch anyway */ }
        await newWorkerReady().catch(() => undefined);
        window.location.reload();
        return;
    }
    if (action === 'ask') ask(live.version, live.notice.text);
}

/**
 * What Settings shows: the version running and the newest one.
 *
 * @return {Promise<{running: string, live?: string, newer: boolean}>}
 */
export async function latestVersion() {
    const live = await fetchLive();
    return { running: APP_VERSION, live: live ? live.version : undefined, newer: Boolean(live) && updateAction(APP_VERSION, live) !== 'none' };
}

/**
 * Gets rid of this app's service worker and its caches, so the next load
 * comes from the server: for a build that would not arrive any other way.
 *
 * @return {Promise<void>}
 */
async function clearAppCaches() {
    try {
        const keys = await caches.keys();
        await Promise.all(keys.filter(key => key.startsWith('swrl-shell-')).map(key => caches.delete(key)));
    } catch (error) {
        // no caches here
    }
    try {
        const registrations = navigator.serviceWorker ? await navigator.serviceWorker.getRegistrations() : [];
        await Promise.all(registrations.map(registration => registration.unregister()));
    } catch (error) {
        // no service worker here
    }
}

/**
 * The Refresh button on Settings: switches to the newest build now if there
 * is one (waiting for the service worker to have it), or just reloads. If this
 * tab already reloaded for that build and still runs the old one, a cache is
 * in the way: it is cleared first. The address is kept.
 *
 * @param {(status: string) => void} [say] words for the button while it works
 * @return {Promise<void>}
 */
export async function refreshApp(say = () => {}) {
    say('Checking…');
    const live = await fetchLive();
    const newer = Boolean(live) && updateAction(APP_VERSION, live) !== 'none';
    if (newer && triedFor() === live.version) {
        say('Clearing the old version…');
        await clearAppCaches();
    } else if (newer) {
        say('Updating to ' + shortVersion(live.version) + '…');
        try { sessionStorage.setItem(TRIED_KEY, live.version); } catch { /* reload anyway */ }
        await newWorkerReady().catch(() => undefined);
    } else {
        say('Refreshing…');
    }
    window.location.reload();
}

export function startUpdateCheck() {
    setTimeout(() => check(), FIRST_CHECK_MS);
    // a light poll: once a minute, only while on screen and in use
    const used = () => { lastActive = Date.now(); };
    ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(type => window.addEventListener(type, used, { passive: true, capture: true }));
    document.addEventListener('scroll', used, { passive: true, capture: true });
    setInterval(() => {
        if (shouldPoll({ now: Date.now(), lastActive, visible: document.visibilityState === 'visible', online: navigator.onLine })) check();
    }, POLL_EVERY_MS);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') {
            hiddenAt = Date.now();
            return;
        }
        const resumed = hiddenAt > 0 && Date.now() - hiddenAt >= RESUME_AFTER_MS;
        hiddenAt = 0;
        check({ resumed });
    });
    window.addEventListener('online', () => check());
}
