// Unit tests for shared/schedule.js: notification settings and the push plan.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  BREAK_MINUTES, computeSchedule, fmtClock, NOTIFY_DEFAULTS, normalizeNotify, planLive, planPushItems, WARN_MINUTES,
} from '../../shared/schedule.js';
import * as serverCopy from '../../api/_schedule.js';
import { cleanItems, MAX_ITEMS } from '../../api/_lib.js';

const MIN = 60000;
const T0 = Date.UTC(2026, 11, 3, 0, 0, 0);       // 7:00 PM in New York, 4:00 PM in Los Angeles
const NY = 'America/New_York', LA = 'America/Los_Angeles';

/** Tonight's tasks in order: [name, minutes] pairs. */
const tasks = (...list) => list.map(([name, time], i) => ({ id: `t${i}`, name, time, isTonight: true, orderIndex: i }));
const meta = (over = {}) => ({ startAt: T0, shiftMs: 0, breakStartedAt: null, completions: {}, ...over });
const plan = (ts, m, now, notify, tz = NY) => planPushItems(computeSchedule(ts, m, 30, now), m, now, tz, notify);
const brief = items => items.map(i => [i.kind, (i.at - T0) / MIN, i.title]);

describe('normalizeNotify', () => {
  test('missing or junk input gives the defaults', () => {
    for (const raw of [undefined, null, 'on', 5, [], [true]]) assert.deepEqual(normalizeNotify(raw), NOTIFY_DEFAULTS);
    assert.deepEqual(NOTIFY_DEFAULTS, {
      start: true, warn: true, warnMinutes: 5, end: true, nextUp: true, breakEnd: true, breakMinutes: 10,
    });
  });

  test('fills in missing fields and keeps given ones', () => {
    assert.deepEqual(normalizeNotify({ warn: false, breakMinutes: 20 }), { ...NOTIFY_DEFAULTS, warn: false, breakMinutes: 20 });
  });

  test('only real booleans count; anything else falls back to the default', () => {
    const n = normalizeNotify({ start: 'false', warn: 0, end: null, nextUp: false, breakEnd: 1 });
    assert.deepEqual(n, { ...NOTIFY_DEFAULTS, nextUp: false });
  });

  test('drops unknown keys (no prototype tricks either)', () => {
    const n = normalizeNotify(JSON.parse('{"evil": 1, "__proto__": {"start": false}, "warnMinutes": 3}'));
    assert.deepEqual(Object.keys(n).sort(), Object.keys(NOTIFY_DEFAULTS).sort());
    assert.equal(n.start, true);
    assert.equal(n.warnMinutes, 3);
    assert.equal(Object.getPrototypeOf(n), Object.prototype);
  });

  test('minutes snap to the allowed choices', () => {
    const w = v => normalizeNotify({ warnMinutes: v }).warnMinutes;
    const b = v => normalizeNotify({ breakMinutes: v }).breakMinutes;
    for (const v of WARN_MINUTES) assert.equal(w(v), v);
    for (const v of BREAK_MINUTES) assert.equal(b(v), v);
    assert.equal(w(7), 5);          // nearer 5 than 10
    assert.equal(w(8), 10);
    assert.equal(w(7.5), 5);        // a tie goes to the shorter one
    assert.equal(w(0), 1);
    assert.equal(w(-40), 1);
    assert.equal(w(999), 15);
    assert.equal(w('10'), 10);      // a number in a string is still a number
    assert.equal(w(''), 5);
    assert.equal(w('soon'), 5);
    assert.equal(w(NaN), 5);
    assert.equal(w(Infinity), 5);
    assert.equal(w(true), 5);
    assert.equal(b(12), 10);
    assert.equal(b(13), 15);
    assert.equal(b(1000), 30);
  });

  test('returns a fresh object every time', () => {
    const a = normalizeNotify({}), b = normalizeNotify({});
    assert.notEqual(a, b);
    a.start = false;
    assert.equal(NOTIFY_DEFAULTS.start, true);
  });
});

