// The course editor: add, rename, recolour, reorder and remove courses.
import { collection, doc, setDoc, writeBatch } from '../firebase.js';
import { S } from './state.js';
import { PALETTE, appId } from './config.js';
import { requireLogin } from './db.js';
import { $, escapeHtml } from './dom.js';
import { closeModal, openModal, showMessage } from './modals.js';
import { renderSchedule } from './schedule-view.js';
import { colorFor } from './theme.js';
import { renderTonight } from './tonight.js';
import { buildCalendar } from './week.js';

/* ------------------------------------------------------------------ *
 * Course editor
 * ------------------------------------------------------------------ */

let courseDraft = [];

const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ARROW_UP = icon('M12 19V5M6 11l6-6 6 6');
const ARROW_DOWN = icon('M12 5v14M6 13l6 6 6-6');
const CROSS = icon('M6 6l12 12M18 6L6 18');

export function openCourseEditor() {
  if (!requireLogin('edit your courses')) return;
  courseDraft = S.classList.map(name => ({
    name,
    original: name,
    color: (S.settings.courseColors && S.settings.courseColors[name]) || null
  }));
  $('courses-error').textContent = '';
  renderCourseRows();
  openModal($('courses-modal'), $('courses-cancel'));
}

function renderCourseRows(focusLast = false) {
  const wrap = $('courses-rows');
  wrap.innerHTML = '';

  courseDraft.forEach((course, i) => {
    const holder = document.createElement('div');

    const row = document.createElement('div');
    row.className = 'course-row';
    const label = escapeHtml(course.name || 'this course');
    row.innerHTML = `
      <button class="js-dot course-ctl" title="Change colour" aria-label="Colour for ${label}" aria-expanded="false">
        <span class="course-dot" style="background:${course.color || colorFor(course.name)}"></span>
      </button>
      <input class="field course-name js-name" placeholder="Course name" aria-label="Course name" autocapitalize="words" value="${escapeHtml(course.name)}">
      <button class="js-up course-ctl course-step" title="Move up" aria-label="Move ${label} up" ${i === 0 ? 'disabled' : ''}>${ARROW_UP}</button>
      <button class="js-down course-ctl course-step" title="Move down" aria-label="Move ${label} down" ${i === courseDraft.length - 1 ? 'disabled' : ''}>${ARROW_DOWN}</button>
      <button class="js-del course-ctl course-del" title="Remove course" aria-label="Remove ${label}">${CROSS}</button>
    `;

    const input = row.querySelector('.js-name');
    const dotBtn = row.querySelector('.js-dot');
    const dot = dotBtn.firstElementChild;
    input.addEventListener('input', (e) => {
      course.name = e.target.value;
      if (!course.color) dot.style.background = colorFor(course.name);
    });

    // Swatches live in the row, so opening one doesn't rebuild the list and
    // steal focus from a name you're halfway through typing.
    const picker = document.createElement('div');
    picker.className = 'course-swatches';
    picker.style.display = 'none';
    PALETTE.forEach(hex => {
      const swatch = document.createElement('button');
      swatch.className = 'course-swatch';
      swatch.setAttribute('aria-label', `Colour ${hex}`);
      swatch.style.cssText = `background:${hex};border-color:${course.color === hex ? 'var(--text)' : 'transparent'}`;
      swatch.onclick = () => {
        course.color = hex;
        dot.style.background = hex;
        picker.querySelectorAll('.course-swatch').forEach(b => { b.style.borderColor = 'transparent'; });
        swatch.style.borderColor = 'var(--text)';
      };
      picker.appendChild(swatch);
    });
    const reset = document.createElement('button');
    reset.className = 'col-span-6 btn btn-plain btn-sm justify-start';
    reset.style.color = 'var(--muted)';
    reset.textContent = 'Use the automatic colour';
    reset.onclick = () => {
      course.color = null;
      dot.style.background = colorFor(course.name);
      picker.querySelectorAll('.course-swatch').forEach(b => { b.style.borderColor = 'transparent'; });
    };
    picker.appendChild(reset);

    dotBtn.onclick = () => {
      const open = picker.style.display === 'none';
      picker.style.display = open ? 'grid' : 'none';
      dotBtn.setAttribute('aria-expanded', String(open));
    };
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

  closeModal($('courses-modal'));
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
  $('courses-cancel').onclick = () => closeModal($('courses-modal'));
  $('courses-save').onclick = saveCourses;
  $('courses-add').onclick = () => {
    courseDraft.push({ name: '', original: null });
    renderCourseRows(true);
  };
}
