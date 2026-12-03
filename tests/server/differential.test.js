// Differential test: shared/schedule.js against the ORIGINAL schedule engine
// that lived inline in index.html (before it was shared), over thousands of
// random schedules. With the two new notifications (warn, breakEnd) off and
// everything else at its default, the new code must behave exactly as the
// old app did: same schedule rows, same Lock Screen plan, same notifications.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  computeSchedule, localTz, NOTIFY_DEFAULTS, planLive, planPushItems, stepMinutes,
} from '../../shared/schedule.js';

// The last commit whose index.html carries the inline engine (wip/server's base).
const ORIGINAL = '2345d2de0a29feb3ff7421974d3f5623aa5775ef';
const CASES = 4000;

function originalHtml() {
  try {
    return execFileSync('git', ['show', `${ORIGINAL}:index.html`], {
      cwd: new URL('../..', import.meta.url).pathname, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch { return null; }
}

/** The source of `function name(...) {...}` in the page (braces matched). */
function extract(html, name) {
  const at = html.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `index.html@${ORIGINAL.slice(0, 7)} has no function ${name}`);
  let i = html.indexOf('{', html.indexOf(')', at)), depth = 0;
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}' && --depth === 0) return html.slice(at, i + 1);
  }
  throw new Error(`Unbalanced braces in ${name}`);
}

/** A small seeded PRNG, so a failure can be replayed. */
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const html = originalHtml();

test(`shared/schedule.js matches the original inline engine over ${CASES} random schedules`, { skip: !html && `git can't show ${ORIGINAL.slice(0, 7)}:index.html` }, () => {
  const names = ['tonightTasks', 'computeSchedule', 'fmtClock', 'liveLabel', 'planLive', 'planPushItems', 'stepMinutes'];
  const ctx = vm.createContext({});
  // The page's globals these functions read, swapped per case
  vm.runInContext('var tasksCache = {}, scheduleMeta = {}, settings = {}; function colorFor(cls) { return cls ? "#" + ((cls.length * 2654435761) >>> 8).toString(16).padStart(6, "0").slice(0, 6) : "#888888"; }', ctx);
  vm.runInContext(names.map(n => extract(html, n)).join('\n'), ctx);
  const old = n => vm.runInContext(n, ctx);
  const plain = v => JSON.parse(JSON.stringify(v));     // across realms, compare as data
  const tz = localTz();                                  // the old fmtClock used the device's zone
  const notify = { ...NOTIFY_DEFAULTS, warn: false, breakEnd: false };

  const rand = rng(20261203);
  const pick = a => a[Math.floor(rand() * a.length)];
  const base = Date.UTC(2026, 11, 3, 23, 0, 0);
  const classes = ['Math', 'AP Lit', 'Custom', 'other', '', undefined, 'Physics C'];
  const names2 = ['Problem set 4.2', 'Essay draft', '', undefined, 'A very long task name indeed', 'Vocab'];
  const times = [undefined, 0, '15', 'abc', -5, 1, 2, 3, 4, 5, 7, 10, 25, 45, 90, 600];
  let checked = { items: 0, withItems: 0, onBreak: 0, live: 0 };

  for (let c = 0; c < CASES; c++) {
    const n = Math.floor(rand() * 8);
    const tasks = Array.from({ length: n }, (_, i) => ({
      id: `id-${c}-${i}`, name: pick(names2), cls: pick(classes), time: pick(times),
      isTonight: rand() < 0.85, orderIndex: pick([i, n - i, 0, undefined]), done: rand() < 0.3,
    }));
    const startAt = rand() < 0.1 ? null : base + Math.round((rand() - 0.5) * 4 * 3600e3);
    const completions = {};
    for (const t of tasks) {
      if (!t.done || rand() < 0.2) continue;
      const s = (startAt ?? base) + Math.round(rand() * 3 * 3600e3);
      completions[t.id] = pick([{ startedAt: s, endedAt: s + Math.round(rand() * 3600e3) }, { startedAt: s }, { endedAt: s }, {}]);
    }
    const breakStartedAt = rand() < 0.25 ? (startAt ?? base) + Math.round(rand() * 2 * 3600e3) : null;
    const meta = { startAt, shiftMs: pick([0, 0, 60000, Math.round(rand() * 3600e3)]), breakStartedAt, completions };
    const defaultMinutes = pick([30, 15, 45, 1]);
    const now = (startAt ?? base) + Math.round((rand() - 0.3) * 5 * 3600e3);

    ctx.tasksCache = Object.fromEntries(tasks.map(t => [t.id, t]));
    ctx.scheduleMeta = meta;
    ctx.settings = { defaultMinutes };
    const oldInfo = old(`computeSchedule(${now})`);
    const info = computeSchedule(Object.values(ctx.tasksCache), meta, defaultMinutes, now);
    const where = `case ${c}`;
    assert.deepEqual(plain(info), plain(oldInfo), where);

    const items = planPushItems(info, meta, now, tz, notify);
    assert.deepEqual(plain(items.map(({ at, title, body }) => ({ at, title, body }))), plain(old('planPushItems')(oldInfo, now)), where);
    assert.ok(items.every(i => ['start', 'end'].includes(i.kind)), where);

    const colors = Object.fromEntries(tasks.map(t => [t.id, old('colorFor')(t.cls)]));
    assert.deepEqual(plain(planLive(info, meta, { tz, colors })), plain(old('planLive')(oldInfo)), where);

    checked.items += items.length;
    if (items.length) checked.withItems++;
    if (breakStartedAt && info.active) checked.onBreak++;
    if (info.active) checked.live++;
  }
  for (let v = -3; v <= 610; v++) {
    for (const dir of [-1, 1]) assert.equal(stepMinutes(v, dir), old('stepMinutes')(v, dir));
  }
  // The random cases must actually exercise the interesting paths
  assert.ok(checked.withItems > CASES / 5 && checked.onBreak > 100 && checked.live > CASES / 3, JSON.stringify(checked));
});
