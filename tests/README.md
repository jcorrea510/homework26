# Tests

`npm test` runs every `tests/*.test.mjs` with Node's built-in runner (`node --test`).

- `smoke.test.mjs`: the real app, bundled from `src/app/main.js`, running in jsdom with Firebase
  replaced by an in-memory fake. Boots signed out and signed in, renders tonight's list from the
  store, adds a task through the Add box and the quick-task box, checks a task off, starts the
  schedule, uses the phone layout, and signs out. Every test also fails on any uncaught error or
  `console.error` from the page.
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
reject). If the app starts using another Firebase function, add it to both `src/firebase.js`
and the fake.
