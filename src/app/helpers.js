// Small helpers that read app state: tonight's tasks, how long a task took,
// and how long a new task should be. api/_schedule.js mirrors stepMinutes.
import { S } from './state.js';

/** Minutes to give a brand new task in this course. */
export function suggestMinutes(cls) {
  if (S.settings.smartDurations) {
    const samples = [];
    Object.values(S.historyCache).forEach(day =>
      Object.values(day.entries || {}).forEach(e => {
        if (e.cls === cls && e.actualMs != null && !e.estimated) samples.push(e.actualMs / 60000);
      }));
    if (samples.length >= 3) {
      samples.sort((a, b) => a - b);
      const mid = samples.length % 2
        ? samples[(samples.length - 1) / 2]
        : (samples[samples.length / 2 - 1] + samples[samples.length / 2]) / 2;
      return Math.min(240, Math.max(5, Math.round(mid / 5) * 5));
    }
  }
  return S.settings.defaultMinutes;
}

/** Steps by 5, but by 1 below five so short tasks are reachable. */
export function stepMinutes(value, dir) {
  const v = Math.max(1, Number(value) || 1);
  if (dir < 0) return v > 5 ? Math.max(5, v - 5) : Math.max(1, v - 1);
  return v < 5 ? v + 1 : Math.min(600, v + 5);
}

/** Minutes a finished task actually took, from the live schedule or from history. */
export function actualMinutes(taskId) {
  const c = S.scheduleMeta.completions?.[taskId];
  if (c && c.startedAt != null && c.endedAt != null) return Math.max(0, Math.round((c.endedAt - c.startedAt) / 60000));
  const e = S.historyIndex[taskId];
  if (e && !e.estimated && e.actualMs != null) return Math.max(0, Math.round(e.actualMs / 60000));
  return null;
}

export function tonightTasks() {
  return Object.values(S.tasksCache)
    .filter(t => t.isTonight)
    .sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0));
}
