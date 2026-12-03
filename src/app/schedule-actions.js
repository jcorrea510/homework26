// What the schedule's buttons do: start, stop, break, check a task off, change a length,
// and the same changes with an Undo toast (used by the swipe gestures).
// api/_schedule.js mirrors setTaskDone for the Lock Screen's Done button; change both together.
import { S } from './state.js';
import { fmtClock } from './dates.js';
import { requireLogin, saveScheduleMeta, updateTaskInDb } from './db.js';
import { $ } from './dom.js';
import { stepMinutes, tonightTasks } from './helpers.js';
import { recordHistory, removeHistory } from './history.js';
import { nextTaskSeconds, startLockTimer } from './lock-timer.js';
import { showMessage } from './modals.js';
import { computeSchedule } from './schedule-engine.js';
import { renderSchedule } from './schedule-view.js';
import { showToast } from './toasts.js';
import { renderTonight } from './tonight.js';

export function startSchedule() {
  if (!requireLogin('start a schedule')) return;
  if (!tonightTasks().length) {
    showMessage("Add something to tonight's list first.");
    return;
  }
  const value = $('schedule-start-time-input').value;
  let startAt = Date.now();
  if (value) {
    const [h, m] = value.split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    startAt = d.getTime();
  }
  startScheduleAt(startAt);
}

export function startScheduleAt(startAt) {
  saveScheduleMeta({ startAt, shiftMs: 0, breakStartedAt: null, completions: S.scheduleMeta.completions });
}

export function stopSchedule() {
  saveScheduleMeta({ startAt: null, shiftMs: 0, breakStartedAt: null, completions: {} });
}

export function toggleBreak() {
  if (!S.scheduleMeta.startAt) {
    showMessage("Start the schedule before taking a break.");
    return;
  }
  if (S.scheduleMeta.breakStartedAt) {
    const elapsed = Date.now() - S.scheduleMeta.breakStartedAt;
    saveScheduleMeta({ ...S.scheduleMeta, shiftMs: (S.scheduleMeta.shiftMs || 0) + elapsed, breakStartedAt: null });
  } else {
    saveScheduleMeta({ ...S.scheduleMeta, breakStartedAt: Date.now() });
  }
}

/** Single entry point for checking a task off, wherever the click came from. */
export async function setTaskDone(taskId, done) {
  if (!requireLogin('check off tasks')) return;
  const task = S.tasksCache[taskId];
  if (!task) return;

  // A task is "timed" only when it was on tonight's list with the schedule
  // running. Everything else still gets logged, just with its planned length.
  const timed = task.isTonight && S.scheduleMeta.startAt != null;
  let row = null;
  let metaSaved = null;

  if (timed) {
    row = computeSchedule().rows.find(r => r.task.id === taskId) || null;
    const completions = { ...(S.scheduleMeta.completions || {}) };
    const next = { ...S.scheduleMeta, completions };

    if (done) {
      completions[taskId] = { startedAt: row ? row.start : Date.now(), endedAt: Date.now() };
      if (row && row.state === 'active') {
        // Finishing the current task re-anchors everything after it to now.
        next.shiftMs = 0;
        next.breakStartedAt = null;
      }
    } else {
      delete completions[taskId];
    }
    S.tasksCache[taskId] = { ...task, done };   // apply locally first, so the
    metaSaved = saveScheduleMeta(next);       // list doesn't jump between writes
  }
  // Every write below is queued now, in this order, without waiting for the server to
  // confirm the schedule first: offline, that wait would hold the task's own Done back
  // until the connection returned (and lose it if the app closed), and an Undo queued
  // meanwhile could land before it.

  if (done) {
    const endedAt = Date.now();
    const plannedMin = Math.max(1, Number(task.time) || S.settings.defaultMinutes);
    const measured = timed && row;
    recordHistory(taskId, {
      name: task.name,
      cls: task.cls,
      plannedMin,
      actualMs: measured ? Math.max(0, endedAt - row.start) : plannedMin * 60000,
      estimated: !measured,
      endedAt
    });
  } else {
    removeHistory(taskId);
  }

  S.tasksCache[taskId] = { ...task, done };
  await Promise.all([metaSaved, updateTaskInDb(taskId, { done })]);
}

export async function stepTask(taskId, dir) {
  const task = S.tasksCache[taskId];
  if (!task) return;
  const next = stepMinutes(task.time, dir);
  S.tasksCache[taskId] = { ...task, time: next };   // instant, so the arrows feel live
  S.tonightSignature = null;
  renderTonight();
  renderSchedule();
  await updateTaskInDb(taskId, { time: next });
}

/* ------------------------------------------------------------------ *
 * Undo
 *
 * snapshotForUndo() takes everything a quick action can change about one task: its own
 * fields, the whole schedule state and its history entry. restoreUndo() writes back only
 * what differs now, so it puts the task exactly where it was. Calling setTaskDone(id, false)
 * is not enough to undo a Done: finishing the current task also resets shiftMs and
 * breakStartedAt, and those have to come back too.
 * ------------------------------------------------------------------ */

const UNDO_FIELDS = ['done', 'isTonight', 'orderIndex', 'time'];

function historyEntryFor(taskId) {
  for (const [key, day] of Object.entries(S.historyCache)) {
    const entry = day.entries?.[taskId];
    if (entry) return { key, entry };
  }
  return null;
}

const cleanMeta = (m) => ({
  startAt: m?.startAt ?? null,
  shiftMs: m?.shiftMs || 0,
  breakStartedAt: m?.breakStartedAt ?? null,
  completions: m?.completions || {},
});

