// Notifications in the app: the Settings section, the plan sent to the server, and the
// in-app fallback. The real app in jsdom (see tests/README.md), with web push faked.
//   npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundleApp, startApp } from './helpers/harness.mjs';

const U = 'artifacts/default-app-id/users/test-user';
const USER = { uid: 'test-user', email: 'student@example.com' };
const MIN = 60000;
const ENDPOINT = 'https://push.test/this-device';

/** Tonight: Math 20 min, then Essay 30 min, the schedule starting `startIn` ms from now. */
function seed({ startIn = 10 * MIN, notify } = {}) {
  const settings = { defaultMinutes: 30 };
  if (notify) settings.notify = notify;
  return {
    user: USER,
    docs: {
      [`${U}/tasks/m`]: { id: 'm', name: 'Math', cls: 'Math', time: 20, done: false, isTonight: true, orderIndex: 1 },
      [`${U}/tasks/e`]: { id: 'e', name: 'Essay', cls: 'English', time: 30, done: false, isTonight: true, orderIndex: 2 },
      [`${U}/data/schedule`]: { startAt: Date.now() + startIn, shiftMs: 0, breakStartedAt: null, completions: {} },
      [`${U}/data/settings`]: settings,
    },
  };
}

/**
 * Web push for jsdom: Notification with a chosen permission, a service worker whose
 * pushManager subscribes, and a record of what it showed. Also a movable clock.
 */
function fakePush({ permission = 'granted', ask = 'granted', ua } = {}) {
  const rec = { shown: [], unsubscribed: 0, subscribed: 0, offset: 0 };
  return {
    rec,
    setup(window) {
      const realNow = window.Date.now.bind(window.Date);
      window.Date.now = () => realNow() + rec.offset;
      if (ua) Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
      if (permission === null) { delete window.Notification; return; }
      window.PushManager = function PushManager() {};
      window.Notification = class {
        static permission = permission;
        static requestPermission() { window.Notification.permission = ask; return Promise.resolve(ask); }
      };
      let sub = null;
      const makeSub = () => ({
        endpoint: ENDPOINT,
        toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'p256', auth: 'auth' } }),
        unsubscribe: async () => { sub = null; rec.unsubscribed++; return true; },
      });
      const reg = {
        showNotification: async (title, opts) => { rec.shown.push({ title, ...opts }); },
        pushManager: {
          getSubscription: async () => sub,
          subscribe: async () => { rec.subscribed++; sub = makeSub(); return sub; },
        },
      };
      Object.defineProperty(window.navigator, 'serviceWorker', {
        configurable: true,
        value: { register: () => Promise.resolve(reg), ready: Promise.resolve(reg), addEventListener() {}, controller: null },
      });
    },
  };
}

const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });

/** The api/ server: push works unless told otherwise. Records each call's parsed body. */
function fakeServer({ key = 'BAAAAAAA', test = { sent: 1, gone: 0, failed: 0 } } = {}) {
  const calls = [];
  return {
    calls,
    of: path => calls.filter(c => c.path === path),
    fetch: async (url, init) => {
      const m = /(?:^|\/)api\/([\w-]+)/.exec(url);
      if (!m) return null;
      const path = m[1];
      calls.push({ path, body: init?.body ? JSON.parse(init.body) : null });
      if (path === 'push-key') return key ? res({ publicKey: key }) : res({ publicKey: null });
      if (path === 'push-subscribe' || path === 'push-unsubscribe') return res({ ok: true });
      if (path === 'push-plan') return res({ ok: true, queued: 1 });
      if (path === 'push-test') return res(test);
      if (path === 'live-key') return res({ connected: false });
      return null;
    },
  };
}

let bundle;
before(async () => { bundle = await bundleApp(); });

async function withApp(opts, fn) {
  const app = await startApp({ bundle, ...opts });
  try {
    await fn(app);
    assert.deepEqual(app.errors.map(e => e.message), [], 'no uncaught errors or console.error');
  } finally {
    app.close();
  }
}

