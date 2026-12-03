// The demo page (demo.html + assets/app-demo.js): the real app on in-memory sample data.
// Builds the demo bundle exactly as npm run assets does (scripts/demo.mjs), boots it in jsdom
// and checks it shows the sample, makes no network calls and leaves the real app's saved
// data in this browser alone.
//   npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { startApp } from './helpers/harness.mjs';
import { demoBuildOptions, demoPageHtml } from '../scripts/demo.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const at = (p) => root + p;
const U = 'artifacts/default-app-id/users/demo-user';
// What the real app keeps in this browser. The demo must never read or change it.
const REAL = { 'hh-theme': 'paper', 'hh-snapshot-v1': '{"uid":"someone","tasks":{}}', 'hh-notify-log': '{"x":1}' };

let bundle, html;
before(async () => {
  const out = await build({ ...demoBuildOptions(), format: 'iife', minify: true, write: false, target: 'es2022', logLevel: 'silent' });
  bundle = out.outputFiles[0].text;
  html = demoPageHtml(readFileSync(at('index.html'), 'utf8'), { script: 'assets/app-demo.js?v=0123456789' });
});

/** Starts demo.html?query, runs fn, and always closes; fails on page errors or network calls. */
async function withDemo(query, fn, { width = 1280 } = {}) {
  const app = await startApp({ bundle, html, width, storage: REAL, url: `https://homework.test/demo.html${query ? '?' + query : ''}` });
  try {
    await fn(app);
    assert.deepEqual(app.errors.map(e => e.message), [], 'no uncaught errors or console.error');
    assert.deepEqual(app.window.__fetchCalls.map(c => c.url), [], 'no request left the page');
    const ls = app.window.localStorage;
    assert.deepEqual(Object.fromEntries(Array.from({ length: ls.length }, (_, i) => [ls.key(i), ls.getItem(ls.key(i))])), REAL,
      "the real app's localStorage is exactly as it was");
  } finally {
    app.close();
  }
}

const rows = (app) => [...app.document.querySelectorAll('#tonight-list > li')];
const demo = (app) => app.window.__hhDemo;

test('demo: opens on a school night of sample data', () => withDemo('', async (app) => {
  await app.until(() => rows(app).length === 6, { what: "six tasks on tonight's list" });
  assert.match(rows(app)[1].textContent, /Projectile motion lab/);
  assert.equal(app.$('auth-button').textContent, 'D', 'signed in as the demo account');
  await app.until(() => /^Done by/.test(app.$('finish-label').textContent), { what: 'the schedule running' });
  assert.equal(app.$('generate-schedule').textContent, 'Restart');
  // The week planner, the to-do list and the clock.
  assert.ok(['Poetry response draft', 'Kinematics problem set', 'Presentation slides', 'Study for the unit 4 test', 'Essay outline']
    .some(n => app.$('calendar-grid').textContent.includes(n)), 'planner shows the week');
  assert.ok([...app.document.querySelectorAll('.todo-text')].some(i => i.value === 'Print the lab rubric'), 'to-dos');
  const now = new app.window.Date();
  assert.equal(now.getHours(), 19, 'the demo clock reads the evening');
  // The demo's own theme, not the one the real app saved.
  assert.ok(app.document.body.classList.contains('theme-midnight'));
  assert.ok(!app.document.body.classList.contains('theme-paper'));
}));

test('demo: changes stay in memory and nothing reaches a server', () => withDemo('', async (app) => {
  await app.until(() => rows(app).length === 6, { what: 'tonight' });
  await app.until(() => /^Done by/.test(app.$('finish-label').textContent), { what: 'the schedule' });
  app.click(app.$('focus-done'));   // check off the task in progress
  await app.until(() => demo(app).store.get(`${U}/tasks/demo-t2`).done === true, { what: 'the task checked off' });
  await app.until(() => demo(app).store.get(`${U}/data/schedule`).completions['demo-t2'], { what: 'its completion' });
  // The app saved its last-known copy and the notification log, but in the demo's storage.
  await app.until(() => demo(app).storage.getItem('hh-snapshot-v1'), { what: 'the snapshot in demo storage', timeout: 3000 });
  assert.equal(JSON.parse(demo(app).storage.getItem('hh-snapshot-v1')).uid, 'demo-user');
  // The service worker was asked for, and got the stand-in.
  assert.deepEqual([...app.window.__hhDemoSW.registered], ['sw.js']);
  // The app's api/ calls get canned answers.
  const r = await app.window.fetch('api/live-key');
  assert.equal((await r.json()).connected, false);
  // Picking a theme in Settings saves it to the demo's storage only.
  app.click(app.document.querySelector('.drawer-tab[data-tab="settings"]'));
  await app.until(() => app.$('theme-grid').children.length, { what: 'the theme picker' });
  app.click(app.$('theme-grid').children[5]);   // Paper
  assert.ok(app.document.body.classList.contains('theme-paper'));
  assert.equal(demo(app).storage.getItem('hh-theme'), 'paper');
  await app.until(() => demo(app).store.get(`${U}/data/settings`).theme === 'paper', { what: 'the setting saved' });
}));

