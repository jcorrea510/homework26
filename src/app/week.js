// The week planner (wide layout), its rows, and adding a quick task to tonight.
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
 *
 * Below 1024px (phones and iPad portrait) the planner shows one day at a
 * time (week-mobile.js); five day columns don't fit there.
 * ------------------------------------------------------------------ */

export const calendarLists = new Map();   // "dateString|Class" -> <ul>
export const calendarOtherSections = new Map(); // "dateString" -> <section>

const DAY_MODE_QUERY = '(max-width: 1023px)';
let dayModeWired = false;
/** True when the planner shows one day at a time. */
export function plannerDayMode() {
  return S.mobileMode || window.matchMedia(DAY_MODE_QUERY).matches;
}
function wireDayMode() {
  if (dayModeWired) return;
  dayModeWired = true;
  const mq = window.matchMedia(DAY_MODE_QUERY);
  const rebuild = () => buildCalendar();
  if (mq.addEventListener) mq.addEventListener('change', rebuild); else if (mq.addListener) mq.addListener(rebuild);
}

const ICON_MOON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.2 14.6A8.5 8.5 0 0 1 9.4 3.8a.6.6 0 0 0-.8-.7 9.5 9.5 0 1 0 12.3 12.3.6.6 0 0 0-.7-.8z"/></svg>';
const ICON_CROSS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>';

/** Adds an assignment to the planner. Tonight's list gets it if it's due next school day. */
export function addPlannerTask(name, cls, dateStr) {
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
}

/**
 * A quiet "+ Add" line under each course that turns into the text box when tapped or
 * tabbed to, and back again when left empty. Seven courses times five days used to
 * be 35 always-open boxes.
 */
function ghostAdd(cls, dateStr, prettyDate) {
  const wrap = document.createElement('div');
  wrap.className = 'ghost-add';
  const label = `Add ${cls} assignment for ${prettyDate}`;

  const btn = document.createElement('button');
  btn.className = 'ghost-add-btn';
  btn.innerHTML = `${ICON_PLUS}<span>Add</span>`;
  btn.setAttribute('aria-label', label);
  btn.disabled = !S.userId;

  const input = document.createElement('input');
  input.className = 'field ghost-add-input hidden';
  input.placeholder = `${cls} assignment`;
  input.setAttribute('aria-label', label);
  input.setAttribute('enterkeyhint', 'done');
  input.setAttribute('autocapitalize', 'sentences');
  input.autocomplete = 'off';
  input.disabled = !S.userId;

  const open = () => {
    if (!S.userId) return;
    btn.classList.add('hidden');
    input.classList.remove('hidden');
    input.focus();
  };
  const close = () => {
    input.value = '';
    input.classList.add('hidden');
    btn.classList.remove('hidden');
  };
  btn.addEventListener('click', open);
  // Tabbing onto it opens it straight away (focus coming back from its own box doesn't).
  btn.addEventListener('focus', (e) => { if (e.relatedTarget && e.relatedTarget !== input) open(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); btn.focus(); return; }
    if (e.key !== 'Enter' || !S.userId) return;
    const name = input.value.trim();
    if (!name) return;
    addPlannerTask(name, cls, dateStr);
    input.value = '';            // stays open for the next one
  });
  input.addEventListener('blur', () => { if (!input.value.trim()) close(); });

  wrap.append(btn, input);
  return wrap;
}