const status = app => app.$('notify-status')?.textContent;
const checked = (app, id) => app.$(id).getAttribute('aria-checked') === 'true';
const savedNotify = app => { const n = app.fake.get(`${U}/data/settings`).notify; return n && JSON.parse(JSON.stringify(n)); };

test('Settings shows the section, and turning push on sends tonight\'s plan once', async () => {
  const push = fakePush(), server = fakeServer();
  await withApp({ seed: seed(), fetch: server.fetch, setup: push.setup }, async (app) => {
    // The section renders into its slot in the Settings panel
    const slot = await app.until(() => app.$('settings-notifications')?.querySelector('#set-notify') && app.$('settings-notifications'), { what: 'the section' });
    assert.ok(slot.closest('[data-panel="settings"]'), 'inside the Settings panel');
    await app.until(() => status(app) === 'On for this device', { what: 'push on' });
    assert.ok(checked(app, 'set-notify'));
    assert.equal(app.$('notify-test').hidden, false);
    assert.equal(server.of('push-subscribe')[0].body.subscription.endpoint, ENDPOINT);

    // Defaults: every type on, 5 and 10 minutes
    for (const id of ['set-n-start', 'set-n-warn', 'set-n-end', 'set-n-endnext', 'set-n-break']) assert.ok(checked(app, id), id);
    assert.equal(app.document.querySelector('#set-n-warn-min [aria-checked="true"]').dataset.value, '5');
    assert.equal(app.document.querySelector('#set-n-break-min [aria-checked="true"]').dataset.value, '10');

    const plan = await app.until(() => server.of('push-plan')[0], { what: 'the plan', timeout: 4000 });
    assert.deepEqual(plan.body.items.map(i => [i.kind, i.title]), [
      ['start', 'Time to start'],
      ['warn', '5 minutes left'], ['end', "Time's up"],
      ['warn', '5 minutes left'], ['end', "Time's up"],
    ]);
    assert.match(plan.body.items[2].body, /Next up: Essay\./);
    assert.equal('live' in plan.body, false, 'no Lock Screen card without PushWard');
  });
});

test('the plan is not re-sent as time passes, only when what it depends on changes', async () => {
  const push = fakePush(), server = fakeServer();
  await withApp({ seed: seed(), fetch: server.fetch, setup: push.setup }, async (app) => {
    await app.until(() => server.of('push-plan').length === 1, { what: 'the first plan', timeout: 4000 });
    // 9 min 45 s later "Time to start" is 15 s away. Recomputing now would leave it out, and
    // sending that list would cancel it on the server. Nothing changed, so nothing is sent.
    push.rec.offset = 9 * MIN + 45000;
    await app.settle(3200);
    push.rec.offset = 25 * MIN;
    await app.settle(1200);
    assert.equal(server.of('push-plan').length, 1, 'no new plan while only the clock moves');

    // Another device makes Math longer: a new plan, with the new times
    app.fake.put(`${U}/tasks/m`, { time: 25 }, { merge: true });
    const second = await app.until(() => server.of('push-plan')[1], { what: 'a new plan', timeout: 4000 });
    const ends = second.body.items.filter(i => i.kind === 'end').map(i => i.body);
    assert.deepEqual(ends.length, 2);
    await app.settle(2500);
    assert.equal(server.of('push-plan').length, 2, 'one change, one plan');
  });
});

