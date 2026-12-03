// POST or GET /api/tick: the notification runner.
//
// The app starts it every time it sends a new plan (api/push-plan.js). It
// sends each notification at its exact second. A Vercel function can only
// run for a limited time, so every 45 seconds it hands off to a fresh copy
// of itself, and it stops once nothing is left to send. Only one copy works
// at a time (a lease row in the database), so starting it again while it's
// running does nothing.
import { randomUUID } from 'node:crypto';
import { deps, hostOf, route, sql, syncLive } from './_lib.js';

const HOP_MS = 45 * 1000;       // work per call, well under the 60-second limit
const LEASE_SECONDS = 75;       // if a copy dies, another can take over after this
const POLL_MS = 1000;           // re-check the queue this often, so plan changes count
const STALE_MINUTES = 10;       // anything this late is dropped instead of sent

const sleep = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));

async function sendOne(id) {
  // Deleting by id at send time: if the schedule changed in the meantime the
  // row was replaced, so nothing goes out, and nothing can go out twice.
  const [row] = await sql`DELETE FROM hh_push_queue WHERE id = ${id} RETURNING uid, title, body, kind`;
  if (!row) return;
  if (row.kind === 'live') { await syncLive(row.uid); return; }
  const subs = await sql`SELECT endpoint, p256dh, auth FROM hh_push_subs WHERE uid = ${row.uid}`;
  // One tag for all of them, so a newer one (say Time's up) replaces the last (5 minutes left)
  const payload = JSON.stringify({ title: row.title, body: row.body, tag: 'hh-schedule', kind: row.kind });
  for (const sub of subs) {
    if (await deps.send(sub, payload) === 'gone') {
      await sql`DELETE FROM hh_push_subs WHERE endpoint = ${sub.endpoint}`;
    }
  }
}

async function run(me, host) {
  const stopAt = Date.now() + HOP_MS;
  let handOff = false;
  try {
    await sql`DELETE FROM hh_push_queue WHERE at < now() - make_interval(mins => ${STALE_MINUTES})`;
    while (true) {
      const [next] = await sql`SELECT id, at FROM hh_push_queue ORDER BY at LIMIT 1`;
      if (!next) break;                                   // nothing left: stop
      const wait = new Date(next.at).getTime() - Date.now();
      if (wait <= 0) { await sendOne(next.id); continue; }
      if (Date.now() + Math.min(wait, POLL_MS) >= stopAt) { handOff = true; break; }
      await sleep(Math.min(wait, POLL_MS));
    }
  } catch (e) {
    console.error('Notification runner error:', e);
    handOff = true;                                       // try again from a fresh copy
  }
  await sql`UPDATE hh_runner SET lease_until = now() - interval '1 second' WHERE holder = ${me}`;
  // A plan can land just as this copy decides to stop; check once more.
  if (!handOff) handOff = (await sql`SELECT 1 FROM hh_push_queue LIMIT 1`).length > 0;
  if (handOff) await deps.kick(host);
}

export default route(['GET', 'POST'], async (req) => {
  const me = randomUUID();
  const [got] = await sql`INSERT INTO hh_runner (id, holder, lease_until)
    VALUES (1, ${me}, now() + make_interval(secs => ${LEASE_SECONDS}))
    ON CONFLICT (id) DO UPDATE SET holder = EXCLUDED.holder, lease_until = EXCLUDED.lease_until
    WHERE hh_runner.lease_until < now() RETURNING holder`;
  if (!got) return { running: true };
  deps.waitUntil(run(me, hostOf(req)));
  return { started: true };
});
