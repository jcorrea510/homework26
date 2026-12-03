// Service worker for Homework Hub.
// 1. Opens the app instantly: the page and its files come from this device's cache,
//    and the page is fetched again in the background for next time.
// 2. Shows the schedule's notifications, including the ones the server pushes while
//    the app is closed.

// Filled in by `npm run assets` (the files in assets/, each with its hash). VERSION is never
// read: it changes whenever an asset does, so the browser sees a new worker and installs it.
// eslint-disable-next-line no-unused-vars
const VERSION = '9819a300';
const ASSETS = ["assets/app.css?v=617771f7a5","assets/app.js?v=eecf1a0df7","assets/firebase.js?v=ad84fd02e0","assets/sortable.js?v=8a9889aecc","assets/inter.woff2?v=3100e775e8"];

// Kept by hand, not by the build: the app icon, favicons and manifest, which have fixed names
// (iOS and installed apps ask for them by name). They are saved again on every install, and
// `npm run assets` folds their contents into VERSION, so a new icon means a new worker.
// Keep this a JSON-style list (double quotes): the build reads it.
const STATIC = ["manifest.webmanifest","favicon.ico","icons/icon.svg","icons/favicon-32.png","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png"];

const SHELL = 'hh-shell';   // the page itself
const FILES = 'hh-files';   // assets/name?v=hash: never change under the same name
const ICONS = 'hh-static';  // STATIC: same name, may change, so refreshed in the background

const scopeUrl = () => self.registration.scope;
const assetUrls = (html) =>
  [...new Set([...html.matchAll(/assets\/[\w.-]+\?v=[0-9a-f]+/g)].map(m => new URL(m[0], scopeUrl()).href))];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const files = await caches.open(FILES);
    await Promise.all(ASSETS.map(a => addOnce(files, new URL(a, scopeUrl()).href)));
    const icons = await caches.open(ICONS);   // nice to have offline, so never holds up the install
    await Promise.all(STATIC.map(f => refreshStatic(icons, new URL(f, scopeUrl()).href)));
    const shell = await caches.open(SHELL);
    if (!(await shell.match(scopeUrl()))) {
      const page = await fetch(scopeUrl(), { cache: 'no-cache' }).catch(() => null);
      if (page && page.ok) await shell.put(scopeUrl(), page);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (![SHELL, FILES, ICONS].includes(k)) await caches.delete(k);
    await prune();
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;       // Firebase, PushWard, music: network as usual
  const base = new URL(scopeUrl()).pathname;
  const path = url.pathname;
  if (path.startsWith(base + 'api/')) return;            // live server answers are never cached

  if (req.mode === 'navigate' && (path === base || path === base + 'index.html')) {
    e.respondWith(openPage(e));
  } else if (path.startsWith(base + 'assets/') && url.search && !path.startsWith(base + 'assets/app-demo')) {
    e.respondWith(cachedFile(req));   // (the demo page's bundle stays out of the app's cache)
  } else if (STATIC.some(f => path === base + f)) {
    e.respondWith(staticFile(e, url.origin + path));
  }
});

/** The page: straight from the cache, then fetched again for the next open. */
async function openPage(e) {
  const shell = await caches.open(SHELL);
  const cached = await shell.match(scopeUrl());
  const fresh = refreshPage(shell);
  if (cached) { e.waitUntil(fresh); return cached; }
  return (await fresh) || fetch(e.request);
}

async function refreshPage(shell) {
  try {
    const res = await fetch(scopeUrl(), { cache: 'no-cache' });
    if (!res.ok) return null;
    const text = await res.clone().text();
    const old = await shell.match(scopeUrl());   // its own copy: the page is reading the other one
    const before = old ? await old.text() : null;
    if (before === text) return res;
    // A new version: get its files first, so the next open is instant and complete.
    const files = await caches.open(FILES);
    const got = await Promise.all(assetUrls(text).map(u => addOnce(files, u)));
    if (got.includes(false)) return res;   // try again next open rather than cache a page missing files
    await shell.put(scopeUrl(), res.clone());
    if (before !== null) {
      await prune();
      (await self.clients.matchAll({ type: 'window' })).forEach(c => c.postMessage({ type: 'update-ready' }));
    }
    return res;
  } catch { return null; }
}

/** Versioned files: from the cache when there, otherwise fetched and kept. */
async function cachedFile(req) {
  const files = await caches.open(FILES);
  const hit = await files.match(req.url);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') files.put(req.url, res.clone()).catch(() => {});
  return res;
}

/** Icons and manifest: from the cache when there (refreshed for next time), else the network. */
async function staticFile(e, url) {
  const icons = await caches.open(ICONS);
  const hit = await icons.match(url);
  const fresh = refreshStatic(icons, url);
  if (hit) { e.waitUntil(fresh); return hit; }
  return (await fresh) || fetch(e.request);
}

async function refreshStatic(cache, url) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return null;
    await cache.put(url, res.clone());
    return res;
  } catch { return null; }
}

async function addOnce(cache, url) {
  if (await cache.match(url)) return true;
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return false;
    await cache.put(url, res);
    return true;
  } catch { return false; }
}

/** Drop files that neither the cached page nor this worker uses any more. */
async function prune() {
  const shell = await caches.open(SHELL);
  const page = await shell.match(scopeUrl());
  const keep = new Set(ASSETS.map(a => new URL(a, scopeUrl()).href));
  if (page) assetUrls(await page.text()).forEach(u => keep.add(u));
  const files = await caches.open(FILES);
  for (const req of await files.keys()) if (!keep.has(req.url)) await files.delete(req);
}

// Notifications sent by the server (api/tick.js) while the app is closed.
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(data.title || 'Homework Hub', {
    body: data.body || '', tag: data.tag, renotify: !!data.tag,
  }));
});

// Tapping a notification brings the app back to the front.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (all.length) return all[0].focus();
    return self.clients.openWindow(self.registration.scope);
  })());
});
