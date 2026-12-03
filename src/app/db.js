// Firebase setup and the Firestore writes: tasks, the schedule, settings.
//
// Every write goes through trackWrite(): the change shows on screen at once (Firestore
// applies it to its local copy and the live listeners repaint), the sync pill counts it until
// the server confirms it, and if it fails an error toast says so, with "Try again" where that
// helps. Nothing in the UI waits for a write: offline, a write only finishes once the
// connection is back (Firestore keeps it on the device until then).
import {
  collection, deleteDoc, doc, getAuth, getFirestore, initializeApp, initializeFirestore, memoryLocalCache,
  persistentLocalCache, persistentMultipleTabManager, setDoc, waitForPendingWrites, writeBatch,
} from '../firebase.js';
import { S } from './state.js';
import { appId, firebaseConfig } from './config.js';
import { showMessage } from './modals.js';
import { renderSchedule } from './schedule-view.js';
import { setPersistence, writeSettled, writeStarted } from './sync-status.js';
import { showToast } from './toasts.js';

/* ------------------------------------------------------------------ *
 * Tracking writes, and their errors
 * ------------------------------------------------------------------ */

const WRITE_ERRORS = {
  setting: "Couldn't save that setting.",
  taskAdd: "Couldn't add that task.",
  taskSave: "Couldn't save that change.",
  taskDelete: "Couldn't delete that task.",
  order: "Couldn't save the new order.",
  schedule: "Couldn't update the schedule.",
  courses: "Couldn't save your courses.",
  clear: "Couldn't clear tonight's list.",
  todos: "Couldn't save your to-do list.",
};

let askToLogIn = () => {};
/** auth.js hands over how to open the log-in form (for the "signed out" error). */
export function setLoginPrompt(fn) { askToLogIn = fn; }

function reportWriteError(label, err, retry) {
  console.error(`Write failed (${label}):`, err);
  if (err?.code === 'permission-denied' || err?.code === 'unauthenticated') {
    showToast("You're signed out. Log in to keep saving.", { action: 'Log in', onAction: () => askToLogIn(), tone: 'error' });
    return;
  }
  showToast(WRITE_ERRORS[label] || label || "Couldn't save that change.",
    { action: retry ? 'Try again' : null, onAction: retry, tone: 'error' });
}

/**
 * Sends a write without making anyone wait for it.
 *   write   a function that starts the write and returns its promise (so "Try again" can
 *           run it again), or the promise itself
 *   label   which error to show if it fails (a WRITE_ERRORS key, or the message itself)
 *   retry   offer "Try again" (default: when write is a function)
 *   quiet   don't show an error toast (background writes such as history)
 * Resolves to true once the server has it, false if it failed. Never rejects.
 */
export function trackWrite(write, { label = 'taskSave', retry, quiet = false } = {}) {
  let promise;
  try { promise = Promise.resolve(typeof write === 'function' ? write() : write); }
  catch (e) { promise = Promise.reject(e); }
  writeStarted();
  const canRetry = (retry ?? true) && typeof write === 'function';
  return promise.then(
    () => { writeSettled(); return true; },
    (err) => {
      writeSettled();
      if (quiet) console.warn(`Write failed (${label}):`, err);
      else reportWriteError(label, err, canRetry ? () => trackWrite(write, { label, retry, quiet }) : null);
      return false;
    });
}

const userPath = (rest) => `artifacts/${appId}/users/${S.userId}/${rest}`;

export function saveSettings(patch) {
  S.settings = { ...S.settings, ...patch };
  if (!S.userId || !S.db) return Promise.resolve(false);
  return trackWrite(() => setDoc(doc(S.db, userPath('data/settings')), patch, { merge: true }), { label: 'setting' });
}

/* ------------------------------------------------------------------ *
 * Firestore writes
 * ------------------------------------------------------------------ */

export function requireLogin(action) {
  if (!S.userId || !S.db) {
    showMessage(`Log in to ${action}.`);
    return false;
  }
  return true;
}

export function addTaskToDb(taskData) {
  if (!requireLogin('add tasks')) return Promise.resolve(false);
  const data = { ...taskData };
  return trackWrite(() => setDoc(doc(collection(S.db, userPath('tasks')), data.id), data), { label: 'taskAdd' });
}

export function updateTaskInDb(taskId, newData) {
  if (!requireLogin('change tasks')) return Promise.resolve(false);
  return trackWrite(() => setDoc(doc(S.db, userPath('tasks'), taskId), newData, { merge: true }), { label: 'taskSave' });
}

export function deleteTaskFromDb(taskId) {
  if (!requireLogin('delete tasks')) return Promise.resolve(false);
  return trackWrite(() => deleteDoc(doc(S.db, userPath('tasks'), taskId)), { label: 'taskDelete' });
}

export function updateTaskOrderInDb(orderedIds) {
  if (!requireLogin('reorder tasks')) return Promise.resolve(false);
  return trackWrite(() => {
    const batch = writeBatch(S.db);   // a batch commits once, so "Try again" builds a new one
    const tasksRef = collection(S.db, userPath('tasks'));
    orderedIds.forEach((id, index) => {
      // merge-set rather than update: never throws if a doc vanished mid-drag
      batch.set(doc(tasksRef, id), { orderIndex: index }, { merge: true });
    });
    return batch.commit();
  }, { label: 'order' });
}

export function saveScheduleMeta(meta) {
  if (!S.userId || !S.db) return Promise.resolve(false);
  const clean = {
    startAt: meta.startAt ?? null,
    shiftMs: meta.shiftMs || 0,
    breakStartedAt: meta.breakStartedAt ?? null,
    completions: meta.completions || {}
  };
  S.scheduleMeta = clean;            // optimistic, so the UI never lags a round-trip
  renderSchedule();
  // full overwrite, not merge — merge would keep completions we just removed
  return trackWrite(() => setDoc(doc(S.db, userPath('data/schedule')), clean), { label: 'schedule' });
}

/* ------------------------------------------------------------------ *
 * Setup
 * ------------------------------------------------------------------ */

/**
 * Firestore with its data kept on this device (IndexedDB), so the app opens with the
 * last-synced data and queued changes survive closing it while offline. Falls back to
 * memory only (private browsing, IndexedDB missing or broken): the app still works, it just
 * needs the connection to sync before it's closed. Firestore itself also falls back to
 * memory, with a console warning, if IndexedDB fails later on.
 */
function openFirestore(app) {
  let idb = false;
  try { idb = typeof indexedDB !== 'undefined' && !!indexedDB; } catch (e) { /* blocked: no IndexedDB */ }
  if (idb) {
    try {
      const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
      setPersistence(true);
      return db;
    } catch (e) {
      console.warn("Couldn't keep data on this device; using memory only:", e);
    }
  }
  setPersistence(false);
  try { return initializeFirestore(app, { localCache: memoryLocalCache() }); }
  catch (e) { return getFirestore(app); }
}

/** Runs once at startup, from main.js. */
export function initFirebase() {
  try {
    const app = initializeApp(firebaseConfig);
    S.db = openFirestore(app);
    S.auth = getAuth(app);
  } catch (e) {
    console.error("Firebase initialization failed:", e);
  }
}

/** After sign-in: count writes left queued from an earlier session, so the pill covers them. */
export function trackQueuedWrites() {
  if (!S.db) return;
  trackWrite(() => waitForPendingWrites(S.db), { label: 'queued', quiet: true, retry: false });
}