test('demo: phone layout', () => withDemo('theme=daylight', async (app) => {
  await app.until(() => rows(app).length === 6, { what: 'tonight' });
  assert.ok(app.document.body.classList.contains('compact'));
  assert.ok(app.document.body.classList.contains('theme-daylight'));
  assert.equal(demo(app).storage.getItem('hh-theme'), 'daylight');
}, { width: 393 }));

test('demo: ?state=signed-out, then signing in with any address', () => withDemo('state=signed-out', async (app) => {
  await app.until(() => app.$('auth-button').textContent === 'Log in', { what: 'the Log in button' });
  assert.equal(rows(app).length, 0);
  app.click(app.$('auth-button'));
  app.$('auth-email').value = 'someone@example.com';
  app.$('auth-password').value = 'anything';
  app.$('auth-form').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
  await app.until(() => rows(app).length === 6, { what: 'the sample after signing in' });
  assert.equal(app.$('auth-button').textContent, 'S');
}));

test('demo: ?state=empty&theme=ocean', () => withDemo('state=empty&theme=ocean', async (app) => {
  await app.until(() => app.$('auth-button').textContent === 'D', { what: 'signed in' });
  await app.settle(100);
  assert.equal(rows(app).length, 0);
  assert.ok(!app.$('tonight-empty').classList.contains('hidden'), 'the empty message shows');
  assert.ok(app.document.body.classList.contains('theme-ocean'));
}));

test('demo: ?state=planning, break, finished and focus', async () => {
  await withDemo('state=planning', async (app) => {
    await app.until(() => rows(app).length === 6, { what: 'tonight' });
    await app.settle(50);
    assert.equal(app.$('generate-schedule').textContent, 'Start schedule');
  });
  await withDemo('state=break', async (app) => {
    await app.until(() => app.$('break-btn').textContent === 'Back to work', { what: 'the break' });
  });
  await withDemo('state=finished', async (app) => {
    await app.until(() => app.$('finish-label').textContent === 'All finished', { what: 'all finished' });
  });
  await withDemo('state=focus', async (app) => {
    await app.until(() => !app.$('focus-overlay').classList.contains('hidden'), { what: 'focus mode' });
  });
});

test('demo: ?state=offline holds writes until the network is back', () => withDemo('state=offline', async (app) => {
  await app.until(() => rows(app).length === 6 && /^Done by/.test(app.$('finish-label').textContent), { what: 'the schedule' });
  assert.equal(app.window.__hhDemoNet.onLine, false);
  app.click(app.$('focus-done'));
  // The change shows at once, but its write waits, as Firestore's does offline.
  await app.until(() => demo(app).store.get(`${U}/data/schedule`).completions['demo-t2'], { what: 'the change shown at once' });
  assert.ok(demo(app).store.pending.length > 0, 'writes wait for the network');
  demo(app).setOnline(true);
  await app.until(() => demo(app).store.pending.length === 0 && demo(app).store.get(`${U}/tasks/demo-t2`).done === true,
    { what: 'writes to go through' });
}));

test('demo: ?state=loading waits for data that never comes', () => withDemo('state=loading', async (app) => {
  await app.settle(200);
  assert.ok(app.$('auth-button').classList.contains('skel'), 'the account button is a placeholder');
  assert.ok(app.document.body.classList.contains('booting'), 'the page shows placeholders');
  assert.equal(rows(app).length, 0);
}));

test('demo: ?now= and ?date= set the clock and the sample follows it', () => withDemo('now=21:15&date=2026-03-04', async (app) => {
  const now = new app.window.Date();
  assert.equal(`${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${now.getHours()}:${now.getMinutes()}`, '2026-3-4 21:15');
  assert.equal(typeof app.window.Date(), 'string', 'Date() without new still works');
  await app.until(() => rows(app).length === 6, { what: 'tonight' });
  // A Wednesday: tonight's work is due Thursday.
  assert.equal(demo(app).store.get(`${U}/tasks/demo-t1`).date, 'Thu Mar 05 2026');
}));

test("demo: the bundle has no Firebase and doesn't name the real app's storage or worker", () => {
  const code = bundle.replace(/\/\/# sourceMappingURL=.*$/m, '');
  for (const s of ['firestore.googleapis.com', 'identitytoolkit', 'securetoken']) assert.ok(!code.includes(s), `no ${s}`);
  assert.doesNotMatch(code, /\blocalStorage\b/);
  assert.doesNotMatch(code, /navigator\.serviceWorker/);
});

test('demo: firebase-demo.js has every export src/firebase.js has', async () => {
  const real = readFileSync(at('src/firebase.js'), 'utf8');
  const names = [...real.matchAll(/export\s*\{([^}]*)\}/g)].flatMap(m => m[1].split(','))
    .map(s => s.trim().split(/\s+as\s+/).pop()).filter(Boolean);
  assert.ok(names.length >= 10, 'read the export list');
  const mod = await import(at('src/demo/firebase-demo.js'));
  const missing = names.filter(n => typeof mod[n] !== 'function');
  assert.deepEqual(missing, [], 'add these to src/demo/firebase-demo.js');
});

