// /api/live-key: connect PushWard for the signed-in account.
//   GET                  -> { connected }
//   POST { key }         -> checks the key with PushWard, saves it, creates the activity
//   POST { key: '' }     -> disconnects (ends the card and forgets the key)
//   POST { test: true }  -> shows a one-minute test card, which then ends itself
// The key is stored on the server only and never sent back to the browser.
import { deps, ensureActivity, hostOf, HttpError, LIVE_SLUG, pushward, requireUser, route, sql } from './_lib.js';

export default route(['GET', 'POST'], async (req) => {
  const uid = await requireUser(req);
  if (req.method === 'GET') {
    const [row] = await sql`SELECT 1 FROM hh_live WHERE uid = ${uid}`;
    return { connected: !!row };
  }
  const body = req.body || {};

  if (body.test) {
    const [row] = await sql`SELECT key, desired FROM hh_live WHERE uid = ${uid}`;
    if (!row) throw new HttpError(400, 'Connect PushWard first.');
    const now = Date.now();
    const r = await pushward(row.key, 'PATCH', `/activities/${LIVE_SLUG}`, {
      state: 'ongoing',
      content: {
        template: 'steps', icon: 'book.closed', accent_color: 'blue',
        total_steps: 2, current_step: 1, step_labels: ['Test', 'Done'], step_weights: [1, 1],
        state: 'Homework Hub test', subtitle: 'This card ends in a minute', progress: 0,
        url_action: null, secondary_url_action: null,
        live_progress: true, start_date: Math.floor(now / 1000), end_date: Math.floor(now / 1000) + 60,
      },
    });
    if (!r.ok) throw new HttpError(502, r.status === 429 ? "PushWard's monthly limit is used up." : `PushWard said ${r.status}.`);
    // Afterwards, put the card back to whatever the schedule says (usually: gone)
    await sql`UPDATE hh_live SET sent_sig = 'test' WHERE uid = ${uid}`;
    await sql`INSERT INTO hh_push_queue (uid, at, title, body, kind) VALUES (${uid}, ${new Date(now + 75000).toISOString()}, '', '', 'live')`;
    await deps.kick(hostOf(req));
    return { ok: true };
  }

  const key = typeof body.key === 'string' ? body.key.trim() : null;
  if (key === null) throw new HttpError(400, 'Expected a key.');
  if (!key) {
    const [row] = await sql`DELETE FROM hh_live WHERE uid = ${uid} RETURNING key`;
    if (row) await pushward(row.key, 'PATCH', `/activities/${LIVE_SLUG}`, { state: 'ended' }).catch(() => {});
    return { connected: false };
  }
  if (key.length > 200 || /\s/.test(key)) throw new HttpError(400, "That doesn't look like a PushWard key.");
  const r = await ensureActivity(key);
  if (r.status === 401 || r.status === 403) throw new HttpError(400, 'PushWard rejected that key. Check that you copied all of it and that it can manage Live Activities.');
  if (!r.ok) throw new HttpError(502, `PushWard said ${r.status}. Try again in a minute.`);
  await sql`INSERT INTO hh_live (uid, key) VALUES (${uid}, ${key})
    ON CONFLICT (uid) DO UPDATE SET key = EXCLUDED.key, sent_sig = NULL, updated_at = now()`;
  return { connected: true };
});
