// Renders the schedule, updates its clocks every second, and sends in-app notifications.
import { S } from './state.js';
import { DEFAULT_MINUTES } from './config.js';
import { fmtClock, fmtDur, fmtMinutes } from './dates.js';
import { $, CARET_DOWN, CARET_UP, CHECK_SVG, escapeHtml } from './dom.js';
import { paintFocus } from './focus.js';
import { nextTaskSeconds, startLockTimer } from './lock-timer.js';
import { notify, syncPushPlan } from './notifications.js';
import { addTimeWithUndo, setTaskDone, setTaskDoneWithUndo, stepTask } from './schedule-actions.js';
import { computeSchedule } from './schedule-engine.js';
import { playChime } from './sound.js';
import { attachSwipe, flashChange } from './swipe.js';
import { colorFor } from './theme.js';

/* ------------------------------------------------------------------ *
 * Rendering: schedule
 * ------------------------------------------------------------------ */

const scheduleList = $('schedule-list');

let scheduleRefs = [];
let chimedFor = null;

// Which schedule notifications have gone out, kept across reloads so
// reopening the app doesn't repeat one. Values: 'waiting' (seen before its
// start time) or 'sent'.
let notifyLog = {};
function markNotify(key, value) {
  notifyLog[key] = value;
  const keys = Object.keys(notifyLog);
  if (keys.length > 60) keys.slice(0, keys.length - 60).forEach(k => delete notifyLog[k]);
  try { localStorage.setItem('hh-notify-log', JSON.stringify(notifyLog)); } catch (e) { /* private mode */ }
}

// Timers stall while the app is in the background, so allow a little slack
// before a notification counts as too stale to send.
const NOTIFY_GRACE_MS = 2 * 60000;

function checkScheduleNotifications(active, now) {
  const name = active.task.name || 'your task';

  // Start: only when the start time was still ahead of us at some point,
  // so pressing Start for "now" doesn't immediately ping you.
  const startKey = `start|${active.task.id}|${active.start}`;
  if (now < active.start) {
    if (!notifyLog[startKey]) markNotify(startKey, 'waiting');
  } else if (notifyLog[startKey] === 'waiting' && now - active.start < NOTIFY_GRACE_MS) {
    markNotify(startKey, 'sent');
    notify('Time to start', `Start ${name} \u2014 done by ${fmtClock(active.end)}.`, 'hh-schedule');
  }

  const endKey = `end|${active.task.id}|${active.end}`;
  if (now >= active.end && now - active.end < NOTIFY_GRACE_MS && !notifyLog[endKey]) {
    markNotify(endKey, 'sent');
    notify("Time's up", `You should be done with ${name}.`, 'hh-schedule');
  }
}

// Schedule rows the user has tapped open (Done and time controls showing)
const expandedRows = new Set();

function structuralSig(info) {
  return JSON.stringify([
    info.started,
    !!S.userId,
    info.rows.map(r => [r.task.id, r.state, r.task.name, r.task.cls, expandedRows.has(r.task.id)])
  ]);
}

function toggleScheduleRow(id) {
  if (expandedRows.has(id)) expandedRows.delete(id); else expandedRows.add(id);
  renderSchedule();
}

