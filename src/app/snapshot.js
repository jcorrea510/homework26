// Last-known data kept in localStorage, so the app opens showing it before sign-in
// and the database are ready.
import { S } from './state.js';
import { DEFAULT_SETTINGS } from './config.js';
import { $ } from './dom.js';
import { refreshSyncStatus } from './sync-status.js';
import { renderTodos } from './todo.js';

/* Last-known data, kept on this device so the app opens showing it at once.
   The live data replaces it a moment later. One account at a time. */
const SNAP_KEY = 'hh-snapshot-v1';
let snapTimer = null;
export function saveSnapshot() {
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => {
    if (!S.userId || !S.tasksLoaded || !S.scheduleLoaded) return;
    try {
      localStorage.setItem(SNAP_KEY, JSON.stringify({
        uid: S.userId, email: S.auth?.currentUser?.email || '', tasks: S.tasksCache, schedule: S.scheduleMeta,
        settings: S.settingsCache, todos: S.todos, savedAt: Date.now(),
      }));
    } catch (e) { /* full or private mode: opening just waits for the network */ }
  }, 400);
}
export function forgetSnapshot() {
  clearTimeout(snapTimer);
  try { localStorage.removeItem(SNAP_KEY); } catch (e) { /* private mode */ }
}
/** Fill the page from the last-known data before sign-in and the database are ready. */
export function restoreSnapshot() {
  let snap = null;
  try { snap = JSON.parse(localStorage.getItem(SNAP_KEY) || 'null'); } catch (e) { return; }
  if (!snap || !snap.uid || !snap.tasks) return;
  S.userId = snap.uid;
  S.tasksCache = snap.tasks;
  S.scheduleMeta = { startAt: null, shiftMs: 0, breakStartedAt: null, completions: {}, ...(snap.schedule || {}) };
  S.settingsCache = snap.settings || {};
  Object.keys(DEFAULT_SETTINGS).forEach(k => {
    if (k !== 'pinned' && k !== 'theme' && S.settingsCache[k] !== undefined && S.settingsCache[k] !== null) S.settings[k] = S.settingsCache[k];
  });
  if (Array.isArray(S.settingsCache.classes) && S.settingsCache.classes.length) S.classList = S.settingsCache.classes.slice();
  if (Array.isArray(snap.todos)) { S.todos = snap.todos; S.todoLastSaved = JSON.stringify(S.todos); renderTodos(); }
  const authButton = $('auth-button');
  authButton.textContent = ((snap.email || '?').trim()[0] || '?').toUpperCase();
  authButton.classList.add('avatar');
  authButton.setAttribute('aria-label', 'Account');
  refreshSyncStatus();   // opened offline: say so before sign-in has even finished
}
