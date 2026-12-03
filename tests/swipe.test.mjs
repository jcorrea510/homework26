// Swipe gestures on task rows (src/app/swipe.js): pointer sequences against the real app in
// jsdom. jsdom has no layout, so swipeable rows report a fixed size (see stubRows).
//   npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundleApp, startApp } from './helpers/harness.mjs';

const U = 'artifacts/default-app-id/users/test-user';
const USER = { uid: 'test-user', email: 'student@example.com' };
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toDateString(); };
const ROW_W = 332;   // a Tonight row on an iPhone 15: commit distance min(0.35 * 332, 120) = 116px

function seed({ schedule } = {}) {
  const docs = {
    [`${U}/tasks/a`]: { id: 'a', name: 'Lab report', cls: 'Physics', time: 30, done: false, isTonight: true, date: day(1), orderIndex: 1 },
    [`${U}/tasks/b`]: { id: 'b', name: 'Problem set', cls: 'Math', time: 20, done: false, isTonight: true, date: day(1), orderIndex: 2 },
  };
  if (schedule) docs[`${U}/data/schedule`] = schedule;
  return { user: USER, docs };
}

let bundle;
before(async () => { bundle = await bundleApp(); });

async function withApp(opts, fn) {
  const app = await startApp({ bundle, width: 390, ...opts });
  stubRows(app);
  try {
    await fn(app);
    assert.deepEqual(app.errors.map(e => e.message), [], 'no uncaught errors or console.error');
  } finally {
    app.close();
  }
}

/** Swipeable rows get a size; everything else keeps jsdom's zero box. */
function stubRows(app) {
  const proto = app.window.Element.prototype;
  const orig = proto.getBoundingClientRect;
  proto.getBoundingClientRect = function () {
    if (this.classList?.contains('swipe-row')) {
      return { x: 16, y: 0, left: 16, top: 0, width: ROW_W, height: 52, right: 16 + ROW_W, bottom: 52, toJSON() {} };
    }
    return orig.call(this);
  };
}

const tonightRow = (app, id) => app.document.querySelector(`#tonight-list > li[data-id="${id}"]`);
const scheduleRow = (app, id) => app.document.querySelector(`#schedule-list > li[data-id="${id}"]`);

function pointer(app, el, type, x, y, extra = {}) {
  el.dispatchEvent(new app.window.PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, ...extra,
  }));
}

/** Finger down on `el` (or `on`), moved by (dx, dy) in a few steps, then lifted. */
function swipe(app, el, dx, dy = 0, { on = el, x = 120, y = 26, steps = 8, lift = true, during } = {}) {
  pointer(app, on, 'pointerdown', x, y);
  for (let i = 1; i <= steps; i++) {
    if (during && i === 2) during();
    pointer(app, on, 'pointermove', x + (dx * i) / steps, y + (dy * i) / steps);
  }
  if (lift) pointer(app, on, 'pointerup', x + dx, y + dy);
}

/** The page's objects come from jsdom's realm; compare them as plain data. */
const plain = (o) => JSON.parse(JSON.stringify(o));
const undoButton = (app) => [...app.document.querySelectorAll('#toast-wrap .toast button')].find(b => b.textContent === 'Undo');
const toastText = (app) => [...app.document.querySelectorAll('#toast-wrap .toast')].map(t => t.textContent).join(' | ');

test('rows get a swipe layer with both actions, and the buttons stay as they were', () => withApp({ seed: seed() }, async (app) => {
  const li = await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
  assert.ok(li.classList.contains('swipe-row'));
  const fg = li.querySelector(':scope > .swipe-fg');
  assert.ok(fg.querySelector('.done-btn') && fg.querySelector('.remove-btn') && fg.querySelector('input[type="number"]'));
  const bgs = [...li.querySelectorAll(':scope > .swipe-bg')];
  assert.deepEqual(bgs.map(b => b.textContent.trim()), ['Done', 'Not tonight']);
  assert.ok(bgs.every(b => b.getAttribute('aria-hidden') === 'true'), 'the action layers are hidden from screen readers');
  assert.match(fg.querySelector('.done-btn').getAttribute('aria-label'), /Mark done: Lab report/);
}));

