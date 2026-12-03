// Registers the service worker; schedule notifications through the api/ functions,
// the PushWard Live Activity, and the in-app fallback.
// api/_schedule.js mirrors planLive and planPushItems; change both together.
import { S } from './state.js';
import { fmtClock } from './dates.js';
import { $ } from './dom.js';
import { colorFor } from './theme.js';
import { showToast } from './toasts.js';

/* ------------------------------------------------------------------ *
 * Notifications
 *
 * The schedule's notifications come from the server (the api/ folder,
 * deployed on Vercel): every time the schedule changes, the upcoming
 * "Time to start" / "Time's up" list is sent there, and it pushes each one
 * at the right time even if the app has been closed for hours. If the
 * server isn't reachable (say, the page is opened from somewhere without
 * the api/ functions), the app falls back to notifying while it's open.
 *
 * iPhone/iPad only allow notifications for home-screen apps, and only
 * through a service worker.
 * ------------------------------------------------------------------ */

const PUSH_API = 'api';  // relative, so it follows wherever the page is served from

let swReg = null;

const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const pushKeyReady = pushSupported
  ? fetch(`${PUSH_API}/push-key`).then(r => r.ok ? r.json() : null).then(j => j?.publicKey || null).catch(() => null)
  : Promise.resolve(null);
let pushPlanTimer = null, pushRetryAt = 0;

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
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text().catch(() => '')}`);
  return r.json();
}

/** Subscribe this device and register it with the server under your account. */
async function enablePush() {
  try {
    const key = await pushKeyReady;
    if (!key || !S.userId || !S.auth?.currentUser) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription()
      ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    await pushApi('push-subscribe', { subscription: sub.toJSON() });
    S.pushReady = true;
    S.pushPlanSig = null;          // send the current plan right away
  } catch (e) {
    console.warn("Couldn't turn on notifications:", e);
  }
}

/* Live Activity through PushWard: the server holds the key; the app only
   says whether it's connected and describes the schedule. */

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

/** A short label under each step: the course, or the task itself for quick tasks. */
function liveLabel(t) {
  const cls = String(t.cls || '').trim();
  if (cls && !/^(custom|other)$/i.test(cls)) return cls;
  const name = String(t.name || 'Task').trim();
  return name.length > 14 ? name.slice(0, 13).trimEnd() + '\u2026' : name;
}

/** The schedule's shape for the Lock Screen card (no clock ticks in it). */
function planLive(info) {
  if (!info.started || !info.active) return null;
  const onBreak = !!S.scheduleMeta.breakStartedAt;
  const a = info.active;
  return {
    steps: info.rows.map(r => ({
      id: r.task.id, label: liveLabel(r.task), name: r.task.name || 'Task',
      minutes: Math.max(1, Math.round((r.end - r.start) / 60000)), color: colorFor(r.task.cls),
    })),
    current: info.rows.indexOf(a),
    activeStart: onBreak ? 0 : a.start,
    activeEnd: onBreak ? 0 : a.end,
    startLabel: onBreak ? '' : fmtClock(a.start),
    finishLabel: onBreak ? '' : fmtClock(info.finishAt),
    onBreak,
    // The Lock Screen's Done / +5 min buttons redo this plan on the server, in this time zone
    tz: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })(),
  };
}

/** Ask from a tap (iOS only shows the prompt when it comes from one). */
export function askForNotifications() {
  try {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'default') {
      Notification.requestPermission().then(p => { if (p === 'granted') enablePush(); });
    } else if (Notification.permission === 'granted') {
      enablePush();
    }
  } catch (e) { /* older browsers: no notifications, nothing else breaks */ }
}

/** After sign-in: pick notifications back up if they were already allowed. */
export function restorePush() {
  if (pushSupported && Notification.permission === 'granted') enablePush();
}

/** What the server should send, given the schedule as it stands. */
function planPushItems(info, now) {
  if (!info.started || !info.active || S.scheduleMeta.breakStartedAt) return [];
  const nm = r => r.task.name || 'your task';
  const rest = info.rows.filter(r => r.state !== 'done');
  const items = [];
  const a = info.active;
  if (a.start > now + 30000) {
    items.push({ at: a.start, title: 'Time to start', body: `Start ${nm(a)} — done by ${fmtClock(a.end)}.` });
  }
  rest.forEach((r, i) => {
    if (r.end <= now) return;
    const next = rest[i + 1];
    items.push({
      at: r.end, title: "Time's up",
      body: `You should be done with ${nm(r)}.` + (next ? ` Next up: ${nm(next)}.` : " That's everything for tonight."),
    });
  });
  return items;
}

/** Called every render; only talks to the server when the plan actually changed. */
export function syncPushPlan(info, now) {
  if (!(S.pushReady || S.liveConnected) || !S.userId || now < pushRetryAt) return;
  if (!S.tasksLoaded || !S.scheduleLoaded) return;   // wait for the live data, not the copy shown at open
  const body = { items: planPushItems(info, now) };
  if (S.liveConnected) body.live = planLive(info);
  const sig = JSON.stringify(body);
  if (sig === S.pushPlanSig) return;
  S.pushPlanSig = sig;
  clearTimeout(pushPlanTimer);
  pushPlanTimer = setTimeout(() => {
    pushApi('push-plan', body).catch(e => {
      console.warn("Couldn't update scheduled notifications:", e);
      S.pushPlanSig = null;
      pushRetryAt = Date.now() + 30000;
    });
  }, 1500);
}

/** In-app fallback, used only when the server isn't handling notifications. */
export function notify(title, body, tag) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const opts = { body, tag, renotify: true };
    if (swReg) swReg.showNotification(title, opts);
    else new Notification(title, opts);
  } catch (e) { console.warn("Couldn't show notification:", e); }
}

/** Runs once at startup, from main.js. */
export function initNotifications() {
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
}
