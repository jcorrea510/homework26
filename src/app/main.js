// Entry point: starts each part in the order the old inline script ran them, wires the
// page's buttons, and boots the app. Bundled to assets/app.js by npm run assets.
import { collection, doc, writeBatch } from '../firebase.js';
import { S } from './state.js';
import { ambMode, startAmbient, stopAmbient } from './ambient.js';
import { initAuth } from './auth.js';
import { initBootState } from './boot.js';
import { DEFAULT_SETTINGS, THEMES, appId } from './config.js';
import { wireCourseEditor } from './courses.js';
import { addDays, defaultWeekStart } from './dates.js';
import { initFirebase, requireLogin, saveScheduleMeta, saveSettings, trackWrite } from './db.js';
import { $, isNarrow } from './dom.js';
import { closeHistory, initDrawer, syncDrawerLayout } from './drawer.js';
import { enterFocus, exitFocus } from './focus.js';
import { tonightTasks } from './helpers.js';
import { initInstall } from './install.js';
import { activeTaskSeconds, nextTaskSeconds, startLockTimer } from './lock-timer.js';
import { confirmAction } from './modals.js';
import { mediaCommand, mediaSeek, mountedKey, parseMedia, renderMusicPanel, updateMiniPlayer } from './music.js';
import { askForNotifications, initNotifications } from './notifications.js';
import { initNotifySettings } from './notify-settings.js';
import { renderCmdPreview, runCommand } from './quick-add.js';
import { maybeRollover } from './rollover.js';
import { setTaskDone, startSchedule, stepTask, stopSchedule, toggleBreak } from './schedule-actions.js';
import { computeSchedule } from './schedule-engine.js';
import { initScheduleView, renderSchedule } from './schedule-view.js';
import { initSettingsPanel, syncDurationToggle } from './settings-panel.js';
import { restoreSnapshot } from './snapshot.js';
import { initSyncStatus } from './sync-status.js';
import { ensureAudio, initSound } from './sound.js';
import { clearFinishedTodos } from './todo.js';
import { renderTonight } from './tonight.js';
import { addCustomTask, buildCalendar } from './week.js';

/* ------------------------------------------------------------------ *
 * Start-up. Every module only declares things; the work happens here,
 * in the order the old single inline script ran it.
 * ------------------------------------------------------------------ */

initFirebase();       // S.db and S.auth
initBootState();      // placeholders until the account check answers (index.html adds body.booting)
initSyncStatus();     // the offline / syncing pill, and the back-online signal
initSound();          // unlock audio on the first tap
initNotifications();  // service worker and the "new version" toast
initScheduleView();   // which schedule notifications already went out
wireCourseEditor();
initAuth();           // sign-in form; the auth listener fires later, after the boot below

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

$('prev-week').onclick = () => { S.weekStart = addDays(S.weekStart, -7); buildCalendar(); };
$('next-week').onclick = () => { S.weekStart = addDays(S.weekStart, 7); buildCalendar(); };
$('this-week').onclick = () => { S.weekStart = defaultWeekStart(); S.mobileDayIndex = null; buildCalendar(); };

$('add-custom').onclick = addCustomTask;
$('custom-task-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') addCustomTask(); });

$('clear-tonight').onclick = () => {
  const list = tonightTasks();
  if (!list.length) return;
  confirmAction(
    `Clear all ${list.length} tasks from tonight? They stay in the week planner.`,
    'Clear list',
    () => {
      if (!requireLogin('clear the list')) return;
      trackWrite(() => {
        const batch = writeBatch(S.db);
        const ref = collection(S.db, `artifacts/${appId}/users/${S.userId}/tasks`);
        list.forEach(t => batch.set(doc(ref, t.id), { isTonight: false }, { merge: true }));
        return batch.commit();
      }, { label: 'clear' });
      saveScheduleMeta({ startAt: null, shiftMs: 0, breakStartedAt: null, completions: {} });
    }
  );
};

$('current-time').onclick = () => {
  $('schedule-start-time-input').value = new Date().toTimeString().slice(0, 5);
};
$('generate-schedule').onclick = () => {
  // The first time, iOS asks about notifications; don't jump to Shortcuts over that prompt.
  const asking = 'Notification' in window && Notification.permission === 'default';
  ensureAudio(); askForNotifications(); startSchedule();
  if (!asking && computeSchedule().active) startLockTimer(activeTaskSeconds());
};
$('stop-schedule').onclick = stopSchedule;
$('break-btn').onclick = toggleBreak;

initInstall();         // install prompt and the App group in Settings
initNotifySettings();  // Settings › Notifications

