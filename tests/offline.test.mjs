// Offline and sync: Firestore's on-device cache, the sync pill, writes that never block the
// page, error toasts instead of popups, and an offline open that keeps the last-known data.
//   npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { bundleApp, startApp } from './helpers/harness.mjs';

const U = 'artifacts/default-app-id/users/test-user';
const USER = { uid: 'test-user', email: 'student@example.com' };
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toDateString(); };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const TASKS = {
  a: { id: 'a', name: 'Lab report', cls: 'Physics', time: 30, done: false, isTonight: true, date: day(1), orderIndex: 1 },
  b: { id: 'b', name: 'Problem set', cls: 'Math', time: 20, done: false, isTonight: true, date: day(1), orderIndex: 2 },
};
function seed(extra = {}) {
  return {
    user: USER,
    docs: {
      [`${U}/tasks/a`]: TASKS.a,
      [`${U}/tasks/b`]: TASKS.b,
      // Today's rollover already ran, so it writes nothing during a test.
      [`${U}/data/settings`]: { lastRollover: ymd(new Date()) },
    },
    ...extra,
  };
}
/** A browser with IndexedDB, so the app asks Firestore to keep its data on the device. */
const withIndexedDb = (window) => { window.indexedDB = {}; };

let bundle, toastBundle;
before(async () => {
  bundle = await bundleApp();
  // Just the toast module, exposed on window, on the app's page.
  toastBundle = await bundleApp({
    entry: fileURLToPath(new URL('../src/app/main.js', import.meta.url)),
    contents: "import { showToast } from './toasts.js'; window.__showToast = showToast;",
  });
});

async function withApp(opts, fn) {
  const app = await startApp({ bundle, setup: withIndexedDb, ...opts });
  try {
    await fn(app);
    assert.deepEqual(app.errors.map(e => e.message), [], 'no uncaught errors or console.error');
  } finally {
    app.close();
  }
}

const tonightRows = (app) => [...app.document.querySelectorAll('#tonight-list > li')];
const rowFor = (app, name) => tonightRows(app).find(li => li.textContent.includes(name));
const looksDone = (li) => !!li && (!!li.querySelector('.line-through') || li.style.opacity === '0.5' || li.classList.contains('done'));
const pill = (app) => app.$('sync-pill');
const dock = (app) => app.$('sync-pill-dock');
const pillState = (app) => (pill(app).hidden ? null : pill(app).dataset.state || null);
const toasts = (app) => [...app.document.querySelectorAll('#toast-wrap > .toast:not(.out)')];
const modalOpen = (app) => !app.$('message-modal').classList.contains('hidden');

test('Firestore keeps its data on the device, with memory as the fallback', async () => {
  await withApp({ seed: seed() }, async (app) => {
    await app.until(() => app.fake.firestoreSettings, { what: 'initializeFirestore' });
    const cache = app.fake.firestoreSettings.localCache;
    assert.equal(cache.kind, 'persistent');
    assert.equal(cache.tabManager.kind, 'multiple-tab');
  });
  // No IndexedDB (private browsing): memory only, and the app still boots and works.
  await withApp({ seed: seed(), setup: () => {} }, async (app) => {
    await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
    assert.equal(app.fake.firestoreSettings.localCache.kind, 'memory');
  });
});

