// Date, time and duration helpers. Pure functions, no app state.

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

function getStartOfWeek(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay();                      // 0 = Sun
  const diff = (day === 0 ? -6 : 1) - day;     // back to Monday
  d.setDate(d.getDate() + diff);
  return d;
}

/**
 * On a weekend the current Mon-Fri is already over, and the work that just
 * landed on tonight's list is due Monday, so open that week instead.
 */
export function defaultWeekStart(date = new Date()) {
  const day = date.getDay();
  return getStartOfWeek((day === 0 || day === 6) ? getNextSchoolDay(date) : date);
}

export function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

export function getNextSchoolDay(date) {
  const d = new Date(date);
  const dow = d.getDay();
  if (dow === 5) d.setDate(d.getDate() + 3);        // Fri -> Mon
  else if (dow === 6) d.setDate(d.getDate() + 2);   // Sat -> Mon
  else d.setDate(d.getDate() + 1);
  return d;
}

export function dayKey(dateStr) {
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? null : d.toDateString();
}

export function fmtClock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function fmtDur(ms) {
  const total = Math.max(0, Math.round(Math.abs(ms) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function fmtMinutes(mins) {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

export function ymd(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function prettyDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const today = ymd(new Date());
  if (key === today) return 'Today';
  if (key === ymd(addDays(new Date(), -1))) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}
