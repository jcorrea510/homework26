// The week planner (wide layout), and adding a quick task to tonight.
import { S } from './state.js';
import { DEFAULT_MINUTES } from './config.js';
import { addDays, dayKey, getNextSchoolDay } from './dates.js';
import { addTaskToDb, deleteTaskFromDb, updateTaskInDb } from './db.js';
import { $, CARET_DOWN, CARET_UP, CHECK_SVG, escapeHtml } from './dom.js';
import { suggestMinutes } from './helpers.js';
import { setTaskDone, stepTask } from './schedule-actions.js';
import { colorFor } from './theme.js';
import { showToast } from './toasts.js';
import { buildCalendarMobile, paintCalendarMobile } from './week-mobile.js';

/* ------------------------------------------------------------------ *
 * Rendering: week planner
 * ------------------------------------------------------------------ */

export const calendarLists = new Map();   // "dateString|Class" -> <ul>
export const calendarOtherSections = new Map(); // "dateString" -> <section>

export function buildCalendar() {
  if (S.mobileMode) return buildCalendarMobile();
  const grid = $('calendar-grid');
  grid.className = 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4 items-start';
  grid.innerHTML = '';
  calendarLists.clear();
  calendarOtherSections.clear();

  const todayStr = new Date().toDateString();
  const end = addDays(S.weekStart, 4);
  $('week-label').textContent =
    `${S.weekStart.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`;

  for (let i = 0; i < 5; i++) {
    const day = addDays(S.weekStart, i);
    const dateStr = day.toDateString();
    const isToday = dateStr === todayStr;

    const card = document.createElement('div');
    card.className = 'panel p-4 flex flex-col';

    const head = document.createElement('div');
    head.className = 'mb-3';
    head.innerHTML = `
      <div class="text-sm font-bold">${day.toLocaleDateString(undefined, { weekday: 'long' })}</div>
      <div class="text-xs" style="color:${isToday ? 'var(--accent)' : 'var(--muted)'}">
        ${isToday ? 'Today' : day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
      </div>`;
    card.appendChild(head);

    const scroller = document.createElement('div');
    scroller.className = 'flex-1 space-y-3';

    S.classList.forEach(cls => {
      const section = document.createElement('div');

      const label = document.createElement('div');
      label.className = 'text-xs font-semibold mb-1';
      label.style.color = colorFor(cls);
      label.textContent = cls;
      section.appendChild(label);

      const input = document.createElement('input');
      input.className = 'field w-full px-2 py-1.5 text-xs';
      input.placeholder = 'Add assignment…';
      input.setAttribute('aria-label', `Add ${cls} assignment for ${dateStr}`);
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        const name = e.target.value.trim();
        if (!name) return;
        const nextSchoolDay = getNextSchoolDay(new Date()).toDateString();
        addTaskToDb({
          id: crypto.randomUUID(),
          name,
          cls,
          time: suggestMinutes(cls),
          done: false,
          isTonight: dateStr === nextSchoolDay,
          date: dateStr,
          orderIndex: Date.now()
        });
        e.target.value = '';
      });
      section.appendChild(input);

      const ul = document.createElement('ul');
      ul.className = 'mt-1.5 space-y-1';
      section.appendChild(ul);
      calendarLists.set(`${dateStr}|${cls}`, ul);

      scroller.appendChild(section);
    });

    // Catch-all for quick tasks and anything from an older class list,
    // so nothing silently disappears from the planner.
    const other = document.createElement('div');
    other.className = 'hidden';
    other.innerHTML = `<div class="text-xs font-semibold mb-1" style="color:var(--muted)">Other</div>`;
    const otherUl = document.createElement('ul');
    otherUl.className = 'space-y-1';
    other.appendChild(otherUl);
    scroller.appendChild(other);
    calendarLists.set(`${dateStr}|__other`, otherUl);
    calendarOtherSections.set(dateStr, other);

    card.appendChild(scroller);
    grid.appendChild(card);
  }

  paintCalendar();
}

