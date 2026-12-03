// Firestore from the server, for the Lock Screen buttons.
//
// Signs in as the Firebase service account in the FIREBASE_SERVICE_ACCOUNT
// env var (the JSON file from Firebase → Project settings → Service
// accounts) and talks to Firestore's REST API. jose is already a dependency,
// so this adds nothing heavy to the function's cold start. The key is never
// logged or sent anywhere but Google's token endpoint.
import { importPKCS8, SignJWT } from 'jose';
import { HttpError } from './_lib.js';
import { normalizeNotify } from './_schedule.js';

const PROJECT = 'thelog26hw';
const APP_ID = 'default-app-id';   // index.html uses this when no __app_id is set
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

/**
 * The service account from FIREBASE_SERVICE_ACCOUNT. Accepts the JSON file as
 * pasted, with real line breaks inside the key, wrapped in quotes, or base64.
 * Errors say what shape the value has, never any of its content.
 */
function serviceAccount() {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) throw new HttpError(503, 'FIREBASE_SERVICE_ACCOUNT is empty or not set for this deployment.');
  const tries = [raw];
  // real line breaks inside the private key
  tries.push(raw.replace(/("private_key"\s*:\s*")([^"]*)"/, (m, k, v) => `${k}${v.replace(/\r?\n/g, '\\n')}"`));
  // pasted more than once, or with something after it: the first whole {...}
  const first = firstObject(raw);
  if (first && first !== raw) tries.push(first, first.replace(/("private_key"\s*:\s*")([^"]*)"/, (m, k, v) => `${k}${v.replace(/\r?\n/g, '\\n')}"`));
  // several copies run together, some missing their closing brace: try each copy on its own
  const copies = raw.split(/(?=\{\s*"type"\s*:)/).map(c => c.trim()).filter(Boolean);
  if (copies.length > 1) {
    for (const c of copies) tries.push(c, c.replace(/,?\s*$/, '') + '}');
  }
  if (!raw.startsWith('{')) {
    try { tries.push(Buffer.from(raw, 'base64').toString('utf8').trim()); } catch { /* not base64 */ }
  }
  for (const t of tries) {
    let v;
    try { v = JSON.parse(t); } catch { continue; }
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { continue; } }   // pasted in quotes
    if (v && typeof v === 'object') return v;
  }
  const shape = raw.startsWith('{') ? 'starts with { but is not valid JSON (cut off?)'
    : raw.startsWith('"') ? 'is in quotes but is not valid JSON' : 'is not JSON';
  const keys = (raw.match(/"private_key"/g) || []).length;
  // Where it breaks, as a position and the kind of character there (never the text itself)
  let where = '';
  const target = first || raw;
  try { JSON.parse(target); } catch (e) {
    const m = String(e.message).match(/position (\d+)/);
    if (m) {
      const pos = +m[1], ch = target[pos] ?? '';
      const kind = ch === '' ? 'the end' : /\s/.test(ch) ? (ch === '\n' || ch === '\r' ? 'a line break' : 'a space or tab')
        : /["'‘’“”]/.test(ch) ? (ch === '"' ? 'a straight quote' : 'a curly or single quote')
        : /[{}[\],:]/.test(ch) ? `"${ch}"` : /\\/.test(ch) ? 'a backslash' : 'a letter or digit';
      where = `, breaks at character ${pos} of ${target.length} at ${kind}`;
    }
  }
  throw new HttpError(503, `FIREBASE_SERVICE_ACCOUNT ${shape} (${raw.length} characters, ${keys} private_key field${keys === 1 ? '' : 's'}, first {...} ${first ? first.length + ' long' : 'never closes'}${where}).`);
}

/** The first complete top-level {...} in the text, or null. */
function firstObject(text) {
  if (text[0] !== '{') return null;
  let depth = 0, inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(0, i + 1);
  }
  return null;
}

let cached = null;   // { token, exp }
let pending = null;  // one sign-in at a time, even when reads go out together

function accessToken() {
  if (cached && cached.exp > Date.now() + 60000) return Promise.resolve(cached.token);
  pending ??= signIn().finally(() => { pending = null; });
  return pending;
}

