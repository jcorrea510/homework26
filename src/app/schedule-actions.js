// What the schedule's buttons do: start, stop, break, check a task off, change a length.
// api/_schedule.js mirrors setTaskDone for the Lock Screen's Done button; change both together.
import { S } from './state.js';
import { requireLogin, saveScheduleMeta, updateTaskInDb } from './db.js';
import { $ } from './dom.js';
import { stepMinutes, tonightTasks } from './helpers.js';
import { recordHistory, removeHistory } from './history.js';
import { showMessage } from './modals.js';
import { computeSchedule } from './schedule-engine.js';
import { renderSchedule } from './schedule-view.js';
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
    saveScheduleMeta(next);                   // list doesn't jump between writes
  }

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
  S.tonightSignature = null;                  // show it now; never wait for the server
  renderTonight();
  renderSchedule();
  await updateTaskInDb(taskId, { done });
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
