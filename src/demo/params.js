// What the demo page's address asks for. No side effects: read once, on first use.
//
//   ?state=   evening (default)  a schedule under way: one task done, one in progress
//             planning           tonight's list filled in, schedule not started yet
//             break              the schedule on a break
//             focus              the schedule under way, opened in focus mode
//             finished           everything on tonight's list checked off
//             empty              signed in, with nothing added yet
//             signed-out         the page before anyone signs in
//             loading            signed in, waiting for the first data (it never comes)
//             offline            the network is down; changes wait to sync
//   ?theme=   midnight | ocean | forest | plum | daylight | paper (default: midnight)
//   ?now=     HH:MM to set the clock (default 19:40, so screenshots look like an evening);
//             "real" for the device's own clock. The clock keeps ticking from there.
//   ?date=    YYYY-MM-DD to set the day as well (default: today)
//   ?badge=0  hides the "Demo" badge, for clean screenshots

export const STATES = ['evening', 'planning', 'break', 'focus', 'finished', 'empty', 'signed-out', 'loading', 'offline'];
export const DEFAULT_NOW = '19:40';

let cached = null;

export function demoParams() {
  if (cached) return cached;
  let q;
  try { q = new URLSearchParams(globalThis.location ? globalThis.location.search : ''); } catch (e) { q = new URLSearchParams(''); }
  const state = STATES.includes(q.get('state')) ? q.get('state') : 'evening';
  const nowRaw = (q.get('now') || DEFAULT_NOW).trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(nowRaw);
  const now = m && Number(m[1]) < 24 && Number(m[2]) < 60 ? { h: Number(m[1]), m: Number(m[2]) } : null;
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(q.get('date') || '');
  const date = d ? { y: Number(d[1]), mo: Number(d[2]) - 1, d: Number(d[3]) } : null;
  cached = { state, theme: q.get('theme') || '', now, date, badge: q.get('badge') !== '0' };
  return cached;
}
