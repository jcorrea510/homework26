// The once-a-day rollover of tonight's list.
import { collection, doc, writeBatch } from '../firebase.js';
import { S } from './state.js';
import { appId } from './config.js';
import { dayKey, getNextSchoolDay, ymd } from './dates.js';
import { saveScheduleMeta } from './db.js';
import { showToast } from './toasts.js';

/* ------------------------------------------------------------------ *
 * Daily rollover
 *
 * Once per day: completed work leaves the tonight list, anything due the
 * next school day joins it, and yesterday's schedule is retired.
 * ------------------------------------------------------------------ */

let rolloverBusy = false;

export async function maybeRollover() {
  if (!S.userId || !S.db || rolloverBusy || !S.tasksLoaded || !S.settingsLoaded) return;
  const today = ymd(new Date());
  if (S.settingsCache.lastRollover === today) return;

  rolloverBusy = true;
  try {
    const batch = writeBatch(S.db);
    const tasksRef = collection(S.db, `artifacts/${appId}/users/${S.userId}/tasks`);
    const dueNext = getNextSchoolDay(new Date()).toDateString();
    let added = 0, cleared = 0, i = 0;

    Object.values(S.tasksCache).forEach(t => {
      if (t.isTonight && t.done) {
        batch.set(doc(tasksRef, t.id), { isTonight: false }, { merge: true });
        cleared++;
      } else if (S.settings.autoAdd && !t.isTonight && !t.done && dayKey(t.date) === dueNext) {
        batch.set(doc(tasksRef, t.id), { isTonight: true, orderIndex: Date.now() + (i++) }, { merge: true });
        added++;
      }
    });

    batch.set(doc(S.db, `artifacts/${appId}/users/${S.userId}/data/settings`), { lastRollover: today }, { merge: true });
    await batch.commit();

    if (S.scheduleMeta.startAt != null && ymd(new Date(S.scheduleMeta.startAt)) !== today) {
      await saveScheduleMeta({ startAt: null, shiftMs: 0, breakStartedAt: null, completions: {} });
    }
    if (added || cleared) {
      const bits = [];
      if (cleared) bits.push(`cleared ${cleared} finished`);
      if (added) bits.push(`added ${added} due next school day`);
      showToast(`New day: ${bits.join(', ')}.`, null, null, 6000);
    }
  } catch (e) {
    console.error("Rollover failed:", e);
  } finally {
    rolloverBusy = false;
  }
}
