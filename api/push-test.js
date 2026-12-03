// POST /api/push-test { endpoint? }: sends a test notification right away, to this
// device (endpoint) or, without one, to every device on the account. Answers
// { sent, gone, failed } (gone devices are forgotten), or { missing: true } when the
// server doesn't know this device (the app registers it again and retries).
// One test per account every 10 seconds.
import { deps, HttpError, requireUser, route, sql } from './_lib.js';

const TEST_GAP_MS = 10 * 1000;
const TEST_PAYLOAD = JSON.stringify({
  title: 'Test notification',
  body: "Notifications are working. You'll get these even with Homework Hub closed.",
  tag: 'hh-test',
});

export default route(['POST'], async (req) => {
  const uid = await requireUser(req);
  const endpoint = req.body?.endpoint;
  if (endpoint != null && (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 2000)) {
    throw new HttpError(400, 'That device address looks wrong.');
  }

  const subs = endpoint
    ? await sql`SELECT endpoint, p256dh, auth FROM hh_push_subs WHERE uid = ${uid} AND endpoint = ${endpoint}`
    : await sql`SELECT endpoint, p256dh, auth FROM hh_push_subs WHERE uid = ${uid}`;
  if (!subs.length) return { sent: 0, gone: 0, failed: 0, missing: true };

  // Claim this account's slot: only one test per TEST_GAP_MS (a row in hh_settings, so it holds across instances)
  const now = Date.now();
  const [ok] = await sql`INSERT INTO hh_settings (key, value) VALUES (${'push-test:' + uid}, ${String(now)})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    WHERE hh_settings.value::bigint <= ${now - TEST_GAP_MS} RETURNING key`;
  if (!ok) throw new HttpError(429, 'Wait a few seconds before sending another test.');

  let sent = 0, gone = 0, failed = 0;
  for (const sub of subs) {
    const r = await deps.send(sub, TEST_PAYLOAD);
    if (r === 'ok') sent++;
    else if (r === 'gone') { gone++; await sql`DELETE FROM hh_push_subs WHERE endpoint = ${sub.endpoint}`; }
    else failed++;
  }
  return { sent, gone, failed };
});