function buildScheduleRow(row) {
  const t = row.task;
  const li = document.createElement('li');
  li.dataset.id = t.id;
  const label = `<span class="font-semibold" style="color:${colorFor(t.cls)}">${escapeHtml(t.cls)}</span><span class="ml-1.5">${escapeHtml(t.name)}</span>`;

  if (row.state === 'active') {
    li.className = 'sched-active p-4 rounded-xl';
    li.style.background = 'var(--panel-2)';
    li.style.border = '1px solid var(--accent)';
    li.innerHTML = `
      <div class="flex items-start justify-between gap-3 mb-3">
        <div class="text-sm min-w-0">${label}
          <div class="text-xs mt-1 js-times" style="color:var(--muted)"></div>
        </div>
        <div class="text-right shrink-0">
          <div class="countdown text-2xl font-bold js-clock"></div>
          <div class="text-xs js-note" style="color:var(--muted)"></div>
        </div>
      </div>
      <div class="bar mb-3 js-bar"><div class="js-fill" style="width:0%"></div></div>
      <div class="flex gap-2">
        <button class="sched-done flex-1 px-3 py-2 rounded-lg text-sm font-semibold" style="background:var(--good);color:var(--on-good)" aria-label="Done, next up: ${escapeHtml(t.name)}">Done, next up</button>
        <div class="sched-stepper flex items-center rounded-lg overflow-hidden shrink-0" style="background:var(--panel);border:1px solid var(--line)">
          <button class="sched-minus px-2.5 py-2" title="Less time">${CARET_DOWN}</button>
          <span class="js-mins text-sm font-semibold countdown w-14 text-center"></span>
          <button class="sched-plus px-2.5 py-2" title="More time">${CARET_UP}</button>
        </div>
      </div>`;
    li.querySelector('.sched-done').addEventListener('click', () => {
      const secs = nextTaskSeconds();
      setTaskDone(t.id, true);
      startLockTimer(secs);
    });
    li.querySelector('.sched-plus').addEventListener('click', () => stepTask(t.id, 1));
    li.querySelector('.sched-minus').addEventListener('click', () => stepTask(t.id, -1));
    attachSwipe(li, {
      scope: 'schedule',
      // With the Lock Screen timer on, Done has to run inside the gesture (iOS only opens
      // Shortcuts from a tap), so it happens at release with no slide.
      lead: { kind: 'done', finish: 'slide', instant: () => !!S.settings.lockTimer,
              run: () => setTaskDoneWithUndo(t.id, true, { lockTimer: true }) },
      trail: plusFive(li, t.id),
    });
    return {
      li, state: 'active',
      times: li.querySelector('.js-times'),
      clock: li.querySelector('.js-clock'),
      note: li.querySelector('.js-note'),
      bar: li.querySelector('.js-bar'),
      fill: li.querySelector('.js-fill'),
      mins: li.querySelector('.js-mins')
    };
  }

  const isDone = row.state === 'done';
  const open = expandedRows.has(t.id);
  li.className = `sched-row px-3 py-2 rounded-xl${open ? ' open' : ''}`;
  li.style.border = '1px solid var(--line)';
  li.style.opacity = open ? '1' : isDone ? '.45' : '.85';
  li.innerHTML = `
    <div class="sched-head flex items-center gap-3" role="button" tabindex="0" aria-expanded="${open}">
      <button class="sched-toggle shrink-0 w-5 h-5 rounded-full flex items-center justify-center"
              title="${isDone ? 'Mark not done' : 'Mark done'}" aria-label="${isDone ? 'Mark not done' : 'Mark done'}: ${escapeHtml(t.name)}"
              style="border:2px solid ${isDone ? 'var(--good)' : 'var(--edge)'};background:${isDone ? 'var(--good)' : 'transparent'};color:var(--on-good)">
        ${isDone ? CHECK_SVG : ''}
      </button>
      <span class="flex-1 min-w-0 text-sm ${isDone ? 'line-through' : ''}">${label}</span>
      <span class="text-xs shrink-0 countdown js-times" style="color:var(--muted)"></span>
    </div>
    ${!open ? '' : isDone ? `
    <div class="sched-more flex gap-2 mt-3">
      <button class="sched-undo flex-1 px-3 rounded-lg text-sm font-semibold" style="background:var(--panel);border:1px solid var(--line)">Mark not done</button>
    </div>` : `
    <div class="sched-more flex gap-2 mt-3">
      <button class="sched-done flex-1 px-3 rounded-lg text-sm font-semibold" style="background:var(--good);color:var(--on-good)">Done</button>
      <div class="sched-stepper flex items-center rounded-lg overflow-hidden shrink-0" style="background:var(--panel);border:1px solid var(--line)">
        <button class="sched-minus px-2.5" title="Less time">${CARET_DOWN}</button>
        <span class="js-mins text-sm font-semibold countdown w-14 text-center"></span>
        <button class="sched-plus px-2.5" title="More time">${CARET_UP}</button>
      </div>
    </div>`}`;
  const head = li.querySelector('.sched-head');
  head.addEventListener('click', (e) => { if (!e.target.closest('.sched-toggle')) toggleScheduleRow(t.id); });
  head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleScheduleRow(t.id); } });
  li.querySelector('.sched-toggle').addEventListener('click', () => { expandedRows.delete(t.id); setTaskDone(t.id, !isDone); });
  if (open && isDone) li.querySelector('.sched-undo').addEventListener('click', () => { expandedRows.delete(t.id); setTaskDone(t.id, false); });
  if (open && !isDone) {
    li.querySelector('.sched-done').addEventListener('click', () => { expandedRows.delete(t.id); setTaskDone(t.id, true); });
    li.querySelector('.sched-plus').addEventListener('click', () => stepTask(t.id, 1));
    li.querySelector('.sched-minus').addEventListener('click', () => stepTask(t.id, -1));
  }
  // Right = Done (Not done on a finished row), left = +5 min, like the row's own buttons.
  attachSwipe(li, {
    scope: 'schedule',
    lead: isDone
      ? { kind: 'notDone', finish: 'slide', run: () => { expandedRows.delete(t.id); return setTaskDoneWithUndo(t.id, false); } }
      : { kind: 'done', finish: 'slide', run: () => { expandedRows.delete(t.id); return setTaskDoneWithUndo(t.id, true); } },
    trail: isDone ? null : plusFive(li, t.id),
  });
  return { li, state: row.state, times: li.querySelector('.js-times'), mins: li.querySelector('.js-mins') };
}

/** The +5 min swipe: springs back, then the row's times flash with the new end. */
function plusFive(li, id) {
  return {
    kind: 'plus5', finish: 'snap',
    run: () => {
      const p = addTimeWithUndo(id);
      flashChange(...li.querySelectorAll('.js-times, .js-mins, .js-clock'));
      return p;
    },
  };
}