test('changing a notification setting saves the whole object and resends the plan', async () => {
  const push = fakePush(), server = fakeServer();
  await withApp({ seed: seed({ notify: { warnMinutes: 3 } }), fetch: server.fetch, setup: push.setup }, async (app) => {
    await app.until(() => server.of('push-plan').length === 1, { what: 'the first plan', timeout: 4000 });
    assert.equal(app.document.querySelector('#set-n-warn-min [aria-checked="true"]').dataset.value, '3');

    app.click(app.$('set-n-warn'));
    await app.until(() => savedNotify(app)?.warn === false, { what: 'warn off in the store' });
    assert.deepEqual(savedNotify(app), {
      start: true, warn: false, warnMinutes: 3, end: true, nextUp: true, breakEnd: true, breakMinutes: 10,
    });
    assert.ok(!checked(app, 'set-n-warn'));
    assert.ok(app.$('row-set-n-warn-min').classList.contains('is-off'), 'the lead time dims');
    assert.ok(app.document.querySelector('#set-n-warn-min button').disabled);
    const plan = await app.until(() => server.of('push-plan')[1], { what: 'the plan without warnings', timeout: 4000 });
    assert.deepEqual(plan.body.items.map(i => i.kind), ['start', 'end', 'end']);

    // Back on, with a 10-minute lead
    app.click(app.$('set-n-warn'));
    await app.until(() => savedNotify(app)?.warn === true, { what: 'warn on' });
    app.click(app.document.querySelector('#set-n-warn-min [data-value="10"]'));
    await app.until(() => savedNotify(app)?.warnMinutes === 10, { what: '10 minutes saved' });
    const third = await app.until(() => server.of('push-plan').at(-1).body.items.some(i => i.title === '10 minutes left') && server.of('push-plan').at(-1),
      { what: 'a plan with 10-minute warnings', timeout: 4000 });
    assert.equal(third.body.items.filter(i => i.kind === 'warn').length, 2);

    // Time's up off also turns off (and dims) "Say what's next"
    app.click(app.$('set-n-end'));
    await app.until(() => savedNotify(app)?.end === false, { what: 'end off' });
    assert.ok(app.$('set-n-endnext').disabled);
    assert.ok(!checked(app, 'set-n-endnext'));
  });
});

test('a change from another device repaints the section', async () => {
  const push = fakePush(), server = fakeServer();
  await withApp({ seed: seed(), fetch: server.fetch, setup: push.setup }, async (app) => {
    await app.until(() => status(app) === 'On for this device', { what: 'push on' });
    app.fake.put(`${U}/data/settings`, { notify: { breakEnd: false, breakMinutes: 20 } }, { merge: true });
    await app.until(() => !checked(app, 'set-n-break'), { what: 'break reminder off', timeout: 3000 });
    assert.equal(app.document.querySelector('#set-n-break-min [aria-checked="true"]').dataset.value, '20');
  });
});

test('test notification, then turning this device off sticks across launches', async () => {
  const push = fakePush(), server = fakeServer();
  const storage = {};
  await withApp({ seed: seed(), fetch: server.fetch, setup: push.setup }, async (app) => {
    await app.until(() => status(app) === 'On for this device', { what: 'push on' });
    app.click(app.$('notify-test'));
    await app.until(() => app.$('notify-test-msg').textContent === 'Sent', { what: 'Sent' });
    assert.deepEqual(server.of('push-test')[0].body, { endpoint: ENDPOINT });

    app.click(app.$('set-notify'));
    await app.until(() => server.of('push-unsubscribe').length === 1, { what: 'the server told' });
    assert.deepEqual(server.of('push-unsubscribe')[0].body, { endpoint: ENDPOINT });
    assert.equal(push.rec.unsubscribed, 1);
    assert.equal(status(app), 'Off on this device');
    assert.ok(!checked(app, 'set-notify'));
    assert.equal(app.$('notify-test').hidden, true);
    storage['hh-notify-device-off'] = app.window.localStorage.getItem('hh-notify-device-off');
  });
  assert.equal(storage['hh-notify-device-off'], '1');

  // Next launch: permission is still granted, but the app doesn't subscribe again on its own
  const push2 = fakePush(), server2 = fakeServer();
  await withApp({ seed: seed(), fetch: server2.fetch, setup: push2.setup, storage }, async (app) => {
    await app.until(() => status(app) === 'Off on this device', { what: 'off' });
    await app.settle(300);
    assert.equal(server2.of('push-subscribe').length, 0);
    assert.equal(push2.rec.subscribed, 0);
    // Turning it back on from Settings does
    app.click(app.$('set-notify'));
    await app.until(() => status(app) === 'On for this device', { what: 'on again' });
    assert.equal(app.window.localStorage.getItem('hh-notify-device-off'), null);
  });
});

