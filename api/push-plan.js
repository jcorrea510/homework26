// POST /api/push-plan { items: [{ at, kind?, title, body }], live? }
// Replaces the account's upcoming notifications with this list and wakes the
// runner that sends them. The app sends it every time the schedule changes
// and each time it opens; an empty list cancels them all. The app builds the
// list with planPushItems (shared/schedule.js), which already follows the
// user's notification settings, so nothing here needs to read them.
import { cleanItems, cleanLive, hostOf, HttpError, MAX_ITEMS, requireUser, route, savePlan } from './_lib.js';

export default route(['POST'], async (req) => {
  const uid = await requireUser(req);
  const raw = req.body?.items;
  if (!Array.isArray(raw) || raw.length > 2 * MAX_ITEMS) throw new HttpError(400, 'Expected a list of notifications.');
  // Live Activity (only for accounts that connected PushWard)
  const live = 'live' in (req.body || {}) ? cleanLive(req.body.live) : undefined;
  return { ok: true, ...(await savePlan(uid, cleanItems(raw), live, hostOf(req))) };
});