test('swipe right on Tonight marks the task done, and Undo restores the schedule exactly', () => {
  const now = Date.now();
  // Running schedule, task a is the current one, and the user is on a break: finishing a
  // task resets shiftMs and breakStartedAt, so Undo has to bring both back.
  const schedule = { startAt: now - 10 * 60000, shiftMs: 4 * 60000, breakStartedAt: now - 30000, completions: {} };
  return withApp({ seed: seed({ schedule }) }, async (app) => {
    const li = await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
    await app.until(() => scheduleRow(app, 'a'), { what: 'the schedule' });

    swipe(app, li, 150);
    assert.ok(li.classList.contains('settle-out'), 'the row slides out');
    assert.match(li.querySelector('.swipe-fg').style.transform, /translate3d\(340px/);

    await app.until(() => app.fake.get(`${U}/tasks/a`).done === true, { what: 'a done in the store' });
    const after = app.fake.get(`${U}/data/schedule`);
    assert.equal(after.shiftMs, 0, 'finishing the current task re-anchors the schedule');
    assert.equal(after.breakStartedAt, null);
    assert.ok(after.completions.a);
    await app.until(() => app.fake.list(`${U}/history`).some(d => d.entries?.a), { what: 'a history entry' });
    assert.match(toastText(app), /Done: Lab report/);

    app.click(undoButton(app));
    await app.until(() => app.fake.get(`${U}/tasks/a`).done === false, { what: 'a not done again' });
    await app.until(() => !app.fake.list(`${U}/history`).some(d => d.entries?.a), { what: 'history entry removed' });
    assert.deepEqual(plain(app.fake.get(`${U}/data/schedule`)), schedule, 'the whole schedule state is back');
    assert.equal(app.fake.get(`${U}/tasks/a`).isTonight, true);
    assert.equal(app.fake.get(`${U}/tasks/a`).orderIndex, 1);
    await app.until(() => {
      const row = tonightRow(app, 'a');
      return row && !row.querySelector('.done-btn svg');
    }, { what: 'row a repainted as not done' });
  });
});

test('swipe left on Tonight takes the task off tonight, and Undo puts it back', () => withApp({ seed: seed() }, async (app) => {
  const li = await app.until(() => tonightRow(app, 'b'), { what: 'row b' });
  swipe(app, li, -160);
  assert.ok(li.classList.contains('armed'));
  await app.until(() => app.fake.get(`${U}/tasks/b`).isTonight === false, { what: 'b off tonight' });
  assert.equal(app.fake.get(`${U}/tasks/b`).done, false, 'not tonight is not done');
  await app.until(() => !tonightRow(app, 'b'), { what: 'row b gone from the list' });
  assert.match(toastText(app), /Moved off tonight: Problem set/);

  app.click(undoButton(app));
  await app.until(() => tonightRow(app, 'b'), { what: 'row b back' });
  const b = app.fake.get(`${U}/tasks/b`);
  assert.equal(b.isTonight, true);
  assert.equal(b.orderIndex, 2);
  assert.deepEqual([...app.document.querySelectorAll('#tonight-list > li')].map(l => l.dataset.id), ['a', 'b'], 'same place in the list');
}));

test('swipe left on a schedule row adds 5 minutes and springs back; Undo restores the length', () => {
  const schedule = { startAt: Date.now() - 60000, shiftMs: 0, breakStartedAt: null, completions: {} };
  return withApp({ seed: seed({ schedule }) }, async (app) => {
    const li = await app.until(() => scheduleRow(app, 'b'), { what: 'schedule row b' });
    swipe(app, li, -150);
    await app.until(() => app.fake.get(`${U}/tasks/b`).time === 25, { what: 'b at 25 minutes' });
    assert.match(toastText(app), /Problem set now ends at /);
    assert.ok(li.isConnected, 'the row stays where it is');
    assert.ok(li.classList.contains('settle-back'), 'and springs back');
    assert.ok(li.querySelector('.js-times').classList.contains('swipe-flash'), 'its times light up');

    // The click that ends a swipe doesn't also open the row.
    app.click(li.querySelector('.sched-head'));
    assert.equal(li.querySelector('.sched-head').getAttribute('aria-expanded'), 'false');

    app.click(undoButton(app));
    await app.until(() => app.fake.get(`${U}/tasks/b`).time === 20, { what: 'b back to 20 minutes' });
    assert.deepEqual(plain(app.fake.get(`${U}/data/schedule`)), schedule, 'the schedule state is untouched');
  });
});

test('swipe right on the current schedule card checks it off', () => {
  const schedule = { startAt: Date.now() - 60000, shiftMs: 0, breakStartedAt: null, completions: {} };
  return withApp({ seed: seed({ schedule }) }, async (app) => {
    const li = await app.until(() => scheduleRow(app, 'a'), { what: 'the current card' });
    assert.ok(li.classList.contains('sched-active'));
    swipe(app, li, 140);
    await app.until(() => app.fake.get(`${U}/tasks/a`).done === true, { what: 'a done' });
    await app.until(() => scheduleRow(app, 'b')?.classList.contains('sched-active'), { what: 'b is now current' });
  });
});

test('a short drag, a vertical drag and a slow drag below the threshold do nothing', () => withApp({ seed: seed() }, async (app) => {
  const li = await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
  await app.settle(50);
  const writes = app.fake.writes.length;
  const fg = li.querySelector('.swipe-fg');

  swipe(app, li, 30);                     // short: under the commit distance and too short to be a flick
  assert.ok(li.classList.contains('settle-back'));
  swipe(app, li, 12, 90);                 // mostly vertical: the page scrolls, the row never moves
  swipe(app, li, 8, 0);                   // under the 10px slop: a tap
  await app.settle(450);
  assert.equal(fg.style.transform, '', 'back in place');
  assert.ok(!li.classList.contains('armed') && !li.classList.contains('dir-lead'));
  assert.equal(app.fake.writes.length, writes, 'nothing saved');
  assert.equal(undoButton(app), undefined, 'no toast');
}));

test('a vertical drag never moves the row, even if it later turns sideways', () => withApp({ seed: seed() }, async (app) => {
  const li = await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
  const fg = li.querySelector('.swipe-fg');
  pointer(app, li, 'pointerdown', 120, 20);
  pointer(app, li, 'pointermove', 122, 40);    // vertical first
  pointer(app, li, 'pointermove', 300, 44);    // then far to the right
  assert.equal(fg.style.transform, '');
  pointer(app, li, 'pointerup', 300, 44);
  await app.settle(300);
  assert.equal(app.fake.get(`${U}/tasks/a`).done, false);
}));

test('a swipe that starts on a button or the minutes box does nothing', () => withApp({ seed: seed() }, async (app) => {
  const li = await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
  await app.settle(50);
  const writes = app.fake.writes.length;
  swipe(app, li, 160, 0, { on: li.querySelector('.done-btn') });
  swipe(app, li, -160, 0, { on: li.querySelector('.remove-btn') });
  swipe(app, li, 160, 0, { on: li.querySelector('input[type="number"]') });
  await app.settle(450);
  assert.equal(li.querySelector('.swipe-fg').style.transform, '');
  assert.equal(app.fake.writes.length, writes, 'nothing saved');
}));

test('a row picked up for dragging (Sortable) never swipes', () => withApp({ seed: seed() }, async (app) => {
  const li = await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
  await app.settle(50);
  const writes = app.fake.writes.length;
  // Sortable marks the held row as chosen once the hold delay ends.
  swipe(app, li, 160, 0, { during: () => li.classList.add('sortable-chosen') });
  await app.settle(450);
  li.classList.remove('sortable-chosen');
  assert.equal(li.querySelector('.swipe-fg').style.transform, '');
  assert.equal(app.fake.writes.length, writes);
}));

test('a quick flick commits before the threshold', () => withApp({ seed: seed() }, async (app) => {
  const li = await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
  swipe(app, li, 70, 0, { steps: 3 });     // 70px in an instant: past 48px and fast
  await app.until(() => app.fake.get(`${U}/tasks/a`).done === true, { what: 'a done by a flick' });
}));

test('a done row swipes right to not done (and left does nothing)', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
  app.fake.put(`${U}/tasks/a`, { done: true }, { merge: true });
  const li = await app.until(() => {
    const r = tonightRow(app, 'a');
    return r && r.querySelector('.done-btn svg') && r;
  }, { what: 'row a done' });
  assert.deepEqual([...li.querySelectorAll('.swipe-bg')].map(b => b.textContent.trim()), ['Not done']);
  swipe(app, li, -200);
  await app.settle(450);
  assert.equal(app.fake.get(`${U}/tasks/a`).isTonight, true, 'left is disabled on a done row');
  swipe(app, tonightRow(app, 'a'), 150);
  await app.until(() => app.fake.get(`${U}/tasks/a`).done === false, { what: 'a not done' });
  assert.match(toastText(app), /Marked not done: Lab report/);
}));

