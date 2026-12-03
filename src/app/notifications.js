// Registers the service worker; schedule notifications through the api/ functions,
// the PushWard Live Activity, and the in-app fallback. Turning notifications on and
// off for this device, and the test notification, for the Settings rows
// (notify-settings.js). The notifications themselves come from planPushItems in
// shared/schedule.js, so the server's, the Lock Screen's and the in-app ones match.
import { S } from './state.js';
import { $ } from './dom.js';
import { tonightTasks } from './helpers.js';
import { computeSchedule, currentNotify, localTz, planLive, planPushItems } from './schedule-engine.js';
import { colorFor } from './theme.js';
import { showToast } from './toasts.js';

/* ------------------------------------------------------------------ *
 * Notifications
 *
 * The schedule's notifications come from the server (the api/ folder,
 * deployed on Vercel): every time the schedule or the notification
 * settings change, the upcoming "Time to start" / "5 minutes left" /
 * "Time's up" / "Break's over" list is sent there, and it pushes each one
 * at the right time even if the app has been closed for hours. If push
 * isn't set up on this device (or the server isn't reachable), the app
 * shows the same notifications itself while it's open.
 *
 * iPhone/iPad only allow notifications for Home Screen apps, and only
 * through a service worker.
 * ------------------------------------------------------------------ */

const PUSH_API = 'api';  // relative, so it follows wherever the page is served from
const DEVICE_OFF_KEY = 'hh-notify-device-off';   // '1': the user turned notifications off on this device
const PLAN_DEBOUNCE_MS = 1500;
const RETRY_MS = 30000;
// Timers stall while the app is in the background, so allow a little slack
// before an in-app notification counts as too stale to show.
const NOTIFY_GRACE_MS = 2 * 60000;

let swReg = null;

const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let pushKeyPromise = null;
let serverMissing = false;     // the server answered without a push key (no database yet) or not at all
let phase = 'idle';            // 'idle' | 'asking' | 'connecting' | 'error'
let pushError = null;          // why the last attempt to turn notifications on failed

let pushPlanTimer = null, pushRetryAt = 0;
let planFailed = false;        // the last plan didn't reach the server: send again once back online

/** The public push key (null when the server has none or can't be reached). A failed fetch is retried next time. */
function pushKey() {
  if (!pushSupported) return Promise.resolve(null);
  pushKeyPromise ??= fetch(`${PUSH_API}/push-key`)
    .then(r => (r.ok ? r.json() : null)).then(j => j?.publicKey || null).catch(() => null)
    .then(key => { serverMissing = !key; if (!key) pushKeyPromise = null; return key; });
  return pushKeyPromise;
}

