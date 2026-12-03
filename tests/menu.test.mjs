// The menu: the phone tab bar, the sidebar on wide screens, Escape order, and every Settings control.
//   npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { bundleApp, startApp } from './helpers/harness.mjs';

const U = 'artifacts/default-app-id/users/test-user';
const USER = { uid: 'test-user', email: 'student@example.com' };
const PHONE = 393, IPAD = 820, LAPTOP = 1440;

function seed(settings = {}) {
  return {
    user: USER,
    docs: {
      [`${U}/tasks/a`]: { id: 'a', name: 'Lab report', cls: 'Physics', time: 30, done: false, isTonight: true, date: new Date().toDateString(), orderIndex: 1 },
      [`${U}/data/settings`]: { theme: 'midnight', ...settings },
    },
  };
}

let bundle;
before(async () => { bundle = await bundleApp(); });

async function withApp(opts, fn) {
  const app = await startApp({ bundle, ...opts });
  try {
    await app.until(() => app.$('auth-button').textContent === 'S', { what: 'signed in' });
    await app.until(() => app.fake.writes !== undefined && app.window.document.querySelectorAll('#tonight-list > li').length === 1, { what: 'tonight' });
    await app.until(() => !app.document.body.classList.contains('booting'), { what: 'the placeholders gone' });
    await fn(app);
    assert.deepEqual(app.errors.map(e => e.message), [], 'no uncaught errors or console.error');
  } finally {
    app.close();
  }
}

const css = (app, el) => app.window.getComputedStyle(typeof el === 'string' ? app.$(el) : el);
const shown = (app, el) => css(app, el).display !== 'none' && css(app, el).visibility !== 'hidden';
const isOpen = (app) => app.$('history-drawer').classList.contains('open');
const current = (app) => app.document.querySelector('#tabbar [aria-current="page"]')?.dataset.go;
const activePanel = (app) => app.document.querySelector('[data-panel]:not(.panel-off)').dataset.panel;
const tab = (app, go) => app.document.querySelector(`#tabbar [data-go="${go}"]`);
const seg = (app, name) => app.$(`dtab-${name}`);
const settingsDoc = (app) => app.fake.get(`${U}/data/settings`) || {};
const esc = (app) => app.key(app.document.body, 'Escape');

/* ------------------------------------------------------------------ *
 * Phone
 * ------------------------------------------------------------------ */

test('phone: tab bar shows Today, Upcoming, To-do, More and the + button', () => withApp({ seed: seed(), width: PHONE }, async (app) => {
  assert.ok(app.document.body.classList.contains('compact'));
  assert.ok(shown(app, 'tabbar'), 'the tab bar shows on a phone');
  const labels = [...app.document.querySelectorAll('#tabbar .tab-item')].map(b => b.textContent.trim());
  assert.deepEqual(labels, ['Today', 'Upcoming', 'To-do', 'More']);
  assert.ok(shown(app, 'tab-add'));
  assert.equal(app.$('tab-add').getAttribute('aria-label'), 'Add assignment');
  assert.equal(app.$('tabbar').tagName, 'NAV');
  assert.equal(current(app), 'today', 'Today is current on the main page');
  assert.ok(!shown(app, 'topbar-add'), 'the top bar Add is for wide screens');
  assert.equal(app.$('tab-toggle'), null, 'the old expanding menu button is gone');
}));

test('phone: Upcoming and To-do open the sheet; Today closes it', () => withApp({ seed: seed(), width: PHONE }, async (app) => {
  app.click(tab(app, 'upcoming'));
  assert.ok(isOpen(app));
  assert.equal(activePanel(app), 'upcoming');
  assert.equal(current(app), 'upcoming');
  assert.ok(!shown(app, 'drawer-seg'), 'no switcher on Upcoming');
  assert.ok(!shown(app, 'history-close'), 'Today closes the sheet, so no X');

  app.click(tab(app, 'todo'));
  assert.equal(activePanel(app), 'todo');
  assert.equal(current(app), 'todo');

  app.click(tab(app, 'today'));
  assert.ok(!isOpen(app), 'Today returns to the main page');
  assert.equal(current(app), 'today');
  app.click(tab(app, 'today'));   // already there: scrolls to the top, no error
}));