/**
 * Rebuilds the list only when the tasks or their states change; every other
 * tick just rewrites the clock text, so buttons keep focus and nothing flickers.
 */
export function renderSchedule() {
  const now = Date.now();
  const info = computeSchedule(now);
  const empty = $('schedule-empty');
  const sig = structuralSig(info);

  if (sig !== S.scheduleSignature) {
    S.scheduleSignature = sig;
    scheduleList.innerHTML = '';
    scheduleRefs = info.rows.map(row => {
      const ref = buildScheduleRow(row);
      scheduleList.appendChild(ref.li);
      return ref;
    });

    if (!info.started) {
      empty.classList.remove('hidden');
      empty.textContent = S.userId
        ? "Pick a start time and press Start schedule. Your tonight list becomes a timed run."
        : "Log in to plan your evening.";
    } else if (!info.rows.length) {
      empty.classList.remove('hidden');
      empty.textContent = "Nothing left to schedule.";
    } else {
      empty.classList.add('hidden');
    }
  }

  paintScheduleTimes(info, now);
  paintBreakControls(now);
}

function paintScheduleTimes(info, now) {
  info.rows.forEach((row, i) => {
    const ref = scheduleRefs[i];
    if (!ref) return;
    if (ref.mins && ref.state !== 'active') ref.mins.textContent = `${Math.max(1, Number(row.task.time) || DEFAULT_MINUTES)}m`;
    if (ref.state === 'done') {
      const planned = Math.max(1, Number(row.task.time) || DEFAULT_MINUTES);
      const actual = Math.max(0, Math.round((row.end - row.start) / 60000));
      ref.times.textContent = `${fmtClock(row.end)} \u00b7 ${planned}\u2192${actual}m`;
      ref.times.style.color = actual > planned ? 'var(--warn)' : 'var(--muted)';
      return;
    }
    ref.times.textContent = `${fmtClock(row.start)} \u2013 ${fmtClock(row.end)}`;
    if (ref.state !== 'active') return;

    const total = Math.max(1, row.end - row.start);
    const remaining = row.end - now;
    const pending = now < row.start;
    const over = remaining < 0;

    ref.clock.textContent = pending ? fmtDur(row.start - now)
                          : over ? `+${fmtDur(remaining)}`
                          : fmtDur(remaining);
    ref.clock.style.color = over ? 'var(--warn)' : 'var(--text)';
    if (ref.mins) ref.mins.textContent = `${Math.max(1, Number(row.task.time) || DEFAULT_MINUTES)}m`;
    ref.note.textContent = pending ? 'until start' : over ? 'over time' : 'left';
    ref.li.style.border = `1px solid ${over ? 'var(--warn)' : 'var(--accent)'}`;
    ref.bar.classList.toggle('over', over);
    ref.fill.style.width = `${pending ? 0 : Math.min(100, ((now - row.start) / total) * 100)}%`;
  });

  syncPushPlan(info, now);
  $('stop-schedule').classList.toggle('hidden', !info.started);
  $('focus-enter').classList.toggle('hidden', !info.started || !info.active);
  paintFocus(info, now);
  $('generate-schedule').textContent = info.started ? 'Restart' : 'Start schedule';

  if (info.started && info.active) {
    $('finish-label').textContent = `Done by ${fmtClock(info.finishAt)}`;
    const remaining = info.active.end - now;
    document.title = `${remaining < 0 ? '+' : ''}${fmtDur(remaining)} \u00b7 ${info.active.task.name}`;

    // Chime once, at the moment the task runs out. The window keeps a reload
    // on an already-overdue task from setting it off.
    const key = `${info.active.task.id}|${info.active.end}`;
    if (remaining <= 0 && remaining > -3000 && chimedFor !== key) {
      chimedFor = key;
      if (S.settings.chime) playChime();
    }
    if (!S.scheduleMeta.breakStartedAt && !S.pushReady) checkScheduleNotifications(info.active, now);
  } else {
    $('finish-label').textContent = (info.started && info.rows.length) ? 'All finished' : '';
    document.title = 'Homework Hub';
  }
}

function paintBreakControls(now) {
  const btn = $('break-btn');
  const info = $('break-info');
  if (S.scheduleMeta.breakStartedAt) {
    btn.textContent = 'Back to work';
    btn.style.cssText = 'background:var(--danger);color:#fff;border:none';
    info.textContent = `On break for ${fmtDur(now - S.scheduleMeta.breakStartedAt)} \u2014 the clock is paused.`;
  } else {
    btn.textContent = 'Take a break';
    btn.style.cssText = 'background:var(--panel-2);color:var(--text);border:1px solid var(--line)';
    const shifted = Math.round((S.scheduleMeta.shiftMs || 0) / 60000);
    info.textContent = shifted > 0 ? `Pushed back ${fmtMinutes(shifted)} by breaks so far.` : '';
  }
}

/** Runs once at startup, from main.js. */
export function initScheduleView() {
  try { notifyLog = JSON.parse(localStorage.getItem('hh-notify-log') || '{}') || {}; } catch (e) { /* private mode or bad data: start empty */ }
}
