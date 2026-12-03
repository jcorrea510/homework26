// Shared bits for the notification functions (Vercel ignores files starting
// with "_" when it maps /api routes).
//
// How it works: whenever the schedule changes, the app sends the server the
// list of upcoming "Time to start" / "Time's up" notifications, and that
// wakes up /api/tick. Tick sends each one at its exact second, handing off to
// a fresh copy of itself every 45 seconds, and stops once nothing is left. So
// notifications arrive on time with the app closed, and nothing has to ping
// the server. The only setup is a database (Vercel → Storage → Neon); the
// push keys are made on first use and kept in it.

import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import webpush from 'web-push';
import { waitUntil } from '@vercel/functions';
import { randomBytes } from 'node:crypto';

const FIREBASE_PROJECT = 'thelog26hw';
const googleKeys = createRemoteJWKSet(new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));

/** Swappable so tests can run against a local database and fake the network. */
export const deps = {
  sql: null,
  waitUntil,
  fetch: (...a) => fetch(...a),   // PushWard calls go through this
  async verifyUser(token) {
    const { payload } = await jwtVerify(token, googleKeys, {
      issuer: `https://securetoken.google.com/${FIREBASE_PROJECT}`,
      audience: FIREBASE_PROJECT,
    });
    return payload.sub;
  },
  async send(sub, payload) {
    const keys = await vapidKeys();
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:homework-hub@example.com', keys.publicKey, keys.privateKey);
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload, { TTL: 10 * 60, urgency: 'high' });
      return 'ok';
    } catch (e) {
      return e.statusCode === 404 || e.statusCode === 410 ? 'gone' : 'error';
    }
  },
  /** Start /api/tick on this same site. It answers right away and works in the background. */
  async kick(host) {
    if (!host) return;
    try { await fetch(`https://${host}/api/tick`, { method: 'POST' }); }
    catch (e) { console.error('Could not start the notification runner:', e); }
  },
};

function db() {
  if (!deps.sql) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new HttpError(503, 'No database yet: in Vercel, open Storage, add Neon, connect it, then redeploy.');
    deps.sql = neon(url);
  }
  return deps.sql;
}

let tablesReady = null;
export async function sql(strings, ...values) {
  const run = db();
  tablesReady ??= (async () => {
    await run`CREATE TABLE IF NOT EXISTS hh_push_subs (
      endpoint text PRIMARY KEY, uid text NOT NULL, p256dh text NOT NULL, auth text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now())`;
    await run`CREATE TABLE IF NOT EXISTS hh_push_queue (
      id bigserial PRIMARY KEY, uid text NOT NULL, at timestamptz NOT NULL,
      title text NOT NULL, body text NOT NULL)`;
    await run`CREATE INDEX IF NOT EXISTS hh_push_queue_at ON hh_push_queue (at)`;
    await run`CREATE TABLE IF NOT EXISTS hh_settings (key text PRIMARY KEY, value text NOT NULL)`;
    await run`CREATE TABLE IF NOT EXISTS hh_runner (
      id int PRIMARY KEY, holder text NOT NULL, lease_until timestamptz NOT NULL)`;
    // 'push' rows are notifications; 'live' rows wake the Live Activity at a set time
    await run`ALTER TABLE hh_push_queue ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'push'`;
    // One row per account that connected PushWard: its key, the schedule the app
    // last described, and the signature of what the Lock Screen card shows now
    await run`CREATE TABLE IF NOT EXISTS hh_live (
      uid text PRIMARY KEY, key text NOT NULL, desired jsonb, sent_sig text,
      updated_at timestamptz NOT NULL DEFAULT now())`;
    // Secret the Lock Screen buttons send back; it can only finish the current task or add 5 minutes
    await run`ALTER TABLE hh_live ADD COLUMN IF NOT EXISTS action_token text`;
    await run`CREATE UNIQUE INDEX IF NOT EXISTS hh_live_action_token ON hh_live (action_token)`;
  })().catch(e => { tablesReady = null; throw e; });
  await tablesReady;
  return run(strings, ...values);
}

