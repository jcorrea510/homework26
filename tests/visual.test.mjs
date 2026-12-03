// The visual system and page states: first-load placeholders, the signed-out welcome
// card, empty states, popups, the planner's row layout, theme contrast and the built CSS.
//   npm test   (run `npm run assets` first: these read assets/app.css)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bundleApp, startApp } from './helpers/harness.mjs';
import { contrastRatio, readableOn } from '../src/app/contrast.js';
import { PALETTE, SUBJECT_COLORS } from '../src/app/config.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const U = 'artifacts/default-app-id/users/test-user';
const USER = { uid: 'test-user', email: 'student@example.com' };

/** The Wednesday of the week the planner opens on (next week's on a weekend). */
function plannerWednesday() {
  const d = new Date();
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  if (d.getDay() === 6) d.setDate(d.getDate() + 2);
  d.setDate(d.getDate() - d.getDay() + 3);
  return d.toDateString();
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
const has = (app, cls) => app.document.body.classList.contains(cls);
const shown = (app, id) => app.window.getComputedStyle(app.$(id)).display !== 'none';

/* ---------------- page states ---------------- */

test('first open: placeholders until the account check answers, then the welcome card', () =>
  withApp({ seed: {} }, async (app) => {
    assert.ok(has(app, 'booting'), 'nothing saved on this device: body.booting from the pre-paint script');
    assert.ok(app.$('auth-button').classList.contains('skel'), 'the account button starts as a placeholder');
    assert.ok(app.$('auth-button').disabled, 'and can\'t be pressed yet');
    assert.ok(shown(app, 'main-grid'));
    assert.equal(app.window.getComputedStyle(app.$('tonight-list')).display, 'none', 'no list while booting');

    await app.until(() => has(app, 'signed-out'), { what: 'body.signed-out' });
    assert.ok(!has(app, 'booting'));
    assert.ok(!app.$('auth-button').classList.contains('skel'));
    assert.ok(!app.$('auth-button').disabled);
    assert.ok(shown(app, 'welcome'), 'the welcome card shows');
    assert.ok(!shown(app, 'main-grid'), 'Tonight and the schedule are hidden');
    assert.ok(!shown(app, 'planner'), 'the planner is hidden');
    assert.ok(app.$('message-modal').classList.contains('hidden'), 'no popup on open');
    assert.ok(app.$('auth-modal').classList.contains('hidden'));

    // One call to action: Log in opens the sign-in popup.
    app.click(app.$('welcome-login'));
    assert.ok(!app.$('auth-modal').classList.contains('hidden'));
    assert.equal(app.document.activeElement, app.$('auth-email'), 'focus moves into the popup');
  }));

test('a device with saved data skips the placeholders', () =>
  withApp({
    seed: { user: USER, docs: {} },
    storage: { 'hh-snapshot-v1': JSON.stringify({ uid: 'test-user', email: USER.email, tasks: {}, schedule: {}, settings: {}, todos: [] }) },
  }, async (app) => {
    assert.ok(!has(app, 'booting'));
    assert.ok(!app.$('auth-button').classList.contains('skel'));
    await app.until(() => app.$('auth-button').textContent === 'S', { what: 'signed in' });
    assert.ok(!has(app, 'signed-out'));
  }));

test('signed in: placeholders go once the data has loaded, empty states show', () =>
  withApp({ seed: { user: USER, docs: {} }, width: 390 }, async (app) => {
    await app.until(() => !has(app, 'booting'), { what: 'booting to end' });
    assert.ok(!has(app, 'signed-out'));
    assert.ok(shown(app, 'main-grid'));
    assert.ok(!app.$('tonight-empty').classList.contains('hidden'), 'Tonight\'s empty state');
    assert.match(app.$('tonight-empty').textContent, /Nothing on tonight/);
    assert.match(app.$('calendar-grid').textContent, /Nothing due this day yet/, 'the day planner\'s empty state');

    app.click(app.document.querySelector('.drawer-tab[data-tab="upcoming"]'));
    const empty = app.$('upcoming-body').querySelector('.empty');
    assert.ok(empty, 'Upcoming shows an empty state');
    assert.match(empty.textContent, /Nothing waiting/);
  }));

/* ---------------- the planner ---------------- */

test('signed out, the planner\'s add boxes are disabled and never pop a popup', async () => {
  for (const width of [1280, 390]) {
    await withApp({ seed: {}, width }, async (app) => {
      await app.until(() => has(app, 'signed-out'), { what: 'signed out' });
      const grid = app.$('calendar-grid');
      const controls = [...grid.querySelectorAll('.ghost-add-btn, .ghost-add-input, .m-add-ctl')];
      assert.ok(controls.length > 0, `planner add controls exist at ${width}px`);
      for (const el of controls) assert.ok(el.disabled, `${el.className} is disabled at ${width}px`);

      for (const input of grid.querySelectorAll('input')) {
        input.focus();
        app.type(input, 'Essay');
        app.key(input, 'Enter');
      }
      for (const btn of grid.querySelectorAll('.ghost-add-btn')) app.click(btn);
      await app.settle();
      assert.ok(app.$('message-modal').classList.contains('hidden'), 'no message popup');
      assert.ok(app.$('auth-modal').classList.contains('hidden'), 'no sign-in popup');
      assert.equal(app.fake.writes.length, 0, 'nothing written');
    });
  }
});

test('planner rows: done circle first, then the tonight moon, then delete', () =>
  withApp({
    seed: { user: USER, docs: { [`${U}/tasks/c`]: { id: 'c', name: 'Read ch 4', cls: 'English', time: 45, done: false, isTonight: false, date: plannerWednesday(), orderIndex: 3 } } },
  }, async (app) => {
    const row = await app.until(() => app.document.querySelector('#calendar-grid .plan-row[data-id="c"]'), { what: 'the planner row' });
    const buttons = [...row.querySelectorAll('.plan-main > button')].map(b => b.classList[0]);
    assert.deepEqual(buttons, ['plan-done', 'plan-tonight', 'plan-del']);
    for (const b of row.querySelectorAll('button')) {
      assert.ok(b.getAttribute('aria-label'), `${b.className} has a label`);
      assert.ok(b.classList.contains('hit'), `${b.className} has a 44pt hit area`);
    }
    app.click(row.querySelector('.plan-done'));
    await app.until(() => app.fake.get(`${U}/tasks/c`).done === true, { what: 'marked done' });
    assert.equal(app.fake.get(`${U}/tasks/c`).isTonight, false, 'the tap didn\'t land on the moon');
    assert.ok(app.fake.get(`${U}/tasks/c`), 'or on delete');
  }));

/* ---------------- popups ---------------- */

test('Escape closes the popup on top and leaves the menu open', () =>
  withApp({ seed: { user: USER, docs: {} } }, async (app) => {
    await app.until(() => !has(app, 'booting'), { what: 'loaded' });
    app.click(app.$('history-tab'));
    assert.ok(app.$('history-drawer').classList.contains('open'));

    app.click(app.$('auth-button'));   // signed in: "Sign out?" confirm
    const modal = app.$('message-modal');
    assert.ok(!modal.classList.contains('hidden'));
    assert.equal(app.document.activeElement, app.$('modal-cancel-btn'), 'focus starts on Cancel');

    app.key(app.document.activeElement, 'Escape');
    assert.ok(modal.classList.contains('hidden'), 'the popup closed');
    assert.ok(app.$('history-drawer').classList.contains('open'), 'the menu stayed open');
    assert.equal(app.fake.user?.uid, 'test-user', 'Escape didn\'t sign out');

    app.key(app.document.body, 'Escape');
    assert.ok(!app.$('history-drawer').classList.contains('open'), 'a second Escape closes the menu');
  }));

/* ---------------- theme colours ---------------- */

/** { midnight: { '--bg': '#0a0d14', ... }, ... } from src/styles/themes.css */
function themes() {
  const css = readFileSync(root + 'src/styles/themes.css', 'utf8');
  const out = {};
  for (const m of css.matchAll(/body\.theme-(\w+)[^{]*\{([^}]*)\}/g)) {
    const vars = {};
    for (const v of m[2].matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/gi)) vars[v[1]] = v[2];
    out[m[1]] = vars;
  }
  return out;
}

