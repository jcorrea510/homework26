// Integration tests for the notification server: api/live-action (Lock Screen
// Done / +5 min), api/push-plan and api/tick, against a throwaway local
// Postgres and in-memory stand-ins for Firestore, Google sign-in and PushWard.
// They prove that when the server recomputes the plan itself it follows the
// user's notification settings (settings.notify), and that the queue and the
// runner carry the new kinds through. Nothing here touches the network.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { connect, pgUnavailable, startPostgres } from './_pg.js';
import { call, makeFirestore, makePushward, makeServiceAccount } from './_standins.js';
import { computeSchedule, fmtClock, planLive } from '../../shared/schedule.js';
import { deps, liveView, MAX_ITEMS, sql } from '../../api/_lib.js';
import { fireDeps } from '../../api/_fire.js';
import liveAction from '../../api/live-action.js';
import pushPlan from '../../api/push-plan.js';
import pushTest from '../../api/push-test.js';
import pushUnsubscribe from '../../api/push-unsubscribe.js';
import tick from '../../api/tick.js';

const MIN = 60000;
const UID = 'user_1';
const TOKEN = 'action-token-for-tests-0123456789';
const TZ = 'America/Los_Angeles';
const BASE = `artifacts/default-app-id/users/${UID}`;
const skip = pgUnavailable() || false;   // a reason string skips the suite