test('phone: More opens History, Music and Settings under a switcher', () => withApp({ seed: seed(), width: PHONE }, async (app) => {
  app.click(tab(app, 'more'));
  assert.ok(isOpen(app));
  assert.equal(activePanel(app), 'settings', 'More starts on Settings');
  assert.equal(current(app), 'more');
  assert.ok(shown(app, 'drawer-seg'));
  const visible = [...app.document.querySelectorAll('#drawer-seg .drawer-tab')].filter(b => css(app, b).display !== 'none').map(b => b.textContent);
  assert.deepEqual(visible, ['History', 'Music', 'Settings']);

  app.click(seg(app, 'history'));
  assert.equal(activePanel(app), 'history');
  assert.equal(seg(app, 'history').getAttribute('aria-selected'), 'true');
  assert.equal(current(app), 'more', 'still on the More tab');
  app.click(seg(app, 'music'));
  assert.equal(activePanel(app), 'music');

  // More remembers where you were.
  app.click(tab(app, 'today'));
  app.click(tab(app, 'more'));
  assert.equal(activePanel(app), 'music');
  assert.equal(app.window.localStorage.getItem('hh-more-tab'), 'music');
}));

test('phone: + opens the Add sheet over the page and hides the tab bar', () => withApp({ seed: seed(), width: PHONE }, async (app) => {
  app.click(app.$('tab-add'));
  assert.ok(isOpen(app));
  assert.equal(app.$('history-drawer').dataset.tab, 'add');
  assert.equal(app.document.activeElement, app.$('cmd-input'), 'the field is focused right away');
  assert.ok(app.document.body.classList.contains('add-open'));
  assert.equal(css(app, 'tabbar').visibility, 'hidden', 'the tab bar steps aside');
  assert.ok(shown(app, 'sheet-cancel') && shown(app, 'sheet-add'), 'Cancel and Add in the header');

  // Add in the header runs the line and closes the sheet.
  app.type(app.$('cmd-input'), 'essay due friday 45min english');
  app.click(app.$('sheet-add'));
  await app.until(() => app.fake.list(`${U}/tasks`).some(t => t.name === 'essay'), { what: 'the new task' });
  assert.ok(!isOpen(app));
  await app.until(() => css(app, 'tabbar').visibility === 'visible', { what: 'the tab bar back' });

  app.click(app.$('tab-add'));
  app.click(app.$('sheet-cancel'));
  assert.ok(!isOpen(app), 'Cancel closes it');
}));

test('phone: the tab bar hides while typing', () => withApp({ seed: seed(), width: PHONE }, async (app) => {
  app.$('custom-task-input').focus();
  assert.ok(app.document.body.classList.contains('kb-open'));
  assert.equal(css(app, 'tabbar').visibility, 'hidden');
  app.$('custom-task-input').blur();
  await app.until(() => !app.document.body.classList.contains('kb-open'), { what: 'keyboard closed' });
}));

test('phone: each tab keeps its scroll position', () => withApp({ seed: seed(), width: PHONE }, async (app) => {
  const list = app.$('drawer-scroll');
  app.click(tab(app, 'more'));
  list.scrollTop = 240;
  app.click(tab(app, 'upcoming'));
  assert.equal(list.scrollTop, 0);
  list.scrollTop = 30;
  app.click(tab(app, 'more'));
  assert.equal(list.scrollTop, 240);
  app.click(tab(app, 'upcoming'));
  assert.equal(list.scrollTop, 30);
}));

/* ------------------------------------------------------------------ *
 * iPad and laptop
 * ------------------------------------------------------------------ */

test('wide: the switcher changes panels; the gear opens Settings', () => withApp({ seed: seed(), width: LAPTOP }, async (app) => {
  assert.ok(!shown(app, 'tabbar'), 'no tab bar on wide screens');
  assert.ok(shown(app, 'topbar-add'));
  app.click(app.$('history-tab'));
  assert.ok(isOpen(app));
  assert.equal(activePanel(app), 'upcoming', 'opens on Upcoming');
  assert.equal(app.$('drawer-seg').getAttribute('role'), 'tablist');
  const visible = [...app.document.querySelectorAll('#drawer-seg .drawer-tab')].filter(b => css(app, b).display !== 'none').map(b => b.textContent);
  assert.deepEqual(visible, ['To-do', 'Upcoming', 'History', 'Music']);

  for (const name of ['todo', 'history', 'music', 'upcoming']) {
    app.click(seg(app, name));
    assert.equal(activePanel(app), name);
    assert.equal(seg(app, name).getAttribute('aria-selected'), 'true');
    assert.equal(app.$('drawer-title').textContent, seg(app, name).textContent);
  }
  // Arrow keys move along it.
  seg(app, 'upcoming').focus();
  app.key(seg(app, 'upcoming'), 'ArrowRight');
  assert.equal(activePanel(app), 'history');

  app.click(app.$('drawer-settings'));
  assert.equal(activePanel(app), 'settings');
  assert.equal(app.$('drawer-settings').getAttribute('aria-pressed'), 'true');
  assert.ok(!app.document.querySelector('#drawer-seg [aria-selected="true"]:not([data-tab="settings"])'), 'no segment selected on Settings');
  app.click(app.$('drawer-settings'));
  assert.equal(activePanel(app), 'history', 'the gear toggles back');

  app.click(app.$('history-close'));
  assert.ok(!isOpen(app));
}));

