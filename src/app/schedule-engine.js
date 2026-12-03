// Tonight's schedule and its notifications, worked out from the app's state.
// The rules themselves live in shared/schedule.js, the one copy the app and the
// api/ functions both use (esbuild bundles it into assets/app.js), so the
// Lock Screen's Done / +5 min and the server's notifications match the app
// exactly. This module only passes the app's state in.
import { S } from './state.js';
import {
  computeSchedule as computeFrom, localTz, normalizeNotify,
  planLive as planLiveFrom, planPushItems as planPushFrom,
} from '../../shared/schedule.js';

export { BREAK_MINUTES, NOTIFY_DEFAULTS, WARN_MINUTES, localTz, normalizeNotify } from '../../shared/schedule.js';

/* ------------------------------------------------------------------ *
 * Schedule engine
 *
 * The schedule is derived from tonight's list every time it renders, so
 * editing a duration or dragging a task updates it instantly. Only the
 * anchor time, accumulated break time and per-task completion stamps are
 * stored.
 * ------------------------------------------------------------------ */

export function computeSchedule(now = Date.now()) {
  return computeFrom(Object.values(S.tasksCache), S.scheduleMeta, S.settings.defaultMinutes, now);
}

/** The account's notification settings, complete and checked (settings.notify may be missing or partial). */
export function currentNotify() {
  return normalizeNotify(S.settings.notify);
}

/**
 * The notifications for the schedule as it stands, worded in this device's
 * time zone and following the account's settings. Make the list when the
 * schedule or the settings change, not on every tick: anything less than
 * 30 seconds away is left out (see planPushItems in shared/schedule.js).
 */
export function planPushItems(info, now = Date.now()) {
  return planPushFrom(info, S.scheduleMeta, now, localTz(), currentNotify());
}

/** The Lock Screen card's plan. colors: { [taskId]: '#rrggbb' }. */
export function planLive(info, colors) {
  return planLiveFrom(info, S.scheduleMeta, { tz: localTz(), colors });
}
