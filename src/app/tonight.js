// Renders tonight's list, with drag to reorder (Sortable).
/* global Sortable -- assets/sortable.js, a classic script in index.html */
import { S } from './state.js';
import { DEFAULT_MINUTES } from './config.js';
import { fmtMinutes } from './dates.js';
import { updateTaskInDb, updateTaskOrderInDb } from './db.js';
import { $, CARET_DOWN, CARET_UP, CHECK_SVG, escapeHtml } from './dom.js';
import { actualMinutes, tonightTasks } from './helpers.js';
import { setTaskDone, stepTask } from './schedule-actions.js';
import { colorFor } from './theme.js';

/* ------------------------------------------------------------------ *
 * Rendering: tonight
 * ------------------------------------------------------------------ */

let sortableTonight = null;
const tonightList = $('tonight-list');

function tonightRow(t) {
  const planned = Number(t.time) || DEFAULT_MINUTES;
  const took = t.done ? actualMinutes(t.id) : null;
  const li = document.createElement('li');
  li.dataset.id = t.id;
  li.className = 'tonight-row flex items-center gap-3 px-3 py-2 rounded-xl';
  li.style.background = 'var(--panel-2)';
  li.style.border = '1px solid var(--line)';
  if (t.done) li.style.opacity = '.5';

  li.innerHTML = `
    <button class="done-btn shrink-0 w-5 h-5 rounded-full flex items-center justify-center"
            title="Mark done"
            style="border:2px solid ${t.done ? 'var(--good)' : 'var(--edge)'};background:${t.done ? 'var(--good)' : 'transparent'};color:var(--on-good)">
      ${t.done ? CHECK_SVG : ''}
    </button>
    <span class="flex-1 min-w-0 text-sm cursor-grab ${t.done ? 'line-through' : ''}">
      <span class="font-semibold" style="color:${colorFor(t.cls)}">${escapeHtml(t.cls)}</span>
      <span class="ml-1.5">${escapeHtml(t.name)}</span>
    </span>
    ${took != null
      ? `<span class="text-xs shrink-0 countdown" style="color:${took > planned ? 'var(--warn)' : 'var(--muted)'}">${planned}&rarr;${took} min</span>`
      : `<span class="stepper flex items-center shrink-0 rounded-md" style="border:1px solid var(--line)">
           <button class="t-minus px-1 py-1" title="Less time">${CARET_DOWN}</button>
           <input type="number" inputmode="numeric" value="${planned}"
                  aria-label="Minutes for ${escapeHtml(t.name)}"
                  class="no-spin w-8 text-xs text-center countdown">
           <button class="t-plus px-1 py-1" title="More time">${CARET_UP}</button>
         </span>
         <span class="min-label text-xs shrink-0" style="color:var(--muted)">min</span>`}
    <button class="remove-btn shrink-0 text-lg leading-none px-1" title="Remove from tonight" style="color:var(--muted)">&times;</button>
  `;

  const doneBtn = li.querySelector('.done-btn');
  doneBtn.addEventListener('click', () => { doneBtn.classList.add('pop'); setTaskDone(t.id, !t.done); });
  li.querySelector('.remove-btn').addEventListener('click', () => updateTaskInDb(t.id, { isTonight: false }));
  const minus = li.querySelector('.t-minus');
  if (minus) {
    minus.addEventListener('click', () => stepTask(t.id, -1));
    li.querySelector('.t-plus').addEventListener('click', () => stepTask(t.id, 1));
  }
  const minutes = li.querySelector('input[type="number"]');
  if (minutes) minutes.addEventListener('change', (e) => {
    const v = Math.max(1, parseInt(e.target.value, 10) || S.settings.defaultMinutes);
    e.target.value = v;
    updateTaskInDb(t.id, { time: v });
  });
  return li;
}

export function renderTonight() {
  const list = tonightTasks();

  // Skip the rebuild when nothing visible changed, so typing in a minutes
  // box isn't interrupted by an unrelated snapshot.
  const sig = JSON.stringify(list.map(t => [t.id, t.name, t.cls, t.time, t.done, t.done ? actualMinutes(t.id) : null]));
  if (sig !== S.tonightSignature) {
    S.tonightSignature = sig;
    tonightList.innerHTML = '';
    list.forEach(t => tonightList.appendChild(tonightRow(t)));
    initSortable();
  }

  $('tonight-empty').classList.toggle('hidden', list.length > 0);

  const left = list.filter(t => !t.done);
  const done = list.filter(t => t.done);
  const sum = (arr) => arr.reduce((a, c) => a + (Number(c.time) || 0), 0);
  $('todo-count').textContent = `${left.length} · ${fmtMinutes(sum(left))}`;
  $('done-count').textContent = `${done.length} · ${fmtMinutes(sum(done))}`;
}

function initSortable() {
  if (sortableTonight) sortableTonight.destroy();
  sortableTonight = new Sortable(tonightList, {
    animation: 150,
    ghostClass: 'sortable-ghost',
    chosenClass: 'sortable-chosen',
    filter: 'input, button, select',    // don't start a drag from the controls
    preventOnFilter: false,
    delayOnTouchOnly: true,             // let a phone scroll past the list
    delay: 180,
    touchStartThreshold: 5,
    onSort: (evt) => {
      const order = Array.from(evt.to.children).map(el => el.dataset.id);
      S.tonightSignature = null;          // order changed; allow the next repaint
      updateTaskOrderInDb(order);
    }
  });
}
