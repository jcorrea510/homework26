// POST /api/live-action { a: 'done' | 'plus5', task }
// GET  /api/live-action -> { ready } (is FIREBASE_SERVICE_ACCOUNT set up right?)
// Called silently by the Done and +5 min buttons on the Lock Screen card
// (PushWard fires it from the widget; no app or page opens). The card sends
// the account's action token as a Bearer header: it is not a sign-in, it can
// only do these two things to the task the card is showing.
//
// It makes the same change the app's own Done / +5 min would, in Firestore,
// then rebuilds the notification plan and the Lock Screen card from it, with
// the user's notification settings (settings.notify, read with the rest). If
// the app is open it sees the change through its usual live listener.
import { applyAction, computeSchedule, planLive, planPushItems } from './_schedule.js';
import { checkAccess, commitAction, loadState, safeId } from './_fire.js';
import { cleanItems, hostOf, HttpError, route, savePlan, sql, syncLive } from './_lib.js';

export default route(['GET', 'POST'], async (req) => {
  // GET: a setup check (no token, no data): can the server sign in to Firestore?
  if (req.method === 'GET') {
    try { return { ready: await checkAccess() }; }
    catch (e) { return { ready: false, problem: e instanceof HttpError ? e.message : 'Google sign-in for Firestore failed.' }; }
  }
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!token || token.length > 100) throw new HttpError(401, 'Missing token.');
  const [row] = await sql`SELECT uid, desired FROM hh_live WHERE action_token = ${token}`;
  if (!row) throw new HttpError(401, 'Unknown token.');

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const a = body?.a, taskId = body?.task;
  if (!['done', 'plus5'].includes(a) || !safeId(taskId)) throw new HttpError(400, 'Expected { a: "done" | "plus5", task }.');

  const uid = row.uid;
  const desired = row.desired || {};
  const tz = desired.tz || undefined;
  const colors = Object.fromEntries((desired.steps || []).filter(s => s.id).map(s => [s.id, s.color]));

  // Read, apply, write; if the schedule changed under us (the app saved at the
  // same moment), read again and redo it once.
  let result = null, state = null;
  for (let attempt = 0; attempt < 2 && !result; attempt++) {
    state = await loadState(uid);
    const change = applyAction(a, taskId, { ...state, tz });
    if (!change) break;                                   // the card was out of date
    if (await commitAction(uid, { ...change, taskId }, state.scheduleUpdateTime)) result = change;
  }

  if (!result) {
    // Nothing changed: just put the card right, in case it was showing an old task
    await sql`UPDATE hh_live SET sent_sig = 'stale' WHERE uid = ${uid}`;
    const live = await syncLive(uid);
    return { ok: false, reason: 'stale', ...live };
  }

  const now = Date.now();
  const info = computeSchedule(result.tasks, result.meta, state.defaultMinutes, now);
  const live = planLive(info, result.meta, { tz, colors });
  const items = cleanItems(planPushItems(info, result.meta, now, tz, state.notify), now);
  return { ok: true, did: a, ...(await savePlan(uid, items, live, hostOf(req), now)) };
});