test('the pill: nothing online, Offline when the connection drops, Synced when it\'s back', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  assert.ok(pill(app), 'the top bar has the pill');
  assert.equal(pill(app).parentElement.className, 'topbar-inner');
  assert.equal(app.$('toast-wrap').firstElementChild, dock(app), 'the phone copy sits under the toasts');
  assert.equal(pill(app).getAttribute('aria-live'), 'polite');
  assert.equal(pillState(app), null, 'online and caught up: nothing shows');

  app.fake.goOffline();
  await wait(300);
  assert.equal(pillState(app), null, 'a short blip shows nothing');
  await app.until(() => pillState(app) === 'offline', { what: 'the Offline pill', timeout: 2500 });
  assert.equal(pill(app).textContent, 'Offline — changes will sync');
  assert.equal(dock(app).textContent, 'Offline — changes will sync');
  assert.ok(pill(app).querySelector('svg'), 'with its icon');

  // Checking a task off offline shows at once and waits for the connection.
  app.click(rowFor(app, 'Lab report').querySelector('.done-btn'));
  await app.until(() => looksDone(rowFor(app, 'Lab report')), { what: 'the row checked off', timeout: 100 });
  assert.ok(app.fake.pending.length > 0, 'the write waits for the connection');
  assert.equal(pillState(app), 'offline');
  assert.ok(!modalOpen(app), 'no popup');

  let backOnline = 0;
  app.window.addEventListener('hh-online', () => backOnline++);
  app.fake.goOnline();
  await app.until(() => app.fake.pending.length === 0, { what: 'the queue to flush' });
  await app.until(() => pillState(app) === 'synced', { what: 'Synced', timeout: 1500 });
  assert.equal(backOnline, 1, 'the back-online signal fired once');
  assert.equal(app.fake.get(`${U}/tasks/a`).done, true);
  await app.until(() => pillState(app) === null, { what: 'the pill to go away', timeout: 2500 });
}));

test('the pill says Syncing… only when saves take more than a moment', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  app.fake.latency = 2200;
  app.click(rowFor(app, 'Problem set').querySelector('.done-btn'));
  await app.until(() => looksDone(rowFor(app, 'Problem set')), { what: 'the row checked off', timeout: 100 });
  await wait(700);
  assert.equal(pillState(app), null, 'not yet');
  await app.until(() => pillState(app) === 'syncing', { what: 'Syncing…', timeout: 1500 });
  assert.equal(pill(app).textContent, 'Syncing…');
  await app.until(() => pillState(app) === 'synced', { what: 'Synced', timeout: 3000 });
  await app.until(() => pillState(app) === null, { what: 'the pill to go away', timeout: 2500 });
}));

test('starting the schedule and adding a task offline update the page straight away', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  app.fake.goOffline();
  app.$('schedule-start-time-input').value = '18:00';
  app.click(app.$('generate-schedule'));
  await app.until(() => app.document.querySelectorAll('#schedule-list > li').length === 2, { what: 'schedule rows', timeout: 100 });

  app.$('custom-task-input').value = 'Email teacher';
  app.click(app.$('add-custom'));
  await app.until(() => rowFor(app, 'Email teacher'), { what: 'the new row', timeout: 100 });
  assert.equal(app.$('custom-task-input').value, '');

  // Check the running schedule's first task off: the task write mustn't wait for the
  // schedule write to reach the server.
  app.click(rowFor(app, 'Lab report').querySelector('.done-btn'));
  await app.until(() => app.fake.pending.some(w => w.ops.some(o => o.path === `${U}/tasks/a` && o.data.done === true)),
    { what: 'the task write queued', timeout: 200 });
  assert.ok(!modalOpen(app));
  app.fake.goOnline();
  await app.until(() => app.fake.pending.length === 0, { what: 'the queue to flush' });
  assert.equal(app.fake.get(`${U}/tasks/a`).done, true);
  assert.ok(app.fake.get(`${U}/data/schedule`).completions.a, 'the schedule logged it');
}));

test('a failed save shows an error toast with Try again, not a popup', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  const before = app.fake.writes.length;
  app.fake.failWrites = true;
  app.click(rowFor(app, 'Problem set').querySelector('.remove-btn'));
  const toast = await app.until(() => toasts(app).find(t => t.dataset.tone === 'error'), { what: 'an error toast' });
  assert.match(toast.textContent, /Couldn't save that change\./);
  assert.equal(toast.getAttribute('role'), 'alert');
  assert.ok(toast.querySelector('svg'), 'with the alert icon');
  assert.ok(!modalOpen(app), 'no popup');
  app.errors.length = 0;   // the failure is logged with console.error on purpose

  // It stays until it's dealt with, and Try again sends the same change.
  await wait(50);
  assert.ok(toast.isConnected);
  app.fake.failWrites = false;
  const retry = [...toast.querySelectorAll('button')].find(b => b.textContent === 'Try again');
  assert.ok(retry, 'Try again button');
  app.click(retry);
  await app.until(() => app.fake.get(`${U}/tasks/b`).isTonight === false, { what: 'the retried write' });
  assert.equal(app.fake.writes.length, before + 1);
  await app.until(() => !toast.isConnected, { what: 'the toast to go' });
}));

