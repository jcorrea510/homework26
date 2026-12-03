// The demo's Firebase: the same exports as src/firebase.js, backed by an in-memory store
// filled with sample data (seed.js). The demo build (scripts/demo.mjs) bundles this in place
// of src/firebase.js, so demo.html runs the real app code and never loads Firebase, signs in
// to a real account or sends anything to Firestore. A reload starts from the sample again.
//
// Behaves like the real thing where the app can tell: listeners get their first snapshot a
// moment after they subscribe and a new one after each write, before the write's promise
// settles (latency compensation). With ?state=offline, writes still show at once but their
// promises wait until the page is back online (hhDemo.setOnline(true) in the console).
//
// If src/firebase.js gains an export, add it here too: tests/demo.test.mjs checks they match.
import { DEMO_USER, buildSeed } from './seed.js';
import { demoParams } from './params.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v);
const parentOf = (path) => path.split('/').slice(0, -1).join('/');
const idOf = (path) => path.split('/').pop();
const later = (fn, ms = 0) => setTimeout(fn, ms);
const LATENCY = 40;   // ms before a write "reaches the server"

const DELETE = { __demoDeleteField: true };
const isDelete = (v) => v && v.__demoDeleteField === true;

function deepMerge(base, patch) {
  const out = isMap(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (isDelete(v)) delete out[k];
    else out[k] = isMap(v) && isMap(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out;
}
/** set() without merge drops deleteField() markers instead of storing them. */
function stripDeletes(data) {
  if (!isMap(data)) return data;
  const out = {};
  for (const [k, v] of Object.entries(data)) if (!isDelete(v)) out[k] = isMap(v) ? stripDeletes(v) : v;
  return out;
}
/** update() takes "a.b" paths; turn them into nested maps. */
function expandPaths(data) {
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    const keys = k.split('.');
    let at = out;
    keys.slice(0, -1).forEach(p => { at = at[p] = isMap(at[p]) ? at[p] : {}; });
    at[keys[keys.length - 1]] = v;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The store, made on first use (so importing this file does nothing)
 * ------------------------------------------------------------------ */

let store = null;

function getStore() {
  if (store) return store;
  const params = demoParams();
  const seed = buildSeed({ state: params.state, theme: params.theme, now: Date.now() });
  store = {
    docs: new Map(Object.entries(seed.docs).map(([p, d]) => [p, clone(d)])),
    user: seed.user,
    authReady: params.state !== 'loading',   // "loading": the first auth answer never comes
    online: params.state !== 'offline',
    pending: [],                             // writes waiting for the network
    writes: [],                              // every write the app made, for the console and tests
    authListeners: new Set(),
    listeners: new Set(),
    get(path) { return clone(store.docs.get(path)); },
    list(collectionPath) {
      return [...store.docs.entries()].filter(([p]) => parentOf(p) === collectionPath)
        .map(([p, d]) => ({ id: idOf(p), ...clone(d) }));
    },
    setOnline(on) {
      store.online = !!on;
      if (store.online) {
        const waiting = store.pending.splice(0);
        later(() => { waiting.forEach(r => r()); notifyAll(); }, LATENCY);
      }
    },
  };
  globalThis.__hhDemo = Object.assign(globalThis.__hhDemo || {}, { store });
  return store;
}

function currentUser() {
  const s = getStore();
  if (!s.user) return null;
  return {
    uid: s.user.uid, email: s.user.email, displayName: s.user.displayName || null,
    emailVerified: true, isAnonymous: false, providerData: [],
    getIdToken: async () => 'demo-token',
  };
}
function notifyAuth() {
  const s = getStore();
  if (!s.authReady) return;
  s.authListeners.forEach(cb => later(() => s.authListeners.has(cb) && cb(currentUser())));
}

function metadata() {
  const s = getStore();
  return { hasPendingWrites: s.pending.length > 0, fromCache: !s.online, isEqual: (o) => !!o && o.hasPendingWrites === (s.pending.length > 0) };
}
function docSnap(path) {
  const data = getStore().docs.get(path);
  return {
    id: idOf(path), ref: makeDoc(path), metadata: metadata(),
    exists: () => data !== undefined,
    data: () => clone(data),
    get: (field) => field.split('.').reduce((v, k) => (v == null ? undefined : v[k]), clone(data)),
  };
}
function collectionSnap(path, previous) {
  const docs = [...getStore().docs.keys()].filter(p => parentOf(p) === path).sort().map(docSnap);
  const now = new Map(docs.map(d => [d.id, JSON.stringify(d.data())]));
  const changes = [];
  docs.forEach((d, i) => {
    if (!previous || !previous.has(d.id)) changes.push({ type: 'added', doc: d, oldIndex: -1, newIndex: i });
    else if (previous.get(d.id) !== now.get(d.id)) changes.push({ type: 'modified', doc: d, oldIndex: i, newIndex: i });
  });
  if (previous) previous.forEach((_, id) => { if (!now.has(id)) changes.push({ type: 'removed', doc: docSnap(`${path}/${id}`), oldIndex: 0, newIndex: -1 }); });
  return { snap: { docs, size: docs.length, empty: !docs.length, metadata: metadata(), forEach: (fn) => docs.forEach(fn), docChanges: () => changes }, state: now };
}
function deliver(l) {
  if (!l.active) return;
  if (l.ref.type === 'document') { l.next(docSnap(l.ref.path)); return; }
  const { snap, state } = collectionSnap(l.ref.path, l.last);
  l.last = state;
  l.next(snap);
}
function notify(paths) {
  getStore().listeners.forEach(l => {
    const hit = l.ref.type === 'document' ? paths.includes(l.ref.path) : paths.some(p => parentOf(p) === l.ref.path);
    if (hit) later(() => deliver(l));
  });
}
function notifyAll() { getStore().listeners.forEach(l => later(() => deliver(l))); }

function write(ops) {
  const s = getStore();
  for (const op of ops) {
    s.writes.push(clone({ ...op, at: Date.now() }));
    if (op.op === 'delete') s.docs.delete(op.path);
    else if (op.merge) s.docs.set(op.path, deepMerge(s.docs.get(op.path), clone(op.data)));
    else s.docs.set(op.path, stripDeletes(clone(op.data)));
  }
  notify(ops.map(o => o.path));
  if (!s.online) return new Promise(r => s.pending.push(r));
  return new Promise(r => later(r, LATENCY));
}

/* --- firebase/app ------------------------------------------------- */
const appObject = { name: '[DEFAULT]', options: {}, automaticDataCollectionEnabled: false };
export function initializeApp(options) { getStore(); appObject.options = { ...options }; return appObject; }
export function getApp() { return appObject; }

/* --- firebase/auth ------------------------------------------------ */
const authObject = { get currentUser() { return currentUser(); }, app: appObject };
export function getAuth() { getStore(); return authObject; }
export function onAuthStateChanged(auth, cb) {
  const s = getStore();
  const fn = typeof cb === 'function' ? cb : (cb && cb.next ? (u) => cb.next(u) : () => {});
  s.authListeners.add(fn);
  if (s.authReady) later(() => s.authListeners.has(fn) && fn(currentUser()));
  return () => s.authListeners.delete(fn);
}
export async function signOut() { getStore().user = null; notifyAuth(); }
function authError(code) { return Object.assign(new Error(code), { code }); }
async function demoSignIn(email, password, signUp) {
  await new Promise(r => later(r, 250));
  if (!/^[^@\s]+@[^@\s]+$/.test(String(email || '').trim())) throw authError('auth/invalid-email');
  if (!password) throw authError('auth/invalid-credential');
  if (signUp && String(password).length < 6) throw authError('auth/weak-password');
  // Any address works, and always opens the same sample account.
  getStore().user = { ...DEMO_USER, email: String(email).trim() };
  notifyAuth();
  return { user: currentUser() };
}
export function signInWithEmailAndPassword(auth, email, password) { return demoSignIn(email, password, false); }
export function createUserWithEmailAndPassword(auth, email, password) { return demoSignIn(email, password, true); }
export async function sendPasswordResetEmail() { await new Promise(r => later(r, 250)); }

/* --- firebase/firestore ------------------------------------------- */
const dbObject = { type: 'firestore', app: appObject };
export function getFirestore() { getStore(); return dbObject; }
export function initializeFirestore() { getStore(); return dbObject; }
export function persistentLocalCache(settings) { return { kind: 'persistent', ...settings }; }
export function persistentMultipleTabManager() { return { kind: 'multiple-tab' }; }
export function persistentSingleTabManager() { return { kind: 'single-tab' }; }
export function memoryLocalCache() { return { kind: 'memory' }; }
export async function enableNetwork() { getStore().setOnline(true); }
export async function disableNetwork() { getStore().setOnline(false); }
export function waitForPendingWrites() {
  const s = getStore();
  return s.pending.length ? new Promise(r => s.pending.push(r)) : Promise.resolve();
}
export function deleteField() { return DELETE; }

function makeDoc(path) { return { type: 'document', path, id: idOf(path), parent: makeCollection(parentOf(path)) }; }
function makeCollection(path) { return { type: 'collection', path, id: idOf(path) }; }
const join = (parent, segs) => [parent && parent.path, ...segs].filter(Boolean).join('/');
export function doc(parent, ...segs) {
  if (parent && parent.type === 'collection' && !segs.length) segs = [randomId()];
  return makeDoc(join(parent, segs));
}
export function collection(parent, ...segs) { return makeCollection(join(parent, segs)); }
function randomId() {
  try { return crypto.randomUUID().replace(/-/g, '').slice(0, 20); } catch (e) { return String(Math.random()).slice(2, 22); }
}

export function setDoc(ref, data, opts = {}) { return write([{ op: 'set', path: ref.path, data, merge: !!(opts.merge || opts.mergeFields) }]); }
export function updateDoc(ref, data) {
  if (!getStore().docs.has(ref.path)) return Promise.reject(Object.assign(new Error('No document to update'), { code: 'not-found' }));
  return write([{ op: 'set', path: ref.path, data: expandPaths(data), merge: true }]);
}
export async function addDoc(collectionRef, data) {
  const ref = doc(collectionRef);
  await write([{ op: 'set', path: ref.path, data, merge: false }]);
  return ref;
}
export function deleteDoc(ref) { return write([{ op: 'delete', path: ref.path }]); }
export function writeBatch() {
  const ops = [];
  return {
    set(ref, data, opts = {}) { ops.push({ op: 'set', path: ref.path, data, merge: !!(opts.merge || opts.mergeFields) }); return this; },
    update(ref, data) { ops.push({ op: 'set', path: ref.path, data: expandPaths(data), merge: true }); return this; },
    delete(ref) { ops.push({ op: 'delete', path: ref.path }); return this; },
    commit() { return write(ops); },
  };
}
export async function getDoc(ref) { return docSnap(ref.path); }
export async function getDocs(ref) { return collectionSnap(ref.path, null).snap; }

/** onSnapshot(ref, next, error) or onSnapshot(ref, options, next, error) or with an observer. */
export function onSnapshot(ref, ...args) {
  if (args[0] && typeof args[0] === 'object' && typeof args[0].next !== 'function') args.shift();   // options
  const next = typeof args[0] === 'function' ? args[0] : (args[0] && args[0].next ? (s) => args[0].next(s) : () => {});
  const l = { ref, next, active: true, last: null };
  getStore().listeners.add(l);
  later(() => deliver(l));
  return () => { l.active = false; getStore().listeners.delete(l); };
}
