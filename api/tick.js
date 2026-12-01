// GET or POST /api/tick: called once a minute by cron-job.org with the header
// `Authorization: Bearer <TICK_SECRET>` (or ?key=<TICK_SECRET> on the URL).
//
// A once-a-minute ping alone would make notifications up to a minute late, so
// each tick looks ahead: anything due before the next tick is held and sent at
// its exact second. The reply goes back to the cron right away; the waiting
// happens in the background (Vercel's waitUntil keeps the function alive).
import { timingSafeEqual } from 'node:crypto';
import { deps, HttpError, route, sql } from './_lib.js';

// Look a bit past the next tick so a late cron never leaves a gap. Two ticks
// may both pick up a notification; whichever deletes its row first sends it,
// so if one tick hits Vercel's 60-second limit before its moment, the next
// tick covers it.
const LOOKAHEAD_MS = 65 * 1000;
// Anything this late (the cron was down, say) is dropped instead of sent.
const STALE_MINUTES = 10;

const sleep = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));

function secretMatches(given, expected) {
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function sendOne(n) {
  await sleep(new Date(n.at).getTime() - Date.now());
  // Deleting by id at send time: if the schedule changed in the meantime the
  // row was replaced, so nothing goes out, and two ticks can't both send it.
  const [row] = await sql`DELETE FROM hh_push_queue WHERE id = ${n.id} RETURNING uid, title, body`;
  if (!row) return { sent: 0, gone: 0 };
  const subs = await sql`SELECT endpoint, p256dh, auth FROM hh_push_subs WHERE uid = ${row.uid}`;
  const payload = JSON.stringify({ title: row.title, body: row.body, tag: 'hh-schedule' });
  let sent = 0, gone = 0;
  for (const sub of subs) {
    const result = await deps.send(sub, payload);
    if (result === 'ok') sent++;
    if (result === 'gone') { gone++; await sql`DELETE FROM hh_push_subs WHERE endpoint = ${sub.endpoint}`; }
  }
  return { sent, gone };
}

export default route(['GET', 'POST'], async (req) => {
  const secret = process.env.TICK_SECRET;
  if (!secret) throw new HttpError(503, 'Set TICK_SECRET to turn on /api/tick.');
  const given = (req.headers.authorization || '').replace(/^Bearer /, '') || String(req.query?.key || '');
  if (!secretMatches(given, secret)) throw new HttpError(401, 'Wrong tick secret.');

  const stale = await sql`DELETE FROM hh_push_queue
    WHERE at < now() - make_interval(mins => ${STALE_MINUTES}) RETURNING id`;
  const upcoming = await sql`SELECT id, at FROM hh_push_queue
    WHERE at < now() + make_interval(secs => ${LOOKAHEAD_MS / 1000}) ORDER BY at`;

  const work = Promise.all(upcoming.map(n => sendOne(n).catch(e => { console.error(e); return { sent: 0, gone: 0 }; })))
    .then(results => {
      const sent = results.reduce((s, r) => s + r.sent, 0);
      if (sent) console.log(`tick: sent ${sent} notification(s)`);
      return results;
    });
  deps.waitUntil(work);

  return { upcoming: upcoming.length, droppedStale: stale.length };
});
