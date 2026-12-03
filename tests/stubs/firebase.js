// A stand-in for src/firebase.js in tests: the same exports, backed by an in-memory store.
// The test harness (tests/helpers/harness.mjs) bundles the app with this file in place of
// Firebase, so the app runs unchanged in jsdom with no network.
//
// Control it from a test through `window.__firebaseFake` (see tests/README.md):
//   fake.docs                  Map of document path -> data (what the "server" holds)
//   fake.get(path)             one document's data, or undefined
//   fake.list(collectionPath)  [{ id, ...data }] for a collection's documents
//   fake.put(path, data)       write as if another device did (fires listeners)
//   fake.signIn(user) / fake.signOut()
//   fake.writes                log of every write the app made: { op, path, data, merge }
//   fake.failWrites = true     make the app's writes reject (to test error paths)
// Seed it before the app starts with window.__FIREBASE_FAKE_SEED__ = { user, docs }.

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
    authListeners: new Set(),
    listeners: new Set(),   // { ref, next }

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
  };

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
      if (hit) setTimeout(() => l.active && l.next(snapshotOf(l.ref)), 0);
    });
    return new Promise(r => setTimeout(r, 1));
  }
  function docSnap(path) {
    const data = fake.docs.get(path);
    return { id: idOf(path), ref: { type: 'document', path, id: idOf(path) }, exists: () => data !== undefined, data: () => clone(data) };
  }
  function snapshotOf(ref) {
    if (ref.type === 'document') return docSnap(ref.path);
    const docs = [...fake.docs.keys()].filter(p => parentOf(p) === ref.path).sort().map(docSnap);
    return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
  }
  function write(ops) {
    if (fake.failWrites) return Promise.reject(Object.assign(new Error('fake write failure'), { code: 'unavailable' }));
    for (const op of ops) {
      fake.writes.push(clone(op));
      if (op.op === 'delete') fake.docs.delete(op.path);
      else fake.docs.set(op.path, op.merge ? deepMerge(fake.docs.get(op.path), clone(op.data)) : clone(op.data));
    }
    return notify(ops.map(o => o.path));
  }
  fake._internal = { currentUser, snapshotOf, write };
  return fake;
}

const parentOf = (path) => path.split('/').slice(0, -1).join('/');
const idOf = (path) => path.split('/').pop();

const fake = globalThis.__firebaseFake = createFake(globalThis.__FIREBASE_FAKE_SEED__);
const { currentUser, snapshotOf, write } = fake._internal;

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
  return {
    set(ref, data, opts = {}) { ops.push({ op: 'set', path: ref.path, data, merge: !!opts.merge }); return this; },
    update(ref, data) { ops.push({ op: 'set', path: ref.path, data, merge: true }); return this; },
    delete(ref) { ops.push({ op: 'delete', path: ref.path }); return this; },
    commit() { return write(ops); },
  };
}
export function onSnapshot(ref, next) {
  const l = { ref, next, active: true };
  fake.listeners.add(l);
  setTimeout(() => l.active && next(snapshotOf(ref)), 0);
  return () => { l.active = false; fake.listeners.delete(l); };
}
