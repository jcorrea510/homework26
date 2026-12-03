// Page states around sign-in: body.booting (first open with nothing saved on this
// device, until the account check answers) and body.signed-out (the welcome card).
// The classes only show and hide things; src/styles/states.css draws them.
import { S } from './state.js';
import { $ } from './dom.js';

const SLOW_MS = 8000;
let slowTimer = null, loadPoll = null;

/** Runs once at startup, from main.js. The inline script in index.html adds `booting`. */
export function initBootState() {
  $('boot-retry').onclick = () => location.reload();
  $('welcome-retry').onclick = () => location.reload();
  if (!document.body.classList.contains('booting')) return;
  slowTimer = setTimeout(() => document.body.classList.add('boot-slow'), SLOW_MS);
}

export function endBoot() {
  clearTimeout(slowTimer);
  clearInterval(loadPoll);
  slowTimer = loadPoll = null;
  document.body.classList.remove('booting', 'boot-slow');
}

/** Signed in: keep the placeholders until the tasks and the schedule have both arrived. */
export function endBootWhenLoaded() {
  clearInterval(loadPoll);
  loadPoll = null;
  if (!document.body.classList.contains('booting')) return;
  const check = () => { if (S.tasksLoaded && S.scheduleLoaded) endBoot(); };
  check();
  if (document.body.classList.contains('booting')) loadPoll = setInterval(check, 60);
}

export function setSignedOut(on) {
  document.body.classList.toggle('signed-out', on);
}

/** Firebase didn't start: the welcome card says so and offers a reload, nothing else. */
export function showNoDatabase() {
  endBoot();
  setSignedOut(true);
  document.body.classList.add('no-database');
  $('welcome-title').textContent = "Can't reach Homework Hub";
  $('welcome-body').textContent = 'Check your connection, then try again.';
  $('welcome-retry').classList.remove('hidden');
}
