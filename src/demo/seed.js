// The demo's sample data: a realistic school night, built around the demo clock.
// Returns { user, docs } for firebase-demo.js, with documents at the same paths the real
// app uses (artifacts/{appId}/users/{uid}/...), so the app runs unchanged on top of it.
import { THEMES, appId } from '../app/config.js';
import { addDays, defaultWeekStart, getNextSchoolDay, ymd } from '../app/dates.js';

export const DEMO_USER = { uid: 'demo-user', email: 'demo@example.com', displayName: 'Demo' };

const MIN = 60000;

// Tonight's list, in working order. The first is done and the second is in progress
// in the "evening" state.
const TONIGHT = [
  { id: 'demo-t1', cls: 'Math',     name: 'Related rates, 4.3 odd problems', time: 40 },
  { id: 'demo-t2', cls: 'Physics',  name: 'Projectile motion lab write-up',  time: 45 },
  { id: 'demo-t3', cls: 'English',  name: 'Read and annotate chapters 9–10', time: 30 },
  { id: 'demo-t4', cls: 'Spanish',  name: 'Vocabulario, unidad 5',           time: 15 },
  { id: 'demo-t5', cls: 'Comp Sci', name: 'Linked list lab: finish remove()', time: 50 },
  { id: 'demo-t6', cls: 'Gov',      name: 'Chapter 7 reading notes',         time: 25 },
];

// The rest of the week planner, by weekday (0 = Monday). Days already past come out done.
const WEEK = [
  [{ cls: 'English', name: 'Poetry response draft', time: 35 }, { cls: 'Math', name: '4.1 worksheet', time: 30 }],
  [{ cls: 'Physics', name: 'Kinematics problem set', time: 45 }, { cls: 'POE', name: 'Gear ratio calculations', time: 30 }],
  [{ cls: 'Spanish', name: 'Presentation slides', time: 40 }, { cls: 'Gov', name: 'Debate prep: federalism', time: 30 }],
  [{ cls: 'Math', name: 'Study for the unit 4 test', time: 60 }, { cls: 'Comp Sci', name: 'Recursion quiz review', time: 25 }],
  [{ cls: 'English', name: 'Essay outline', time: 40 }, { cls: 'POE', name: 'Build log update', time: 20 }],
];

// Work from earlier days, for the History tab and smart durations.
const PAST = [
  { cls: 'Math', name: 'Derivatives review', plan: 35 },
  { cls: 'Physics', name: 'Free-body diagram practice', plan: 30 },
  { cls: 'English', name: 'Discussion questions', plan: 20 },
  { cls: 'Spanish', name: 'Listening practice', plan: 15 },
  { cls: 'Comp Sci', name: 'ArrayList exercises', plan: 40 },
  { cls: 'Gov', name: 'Court case brief', plan: 30 },
  { cls: 'POE', name: 'CAD sketch', plan: 45 },
  { cls: 'Math', name: 'Limits quiz corrections', plan: 25 },
  { cls: 'Physics', name: 'Lab data tables', plan: 25 },
  { cls: 'English', name: 'Vocabulary list', plan: 15 },
];

/** Small deterministic random numbers, so the same day always gets the same sample. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {object} o
 * @param {string} o.state   see params.js
 * @param {string} o.theme   a theme id, or '' for the default
 * @param {number} o.now     the demo clock, in ms
 */
