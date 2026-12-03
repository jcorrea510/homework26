// Runs the real app in jsdom with Firebase replaced by tests/stubs/firebase.js.
// See tests/README.md for how to use it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = fileURLToPath(new URL('../..', import.meta.url));
const at = (p) => root + p;
export const STUB = at('tests/stubs/firebase.js');

/**
 * Bundles an app entry into one classic script, with every import of a file named
 * firebase.js (with or without ?v=) pointed at the fake.
 *   entry      the app's entry module (default src/app/main.js)
 *   contents   source text instead of reading entry (resolveDir is entry's folder)
 */
export async function bundleApp({ entry = at('src/app/main.js'), contents } = {}) {
  const result = await build({
    ...(contents != null
      ? { stdin: { contents, resolveDir: entry.replace(/\/[^/]*$/, ''), sourcefile: entry } }
      : { entryPoints: [entry] }),
    bundle: true, format: 'iife', write: false, target: 'es2022', sourcemap: 'inline', logLevel: 'silent',
    plugins: [{
      name: 'fake-firebase',
      setup(b) { b.onResolve({ filter: /(^|\/)firebase\.js(\?.*)?$/ }, () => ({ path: STUB })); },
    }],
  });
  return result.outputFiles[0].text;
}

/** index.html's markup, without its <script> tags (the harness runs those itself). */
export function pageHtml(file = at('index.html')) {
  return readFileSync(file, 'utf8');
}

/**
 * Starts the app in a fresh jsdom window and returns handles for a test.
 *   bundle   the script from bundleApp()
 *   seed     { user, docs } for the fake Firebase (user null = signed out)
 *   width    viewport width in px; 640 or less gives the phone layout
 *   storage  localStorage entries to set before the app starts
 *   fetch    (url, init) => response-like object, for the app's calls to api/
 *   html     page source (default index.html)
 *   css      put assets/app.css into the page (default true), so getComputedStyle sees
 *            the theme variables the way a browser would; jsdom doesn't fetch <link>s
 *   url      the page's address (default https://homework.test/), e.g. to pass ?query options
 *   setup    (window) => void, run after the browser stubs and before the app starts, to
 *            replace one (say, Notification and push for the notification tests)
 */
export async function startApp({ bundle, seed = {}, width = 1280, storage = {}, fetch, html = pageHtml(), css = true, url = 'https://homework.test/', setup } = {}) {
  const errors = [];
  const logs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e));
  vc.on('error', (...a) => errors.push(new Error('console.error: ' + a.map(String).join(' '))));
  vc.on('warn', (...a) => logs.push(['warn', ...a]));
  vc.on('log', (...a) => logs.push(['log', ...a]));

  // Parse the markup with no scripts in it; the inline pre-paint script runs below.
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  let markup = html.replace(/<script\b[\s\S]*?<\/script>/g, '');
  if (css) {
    const sheet = readFileSync(at('assets/app.css'), 'utf8');
    markup = markup.replace(/<link rel="stylesheet" href="assets\/app\.css[^"]*">/, () => `<style>${sheet}</style>`);
  }
  const dom = new JSDOM(markup, {
    url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc,
  });
  const { window } = dom;
  installBrowserStubs(window, { width, fetch });
  for (const [k, v] of Object.entries(storage)) window.localStorage.setItem(k, v);
  window.__FIREBASE_FAKE_SEED__ = seed;
  if (setup) setup(window);

  const onRejection = (reason) => errors.push(reason instanceof Error ? reason : new Error(String(reason)));
  process.on('unhandledRejection', onRejection);

  window.eval(readFileSync(at('assets/sortable.js'), 'utf8'));
  for (const code of inline) window.eval(code);
  try {
    window.eval(bundle);
  } catch (e) {
    errors.push(e);
  }

  const app = {
    window, document: window.document, errors, logs,
    get fake() { return window.__firebaseFake; },
    $: (id) => window.document.getElementById(id),
    /** Let timers and snapshot callbacks run. */
    settle: (ms = 30) => new Promise(r => setTimeout(r, ms)),
    /** Waits until fn() is truthy (checked every 10 ms), or throws after `timeout` ms. */
    async until(fn, { timeout = 2000, what = 'condition' } = {}) {
      const end = Date.now() + timeout;
      for (;;) {
        const v = fn();
        if (v) return v;
        if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
        await new Promise(r => setTimeout(r, 10));
      }
    },
    click(el) { el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); },
    type(el, text) {
      el.value = text;
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    key(el, key) {
      el.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    },
    close() {
      process.off('unhandledRejection', onRejection);
      window.close();
    },
  };
  return app;
}

/** What jsdom lacks and the app touches, as harmless fakes. */
export function installBrowserStubs(window, { width = 1280, fetch } = {}) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  window.matchMedia = (query) => {
    const max = /max-width:\s*(\d+)px/.exec(query);
    const min = /min-width:\s*(\d+)px/.exec(query);
    const matches = max ? width <= Number(max[1]) : min ? width >= Number(min[1]) : false;
    return { matches, media: query, onchange: null, addListener() {}, removeListener() {},
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } };
  };
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  window.scrollTo = () => {};
  window.Element.prototype.scrollIntoView = function () {};

  // Web Audio: every node accepts any call.
  const node = () => new Proxy(function () {}, {
    get: (t, k) => (k === 'then' ? undefined : k === 'value' ? 0 : node()),
    apply: () => node(),
    set: () => true,
  });
  window.AudioContext = function AudioContext() {
    const ctx = { state: 'running', currentTime: 0, sampleRate: 44100, destination: node(),
      resume: () => Promise.resolve(), suspend: () => Promise.resolve(), close: () => Promise.resolve() };
    return new Proxy(ctx, {
      get: (t, k) => (k in t ? t[k] : typeof k === 'string' && k.startsWith('create') ? () => node() : undefined),
    });
  };

  window.Notification = class { static permission = 'denied'; static requestPermission() { return Promise.resolve('denied'); } };
  const reg = { showNotification() { return Promise.resolve(); }, pushManager: null };
  Object.defineProperty(window.navigator, 'serviceWorker', {
    configurable: true,
    value: { register: () => Promise.resolve(reg), ready: Promise.resolve(reg), addEventListener() {}, controller: null },
  });

  // The install icon is drawn on a canvas, and the manifest is a blob URL.
  window.HTMLCanvasElement.prototype.getContext = function () { return node(); };
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
  window.URL.createObjectURL = () => 'blob:https://homework.test/fake';
  window.URL.revokeObjectURL = () => {};

  // The app's calls to api/ (and Spotify's oEmbed): answered by the test, or a polite 404.
  window.__fetchCalls = [];
  window.fetch = async (url, init) => {
    window.__fetchCalls.push({ url: String(url), init });
    const r = fetch ? await fetch(String(url), init) : null;
    if (r) return r;
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
}
