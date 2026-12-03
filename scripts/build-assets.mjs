// Builds everything in assets/ and stamps each file's hash into index.html and sw.js,
// so phones fetch a changed file once and keep the rest cached.
//   npm run assets      (run it after changing Tailwind classes in index.html)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const root = new URL('..', import.meta.url).pathname;
const at = (p) => root + p;
mkdirSync(at('assets'), { recursive: true });

// 1. Styles: only the Tailwind classes index.html uses, prebuilt (no in-browser compiler).
execFileSync(at('node_modules/.bin/tailwindcss'),
  ['-c', at('tailwind.config.cjs'), '-i', at('src/tailwind.css'), '-o', at('assets/app.css'), '--minify'],
  { stdio: 'inherit', cwd: root });

// 2. Firebase in one file.
await build({
  entryPoints: [at('src/firebase.js')], bundle: true, format: 'esm', minify: true,
  target: ['safari15', 'chrome100'], outfile: at('assets/firebase.js'), legalComments: 'none',
});

// 3. Drag-and-drop library and the Inter font, served from the app itself.
copyFileSync(at('node_modules/sortablejs/Sortable.min.js'), at('assets/sortable.js'));
copyFileSync(at('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'), at('assets/inter.woff2'));

// 4. Stamp versions: assets/name.ext?v=hash in index.html, and the same list in sw.js.
const files = ['app.css', 'firebase.js', 'sortable.js', 'inter.woff2'];
const hash = (f) => createHash('sha256').update(readFileSync(at('assets/' + f))).digest('hex').slice(0, 10);
const urls = files.map(f => `assets/${f}?v=${hash(f)}`);

let html = readFileSync(at('index.html'), 'utf8');
files.forEach((f, i) => {
  const re = new RegExp(`assets/${f.replace('.', '\\.')}(\\?v=[0-9a-f]+)?`, 'g');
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
