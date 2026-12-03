// The connection and sync indicator: a small pill that says "Offline — changes will sync"
// while the device has no connection, "Syncing…" when saves are slow to reach the server,
// and "Synced" for a moment once they have. Nothing shows while online and caught up.
// It also tells other modules when the connection comes back (onBackOnline / 'hh-online').
//
// db.js's trackWrite() reports every Firestore write here (writeStarted/writeSettled).
// Write errors are not the pill's job: they are error toasts (db.js).
import { S } from './state.js';
import { $ } from './dom.js';

const OFFLINE_GRACE_MS = 1000;   // a network blip (Wi-Fi to cellular) shows nothing
const SYNC_DELAY_MS = 1200;      // saves that land quickly never show "Syncing…"
const SYNCED_MS = 1500;          // how long "Synced" stays up
const HIDE_MS = 200;             // matches the fade in sync.css

let netOnline = true;
let offlineAt = 0;               // when the connection last dropped
let onlineAt = 0;                // when it last came back
let pending = 0;                 // writes the server hasn't confirmed yet
let pendingSince = 0;            // when pending last went from 0 to 1
let persistent = true;           // queued writes survive closing the app (db.js says)
let shown = null;                // state on screen: null | 'offline' | 'syncing' | 'synced'
let wasDegraded = false;         // showed Offline or Syncing since the last "Synced"
let timer = null, hideTimer = null;
let nodes = [];
const onlineFns = new Set();

const ICONS = {
  // cloud with a slash
  offline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M5.78 5.78A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.31-.2"/><path d="M21.53 16.05A4.5 4.5 0 0 0 17.5 10h-1.79A7 7 0 0 0 9.36 5.22"/></svg>',
  // a ring with a gap, spun by CSS
  syncing: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.22-8.56"/></svg>',
  synced: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
};
const TEXT = {
  offline: () => persistent ? 'Offline — changes will sync' : 'Offline — keep the app open to sync',
  syncing: () => 'Syncing…',
  synced: () => 'Synced',
};

/* --- What other modules use ---------------------------------------- */

/** db.js: a write was sent. */
export function writeStarted() {
  if (pending++ === 0) pendingSince = Date.now();
  paint();
}
/** db.js: a write was confirmed by the server, or failed. */
export function writeSettled() {
  pending = Math.max(0, pending - 1);
  paint();
}
/** db.js: whether Firestore keeps data and queued writes on the device. */
export function setPersistence(on) {
  persistent = !!on;
  if (shown === 'offline') render('offline');
}
/** Whether the device thinks it has a connection. */
export function isOnline() { return netOnline; }
/** Writes sent but not yet confirmed by the server. */
export function pendingWriteCount() { return pending; }

/**
 * Runs fn() each time the connection comes back after being lost (also fired as the
 * window event 'hh-online'). Returns a function that stops it.
 */
export function onBackOnline(fn) {
  onlineFns.add(fn);
  return () => onlineFns.delete(fn);
}

/** Repaint, e.g. after signing in or out (the pill only shows while signed in). */
export function refreshSyncStatus() { paint(); }

/* --- The pill ------------------------------------------------------ */

function makePill(id) {
  const el = document.createElement('div');
  el.id = id;
  el.className = 'sync-pill';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  return el;
}

function render(state) {
  if (state === shown) return;
  shown = state;
  clearTimeout(hideTimer);
  nodes.forEach(el => {
    if (!state) {
      el.classList.remove('show');
      return;
    }
    el.dataset.state = state;
    el.innerHTML = `${ICONS[state]}<span>${TEXT[state]()}</span>`;
    if (el.hidden) {
      el.hidden = false;
      requestAnimationFrame(() => requestAnimationFrame(() => { if (shown) el.classList.add('show'); }));
    } else {
      el.classList.add('show');
    }
  });
  if (!state) {
    hideTimer = setTimeout(() => nodes.forEach(el => {
      el.hidden = true;
      el.textContent = '';
      delete el.dataset.state;
    }), HIDE_MS);
  }
}

function paint() {
  clearTimeout(timer);
  timer = null;
  if (!S.userId || !nodes.length) {
    wasDegraded = false;
    return render(null);
  }
  const now = Date.now();
  if (!netOnline) {
    const wait = offlineAt + OFFLINE_GRACE_MS - now;
    if (shown !== 'offline' && wait > 0) { timer = setTimeout(paint, wait); return; }
    wasDegraded = true;
    return render('offline');
  }
  if (pending > 0) {
    if (shown === 'syncing') return;
    // Count from when the saves started or the connection came back, whichever is later.
    // Until then, whatever is showing stays (so Offline doesn't blink off and on again).
    const wait = Math.max(pendingSince, onlineAt) + SYNC_DELAY_MS - now;
    if (wait > 0) { timer = setTimeout(paint, wait); return; }
    wasDegraded = true;
    return render('syncing');
  }
  if (wasDegraded) {
    wasDegraded = false;
    render('synced');
    timer = setTimeout(() => render(null), SYNCED_MS);
    return;
  }
  render(null);
}

function goOnline() {
  if (netOnline) return;
  netOnline = true;
  onlineAt = Date.now();
  paint();
  onlineFns.forEach(fn => {
    try { fn(); } catch (e) { console.warn('Back-online handler failed:', e); }
  });
  window.dispatchEvent(new Event('hh-online'));
}

function goOffline() {
  if (!netOnline) return;
  netOnline = false;
  offlineAt = Date.now();
  paint();
}

/** Runs once at startup, from main.js. */
export function initSyncStatus() {
  const top = makePill('sync-pill');            // wide screens: leading edge of the top bar
  const dock = makePill('sync-pill-dock');      // phone and focus mode: under the toasts
  const bar = document.querySelector('#topbar .topbar-inner');
  if (bar) bar.insertBefore(top, bar.firstChild);
  const wrap = $('toast-wrap');
  if (wrap) wrap.insertBefore(dock, wrap.firstChild);
  nodes = [top, dock].filter(el => el.isConnected);

  window.addEventListener('online', goOnline);
  window.addEventListener('offline', goOffline);
  if (navigator.onLine === false) {
    netOnline = false;
    offlineAt = 0;                              // already offline at open: show it straight away
  }
  paint();
}