test('every theme meets WCAG AA for the pairs the app draws', () => {
  const all = themes();
  assert.deepEqual(Object.keys(all).sort(), ['daylight', 'forest', 'midnight', 'ocean', 'paper', 'plum']);
  const fails = [];
  const need = (theme, fg, bg, min) => {
    const t = all[theme];
    const r = contrastRatio(t[fg], t[bg]);
    if (r < min) fails.push(`${theme}: ${fg} on ${bg} is ${r.toFixed(2)} (needs ${min})`);
  };
  for (const name of Object.keys(all)) {
    for (const bg of ['--bg', '--panel', '--panel-2']) {
      need(name, '--text', bg, 4.5);
      need(name, '--muted', bg, 4.5);
    }
    for (const bg of ['--panel', '--panel-2']) {
      for (const fg of ['--accent', '--good', '--warn', '--danger']) need(name, fg, bg, 4.5);
      need(name, '--edge', bg, 3);
    }
    need(name, '--on-accent', '--accent-fill', 4.5);
    need(name, '--on-good', '--good', 4.5);
  }
  assert.deepEqual(fails, []);
});

test('course colours are nudged until they read on the row background', () => {
  const all = themes();
  const palette = [...new Set([...PALETTE, ...Object.values(SUBJECT_COLORS)])];
  for (const [name, t] of Object.entries(all)) {
    for (const c of palette) {
      const r = contrastRatio(readableOn(c, t['--panel-2']), t['--panel-2']);
      assert.ok(r >= 4.5, `${name}: ${c} reads at ${r.toFixed(2)}`);
    }
  }
});

