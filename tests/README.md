# Tests

`npm test` runs every `tests/*.test.mjs` with Node's built-in runner (`node --test`).

- `smoke.test.mjs`: the real app, bundled from `src/app/main.js`, running in jsdom with Firebase
  replaced by an in-memory fake. Boots signed out and signed in, renders tonight's list from the
  store, adds a task through the Add box and the quick-task box, checks a task off, starts the
  schedule, uses the phone layout, and signs out. Every test also fails on any uncaught error or
  `console.error` from the page.
- `notify.test.mjs`: Settings › Notifications and the push plan, with web push faked (a
  `setup` hook swaps in `Notification`, `PushManager` and a service worker) and a movable
  `Date.now`: the section renders, a change saves the whole `notify` object, the plan isn't
  re-sent as time passes but is when its inputs change or the app is back online, turning a
  device off sticks across launches, and the in-app fallback follows the settings.
- `menu.test.mjs`: the menu at phone and wide widths: the tab bar (Today, Upcoming, To-do, More,
  +), the Add sheet, the sidebar's switcher and header buttons, pinning (1100px and up), the
  layer order and what Escape closes, and that every Settings control still saves.
- `visual.test.mjs`: page states and the visual system. First open with nothing saved shows
  placeholders (`body.booting`) until the account check answers; signed out shows only the
  welcome card (`body.signed-out`) and the planner's add boxes are disabled and pop no popup;
  empty states render; planner rows put the done circle first; Escape closes a popup without
  closing the menu; every theme in `src/styles/themes.css` meets WCAG AA for the pairs the app
  draws; course colours are nudged to 4.5:1; and every `var(--x)` in the built
  `assets/app.css` is defined somewhere (run `npm run assets` first).
- `build.test.mjs`: the committed build hangs together (stamps in `index.html` and `sw.js`
  match the files in `assets/`, `app.js` imports the `firebase.js` the page preloads). If it
  fails, run `npm run assets` and commit the result.

## The harness: `helpers/harness.mjs`

```js
import { bundleApp, startApp } from './helpers/harness.mjs';

const bundle = await bundleApp();            // once per file: esbuild, Firebase -> the fake
const app = await startApp({
  bundle,
  seed: { user: { uid: 'test-user', email: 'a@b.c' }, docs: { [path]: data } },  // user null/absent = signed out
  width: 390,                                 // optional; 640 or less is the phone layout
  storage: { 'hh-theme': 'paper' },           // optional localStorage before start
  fetch: async (url, init) => null,           // optional answers for api/ calls (null = 404)
  setup: (window) => {},                       // optional: replace a browser stub before the app runs
});
await app.until(() => app.$('tonight-list').children.length === 2, { what: 'tonight' });
app.click(el); app.type(input, 'text'); app.key(input, 'Enter');
app.fake.get(path); app.fake.list(collectionPath);   // what the app wrote
app.errors;                                          // uncaught errors and console.error calls
app.close();                                         // always close: it stops the app's timers
```

- `startApp` loads `index.html`'s markup, inlines `assets/app.css` (so theme variables resolve;
  run `npm run assets` first), runs the inline pre-paint script, `assets/sortable.js` and the
  bundle. `installBrowserStubs` fakes what jsdom lacks: `matchMedia` (driven by `width`),
  `ResizeObserver`, `scrollTo`/`scrollIntoView`, Web Audio, `Notification` (denied),
  `navigator.serviceWorker`, canvas, `URL.createObjectURL` and `fetch` (calls are recorded in
  `window.__fetchCalls`).
- `bundleApp({ entry, contents })` can bundle any entry, or source text, with every import of
  a file named `firebase.js` (with or without `?v=`) pointed at the fake. That also works for
  the old single-file app: extract its `<script type="module">` from git and pass it as
  `contents`.

## The fake Firebase: `stubs/firebase.js`

Same exports as `src/firebase.js` (`initializeApp`, `getAuth`, `onAuthStateChanged`,
`signOut`, `signInWithEmailAndPassword`, `createUserWithEmailAndPassword`, `getFirestore`,
`doc`, `collection`, `setDoc` with `{ merge }`, `deleteDoc`, `writeBatch`, `onSnapshot`),
backed by a `Map` of document path to data. Listeners get their first snapshot a tick after
they subscribe, and a snapshot a tick after each write that touches them; the write's promise
settles after that, like Firestore's latency compensation. Auth state is reported the same way.

From a test, `app.fake` (`window.__firebaseFake`) gives `docs`, `get(path)`, `list(collection)`,
`put(path, data, { merge })` (a change from another device: fires listeners), `signIn(user)`,
`signOut()`, `writes` (every write the app made, in order) and `failWrites = true` (writes
reject; a string such as `'permission-denied'` sets the error code).

