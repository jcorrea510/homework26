// Smoke tests: the real app (src/app, bundled) running in jsdom against the fake Firebase.
//   npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundleApp, startApp } from './helpers/harness.mjs';

const U = 'artifacts/default-app-id/users/test-user';
const USER = { uid: 'test-user', email: 'student@example.com' };
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toDateString(); };
/** The Wednesday of the week the planner opens on (next week's on a weekend). */
function plannerWednesday() {
  const d = new Date();
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  if (d.getDay() === 6) d.setDate(d.getDate() + 2);
  d.setDate(d.getDate() - d.getDay() + 3);
  return d.toDateString();
}

function seed() {
  return {
    user: USER,
    docs: {
      [`${U}/tasks/a`]: { id: 'a', name: 'Lab report', cls: 'Physics', time: 30, done: false, isTonight: true, date: day(1), orderIndex: 1 },
      [`${U}/tasks/b`]: { id: 'b', name: 'Problem set', cls: 'Math', time: 20, done: false, isTonight: true, date: day(1), orderIndex: 2 },
      [`${U}/tasks/c`]: { id: 'c', name: 'Read ch 4', cls: 'English', time: 45, done: false, isTonight: false, date: plannerWednesday(), orderIndex: 3 },
    },
  };
}

let bundle;
before(async () => { bundle = await bundleApp(); });

/** Starts the app, runs fn, and always closes the window; fails on any page error. */
async function withApp(opts, fn) {
  const app = await startApp({ bundle, ...opts });
  try {
    await fn(app);
    assert.deepEqual(app.errors.map(e => e.message), [], 'no uncaught errors or console.error');
  } finally {
    app.close();
  }
}

const tonightRows = (app) => [...app.document.querySelectorAll('#tonight-list > li')];

test('boots signed out without errors', () => withApp({ seed: {} }, async (app) => {
  await app.until(() => app.$('auth-button').textContent === 'Log in', { what: 'the Log in button' });
  assert.equal(tonightRows(app).length, 0);
  assert.ok(app.document.body.classList.contains('theme-midnight'));
}));

test('renders tonight from the store', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'two rows on tonight' });
  const text = tonightRows(app).map(li => li.textContent);
  assert.match(text[0], /Lab report/);
  assert.match(text[1], /Problem set/);
  assert.equal(app.$('auth-button').textContent, 'S');
  // The week planner shows the task that isn't on tonight's list.
  assert.match(app.$('calendar-grid').textContent, /Read ch 4/);
}));

test('quick add writes a task to the store', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  const input = app.$('cmd-input');
  app.type(input, 'essay due friday 45min english');
  app.key(input, 'Enter');
  const added = await app.until(() => app.fake.list(`${U}/tasks`).find(t => t.name === 'essay'), { what: 'the new task' });
  assert.equal(added.cls, 'English');
  assert.equal(added.time, 45);
  assert.equal(new Date(added.date).getDay(), 5, 'due on a Friday');
  assert.equal(input.value, '', 'the box clears after adding');

  // The plain "Quick task" box under tonight's list too.
  app.$('custom-task-input').value = 'Email teacher';
  app.click(app.$('add-custom'));
  const custom = await app.until(() => app.fake.list(`${U}/tasks`).find(t => t.name === 'Email teacher'), { what: 'the quick task' });
  assert.equal(custom.cls, 'Custom');
  assert.equal(custom.isTonight, true);
  await app.until(() => tonightRows(app).some(li => /Email teacher/.test(li.textContent)), { what: 'the quick task on tonight' });
}));

test('checking a task off saves it and logs history', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  app.click(tonightRows(app)[0].querySelector('.done-btn'));
  await app.until(() => app.fake.get(`${U}/tasks/a`).done === true, { what: 'task a done in the store' });
  const history = app.fake.list(`${U}/history`);
  assert.equal(history.length, 1);
  assert.equal(history[0].entries.a.name, 'Lab report');
  assert.equal(history[0].entries.a.estimated, true, 'no schedule running, so the planned time is logged');
  assert.equal(app.fake.get(`${U}/tasks/b`).done, false);
}));

test('starting the schedule saves it and renders a row per task', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  app.$('schedule-start-time-input').value = '18:00';
  app.click(app.$('generate-schedule'));
  const meta = await app.until(() => app.fake.get(`${U}/data/schedule`), { what: 'the schedule document' });
  const start = new Date(meta.startAt);
  assert.equal(start.getHours(), 18);
  assert.equal(start.getMinutes(), 0);
  const rows = await app.until(() => {
    const r = app.document.querySelectorAll('#schedule-list > li');
    return r.length === 2 && r;
  }, { what: 'two schedule rows' });
  assert.match(rows[0].textContent, /Lab report/);
  assert.match(rows[1].textContent, /Problem set/);
}));

test('phone layout boots and shows one day at a time', () => withApp({ seed: seed(), width: 390 }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  assert.ok(app.document.body.classList.contains('compact'));
  assert.ok(app.$('calendar-grid').textContent.length > 0, 'the planner renders');
}));

test('signing out clears the account\'s data from the page', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  app.fake.signOut();
  await app.until(() => app.$('auth-button').textContent === 'Log in', { what: 'signed out' });
  assert.equal(tonightRows(app).length, 0);
  assert.equal(app.window.localStorage.getItem('hh-snapshot-v1'), null, 'the last-known snapshot is forgotten');
}));
