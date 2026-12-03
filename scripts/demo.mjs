// The demo page (demo.html + assets/app-demo.js): the real app on in-memory sample data,
// for looking at the live site without signing in. Used by build-assets.mjs and by
// tests/demo.test.mjs, so the tests check exactly what the build makes.
//
//   src/demo/main-demo.js, with src/firebase.js -> src/demo/firebase-demo.js -> assets/app-demo.js
//   index.html (already stamped)                                             -> demo.html
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// Names in the app code that would reach the real app's data in this browser, and what the
// demo uses instead. Rewritten at build time, so no app module needs to know about the demo.
export const DEMO_DEFINES = {
  'localStorage': 'globalThis.__hhDemoStorage',
  'window.localStorage': 'globalThis.__hhDemoStorage',
  'self.localStorage': 'globalThis.__hhDemoStorage',
  'navigator.serviceWorker': 'globalThis.__hhDemoSW',
  'window.navigator.serviceWorker': 'globalThis.__hhDemoSW',
  'navigator.onLine': 'globalThis.__hhDemoNet.onLine',
  'window.navigator.onLine': 'globalThis.__hhDemoNet.onLine',
};

/** esbuild options for the demo bundle; the caller adds format and output. */
export function demoBuildOptions() {
  return {
    entryPoints: [root + 'src/demo/main-demo.js'],
    bundle: true,
    target: ['safari15', 'chrome100'],
    legalComments: 'none',
    define: DEMO_DEFINES,
    plugins: [{
      name: 'demo-firebase',
      setup(b) {
        // Every import of src/firebase.js (app modules import '../firebase.js') -> the demo's.
        b.onResolve({ filter: /(^|\/)firebase\.js(\?.*)?$/ }, () => ({ path: root + 'src/demo/firebase-demo.js' }));
      },
    }],
  };
}

const THEME_IDS = ['midnight', 'ocean', 'forest', 'plum', 'daylight', 'paper'];

// Runs first in <head>: the in-memory storage the page and the app share (see
// src/demo/storage.js), with ?theme= in it so the page paints in that theme.
const SETUP = `<script>
  // Demo page: sample data only. Saved settings live in memory, so the real app's theme
  // and data in this browser are never read or changed, and a reload starts fresh.
  (function () {
    var items = {};
    window.__hhDemoStorage = {
      get length() { return Object.keys(items).length; },
      key: function (i) { var k = Object.keys(items)[i]; return k === undefined ? null : k; },
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(items, k) ? items[k] : null; },
      setItem: function (k, v) { items[String(k)] = String(v); },
      removeItem: function (k) { delete items[k]; },
      clear: function () { items = {}; }
    };
    var t = new URLSearchParams(location.search).get('theme');
    if (${JSON.stringify(THEME_IDS)}.indexOf(t) >= 0) window.__hhDemoStorage.setItem('hh-theme', t);
  })();
</script>`;

const BADGE = `<div id="demo-badge" role="note" style="position:fixed;top:calc(env(safe-area-inset-top, 0px) + 4px);left:calc(env(safe-area-inset-left, 0px) + 4px);z-index:2147483000;pointer-events:none;padding:2px 8px;border-radius:999px;font:600 10px/16px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;letter-spacing:.02em;color:#fff;background:rgba(17,24,39,.72);border:1px solid rgba(255,255,255,.18)">Demo — sample data</div>
<script>
  if (new URLSearchParams(location.search).get('badge') === '0') document.getElementById('demo-badge').remove();
</script>`;

function replaceOnce(html, re, to, what) {
  if (!re.test(html)) throw new Error(`demo.html: couldn't find ${what} in index.html`);
  return html.replace(re, to);
}

/**
 * demo.html from the stamped index.html: same markup, the demo bundle instead of the app,
 * not installable or indexed, and a "Demo" badge.
 *   script  the demo bundle's URL, e.g. assets/app-demo.js?v=hash
 */
export function demoPageHtml(indexHtml, { script }) {
  let html = indexHtml;
  html = replaceOnce(html, /<title>([^<]*)<\/title>/, '<title>$1 demo</title>', '<title>');
  const charset = (/<meta charset="[^"]*"\s*\/?>/i.exec(html) || [''])[0];
  html = replaceOnce(html, /<meta charset="[^"]*"\s*\/?>/i,
    () => `${charset}\n<meta name="robots" content="noindex, nofollow">\n<!-- Generated from index.html by npm run assets (scripts/demo.mjs). Don't edit: edit index.html. -->\n${SETUP}`,
    '<meta charset>');
  // Not installable: no manifest, Home Screen icon, launch screens or standalone mode.
  html = html.replace(/^[ \t]*<link rel="(manifest|apple-touch-icon|apple-touch-startup-image)"[^>]*>[ \t]*\r?\n?/gm, '');
  html = html.replace(/^[ \t]*<meta name="(apple-mobile-web-app-capable|mobile-web-app-capable)"[^>]*>[ \t]*\r?\n?/gm, '');
  html = html.replace(/^[ \t]*<!-- iOS launch screens[\s\S]*?-->[ \t]*\r?\n?/m, '');
  // The demo bundle instead of the app and Firebase.
  html = html.replace(/^[ \t]*<link rel="modulepreload" href="assets\/(app|firebase)\.js[^"]*">[ \t]*\r?\n?/gm, '');
  html = replaceOnce(html, /<script type="module" src="assets\/app\.js(\?v=[0-9a-f]+)?"><\/script>/,
    `<script type="module" src="${script}"></script>`, 'the app <script type="module">');
  html = html.replace(/<\/title>/, `</title>\n<link rel="modulepreload" href="${script}">`);
  // The page's own inline scripts use the demo's storage too.
  html = html.replace(/<script>([\s\S]*?)<\/script>/g, (m, code) =>
    `<script>${code.replace(/\b(window\.)?localStorage\b/g, 'window.__hhDemoStorage')}</script>`);
  html = replaceOnce(html, /<\/body>/, `${BADGE}\n</body>`, '</body>');
  if (/assets\/(app|firebase)\.js/.test(html)) throw new Error('demo.html: still refers to the real app bundle');
  return html;
}
