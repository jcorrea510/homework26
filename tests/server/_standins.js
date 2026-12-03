// Stand-ins for the outside services the api/ functions call, so the server
// tests need no network: Google's token endpoint, Firestore's REST API (the
// handful of calls api/_fire.js makes), and PushWard. Each records its calls.
import { generateKeyPairSync } from 'node:crypto';
import { importSPKI, jwtVerify } from 'jose';
import { decodeFields, encodeFields } from '../../api/_fire.js';

const FIRESTORE = 'https://firestore.googleapis.com/v1/projects/thelog26hw/databases/(default)/documents';
const DOC_PREFIX = 'projects/thelog26hw/databases/(default)/documents/';

/** A fresh service account (real RSA key) to put in FIREBASE_SERVICE_ACCOUNT. */
export function makeServiceAccount() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    json: JSON.stringify({
      type: 'service_account', project_id: 'thelog26hw', client_email: 'tests@thelog26hw.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }),
  };
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Splits a Firestore field path ("entries.`a-b`") into its segments. */
function segments(path) {
  const out = [];
  for (let i = 0; i < path.length;) {
    if (path[i] === '`') {
      let s = '';
      for (i++; path[i] !== '`'; i++) s += path[i] === '\\' ? path[++i] : path[i];
      out.push(s); i += 2;            // closing backtick and the dot
    } else {
      const j = path.indexOf('.', i);
      out.push(path.slice(i, j < 0 ? undefined : j)); i = j < 0 ? path.length : j + 1;
    }
  }
  return out;
}

/**
 * Firestore + Google sign-in, in memory. Documents are kept as Firestore
 * typed fields under their path relative to the database root.
 * `onCommit(writes)` may return a Response to answer a commit differently.
 */
export function makeFirestore(publicPem) {
  const docs = new Map();      // relPath -> { fields, updateTime }
  const calls = [];
  let clock = 0;
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++clock * 1000).toISOString();
  const fs = {
    docs, calls, onCommit: null,
    /** Sets a document from plain JS values (as the app's web SDK would store them). */
    put(rel, plain) { docs.set(rel, { fields: encodeFields(plain), updateTime: stamp() }); },
    get(rel) { const d = docs.get(rel); return d ? decodeFields(d.fields) : null; },
    async fetch(url, init = {}) {
      url = String(url);
      calls.push({ url, method: init.method || 'GET' });
      if (url === 'https://oauth2.googleapis.com/token') {
        const assertion = new URLSearchParams(String(init.body)).get('assertion');
        await jwtVerify(assertion, await importSPKI(publicPem, 'RS256'), { audience: 'https://oauth2.googleapis.com/token' });
        return json(200, { access_token: 'standin-token', expires_in: 3600 });
      }
      if (!url.startsWith(FIRESTORE)) throw new Error(`Unexpected request in a test: ${url}`);
      if (init.headers?.Authorization !== 'Bearer standin-token') return json(401, { error: { status: 'UNAUTHENTICATED' } });
      const rest = url.slice(FIRESTORE.length);
      const body = init.body ? JSON.parse(init.body) : null;

      if (rest === ':commit') {
        const override = await fs.onCommit?.(body.writes);
        if (override) return override;
        for (const w of body.writes) {                       // check every precondition first: all or nothing
          const rel = w.update.name.slice(DOC_PREFIX.length), cur = docs.get(rel), pre = w.currentDocument;
          if (pre && (('exists' in pre && !!cur !== pre.exists) || (pre.updateTime && cur?.updateTime !== pre.updateTime))) {
            return json(400, { error: { status: 'FAILED_PRECONDITION' } });
          }
        }
        for (const w of body.writes) {
          const rel = w.update.name.slice(DOC_PREFIX.length);
          if (!w.updateMask) { docs.set(rel, { fields: w.update.fields, updateTime: stamp() }); continue; }
          const fields = structuredClone(docs.get(rel)?.fields || {});
          for (const p of w.updateMask.fieldPaths) {
            const segs = segments(p);
            let src = { fields: w.update.fields }, dst = { fields };
            for (const [i, s] of segs.entries()) {
              const last = i === segs.length - 1;
              const v = src?.fields?.[s];
              if (last) { if (v === undefined) delete dst.fields[s]; else dst.fields[s] = v; break; }
              dst.fields[s] ??= { mapValue: { fields: {} } };
              dst = dst.fields[s].mapValue; dst.fields ??= {};
              src = v?.mapValue;
            }
          }
          docs.set(rel, { fields, updateTime: stamp() });
        }
        return json(200, { commitTime: stamp() });
      }
      if (rest.endsWith(':runQuery')) {
        const parent = rest.slice(1, -':runQuery'.length);
        const coll = body.structuredQuery.from[0].collectionId;
        const out = [...docs].filter(([rel, d]) => rel.startsWith(`${parent}/${coll}/`) && rel.split('/').length === parent.split('/').length + 2
            && d.fields.isTonight?.booleanValue === true)
          .map(([rel, d]) => ({ document: { name: DOC_PREFIX + rel, fields: d.fields, updateTime: d.updateTime } }));
        return json(200, out.length ? out : [{ readTime: stamp() }]);
      }
      const rel = rest.slice(1), d = docs.get(rel);
      return d ? json(200, { name: DOC_PREFIX + rel, fields: d.fields, updateTime: d.updateTime })
        : json(404, { error: { status: 'NOT_FOUND' } });
    },
  };
  return fs;
}

/** PushWard: answers every call with 200 and records it. */
export function makePushward() {
  const calls = [];
  return {
    calls,
    async fetch(url, init = {}) {
      url = String(url);
      if (!url.startsWith('https://api.pushward.app/')) throw new Error(`Unexpected request in a test: ${url}`);
      calls.push({ method: init.method, path: url.slice('https://api.pushward.app'.length), body: init.body ? JSON.parse(init.body) : null });
      return json(200, {});
    },
  };
}

/** A minimal Vercel-style req/res pair; returns { status, body } once the handler is done. */
export async function call(handler, { method = 'POST', headers = {}, body } = {}) {
  const out = { status: 0, body: undefined, headers: {} };
  const res = {
    setHeader(k, v) { out.headers[k] = v; },
    status(code) { out.status = code; return res; },
    json(b) { out.body = b; return res; },
    end() { return res; },
  };
  await handler({ method, headers: { host: 'hh.test', ...headers }, body }, res);
  return out;
}
