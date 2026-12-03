# Homework Hub

- `index.html` is the app. It uses Tailwind classes, but there is no Tailwind script in the page:
  the CSS is prebuilt into `assets/app.css`. **After adding or changing Tailwind classes in
  `index.html`, run `npm install` (once) and `npm run assets`, and commit `assets/`, `index.html`
  and `sw.js` together.** A class not in `assets/app.css` silently does nothing.
- `npm run assets` also bundles Firebase (`src/firebase.js` → `assets/firebase.js`), copies
  Sortable and the Inter font, and stamps each file's hash (`?v=`) into `index.html` and `sw.js`.
  To use another Firebase function, export it from `src/firebase.js` and rebuild.
- `sw.js` opens the app from the device's cache and refreshes the page in the background; the
  new version shows from the next open (a toast offers it right away).
- On open the app shows the last-known data saved in localStorage (`hh-snapshot-v1`), then
  the live Firestore data replaces it. Nothing is sent to the server until the live data is in.
- The schedule rules live in `shared/schedule.js` (pure module; `api/_schedule.js` re-exports it).
  Until the app imports it, the page keeps its own copy: change both together.
  `node --test tests/server` checks the server and compares the module with the original page engine.