test('with reduced motion a swipe still works, as a fade', () => withApp({ seed: seed() }, async (app) => {
  const mm = app.window.matchMedia;
  app.window.matchMedia = (q) => (/reduced-motion/.test(q) ? { ...mm(q), matches: true } : mm(q));
  const li = await app.until(() => tonightRow(app, 'b'), { what: 'row b' });
  swipe(app, li, -160);
  assert.ok(li.classList.contains('rm-fade'), 'fades instead of sliding');
  assert.ok(!li.classList.contains('settle-out'));
  await app.until(() => app.fake.get(`${U}/tasks/b`).isTonight === false, { what: 'b off tonight' });
}));

test('dragging past 48px and pausing before letting go is not a flick', () => withApp({ seed: seed() }, async (app) => {
  const li = await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
  await app.settle(50);
  const writes = app.fake.writes.length;
  swipe(app, li, 70, 0, { steps: 3, lift: false });
  await app.settle(150);
  pointer(app, li, 'pointerup', 190, 26);
  assert.ok(li.classList.contains('settle-back'), 'springs back');
  await app.settle(450);
  assert.equal(app.fake.writes.length, writes);
}));

test('a second finger cancels the swipe', () => withApp({ seed: seed() }, async (app) => {
  const li = await app.until(() => tonightRow(app, 'a'), { what: 'row a' });
  await app.settle(50);
  const writes = app.fake.writes.length;
  swipe(app, li, 160, 0, { lift: false });
  assert.ok(li.classList.contains('armed'));
  pointer(app, app.document.body, 'pointerdown', 200, 400, { pointerId: 8, isPrimary: false });
  pointer(app, li, 'pointerup', 280, 26);
  await app.settle(450);
  assert.equal(li.querySelector('.swipe-fg').style.transform, '');
  assert.equal(app.fake.writes.length, writes);
}));