export function buildCalendar() {
  wireDayMode();
  if (plannerDayMode()) return buildCalendarMobile();
  const grid = $('calendar-grid');
  grid.className = 'week-grid grid grid-cols-1 lg:grid-cols-5 gap-4 items-start';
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
    const pretty = day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

    const card = document.createElement('div');
    card.className = `panel day-card${isToday ? ' is-today' : ''}`;

    const head = document.createElement('div');
    head.className = 'day-head';
    head.innerHTML = `
      <div class="day-name">${day.toLocaleDateString(undefined, { weekday: 'long' })}</div>
      <div class="day-date">${isToday ? 'Today' : day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</div>`;
    card.appendChild(head);

    const scroller = document.createElement('div');
    scroller.className = 'day-body';

    S.classList.forEach(cls => {
      const section = document.createElement('div');
      section.className = 'course-group';
      section.style.setProperty('--course', colorFor(cls));

      const label = document.createElement('div');
      label.className = 'course-label';
      label.style.color = colorFor(cls);
      label.textContent = cls;
      section.appendChild(label);

      const ul = document.createElement('ul');
      ul.className = 'plan-list';
      section.appendChild(ul);
      calendarLists.set(`${dateStr}|${cls}`, ul);

      section.appendChild(ghostAdd(cls, dateStr, pretty));
      scroller.appendChild(section);
    });

    // Catch-all for quick tasks and anything from an older class list,
    // so nothing silently disappears from the planner.
    const other = document.createElement('div');
    other.className = 'course-group hidden';
    other.innerHTML = `<div class="course-label" style="color:var(--muted)">Other</div>`;
    const otherUl = document.createElement('ul');
    otherUl.className = 'plan-list';
    other.appendChild(otherUl);
    scroller.appendChild(other);
    calendarLists.set(`${dateStr}|__other`, otherUl);
    calendarOtherSections.set(dateStr, other);

    card.appendChild(scroller);
    grid.appendChild(card);
  }

  paintCalendar();
}

/**
 * One assignment: done circle on the left (like every other list), the name, then a
 * moon toggle for tonight's list and a delete X. Each control has a 44pt touch area
 * whose centre is at least 44px from its neighbour's, so a tap can't land on the wrong one.
 */
export function calendarRow(t) {
  const li = document.createElement('li');
  li.dataset.id = t.id;
  li.className = `plan-row${t.done ? ' is-done' : ''}`;
  const name = escapeHtml(t.name);

  li.innerHTML = `
    <div class="plan-main">
      <button class="plan-done check-circle hit${t.done ? ' on' : ''}" aria-pressed="${!!t.done}"
              aria-label="Done: ${name}" title="${t.done ? 'Mark not done' : 'Mark done'}">${t.done ? CHECK_SVG : ''}</button>
      <span class="plan-title row-title"${t.done ? '' : ` style="color:${colorFor(t.cls)}"`}>${name}</span>
      <button class="plan-tonight hit${t.isTonight ? ' on' : ''}" aria-pressed="${!!t.isTonight}"
              aria-label="Tonight: ${name}" title="${t.isTonight ? 'On tonight’s list' : 'Add to tonight'}">${ICON_MOON}</button>
      <button class="plan-del hit" aria-label="Delete ${name}" title="Delete">${ICON_CROSS}</button>
    </div>
    ${S.settings.showDurations ? `
    <div class="plan-time">
      <button class="cal-minus plan-step hit" aria-label="Less time for ${name}" title="Less time">${CARET_DOWN}</button>
      <span class="cal-mins countdown">${Number(t.time) || DEFAULT_MINUTES}</span>
      <button class="cal-plus plan-step hit" aria-label="More time for ${name}" title="More time">${CARET_UP}</button>
      <span class="plan-unit">min</span>
    </div>` : ''}
  `;

  li.querySelector('.plan-tonight').addEventListener('click', () => {
    updateTaskInDb(t.id, { isTonight: !t.isTonight, orderIndex: t.isTonight ? (t.orderIndex || 0) : Date.now() });
  });
  const done = li.querySelector('.plan-done');
  done.addEventListener('click', () => { done.classList.add('pop'); setTaskDone(t.id, !t.done); });
  li.querySelector('.plan-del').addEventListener('click', () => deleteWithUndo(t));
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
  deleteTaskFromDb(task.id);
  showToast(`Deleted "${task.name}".`, 'Undo', () => addTaskToDb(snapshot));
}

export function paintCalendar() {
  if (plannerDayMode()) return paintCalendarMobile();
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
