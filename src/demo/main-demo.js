// Entry point of the demo (demo.html -> assets/app-demo.js): the real app on sample data.
// env.js goes first so the clock, storage, service worker and network stand-ins are in place
// before any app module runs; then the app starts exactly as it does in index.html.
// See tests/README.md, "Demo mode", for the page's options.
import './env.js';
import '../app/main.js';
import { S } from '../app/state.js';
import { demoParams } from './params.js';

const { state } = demoParams();

/** Waits for the sample data to be on screen, then calls fn (gives up after 10 s). */
function whenLoaded(fn) {
  const end = Date.now() + 10000;
  const check = () => {
    if (S.tasksLoaded && S.scheduleLoaded && S.settingsLoaded) fn();
    else if (Date.now() < end) setTimeout(check, 25);
  };
  check();
}

if (state === 'focus') {
  whenLoaded(() => document.getElementById('focus-enter')?.click());
}
if (state === 'offline') {
  // Tell the page's own listeners too, as the browser would when the network drops.
  setTimeout(() => window.dispatchEvent(new Event('offline')), 0);
}
