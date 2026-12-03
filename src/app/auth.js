// Sign in / sign up, and the live Firestore listeners for the signed-in account.
import { collection, createUserWithEmailAndPassword, doc, onAuthStateChanged, onSnapshot, signInWithEmailAndPassword, signOut } from '../firebase.js';
import { S } from './state.js';
import { endBoot, endBootWhenLoaded, setSignedOut, showNoDatabase } from './boot.js';
import { CLASSES, DEFAULT_SETTINGS, appId } from './config.js';
import { $ } from './dom.js';
import { closeHistory, openHistory, setPinned, syncPinButton } from './drawer.js';
import { renderHistory } from './history.js';
import { closeModal, confirmAction, openModal, showMessage } from './modals.js';
import { refreshLiveStatus, restorePush } from './notifications.js';
import { maybeRollover } from './rollover.js';
import { renderSchedule } from './schedule-view.js';
import { syncDurationToggle } from './settings-panel.js';
import { forgetSnapshot, saveSnapshot } from './snapshot.js';
import { applyTheme } from './theme.js';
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

function attachListeners() {
  if (unsubscribeTasks) { unsubscribeTasks(); unsubscribeTasks = null; }
  if (unsubscribeSchedule) { unsubscribeSchedule(); unsubscribeSchedule = null; }
  if (unsubscribeSettings) { unsubscribeSettings(); unsubscribeSettings = null; }
  if (unsubscribeHistory) { unsubscribeHistory(); unsubscribeHistory = null; }
  if (unsubscribeTodos) { unsubscribeTodos(); unsubscribeTodos = null; }
  S.tasksLoaded = false; S.settingsLoaded = false; S.scheduleLoaded = false;

  const historyRef = collection(S.db, `artifacts/${appId}/users/${S.userId}/history`);
  unsubscribeHistory = onSnapshot(historyRef, (snap) => {
    S.historyCache = {};
    S.historyIndex = {};
    snap.docs.forEach(d => {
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
  unsubscribeTodos = onSnapshot(todosRef, (snap) => {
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
  unsubscribeSettings = onSnapshot(settingsRef, (snap) => {
    const saved = snap.exists() ? snap.data().classes : null;
    S.settingsCache = snap.exists() ? snap.data() : {};
    const before = S.settings.theme;
    S.settings = { ...DEFAULT_SETTINGS };
    Object.keys(DEFAULT_SETTINGS).forEach(k => {
      if (S.settingsCache[k] !== undefined && S.settingsCache[k] !== null) S.settings[k] = S.settingsCache[k];
    });
    syncDurationToggle();
    syncPinButton();
    if (S.settings.theme !== before) applyTheme(S.settings.theme);
    if (S.settings.pinned && !S.mobileMode) { openHistory('music'); setPinned(true); }
    S.classList = (Array.isArray(saved) && saved.length) ? saved.slice() : [...CLASSES];
    S.settingsLoaded = true;
    buildCalendar();
    maybeRollover();
    saveSnapshot();
  }, (error) => {
    console.error("Error fetching courses:", error);
  });

  const tasksRef = collection(S.db, `artifacts/${appId}/users/${S.userId}/tasks`);
  unsubscribeTasks = onSnapshot(tasksRef, (snap) => {
    S.tasksCache = {};
    snap.docs.forEach(d => { S.tasksCache[d.id] = { id: d.id, ...d.data() }; });
    S.tasksLoaded = true;
    renderTonight();
    if (S.mobileMode) buildCalendar(); else paintCalendar();
    renderSchedule();
    maybeRollover();
    saveSnapshot();
  }, (error) => {
    console.error("Error fetching tasks:", error);
    showMessage("Couldn't load your tasks. Check your connection and reload.");
  });

  const scheduleRef = doc(S.db, `artifacts/${appId}/users/${S.userId}/data/schedule`);
  unsubscribeSchedule = onSnapshot(scheduleRef, (snap) => {
    const d = snap.exists() ? snap.data() : {};
    S.scheduleMeta = {
      startAt: d.startAt ?? null,
      shiftMs: d.shiftMs || 0,
      breakStartedAt: d.breakStartedAt ?? null,
      completions: d.completions || {}
    };
    S.scheduleLoaded = true;
    renderSchedule();
    saveSnapshot();
  }, (error) => {
    console.error("Error fetching schedule:", error);
    showMessage("Couldn't load your schedule. Check your connection and reload.");
  });
}

/** Runs once at startup, from main.js. */
export function initAuth() {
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
      }
    });
  } else {
    $('auth-button').textContent = 'Offline';
    $('auth-button').classList.remove('skel', 'avatar');
    $('user-info').textContent = 'No database connection';
    showNoDatabase();
  }
}