/** Everything about a task that a quick action can change, taken before the action. */
export function snapshotForUndo(taskId) {
  const task = S.tasksCache[taskId];
  if (!task) return null;
  const fields = {};
  UNDO_FIELDS.forEach(k => { if (task[k] !== undefined) fields[k] = task[k]; });
  const hist = historyEntryFor(taskId);
  return {
    taskId,
    fields: JSON.parse(JSON.stringify(fields)),
    meta: JSON.parse(JSON.stringify(cleanMeta(S.scheduleMeta))),
    history: hist ? JSON.parse(JSON.stringify(hist)) : null,
  };
}

/** Puts a task (and the schedule) back exactly as snapshotForUndo() found them. */
export async function restoreUndo(snap) {
  if (!snap || !requireLogin('undo that')) return;
  const { taskId } = snap;
  const current = S.tasksCache[taskId];
  if (!current) return;                          // deleted in the meantime: nothing to restore

  const patch = {};
  for (const k of UNDO_FIELDS) {
    if (snap.fields[k] !== undefined && current[k] !== snap.fields[k]) patch[k] = snap.fields[k];
  }
  const metaChanged = JSON.stringify(cleanMeta(S.scheduleMeta)) !== JSON.stringify(snap.meta);

  // Locally first, so both lists (and the Lock Screen plan, which syncs on every
  // schedule render) show the old state at once.
  S.tasksCache[taskId] = { ...current, ...patch };
  S.tonightSignature = null;
  S.scheduleSignature = null;
  renderTonight();
  const writes = [];
  if (metaChanged) writes.push(saveScheduleMeta(snap.meta));   // renders the schedule
  else renderSchedule();
  if (Object.keys(patch).length) writes.push(updateTaskInDb(taskId, patch));

  const logged = historyEntryFor(taskId);
  if (snap.history) {
    if (!logged || JSON.stringify(logged.entry) !== JSON.stringify(snap.history.entry)) {
      writes.push(recordHistory(taskId, snap.history.entry));
    }
  } else if (logged) {
    writes.push(removeHistory(taskId));
  } else if (patch.done === false) {
    // The Done's history entry may not have come back from the database yet.
    setTimeout(() => {
      if (historyEntryFor(taskId) && S.tasksCache[taskId] && !S.tasksCache[taskId].done) removeHistory(taskId);
    }, 1500);
  }
  await Promise.all(writes);
}

let undoToast = null;

/** Shows a 5-second toast with Undo. A newer one replaces it (each keeps its own snapshot). */
export function offerUndo(message, snap) {
  dismissToast(undoToast);
  const wrap = $('toast-wrap');
  const before = wrap ? wrap.lastElementChild : null;
  const ret = showToast(message, 'Undo', () => { undoToast = null; restoreUndo(snap); }, 5000);
  // showToast may hand back the toast (or a handle with dismiss()); otherwise it's the newest one.
  undoToast = ret && (typeof ret.dismiss === 'function' || ret.nodeType === 1)
    ? ret
    : (wrap && wrap.lastElementChild !== before ? wrap.lastElementChild : null);
}

function dismissToast(t) {
  if (!t) return;
  if (typeof t.dismiss === 'function') { t.dismiss(); return; }
  if (t.nodeType === 1 && t.isConnected && !t.classList.contains('out')) {
    t.classList.add('out');
    setTimeout(() => t.remove(), 220);
  }
}

const loggedIn = () => !!(S.userId && S.db);
const taskName = (id) => S.tasksCache[id]?.name || 'task';

/**
 * Checks a task off (or back on) and offers Undo. With lockTimer, it's the schedule's
 * current task and the Lock Screen timer starts for the next one, as "Done, next up" does.
 */
export async function setTaskDoneWithUndo(taskId, done, { lockTimer = false } = {}) {
  if (!loggedIn()) return setTaskDone(taskId, done);   // shows the log-in message
  const snap = snapshotForUndo(taskId);
  if (!snap) return;
  const secs = lockTimer ? nextTaskSeconds() : 0;
  const p = setTaskDone(taskId, done);         // applies the change locally before it returns
  S.tonightSignature = null;
  renderTonight();                             // so the row repaints at once, whatever the network
  if (lockTimer) startLockTimer(secs);
  offerUndo(done ? `Done: ${taskName(taskId)}` : `Marked not done: ${taskName(taskId)}`, snap);
  await p;
}

/** Takes a task off tonight's list (it stays in the planner and Upcoming), with Undo. */
export async function removeFromTonightWithUndo(taskId) {
  if (!loggedIn()) return updateTaskInDb(taskId, { isTonight: false });
  const snap = snapshotForUndo(taskId);
  if (!snap) return;
  const p = updateTaskInDb(taskId, { isTonight: false });
  offerUndo(`Moved off tonight: ${taskName(taskId)}`, snap);
  await p;
}

/** Gives a task 5 more minutes (the + button and the Lock Screen's +5 min), with Undo. */
export async function addTimeWithUndo(taskId) {
  if (!loggedIn() || !S.tasksCache[taskId]) return stepTask(taskId, 1);
  const snap = snapshotForUndo(taskId);
  const p = stepTask(taskId, 1);              // updates the task locally before it returns
  const row = computeSchedule().rows.find(r => r.task.id === taskId);
  offerUndo(row ? `${taskName(taskId)} now ends at ${fmtClock(row.end)}` : `Added time: ${taskName(taskId)}`, snap);
  await p;
}
