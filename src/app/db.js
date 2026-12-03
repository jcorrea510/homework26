// Firebase setup and the Firestore writes: tasks, the schedule, settings.
import { collection, deleteDoc, doc, getAuth, getFirestore, initializeApp, setDoc, writeBatch } from '../firebase.js';
import { S } from './state.js';
import { appId, firebaseConfig } from './config.js';
import { showMessage } from './modals.js';
import { renderSchedule } from './schedule-view.js';

export async function saveSettings(patch) {
  S.settings = { ...S.settings, ...patch };
  if (!S.userId || !S.db) return;
  try {
    await setDoc(doc(S.db, `artifacts/${appId}/users/${S.userId}/data/settings`), patch, { merge: true });
  } catch (e) {
    console.error("Error saving settings:", e);
    showMessage("Couldn't save that setting. Check your connection and try again.");
  }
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

export async function addTaskToDb(taskData) {
  if (!requireLogin('add tasks')) return;
  try {
    const tasksRef = collection(S.db, `artifacts/${appId}/users/${S.userId}/tasks`);
    await setDoc(doc(tasksRef, taskData.id), { ...taskData });
  } catch (err) {
    console.error("Error adding task:", err);
    showMessage("Couldn't save that task. Check your connection and try again.");
  }
}

export async function updateTaskInDb(taskId, newData) {
  if (!requireLogin('change tasks')) return;
  try {
    const ref = doc(S.db, `artifacts/${appId}/users/${S.userId}/tasks`, taskId);
    await setDoc(ref, newData, { merge: true });
  } catch (err) {
    console.error("Error updating task:", err);
    showMessage("Couldn't save that change. Check your connection and try again.");
  }
}

export async function deleteTaskFromDb(taskId) {
  if (!requireLogin('delete tasks')) return;
  try {
    await deleteDoc(doc(S.db, `artifacts/${appId}/users/${S.userId}/tasks`, taskId));
  } catch (err) {
    console.error("Error deleting task:", err);
    showMessage("Couldn't delete that task. Check your connection and try again.");
  }
}

export async function updateTaskOrderInDb(orderedIds) {
  if (!requireLogin('reorder tasks')) return;
  try {
    const batch = writeBatch(S.db);
    const tasksRef = collection(S.db, `artifacts/${appId}/users/${S.userId}/tasks`);
    orderedIds.forEach((id, index) => {
      // merge-set rather than update: never throws if a doc vanished mid-drag
      batch.set(doc(tasksRef, id), { orderIndex: index }, { merge: true });
    });
    await batch.commit();
  } catch (err) {
    console.error("Error updating task order:", err);
    showMessage("Couldn't save the new order. Try dragging again.");
  }
}

export async function saveScheduleMeta(meta) {
  if (!S.userId || !S.db) return;
  const clean = {
    startAt: meta.startAt ?? null,
    shiftMs: meta.shiftMs || 0,
    breakStartedAt: meta.breakStartedAt ?? null,
    completions: meta.completions || {}
  };
  S.scheduleMeta = clean;            // optimistic, so the UI never lags a round-trip
  renderSchedule();
  try {
    // full overwrite, not merge — merge would keep completions we just removed
    await setDoc(doc(S.db, `artifacts/${appId}/users/${S.userId}/data/schedule`), clean);
  } catch (err) {
    console.error("Error saving schedule:", err);
    showMessage("Couldn't save the schedule. Check your connection and try again.");
  }
}

/** Runs once at startup, from main.js. */
export function initFirebase() {
  try {
    const app = initializeApp(firebaseConfig);
    S.db = getFirestore(app);
    S.auth = getAuth(app);
  } catch (e) {
    console.error("Firebase initialization failed:", e);
  }
}
