// The week planner on a phone: one day at a time.
import { S } from './state.js';
import { addDays, dayKey, getNextSchoolDay } from './dates.js';
import { addTaskToDb } from './db.js';
import { $ } from './dom.js';
import { suggestMinutes } from './helpers.js';
import { colorFor } from './theme.js';
import { buildCalendar, calendarLists, calendarOtherSections, calendarRow } from './week.js';

/* ------------------------------------------------------------------ *
 * Week planner, phone layout
 *
 * One day at a time behind a row of tabs, and a single add row with a course
 * picker instead of seven separate boxes.
 * ------------------------------------------------------------------ */

let mobileAddCls = null, mobileAddText = '';

export function buildCalendarMobile() {
  const grid = $('calendar-grid');
  grid.className = '';
  grid.innerHTML = '';
  calendarLists.clear();
  calendarOtherSections.clear();

  const todayStr = new Date().toDateString();
  const endOfWeek = addDays(S.weekStart, 4);
  $('week-label').textContent =
    `${S.weekStart.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })} \u2013 ${endOfWeek.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`;

  let todayIdx = -1;
  for (let i = 0; i < 5; i++) if (addDays(S.weekStart, i).toDateString() === todayStr) todayIdx = i;
  if (S.mobileDayIndex == null || S.mobileDayIndex < 0 || S.mobileDayIndex > 4) S.mobileDayIndex = todayIdx >= 0 ? todayIdx : 0;

  const tabs = document.createElement('div');
  tabs.className = 'day-seg grid grid-cols-5 gap-1 mb-3';
  for (let i = 0; i < 5; i++) {
    const d = addDays(S.weekStart, i);
    const selected = i === S.mobileDayIndex;
    const count = Object.values(S.tasksCache).filter(t => dayKey(t.date) === d.toDateString() && !t.done).length;
    const btn = document.createElement('button');
    btn.className = 'py-1.5 rounded-lg text-xs font-semibold leading-tight';
    btn.style.cssText = selected
      ? 'background:var(--accent);color:var(--on-accent)'
      : 'color:var(--muted)';
    btn.innerHTML = `${d.toLocaleDateString(undefined, { weekday: 'short' })}<br>
      <span style="font-weight:500">${count ? count : '\u00b7'}</span>`;
    btn.onclick = () => { S.mobileDayIndex = i; buildCalendar(); };
    tabs.appendChild(btn);
  }
  grid.appendChild(tabs);

  const day = addDays(S.weekStart, S.mobileDayIndex);
  const dateStr = day.toDateString();
  const isToday = dateStr === todayStr;

  const card = document.createElement('div');
  card.className = 'panel p-4';
  card.innerHTML = `
    <div class="text-sm font-bold">${day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</div>
    ${isToday ? `<div class="text-xs mb-3" style="color:var(--accent)">Today</div>` : `<div class="mb-3"></div>`}
    <div id="m-daybody" class="space-y-3"></div>`;

  const addRow = document.createElement('div');
  addRow.className = 'flex gap-1.5 mt-4 pt-3';
  addRow.style.borderTop = '1px solid var(--line)';

  const select = document.createElement('select');
  select.className = 'field m-add-ctl px-2 text-xs shrink-0';
  select.style.maxWidth = '38%';
  S.classList.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c; opt.textContent = c;
    select.appendChild(opt);
  });
  if (mobileAddCls && S.classList.includes(mobileAddCls)) select.value = mobileAddCls;
  select.addEventListener('change', () => { mobileAddCls = select.value; });

  const input = document.createElement('input');
  input.className = 'field m-add-ctl flex-1 min-w-0 px-3 text-xs';
  input.placeholder = 'Add assignment\u2026';
  input.value = mobileAddText;
  input.addEventListener('input', () => { mobileAddText = input.value; });

  const addBtn = document.createElement('button');
  addBtn.className = 'm-add-ctl px-4 rounded-lg text-sm font-semibold shrink-0';
  addBtn.style.background = 'var(--accent)';
  addBtn.textContent = 'Add';

  const submit = () => {
    const name = input.value.trim();
    if (!name) return;
    const nextSchoolDay = getNextSchoolDay(new Date()).toDateString();
    addTaskToDb({
      id: crypto.randomUUID(),
      name,
      cls: select.value,
      time: suggestMinutes(select.value),
      done: false,
      isTonight: dateStr === nextSchoolDay,
      date: dateStr,
      orderIndex: Date.now()
    });
    input.value = '';
    mobileAddText = '';
    mobileAddCls = select.value;
  };
  addBtn.onclick = submit;
  input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });

  addRow.append(select, input, addBtn);
  card.appendChild(addRow);
  grid.appendChild(card);

  paintCalendarMobile();
}

export function paintCalendarMobile() {
  const body = $('m-daybody');
  if (!body) return;
  body.innerHTML = '';

  const dateStr = addDays(S.weekStart, S.mobileDayIndex).toDateString();
  const groups = new Map();
  Object.values(S.tasksCache).forEach(t => {
    if (dayKey(t.date) !== dateStr) return;
    const key = S.classList.includes(t.cls) ? t.cls : '__other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  });

  let any = false;
  [...S.classList, '__other'].forEach(key => {
    const items = groups.get(key);
    if (!items || !items.length) return;
    any = true;
    const section = document.createElement('div');
    const label = document.createElement('div');
    label.className = 'text-xs font-semibold mb-1';
    label.style.color = key === '__other' ? 'var(--muted)' : colorFor(key);
    label.textContent = key === '__other' ? 'Other' : key;
    const ul = document.createElement('ul');
    ul.className = 'space-y-1';
    items.forEach(t => ul.appendChild(calendarRow(t)));
    section.append(label, ul);
    body.appendChild(section);
  });

  if (!any) {
    const p = document.createElement('p');
    p.className = 'text-xs py-1';
    p.style.color = 'var(--muted)';
    p.textContent = 'Nothing due this day yet.';
    body.appendChild(p);
  }
}