let cachedKeys = null;
/** The push keys: from env vars if set, otherwise made once and stored in the database. */
export async function vapidKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }
  if (cachedKeys) return cachedKeys;
  const fresh = webpush.generateVAPIDKeys();
  // If two requests race, the first insert wins and both read it back.
  await sql`INSERT INTO hh_settings (key, value) VALUES ('vapid', ${JSON.stringify(fresh)}) ON CONFLICT (key) DO NOTHING`;
  const [row] = await sql`SELECT value FROM hh_settings WHERE key = 'vapid'`;
  cachedKeys = JSON.parse(row.value);
  return cachedKeys;
}

export function hostOf(req) {
  return req.headers['x-forwarded-host'] || req.headers.host || process.env.VERCEL_PROJECT_PRODUCTION_URL;
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function requireUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!token) throw new HttpError(401, 'Sign in first.');
  try { return await deps.verifyUser(token); }
  catch { throw new HttpError(401, 'Your sign-in expired. Reload the app.'); }
}

/** Wraps a handler with CORS (so a copy hosted elsewhere can still call it) and error replies. */
export function route(methods, handler) {
  return async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', [...methods, 'OPTIONS'].join(', '));
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (!methods.includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
    try {
      res.status(200).json(await handler(req));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      res.status(e.status || 500).json({ error: e instanceof HttpError ? e.message : 'Server error' });
    }
  };
}

/* ------------------------------------------------------------------ *
 * Live Activity through PushWard (pushward.app)
 *
 * The app describes tonight's schedule; we turn it into PushWard's
 * "steps" card (one step per task, the current one counting down on the
 * phone by itself) and only call PushWard when what the card shows
 * actually changes, since the free plan allows 250 updates a month.
 * ------------------------------------------------------------------ */

export const LIVE_SLUG = 'homework-hub';
const PUSHWARD = 'https://api.pushward.app';