test('demo: demo.html is the app page, not installable or indexed', () => {
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(html, /<script type="module" src="assets\/app-demo\.js\?v=0123456789"><\/script>/);
  assert.doesNotMatch(html, /assets\/(app|firebase)\.js/);
  assert.doesNotMatch(html, /rel="(manifest|apple-touch-icon|apple-touch-startup-image)"/);
  assert.doesNotMatch(html, /apple-mobile-web-app-capable/);
  assert.match(html, /id="demo-badge"[^>]*>Demo — sample data</);
  assert.ok(html.indexOf('<meta charset') < 200, 'charset stays first');
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
  assert.doesNotMatch(inline.replace(/__hhDemoStorage/g, ''), /localStorage/);
  // The same markup as the app page.
  for (const id of ['tonight-list', 'calendar-grid', 'focus-overlay', 'auth-modal']) assert.match(html, new RegExp(`id="${id}"`));
});

test("demo: kept out of the service worker's files, and not indexed", () => {
  const sw = readFileSync(at('sw.js'), 'utf8');
  const assets = JSON.parse(sw.match(/const ASSETS = (\[[^\]]*\]);/)[1]);
  assert.ok(assets.length && assets.every(a => !/demo/.test(a)), 'ASSETS lists only the app');
  assert.match(sw, /assets\/app-demo/, 'the worker leaves the demo bundle to the network');
  const vercel = JSON.parse(readFileSync(at('vercel.json'), 'utf8'));
  for (const source of ['/demo.html', '/dev/(.*)']) {
    const rule = vercel.headers.find(h => h.source === source);
    assert.ok(rule, `headers for ${source}`);
    assert.ok(rule.headers.some(h => h.key === 'X-Robots-Tag' && /noindex/.test(h.value)));
  }
});

/** Whether git tracks the file (null when git can't say, e.g. outside a checkout). */
function tracked(file) {
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', file], { cwd: root, stdio: 'ignore' });
    return true;
  } catch (e) {
    return e.status === 1 ? false : null;
  }
}

test('demo: the committed demo.html matches index.html and assets/app-demo.js', (t) => {
  const committed = tracked('demo.html');
  if (committed === false || !existsSync(at('demo.html'))) {
    t.skip('demo.html not committed yet: run npm run assets, then commit demo.html and assets/app-demo.js');
    return;
  }
  if (committed) assert.equal(tracked('assets/app-demo.js'), true, 'commit assets/app-demo.js along with demo.html');
  const page = readFileSync(at('demo.html'), 'utf8');
  const hash = createHash('sha256').update(readFileSync(at('assets/app-demo.js'))).digest('hex').slice(0, 10);
  const script = `assets/app-demo.js?v=${hash}`;
  assert.ok(page.includes(script), 'demo.html loads the built bundle (run npm run assets)');
  assert.equal(page, demoPageHtml(readFileSync(at('index.html'), 'utf8'), { script }), 'demo.html is up to date with index.html (run npm run assets)');
});

test('dev/frames.html: all devices, and one frame at exact size', async () => {
  const { JSDOM } = await import('jsdom');
  const source = readFileSync(at('dev/frames.html'), 'utf8');
  assert.match(source, /<meta name="robots" content="noindex/);
  const open = (query) => new JSDOM(source, { url: `https://homework.test/dev/frames.html${query}`, runScripts: 'dangerously' });

  let dom = open('?theme=paper&state=focus');
  const frames = [...dom.window.document.querySelectorAll('main iframe')];
  assert.deepEqual(frames.map(f => `${f.width}x${f.height}`), ['393x852', '375x667', '820x1180']);
  assert.ok(frames.every(f => f.src === 'https://homework.test/demo.html?theme=paper&state=focus'));
  assert.equal(dom.window.document.getElementById('state').value, 'focus');
  dom.window.close();

  dom = open('?w=393&h=852&q=state%3Dbreak%26badge%3D0');
  const one = dom.window.document.getElementById('single');
  assert.equal(one.src, 'https://homework.test/demo.html?state=break&badge=0');
  assert.equal(one.style.width, '393px');
  assert.equal(one.style.height, '852px');
  assert.ok(dom.window.document.body.classList.contains('single'));
  assert.equal(dom.window.document.querySelectorAll('iframe').length, 1);
  dom.window.close();
});
