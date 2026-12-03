// The Add tab: a typed command ("math worksheet friday 20 min") parsed into tasks.
import { S } from './state.js';
import { addDays, fmtClock, getNextSchoolDay } from './dates.js';
import { addTaskToDb, updateTaskInDb } from './db.js';
import { $, escapeHtml } from './dom.js';
import { suggestMinutes, tonightTasks } from './helpers.js';
import { askForNotifications } from './notifications.js';
import { setTaskDone, startScheduleAt } from './schedule-actions.js';
import { colorFor } from './theme.js';
import { showToast } from './toasts.js';

/* ------------------------------------------------------------------ *
 * Quick add
 *
 * A deterministic parser rather than a model: the grammar is small, and this
 * runs offline, instantly, with no API key sitting in a file everyone can read.
 * ------------------------------------------------------------------ */

const escapeRegex = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WEEKDAYS = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5, sat: 6, saturday: 6
};
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

function midnight(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }

/** Pulls a duration out of the text. Requires a unit, so "chapter 3" stays a title. */
function takeDuration(text) {
  let minutes = null, cut = text;
  const hm = text.match(/\b(\d{1,2})\s*(?:h|hr|hrs|hour|hours)\s*(\d{1,2})?\s*(?:m|min|mins|minute|minutes)?\b/i);
  if (hm) {
    minutes = parseInt(hm[1], 10) * 60 + (hm[2] ? parseInt(hm[2], 10) : 0);
    cut = text.replace(hm[0], ' ');
  } else {
    const m = text.match(/\b(\d{1,3})\s*(?:m|min|mins|minute|minutes)\b/i);
    if (m) { minutes = parseInt(m[1], 10); cut = text.replace(m[0], ' '); }
  }
  return { minutes, text: cut };
}

/** Pulls a due date out of the text. Returns null date if nothing date-like appears. */
function takeDate(text) {
  const today = midnight(new Date());
  const tryMatch = (re, build) => {
    const m = text.match(re);
    if (!m) return null;
    const date = build(m);
    return date ? { date, text: text.replace(m[0], ' ') } : null;
  };

  return tryMatch(/\bday after tomorrow\b/i, () => addDays(today, 2))
    || tryMatch(/\b(tomorrow|tmr|tmrw)\b/i, () => addDays(today, 1))
    || tryMatch(/\btoday\b/i, () => today)
    || tryMatch(/\bin\s+(\d{1,2})\s+days?\b/i, m => addDays(today, parseInt(m[1], 10)))
    || tryMatch(/\b(next\s+)?(sunday|saturday|thursday|wednesday|tuesday|monday|friday|sun|sat|thurs|thur|thu|weds|wed|tues|tue|mon|fri)\b/i, m => {
      const target = WEEKDAYS[m[2].toLowerCase()];
      let ahead = (target - today.getDay() + 7) % 7;
      if (ahead === 0) ahead = 7;                       // "thursday" on a Thursday means the next one
      if (m[1] && ahead < 7) ahead += 7;                // "next thursday" is a week further out
      return addDays(today, ahead);
    })
    || tryMatch(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/, m => {
      let year = m[3] ? parseInt(m[3], 10) : today.getFullYear();
      if (year < 100) year += 2000;
      let d = new Date(year, parseInt(m[1], 10) - 1, parseInt(m[2], 10));
      if (!m[3] && d < addDays(today, -180)) d = new Date(year + 1, d.getMonth(), d.getDate());
      return isNaN(d.getTime()) ? null : midnight(d);
    })
    || tryMatch(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i, m => {
      let d = new Date(today.getFullYear(), MONTHS[m[1].toLowerCase()], parseInt(m[2], 10));
      if (d < addDays(today, -180)) d = new Date(today.getFullYear() + 1, d.getMonth(), d.getDate());
      return isNaN(d.getTime()) ? null : midnight(d);
    })
    || { date: null, text };
}

