// Checks that the committed build in assets/ hangs together: every ?v= stamp in index.html
// and sw.js matches its file, and assets/app.js imports the same firebase.js the page preloads.
// If this fails, run `npm run assets` and commit assets/, index.html and sw.js together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(root + p, 'utf8');
const hash = (f) => createHash('sha256').update(readFileSync(root + 'assets/' + f)).digest('hex').slice(0, 10);
const stamps = (text) => [...text.matchAll(/assets\/([\w.-]+)\?v=([0-9a-f]+)/g)].map(m => [m[1], m[2]]);

test('index.html stamps match the files in assets/', () => {
  const found = stamps(read('index.html'));
  // The Inter font isn't preloaded (Apple devices use the system font); sw.js still caches it.
  for (const f of ['app.css', 'app.js', 'firebase.js', 'sortable.js']) {
    assert.ok(found.some(([n]) => n === f), `index.html references assets/${f}`);
  }
  for (const [f, v] of found) assert.equal(v, hash(f), `assets/${f} stamp`);
});

test('sw.js caches the same versions', () => {
  const sw = read('sw.js');
  const list = JSON.parse(/const ASSETS = (\[[^\]]*\]);/.exec(sw)[1]);
  const page = new Set(stamps(read('index.html')).map(([f, v]) => `assets/${f}?v=${v}`));
  page.add(`assets/inter.woff2?v=${hash('inter.woff2')}`);
  assert.deepEqual(list.sort(), [...page].sort());
});

test('app.js imports the preloaded firebase.js, and app.css the stamped font', () => {
  const imports = new Set([...read('assets/app.js').matchAll(/from\s*"([^"]+)"/g)].map(m => m[1]));
  assert.deepEqual([...imports], [`./firebase.js?v=${hash('firebase.js')}`]);
  assert.ok(read('assets/app.css').includes(`url(inter.woff2?v=${hash('inter.woff2')})`));
});
