// Shared bits for the notification functions (Vercel ignores files starting
// with "_" when it maps /api routes).
//
// How it works: whenever the schedule changes, the app sends the server the
// list of upcoming "Time to start" / "Time's up" notifications. A cron ping
// hits /api/tick every minute; tick holds anything due before the next ping
// and pushes it at its exact second to every device you've turned
// notifications on for. So they arrive on time even when the app is closed.

import { neon } from '@neondatabase/serverless';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import webpush from 'web-push';
import { waitUntil } from '@vercel/functions';

const FIREBASE_PROJECT = 'thelog26hw';
const googleKeys = createRemoteJWKSet(new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));

/** Swappable so tests can run against a local database and a fake push sender. */
export const deps = {
  sql: null,
  waitUntil,
  async verifyUser(token) {
    const { payload } = await jwtVerify(token, googleKeys, {
      issuer: `https://securetoken.google.com/${FIREBASE_PROJECT}`,
      audience: FIREBASE_PROJECT,
    });
    return payload.sub;
  },
  async send(sub, payload) {
    const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
    webpush.setVapidDetails(VAPID_SUBJECT || 'mailto:homework@example.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload, { TTL: 10 * 60, urgency: 'high' });
      return 'ok';
    } catch (e) {
      return e.statusCode === 404 || e.statusCode === 410 ? 'gone' : 'error';
    }
  },
};

function db() {
  if (!deps.sql) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new HttpError(503, 'Set DATABASE_URL (add a Neon Postgres database in Vercel → Storage).');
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
  })().catch(e => { tablesReady = null; throw e; });
  await tablesReady;
  return run(strings, ...values);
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
