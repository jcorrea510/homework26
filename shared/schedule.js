// The schedule engine, shared by the app (browser) and the api/ functions (Node).
//
// Pure ES module: no DOM, no Node APIs, no globals beyond the language and Intl.
// Everything comes in as arguments (tasks, schedule meta, settings, now, time
// zone), so the app's own buttons and the Lock Screen buttons (api/live-action)
// compute exactly the same schedule and the same notifications.
//
// This file is also served as a static file by Vercel (it sits outside api/),
// so it must never hold anything secret.

export const DEFAULT_TZ = 'America/New_York';

/* ------------------------------------------------------------------ *
 * Notification settings (settings.notify in the user's settings doc)
 * ------------------------------------------------------------------ */

export const WARN_MINUTES = Object.freeze([1, 2, 3, 5, 10, 15]);
export const BREAK_MINUTES = Object.freeze([5, 10, 15, 20, 30]);

export const NOTIFY_DEFAULTS = Object.freeze({
  start: true,        // "Time to start" when the next task's slot begins
  warn: true,         // "<N> minutes left" before a task's time is up
  warnMinutes: 5,     // one of WARN_MINUTES
  end: true,          // "Time's up"
  nextUp: true,       // "Next up: <task>." / "That's everything for tonight." on time's up
  breakEnd: true,     // while on a break, remind me to come back
  breakMinutes: 10,   // one of BREAK_MINUTES
});

/** The allowed value nearest to v (ties go to the smaller one), or fallback when v isn't a number. */
function snap(v, allowed, fallback) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return allowed.reduce((best, a) => (Math.abs(a - n) < Math.abs(best - n) ? a : best), allowed[0]);
}

/**
 * Notification settings from untrusted input (a Firestore doc, a request):
 * unknown keys are dropped, non-booleans fall back to the default, minutes
 * are snapped to the allowed choices. Always returns a complete new object.
 */
export function normalizeNotify(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const bool = k => (typeof src[k] === 'boolean' ? src[k] : NOTIFY_DEFAULTS[k]);
  return {
    start: bool('start'),
    warn: bool('warn'),
    warnMinutes: snap(src.warnMinutes, WARN_MINUTES, NOTIFY_DEFAULTS.warnMinutes),
    end: bool('end'),
    nextUp: bool('nextUp'),
    breakEnd: bool('breakEnd'),
    breakMinutes: snap(src.breakMinutes, BREAK_MINUTES, NOTIFY_DEFAULTS.breakMinutes),
  };
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

/** This device's IANA time zone ('' if the runtime can't tell). The app passes it to the functions below. */
export function localTz() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}

/** "7:05 PM" in the given IANA time zone (DEFAULT_TZ when missing or unknown). */
export function fmtClock(ms, tz) {
  const opts = { hour: 'numeric', minute: '2-digit' };
  try {
    return new Date(ms).toLocaleTimeString('en-US', { ...opts, timeZone: tz || DEFAULT_TZ });
  } catch {
    return new Date(ms).toLocaleTimeString('en-US', { ...opts, timeZone: DEFAULT_TZ });
  }
}

/** 'YYYY-MM-DD' in the user's time zone (the app's history docs are keyed by local day). */
export function ymd(ms, tz) {
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz || DEFAULT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: DEFAULT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Steps by 5, but by 1 below five so short tasks are reachable. */
export function stepMinutes(value, dir) {
  const v = Math.max(1, Number(value) || 1);
  if (dir < 0) return v > 5 ? Math.max(5, v - 5) : Math.max(1, v - 1);
  return v < 5 ? v + 1 : Math.min(600, v + 5);
}

/** Tonight's list in its order. Takes an array of tasks (the app passes Object.values(tasksCache)). */
export function tonightTasks(tasks) {
  return tasks.filter(t => t.isTonight).sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0));
}

/* ------------------------------------------------------------------ *
 * The schedule
 *
 * Derived from tonight's list every time, so editing a duration or dragging
 * a task updates it at once. Only the anchor time (startAt), accumulated
 * break time (shiftMs), a running break (breakStartedAt) and per-task
 * completion stamps are stored (meta).
 * ------------------------------------------------------------------ */

