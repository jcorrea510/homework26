// A throwaway local Postgres for the server tests, and a tiny client that
// looks like Neon's `sql` tagged template (the only way api/ talks to the
// database). No network: the cluster listens on 127.0.0.1 only and lives in
// a temp folder that stop() removes.
//
// The client speaks the wire protocol through pg-protocol and decodes values
// with pg-types, the same pieces Neon's driver uses, so rows come back in the
// same shapes (timestamptz -> Date, jsonb -> object, bigint -> string).
import { execFileSync } from 'node:child_process';
import { chownSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, serialize } from 'pg-protocol';
import types from 'pg-types';

function pgBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  for (const v of [18, 17, 16, 15, 14]) {
    const dir = `/usr/lib/postgresql/${v}/bin`;
    if (existsSync(join(dir, 'initdb'))) return dir;
  }
  try { return execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim(); } catch { return null; }
}

/** Why the database tests can't run here, or null when they can. */
export function pgUnavailable() {
  const bin = pgBin();
  return bin && existsSync(join(bin, 'initdb')) ? null : 'No Postgres binaries found (set PG_BIN to their folder).';
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/** Starts a fresh cluster. Returns { port, stop() }. */
export async function startPostgres() {
  const bin = pgBin();
  const dir = mkdtempSync(join(tmpdir(), 'hh-pg-'));
  const data = join(dir, 'data');
  // Postgres refuses to run as root; run its tools as the postgres user then.
  const asRoot = process.getuid?.() === 0;
  if (asRoot) {
    const uid = Number(execFileSync('id', ['-u', 'postgres'], { encoding: 'utf8' }));
    const gid = Number(execFileSync('id', ['-g', 'postgres'], { encoding: 'utf8' }));
    chownSync(dir, uid, gid);
  }
  const run = (tool, args) => (asRoot
    ? execFileSync('runuser', ['-u', 'postgres', '--', join(bin, tool), ...args], { stdio: 'pipe' })
    : execFileSync(join(bin, tool), args, { stdio: 'pipe' }));
  const port = await freePort();
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']); } catch { /* not running */ }
    rmSync(dir, { recursive: true, force: true });
  };
  process.once('exit', stop);   // in case a test dies before its after() hook
  try {
    run('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-sync', '-E', 'UTF8']);
    run('pg_ctl', ['-D', data, '-w', '-l', join(dir, 'log'), '-o',
      `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off -c full_page_writes=off`, 'start']);
  } catch (e) {
    stop();
    throw new Error(`Could not start Postgres: ${e.stderr || e.message}`);
  }
  return { port, stop };
}

/** Neon-style value preparation: objects as JSON, dates as ISO strings. */
function prepare(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/**
 * Connects and returns `sql`, a tagged template that runs one parameterised
 * statement and resolves to its rows (like neon()). sql.close() disconnects.
 * Statements run one at a time, in the order they were called.
 */
export async function connect(port) {
  const socket = net.connect(port, '127.0.0.1');
  let waiting = null;            // { onMessage } for the statement in flight
  parse(socket, msg => waiting?.onMessage(msg));
  await new Promise((resolve, reject) => {
    waiting = {
      onMessage(m) {
        if (m.name === 'readyForQuery') resolve();
        else if (m.name === 'error') reject(new Error(m.message));
      },
    };
    socket.once('error', reject);
    socket.once('connect', () => socket.write(serialize.startup({ user: 'postgres', database: 'postgres' })));
  });

  let chain = Promise.resolve();
  const runOne = (text, values) => new Promise((resolve, reject) => {
    let fields = [], rows = [], error = null;
    waiting = {
      onMessage(m) {
        if (m.name === 'rowDescription') fields = m.fields;
        else if (m.name === 'dataRow') {
          rows.push(Object.fromEntries(fields.map((f, i) => [
            f.name, m.fields[i] === null ? null : types.getTypeParser(f.dataTypeID, 'text')(m.fields[i])])));
        } else if (m.name === 'error') error = new Error(`${m.message} [${text.replace(/\s+/g, ' ').slice(0, 80)}]`);
        else if (m.name === 'readyForQuery') error ? reject(error) : resolve(rows);
      },
    };
    socket.write(Buffer.concat([
      serialize.parse({ text }),
      serialize.bind({ values: values.map(prepare) }),
      serialize.describe({ type: 'P' }),
      serialize.execute(),
      serialize.sync(),
    ]));
  });

  const sql = (strings, ...values) => {
    const text = strings.reduce((acc, s, i) => acc + (i ? `$${i}` : '') + s, '');
    const p = chain.then(() => runOne(text, values));
    chain = p.catch(() => {});
    return p;
  };
  sql.close = () => new Promise(r => { socket.end(serialize.end(), r); });
  return sql;
}
