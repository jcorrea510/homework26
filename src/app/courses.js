// The course editor: add, rename, recolour, reorder and remove courses.
import { collection, doc, setDoc, writeBatch } from '../firebase.js';
import { S } from './state.js';
import { PALETTE, appId } from './config.js';
import { requireLogin } from './db.js';
import { $, escapeHtml } from './dom.js';
import { showMessage } from './modals.js';
import { renderSchedule } from './schedule-view.js';
import { colorFor } from './theme.js';
import { renderTonight } from './tonight.js';
import { buildCalendar } from './week.js';

/* ------------------------------------------------------------------ *
 * Course editor
 * ------------------------------------------------------------------ */

let courseDraft = [];

export function openCourseEditor() {
  if (!requireLogin('edit your courses')) return;
  courseDraft = S.classList.map(name => ({
    name,
    original: name,
    color: (S.settings.courseColors && S.settings.courseColors[name]) || null
  }));
  $('courses-error').textContent = '';
  renderCourseRows();
  $('courses-modal').classList.remove('hidden');
}

function renderCourseRows(focusLast = false) {
  const wrap = $('courses-rows');
  wrap.innerHTML = '';

  courseDraft.forEach((course, i) => {
    const holder = document.createElement('div');

    const row = document.createElement('div');
    row.className = 'flex items-center gap-2';
    row.innerHTML = `
      <button class="js-dot shrink-0 w-4 h-4 rounded-full" title="Change colour"
              style="background:${course.color || colorFor(course.name)};border:2px solid var(--line)"></button>
      <input class="field flex-1 min-w-0 px-2 py-1.5 text-sm js-name" placeholder="Course name" value="${escapeHtml(course.name)}">
      <button class="js-up shrink-0 w-7 h-7 rounded text-xs disabled:opacity-25" title="Move up"
              style="background:var(--panel-2);border:1px solid var(--line)" ${i === 0 ? 'disabled' : ''}>&#8593;</button>
      <button class="js-down shrink-0 w-7 h-7 rounded text-xs disabled:opacity-25" title="Move down"
              style="background:var(--panel-2);border:1px solid var(--line)" ${i === courseDraft.length - 1 ? 'disabled' : ''}>&#8595;</button>
      <button class="js-del shrink-0 w-7 h-7 rounded text-lg leading-none" title="Remove course" style="color:var(--muted)">&times;</button>
    `;

    const input = row.querySelector('.js-name');
    const dot = row.querySelector('.js-dot');
    input.addEventListener('input', (e) => {
      course.name = e.target.value;
      if (!course.color) dot.style.background = colorFor(course.name);
    });

    // Swatches live in the row, so opening one doesn't rebuild the list and
    // steal focus from a name you're halfway through typing.
    const picker = document.createElement('div');
    picker.className = 'grid grid-cols-6 gap-1.5 mt-2 mb-1 ml-6 mr-1';
    picker.style.display = 'none';
    PALETTE.forEach(hex => {
      const swatch = document.createElement('button');
      swatch.className = 'h-6 rounded-md';
      swatch.style.cssText = `background:${hex};border:2px solid ${course.color === hex ? 'var(--text)' : 'transparent'}`;
      swatch.onclick = () => {
        course.color = hex;
        dot.style.background = hex;
        picker.querySelectorAll('button').forEach(b => { b.style.borderColor = 'transparent'; });
        swatch.style.borderColor = 'var(--text)';
      };
      picker.appendChild(swatch);
    });
    const reset = document.createElement('button');
    reset.className = 'col-span-6 text-xs hover:underline mt-0.5 text-left';
    reset.style.color = 'var(--muted)';
    reset.textContent = 'Use the automatic colour';
    reset.onclick = () => {
      course.color = null;
      dot.style.background = colorFor(course.name);
      picker.querySelectorAll('button').forEach(b => { b.style.borderColor = 'transparent'; });
    };
    picker.appendChild(reset);

    dot.onclick = () => { picker.style.display = picker.style.display === 'none' ? 'grid' : 'none'; };
    row.querySelector('.js-up').addEventListener('click', () => {
      [courseDraft[i - 1], courseDraft[i]] = [courseDraft[i], courseDraft[i - 1]];
      renderCourseRows();
    });
    row.querySelector('.js-down').addEventListener('click', () => {
      [courseDraft[i + 1], courseDraft[i]] = [courseDraft[i], courseDraft[i + 1]];
      renderCourseRows();
    });
    row.querySelector('.js-del').addEventListener('click', () => {
      courseDraft.splice(i, 1);
      renderCourseRows();
    });

    holder.append(row, picker);
    wrap.appendChild(holder);
  });

  if (focusLast) {
    const inputs = wrap.querySelectorAll('.js-name');
    if (inputs.length) inputs[inputs.length - 1].focus();
  }
}

async function saveCourses() {
  const names = courseDraft.map(c => c.name.trim()).filter(Boolean);
  const err = $('courses-error');

  if (!names.length) { err.textContent = 'Keep at least one course.'; return; }
  const lower = names.map(n => n.toLowerCase());
  if (new Set(lower).size !== lower.length) { err.textContent = 'Two courses have the same name.'; return; }
  if (!requireLogin('edit your courses')) return;

  const renames = courseDraft
    .filter(c => c.original && c.name.trim() && c.name.trim() !== c.original)
    .map(c => ({ from: c.original, to: c.name.trim() }));

  const courseColors = { ...(S.settings.courseColors || {}) };
  courseDraft.forEach(c => {
    const name = c.name.trim();
    if (name) courseColors[name] = c.color || null;   // null means fall back to automatic
  });

  $('courses-modal').classList.add('hidden');
  S.classList = names;          // optimistic, so the planner updates immediately
  S.settings = { ...S.settings, courseColors };
  S.tonightSignature = null;
  S.scheduleSignature = null;
  renderTonight();
  buildCalendar();
  renderSchedule();

  try {
    await setDoc(doc(S.db, `artifacts/${appId}/users/${S.userId}/data/settings`),
                 { classes: names, courseColors }, { merge: true });

    if (renames.length) {
      const batch = writeBatch(S.db);
      const tasksRef = collection(S.db, `artifacts/${appId}/users/${S.userId}/tasks`);
      let moved = 0;
      Object.values(S.tasksCache).forEach(t => {
        const hit = renames.find(r => r.from === t.cls);
        if (hit) { batch.set(doc(tasksRef, t.id), { cls: hit.to }, { merge: true }); moved++; }
      });
      if (moved) await batch.commit();
    }
  } catch (e) {
    console.error("Error saving courses:", e);
    showMessage("Couldn't save your courses. Check your connection and try again.");
  }
}

/** Runs once at startup, from main.js. */
export function wireCourseEditor() {
  $('edit-courses').onclick = openCourseEditor;
  $('courses-cancel').onclick = () => $('courses-modal').classList.add('hidden');
  $('courses-save').onclick = saveCourses;
  $('courses-add').onclick = () => {
    courseDraft.push({ name: '', original: null });
    renderCourseRows(true);
  };
}