test('a save refused for sign-in asks to log in', () => withApp({ seed: seed() }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight' });
  app.fake.failWrites = 'permission-denied';
  app.click(rowFor(app, 'Problem set').querySelector('.remove-btn'));
  const toast = await app.until(() => toasts(app).find(t => t.dataset.tone === 'error'), { what: 'an error toast' });
  assert.match(toast.textContent, /signed out/);
  app.errors.length = 0;
  app.click([...toast.querySelectorAll('button')].find(b => b.textContent === 'Log in'));
  assert.ok(!app.$('auth-modal').classList.contains('hidden'), 'the log-in form opens');
}));

test('opening offline shows the device\'s copy of the data', () => withApp({ seed: seed({ offline: true }) }, async (app) => {
  await app.until(() => tonightRows(app).length === 2, { what: 'tonight from the cache' });
  await app.until(() => pillState(app) === 'offline', { what: 'the Offline pill straight away', timeout: 300 });
}));

test('an empty cache offline never wipes the last-known snapshot', () => {
  const snapshot = {
    uid: 'test-user', email: 'student@example.com', tasks: { a: TASKS.a, b: TASKS.b },
    schedule: { startAt: null, shiftMs: 0, breakStartedAt: null, completions: {} },
    settings: { lastRollover: ymd(new Date()) }, todos: [{ id: 't1', text: 'Buy folders', depth: 0, done: false }], savedAt: Date.now(),
  };
  return withApp({
    seed: seed({ offline: true, emptyCache: true }),
    storage: { 'hh-snapshot-v1': JSON.stringify(snapshot) },
  }, async (app) => {
    await app.until(() => tonightRows(app).length === 2, { what: 'the snapshot on screen' });
    await wait(80);   // the listeners have answered (empty, from the cache) by now
    assert.equal(tonightRows(app).length, 2, 'still there');
    const saved = JSON.parse(app.window.localStorage.getItem('hh-snapshot-v1'));
    assert.equal(Object.keys(saved.tasks).length, 2, 'the saved snapshot is untouched');
    assert.equal(saved.todos.length, 1);

    // A task added offline joins what's shown rather than replacing it.
    app.$('custom-task-input').value = 'Email teacher';
    app.click(app.$('add-custom'));
    await app.until(() => tonightRows(app).length === 3, { what: 'three rows', timeout: 200 });

    app.fake.goOnline();
    await app.until(() => app.fake.pending.length === 0, { what: 'the queue to flush' });
    await app.until(() => {
      const s = JSON.parse(app.window.localStorage.getItem('hh-snapshot-v1'));
      return Object.keys(s.tasks).length === 3;
    }, { what: 'the live data saved as the new snapshot' });
    assert.equal(tonightRows(app).length, 3);
  });
});

test('toasts: at most three, repeats merge, errors stay, the old call still works', async () => {
  const app = await startApp({ bundle: toastBundle });
  try {
    const show = app.window.__showToast;
    const quick = { ms: 150 };
    show('One', quick); show('Two', quick); show('Three', quick); show('Four', quick);
    await wait(5);
    assert.deepEqual(toasts(app).map(t => t.textContent), ['Two', 'Three', 'Four']);
    show('Four', quick);
    await wait(5);
    assert.equal(toasts(app).length, 3, 'the same message again doesn\'t stack');
    await app.until(() => toasts(app).length === 0, { what: 'short toasts to time out' });

    let undone = 0;
    show('Deleted "Essay".', 'Undo', () => undone++, 40);       // older positional form
    const err = show("Couldn't save that change.", { action: 'Try again', onAction() {}, tone: 'error', ms: 40 });
    assert.ok(err.dismiss);
    await wait(5);
    const undo = toasts(app).find(t => /Essay/.test(t.textContent));
    assert.ok(undo.querySelector('button').textContent === 'Undo');
    app.click(undo.querySelector('button'));
    assert.equal(undone, 1);
    await wait(120);
    const left = toasts(app);
    assert.equal(left.length, 1, 'only the error is left');
    assert.equal(left[0].dataset.tone, 'error');
    assert.equal(left[0].getAttribute('role'), 'alert');
    assert.ok(left[0].querySelector('[aria-label="Dismiss"]'), 'errors can be dismissed');
  } finally {
    app.close();
  }
});

