// POST /api/push-subscribe: remember this device for the signed-in account.
import { HttpError, requireUser, route, sql } from './_lib.js';

export default route(['POST'], async (req) => {
  const uid = await requireUser(req);
  const sub = req.body?.subscription;
  const endpoint = sub?.endpoint, p256dh = sub?.keys?.p256dh, auth = sub?.keys?.auth;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 2000
      || typeof p256dh !== 'string' || p256dh.length > 200 || typeof auth !== 'string' || auth.length > 100) {
    throw new HttpError(400, 'That push subscription looks wrong.');
  }
  await sql`INSERT INTO hh_push_subs (endpoint, uid, p256dh, auth) VALUES (${endpoint}, ${uid}, ${p256dh}, ${auth})
    ON CONFLICT (endpoint) DO UPDATE SET uid = EXCLUDED.uid, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`;
  return { ok: true };
});