describe('planPushItems', () => {
  // Math 20 min (7:00-7:20), Essay 30 (7:20-7:50), Vocab 3 (7:50-7:53)
  const ts = tasks(['Math', 20], ['Essay', 30], ['Vocab', 3]);

  test('defaults: start, a 5-minute warning before each long-enough task, and time\'s up with next up', () => {
    const items = plan(ts, meta(), T0 - 10 * MIN);
    assert.deepEqual(brief(items), [
      ['start', 0, 'Time to start'],
      ['warn', 15, '5 minutes left'],
      ['end', 20, "Time's up"],
      ['warn', 45, '5 minutes left'],
      ['end', 50, "Time's up"],
      ['end', 53, "Time's up"],          // Vocab is 3 minutes: no 5-minute warning
    ]);
    assert.equal(items[0].body, 'Start Math — done by 7:20 PM.');
    assert.equal(items[1].body, "Wrap up Math — time's up at 7:20 PM.");
    assert.equal(items[2].body, 'You should be done with Math. Next up: Essay.');
    assert.equal(items[5].body, "You should be done with Vocab. That's everything for tonight.");
  });

  test('missing notify behaves like the defaults', () => {
    assert.deepEqual(plan(ts, meta(), T0 - 10 * MIN, undefined), plan(ts, meta(), T0 - 10 * MIN, NOTIFY_DEFAULTS));
  });

  test('each toggle off removes only its own items', () => {
    const now = T0 - 10 * MIN;
    const kinds = n => plan(ts, meta(), now, n).map(i => i.kind);
    assert.deepEqual(kinds({ start: false }), ['warn', 'end', 'warn', 'end', 'end']);
    assert.deepEqual(kinds({ warn: false }), ['start', 'end', 'end', 'end']);
    assert.deepEqual(kinds({ end: false }), ['start', 'warn', 'warn']);
    assert.deepEqual(kinds({ start: false, warn: false, end: false }), []);
  });

  test('nextUp off leaves just "You should be done with X."', () => {
    const ends = plan(ts, meta(), T0 - 10 * MIN, { nextUp: false }).filter(i => i.kind === 'end');
    assert.deepEqual(ends.map(i => i.body), [
      'You should be done with Math.', 'You should be done with Essay.', 'You should be done with Vocab.',
    ]);
  });

  test('warning longer than the task: none for that task', () => {
    const items = plan(ts, meta(), T0 - 10 * MIN, { warnMinutes: 15 });
    // Math 20 min: 7:05 is after its 7:00 start; Essay 30: 7:35; Vocab 3: none
    assert.deepEqual(items.filter(i => i.kind === 'warn').map(i => (i.at - T0) / MIN), [5, 35]);
    assert.equal(items.find(i => i.kind === 'warn').title, '15 minutes left');
    // A warning exactly at the task's start is not "after" it
    const exact = plan(tasks(['Quiz', 15]), meta(), T0 - 10 * MIN, { warnMinutes: 15 });
    assert.deepEqual(exact.map(i => i.kind), ['start', 'end']);
  });

  test('warning in the past or within 30 seconds is left out; time\'s up still comes', () => {
    // 7:16: Math's warning (7:15) has passed
    assert.deepEqual(brief(plan(ts, meta(), T0 + 16 * MIN)).slice(0, 2), [['end', 20, "Time's up"], ['warn', 45, '5 minutes left']]);
    // 20 s before the warning: too close to send
    const close = plan(ts, meta(), T0 + 15 * MIN - 20000);
    assert.equal(close[0].kind, 'end');
    // 40 s before: still sent
    assert.equal(plan(ts, meta(), T0 + 15 * MIN - 40000)[0].kind, 'warn');
  });

  test('"1 minute left" is singular', () => {
    const items = plan(ts, meta(), T0, { warnMinutes: 1 });
    assert.deepEqual([...new Set(items.filter(i => i.kind === 'warn').map(i => i.title))], ['1 minute left']);
    assert.equal(items.filter(i => i.kind === 'warn').length, 3);   // Vocab (3 min) gets one too
    assert.equal(plan(ts, meta(), T0, { warnMinutes: 2 })[0].title, '2 minutes left');
  });

  test('clock times follow the time zone; unknown or missing zones fall back to New York', () => {
    const at = tz => plan(ts, meta(), T0 - 10 * MIN, {}, tz)[0].body;
    assert.equal(at(LA), 'Start Math — done by 4:20 PM.');
    assert.equal(at('Europe/London'), 'Start Math — done by 12:20 AM.');
    assert.equal(at(undefined), 'Start Math — done by 7:20 PM.');
    assert.equal(at('Mars/Olympus'), 'Start Math — done by 7:20 PM.');
    assert.equal(plan(ts, meta(), T0, {}, LA)[0].body, "Wrap up Math — time's up at 4:20 PM.");
    assert.equal(fmtClock(T0 + 5 * MIN, 'Asia/Kolkata'), '5:35 AM');
  });

  test('break: only the "Break\'s over" reminder, at the chosen length', () => {
    const m = meta({ breakStartedAt: T0 + 5 * MIN });
    const now = T0 + 7 * MIN;
    const items = plan(ts, m, now, { breakMinutes: 15 });
    assert.deepEqual(items, [{ at: T0 + 20 * MIN, kind: 'break', title: "Break's over", body: 'Back to Math.' }]);
    assert.deepEqual(plan(ts, m, now).map(i => i.at), [T0 + 15 * MIN]);          // default 10 minutes
    assert.deepEqual(plan(ts, m, now, { breakEnd: false }), []);
    assert.deepEqual(plan(ts, m, T0 + 16 * MIN), []);                             // break ran past it
    // the other toggles don't bring anything back during a break
    assert.deepEqual(plan(ts, m, now, { breakEnd: false, start: true, warn: true, end: true }), []);
  });

  test('break reminder names the current task, after finished ones', () => {
    const done = ts.map((t, i) => (i === 0 ? { ...t, done: true } : t));
    const m = meta({ completions: { t0: { startedAt: T0, endedAt: T0 + 18 * MIN } }, breakStartedAt: T0 + 18 * MIN });
    assert.equal(plan(done, m, T0 + 19 * MIN)[0].body, 'Back to Essay.');
  });

  test('nothing when the schedule is stopped or everything is done', () => {
    assert.deepEqual(plan(ts, meta({ startAt: null }), T0), []);
    const all = ts.map(t => ({ ...t, done: true }));
    assert.deepEqual(plan(all, meta(), T0), []);
    assert.deepEqual(plan(all, meta({ breakStartedAt: T0 }), T0 + MIN), []);
  });

  test('a task with no name is "your task"', () => {
    const items = plan([{ id: 'x', isTonight: true, time: 10 }], meta(), T0 - MIN);
    assert.equal(items[1].body, "Wrap up your task — time's up at 7:10 PM.");
  });

  test('items come out in time order and fit the queue\'s limits', () => {
    const many = tasks(...Array.from({ length: 30 }, (_, i) => [`Task ${i} `.repeat(20), 10 + (i % 4)]));
    const items = plan(many, meta(), T0 - 10 * MIN, { warnMinutes: 1 });
    assert.equal(items.length, 61);
    assert.deepEqual(items.map(i => i.at), [...items.map(i => i.at)].sort((a, b) => a - b));
    const cleaned = cleanItems(items, T0 - 10 * MIN);
    assert.equal(cleaned.length, 61);
    assert.ok(cleaned.every(i => i.title.length <= 80 && i.body.length <= 200));
    assert.deepEqual(cleaned.map(i => i.kind), items.map(i => i.kind));
  });
});

