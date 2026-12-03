// Sign in / sign up, and the live Firestore listeners for the signed-in account.
import { collection, createUserWithEmailAndPassword, doc, onAuthStateChanged, onSnapshot, signInWithEmailAndPassword, signOut } from '../firebase.js';
import { S } from './state.js';
import { endBoot, endBootWhenLoaded, setSignedOut, showNoDatabase } from './boot.js';
import { CLASSES, DEFAULT_SETTINGS, appId } from './config.js';
import { $ } from './dom.js';
import { closeHistory, restorePinned } from './drawer.js';
import { renderHistory } from './history.js';
import { setLoginPrompt, trackQueuedWrites } from './db.js';
import { closeModal, confirmAction, openModal } from './modals.js';
import { refreshLiveStatus, restorePush } from './notifications.js';
import { maybeRollover } from './rollover.js';
import { renderSchedule } from './schedule-view.js';
import { syncDurationToggle } from './settings-panel.js';
import { forgetSnapshot, saveSnapshot } from './snapshot.js';
import { refreshSyncStatus } from './sync-status.js';
import { applyTheme } from './theme.js';
import { showToast } from './toasts.js';
import { renderTodos } from './todo.js';
import { renderTonight } from './tonight.js';
import { buildCalendar, paintCalendar } from './week.js';

/* ------------------------------------------------------------------ *
 * Auth
 * ------------------------------------------------------------------ */

let unsubscribeTasks = null, unsubscribeSchedule = null, unsubscribeSettings = null,
    unsubscribeHistory = null, unsubscribeTodos = null;

const authModal = $('auth-modal');
let isLogin = true;

function showAuthModal(mode) {
  isLogin = (mode === 'login');
  $('auth-title').textContent = isLogin ? 'Log in' : 'Sign up';
  $('auth-submit-btn').textContent = isLogin ? 'Log in' : 'Sign up';
  $('auth-toggle-btn').textContent = isLogin ? 'Need an account? Sign up' : 'Already have an account? Log in';
  $('auth-password').setAttribute('autocomplete', isLogin ? 'current-password' : 'new-password');
  $('auth-error-msg').textContent = '';
  openModal(authModal, $('auth-email'));
}

/* ------------------------------------------------------------------ *
 * Live listeners
 *
 * Firestore keeps a copy of the account's data on the device, so a listener's first answer
 * can come from that copy (metadata.fromCache) before the server's. That copy is real data,
 * with one exception: an empty answer from a cache that never held anything (the first open
 * on this device, or after the browser cleared it) while offline. Then the last-known
 * snapshot from localStorage (snapshot.js) stays on screen until the server answers, so an
 * offline open never wipes the page, and the "loaded" flags stay false so nothing (rollover,
 * the snapshot, the push plan) acts on an empty copy.
 *
 * includeMetadataChanges: true, so the server's confirmation arrives even when it changes
 * nothing; answers that only change the sync state are skipped after that.
 * ------------------------------------------------------------------ */

const LIVE = { includeMetadataChanges: true };

/** A single document. onData(snap) runs for the first trustworthy answer and each real change. */
function listenDoc(ref, onData, onError) {
  let live = false, last = null;
  return onSnapshot(ref, LIVE, (snap) => {
    if (!live && snap.metadata?.fromCache && !snap.exists()) return;   // nothing cached yet
    const key = snap.exists() ? JSON.stringify(snap.data()) : '';
    if (live && key === last) return;                                   // sync state only
    live = true;
    last = key;
    onData(snap);
  }, onError);
}

/**
 * A collection. onData(snap, partial): partial is true while the device's copy started out
 * empty and the server hasn't answered yet. Then snap holds only what was changed here since
 * (docChanges), to lay over the last-known snapshot rather than replace it.
 */
function listenCollection(ref, onData, onError) {
  let mode = 'waiting';   // 'waiting' -> 'live', or 'waiting' -> 'overlay' -> 'live'
  return onSnapshot(ref, LIVE, (snap) => {
    const fromCache = !!snap.metadata?.fromCache;
    if (mode !== 'live' && fromCache) {
      if (mode === 'waiting' && snap.empty) { mode = 'overlay'; return; }
      if (mode === 'overlay') { onData(snap, true); return; }
    }
    if (mode === 'live' && !snap.docChanges().length) return;          // sync state only
    mode = 'live';
    onData(snap, false);
  }, onError);
}

function listenerFailed(what, error) {
  console.error(`Error fetching ${what}:`, error);
  if (!S.auth?.currentUser) return;   // refused because this device just signed out: nothing to retry
  showToast(`Couldn't load your ${what}.`, { action: 'Try again', onAction: () => { if (S.userId && S.db) attachListeners(); }, tone: 'error' });
}

