// POST /api/push-plan { items: [{ at, title, body }] }
// Replaces the account's upcoming notifications with this list and wakes the
// runner that sends them. The app sends it every time the schedule changes
// and each time it opens; an empty list cancels them all.
import { deps, hostOf, HttpError, requireUser, route, sql } from './_lib.js';

const MAX_ITEMS = 40, MAX_AHEAD_MS = 18 * 3600 * 1000;

export default route(['POST'], async (req) => {
  const uid = await requireUser(req);
  const raw = req.body?.items;
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS) throw new HttpError(400, 'Expected a list of notifications.');
  const now = Date.now();
  const items = raw.filter(i => Number.isFinite(i?.at) && i.at > now - 60000 && i.at < now + MAX_AHEAD_MS
    && typeof i.title === 'string' && typeof i.body === 'string')
    .map(i => ({ at: new Date(i.at).toISOString(), title: i.title.slice(0, 80), body: i.body.slice(0, 200) }));

  await sql`DELETE FROM hh_push_queue WHERE uid = ${uid}`;
  if (items.length) {
    await sql`INSERT INTO hh_push_queue (uid, at, title, body)
      SELECT ${uid}, x.at, x.title, x.body
      FROM jsonb_to_recordset(${JSON.stringify(items)}::jsonb) AS x(at timestamptz, title text, body text)`;
  }
  if (items.length) await deps.kick(hostOf(req));   // wake the runner (api/tick.js)
  return { ok: true, queued: items.length };
});
