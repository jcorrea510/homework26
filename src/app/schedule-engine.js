// Works out tonight's schedule from the task list.
// api/_schedule.js mirrors these rules on the server; change both together.
import { S } from './state.js';
import { tonightTasks } from './helpers.js';

/* ------------------------------------------------------------------ *
 * Schedule engine
 *
 * The schedule is derived from tonight's list every time it renders, so
 * editing a duration or dragging a task updates it instantly. Only the
 * anchor time, accumulated break time and per-task completion stamps are
 * stored.
 * ------------------------------------------------------------------ */

export function computeSchedule(now = Date.now()) {
  const tasks = tonightTasks();
  const anchor = S.scheduleMeta.startAt;
  if (anchor == null) return { started: false, rows: [], active: null, finishAt: null };

  // Live break time pushes the current task's start forward at the same rate
  // as the clock, so the countdown holds steady while you're away.
  const shift = (S.scheduleMeta.shiftMs || 0) +
    (S.scheduleMeta.breakStartedAt ? now - S.scheduleMeta.breakStartedAt : 0);

  const rows = [];
  let cursor = anchor;
  let active = null;

  for (const t of tasks) {
    const dur = Math.max(1, Number(t.time) || S.settings.defaultMinutes) * 60000;

    if (t.done) {
      const c = S.scheduleMeta.completions?.[t.id] || {};
      const start = c.startedAt ?? cursor;
      const end = c.endedAt ?? (start + dur);
      rows.push({ task: t, start, end, state: 'done' });
      cursor = Math.max(cursor, end);
    } else if (!active) {
      const start = cursor + shift;
      const end = start + dur;
      const row = { task: t, start, end, state: 'active' };
      rows.push(row);
      active = row;
      cursor = end;
    } else {
      const end = cursor + dur;
      rows.push({ task: t, start: cursor, end, state: 'upcoming' });
      cursor = end;
    }
  }

  return { started: true, rows, active, finishAt: rows.length ? cursor : null };
}
