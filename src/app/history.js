// History of finished tasks: writing entries and rendering the History tab.
import { doc, setDoc } from '../firebase.js';
import { S } from './state.js';
import { appId } from './config.js';
import { addDays, fmtMinutes, prettyDay, ymd } from './dates.js';
import { trackWrite } from './db.js';
import { $, escapeHtml } from './dom.js';
import { colorFor } from './theme.js';

/* ------------------------------------------------------------------ *
 * History
 * ------------------------------------------------------------------ */

// History is a background record, so a failed write only logs (no error toast).
export function recordHistory(taskId, entry) {
  if (!S.userId || !S.db) return;
  const key = ymd(new Date(entry.endedAt));
  trackWrite(() => setDoc(doc(S.db, `artifacts/${appId}/users/${S.userId}/history`, key),
                          { entries: { [taskId]: entry } }, { merge: true }), { label: 'history', quiet: true });
}

export function removeHistory(taskId) {
  if (!S.userId || !S.db) return;
  for (const [key, day] of Object.entries(S.historyCache)) {
    if (day.entries && day.entries[taskId]) {
      const entries = { ...day.entries };
      delete entries[taskId];
      // full write, since merge can't delete a key from a nested map
      trackWrite(() => setDoc(doc(S.db, `artifacts/${appId}/users/${S.userId}/history`, key), { entries }),
                 { label: 'history', quiet: true });
      return;
    }
  }
}

export function renderHistory() {
  const wrap = $('history-body');
  const days = Object.keys(S.historyCache)
    .filter(k => Object.keys(S.historyCache[k].entries || {}).length)
    .sort().reverse();

  const cutoff = ymd(addDays(new Date(), -6));
  const weekMs = days.filter(d => d >= cutoff)
    .reduce((a, d) => a + Object.values(S.historyCache[d].entries).reduce((x, e) => x + (e.actualMs || 0), 0), 0);
  $('history-total').textContent = days.length ? `${fmtMinutes(Math.round(weekMs / 60000))} in the last 7 days` : '';

  wrap.innerHTML = '';
  if (!days.length) {
    wrap.innerHTML = `<p class="text-sm" style="color:var(--muted)">Check anything off and the day shows up here. Run the schedule while you work and it logs the real time instead of your estimate.</p>`;
    return;
  }

  days.forEach(key => {
    const entries = Object.values(S.historyCache[key].entries).sort((a, b) => (a.endedAt || 0) - (b.endedAt || 0));
    const totalMin = Math.round(entries.reduce((a, c) => a + (c.actualMs || 0), 0) / 60000);
    const anyEstimated = entries.some(e => e.estimated);

    const det = document.createElement('details');
    det.className = 'rounded-xl p-3';
    det.style.cssText = 'background:var(--panel-2);border:1px solid var(--line)';
    if (key === ymd(new Date())) det.open = true;
    det.innerHTML = `
      <summary class="cursor-pointer text-sm font-semibold flex justify-between items-baseline gap-3">
        <span>${prettyDay(key)}</span>
        <span class="text-xs shrink-0" style="color:var(--muted);font-weight:500">${anyEstimated ? '~' : ''}${fmtMinutes(totalMin)} &middot; ${entries.length} task${entries.length === 1 ? '' : 's'}</span>
      </summary>`;

    const ul = document.createElement('ul');
    ul.className = 'mt-3 space-y-1.5';
    entries.forEach(e => {
      const actual = Math.round((e.actualMs || 0) / 60000);
      const over = !e.estimated && actual > (e.plannedMin || 0);
      const li = document.createElement('li');
      li.className = 'text-xs flex justify-between items-baseline gap-3';
      li.innerHTML = `
        <span class="min-w-0"><span class="font-semibold" style="color:${colorFor(e.cls)}">${escapeHtml(e.cls)}</span> ${escapeHtml(e.name)}</span>
        <span class="shrink-0 countdown" style="color:${over ? 'var(--warn)' : 'var(--muted)'}">${
          e.estimated ? `${actual}m est` : `${e.plannedMin}&rarr;${actual}m`}</span>`;
      ul.appendChild(li);
    });
    det.appendChild(ul);
    wrap.appendChild(det);
  });
}