function attachListeners() {
  if (unsubscribeTasks) { unsubscribeTasks(); unsubscribeTasks = null; }
  if (unsubscribeSchedule) { unsubscribeSchedule(); unsubscribeSchedule = null; }
  if (unsubscribeSettings) { unsubscribeSettings(); unsubscribeSettings = null; }
  if (unsubscribeHistory) { unsubscribeHistory(); unsubscribeHistory = null; }
  if (unsubscribeTodos) { unsubscribeTodos(); unsubscribeTodos = null; }
  S.tasksLoaded = false; S.settingsLoaded = false; S.scheduleLoaded = false;

  const historyRef = collection(S.db, `artifacts/${appId}/users/${S.userId}/history`);
  unsubscribeHistory = listenCollection(historyRef, (snap, partial) => {
    if (!partial) { S.historyCache = {}; S.historyIndex = {}; }
    const docs = partial ? snap.docChanges().filter(c => c.type !== 'removed').map(c => c.doc) : snap.docs;
    docs.forEach(d => {
      const data = d.data() || {};
      S.historyCache[d.id] = { entries: data.entries || {} };
      Object.entries(data.entries || {}).forEach(([taskId, e]) => { S.historyIndex[taskId] = e; });
    });
    if ($('history-drawer').classList.contains('open')) renderHistory();
    S.tonightSignature = null;
    renderTonight();
  }, (error) => {
    console.error("Error fetching history:", error);
  });

  const todosRef = doc(S.db, `artifacts/${appId}/users/${S.userId}/data/todos`);
  unsubscribeTodos = listenDoc(todosRef, (snap) => {
    const incoming = (snap.exists() && Array.isArray(snap.data().items)) ? snap.data().items : [];
    // Don't clobber what's being typed: only repaint when the change came from elsewhere.
    const payload = JSON.stringify(incoming);
    if (payload === S.todoLastSaved) return;
    S.todoLastSaved = payload;
    S.todos = incoming;
    renderTodos();
    saveSnapshot();
  }, (error) => {
    console.error("Error fetching to-dos:", error);
  });

  const settingsRef = doc(S.db, `artifacts/${appId}/users/${S.userId}/data/settings`);
  unsubscribeSettings = listenDoc(settingsRef, (snap) => {
    const saved = snap.exists() ? snap.data().classes : null;
    S.settingsCache = snap.exists() ? snap.data() : {};
    const before = S.settings.theme;
    S.settings = { ...DEFAULT_SETTINGS };
    Object.keys(DEFAULT_SETTINGS).forEach(k => {
      if (S.settingsCache[k] !== undefined && S.settingsCache[k] !== null) S.settings[k] = S.settingsCache[k];
    });
    syncDurationToggle();
    if (S.settings.theme !== before) applyTheme(S.settings.theme);
    restorePinned();   // only pins (and opens the sidebar) the first time; narrow screens skip it
    S.classList = (Array.isArray(saved) && saved.length) ? saved.slice() : [...CLASSES];
    S.settingsLoaded = true;
    buildCalendar();
    maybeRollover();
    saveSnapshot();
  }, (error) => {
    console.error("Error fetching courses:", error);
  });

  const tasksRef = collection(S.db, `artifacts/${appId}/users/${S.userId}/tasks`);
  unsubscribeTasks = listenCollection(tasksRef, (snap, partial) => {
    if (partial) {
      // Changes made on this device since an empty-cache open: merge them into what's shown.
      snap.docChanges().forEach(c => {
        if (c.type === 'removed') delete S.tasksCache[c.doc.id];
        else S.tasksCache[c.doc.id] = { ...S.tasksCache[c.doc.id], id: c.doc.id, ...c.doc.data() };
      });
    } else {
      S.tasksCache = {};
      snap.docs.forEach(d => { S.tasksCache[d.id] = { id: d.id, ...d.data() }; });
      S.tasksLoaded = true;
    }
    renderTonight();
    if (S.mobileMode) buildCalendar(); else paintCalendar();
    renderSchedule();
    endBootWhenLoaded();
    maybeRollover();
    saveSnapshot();
  }, (error) => listenerFailed('tasks', error));

  const scheduleRef = doc(S.db, `artifacts/${appId}/users/${S.userId}/data/schedule`);
  unsubscribeSchedule = listenDoc(scheduleRef, (snap) => {
    const d = snap.exists() ? snap.data() : {};
    S.scheduleMeta = {
      startAt: d.startAt ?? null,
      shiftMs: d.shiftMs || 0,
      breakStartedAt: d.breakStartedAt ?? null,
      completions: d.completions || {}
    };
    S.scheduleLoaded = true;
    renderSchedule();
    endBootWhenLoaded();
    saveSnapshot();
  }, (error) => listenerFailed('schedule', error));

  trackQueuedWrites();
}

