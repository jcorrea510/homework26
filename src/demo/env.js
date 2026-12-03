// Makes the page safe to run the real app on sample data. Imported by main-demo.js before
// the app, so all of this is in place before any app module runs:
//   - the clock (?now=, ?date=), shifted with a wrapped Date that keeps ticking
//   - localStorage -> an in-memory store (the build rewrites the name; see storage.js)
//   - navigator.serviceWorker -> a stand-in, so the demo never installs or talks to the
//     real app's service worker (the build rewrites the name)
//   - navigator.onLine -> the demo's own flag, for ?state=offline (the build rewrites it)
//   - fetch to the app's own api/ -> canned answers; nothing reaches the server
//   - Notification -> a stand-in that never asks for permission
import { THEMES } from '../app/config.js';
import { demoParams } from './params.js';
import { demoStorage } from './storage.js';

const params = demoParams();

/* --- The clock ------------------------------------------------------ */
if (params.now || params.date) {
  const RealDate = Date;
  const real = new RealDate();
  const target = new RealDate(real.getTime());
  if (params.date) target.setFullYear(params.date.y, params.date.mo, params.date.d);
  if (params.now) target.setHours(params.now.h, params.now.m, 0, 0);
  const offset = target.getTime() - real.getTime();
  // A function rather than a class, so Date() without `new` still works (it returns a string).
  const DemoDate = function Date(...args) {
    if (!new.target) return new RealDate(RealDate.now() + offset).toString();
    return args.length ? new RealDate(...args) : new RealDate(RealDate.now() + offset);
  };
  DemoDate.prototype = RealDate.prototype;
  DemoDate.now = () => RealDate.now() + offset;
  DemoDate.parse = RealDate.parse;
  DemoDate.UTC = RealDate.UTC;
  globalThis.Date = DemoDate;
}

/* --- Storage -------------------------------------------------------- */
const storage = demoStorage();
if (THEMES.some(t => t.id === params.theme)) storage.setItem('hh-theme', params.theme);

/* --- Network state -------------------------------------------------- */
const net = globalThis.__hhDemoNet = { onLine: params.state !== 'offline' };

function setOnline(on) {
  net.onLine = !!on;
  const store = globalThis.__hhDemo && globalThis.__hhDemo.store;
  if (store) store.setOnline(net.onLine);
  window.dispatchEvent(new Event(net.onLine ? 'online' : 'offline'));
}

/* --- Service worker ------------------------------------------------- */
const registration = {
  scope: new URL('./', location.href).href, active: null, installing: null, waiting: null,
  navigationPreload: null,
  pushManager: {
    getSubscription: async () => null,
    subscribe: async () => { throw new Error('Notifications are off in the demo.'); },
    permissionState: async () => 'prompt',
  },
  showNotification: async () => {},
  getNotifications: async () => [],
  update: async () => registration,
  unregister: async () => true,
  addEventListener() {}, removeEventListener() {},
};
globalThis.__hhDemoSW = {
  demo: true,
  registered: [],   // what the app asked to register (never registered for real)
  controller: null,
  ready: Promise.resolve(registration),
  register(url, opts) { this.registered.push(String(url)); return Promise.resolve(registration); },
  getRegistration: async () => registration,
  getRegistrations: async () => [registration],
  startMessages() {},
  addEventListener() {}, removeEventListener() {},
};

/* --- Notifications -------------------------------------------------- */
class DemoNotification {
  static get permission() { return 'default'; }
  static requestPermission(cb) { if (typeof cb === 'function') cb('default'); return Promise.resolve('default'); }
  constructor() { this.close = () => {}; }
}
try { window.Notification = DemoNotification; } catch (e) { /* read-only: then the app's own check stops it */ }

/* --- The app's server (api/) ---------------------------------------- */
function answer(status, body) {
  const text = JSON.stringify(body);
  if (typeof Response === 'function') {
    return new Response(text, { status, headers: { 'Content-Type': 'application/json', 'X-Homework-Hub-Demo': '1' } });
  }
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => JSON.parse(text), text: async () => text, clone() { return this; } };
}
/** Canned answers: nothing is sent, and the app sees a server with nothing connected. */
function demoApi(url, init = {}) {
  const method = String(init.method || 'GET').toUpperCase();
  const name = url.pathname.replace(/^.*\/api\//, '');
  if (name === 'push-key') return answer(200, { publicKey: null });
  if (name === 'live-key') {
    return method === 'GET' ? answer(200, { connected: false })
      : answer(400, { error: "The demo can't connect PushWard. Sample data only." });
  }
  return answer(200, { ok: true, demo: true });
}
const realFetch = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;
globalThis.fetch = async (input, init) => {
  const raw = typeof input === 'string' || input instanceof URL ? String(input) : (input && input.url) || '';
  let url;
  try { url = new URL(raw, location.href); } catch (e) { url = null; }
  if (url && url.origin === location.origin && /\/api\//.test(url.pathname)) return demoApi(url, init || input);
  // Firebase is never bundled into the demo; refuse it outright if anything tries.
  if (url && /(^|\.)(googleapis\.com|firebaseio\.com|firebaseapp\.com)$/.test(url.hostname)) {
    throw new TypeError('The demo never contacts Firebase.');
  }
  if (!realFetch) throw new TypeError('fetch is not available');
  return realFetch(input, init);   // music embeds and the like: reads only
};
if (navigator.sendBeacon) {
  const realBeacon = navigator.sendBeacon.bind(navigator);
  try {
    navigator.sendBeacon = (u, data) => {
      try { if (new URL(u, location.href).origin === location.origin) return true; } catch (e) { /* fall through */ }
      return realBeacon(u, data);
    };
  } catch (e) { /* read-only */ }
}

/* --- Console helpers ------------------------------------------------ */
globalThis.__hhDemo = Object.assign(globalThis.__hhDemo || {}, {
  params,
  storage,
  setOnline,
  reset: () => location.reload(),
});
// The same object under a friendlier name, for poking at the demo from developer tools.
window.hhDemo = globalThis.__hhDemo;