describe('notification server', { skip }, () => {
  let pg, db, firestore, pushward;
  const kicks = [], sent = [], background = [];

  before(async () => {
    pg = await startPostgres();
    db = await connect(pg.port);
    const sa = makeServiceAccount();
    process.env.FIREBASE_SERVICE_ACCOUNT = sa.json;
    process.env.SITE_HOST = 'hh.test';
    firestore = makeFirestore(sa.publicPem);
    fireDeps.fetch = firestore.fetch;
    Object.assign(deps, {
      sql: db,
      waitUntil: p => { background.push(p); },
      kick: async host => { kicks.push(host); },
      send: async (sub, payload) => { sent.push({ endpoint: sub.endpoint, ...JSON.parse(payload) }); return 'ok'; },
      verifyUser: async token => { if (token !== 'id-token') throw new Error('bad'); return UID; },
    });
    await sql`SELECT 1`;                       // creates the tables
  });

  after(async () => {
    await Promise.allSettled(background);
    await db?.close();
    pg?.stop();
  });

  beforeEach(async () => {
    await sql`TRUNCATE hh_push_queue, hh_live, hh_push_subs, hh_runner`;
    await sql`DELETE FROM hh_settings WHERE key LIKE 'push-test:%'`;
    pushward = makePushward();
    deps.fetch = pushward.fetch;
    firestore.docs.clear();
    kicks.length = sent.length = 0;
  });

  /** Puts tonight's schedule in Firestore and a Lock Screen card that is up to date with it. */
  async function seed({ notify, startAt, breakStartedAt = null, list = [['Math', 20], ['Essay', 30], ['Vocab', 3]] }) {
    const tasks = list.map(([name, time], i) => ({ id: `t${i}`, name, time, cls: 'Custom', isTonight: true, orderIndex: i, done: false }));
    const settings = { defaultMinutes: 30, theme: 'dark' };
    if (notify !== undefined) settings.notify = notify;
    firestore.put(`${BASE}/data/settings`, settings);
    const meta = { startAt, shiftMs: 0, breakStartedAt, completions: {} };
    firestore.put(`${BASE}/data/schedule`, meta);
    for (const { id, ...t } of tasks) firestore.put(`${BASE}/tasks/${id}`, t);
    const desired = planLive(computeSchedule(tasks, meta, 30, Date.now()), meta, { tz: TZ });
    const sig = liveView(desired, Date.now(), TOKEN).sig;
    await sql`INSERT INTO hh_live (uid, key, desired, sent_sig, action_token)
      VALUES (${UID}, 'pw-key', ${JSON.stringify(desired)}::jsonb, ${sig}, ${TOKEN})`;
    return tasks;
  }

  const tap = (a, task) => call(liveAction, { headers: { authorization: `Bearer ${TOKEN}` }, body: { a, task } });
  const queue = async () => (await sql`SELECT kind, at, title, body FROM hh_push_queue WHERE uid = ${UID} ORDER BY at, id`)
    .map(r => ({ kind: r.kind, at: r.at.getTime(), title: r.title, body: r.body }));
  const patches = () => pushward.calls.filter(c => c.method === 'PATCH');
  const clock = ms => fmtClock(ms, TZ);

  test('+5 min: the recomputed plan uses the saved warning length and leaves out "Next up"', async () => {
    const startAt = Date.now() - 5 * MIN;
    await seed({ notify: { warnMinutes: 10, nextUp: false }, startAt });
    const r = await tap('plus5', 't0');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.ok, true);
    assert.equal(firestore.get(`${BASE}/tasks/t0`).time, 25);
    // Math 0-25, Essay 25-55, Vocab 55-58 (minutes after the start)
    const at = m => startAt + m * MIN;
    assert.deepEqual(await queue(), [
      { kind: 'warn', at: at(15), title: '10 minutes left', body: `Wrap up Math — time's up at ${clock(at(25))}.` },
      { kind: 'end', at: at(25), title: "Time's up", body: 'You should be done with Math.' },
      { kind: 'warn', at: at(45), title: '10 minutes left', body: `Wrap up Essay — time's up at ${clock(at(55))}.` },
      { kind: 'end', at: at(55), title: "Time's up", body: 'You should be done with Essay.' },
      { kind: 'end', at: at(58), title: "Time's up", body: 'You should be done with Vocab.' },   // 3 min: no warning
    ]);
    assert.equal(patches().length, 1, 'one card update for the new length');
    assert.deepEqual(kicks, ['hh.test']);
  });

  test('Done with every alert turned off queues nothing, but still moves the card on', async () => {
    await seed({ notify: { start: false, warn: false, end: false }, startAt: Date.now() - 5 * MIN });
    const r = await tap('done', 't0');
    assert.equal(r.body.ok, true);
    assert.equal(r.body.queued, 0);
    assert.deepEqual(await queue(), []);
    assert.equal(firestore.get(`${BASE}/tasks/t0`).done, true);
    assert.equal(patches().length, 1);
    assert.equal(patches()[0].body.content.state, 'Essay');
  });

  test('On a break: only "Break\'s over", at the saved break length, and none when it\'s off', async () => {
    const breakStartedAt = Date.now() - 2 * MIN;
    await seed({ notify: { breakMinutes: 5 }, startAt: Date.now() - 10 * MIN, breakStartedAt });
    let r = await tap('plus5', 't0');
    assert.equal(r.body.ok, true);
    assert.deepEqual(await queue(), [
      { kind: 'break', at: breakStartedAt + 5 * MIN, title: "Break's over", body: 'Back to Math.' },
    ]);
    // Turn the reminder off in the app's settings; the next tap reads it
    firestore.put(`${BASE}/data/settings`, { defaultMinutes: 30, notify: { breakEnd: false } });
    r = await tap('plus5', 't0');
    assert.equal(r.body.ok, true);
    assert.deepEqual(await queue(), []);
    assert.equal(firestore.get(`${BASE}/tasks/t0`).time, 30);
    // While on a break the card shows "On break" without a clock; the two length changes are two updates
    assert.equal(patches().length, 2);
    assert.match(patches()[1].body.content.state, /^On break/);
  });

  test('Done during a break ends it: regular items for the next task, no break reminder', async () => {
    await seed({ notify: {}, startAt: Date.now() - 10 * MIN, breakStartedAt: Date.now() - MIN });
    const r = await tap('done', 't0');
    assert.equal(r.body.ok, true);
    const schedule = firestore.get(`${BASE}/data/schedule`);
    assert.equal(schedule.breakStartedAt, null);
    const doneAt = schedule.completions.t0.endedAt;      // Essay starts now, Vocab after it
    assert.deepEqual((await queue()).map(i => [i.kind, (i.at - doneAt) / MIN, i.title, i.body]), [
      ['warn', 25, '5 minutes left', `Wrap up Essay — time's up at ${clock(doneAt + 30 * MIN)}.`],
      ['end', 30, "Time's up", 'You should be done with Essay. Next up: Vocab.'],
      ['end', 33, "Time's up", "You should be done with Vocab. That's everything for tonight."],
    ]);
    assert.ok(firestore.get(`${BASE}/history/${new Date(doneAt).toLocaleDateString('en-CA', { timeZone: TZ })}`).entries.t0);
  });

  test('Missing or malformed settings fall back to the defaults', async () => {
    const startAt = Date.now() - 5 * MIN;
    await seed({ startAt });                                          // no notify at all
    await tap('plus5', 't0');
    const defaults = await queue();
    assert.deepEqual(defaults.map(i => i.kind), ['warn', 'end', 'warn', 'end', 'end']);
    assert.equal(defaults[0].title, '5 minutes left');
    assert.equal(defaults[1].body, 'You should be done with Math. Next up: Essay.');

    await sql`TRUNCATE hh_push_queue, hh_live`;
    firestore.docs.clear();
    await seed({ notify: { warn: 'no', warnMinutes: 7, end: 0, start: false, hack: { $gt: 1 } }, startAt });
    await tap('plus5', 't0');
    const odd = await queue();
    assert.deepEqual(odd.map(i => i.kind), ['warn', 'end', 'warn', 'end', 'end']);   // junk -> on; 7 -> 5
    assert.equal(odd[0].at, startAt + 20 * MIN);                                     // Math is 25 min now: warn at 20
  });

  test('A stale card (not the current task) changes nothing', async () => {
    await seed({ notify: {}, startAt: Date.now() - 5 * MIN });
    await sql`INSERT INTO hh_push_queue (uid, at, title, body, kind) VALUES (${UID}, now() + interval '1 hour', 'Keep', 'me', 'end')`;
    const r = await tap('done', 't1');
    assert.equal(r.body.ok, false);
    assert.equal(r.body.reason, 'stale');
    assert.deepEqual((await queue()).map(i => i.title), ['Keep']);
    assert.equal(firestore.get(`${BASE}/tasks/t1`).done, false);
  });

  test('push-plan stores the kinds the app sends (and only those), up to the limit, without touching the card', async () => {
    await seed({ notify: {}, startAt: Date.now() - 5 * MIN });
    const desired = (await sql`SELECT desired FROM hh_live WHERE uid = ${UID}`)[0].desired;
    const now = Date.now();
    const kinds = ['start', 'warn', 'end', 'break', 'live', 'bogus', undefined];
    const items = Array.from({ length: 70 }, (_, i) => ({ at: now + (i + 1) * MIN, kind: kinds[i % kinds.length], title: `N${i}`, body: 'b' }));
    const r = await call(pushPlan, { headers: { authorization: 'Bearer id-token' }, body: { items, live: desired } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.queued, 70);
    assert.equal(r.body.live, 'unchanged');
    assert.equal(pushward.calls.length, 0, 'same card: no PushWard update');
    const stored = await queue();
    assert.deepEqual(stored.slice(0, 7).map(i => i.kind), ['start', 'warn', 'end', 'break', 'push', 'push', 'push']);

    const tooMany = Array.from({ length: 2 * MAX_ITEMS + 1 }, (_, i) => ({ at: now + MIN, title: `N${i}`, body: 'b' }));
    const bad = await call(pushPlan, { headers: { authorization: 'Bearer id-token' }, body: { items: tooMany } });
    assert.equal(bad.status, 400);
    const anon = await call(pushPlan, { body: { items: [] } });
    assert.equal(anon.status, 401);
  });

  test('tick sends a due warning to each device, with its kind, once', async () => {
    await sql`INSERT INTO hh_push_subs (endpoint, uid, p256dh, auth) VALUES ('https://push.test/a', ${UID}, 'k', 'x'), ('https://push.test/b', ${UID}, 'k', 'x')`;
    await sql`INSERT INTO hh_push_queue (uid, at, title, body, kind)
      VALUES (${UID}, now() - interval '1 second', '5 minutes left', 'Wrap up Math', 'warn')`;
    const r = await call(tick, { method: 'POST' });
    assert.deepEqual(r.body, { started: true });
    await Promise.all(background.splice(0));
    assert.deepEqual(sent.map(s => [s.endpoint, s.title, s.body, s.tag, s.kind]), [
      ['https://push.test/a', '5 minutes left', 'Wrap up Math', 'hh-schedule', 'warn'],
      ['https://push.test/b', '5 minutes left', 'Wrap up Math', 'hh-schedule', 'warn'],
    ]);
    assert.deepEqual(await queue(), []);
    assert.deepEqual(kicks, [], 'nothing left: the runner stops');
  });

  /* --- This device: test notification and turning one device off (Settings › Notifications) --- */

  const AUTH = { authorization: 'Bearer id-token' };
  async function addDevices(...rows) {
    for (const [endpoint, uid = UID] of rows) {
      await sql`INSERT INTO hh_push_subs (endpoint, uid, p256dh, auth) VALUES (${endpoint}, ${uid}, 'k', 'x')`;
    }
  }
  const endpoints = async () => (await sql`SELECT endpoint, uid FROM hh_push_subs ORDER BY endpoint`).map(r => `${r.uid} ${r.endpoint}`);

  test('push-test sends one test to this device right away, and only one per 10 seconds', async () => {
    await addDevices(['https://push.test/phone'], ['https://push.test/mac'], ['https://push.test/other', 'user_2']);
    const r = await call(pushTest, { headers: AUTH, body: { endpoint: 'https://push.test/phone' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { sent: 1, gone: 0, failed: 0 });
    assert.deepEqual(sent.map(s => [s.endpoint, s.title, s.tag]), [['https://push.test/phone', 'Test notification', 'hh-test']]);
    assert.match(sent[0].body, /working/);

    const again = await call(pushTest, { headers: AUTH, body: { endpoint: 'https://push.test/phone' } });
    assert.equal(again.status, 429);
    assert.equal(sent.length, 1, 'the second tap sends nothing');

    // Ten seconds later it works again; without an endpoint it goes to every device on the account (not other accounts)
    await sql`UPDATE hh_settings SET value = ${String(Date.now() - 11000)} WHERE key = ${'push-test:' + UID}`;
    const all = await call(pushTest, { headers: AUTH, body: {} });
    assert.deepEqual(all.body, { sent: 2, gone: 0, failed: 0 });
    assert.deepEqual(sent.slice(1).map(s => s.endpoint).sort(), ['https://push.test/mac', 'https://push.test/phone']);
  });

  test('push-test: a device the push service dropped is forgotten; an unknown device says missing and uses no slot', async () => {
    await addDevices(['https://push.test/old'], ['https://push.test/new']);
    const unknown = await call(pushTest, { headers: AUTH, body: { endpoint: 'https://push.test/nope' } });
    assert.deepEqual(unknown.body, { sent: 0, gone: 0, failed: 0, missing: true });
    // Another account's device is unknown to this one, too
    await addDevices(['https://push.test/theirs', 'user_2']);
    const theirs = await call(pushTest, { headers: AUTH, body: { endpoint: 'https://push.test/theirs' } });
    assert.equal(theirs.body.missing, true);

    const send = deps.send;
    deps.send = async sub => (sub.endpoint === 'https://push.test/old' ? 'gone' : 'ok');
    try {
      const r = await call(pushTest, { headers: AUTH, body: {} });
      assert.deepEqual(r.body, { sent: 1, gone: 1, failed: 0 });
    } finally { deps.send = send; }
    assert.deepEqual(await endpoints(), [`${UID} https://push.test/new`, 'user_2 https://push.test/theirs']);

    assert.equal((await call(pushTest, { body: {} })).status, 401);
    assert.equal((await call(pushTest, { headers: AUTH, body: { endpoint: 'http://x' } })).status, 400);
    assert.equal((await call(pushTest, { method: 'GET', headers: AUTH })).status, 405);
  });

  test('push-unsubscribe forgets only this device of this account', async () => {
    await addDevices(['https://push.test/phone'], ['https://push.test/mac'], ['https://push.test/phone2', 'user_2']);
    const r = await call(pushUnsubscribe, { headers: AUTH, body: { endpoint: 'https://push.test/phone' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { ok: true, removed: 1 });
    // Someone else's device can't be removed with this account
    const other = await call(pushUnsubscribe, { headers: AUTH, body: { endpoint: 'https://push.test/phone2' } });
    assert.deepEqual(other.body, { ok: true, removed: 0 });
    assert.deepEqual(await endpoints(), [`${UID} https://push.test/mac`, 'user_2 https://push.test/phone2']);

    // The runner now only reaches the device that's still on
    await sql`INSERT INTO hh_push_queue (uid, at, title, body, kind) VALUES (${UID}, now() - interval '1 second', '5 minutes left', 'Wrap up Math', 'warn')`;
    await call(tick, { method: 'POST' });
    await Promise.all(background.splice(0));
    assert.deepEqual(sent.map(s => s.endpoint), ['https://push.test/mac']);

    assert.equal((await call(pushUnsubscribe, { body: { endpoint: 'https://push.test/mac' } })).status, 401);
    assert.equal((await call(pushUnsubscribe, { headers: AUTH, body: {} })).status, 400);
  });
});
