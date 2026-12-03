// The demo's stand-in for localStorage: a Storage-shaped object kept in memory.
//
// The demo build (scripts/demo.mjs) rewrites every `localStorage` in the app code, and in
// demo.html's inline scripts, to `globalThis.__hhDemoStorage`. So the demo never reads or
// changes the real app's saved theme (hh-theme), last-known data (hh-snapshot-v1) or
// notification log (hh-notify-log) in the same browser, and a reload starts fresh.
//
// demo.html makes the same object in an inline script before anything paints; this module
// only makes one when that script didn't run (the tests, or a page without it).

export function createMemoryStorage() {
  const items = new Map();
  return {
    get length() { return items.size; },
    key(i) { return [...items.keys()][i] ?? null; },
    getItem(k) { return items.has(String(k)) ? items.get(String(k)) : null; },
    setItem(k, v) { items.set(String(k), String(v)); },
    removeItem(k) { items.delete(String(k)); },
    clear() { items.clear(); },
  };
}

export function demoStorage() {
  if (!globalThis.__hhDemoStorage) globalThis.__hhDemoStorage = createMemoryStorage();
  return globalThis.__hhDemoStorage;
}