export async function pushward(key, method, path, body) {
  const r = await deps.fetch(PUSHWARD + path, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': method === 'PATCH' ? 'application/merge-patch+json' : 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await r.json(); } catch { /* 204 or non-JSON */ }
  return { ok: r.ok, status: r.status, json };
}

/**
 * Creates (or refreshes) the one activity this app drives. Idempotent.
 * The card's big title is the activity name, and iOS can't change it while
 * the card is up, so it stays blank (a zero-width space); the task goes in
 * the line below it. If PushWard ever refuses a blank name, use "Tonight".
 */
export async function ensureActivity(key) {
  const opts = {
    slug: LIVE_SLUG, priority: 5,
    dismissal_ttl: 900,      // the finished card stays 15 minutes, then leaves
    stale_ttl: 4 * 3600,     // forgotten schedules end themselves after 4 quiet hours
  };
  const r = await pushward(key, 'POST', '/activities', { ...opts, name: '\u200B' });
  // Only a refused name (bad request / validation) falls back; other errors are reported as they are
  if (r.status !== 400 && r.status !== 422) return r;
  return pushward(key, 'POST', '/activities', { ...opts, name: 'Tonight' });
}

/** The site's address (the buttons post to it). */
function siteUrl() {
  const host = process.env.SITE_HOST || process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host.replace(/^https?:\/\//, '')}/` : null;
}

/** Where tapping the card goes: the site, which opens in Safari. iOS gives a Live Activity no
    way to open a Home Screen web app; webapp:// was tried (Dec 2026) and just opened PushWard. */
function tapUrl(site) {
  return site || null;
}

const clip = (v, n) => String(v ?? '').slice(0, n);

/** What the card should show right now, or null when it should be gone. */
export function liveView(d, now = Date.now(), actionToken = null) {
  if (!d || !Array.isArray(d.steps) || !d.steps.length) return null;
  const n = d.steps.length;
  const cur = Math.min(Math.max(0, d.current | 0), n - 1);
  const active = d.steps[cur];
  // "Math · Problem set 4.2"; quick tasks are labelled with their own name, so just the name
  const title = active.label && !active.label.endsWith('\u2026') && active.label !== active.name
    ? `${active.label} \u00b7 ${active.name}` : active.name;
  const pending = !d.onBreak && d.activeStart > now + 5000;
  const counting = !d.onBreak && !pending && d.activeEnd > 0;
  const url = siteUrl();
  const tap = tapUrl(url);
  const buttons = !!(url && actionToken && active.id);
  const sig = JSON.stringify([d.steps.map(s => [s.label, s.name, s.minutes, s.color]), cur, pending,
    counting ? [d.activeStart, d.activeEnd] : null, d.onBreak, d.finishLabel, d.startLabel,
    buttons ? ['v2', active.id, actionToken] : null, tap]);
  const elapsed = counting ? Math.min(1, Math.max(0, (now - d.activeStart) / Math.max(1, d.activeEnd - d.activeStart))) : 0;
  const content = {
    template: 'steps',
    icon: d.onBreak ? 'cup.and.saucer.fill' : pending ? 'clock' : 'book.closed',
    accent_color: /^#[0-9a-f]{6}$/i.test(active.color || '') ? active.color : 'blue',
    total_steps: n,
    current_step: pending ? 0 : cur + 1,
    step_labels: d.steps.map(s => clip(s.label, 32)),
    step_weights: d.steps.map(s => Math.max(1, Math.round(s.minutes) || 1)),
    state: clip(pending ? `${title} · starts ${d.startLabel}` : d.onBreak ? `On break · ${active.name}` : title, 120),
    subtitle: clip(d.onBreak ? 'Clock paused' : `Done by ${d.finishLabel}`, 120),
    progress: elapsed,
    live_progress: counting ? true : null,
    start_date: counting ? Math.floor(d.activeStart / 1000) : null,
    end_date: counting ? Math.floor(d.activeEnd / 1000) : null,
  };
  if (tap) content.tap_action = { url: tap, foreground: true };
  // Done and +5 min: silent requests from the card to api/live-action (no app opens).
  // Each names the task the card shows, so a stale card or a double tap can't skip ahead.
  const button = (a, title, icon) => ({
    url: `${url}api/live-action`, method: 'POST',
    headers: { Authorization: `Bearer ${actionToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ a, task: active.id }),
    title, icon,
  });
  content.url_action = buttons ? button('done', 'Done', 'checkmark') : null;
  content.secondary_url_action = buttons ? button('plus5', '+5 min', 'goforward.5') : null;
  return { sig, content };
}

/** Brings the Lock Screen card in line with the stored schedule. */
export async function syncLive(uid, now = Date.now()) {
  const [row] = await sql`SELECT key, desired, sent_sig, action_token FROM hh_live WHERE uid = ${uid}`;
  if (!row) return { live: 'off' };
  const view = liveView(row.desired, now, row.action_token);
  if (!view) {
    if (!row.sent_sig) return { live: 'idle' };
    const r = await pushward(row.key, 'PATCH', `/activities/${LIVE_SLUG}`, {
      state: 'ended',
      content: {
        state: 'All done', subtitle: 'Nice work', live_progress: null, start_date: null, end_date: null,
        url_action: null, secondary_url_action: null,
      },
    });
    if (r.ok || r.status === 404) await sql`UPDATE hh_live SET sent_sig = NULL, updated_at = now() WHERE uid = ${uid}`;
    return { live: r.ok ? 'ended' : `error ${r.status}` };
  }
  if (view.sig === row.sent_sig) return { live: 'unchanged' };
  // A new card for the night: refresh the activity first (its title is fixed once the card is up)
  if (!row.sent_sig) await ensureActivity(row.key);
  let r = await pushward(row.key, 'PATCH', `/activities/${LIVE_SLUG}`, { state: 'ongoing', content: view.content });
  if (r.status === 404) {                       // deleted on PushWard's side: make it again
    await ensureActivity(row.key);
    r = await pushward(row.key, 'PATCH', `/activities/${LIVE_SLUG}`, { state: 'ongoing', content: view.content });
  }
  if (r.ok) await sql`UPDATE hh_live SET sent_sig = ${view.sig}, updated_at = now() WHERE uid = ${uid}`;
  else console.error('PushWard update failed', r.status, r.json);
  return { live: r.ok ? 'updated' : r.status === 429 ? 'monthly limit reached' : `error ${r.status}` };
}

/** Checks the shape of the schedule the app sends, so nothing odd reaches PushWard. */
export function cleanLive(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.steps)) return null;
  const steps = raw.steps.slice(0, 20).map(s => ({
    id: /^[A-Za-z0-9_-]{1,128}$/.test(s?.id || '') ? s.id : '',
    label: clip(s?.label, 32), name: clip(s?.name, 100),
    minutes: Math.min(600, Math.max(1, Number(s?.minutes) || 1)),
    color: /^#[0-9a-f]{6}$/i.test(s?.color || '') ? s.color : '',
  }));
  if (!steps.length) return null;
  const num = v => (Number.isFinite(v) ? v : 0);
  return {
    steps, current: Math.min(steps.length - 1, Math.max(0, raw.current | 0)),
    activeStart: num(raw.activeStart), activeEnd: num(raw.activeEnd),
    startLabel: clip(raw.startLabel, 20), finishLabel: clip(raw.finishLabel, 20),
    onBreak: !!raw.onBreak,
    tz: validTz(raw.tz),
  };
}

function validTz(tz) {
  if (typeof tz !== 'string' || tz.length > 64) return '';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return ''; }
}

// A plan has at most a start, plus a warning and a time's up per task, so this
// leaves room for a long night; the earliest ones are kept if there are more.
export const MAX_ITEMS = 100;
export const MAX_AHEAD_MS = 18 * 3600 * 1000;
/** Kinds the app may queue (shared/schedule.js planPushItems); anything else is a plain 'push'. 'live' is server-only. */
const PUSH_KINDS = ['start', 'warn', 'end', 'break'];

/** Keeps only well-formed upcoming notifications, ready for the queue. */
export function cleanItems(raw, now = Date.now()) {
  return raw.filter(i => Number.isFinite(i?.at) && i.at > now - 60000 && i.at < now + MAX_AHEAD_MS
    && typeof i.title === 'string' && i.title.trim() !== '' && typeof i.body === 'string')
    .sort((a, b) => a.at - b.at)
    .slice(0, MAX_ITEMS)
    .map(i => ({
      at: new Date(i.at).toISOString(), title: i.title.slice(0, 80), body: i.body.slice(0, 200),
      kind: PUSH_KINDS.includes(i.kind) ? i.kind : 'push',
    }));
}

/**
 * Stores a new plan for the account: replaces its queued notifications,
 * saves what the Lock Screen card should show (live undefined = leave it),
 * brings the card up to date and wakes the runner. Used by api/push-plan
 * (the app) and api/live-action (the Lock Screen buttons).
 */
export async function savePlan(uid, items, live, host, now = Date.now()) {
  const [hasLive] = await sql`SELECT 1 FROM hh_live WHERE uid = ${uid}`;
  if (hasLive && live !== undefined) {
    await sql`UPDATE hh_live SET desired = ${live ? JSON.stringify(live) : null}::jsonb,
      action_token = coalesce(action_token, ${randomBytes(24).toString('base64url')}), updated_at = now()
      WHERE uid = ${uid}`;
    // A later start time: wake the card when it arrives, even if the app is closed
    if (live && !live.onBreak && live.activeStart > now + 5000 && live.activeStart < now + MAX_AHEAD_MS) {
      items.push({ at: new Date(live.activeStart).toISOString(), title: '', body: '', kind: 'live' });
    }
  }
  await sql`DELETE FROM hh_push_queue WHERE uid = ${uid}`;
  if (items.length) {
    await sql`INSERT INTO hh_push_queue (uid, at, title, body, kind)
      SELECT ${uid}, x.at, x.title, x.body, coalesce(x.kind, 'push')
      FROM jsonb_to_recordset(${JSON.stringify(items)}::jsonb) AS x(at timestamptz, title text, body text, kind text)`;
  }
  const result = hasLive && live !== undefined ? await syncLive(uid, now) : { live: 'off' };
  if (items.length) await deps.kick(host);   // wake the runner (api/tick.js)
  return { queued: items.length, ...result };
}
