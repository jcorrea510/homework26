// The once-a-day rollover of tonight's list.
import { collection, doc, writeBatch } from '../firebase.js';
import { S } from './state.js';
import { appId } from './config.js';
import { dayKey, getNextSchoolDay, ymd } from './dates.js';
import { saveScheduleMeta, trackWrite } from './db.js';
import { showToast } from './toasts.js';

/* ------------------------------------------------------------------ *
 * Daily rollover
 *
 * Once per day: completed work leaves the tonight list, anything due the
 * next school day joins it, and yesterday's schedule is retired.
 * ------------------------------------------------------------------ */

let rolloverBusy = false;
let rolloverFailedOn = null;   // a day whose rollover the server refused: don't loop on it

export function maybeRollover() {
  if (!S.userId || !S.db || rolloverBusy || !S.tasksLoaded || !S.settingsLoaded) return;
  const today = ymd(new Date());
  if (S.settingsCache.lastRollover === today || rolloverFailedOn === today) return;

  rolloverBusy = true;
  try {
    const tasksRef = collection(S.db, `artifacts/${appId}/users/${S.userId}/tasks`);
    const dueNext = getNextSchoolDay(new Date()).toDateString();
    const sets = [];
    let added = 0, cleared = 0, i = 0;

    Object.values(S.tasksCache).forEach(t => {
      if (t.isTonight && t.done) {
        sets.push([doc(tasksRef, t.id), { isTonight: false }]);
        cleared++;
      } else if (S.settings.autoAdd && !t.isTonight && !t.done && dayKey(t.date) === dueNext) {
        sets.push([doc(tasksRef, t.id), { isTonight: true, orderIndex: Date.now() + (i++) }]);
        added++;
      }
    });
    sets.push([doc(S.db, `artifacts/${appId}/users/${S.userId}/data/settings`), { lastRollover: today }]);

    // Not awaited: offline, the server's confirmation only comes once the connection is back,
    // and the new day should show now. Marked done locally so it doesn't run twice meanwhile.
    S.settingsCache = { ...S.settingsCache, lastRollover: today };
    trackWrite(() => {
      const batch = writeBatch(S.db);
      sets.forEach(([ref, data]) => batch.set(ref, data, { merge: true }));
      return batch.commit();
    }, { label: 'rollover', quiet: true }).then(ok => { if (!ok) rolloverFailedOn = today; });

    if (S.scheduleMeta.startAt != null && ymd(new Date(S.scheduleMeta.startAt)) !== today) {
      saveScheduleMeta({ startAt: null, shiftMs: 0, breakStartedAt: null, completions: {} });
    }
    if (added || cleared) {
      const bits = [];
      if (cleared) bits.push(`cleared ${cleared} finished`);
      if (added) bits.push(`added ${added} due next school day`);
      showToast(`New day: ${bits.join(', ')}.`, { ms: 6000 });
    }
  } catch (e) {
    console.error("Rollover failed:", e);
  } finally {
    rolloverBusy = false;
  }
}