test('wide: "+ Add" and the N key open Add', () => withApp({ seed: seed(), width: LAPTOP }, async (app) => {
  app.click(app.$('topbar-add'));
  assert.ok(isOpen(app));
  assert.equal(activePanel(app), 'add');
  assert.equal(app.document.activeElement, app.$('cmd-input'));
  esc(app);
  assert.ok(!isOpen(app));

  app.key(app.document.body, 'n');
  assert.equal(activePanel(app), 'add');
  esc(app);
  // Typing an n in a field doesn't.
  app.key(app.$('custom-task-input'), 'n');
  assert.ok(!isOpen(app));
}));

test('wide: pinning needs 1100px and keeps the saved choice on narrower screens', async () => {
  await withApp({ seed: seed(), width: LAPTOP }, async (app) => {
    app.click(app.$('history-tab'));
    assert.equal(app.$('drawer-pin').hidden, false);
    app.click(app.$('drawer-pin'));
    assert.ok(app.document.body.classList.contains('pinned'));
    assert.equal(app.$('drawer-pin').getAttribute('aria-pressed'), 'true');
    await app.until(() => settingsDoc(app).pinned === true, { what: 'pinned saved' });
    esc(app);
    assert.ok(isOpen(app), 'Escape leaves a pinned sidebar alone');
    app.click(app.$('drawer-pin'));
    assert.ok(!app.document.body.classList.contains('pinned'));
    await app.until(() => settingsDoc(app).pinned === false, { what: 'unpinned saved' });
  });
  await withApp({ seed: seed({ pinned: true }), width: IPAD }, async (app) => {
    await app.settle(50);
    assert.ok(!app.document.body.classList.contains('pinned'), 'not pinned on an iPad in portrait');
    assert.equal(app.$('drawer-pin').hidden, true);
    assert.equal(settingsDoc(app).pinned, true, 'the laptop stays pinned');
  });
});

/* ------------------------------------------------------------------ *
 * Layers and Escape
 * ------------------------------------------------------------------ */

test('popups sit above the drawer, tab bar and toasts; Escape closes the top one only', () => withApp({ seed: seed(), width: PHONE }, async (app) => {
  const z = (id) => Number(css(app, id).zIndex);
  assert.ok(z('message-modal') > z('history-drawer'));
  assert.ok(z('message-modal') > z('tabbar'));
  assert.ok(z('message-modal') > z('toast-wrap'));
  assert.ok(z('courses-modal') > z('history-drawer'));
  assert.ok(z('toast-wrap') > z('focus-overlay'), 'toasts show in focus mode');
  assert.ok(z('tabbar') > z('history-drawer'), 'the tab bar floats over the sheet');

  app.click(tab(app, 'more'));
  app.click(app.$('set-signout'));
  assert.ok(!app.$('message-modal').classList.contains('hidden'), 'the confirm popup is up');
  esc(app);
  assert.ok(app.$('message-modal').classList.contains('hidden'), 'Escape closes the popup');
  assert.ok(isOpen(app), 'and leaves the sheet open');
  assert.equal(app.$('auth-button').textContent, 'S', 'as Cancel: still signed in');

  app.click(app.$('locktimer-setting'));
  assert.equal(app.$('sp-locktimer').hidden, false);
  esc(app);
  assert.equal(app.$('sp-locktimer').hidden, true, 'then the sub-page');
  assert.ok(isOpen(app));
  esc(app);
  assert.ok(!isOpen(app), 'then the sheet');
}));

/* ------------------------------------------------------------------ *
 * Settings: every control still exists and still saves
 * ------------------------------------------------------------------ */

