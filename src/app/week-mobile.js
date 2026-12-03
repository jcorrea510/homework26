// The week planner one day at a time: phones and iPad portrait (below 1024px).
import { S } from './state.js';
import { addDays, dayKey } from './dates.js';
import { $ } from './dom.js';
import { colorFor } from './theme.js';
import { addPlannerTask, buildCalendar, calendarLists, calendarOtherSections, calendarRow } from './week.js';

/* ------------------------------------------------------------------ *
 * Week planner, one day at a time
 *
 * One day at a time behind a row of tabs, and a single add row with a course
 * picker instead of seven separate boxes.
 * ------------------------------------------------------------------ */

let mobileAddCls = null, mobileAddText = '';

const openCount = (dateStr) => Object.values(S.tasksCache).filter(t => dayKey(t.date) === dateStr && !t.done).length;
function paintDayTab(btn) {
  const n = openCount(btn.dataset.date);
  btn.querySelector('.day-count').textContent = n ? n : '·';
  btn.setAttribute('aria-label', `${btn.dataset.label}, ${n ? `${n} to do` : 'nothing due'}`);
}

export function buildCalendarMobile() {
  const grid = $('calendar-grid');
  grid.className = 'day-planner';
  grid.innerHTML = '';
  calendarLists.clear();
  calendarOtherSections.clear();

  const todayStr = new Date().toDateString();
  const endOfWeek = addDays(S.weekStart, 4);
  $('week-label').textContent =
    `${S.weekStart.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })} – ${endOfWeek.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`;

  let todayIdx = -1;
  for (let i = 0; i < 5; i++) if (addDays(S.weekStart, i).toDateString() === todayStr) todayIdx = i;
  if (S.mobileDayIndex == null || S.mobileDayIndex < 0 || S.mobileDayIndex > 4) S.mobileDayIndex = todayIdx >= 0 ? todayIdx : 0;

  const tabs = document.createElement('div');
  tabs.className = 'day-seg grid grid-cols-5 gap-1 mb-3';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Day');
  for (let i = 0; i < 5; i++) {
    const d = addDays(S.weekStart, i);
    const selected = i === S.mobileDayIndex;
    const btn = document.createElement('button');
    btn.className = i === todayIdx ? 'today' : '';
    btn.dataset.date = d.toDateString();
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(selected));
    btn.dataset.label = `${d.toLocaleDateString(undefined, { weekday: 'long' })}${i === todayIdx ? ', today' : ''}`;
    btn.innerHTML = `<span>${d.toLocaleDateString(undefined, { weekday: 'short' })}</span><span class="day-count" aria-hidden="true"></span>`;
    paintDayTab(btn);
    btn.onclick = () => { S.mobileDayIndex = i; buildCalendar(); };
    tabs.appendChild(btn);
  }
  grid.appendChild(tabs);

  const day = addDays(S.weekStart, S.mobileDayIndex);
  const dateStr = day.toDateString();
  const isToday = dateStr === todayStr;

  const card = document.createElement('div');
  card.className = `panel day-card${isToday ? ' is-today' : ''}`;
  card.innerHTML = `
    <div class="day-head">
      <div class="day-name">${day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</div>
      ${isToday ? '<div class="day-date">Today</div>' : ''}
    </div>
    <div id="m-daybody" class="day-body"></div>`;

  const addRow = document.createElement('div');
  addRow.className = 'day-add';

  const signedIn = !!S.userId;
  const select = document.createElement('select');
  select.className = 'field m-add-ctl px-2 shrink-0';
  select.setAttribute('aria-label', 'Course');
  select.style.maxWidth = '38%';
  S.classList.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c; opt.textContent = c;
    select.appendChild(opt);
  });
  if (mobileAddCls && S.classList.includes(mobileAddCls)) select.value = mobileAddCls;
  select.addEventListener('change', () => { mobileAddCls = select.value; });

  const input = document.createElement('input');
  input.className = 'field m-add-ctl flex-1 min-w-0 px-3';
  input.placeholder = 'Add assignment';
  input.setAttribute('aria-label', `Add an assignment for ${day.toLocaleDateString(undefined, { weekday: 'long' })}`);
  input.setAttribute('enterkeyhint', 'done');
  input.setAttribute('autocapitalize', 'sentences');
  input.autocomplete = 'off';
  input.value = mobileAddText;
  input.addEventListener('input', () => { mobileAddText = input.value; });

  const addBtn = document.createElement('button');
  addBtn.className = 'btn btn-primary m-add-ctl shrink-0';
  addBtn.textContent = 'Add';
  select.disabled = input.disabled = addBtn.disabled = !signedIn;

  const submit = () => {
    const name = input.value.trim();
    if (!name || !S.userId) return;   // signed out the row is disabled; the welcome card asks
    addPlannerTask(name, select.value, dateStr);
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

  // The day tabs' counts follow the tasks without rebuilding the add row.
  document.querySelectorAll('#calendar-grid .day-seg [data-date]').forEach(paintDayTab);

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
    section.className = 'course-group';
    if (key !== '__other') section.style.setProperty('--course', colorFor(key));
    const label = document.createElement('div');
    label.className = 'course-label';
    label.style.color = key === '__other' ? 'var(--muted)' : colorFor(key);
    label.textContent = key === '__other' ? 'Other' : key;
    const ul = document.createElement('ul');
    ul.className = 'plan-list';
    items.forEach(t => ul.appendChild(calendarRow(t)));
    section.append(label, ul);
    body.appendChild(section);
  });

  if (!any) {
    const p = document.createElement('p');
    p.className = 'empty-inline';
    p.textContent = 'Nothing due this day yet.';
    body.appendChild(p);
  }
}