/** Matches a course by full name, acronym, or a prefix of at least three letters. */
function takeCourse(text) {
  const aliases = [];
  S.classList.forEach(course => {
    const lower = course.toLowerCase();
    const parts = lower.split(/\s+/);
    aliases.push({ course, alias: lower });
    if (parts.length > 1) {
      aliases.push({ course, alias: parts.join('') });
      aliases.push({ course, alias: parts.map(p => p[0]).join('') });
    } else {
      for (let n = 3; n < lower.length; n++) aliases.push({ course, alias: lower.slice(0, n) });
    }
  });

  const hits = [];
  aliases.forEach(({ course, alias }) => {
    const re = new RegExp(`\\b${escapeRegex(alias)}\\b`, 'i');
    const m = text.match(re);
    if (m) hits.push({ course, alias, matched: m[0], length: alias.length });
  });

  if (!hits.length) return { course: null, text, ambiguous: false };
  const best = hits.sort((a, b) => b.length - a.length)[0];
  const tied = hits.filter(h => h.length === best.length && h.course !== best.course);
  if (tied.length) return { course: null, text, ambiguous: [best.course, ...tied.map(t => t.course)] };
  return { course: best.course, text: text.replace(new RegExp(`\\b${escapeRegex(best.matched)}\\b`, 'i'), ' '), ambiguous: false };
}

const FILLERS = /\b(add|new|a|an|the|due|by|for|on|at|assignment|hw|homework)\b/gi;
const cleanTitle = (text) => text.replace(FILLERS, ' ').replace(/\s+/g, ' ').trim();