test('first time: the switch asks, and a "no" shows how to unblock', async () => {
  const push = fakePush({ permission: 'default', ask: 'denied' }), server = fakeServer();
  await withApp({ seed: seed(), fetch: server.fetch, setup: push.setup }, async (app) => {
    await app.until(() => status(app) === 'Off on this device', { what: 'off' });
    app.click(app.$('set-notify'));
    await app.until(() => /^Blocked/.test(status(app)), { what: 'blocked' });
    assert.equal(app.$('set-notify').getAttribute('aria-disabled'), 'true');
    assert.match(app.$('notify-foot').textContent, /browser's settings/);
  });
});

test('iPhone in Safari: explains the Home Screen app', async () => {
  const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  const push = fakePush({ permission: null, ua }), server = fakeServer();
  await withApp({ seed: seed(), fetch: server.fetch, setup: push.setup }, async (app) => {
    await app.until(() => status(app) === 'Needs the Home Screen app', { what: 'needs install' });
    assert.equal(app.$('set-notify').getAttribute('aria-disabled'), 'true');
    assert.match(app.$('notify-foot').textContent, /Add to Home Screen/);
    app.click(app.$('set-notify'));             // does nothing
    await app.settle(50);
    assert.equal(status(app), 'Needs the Home Screen app');
  });
});

test('without the server, the app notifies by itself and follows the settings', async () => {
  // Math started a minute ago: 5 minutes left at +14 min, time's up at +19
  const push = fakePush(), server = fakeServer({ key: null });
  const notify = { start: true, warn: true, warnMinutes: 5, end: false };
  await withApp({ seed: seed({ startIn: -MIN, notify }), fetch: server.fetch, setup: push.setup }, async (app) => {
    await app.until(() => status(app) === "Can't reach the server. Tap to try again", { what: 'server unavailable' });
    await app.settle(1200);                     // the in-app plan is made
    assert.deepEqual(push.rec.shown, []);
    push.rec.offset = 14 * MIN + 2000;
    await app.until(() => push.rec.shown.length === 1, { what: 'the warning', timeout: 3000 });
    assert.equal(push.rec.shown[0].title, '5 minutes left');
    assert.match(push.rec.shown[0].body, /^Wrap up Math/);
    // Time's up is off: nothing at the end of Math
    push.rec.offset = 19 * MIN + 2000;
    await app.settle(2200);
    assert.deepEqual(push.rec.shown.map(n => n.title), ['5 minutes left']);
    assert.equal(server.of('push-plan').length, 0);
  });
});

test('a plan that failed to send goes out again when the app is back online', async () => {
  const push = fakePush(), server = fakeServer();
  let offline = true;
  const fetch = async (url, init) => {
    if (offline && url.includes('push-plan')) throw new TypeError('Failed to fetch');
    return server.fetch(url, init);
  };
  await withApp({ seed: seed(), fetch, setup: push.setup }, async (app) => {
    await app.until(() => status(app) === 'On for this device', { what: 'push on' });
    await app.until(() => app.logs.some(l => /Couldn't update scheduled notifications/.test(l.join(' '))), { what: 'the failed send', timeout: 4000 });
    assert.equal(server.of('push-plan').length, 0);
    app.window.dispatchEvent(new app.window.Event('offline'));
    offline = false;
    app.window.dispatchEvent(new app.window.Event('online'));
    await app.until(() => server.of('push-plan').length === 1, { what: 'the plan resent', timeout: 4000 });
    // Offline and back again with nothing pending: nothing more to send
    app.window.dispatchEvent(new app.window.Event('offline'));
    app.window.dispatchEvent(new app.window.Event('online'));
    await app.settle(2500);
    assert.equal(server.of('push-plan').length, 1);
  });
});