test('settings: groups in order, and every control saves', () => withApp({ seed: seed(), width: LAPTOP }, async (app) => {
  app.click(app.$('history-tab'));
  app.click(app.$('drawer-settings'));
  const heads = [...app.document.querySelectorAll('#settings-main .set-head')].map(h => h.textContent);
  assert.deepEqual(heads, ['Appearance', 'Notifications', 'Notify me', 'Schedule', 'Lock Screen', 'Focus mode', 'Week planner', 'App']);
  assert.equal(app.$('set-account-email').textContent, USER.email);
  assert.equal(app.$('courses-count').textContent, '7');

  // Theme: a radio group
  const swatches = [...app.document.querySelectorAll('#theme-grid [role="radio"]')];
  assert.equal(swatches.length, 6);
  assert.equal(app.document.querySelector('#theme-grid [aria-checked="true"]').dataset.theme, 'midnight');
  app.click(app.document.querySelector('[data-theme="paper"]'));
  await app.until(() => settingsDoc(app).theme === 'paper', { what: 'theme saved' });
  assert.ok(app.document.body.classList.contains('theme-paper'));
  assert.equal(app.document.querySelector('#theme-grid [aria-checked="true"]').dataset.theme, 'paper');

  // Default task length
  app.click(app.$('deflen-up'));
  await app.until(() => settingsDoc(app).defaultMinutes > 30, { what: 'longer saved' });
  assert.match(app.$('deflen-value').textContent, /min/);
  app.click(app.$('deflen-down'));
  await app.until(() => settingsDoc(app).defaultMinutes === 30, { what: 'shorter saved' });

  // Every switch
  const switches = { 'set-smart': 'smartDurations', 'set-autoadd': 'autoAdd', 'set-chime': 'chime',
    'set-durations': 'showDurations', 'set-locktimer': 'lockTimer', 'set-focusmusic': 'focusMusic',
    'set-focusworked': 'focusWorked', 'set-focusclock': 'focusClock' };
  for (const [id, key] of Object.entries(switches)) {
    const row = app.$(id);
    assert.equal(row.getAttribute('role'), 'switch', id);
    const before = row.getAttribute('aria-checked') === 'true';
    app.click(row);
    await app.until(() => settingsDoc(app)[key] === !before, { what: `${key} saved` });
    assert.equal(row.getAttribute('aria-checked'), String(!before), `${id} shows its new state`);
    assert.equal(row.querySelector('.switch').classList.contains('on'), !before);
  }
  assert.equal(app.$('toggle-durations').textContent, 'Hide times', 'the planner button follows');
  assert.equal(app.$('locktimer-status').textContent, 'On');

  // Focus mode: what's next
  app.click(app.document.querySelector('[data-focussched="all"]'));
  await app.until(() => settingsDoc(app).focusSchedule === 'all', { what: 'focus schedule saved' });
  assert.equal(app.document.querySelector('[data-focussched="all"]').getAttribute('aria-checked'), 'true');

  // Live Activity sub-page: connect, test, disconnect are all there
  app.click(app.$('live-setting'));
  assert.equal(app.$('sp-live').hidden, false);
  assert.equal(app.$('drawer-title').textContent, 'Live Activity');
  assert.equal(app.$('sheet-back').hidden, false);
  for (const id of ['live-key', 'live-save', 'live-test', 'live-off', 'live-msg', 'live-status-2']) assert.ok(app.$(id), id);
  app.click(app.$('live-save'));
  assert.equal(app.$('live-msg').textContent, 'Paste your PushWard key first.');
  await app.until(() => app.$('live-status').textContent === 'Off', { what: 'Live Activity shows Off' });
  app.click(app.$('sheet-back'));
  assert.equal(app.$('settings-main').hidden, false);
  assert.equal(app.$('drawer-title').textContent, 'Settings');

  // Courses open over the drawer, which stays put
  app.click(app.$('settings-courses'));
  assert.ok(!app.$('courses-modal').classList.contains('hidden'));
  assert.ok(isOpen(app));
  esc(app);
  assert.ok(app.$('courses-modal').classList.contains('hidden'));

  // Install: offered in a browser, with a hint
  assert.equal(app.$('sg-app').hidden, false);
  assert.ok(app.$('install-btn') && app.$('install-hint'));

  // Sign out goes through a confirmation
  app.click(app.$('set-signout'));
  app.click(app.$('modal-close-btn'));
  await app.until(() => app.$('auth-button').textContent === 'Log in', { what: 'signed out' });
}));
