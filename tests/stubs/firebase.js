// A stand-in for src/firebase.js in tests: the same exports, backed by an in-memory store.
// The test harness (tests/helpers/harness.mjs) bundles the app with this file in place of
// Firebase, so the app runs unchanged in jsdom with no network.
//
// Control it from a test through `window.__firebaseFake` (see tests/README.md):
//   fake.docs                  Map of document path -> data (the device's view, pending writes included)
//   fake.get(path)             one document's data, or undefined
//   fake.list(collectionPath)  [{ id, ...data }] for a collection's documents
//   fake.put(path, data)       write as if another device did (fires listeners)
//   fake.signIn(user) / fake.signOut()
//   fake.writes                log of every write the app made: { op, path, data, merge }
//   fake.failWrites = true     make the app's writes reject (or a code, e.g. 'permission-denied')
//   fake.goOffline()           lose the connection: navigator.onLine false + 'offline' event,
//                              snapshots come from the cache, writes stay pending
//   fake.goOnline()            connection back: pending writes reach the server, their
//                              promises resolve, snapshots come from the server again
//   fake.pending               writes waiting for the connection
//   fake.latency = ms          online writes take this long to be confirmed (default: 1 ms)
//   fake.firestoreSettings     what the app passed to initializeFirestore
// Seed it before the app starts with window.__FIREBASE_FAKE_SEED__ = { user, docs, offline,
// emptyCache }: offline starts without a connection; emptyCache (with offline) is a device
// whose Firestore cache never held anything, so offline snapshots only show what the app
// itself writes until the connection comes back.

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v);

function deepMerge(base, patch) {
  const out = isMap(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(patch)) out[k] = isMap(v) && isMap(out[k]) ? deepMerge(out[k], v) : v;
  return out;
}

function createFake(seed = {}) {
  const fake = {
    docs: new Map(Object.entries(seed.docs || {}).map(([p, d]) => [p, clone(d)])),
    user: seed.user || null,
    writes: [],
    failWrites: false,
    latency: 0,
    online: !seed.offline,
    pending: [],            // { ops, resolve }
    firestoreSettings: null,
    authListeners: new Set(),
    listeners: new Set(),   // { ref, next, includeMeta, last }
    cached: null,           // offline with an empty cache: the paths the cache knows

    get(path) { return clone(fake.docs.get(path)); },
    list(collectionPath) {
      return [...fake.docs.entries()]
        .filter(([p]) => parentOf(p) === collectionPath)
        .map(([p, d]) => ({ id: idOf(p), ...clone(d) }));
    },
    put(path, data, { merge = false } = {}) {
      fake.docs.set(path, merge ? deepMerge(fake.docs.get(path), clone(data)) : clone(data));
      notify([path]);
    },
    signIn(user) { fake.user = { uid: 'test-user', email: 'student@example.com', ...user }; notifyAuth(); },
    signOut() { fake.user = null; notifyAuth(); },
    goOffline() {
      if (!fake.online) return;
      fake.online = false;
      globalThis.dispatchEvent?.(new Event('offline'));
      notifyAll();
    },
    goOnline() {
      if (fake.online) return;
      fake.online = true;
      fake.cached = null;
      globalThis.dispatchEvent?.(new Event('online'));
      const done = fake.pending.splice(0);
      notifyAll();
      setTimeout(() => done.forEach(w => w.resolve()), 1);
    },
  };
  if (seed.offline && seed.emptyCache) fake.cached = new Set();

  // The fake decides whether the page is online.
  if (globalThis.navigator) {
    Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, get: () => fake.online });
  }

  function currentUser() {
    if (!fake.user) return null;
    return { ...fake.user, getIdToken: async () => 'fake-id-token' };
  }
  function notifyAuth() {
    fake.authListeners.forEach(cb => setTimeout(() => cb(currentUser()), 0));
  }
  // Snapshots arrive a tick after a write, and the write's promise settles after that,
  // like Firestore's latency compensation.
  function notify(paths) {
    fake.listeners.forEach(l => {
      const hit = l.ref.type === 'document'
        ? paths.includes(l.ref.path)
        : paths.some(p => parentOf(p) === l.ref.path);
      if (hit) setTimeout(() => deliver(l), 0);
    });
    return new Promise(r => setTimeout(r, 1));
  }
  function notifyAll() { fake.listeners.forEach(l => setTimeout(() => deliver(l), 0)); }

  const visible = (path) => !fake.cached || fake.cached.has(path);
  const pendingPaths = () => new Set(fake.pending.flatMap(w => w.ops.map(o => o.path)));

  function docSnap(path, pend) {
    const data = visible(path) ? fake.docs.get(path) : undefined;
    return {
      id: idOf(path), ref: { type: 'document', path, id: idOf(path) },
      exists: () => data !== undefined, data: () => clone(data),
      metadata: { fromCache: !fake.online, hasPendingWrites: pend.has(path) },
    };
  }
  /** The snapshot a listener gets now, with docChanges() since its last one. */
  function snapshotOf(ref, last = new Map()) {
    const pend = pendingPaths();
    const metadata = (paths) => ({ fromCache: !fake.online, hasPendingWrites: paths.some(p => pend.has(p)) });
    if (ref.type === 'document') {
      const snap = docSnap(ref.path, pend);
      const key = snap.exists() ? JSON.stringify(snap.data()) : null;
      return { snap, keys: new Map([[ref.path, key]]), changed: last.get(ref.path) !== key || !last.size };
    }
    const paths = [...fake.docs.keys()].filter(p => parentOf(p) === ref.path && visible(p)).sort();
    const docs = paths.map(p => docSnap(p, pend));
    const keys = new Map(paths.map(p => [p, JSON.stringify(fake.docs.get(p))]));
    const changes = [];
    keys.forEach((k, p) => {
      if (!last.has(p)) changes.push({ type: 'added', doc: docs.find(d => d.ref.path === p) });
      else if (last.get(p) !== k) changes.push({ type: 'modified', doc: docs.find(d => d.ref.path === p) });
    });
    last.forEach((k, p) => {
      if (!keys.has(p)) changes.push({ type: 'removed', doc: { id: idOf(p), ref: { type: 'document', path: p }, exists: () => false, data: () => undefined } });
    });
    const snap = {
      docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn),
      docChanges: () => changes, metadata: metadata(paths),
    };
    return { snap, keys, changed: changes.length > 0 };
  }
  function deliver(l) {
    if (!l.active) return;
    const first = !l.delivered;
    const { snap, keys, changed } = snapshotOf(l.ref, l.last);
    const metaKey = JSON.stringify(snap.metadata);
    // Without includeMetadataChanges, only a change to the data is announced.
    if (!first && !changed && (!l.includeMeta || metaKey === l.metaKey)) return;
    l.delivered = true;
    l.last = keys;
    l.metaKey = metaKey;
    l.next(snap);
  }
  function write(ops) {
    if (fake.failWrites) {
      const code = typeof fake.failWrites === 'string' ? fake.failWrites : 'unavailable';
      return Promise.reject(Object.assign(new Error('fake write failure'), { code }));
    }
    for (const op of ops) {
      fake.writes.push(clone(op));
      if (fake.cached) fake.cached.add(op.path);
      if (op.op === 'delete') fake.docs.delete(op.path);
      else fake.docs.set(op.path, op.merge ? deepMerge(fake.docs.get(op.path), clone(op.data)) : clone(op.data));
    }
    if (fake.online) {
      const shown = notify(ops.map(o => o.path));
      return fake.latency ? shown.then(() => new Promise(r => setTimeout(r, fake.latency))) : shown;
    }
    // Offline: shown at once (from the cache), confirmed once the connection is back.
    return new Promise(resolve => {
      fake.pending.push({ ops: clone(ops), resolve });
      notify(ops.map(o => o.path));
    });
  }
  function waitForPending() {
    if (fake.online && !fake.pending.length) return new Promise(r => setTimeout(r, 1));
    return new Promise(resolve => fake.pending.push({ ops: [], resolve }));
  }
  fake._internal = { currentUser, deliver, write, waitForPending };
  return fake;
}

