// Small helpers that read app state: tonight's tasks, how long a task took,
// and how long a new task should be. tonightTasks and stepMinutes come from
// shared/schedule.js, the same rules the api/ functions use.
import { S } from './state.js';
import { tonightTasks as tonightFrom } from '../../shared/schedule.js';

/** Steps by 5, but by 1 below five so short tasks are reachable. */
export { stepMinutes } from '../../shared/schedule.js';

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

/** Minutes a finished task actually took, from the live schedule or from history. */
export function actualMinutes(taskId) {
  const c = S.scheduleMeta.completions?.[taskId];
  if (c && c.startedAt != null && c.endedAt != null) return Math.max(0, Math.round((c.endedAt - c.startedAt) / 60000));
  const e = S.historyIndex[taskId];
  if (e && !e.estimated && e.actualMs != null) return Math.max(0, Math.round(e.actualMs / 60000));
  return null;
}

/** Tonight's list in its order. */
export function tonightTasks() {
  return tonightFrom(Object.values(S.tasksCache));
}
