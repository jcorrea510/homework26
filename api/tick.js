// GET or POST /api/tick: send every notification that's due. Hit it once a
// minute from cron-job.org with the header `Authorization: Bearer <TICK_SECRET>`
// (or ?key=<TICK_SECRET> on the URL).
import { timingSafeEqual } from 'node:crypto';
import { deps, HttpError, route, sql } from './_lib.js';

// Anything this late (the cron was down, say) is dropped instead of sent.
const STALE_MINUTES = 10;

function secretMatches(given, expected) {
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default route(['GET', 'POST'], async (req) => {
  const secret = process.env.TICK_SECRET;
  if (!secret) throw new HttpError(503, 'Set TICK_SECRET to turn on /api/tick.');
  const given = (req.headers.authorization || '').replace(/^Bearer /, '') || String(req.query?.key || '');
  if (!secretMatches(given, secret)) throw new HttpError(401, 'Wrong tick secret.');

  // Deleting first means two overlapping ticks can never send the same one twice.
  const due = await sql`DELETE FROM hh_push_queue WHERE at <= now() RETURNING uid, title, body,
    at > now() - make_interval(mins => ${STALE_MINUTES}) AS fresh`;

  let sent = 0, gone = 0;
  for (const n of due.filter(d => d.fresh)) {
    const subs = await sql`SELECT endpoint, p256dh, auth FROM hh_push_subs WHERE uid = ${n.uid}`;
    const payload = JSON.stringify({ title: n.title, body: n.body, tag: 'hh-schedule' });
    for (const sub of subs) {
      const result = await deps.send(sub, payload);
      if (result === 'ok') sent++;
      if (result === 'gone') { gone++; await sql`DELETE FROM hh_push_subs WHERE endpoint = ${sub.endpoint}`; }
    }
  }
  return { due: due.length, sent, removedDevices: gone };
});
