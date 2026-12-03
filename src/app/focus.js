// Focus mode: the full-screen view of the current task.
import { S } from './state.js';
import { fmtClock, fmtDur, fmtMinutes, ymd } from './dates.js';
import { $, escapeHtml } from './dom.js';
import { updateMiniPlayer } from './music.js';
import { renderSchedule } from './schedule-view.js';
import { colorFor } from './theme.js';

/* ------------------------------------------------------------------ *
 * Focus mode
 * ------------------------------------------------------------------ */

export let focusOn = false;

export function enterFocus() {
  focusOn = true;
  $('focus-overlay').classList.remove('hidden');
  syncFocusMusicSlot();
  renderSchedule();
}

export function exitFocus() {
  focusOn = false;
  $('focus-overlay').classList.add('hidden');
  syncFocusMusicSlot();
  updateMiniPlayer();
}

/**
 * The bar is one element that gets moved, not two copies. The player iframe
 * itself is never reparented — browsers reload an iframe when you move it,
 * which would restart whatever is playing.
 */
export function syncFocusMusicSlot() {
  const bar = $('mini-player');
  const slot = $('focus-music-slot');
  const wantsInFocus = focusOn && S.settings.focusMusic;
  if (wantsInFocus && bar.parentElement !== slot) slot.appendChild(bar);
  else if (!wantsInFocus && bar.parentElement === slot) document.body.insertBefore(bar, $('toast-wrap'));
  updateMiniPlayer();
}

function workedTodayMs(info, now) {
  const day = S.historyCache[ymd(new Date())];
  let ms = day ? Object.values(day.entries || {}).reduce((a, e) => a + (e.actualMs || 0), 0) : 0;
  if (info.active && now > info.active.start) ms += now - info.active.start;
  return ms;
}

function paintFocusExtras(info, now) {
  const stats = [];
  if (info.finishAt) {
    stats.push(['Done by', fmtClock(info.finishAt)]);
    const left = info.finishAt - now;
    stats.push(['In', left > 0 ? fmtDur(left) : 'overtime']);
  }
  if (S.settings.focusWorked) stats.push(['Worked today', fmtMinutes(Math.round(workedTodayMs(info, now) / 60000))]);
  if (S.settings.focusClock) stats.push(['Time', fmtClock(now)]);
  $('focus-stats').className = 'flex flex-wrap justify-center gap-x-6 gap-y-1 text-sm mb-5';
  $('focus-stats').innerHTML = stats.map(([label, value]) =>
    `<span><span style="color:var(--muted)">${label}</span> <span class="font-semibold countdown">${value}</span></span>`).join('');
  $('focus-stats').style.display = stats.length ? 'flex' : 'none';

  const upnext = $('focus-upnext');
  const rest = info.rows.filter(r => r.state === 'upcoming');
  if (S.settings.focusSchedule === 'none' || !rest.length) {
    upnext.innerHTML = '';
    upnext.style.display = 'none';
  } else {
    upnext.style.display = 'block';
    const shown = S.settings.focusSchedule === 'next' ? rest.slice(0, 1) : rest;
    upnext.innerHTML =
      `<div class="text-xs mb-1" style="color:var(--muted)">${S.settings.focusSchedule === 'next' ? 'Up next' : `Still to go \u00b7 ${rest.length}`}</div>` +
      shown.map(r => `
        <div class="flex items-baseline justify-between gap-3 text-sm px-3 py-1.5 rounded-lg" style="background:var(--panel)">
          <span class="min-w-0 truncate">
            <span class="font-semibold" style="color:${colorFor(r.task.cls)}">${escapeHtml(r.task.cls)}</span>
            <span class="ml-1.5">${escapeHtml(r.task.name)}</span>
          </span>
          <span class="text-xs shrink-0 countdown" style="color:var(--muted)">${fmtClock(r.start)}</span>
        </div>`).join('');
  }
}

export function paintFocus(info, now) {
  if (!focusOn) return;
  if (!info.started) { exitFocus(); return; }
  paintFocusExtras(info, now);

  const row = info.active;
  if (!row) {
    $('focus-label').textContent = 'Tonight is finished.';
    $('focus-clock').textContent = 'Done';
    $('focus-note').textContent = '';
    $('focus-fill').style.width = '100%';
    return;
  }

  const total = Math.max(1, row.end - row.start);
  const remaining = row.end - now;
  const pending = now < row.start;
  const over = remaining < 0;

  $('focus-label').innerHTML =
    `<span style="color:${colorFor(row.task.cls)}">${escapeHtml(row.task.cls)}</span> &nbsp;${escapeHtml(row.task.name)}`;
  $('focus-clock').textContent = pending ? fmtDur(row.start - now) : (over ? `+${fmtDur(remaining)}` : fmtDur(remaining));
  $('focus-clock').style.color = over ? 'var(--warn)' : 'var(--text)';
  $('focus-note').textContent = S.scheduleMeta.breakStartedAt
    ? 'Paused'
    : pending ? `starts at ${fmtClock(row.start)}`
    : over ? `over your ${Math.max(1, Number(row.task.time) || S.settings.defaultMinutes)} minutes`
    : `of ${Math.max(1, Number(row.task.time) || S.settings.defaultMinutes)} minutes`;
  $('focus-fill').style.width = `${pending ? 0 : Math.min(100, ((now - row.start) / total) * 100)}%`;
  $('focus-fill').parentElement.classList.toggle('over', over);
  $('focus-break').textContent = S.scheduleMeta.breakStartedAt ? 'Back to work' : 'Break';
}