/* ---------------- the built CSS ---------------- */

test('every var(--x) in assets/app.css is defined', () => {
  const css = readFileSync(root + 'assets/app.css', 'utf8');
  const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
  // Inline styles written by JS define a few too (grep src/app for them).
  const js = ['src/app/theme.js', 'src/app/drawer.js', 'src/app/schedule-view.js', 'src/app/tonight.js']
    .map(f => { try { return readFileSync(root + f, 'utf8'); } catch { return ''; } }).join('\n');
  for (const m of js.matchAll(/setProperty\(\s*['"](--[\w-]+)/g)) defined.add(m[1]);

  const missing = new Set();
  // var(--x) or var(--x, fallback): only the ones without a fallback must exist.
  for (const m of css.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
    if (m[2]) continue;
    if (m[1].startsWith('--tw-')) continue;   // Tailwind's own, set by its utilities
    if (!defined.has(m[1])) missing.add(m[1]);
  }
  assert.deepEqual([...missing], [], 'variables used but never defined');
});

test('the z-index tokens stack popups over focus mode over the menu', () => {
  const css = readFileSync(root + 'src/styles/tokens.css', 'utf8');
  const z = Object.fromEntries([...css.matchAll(/--z-([\w-]+):\s*(\d+)/g)].map(m => [m[1], Number(m[2])]));
  assert.equal(z.tabbar, 1160);
  assert.equal(z.drawer, 1150);
  assert.equal(z.focus, 1300);
  assert.equal(z.toast, 1350);
  assert.equal(z.modal, 1400);
  assert.ok(z.modal > z.toast && z.toast > z.focus && z.focus > z.tabbar && z.tabbar > z.drawer);
});
