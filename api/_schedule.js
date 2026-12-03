// The schedule engine, server copy. The same rules as computeSchedule,
// setTaskDone, stepMinutes, planLive and planPushItems in index.html, so the
// Lock Screen buttons do exactly what the app's own Done and +5 min do.
// If you change one side, change the other.

export const DEFAULT_TZ = 'America/New_York';

export function stepMinutes(value, dir) {
  const v = Math.max(1, Number(value) || 1);
  if (dir < 0) return v > 5 ? Math.max(5, v - 5) : Math.max(1, v - 1);
  return v < 5 ? v + 1 : Math.min(600, v + 5);
}

export function tonightTasks(tasks) {
  return tasks.filter(t => t.isTonight).sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0));
}

export function computeSchedule(tasks, meta, defaultMinutes, now = Date.now()) {
  const list = tonightTasks(tasks);
  const anchor = meta.startAt;
  if (anchor == null) return { started: false, rows: [], active: null, finishAt: null };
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

export function fmtClock(ms, tz) {
  try {
    return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz || DEFAULT_TZ });
  } catch {
    return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: DEFAULT_TZ });
  }
}

/** 'YYYY-MM-DD' in the user's time zone (the app's history docs are keyed by local day). */
export function ymd(ms, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz || DEFAULT_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function liveLabel(t) {
  const cls = String(t.cls || '').trim();
  if (cls && !/^(custom|other)$/i.test(cls)) return cls;
  const name = String(t.name || 'Task').trim();
  return name.length > 14 ? name.slice(0, 13).trimEnd() + '…' : name;
}

/** The Lock Screen plan, as planLive in the app makes it. Colours come from the last plan the app sent. */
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

export function planPushItems(info, meta, now, tz) {
  if (!info.started || !info.active || meta.breakStartedAt) return [];
  const nm = r => r.task.name || 'your task';
  const rest = info.rows.filter(r => r.state !== 'done');
  const items = [];
  const a = info.active;
  if (a.start > now + 30000) {
    items.push({ at: a.start, title: 'Time to start', body: `Start ${nm(a)} — done by ${fmtClock(a.end, tz)}.` });
  }
  rest.forEach((r, i) => {
    if (r.end <= now) return;
    const next = rest[i + 1];
    items.push({
      at: r.end, title: "Time's up",
      body: `You should be done with ${nm(r)}.` + (next ? ` Next up: ${nm(next)}.` : " That's everything for tonight."),
    });
  });
  return items;
}

/**
 * Works out the writes for a Lock Screen button, the way the app's own
 * Done and +5 min do it. Returns null when the card was out of date (its task
 * isn't the current one any more), so a double tap can't finish two tasks.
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

  // done: setTaskDone(active, true)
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
