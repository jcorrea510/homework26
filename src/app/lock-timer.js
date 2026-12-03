// The iPhone Lock Screen timer, started through the Shortcuts app.
import { S } from './state.js';
import { computeSchedule } from './schedule-engine.js';

/* ------------------------------------------------------------------ *
 * Lock Screen timer
 *
 * Web apps can't create Live Activities, but the iPhone's own Clock
 * timer shows as one (Lock Screen + Dynamic Island). A one-action
 * shortcut named "Homework Timer" starts it for the number of seconds
 * we pass in. Only ever called from a tap, since iOS opens Shortcuts.
 * ------------------------------------------------------------------ */
export function startLockTimer(seconds, force = false) {
  if (!force && !S.settings.lockTimer) return;
  if (!(seconds >= 5)) return;
  const url = `shortcuts://run-shortcut?name=${encodeURIComponent('Homework Timer')}&input=text&text=${Math.round(seconds)}`;
  window.location.href = url;
}
/** Seconds the next task will run if you finish the current one now. */
export function nextTaskSeconds() {
  const info = computeSchedule();
  if (!info.active) return 0;
  const i = info.rows.indexOf(info.active);
  const next = info.rows.slice(i + 1).find(r => r.state !== 'done');
  return next ? (next.end - next.start) / 1000 : 0;
}
/** Seconds until the current task's start (if it hasn't started) or end. */
export function activeTaskSeconds() {
  const a = computeSchedule().active, now = Date.now();
  if (!a) return 0;
  return ((a.start > now ? a.start : a.end) - now) / 1000;
}