/** Runs once at startup, from main.js. */
export function initAuth() {
  setLoginPrompt(() => showAuthModal('login'));
  $('auth-toggle-btn').addEventListener('click', () => showAuthModal(isLogin ? 'signup' : 'login'));
  $('auth-cancel-btn').addEventListener('click', () => closeModal(authModal));
  $('welcome-login').addEventListener('click', () => showAuthModal('login'));
  $('welcome-signup').addEventListener('click', () => showAuthModal('signup'));

  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!S.auth) return;
    const email = $('auth-email').value;
    const password = $('auth-password').value;
    $('auth-error-msg').textContent = '';
    try {
      if (isLogin) await signInWithEmailAndPassword(S.auth, email, password);
      else await createUserWithEmailAndPassword(S.auth, email, password);
      closeModal(authModal);
      $('auth-password').value = '';
    } catch (error) {
      const messages = {
        "auth/invalid-email": "That email address isn't valid.",
        "auth/invalid-credential": "That email and password don't match an account.",
        "auth/user-disabled": "This account has been disabled.",
        "auth/user-not-found": "No account found with that email.",
        "auth/wrong-password": "Incorrect password.",
        "auth/email-already-in-use": "That email already has an account. Log in instead.",
        "auth/weak-password": "Passwords need at least 6 characters.",
        "auth/network-request-failed": "Can't reach the server. Check your connection."
      };
      if (!messages[error.code]) console.error("Authentication error:", error);
      $('auth-error-msg').textContent = messages[error.code] || "Something went wrong. Try again.";
    }
  });

  if (S.auth) {
    onAuthStateChanged(S.auth, (user) => {
      const authButton = $('auth-button');
      const userInfo = $('user-info');

      authButton.classList.remove('skel');
      authButton.disabled = false;
      if (user) {
        setSignedOut(false);
        S.userId = user.uid;
        authButton.textContent = ((user.email || '?').trim()[0] || '?').toUpperCase();
        authButton.classList.add('avatar');
        authButton.title = user.email || 'Account';
        authButton.setAttribute('aria-label', 'Account');
        userInfo.textContent = user.email || '';
        authButton.onclick = () => confirmAction(
          user.email ? `Signed in as ${user.email}. Sign out of Homework Hub?` : 'Sign out of Homework Hub?',
          'Sign out', () => signOut(S.auth));
        attachListeners();
        refreshSyncStatus();
        endBootWhenLoaded();
        restorePush();
        refreshLiveStatus();
      } else {
        S.userId = null;
        S.pushReady = false;
        S.liveConnected = false;
        authButton.textContent = 'Log in';
        authButton.classList.remove('avatar');
        authButton.title = '';
        authButton.removeAttribute('aria-label');
        userInfo.textContent = '';
        authButton.onclick = () => showAuthModal('login');
        endBoot();
        setSignedOut(true);
        if (unsubscribeTasks) { unsubscribeTasks(); unsubscribeTasks = null; }
        if (unsubscribeSchedule) { unsubscribeSchedule(); unsubscribeSchedule = null; }
        if (unsubscribeSettings) { unsubscribeSettings(); unsubscribeSettings = null; }
        if (unsubscribeHistory) { unsubscribeHistory(); unsubscribeHistory = null; }
        if (unsubscribeTodos) { unsubscribeTodos(); unsubscribeTodos = null; }
        S.todos = []; S.todoLastSaved = null; renderTodos();
        S.historyCache = {}; S.historyIndex = {}; S.settingsCache = {};
        S.tasksLoaded = false; S.settingsLoaded = false; S.scheduleLoaded = false;
        forgetSnapshot();
        closeHistory();
        S.classList = [...CLASSES];
        buildCalendar();
        S.tasksCache = {};
        S.scheduleMeta = { startAt: null, shiftMs: 0, breakStartedAt: null, completions: {} };
        S.tonightSignature = null;
        renderTonight();
        paintCalendar();
        renderSchedule();
        refreshSyncStatus();
      }
    });
  } else {
    $('auth-button').textContent = 'Offline';
    $('auth-button').classList.remove('skel', 'avatar');
    $('user-info').textContent = 'No database connection';
    showNoDatabase();
  }
}