function findTasks(query, filter) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return Object.values(S.tasksCache).filter(filter).filter(t => {
    const hay = `${t.cls} ${t.name}`.toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

function parseTime(text) {
  const t = text.trim();
  if (!t || /^now$/i.test(t)) return new Date();
  const m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let hour = parseInt(m[1], 10);
  const min = m[2] ? parseInt(m[2], 10) : 0;
  const ampm = m[3] ? m[3].toLowerCase() : null;
  if (ampm === 'pm' && hour < 12) hour += 12;
  if (ampm === 'am' && hour === 12) hour = 0;
  if (hour > 23 || min > 59) return null;
  const d = new Date();
  d.setHours(hour, min, 0, 0);
  return d;
}

function parseCommand(raw) {
  const text = (raw || '').trim();
  if (!text) return { kind: 'empty', errors: [] };

  const verb = text.match(/^(add|new|done|finish|complete|tonight|start)\b/i);
  const word = verb ? verb[1].toLowerCase() : 'add';
  const rest = verb ? text.slice(verb[1].length).trim() : text;

  if (['done', 'finish', 'complete'].includes(word)) {
    const matches = findTasks(rest, t => !t.done);
    if (!rest) return { kind: 'done', errors: ['Say which task, like "done math worksheet".'] };
    if (!matches.length) return { kind: 'done', errors: [`Nothing unfinished matches "${rest}".`] };
    if (matches.length > 1) return { kind: 'done', errors: [`That matches ${matches.length} tasks: ${matches.slice(0, 3).map(t => t.name).join(', ')}${matches.length > 3 ? '…' : ''}. Add a word to narrow it.`] };
    return { kind: 'done', task: matches[0], errors: [] };
  }

  if (word === 'tonight') {
    const matches = findTasks(rest, t => !t.done && !t.isTonight);
    if (!rest) return { kind: 'tonight', errors: ['Say which task, like "tonight spanish essay".'] };
    if (!matches.length) return { kind: 'tonight', errors: [`Nothing matches "${rest}" that isn't already on tonight's list.`] };
    if (matches.length > 1) return { kind: 'tonight', errors: [`That matches ${matches.length} tasks: ${matches.slice(0, 3).map(t => t.name).join(', ')}${matches.length > 3 ? '…' : ''}. Add a word to narrow it.`] };
    return { kind: 'tonight', task: matches[0], errors: [] };
  }

  if (word === 'start') {
    const when = parseTime(rest);
    if (!when) return { kind: 'start', errors: [`Couldn't read "${rest}" as a time. Try "start 7:30pm" or "start now".`] };
    if (!tonightTasks().length) return { kind: 'start', errors: ["Tonight's list is empty, so there's nothing to schedule."] };
    return { kind: 'start', when, errors: [] };
  }

  // add
  let work = ` ${rest} `;
  let forceTonight = false;
  if (/\btonight\b/i.test(work)) { forceTonight = true; work = work.replace(/\btonight\b/i, ' '); }

  const dur = takeDuration(work); work = dur.text;
  const dt = takeDate(work); work = dt.text;
  const cr = takeCourse(work); work = cr.text;

  const title = cleanTitle(work);
  const errors = [];
  const missing = [];
  if (cr.ambiguous) errors.push(`That could mean ${cr.ambiguous.join(' or ')} — spell the course out.`);
  else if (!cr.course) missing.push('course');
  if (!title) missing.push('title');

  const assumedDate = !dt.date;
  const date = dt.date || midnight(getNextSchoolDay(new Date()));
  const assumedMinutes = dur.minutes == null;
  const minutes = dur.minutes != null ? Math.max(1, dur.minutes) : (cr.course ? suggestMinutes(cr.course) : S.settings.defaultMinutes);

  return {
    kind: 'add', errors, missing, title, course: cr.course, date, minutes,
    assumedDate, assumedMinutes, forceTonight
  };
}

const SLOT_MARK = { idle: '', needed: '', missing: '!', filled: '\u2713', assumed: '~' };
let slotStates = {};
// A missing course or title shows as a calm "needed" while you type, and turns red only
// after you try to add without it.
let addAttempted = false;

function setSlot(key, state, value, color) {
  const el = document.querySelector(`[data-slot="${key}"]`);
  if (!el) return;
  if (state === 'missing' && !addAttempted) state = 'needed';
  el.classList.remove('idle', 'needed', 'missing', 'filled', 'assumed');
  el.classList.add(state);
  el.querySelector('.slot-mark').textContent = SLOT_MARK[state];

  const valueEl = el.querySelector('.slot-value');
  valueEl.textContent = value;
  valueEl.style.color = (state === 'filled' && color) ? color : '';
  valueEl.title = value;

  // Only replay the animation when the state actually flips, not on every key.
  if (slotStates[key] !== state) {
    slotStates[key] = state;
    valueEl.classList.remove('slot-pop');
    void valueEl.offsetWidth;
    valueEl.classList.add('slot-pop');
  }
}

export function renderCmdPreview() {
  const parsed = parseCommand($('cmd-input').value);
  const slots = $('cmd-slots');
  const simple = $('cmd-simple');
  const note = $('cmd-note');
  const tonightPill = $('cmd-tonight');
  const run = $('cmd-run');

  const missing = parsed.missing || [];
  const ok = parsed.kind !== 'empty' && !(parsed.errors || []).length && !missing.length;
  run.disabled = !ok && !missing.length;   // pressing it with something missing says what
  run.style.opacity = ok ? '1' : '.45';

  const isAdd = parsed.kind === 'add' || parsed.kind === 'empty';
  slots.style.display = isAdd ? 'grid' : 'none';
  tonightPill.style.display = (isAdd && parsed.forceTonight) ? 'inline-flex' : 'none';

  // Commands other than add get a single line instead of the four slots.
  if (!isAdd) {
    const labels = { done: 'Mark done', tonight: 'Add to tonight', start: 'Start schedule' };
    run.textContent = labels[parsed.kind];
    if (parsed.errors.length) {
      simple.innerHTML = '';
      note.textContent = parsed.errors[0];
      note.style.color = 'var(--danger)';
      return;
    }
    note.textContent = '';
    simple.innerHTML = parsed.kind === 'start'
      ? `<span class="chip"><b>${fmtClock(parsed.when.getTime())}</b> &middot; ${tonightTasks().length} task${tonightTasks().length === 1 ? '' : 's'} queued</span>`
      : `<span class="chip"><span style="color:${colorFor(parsed.task.cls)}"><b>${escapeHtml(parsed.task.cls)}</b></span> ${escapeHtml(parsed.task.name)}</span>`;
    return;
  }

  simple.innerHTML = '';

  if (parsed.kind === 'empty') {
    addAttempted = false;
    setSlot('course', 'idle', '\u2014');
    setSlot('title', 'idle', '\u2014');
    setSlot('due', 'idle', '\u2014');
    setSlot('length', 'idle', '\u2014');
    run.textContent = 'Add';
    note.textContent = '';
    note.style.color = 'var(--muted)';
    return;
  }

  setSlot('course', parsed.course ? 'filled' : 'missing',
          parsed.course || 'needed', parsed.course ? colorFor(parsed.course) : null);
  setSlot('title', parsed.title ? 'filled' : 'missing', parsed.title || 'needed');
  setSlot('due', parsed.assumedDate ? 'assumed' : 'filled',
          (parsed.assumedDate ? '(' : '') +
          parsed.date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) +
          (parsed.assumedDate ? ')' : ''));
  setSlot('length', parsed.assumedMinutes ? 'assumed' : 'filled',
          parsed.assumedMinutes ? `(${parsed.minutes} min)` : `${parsed.minutes} min`);

  run.textContent = parsed.course ? `Add to ${parsed.course}` : 'Add';

  if (parsed.errors.length) {
    note.textContent = parsed.errors[0];
    note.style.color = 'var(--danger)';
  } else if (missing.includes('course')) {
    note.textContent = `Name a course: ${S.classList.join(', ')}.`;
    note.style.color = addAttempted ? 'var(--danger)' : 'var(--muted)';
  } else if (missing.includes('title')) {
    note.textContent = 'Say what the assignment is.';
    note.style.color = addAttempted ? 'var(--danger)' : 'var(--muted)';
  } else {
    note.textContent = 'Values in brackets are guesses. Type a date or a length to change them.';
    note.style.color = 'var(--muted)';
    if (!parsed.assumedDate && !parsed.assumedMinutes) note.textContent = '';
  }
}

export function runCommand() {
  const parsed = parseCommand($('cmd-input').value);
  if ((parsed.missing || []).length && !addAttempted) { addAttempted = true; renderCmdPreview(); }
  if (parsed.kind === 'empty' || parsed.errors.length || (parsed.missing || []).length) return;

  if (parsed.kind === 'done') {
    setTaskDone(parsed.task.id, true);
    showToast(`Marked "${parsed.task.name}" done.`);
  } else if (parsed.kind === 'tonight') {
    updateTaskInDb(parsed.task.id, { isTonight: true, orderIndex: Date.now() });
    showToast(`Added "${parsed.task.name}" to tonight.`);
  } else if (parsed.kind === 'start') {
    askForNotifications();
    startScheduleAt(parsed.when.getTime());
    showToast(`Schedule starts at ${fmtClock(parsed.when.getTime())}.`);
  } else {
    const nextSchoolDay = getNextSchoolDay(new Date()).toDateString();
    const dateStr = parsed.date.toDateString();
    addTaskToDb({
      id: crypto.randomUUID(),
      name: parsed.title,
      cls: parsed.course,
      time: parsed.minutes,
      done: false,
      isTonight: parsed.forceTonight || dateStr === nextSchoolDay,
      date: dateStr,
      orderIndex: Date.now()
    });
    showToast(`Added "${parsed.title}" to ${parsed.course}.`);
  }

  $('cmd-input').value = '';
  addAttempted = false;
  renderCmdPreview();
}
