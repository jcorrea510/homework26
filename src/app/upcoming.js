// The Upcoming tab.
import { S } from './state.js';
import { dayKey, prettyDay, ymd } from './dates.js';
import { updateTaskInDb } from './db.js';
import { $, escapeHtml } from './dom.js';
import { colorFor } from './theme.js';

/* ------------------------------------------------------------------ *
 * Upcoming
 * ------------------------------------------------------------------ */

export function renderUpcoming() {
  const wrap = $('upcoming-body');
  wrap.innerHTML = '';

  const groups = new Map();
  Object.values(S.tasksCache).forEach(t => {
    if (t.done || t.isTonight) return;
    const key = dayKey(t.date);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  });

  const keys = [...groups.keys()].sort((a, b) => new Date(a) - new Date(b));
  if (!keys.length) {
    wrap.innerHTML = `
      <div class="empty">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>
        <p class="empty-title">Nothing waiting</p>
        <p class="empty-body">Everything unfinished is already on tonight's list.</p>
      </div>`;
    return;
  }

  const todayMs = new Date(new Date().toDateString()).getTime();

  keys.forEach(key => {
    const date = new Date(key);
    const overdue = date.getTime() < todayMs;

    const head = document.createElement('div');
    head.className = 'up-head';
    head.style.color = overdue ? 'var(--warn)' : 'var(--muted)';
    head.textContent = overdue ? `${prettyDay(ymd(date))} \u00b7 past due` : prettyDay(ymd(date));

    const ul = document.createElement('ul');
    ul.className = 'up-list';
    groups.get(key).forEach(t => {
      const li = document.createElement('li');
      li.className = 'up-row';
      li.innerHTML = `
        <span class="flex-1 min-w-0">
          <span class="font-semibold" style="color:${colorFor(t.cls)}">${escapeHtml(t.cls)}</span>
          <span class="ml-1">${escapeHtml(t.name)}</span>
        </span>
        <button class="btn btn-secondary btn-sm up-add" aria-label="Add ${escapeHtml(t.name)} to tonight">Tonight</button>`;
      li.querySelector('button').onclick = () => {
        updateTaskInDb(t.id, { isTonight: true, orderIndex: Date.now() });
        renderUpcoming();
      };
      ul.appendChild(li);
    });

    const section = document.createElement('div');
    section.append(head, ul);
    wrap.appendChild(section);
  });
}