export function buildSeed({ state = 'evening', theme = '', now = Date.now() } = {}) {
  const U = `artifacts/${appId}/users/${DEMO_USER.uid}`;
  const docs = {};
  const today = new Date(now);
  const todayKey = ymd(today);
  const user = state === 'signed-out' ? null : { ...DEMO_USER };

  const settings = { lastRollover: todayKey };
  if (THEMES.some(t => t.id === theme)) settings.theme = theme;
  docs[`${U}/data/settings`] = settings;

  if (state === 'empty') {
    docs[`${U}/data/schedule`] = { startAt: null, shiftMs: 0, breakStartedAt: null, completions: {} };
    return { user, docs };
  }

  // Tonight: due the next school day.
  const tonightDate = getNextSchoolDay(today).toDateString();
  const doneCount = { planning: 0, finished: TONIGHT.length }[state] ?? 1;
  TONIGHT.forEach((t, i) => {
    docs[`${U}/tasks/${t.id}`] = {
      id: t.id, name: t.name, cls: t.cls, time: t.time,
      done: i < doneCount, isTonight: true, date: tonightDate, orderIndex: i + 1,
    };
  });

  // The schedule. "evening": started 57 minutes ago; the first task took 38 of its 40.
  let schedule = { startAt: null, shiftMs: 0, breakStartedAt: null, completions: {} };
  const todayEntries = {};
  if (state !== 'planning') {
    const took = [38, 52, 27, 14, 47, 23];   // minutes each task actually took
    const finishing = state === 'finished';
    const startAt = finishing
      ? now - (took.reduce((a, b) => a + b, 0) + 4) * MIN
      : now - 57 * MIN;
    const completions = {};
    let cursor = startAt;
    for (let i = 0; i < doneCount; i++) {
      const t = TONIGHT[i];
      completions[t.id] = { startedAt: cursor, endedAt: cursor + took[i] * MIN };
      todayEntries[t.id] = {
        name: t.name, cls: t.cls, plannedMin: t.time, actualMs: took[i] * MIN, estimated: false, endedAt: cursor + took[i] * MIN,
      };
      cursor += took[i] * MIN;
    }
    schedule = {
      startAt, shiftMs: 0,
      breakStartedAt: state === 'break' ? now - 4 * MIN : null,
      completions,
    };
  }
  docs[`${U}/data/schedule`] = schedule;

  // The week planner: the week the app opens on, Monday to Friday.
  const weekStart = defaultWeekStart(today);
  const todayMidnight = new Date(today); todayMidnight.setHours(0, 0, 0, 0);
  WEEK.forEach((list, dow) => {
    const day = addDays(weekStart, dow);
    if (day.toDateString() === tonightDate) return;   // that day's work is tonight's list
    list.forEach((t, j) => {
      const id = `demo-w${dow}${j}`;
      docs[`${U}/tasks/${id}`] = {
        id, name: t.name, cls: t.cls, time: t.time,
        done: day < todayMidnight, isTonight: false, date: day.toDateString(), orderIndex: 100 + dow * 10 + j,
      };
    });
  });

  // History: the last six days, two to four tasks each, plus tonight's finished work.
  for (let back = 1; back <= 6; back++) {
    const day = addDays(todayMidnight, -back);
    const r = rng(Number(ymd(day).replace(/-/g, '')));
    const n = 2 + Math.floor(r() * 3);
    const entries = {};
    let t = new Date(day).setHours(18, 30 + Math.floor(r() * 40), 0, 0);
    for (let k = 0; k < n; k++) {
      const p = PAST[(back * 3 + k) % PAST.length];
      const actual = Math.max(5, Math.round(p.plan * (0.75 + r() * 0.55)));
      t += actual * MIN;
      entries[`demo-h${back}${k}`] = { name: p.name, cls: p.cls, plannedMin: p.plan, actualMs: actual * MIN, estimated: false, endedAt: t };
      t += Math.floor(r() * 10) * MIN;
    }
    docs[`${U}/history/${ymd(day)}`] = { entries };
  }
  if (Object.keys(todayEntries).length) docs[`${U}/history/${todayKey}`] = { entries: todayEntries };

  docs[`${U}/data/todos`] = {
    items: [
      { id: 'demo-d1', text: 'Print the lab rubric', depth: 0, done: false },
      { id: 'demo-d2', text: 'Study for the unit 4 test', depth: 0, done: false },
      { id: 'demo-d3', text: 'Redo the practice test', depth: 1, done: true },
      { id: 'demo-d4', text: 'Make a formula sheet', depth: 1, done: false },
      { id: 'demo-d5', text: 'Return the library book', depth: 0, done: true },
      { id: 'demo-d6', text: 'Ask about the essay due date', depth: 0, done: false },
    ],
  };

  return { user, docs };
}
