// POST /api/push-unsubscribe { endpoint }: forget one device of the signed-in account
// (the user turned notifications off on it). Other devices keep theirs.
import { HttpError, requireUser, route, sql } from './_lib.js';

export default route(['POST'], async (req) => {
  const uid = await requireUser(req);
  const endpoint = req.body?.endpoint;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 2000) {
    throw new HttpError(400, 'That device address looks wrong.');
  }
  const gone = await sql`DELETE FROM hh_push_subs WHERE uid = ${uid} AND endpoint = ${endpoint} RETURNING endpoint`;
  return { ok: true, removed: gone.length };
});