async function signIn() {
  const sa = serviceAccount();
  if (!sa.client_email || !sa.private_key) throw new HttpError(503, 'FIREBASE_SERVICE_ACCOUNT has no client_email or private_key.');
  let key;
  try { key = await importPKCS8(String(sa.private_key).replace(/\\n/g, '\n'), 'RS256'); }
  catch { throw new HttpError(503, 'FIREBASE_SERVICE_ACCOUNT has a private_key that is not a valid key.'); }
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/datastore' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(sa.client_email).setSubject(sa.client_email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now).setExpirationTime(now + 3600)
    .sign(key);
  const r = await fetchy('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new HttpError(502, `Google refused the service account (${r.status} ${String(j.error || '').slice(0, 40)}).`);
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

/** True when the service account can sign in to Google (reads nothing). */
export async function checkAccess() { await accessToken(); return true; }

/** Swappable so tests can point Firestore and Google at a stand-in. */
export const fireDeps = { fetch: (...a) => fetch(...a) };
const fetchy = (...a) => fireDeps.fetch(...a);

async function api(path, body) {
  const r = await fetchy(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => null);
  return { ok: r.ok, status: r.status, json: j };
}

/* ---- Firestore's typed values <-> plain JS, as the web SDK stores them ---- */

export function decode(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return new Date(v.timestampValue).getTime();
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
  return null;
}
export const decodeFields = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, decode(v)]));

export function encode(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isSafeInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === 'string') return { stringValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(encode) } };
  return { mapValue: { fields: encodeFields(x) } };
}
export const encodeFields = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, encode(v)]));

/** Field path segment, quoted when it isn't a plain identifier (task ids are UUIDs). */
const seg = s => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? s : '`' + s.replace(/[\\`]/g, c => '\\' + c) + '`');

/** Ids we put in a path: Firebase uids and the app's task UUIDs never need more than this. */
export const safeId = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(s);
const userPath = uid => {
  if (!safeId(uid)) throw new HttpError(400, 'Bad account id.');
  return `artifacts/${APP_ID}/users/${uid}`;
};
const docName = rel => `projects/${PROJECT}/databases/(default)/documents/${rel}`;

/** Everything a button needs: tonight's tasks, the schedule doc, the user's default length and notification settings. */
export async function loadState(uid) {
  const base = userPath(uid);
  const [settings, schedule, tasks] = await Promise.all([
    api(`/${base}/data/settings`),
    api(`/${base}/data/schedule`),
    api(`/${base}:runQuery`, {
      structuredQuery: {
        from: [{ collectionId: 'tasks' }],
        where: { fieldFilter: { field: { fieldPath: 'isTonight' }, op: 'EQUAL', value: { booleanValue: true } } },
      },
    }),
  ]);
  for (const r of [settings, schedule]) if (!r.ok && r.status !== 404) throw new Error(`Firestore read failed (${r.status})`);
  if (!tasks.ok) throw new Error(`Firestore query failed (${tasks.status})`);
  const s = settings.ok ? decodeFields(settings.json.fields) : {};
  const d = schedule.ok ? decodeFields(schedule.json.fields) : {};
  return {
    defaultMinutes: Number(s.defaultMinutes) || 30,
    notify: normalizeNotify(s.notify),   // settings.notify, untrusted: unknown keys dropped, defaults filled in
    meta: {
      startAt: d.startAt ?? null, shiftMs: d.shiftMs || 0,
      breakStartedAt: d.breakStartedAt ?? null, completions: d.completions || {},
    },
    scheduleUpdateTime: schedule.ok ? schedule.json.updateTime : null,
    tasks: (tasks.json || []).filter(x => x.document).map(x => ({
      id: x.document.name.split('/').pop(), ...decodeFields(x.document.fields),
    })),
  };
}

/**
 * Writes a button's result in one atomic commit. The schedule doc is only
 * written if nobody changed it since we read it (otherwise false: read again).
 */
export async function commitAction(uid, change, scheduleUpdateTime) {
  const base = userPath(uid);
  if (!safeId(change.taskId)) throw new HttpError(400, 'Bad task id.');
  const writes = [];
  if (change.schedule) {
    writes.push({
      update: { name: docName(`${base}/data/schedule`), fields: encodeFields(change.schedule) },
      currentDocument: scheduleUpdateTime ? { updateTime: scheduleUpdateTime } : { exists: false },
    });
  }
  if (change.history) {
    writes.push({
      update: {
        name: docName(`${base}/history/${change.history.day}`),
        fields: { entries: { mapValue: { fields: { [change.taskId]: encode(change.history.entry) } } } },
      },
      updateMask: { fieldPaths: [`entries.${seg(change.taskId)}`] },
    });
  }
  writes.push({
    update: { name: docName(`${base}/tasks/${change.taskId}`), fields: encodeFields(change.taskPatch) },
    updateMask: { fieldPaths: Object.keys(change.taskPatch).map(seg) },
    currentDocument: { exists: true },
  });
  const r = await api(':commit', { writes });
  if (r.ok) return true;
  if (r.status === 400 || r.status === 409 || r.status === 412) {
    const status = r.json?.error?.status;
    if (status === 'FAILED_PRECONDITION' || status === 'ABORTED' || r.status === 409) return false;
  }
  throw new Error(`Firestore write failed (${r.status} ${r.json?.error?.status || ''})`);
}