function keyBytes(base64) {
  const raw = atob((base64 + '='.repeat((4 - base64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

async function pushApi(path, body) {
  const token = await S.auth.currentUser.getIdToken();
  const r = await fetch(`${PUSH_API}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const e = new Error(`${path}: ${r.status} ${await r.text().catch(() => '')}`);
    e.status = r.status;
    throw e;
  }
  return r.json();
}

/* ------------------------------------------------------------------ *
 * This device: on, off, and what to show in Settings
 * ------------------------------------------------------------------ */

function deviceOff() {
  try { return localStorage.getItem(DEVICE_OFF_KEY) === '1'; } catch (e) { return false; }
}
function setDeviceOff(off) {
  try { if (off) localStorage.setItem(DEVICE_OFF_KEY, '1'); else localStorage.removeItem(DEVICE_OFF_KEY); } catch (e) { /* private mode */ }
}

export function isAppleTouch() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
}
function isStandalone() {
  try { if (window.matchMedia('(display-mode: standalone)').matches) return true; } catch (e) { /* old browsers */ }
  return navigator.standalone === true;
}

/** "iPhone", "iPad", "Mac" or "device", for the Settings copy. */
export function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)) return 'iPad';
  if (ua.includes('Macintosh')) return 'Mac';
  return 'device';
}

/** Tell the Settings rows something changed (they listen for this). */
function emitState() {
  window.dispatchEvent(new CustomEvent('hh-notify-state'));
}

/**
 * Where notifications stand on this device:
 *   needs-install  iPhone/iPad in Safari: only the Home Screen app can get them
 *   unsupported    this browser has no web push
 *   signed-out     they belong to an account
 *   blocked        the user said no; only the system settings can undo it
 *   asking         the permission prompt is up
 *   connecting     subscribing and registering with the server
 *   on             the server will push them here
 *   error          turning them on failed (tap to try again)
 *   unavailable    the notification server can't be reached (no push key)
 *   off            not asked yet, or turned off on this device
 */
export function pushState() {
  if (!pushSupported) return isAppleTouch() && !isStandalone() ? 'needs-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (phase === 'asking') return 'asking';
  if (phase === 'connecting') return 'connecting';
  if (S.pushReady) return 'on';
  if (!S.userId) return 'signed-out';
  if (deviceOff() || Notification.permission !== 'granted') return 'off';
  if (phase === 'error') return 'error';
  if (serverMissing) return 'unavailable';
  return 'off';
}

/** Subscribe this device and register it with the server under your account. */
async function enablePush() {
  if (!pushSupported || !S.userId || !S.auth?.currentUser || phase === 'connecting') return;
  phase = 'connecting'; pushError = null; emitState();
  try {
    const key = await pushKey();
    if (!key) { phase = 'idle'; S.pushReady = false; return; }   // pushState() says 'unavailable'
    // If the service worker never starts, ready never settles: give up instead of "Connecting…" forever
    const reg = await Promise.race([navigator.serviceWorker.ready,
      new Promise((_, no) => setTimeout(() => no(new Error('The service worker did not start')), 15000))]);
    const sub = await reg.pushManager.getSubscription()
      ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    await pushApi('push-subscribe', { subscription: sub.toJSON() });
    if (deviceOff()) return;                // turned off while this was running
    S.pushReady = true;
    phase = 'idle';
    S.pushPlanSig = null;                   // send the current plan right away
  } catch (e) {
    console.warn("Couldn't turn on notifications:", e);
    pushError = e;
    phase = 'error';
    S.pushReady = false;
  } finally {
    if (phase === 'connecting') phase = 'idle';
    emitState();
  }
}

/** The ask that comes with Start schedule (iOS only shows the prompt from a tap). Skipped once this device was turned off. */
export function askForNotifications() {
  try {
    if (!pushSupported || deviceOff() || S.pushReady) return;
    if (Notification.permission === 'default') {
      phase = 'asking'; emitState();
      Notification.requestPermission().then(p => {
        phase = 'idle';
        if (p === 'granted') enablePush(); else emitState();
      });
    } else if (Notification.permission === 'granted') {
      enablePush();
    }
  } catch (e) { /* older browsers: no notifications, nothing else breaks */ }
}

/** The Settings switch, turned on. Must run inside the tap (iOS). */
export function turnOnNotifications() {
  if (!pushSupported || Notification.permission === 'denied') return;
  setDeviceOff(false);
  serverMissing = false;
  if (Notification.permission === 'default') {
    phase = 'asking'; emitState();
    let ask;
    try { ask = Notification.requestPermission(); } catch (e) { ask = null; }
    Promise.resolve(ask).then(p => {
      phase = 'idle';
      if ((p || Notification.permission) === 'granted') enablePush(); else emitState();
    });
  } else {
    enablePush();
  }
}

/**
 * The Settings switch, turned off: this device only. Unsubscribes it, asks the
 * server to forget it, and remembers the choice so the next launch doesn't
 * quietly subscribe again. Other devices and the account's settings stay as they are.
 */
export async function turnOffNotifications() {
  setDeviceOff(true);
  S.pushReady = false;
  phase = 'idle'; pushError = null;
  emitState();
  if (!pushSupported) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    // If this doesn't reach the server, the push service refuses the next send to the
    // old endpoint and the server forgets it then.
    if (S.auth?.currentUser) await pushApi('push-unsubscribe', { endpoint }).catch(e => console.warn("Couldn't tell the server:", e));
  } catch (e) {
    console.warn("Couldn't turn off notifications:", e);
  }
}

/** After sign-in: pick notifications back up if they were already allowed (and not turned off here). */
export function restorePush() {
  if (pushSupported && Notification.permission === 'granted' && !deviceOff()) enablePush();
  else emitState();
}

/** Why turning on failed, for the Settings footnote. */
export function pushErrorText() {
  if (!pushError) return '';
  return pushError.status === 401 ? 'Your sign-in expired. Reload the app and try again.' : '';
}

/**
 * Sends a test notification to this device through the server.
 * @returns {Promise<{ result: 'sent'|'none'|'wait'|'failed'|'local', text: string }>}
 */
export async function sendTestNotification() {
  if (!S.auth?.currentUser) return { result: 'failed', text: 'Sign in first' };
  let endpoint = null;
  try { endpoint = (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.endpoint || null; } catch (e) { /* no service worker */ }
  const once = () => pushApi('push-test', endpoint ? { endpoint } : {});
  let r;
  try {
    r = await once();
    if (r.missing) {
      // The server forgot this device (say, a failed send cleaned it up): register again and retry
      await enablePush();
      endpoint = (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.endpoint || endpoint;
      r = await once();
    }
  } catch (e) {
    if (e.status === 429) return { result: 'wait', text: 'Wait a few seconds' };
    if (e.status) return { result: 'failed', text: "Didn't send" };
    // The server couldn't be reached at all: at least show that this device can show one
    try {
      if (!swReg) throw new Error('no service worker');
      await swReg.showNotification('Test notification', {
        body: "Notifications are allowed here, but the server couldn't be reached to send this one.", tag: 'hh-test',
      });
      return { result: 'local', text: 'Shown here only' };
    } catch (e2) { return { result: 'failed', text: "Didn't send" }; }
  }
  return r.sent > 0 ? { result: 'sent', text: 'Sent' } : { result: 'none', text: 'No devices reached' };
}

/* ------------------------------------------------------------------ *
 * Live Activity through PushWard: the server holds the key; the app only
 * says whether it's connected and describes the schedule.
 * ------------------------------------------------------------------ */

export async function liveApi(method, body) {
  const token = await S.auth.currentUser.getIdToken();
  const r = await fetch(`${PUSH_API}/live-key`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Server said ${r.status}`);
  return j;
}

export async function refreshLiveStatus() {
  try {
    if (!S.userId || !S.auth?.currentUser) return;
    S.liveConnected = !!(await liveApi('GET')).connected;
    if (S.liveConnected) S.pushPlanSig = null;   // send the current schedule
  } catch (e) { S.liveConnected = false; }
  paintLiveSetting();
}

export function paintLiveSetting(msg) {
  if (!$('live-setting')) return;
  $('live-status').textContent = S.liveConnected ? 'Connected' : '';
  $('live-status').style.color = S.liveConnected ? 'var(--good)' : 'var(--muted)';
  $('live-connect').classList.toggle('hidden', S.liveConnected);
  $('live-connected').classList.toggle('hidden', !S.liveConnected);
  if (msg !== undefined) $('live-msg').textContent = msg;
}

/* ------------------------------------------------------------------ *
 * The plan
 *
 * Signed by its INPUTS (tonight's tasks, the schedule, the default length,
 * the notification settings, the time zone, whether the Lock Screen card is
 * connected), not by the computed list. The computed list loses each item 30
 * seconds before it's due, and sending that shorter list would cancel the
 * item on the server just before it went out.
 * ------------------------------------------------------------------ */

function inputsSig() {
  const m = S.scheduleMeta;
  return JSON.stringify([
    tonightTasks().map(t => [t.id, t.name ?? '', t.time ?? null, !!t.done, t.orderIndex ?? 0, t.cls ?? '']),
    [m.startAt ?? null, m.shiftMs || 0, m.breakStartedAt ?? null, m.completions || {}],
    S.settings.defaultMinutes, currentNotify(), localTz(),
  ]);
}

/** The Lock Screen card's colours (they follow the theme, as everywhere else in the app). */
function liveColors() {
  return Object.fromEntries(tonightTasks().map(t => [t.id, colorFor(t.cls)]));
}

function serverSig() {
  return JSON.stringify([inputsSig(), S.liveConnected, S.liveConnected ? liveColors() : null]);
}

function readyForServer() {
  return (S.pushReady || S.liveConnected) && !!S.userId && !!S.auth?.currentUser
    // wait for the live data, not the copy shown at open
    && S.tasksLoaded && S.scheduleLoaded && S.settingsLoaded;
}

async function sendPlan() {
  pushPlanTimer = null;
  if (!readyForServer()) return;
  const now = Date.now();
  const info = computeSchedule(now);
  const body = { items: planPushItems(info, now) };
  // The server only updates the card when what it shows changed (PushWard's monthly budget)
  if (S.liveConnected) body.live = planLive(info, liveColors());
  try {
    await pushApi('push-plan', body);
    planFailed = false;
  } catch (e) {
    console.warn("Couldn't update scheduled notifications:", e);
    S.pushPlanSig = null;
    planFailed = true;
    pushRetryAt = Date.now() + RETRY_MS;
  }
}

/** Sends the plan when its inputs changed since the last one sent (or S.pushPlanSig was reset). Cheap: runs every tick. */
function syncServerPlan(now) {
  if (!readyForServer() || now < pushRetryAt) return;
  const sig = serverSig();
  if (sig === S.pushPlanSig) return;
  S.pushPlanSig = sig;
  clearTimeout(pushPlanTimer);
  pushPlanTimer = setTimeout(sendPlan, PLAN_DEBOUNCE_MS);
}

/* ------------------------------------------------------------------ *
 * In-app fallback: while the app is open and push isn't on for this
 * device, show the same notifications here. Which ones went out is kept
 * across reloads, so reopening the app doesn't repeat one.
 * ------------------------------------------------------------------ */

let notifyLog = {};
let fallbackSig = null, fallbackItems = [];

function markNotify(key) {
  notifyLog[key] = 'sent';
  const keys = Object.keys(notifyLog);
  if (keys.length > 60) keys.slice(0, keys.length - 60).forEach(k => delete notifyLog[k]);
  try { localStorage.setItem('hh-notify-log', JSON.stringify(notifyLog)); } catch (e) { /* private mode */ }
}

function localAlertsAllowed() {
  return 'Notification' in window && Notification.permission === 'granted' && !deviceOff();
}

function runFallback(info, now) {
  if (S.pushReady || !S.tasksLoaded || !S.scheduleLoaded) return;
  const sig = inputsSig();
  if (sig !== fallbackSig) {
    fallbackSig = sig;
    fallbackItems = planPushItems(info, now);
  }
  if (!localAlertsAllowed()) return;
  for (const item of fallbackItems) {
    if (item.at > now || now - item.at >= NOTIFY_GRACE_MS) continue;
    const key = `${item.kind}|${item.at}|${item.title}`;
    if (notifyLog[key]) continue;
    markNotify(key);
    notify(item.title, item.body, 'hh-schedule');
  }
}

/** In-app notification (the fallback and the offline test). */
export function notify(title, body, tag) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opts = { body, tag, renotify: true };
    if (swReg) swReg.showNotification(title, opts);
    else new Notification(title, opts);
  } catch (e) { console.warn("Couldn't show notification:", e); }
}

/* ------------------------------------------------------------------ *
 * Every tick
 * ------------------------------------------------------------------ */

let lastShown = null;

/**
 * Called on every render of the schedule (once a second). Only talks to the
 * server when the plan's inputs changed; shows in-app notifications when push
 * isn't on here; tells Settings when what it shows changed (the settings, from
 * another device too, or this device's state: sign-in, permission).
 */
export function syncPushPlan(info, now) {
  const shown = pushState() + JSON.stringify(currentNotify());
  if (shown !== lastShown) {
    if (lastShown !== null) emitState();
    lastShown = shown;
  }
  syncServerPlan(now);
  runFallback(info, now);
}

/** Re-check the plan right away (after a settings change), instead of on the next tick. */
export function resyncNow() {
  const now = Date.now();
  syncPushPlan(computeSchedule(now), now);
}

/** Back online: send again if the last plan didn't get through. */
function onBackOnline() {
  if (!planFailed) return;
  pushRetryAt = 0;
  S.pushPlanSig = null;
  resyncNow();
}

/** Runs once at startup, from main.js. */
export function initNotifications() {
  try { notifyLog = JSON.parse(localStorage.getItem('hh-notify-log') || '{}') || {}; } catch (e) { /* private mode or bad data: start empty */ }
  // 'hh-online' comes from sync-status.js (once Firestore is reachable again); 'online' from the browser.
  // (Once sync-status.js is merged, onBackOnline(...) from it can replace these two listeners.)
  window.addEventListener('hh-online', onBackOnline);
  window.addEventListener('online', onBackOnline);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then(reg => { swReg = reg; })
      .catch(e => console.warn("Notifications won't work without the service worker:", e));
    // The app opens from this device's copy. A newer version, once downloaded, is used
    // from the next open on, or right away from the toast.
    let updateReady = false;
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type !== 'update-ready' || updateReady) return;
      updateReady = true;
      showToast('A new version of Homework Hub is ready.', 'Update', () => location.reload(), 12000);
    });
  }
  pushKey();   // fetch it early, so turning notifications on is quick
}