/* ------------------------------------------------------------------ *
 * Menu (tab bar, sidebar, Escape), settings and focus wiring
 * ------------------------------------------------------------------ */

initDrawer();
initSettingsPanel();

// Large title: the small title appears in the top bar once it scrolls away.
function paintTodayLabel() {
  $('today-label').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}
paintTodayLabel();
setInterval(paintTodayLabel, 60000);
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => document.body.classList.toggle('scrolled', !e.isIntersecting),
    { rootMargin: '-60px 0px 0px 0px' }).observe($('large-title'));
}

$('todo-clear').onclick = clearFinishedTodos;

$('cmd-input').addEventListener('input', renderCmdPreview);
$('cmd-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') runCommand(); });
$('cmd-run').onclick = runCommand;

$('toggle-durations').onclick = () => {
  saveSettings({ showDurations: !S.settings.showDurations });
  syncDurationToggle();
  buildCalendar();
};

$('mini-play').onclick = () => mediaCommand('toggle');
$('mini-next').onclick = () => mediaCommand('next');
$('mini-prev').onclick = () => mediaCommand('prev');
$('mini-close').onclick = () => { S.miniDismissed = true; updateMiniPlayer(); };
$('mini-track').onclick = (e) => {
  const box = e.currentTarget.getBoundingClientRect();
  mediaSeek((e.clientX - box.left) / box.width);
};
$('music-popout').onclick = () => {
  S.miniDismissed = false;
  S.mediaEverPlayed = true;   // the button is an explicit request to see the bar
  updateMiniPlayer();
  if (!S.settings.pinned) closeHistory();
};

// The bar polls, because neither player pushes a position update every second.
setInterval(() => {
  if (mountedKey) updateMiniPlayer();
}, 500);

$('music-save').onclick = () => {
  const raw = $('music-url').value;
  if (raw.trim() && !parseMedia(raw)) {
    $('music-error').textContent = "That doesn't look like a YouTube or Spotify link.";
    return;
  }
  saveSettings({ musicUrl: raw.trim() });
  renderMusicPanel();
};

document.querySelectorAll('.amb-btn').forEach(btn => {
  btn.onclick = () => {
    if (btn.dataset.amb === 'off') stopAmbient();
    else startAmbient(btn.dataset.amb);
    document.querySelectorAll('.amb-btn').forEach(b => b.classList.toggle('on', b.dataset.amb === ambMode));
  };
});

$('focus-enter').onclick = enterFocus;
$('focus-exit').onclick = exitFocus;
$('focus-break').onclick = toggleBreak;
$('focus-done').onclick = () => {
  const active = computeSchedule().active;
  if (!active) return;
  const secs = nextTaskSeconds();
  setTaskDone(active.task.id, true);
  startLockTimer(secs);
};
$('focus-minus').onclick = () => {
  const active = computeSchedule().active;
  if (active) stepTask(active.task.id, -1);
};
$('focus-plus').onclick = () => {
  const active = computeSchedule().active;
  if (active) stepTask(active.task.id, 1);
};

// Phone layout is decided up front and re-decided if the window crosses 640px.
document.body.classList.toggle('compact', S.mobileMode);
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const narrow = isNarrow();
    if (narrow === S.mobileMode) return;
    S.mobileMode = narrow;
    document.body.classList.toggle('compact', narrow);
    syncDrawerLayout();
    buildCalendar();
  }, 150);
});

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

// Start time defaults to right now
$('schedule-start-time-input').value = new Date().toTimeString().slice(0, 5);

let bootTheme = DEFAULT_SETTINGS.theme;
try { bootTheme = localStorage.getItem('hh-theme') || bootTheme; } catch (e) { /* private mode */ }
document.body.classList.add(`theme-${THEMES.some(t => t.id === bootTheme) ? bootTheme : DEFAULT_SETTINGS.theme}`);
S.themeIsLight = !!(THEMES.find(t => t.id === bootTheme) || {}).light;
S.settings.theme = bootTheme;

restoreSnapshot();
if (S.userId) $('auth-button').classList.remove('skel');   // the last-known account's initial shows at once
syncDurationToggle();

buildCalendar();
renderTonight();
renderSchedule();

// One clock drives every countdown on the page.
setInterval(renderSchedule, 1000);

// Rolling past midnight shouldn't leave "Today" on yesterday.
let lastDay = new Date().toDateString();
setInterval(() => {
  const today = new Date().toDateString();
  if (today !== lastDay) {
    lastDay = today;
    S.mobileDayIndex = null;
    S.weekStart = defaultWeekStart();
    buildCalendar();
    maybeRollover();
  }
}, 60000);