const parentOf = (path) => path.split('/').slice(0, -1).join('/');
const idOf = (path) => path.split('/').pop();

const fake = globalThis.__firebaseFake = createFake(globalThis.__FIREBASE_FAKE_SEED__);
const { currentUser, deliver, write, waitForPending } = fake._internal;

/* --- firebase/app ------------------------------------------------- */
export function initializeApp(options) { return { name: '[DEFAULT]', options }; }

/* --- firebase/auth ------------------------------------------------ */
const authObject = { get currentUser() { return currentUser(); } };
export function getAuth() { return authObject; }
export function onAuthStateChanged(auth, cb) {
  fake.authListeners.add(cb);
  setTimeout(() => fake.authListeners.has(cb) && cb(currentUser()), 0);
  return () => fake.authListeners.delete(cb);
}
export async function signOut() { fake.signOut(); }
export async function signInWithEmailAndPassword(auth, email) { fake.signIn({ uid: 'uid-' + email, email }); return { user: currentUser() }; }
export async function createUserWithEmailAndPassword(auth, email) { fake.signIn({ uid: 'uid-' + email, email }); return { user: currentUser() }; }

/* --- firebase/firestore ------------------------------------------- */
const db = { type: 'firestore' };
export function getFirestore() { return db; }
export function initializeFirestore(app, settings) { fake.firestoreSettings = settings; return db; }
export function persistentLocalCache(opts = {}) { return { kind: 'persistent', ...opts }; }
export function persistentMultipleTabManager() { return { kind: 'multiple-tab' }; }
export function memoryLocalCache() { return { kind: 'memory' }; }
export function waitForPendingWrites() { return waitForPending(); }
const join = (parent, segs) => [parent && parent.path, ...segs].filter(Boolean).join('/');
export function doc(parent, ...segs) {
  const path = join(parent, segs);
  return { type: 'document', path, id: idOf(path) };
}
export function collection(parent, ...segs) {
  const path = join(parent, segs);
  return { type: 'collection', path, id: idOf(path) };
}
export function setDoc(ref, data, opts = {}) { return write([{ op: 'set', path: ref.path, data, merge: !!opts.merge }]); }
export function deleteDoc(ref) { return write([{ op: 'delete', path: ref.path }]); }
export function writeBatch() {
  const ops = [];
  let committed = false;
  return {
    set(ref, data, opts = {}) { ops.push({ op: 'set', path: ref.path, data, merge: !!opts.merge }); return this; },
    update(ref, data) { ops.push({ op: 'set', path: ref.path, data, merge: true }); return this; },
    delete(ref) { ops.push({ op: 'delete', path: ref.path }); return this; },
    commit() {
      if (committed) throw new Error('A write batch can no longer be used after commit() has been called.');
      committed = true;
      return write(ops);
    },
  };
}
// onSnapshot(ref, next, error) or onSnapshot(ref, { includeMetadataChanges }, next, error)
export function onSnapshot(ref, ...args) {
  const opts = typeof args[0] === 'object' && args[0] !== null && typeof args[0] !== 'function' ? args.shift() : {};
  const next = args[0];
  const l = { ref, next, active: true, includeMeta: !!opts.includeMetadataChanges, last: new Map(), delivered: false };
  fake.listeners.add(l);
  setTimeout(() => deliver(l), 0);
  return () => { l.active = false; fake.listeners.delete(l); };
}