describe('api/_schedule.js', () => {
  test('re-exports the shared engine under the same names', async () => {
    for (const name of ['computeSchedule', 'planLive', 'planPushItems', 'applyAction', 'stepMinutes', 'tonightTasks',
      'fmtClock', 'ymd', 'DEFAULT_TZ', 'normalizeNotify', 'NOTIFY_DEFAULTS']) {
      assert.ok(name in serverCopy, name);
    }
    assert.equal(serverCopy.planPushItems, planPushItems);
    assert.equal(serverCopy.planLive, planLive);
  });

  test('shared/schedule.js is pure: no imports, no Node or browser globals', async () => {
    const { readFile } = await import('node:fs/promises');
    const src = await readFile(new URL('../../shared/schedule.js', import.meta.url), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\bimport\b|\brequire\(|\bprocess\b|\bBuffer\b|\bwindow\b|\bdocument\b|\blocalStorage\b|\bnavigator\b/);
  });
});

describe('cleanItems', () => {
  const now = T0;
  test('keeps the kinds the app may send; anything else is a plain push', () => {
    const raw = ['start', 'warn', 'end', 'break', 'live', 'bogus', undefined, 7].map((kind, i) => ({ at: now + (i + 1) * MIN, title: 'T', body: 'B', kind }));
    assert.deepEqual(cleanItems(raw, now).map(i => i.kind), ['start', 'warn', 'end', 'break', 'push', 'push', 'push', 'push']);
  });

  test('drops malformed, empty-titled, old and far-off items, clips text, keeps the earliest', () => {
    const ok = { at: now + MIN, title: 'x'.repeat(100), body: 'y'.repeat(300) };
    const raw = [
      ok, { ...ok, at: 'soon' }, { ...ok, title: 5 }, { ...ok, title: '  ' }, { ...ok, body: null },
      { ...ok, at: now - 2 * MIN }, { ...ok, at: now + 19 * 3600 * 1000 }, null,
    ];
    const out = cleanItems(raw, now);
    assert.equal(out.length, 1);
    assert.equal(out[0].title.length, 80);
    assert.equal(out[0].body.length, 200);
    const lots = Array.from({ length: MAX_ITEMS + 20 }, (_, i) => ({ at: now + (MAX_ITEMS + 20 - i) * MIN, title: 'T', body: 'B' }));
    const kept = cleanItems(lots, now);
    assert.equal(kept.length, MAX_ITEMS);
    assert.equal(kept[0].at, new Date(now + MIN).toISOString());
  });
});
