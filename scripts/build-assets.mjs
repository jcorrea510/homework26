// Builds everything in assets/ and stamps each file's hash into index.html and sw.js,
// so phones fetch a changed file once and keep the rest cached.
//   npm run assets      (after changing anything in src/, or Tailwind classes in index.html)
//
//   src/tailwind.css + src/styles/*.css    -> assets/app.css     (Tailwind, minified)
//   src/firebase.js                        -> assets/firebase.js (Firebase, its own long-lived file)
//   src/app/main.js and what it imports    -> assets/app.js      (the app, plus app.js.map)
//   sortablejs, @fontsource-variable/inter -> assets/sortable.js, assets/inter.woff2
//   src/demo/main-demo.js + index.html     -> assets/app-demo.js, demo.html (scripts/demo.mjs)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';
import { demoBuildOptions, demoPageHtml } from './demo.mjs';

const root = new URL('..', import.meta.url).pathname;
const at = (p) => root + p;
const hash = (f) => createHash('sha256').update(readFileSync(at('assets/' + f))).digest('hex').slice(0, 10);
const target = ['safari15', 'chrome100'];
mkdirSync(at('assets'), { recursive: true });

// 1. Drag-and-drop library and the Inter font, served from the app itself.
copyFileSync(at('node_modules/sortablejs/Sortable.min.js'), at('assets/sortable.js'));
copyFileSync(at('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'), at('assets/inter.woff2'));

// 2. Styles: the app's CSS plus only the Tailwind classes the page and the app code use.
//    The font's URL is relative to assets/app.css and gets the font's hash.
execFileSync(at('node_modules/.bin/tailwindcss'),
  ['-c', at('tailwind.config.cjs'), '-i', at('src/tailwind.css'), '-o', at('assets/app.css'), '--minify'],
  { stdio: 'inherit', cwd: root });
const css = readFileSync(at('assets/app.css'), 'utf8');
if (!css.includes('url(inter.woff2)')) throw new Error('assets/app.css: the @font-face url(inter.woff2) is missing');
if (css.includes('@import')) throw new Error('assets/app.css: an @import was not inlined');
writeFileSync(at('assets/app.css'), css.replace('url(inter.woff2)', `url(inter.woff2?v=${hash('inter.woff2')})`));

// 3. Firebase in one file. It rarely changes, so it stays cached when the app changes.
await build({
  entryPoints: [at('src/firebase.js')], bundle: true, format: 'esm', minify: true,
  target, outfile: at('assets/firebase.js'), legalComments: 'none',
});

// 4. The app. Its imports of src/firebase.js are left as imports of ./firebase.js?v=hash,
//    which resolves next to assets/app.js.
const firebaseUrl = `./firebase.js?v=${hash('firebase.js')}`;
await build({
  entryPoints: [at('src/app/main.js')], bundle: true, format: 'esm', minify: true,
  target, outfile: at('assets/app.js'), sourcemap: true, legalComments: 'none',
  plugins: [{
    name: 'firebase-external',
    setup(b) {
      b.onResolve({ filter: /^\.\.\/firebase\.js$/ }, () => ({ path: firebaseUrl, external: true }));
    },
  }],
});

// 5. Stamp versions: assets/name.ext?v=hash in index.html, and the same list in sw.js.
//    (sw.js doesn't cache the source map; only developer tools ask for it.)
const files = ['app.css', 'app.js', 'firebase.js', 'sortable.js', 'inter.woff2'];
const urls = files.map(f => `assets/${f}?v=${hash(f)}`);

let html = readFileSync(at('index.html'), 'utf8');
files.forEach((f, i) => {
  const re = new RegExp(`assets/${f.replace('.', '\\.')}(\\?v=[0-9a-f]+)?(?=")`, 'g');
  html = html.replace(re, urls[i]);
});
writeFileSync(at('index.html'), html);

let sw = readFileSync(at('sw.js'), 'utf8');
sw = sw.replace(/const ASSETS = \[[^\]]*\];/, `const ASSETS = ${JSON.stringify(urls)};`);
// sw.js's own STATIC list (icons, manifest) keeps fixed names, so their contents go into VERSION.
const statics = JSON.parse((sw.match(/const STATIC = (\[[^\]]*\]);/) || [])[1] || '[]')
  .map(f => `${f}:${createHash('sha256').update(readFileSync(at(f))).digest('hex').slice(0, 10)}`);
sw = sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${createHash('sha256').update(urls.concat(statics).join()).digest('hex').slice(0, 8)}';`);
writeFileSync(at('sw.js'), sw);
console.log('assets:', urls.join('  '));

// 6. The demo page (scripts/demo.mjs): the app on in-memory sample data, for looking at the
//    live site without signing in. Built last and kept out of sw.js's ASSETS, so the real
//    app's files and its offline copy are exactly what they'd be without it.
await build({ ...demoBuildOptions(), format: 'esm', minify: true, outfile: at('assets/app-demo.js') });
const demoUrl = `assets/app-demo.js?v=${hash('app-demo.js')}`;
writeFileSync(at('demo.html'), demoPageHtml(html, { script: demoUrl }));
console.log('demo:', demoUrl);