Offline: `goOffline()` (navigator.onLine false, an `offline` event, snapshots `fromCache`,
writes applied locally but their promises pending in `fake.pending`) and `goOnline()` (the queue
reaches the "server", promises resolve, an `online` event). `latency = ms` slows online writes'
confirmation. Seed `{ offline: true }` to open offline, plus `emptyCache: true` for a device whose
Firestore cache never held anything. Snapshots carry `metadata` and collections `docChanges()`;
`onSnapshot(ref, { includeMetadataChanges: true }, next)` also gets sync-state-only snapshots.
`fake.firestoreSettings` is what the app passed to `initializeFirestore`. `startApp({ setup })`
runs `setup(window)` before the app starts (e.g. `window.indexedDB = {}`).
- `offline.test.mjs`: the sync pill, writes that never wait for the server, error toasts,
  an offline open (with and without a cache), toast limits, and the service worker's offline
  cold open (sw.js run in a bare context with fake caches). If the app starts using another Firebase function, add it to both `src/firebase.js`
and the fake.

## Demo mode: `/demo.html` and `/dev/frames.html`

For looking at the deployed app without signing in (for example from a remote browser).

**`/demo.html`** is the real app (same markup, same `src/app` code) on a made-up evening of
sample data. `npm run assets` builds it: `scripts/demo.mjs` bundles `src/demo/main-demo.js`
into `assets/app-demo.js` with `src/firebase.js` swapped for `src/demo/firebase-demo.js` (an
in-memory Firestore and Auth filled by `src/demo/seed.js`), and writes `demo.html` from the
stamped `index.html`. In the demo:

- Nothing reaches Firebase (its code isn't in the bundle) or the app's server: `fetch` to
  `api/` gets canned answers (PushWard shows as not connected). Changes work, but only in
  memory; a reload starts from the sample again.
- `localStorage`, `navigator.serviceWorker` and `navigator.onLine` in the app code are
  rewritten at build time to the demo's own stand-ins, so the demo never reads or changes the
  real app's saved theme, last-known data or notification log in the same browser, and never
  installs or talks to the service worker. `sw.js` also leaves `assets/app-demo.js` out of
  its cache, and its `ASSETS` list is the real app's files only.
- It can't be installed (no manifest or Home Screen icons), is marked `noindex` (also by
  `vercel.json`), and shows a small "Demo — sample data" badge in the top-left corner.
- `window.hhDemo` in the console: `store` (the documents and every write), `storage`,
  `setOnline(true | false)` and `reset()`.

Options, as query parameters:

| Parameter | Values |
|---|---|
| `state` | `evening` (default: schedule running, one task done, one in progress), `planning` (list filled in, not started), `break`, `focus` (opens in focus mode), `finished` (everything checked off), `empty` (signed in, nothing added), `signed-out` (any email and password then sign in to the sample), `loading` (waits for data that never comes), `offline` (changes show at once but their writes wait until `hhDemo.setOnline(true)`) |
| `theme` | `midnight`, `ocean`, `forest`, `plum`, `daylight`, `paper` |
| `now` | `HH:MM` to set the clock (default `19:40`, so it looks like an evening wherever the browser is); `real` for the device's clock. It keeps ticking from there. |
| `date` | `YYYY-MM-DD` to set the day too (try a Friday or a weekend for the week planner) |
| `badge` | `0` hides the badge, for clean screenshots |

For example `/demo.html?state=focus&theme=paper&now=21:05&badge=0`.

**`/dev/frames.html`** shows the demo in iframes at iPhone 15 (393×852), iPhone SE
(375×667) and iPad Air 11" portrait (820×1180, scaled down to fit), with pickers for the
theme, state, clock and day; the address keeps the choices. For one clean frame in a narrow
window, `?w=393&h=852&q=<the demo's query, URL-encoded>` (or `?device=iphone15|se|ipad&q=...`)
draws a single frame at exactly that size in the top-left corner with nothing else on the
page; add `&fit=1` to scale it down to the window. Each frame's "Open alone" link goes there.
An iframe has no notch or home indicator, so the safe-area insets are 0 there; check those
on a real iPhone.

`tests/demo.test.mjs` builds the demo bundle the same way, boots it in jsdom in each state,
and checks it renders the sample, makes no network calls, leaves the real app's localStorage
exactly as it was, and that `src/demo/firebase-demo.js` has every export `src/firebase.js`
has. **If you export something new from `src/firebase.js`, add it to `firebase-demo.js` too**
(the build fails otherwise).
