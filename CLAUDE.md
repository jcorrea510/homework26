# Homework Hub

A static web app (Vercel serves the repo as-is, with no build step there) plus a few Vercel
functions in `api/`. Everything the browser loads is prebuilt into `assets/` and **committed**.

## Where things live

- `index.html`: the page markup, a tiny inline script that sets the theme and phone layout
  before first paint (keep it inline), and the `<link>`/`<script>` tags for `assets/`.
- `src/app/*.js`: the app, as ES modules. `main.js` is the entry: it starts each part in
  order, wires the page's buttons and boots. Each module opens with a comment saying what it owns.
- `src/app/state.js`: shared mutable state, as properties of one object `S` (`S.settings`,
  `S.tasksCache`, `S.userId`, ...). Read and write it as `S.name`; an imported binding can't be
  reassigned. State that one module uses stays private to it, and a value one module owns and
  others only read is exported from its owner as a `let` (ES imports are live).
- Modules only declare things. Anything that must run at startup is an `init...()` function
  that `main.js` calls, in the order the app has always started. Don't add top-level statements
  that call into other modules (import cycles make their order fragile).
- `src/firebase.js` is the only place Firebase is imported from; app modules import
  `'../firebase.js'`. To use another Firebase function, export it there and rebuild.
- `src/styles/*.css`: the app's CSS, pulled into `src/tailwind.css` with `@import` before the
  Tailwind layers. Keep that order: app styles first, Tailwind classes after (they win).
- `sw.js`: opens the app from the device's cache and refreshes the page in the background; the
  new version shows from the next open (a toast offers it right away).

## Build, lint, test

- `npm run assets` rebuilds `assets/`: `app.css` (app styles + Tailwind
  classes found in `index.html` and `src/app/**/*.js`), `app.js` (+ `app.js.map`),
  `firebase.js`, `sortable.js`, `inter.woff2`, and stamps each file's hash (`?v=`) into
  `index.html` and `sw.js`. It also makes the demo page (`assets/app-demo.js` and `demo.html`,
  generated from `index.html`; see `tests/README.md`). **After any change under `src/`, or to
  `index.html`, run it and commit `assets/`, `index.html`, `demo.html` and `sw.js` together.**
  A Tailwind class that isn't in `assets/app.css` silently does nothing.
- `npm run lint`: ESLint. Its `no-undef` catches a name a module uses without importing it.
- `npm test`: `tests/smoke.test.mjs` runs the real app in jsdom against a fake Firebase, and
  `tests/build.test.mjs` checks the committed `assets/` match their stamps. See `tests/README.md`.
- `node_modules` comes from `npm install` (once).
- Don't add a `build` script to package.json: Vercel would run it, and `src/` isn't uploaded (`.vercelignore`), so the deploy fails.

## Behaviour to keep

- On open the app shows the last-known data saved in localStorage (`hh-snapshot-v1`), then
  the live Firestore data replaces it. Nothing is sent to the server until the live data is in.
- Data lives under `artifacts/default-app-id/users/{uid}/...` (`appId` in `config.js`);
  `api/_fire.js` uses the same id.
- The schedule rules live in `shared/schedule.js` (pure module; `api/_schedule.js` re-exports it,
  and the app imports it through `src/app/schedule-engine.js` and `helpers.js`, which pass the
  app's state in). One copy: change it there. `node --test tests/server` checks the server and
  compares the module with the original page engine.
- The push plan is sent when its inputs change (see `syncPushPlan` in `notifications.js`), never
  just because time passed: a resend drops anything due within 30 seconds.