/* --- The service worker: an offline cold open ------------------------ */


/** Runs sw.js in a bare context with fake caches, fetch and clients. */
function loadWorker() {
  const scope = 'https://homework.test/';
  const store = new Map();   // cache name -> Map(url -> { body, type })
  const handlers = {};
  const messages = [];
  const net = { online: true, served: [] };
  const key = (r) => (typeof r === 'string' ? r : r.url);
  const cacheApi = (m) => ({
    async match(r) { const hit = m.get(key(r)); return hit ? new Response(hit.body, { status: 200 }) : undefined; },
    async put(r, res) { m.set(key(r), { body: await res.clone().text() }); },
    async keys() { return [...m.keys()].map(url => ({ url })); },
    async delete(r) { return m.delete(key(r)); },
  });
  const ctx = {
    URL, Response, Set, Promise, JSON, console,
    self: null,
    caches: {
      async open(name) { if (!store.has(name)) store.set(name, new Map()); return cacheApi(store.get(name)); },
      async keys() { return [...store.keys()]; },
      async delete(name) { return store.delete(name); },
    },
    async fetch(r) {
      const url = key(r);
      if (!net.online) throw new TypeError('Failed to fetch');
      net.served.push(url);
      const body = url === scope ? net.page : `file ${url}`;
      const res = new Response(body, { status: 200 });
      Object.defineProperty(res, 'type', { value: 'basic' });
      return res;
    },
  };
  ctx.self = {
    location: { origin: 'https://homework.test' },
    registration: { scope, showNotification: async () => {} },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {}, matchAll: async () => [{ postMessage: (m) => messages.push(m) }] },
  };
  const src = readFileSync(fileURLToPath(new URL('../sw.js', import.meta.url)), 'utf8');
  const assets = JSON.parse(/const ASSETS = (\[[^\]]*\]);/.exec(src)[1]);
  const statics = JSON.parse(/const STATIC = (\[[^\]]*\]);/.exec(src)[1]);
  net.page = `<html>${assets.map(a => `<script src="${a}"></script>`).join('')}</html>`;
  vm.runInNewContext(src, ctx);

  async function event(type, init = {}) {
    const waits = [];
    let response = null;
    const e = { ...init, waitUntil: (p) => waits.push(p), respondWith: (p) => { response = p; } };
    handlers[type](e);
    const res = await response;
    await Promise.all(waits);
    return res;
  }
  const get = (path, mode = 'no-cors') =>
    event('fetch', { request: { method: 'GET', url: scope + path, mode } });
  return { scope, assets, statics, net, messages, event, get };
}

test('service worker: an offline cold open comes entirely from the cache, quietly', async () => {
  const sw = loadWorker();
  await sw.event('install');
  await sw.event('activate');

  sw.net.online = false;          // airplane mode, app closed and reopened
  const page = await sw.get('', 'navigate');
  assert.ok(page && page.ok, 'the page opens');
  assert.match(await page.text(), /assets\/app\.js/);
  for (const a of sw.assets) {
    const res = await sw.get(a);
    assert.ok(res && res.ok, `${a} from the cache`);
  }
  for (const f of sw.statics) {
    const res = await sw.get(f);
    assert.ok(res && res.ok, `${f} from the cache`);
  }
  assert.deepEqual(sw.messages, [], 'no "new version" message from the failed refresh');
});