/**
 * @param tasks          all tasks (only isTonight ones are used)
 * @param meta           { startAt, shiftMs, breakStartedAt, completions }
 * @param defaultMinutes length of a task with no time of its own
 * @param now            ms; a running break pushes the current task forward by now - breakStartedAt
 * @returns { started, rows: [{ task, start, end, state: 'done'|'active'|'upcoming' }], active, finishAt }
 */
export function computeSchedule(tasks, meta, defaultMinutes, now = Date.now()) {
  const list = tonightTasks(tasks);
  const anchor = meta.startAt;
  if (anchor == null) return { started: false, rows: [], active: null, finishAt: null };
  // Live break time pushes the current task's start forward at the same rate
  // as the clock, so the countdown holds steady while you're away.
  const shift = (meta.shiftMs || 0) + (meta.breakStartedAt ? now - meta.breakStartedAt : 0);
  const rows = [];
  let cursor = anchor, active = null;
  for (const t of list) {
    const dur = Math.max(1, Number(t.time) || defaultMinutes) * 60000;
    if (t.done) {
      const c = meta.completions?.[t.id] || {};
      const start = c.startedAt ?? cursor;
      const end = c.endedAt ?? (start + dur);
      rows.push({ task: t, start, end, state: 'done' });
      cursor = Math.max(cursor, end);
    } else if (!active) {
      const start = cursor + shift;
      const row = { task: t, start, end: start + dur, state: 'active' };
      rows.push(row);
      active = row;
      cursor = row.end;
    } else {
      const end = cursor + dur;
      rows.push({ task: t, start: cursor, end, state: 'upcoming' });
      cursor = end;
    }
  }
  return { started: true, rows, active, finishAt: rows.length ? cursor : null };
}

/* ------------------------------------------------------------------ *
 * Lock Screen card (Live Activity through PushWard)
 * ------------------------------------------------------------------ */

/** A short label under each step: the course, or the task itself for quick tasks. */
export function liveLabel(t) {
  const cls = String(t.cls || '').trim();
  if (cls && !/^(custom|other)$/i.test(cls)) return cls;
  const name = String(t.name || 'Task').trim();
  return name.length > 14 ? name.slice(0, 13).trimEnd() + '…' : name;
}

/**
 * The schedule's shape for the Lock Screen card (no clock ticks in it), or null.
 * @param colors { [taskId]: '#rrggbb' } (the app: colorFor(task.cls); the server: the last plan's colours)
 */
export function planLive(info, meta, { tz, colors = {} } = {}) {
  if (!info.started || !info.active) return null;
  const onBreak = !!meta.breakStartedAt;
  const a = info.active;
  return {
    steps: info.rows.map(r => ({
      id: r.task.id, label: liveLabel(r.task), name: r.task.name || 'Task',
      minutes: Math.max(1, Math.round((r.end - r.start) / 60000)), color: colors[r.task.id] || '',
    })),
    current: info.rows.indexOf(a),
    activeStart: onBreak ? 0 : a.start,
    activeEnd: onBreak ? 0 : a.end,
    startLabel: onBreak ? '' : fmtClock(a.start, tz),
    finishLabel: onBreak ? '' : fmtClock(info.finishAt, tz),
    onBreak,
    tz,
  };
}

/* ------------------------------------------------------------------ *
 * Push notifications
 * ------------------------------------------------------------------ */

/** Items closer than this when the plan is made are left out (no ping for something happening right now). */
export const LEAD_MS = 30000;

