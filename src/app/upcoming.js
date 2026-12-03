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
    wrap.innerHTML = `<p class="text-sm" style="color:var(--muted)">Nothing waiting. Everything unfinished is already on tonight's list.</p>`;
    return;
  }

  const todayMs = new Date(new Date().toDateString()).getTime();

  keys.forEach(key => {
    const date = new Date(key);
    const overdue = date.getTime() < todayMs;

    const head = document.createElement('div');
    head.className = 'text-xs font-semibold mb-1.5 mt-1';
    head.style.color = overdue ? 'var(--warn)' : 'var(--muted)';
    head.textContent = overdue ? `${prettyDay(ymd(date))} \u00b7 past due` : prettyDay(ymd(date));

    const ul = document.createElement('ul');
    ul.className = 'space-y-1';
    groups.get(key).forEach(t => {
      const li = document.createElement('li');
      li.className = 'flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs';
      li.style.background = 'var(--panel-2)';
      li.innerHTML = `
        <span class="flex-1 min-w-0">
          <span class="font-semibold" style="color:${colorFor(t.cls)}">${escapeHtml(t.cls)}</span>
          <span class="ml-1">${escapeHtml(t.name)}</span>
        </span>
        <button class="shrink-0 px-2 py-1 rounded-md text-xs font-semibold"
                style="background:var(--accent);color:var(--on-accent)">Tonight</button>`;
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
