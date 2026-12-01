// POST /api/push-plan { items: [{ at, title, body }] }
// Replaces the account's upcoming notifications with this list and wakes the
// runner that sends them. The app sends it every time the schedule changes
// and each time it opens; an empty list cancels them all.
import { cleanLive, deps, hostOf, HttpError, requireUser, route, sql, syncLive } from './_lib.js';

const MAX_ITEMS = 40, MAX_AHEAD_MS = 18 * 3600 * 1000;

export default route(['POST'], async (req) => {
  const uid = await requireUser(req);
  const raw = req.body?.items;
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS) throw new HttpError(400, 'Expected a list of notifications.');
  const now = Date.now();
  const items = raw.filter(i => Number.isFinite(i?.at) && i.at > now - 60000 && i.at < now + MAX_AHEAD_MS
    && typeof i.title === 'string' && typeof i.body === 'string')
    .map(i => ({ at: new Date(i.at).toISOString(), title: i.title.slice(0, 80), body: i.body.slice(0, 200) }));

  // Live Activity (only for accounts that connected PushWard)
  const live = 'live' in (req.body || {}) ? cleanLive(req.body.live) : undefined;
  const [hasLive] = await sql`SELECT 1 FROM hh_live WHERE uid = ${uid}`;
  if (hasLive && live !== undefined) {
    await sql`UPDATE hh_live SET desired = ${live ? JSON.stringify(live) : null}::jsonb, updated_at = now() WHERE uid = ${uid}`;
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
  const result = hasLive && live !== undefined ? await syncLive(uid) : { live: 'off' };
  if (items.length) await deps.kick(hostOf(req));   // wake the runner (api/tick.js)
  return { ok: true, queued: items.length, ...result };
});