/**
 * The notifications the server should send, given the schedule as it stands.
 * Each item is { at, kind: 'start' | 'warn' | 'end' | 'break', title, body }.
 *
 * - start: "Time to start" when the active task's slot begins (only if that's > 30 s away)
 * - warn:  "<N> minutes left" at end - N min, for each unfinished task, if that's > 30 s away
 *          and after the task's start (a task shorter than N minutes gets none)
 * - end:   "Time's up" at each unfinished task's end, with "Next up: …" unless nextUp is off
 * - break: while on a break, only "Break's over" at breakStartedAt + breakMinutes (if still ahead)
 *
 * Call it when the schedule or settings change, with the time of that change:
 * the 30-second rule is about when the plan is made. Re-running it every second
 * would drop an item from the list 30 s before it's due, and the replacement
 * plan would cancel it on the server.
 *
 * @param notify settings.notify (any shape; normalized here, missing = defaults)
 */
export function planPushItems(info, meta, now, tz, notify) {
  if (!info.started || !info.active) return [];
  const n = normalizeNotify(notify);
  const nm = r => r.task.name || 'your task';
  const a = info.active;

  if (meta.breakStartedAt) {
    // On a break the clock is paused, so nothing else can be timed; just the reminder.
    const at = meta.breakStartedAt + n.breakMinutes * 60000;
    return n.breakEnd && at > now
      ? [{ at, kind: 'break', title: "Break's over", body: `Back to ${nm(a)}.` }]
      : [];
  }

  const rest = info.rows.filter(r => r.state !== 'done');
  const items = [];
  if (n.start && a.start > now + LEAD_MS) {
    items.push({ at: a.start, kind: 'start', title: 'Time to start', body: `Start ${nm(a)} — done by ${fmtClock(a.end, tz)}.` });
  }
  const warnMs = n.warnMinutes * 60000;
  const warnTitle = `${n.warnMinutes} minute${n.warnMinutes === 1 ? '' : 's'} left`;
  rest.forEach((r, i) => {
    if (r.end <= now) return;
    const warnAt = r.end - warnMs;
    if (n.warn && warnAt > now + LEAD_MS && warnAt > r.start) {
      items.push({ at: warnAt, kind: 'warn', title: warnTitle, body: `Wrap up ${nm(r)} — time's up at ${fmtClock(r.end, tz)}.` });
    }
    if (!n.end) return;
    const next = rest[i + 1];
    const tail = !n.nextUp ? '' : next ? ` Next up: ${nm(next)}.` : " That's everything for tonight.";
    items.push({ at: r.end, kind: 'end', title: "Time's up", body: `You should be done with ${nm(r)}.` + tail });
  });
  return items;
}

/* ------------------------------------------------------------------ *
 * Done / +5 min
 * ------------------------------------------------------------------ */

/**
 * Works out the writes for a Lock Screen button, the way the app's own
 * Done and +5 min do it. Returns null when the card was out of date (its task
 * isn't the current one any more), so a double tap can't finish two tasks.
 * @returns { taskPatch, schedule?, history?, tasks, meta } — tasks/meta as they are after the change
 */
export function applyAction(action, taskId, { tasks, meta, defaultMinutes, tz }, now = Date.now()) {
  const info = computeSchedule(tasks, meta, defaultMinutes, now);
  const row = info.active;
  if (!row || row.task.id !== taskId) return null;
  const task = row.task;

  if (action === 'plus5') {
    const time = stepMinutes(task.time, 1);
    return {
      taskPatch: { time },
      tasks: tasks.map(t => (t.id === task.id ? { ...t, time } : t)),
      meta,
    };
  }

  // done: the app's setTaskDone(active, true). Finishing the current task
  // re-anchors everything after it to now (and ends any break).
  const completions = { ...(meta.completions || {}), [task.id]: { startedAt: row.start, endedAt: now } };
  const nextMeta = {
    startAt: meta.startAt ?? null, shiftMs: 0, breakStartedAt: null, completions,
  };
  const plannedMin = Math.max(1, Number(task.time) || defaultMinutes);
  return {
    taskPatch: { done: true },
    schedule: nextMeta,
    history: {
      day: ymd(now, tz),
      entry: {
        name: task.name, cls: task.cls, plannedMin,
        actualMs: Math.max(0, now - row.start), estimated: false, endedAt: now,
      },
    },
    tasks: tasks.map(t => (t.id === task.id ? { ...t, done: true } : t)),
    meta: nextMeta,
  };
}