export function calendarRow(t) {
  const li = document.createElement('li');
  li.dataset.id = t.id;
  li.className = 'rounded-lg text-xs';
  li.style.background = 'var(--panel-2)';
  if (t.done) li.style.opacity = '.5';

  li.innerHTML = `
    <div class="flex items-center gap-2 px-2 py-1.5">
    <button class="tonight-btn shrink-0 w-4 h-4 rounded flex items-center justify-center"
            title="${t.isTonight ? "Remove from tonight" : "Add to tonight"}"
            style="border:2px solid ${t.isTonight ? 'var(--accent)' : 'var(--edge)'};background:${t.isTonight ? 'var(--accent)' : 'transparent'};color:var(--on-accent)">
      ${t.isTonight ? CHECK_SVG : ''}
    </button>
    <span class="flex-1 min-w-0 break-words ${t.done ? 'line-through' : ''}" style="color:${colorFor(t.cls)}">${escapeHtml(t.name)}</span>
    <button class="done-btn shrink-0 w-4 h-4 rounded-full flex items-center justify-center"
            title="Mark done"
            style="border:2px solid ${t.done ? 'var(--good)' : 'var(--edge)'};background:${t.done ? 'var(--good)' : 'transparent'};color:var(--on-good)">
      ${t.done ? CHECK_SVG : ''}
    </button>
    <button class="delete-btn shrink-0 leading-none px-0.5" title="Delete" style="color:var(--muted)">&times;</button>
    </div>
    ${S.settings.showDurations ? `
    <div class="flex items-center justify-center gap-1 px-2 pb-1.5">
      <span class="flex items-center rounded-md" style="border:1px solid var(--line)">
        <button class="cal-minus px-1" title="Less time">${CARET_DOWN}</button>
        <span class="cal-mins countdown w-6 text-center" style="color:var(--muted)">${Number(t.time) || DEFAULT_MINUTES}</span>
        <button class="cal-plus px-1" title="More time">${CARET_UP}</button>
      </span>
      <span style="color:var(--muted)">min</span>
    </div>` : ''}
  `;

  li.querySelector('.tonight-btn').addEventListener('click', () => {
    updateTaskInDb(t.id, { isTonight: !t.isTonight, orderIndex: t.isTonight ? (t.orderIndex || 0) : Date.now() });
  });
  li.querySelector('.done-btn').addEventListener('click', () => setTaskDone(t.id, !t.done));
  li.querySelector('.delete-btn').addEventListener('click', () => deleteWithUndo(t));
  const calMinus = li.querySelector('.cal-minus');
  if (calMinus) {
    calMinus.addEventListener('click', () => stepTask(t.id, -1));
    li.querySelector('.cal-plus').addEventListener('click', () => stepTask(t.id, 1));
  }
  return li;
}

/** Deletes immediately, but keeps a copy around so the toast can put it back. */
async function deleteWithUndo(task) {
  const snapshot = { ...task };
  await deleteTaskFromDb(task.id);
  showToast(`Deleted "${task.name}".`, 'Undo', () => addTaskToDb(snapshot));
}

export function paintCalendar() {
  if (S.mobileMode) return paintCalendarMobile();
  calendarLists.forEach(ul => ul.innerHTML = '');
  const used = new Set();

  Object.values(S.tasksCache).forEach(t => {
    const key = dayKey(t.date);
    if (!key) return;
    let ul = calendarLists.get(`${key}|${t.cls}`);
    if (!ul) {
      ul = calendarLists.get(`${key}|__other`);
      if (ul) used.add(key);
    }
    if (ul) ul.appendChild(calendarRow(t));
  });

  calendarOtherSections.forEach((section, key) => {
    section.classList.toggle('hidden', !used.has(key));
  });
}

export function addCustomTask() {
  const input = $('custom-task-input');
  const name = input.value.trim();
  if (!name) return;
  addTaskToDb({
    id: crypto.randomUUID(),
    name,
    cls: "Custom",
    time: suggestMinutes("Custom"),
    done: false,
    isTonight: true,
    date: getNextSchoolDay(new Date()).toDateString(),
    orderIndex: Date.now()
  });
  input.value = '';
}
