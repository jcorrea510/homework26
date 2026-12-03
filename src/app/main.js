// Entry point: starts each part in the order the old inline script ran them, wires the
// page's buttons, and boots the app. Bundled to assets/app.js by npm run assets.
import { collection, doc, writeBatch } from '../firebase.js';
import { S } from './state.js';
import { ambMode, startAmbient, stopAmbient } from './ambient.js';
import { initAuth } from './auth.js';
import { initBootState } from './boot.js';
import { DEFAULT_SETTINGS, THEMES, appId } from './config.js';
import { openCourseEditor, wireCourseEditor } from './courses.js';
import { addDays, defaultWeekStart } from './dates.js';
import { initFirebase, requireLogin, saveScheduleMeta, saveSettings } from './db.js';
import { $, isNarrow } from './dom.js';
import { MORE_TABS, closeHistory, currentDrawerTab, openHistory, setMenuExpanded, setPinned, showDrawerTab, syncPinButton } from './drawer.js';
import { enterFocus, exitFocus, focusOn } from './focus.js';
import { stepMinutes, tonightTasks } from './helpers.js';
import { initInstall } from './install.js';
import { activeTaskSeconds, nextTaskSeconds, startLockTimer } from './lock-timer.js';
import { confirmAction, showMessage } from './modals.js';
import { mediaCommand, mediaSeek, mountedKey, parseMedia, renderMusicPanel, updateMiniPlayer } from './music.js';
import { askForNotifications, initNotifications, liveApi, paintLiveSetting } from './notifications.js';
import { renderCmdPreview, runCommand } from './quick-add.js';
import { maybeRollover } from './rollover.js';
import { setTaskDone, startSchedule, stepTask, stopSchedule, toggleBreak } from './schedule-actions.js';
import { computeSchedule } from './schedule-engine.js';
import { initScheduleView, renderSchedule } from './schedule-view.js';
import { renderSettingsPanel, syncDurationToggle, toggleSetting } from './settings-panel.js';
import { restoreSnapshot } from './snapshot.js';
import { ensureAudio, initSound, playChime } from './sound.js';
import { clearFinishedTodos } from './todo.js';
import { renderTonight } from './tonight.js';
import { addCustomTask, buildCalendar } from './week.js';

/* ------------------------------------------------------------------ *
 * Start-up. Every module only declares things; the work happens here,
 * in the order the old single inline script ran it.
 * ------------------------------------------------------------------ */

initFirebase();       // S.db and S.auth
initBootState();      // placeholders until the account check answers (index.html adds body.booting)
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
    async () => {
      if (!requireLogin('clear the list')) return;
      const batch = writeBatch(S.db);
      const ref = collection(S.db, `artifacts/${appId}/users/${S.userId}/tasks`);
      list.forEach(t => batch.set(doc(ref, t.id), { isTonight: false }, { merge: true }));
      try { await batch.commit(); } catch (err) { console.error(err); showMessage("Couldn't clear the list. Try again."); }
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

initInstall();         // install prompt and button

/* ------------------------------------------------------------------ *
 * Sidebar, settings and focus wiring
 * ------------------------------------------------------------------ */

document.querySelectorAll('.drawer-tab').forEach(btn => {
  btn.onclick = () => showDrawerTab(btn.dataset.tab);
});
$('tab-toggle').onclick = () => setMenuExpanded(!$('tabbar').classList.contains('expanded'));
document.querySelectorAll('#tabbar [data-go]').forEach(btn => {
  btn.onclick = () => {
    const go = btn.dataset.go;
    if (go === 'more') openHistory(MORE_TABS.includes(currentDrawerTab) ? currentDrawerTab : 'settings');
    else openHistory(go);
    setMenuExpanded(false);
  };
});
// Tapping anywhere else folds the menu back up
document.addEventListener('pointerdown', (e) => {
  if ($('tabbar').classList.contains('expanded') && !$('tabbar').contains(e.target)) setMenuExpanded(false);
});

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

$('set-smart').onclick = () => toggleSetting('smartDurations');
$('set-chime').onclick = () => { toggleSetting('chime'); if (S.settings.chime) playChime(); };
$('set-autoadd').onclick = () => toggleSetting('autoAdd');
$('set-durations').onclick = () => toggleSetting('showDurations');
$('set-locktimer').onclick = () => toggleSetting('lockTimer');
$('live-save').onclick = async () => {
  const key = $('live-key').value.trim();
  if (!key) { paintLiveSetting('Paste your PushWard key first.'); return; }
  if (!requireLogin('connect PushWard')) return;
  paintLiveSetting('Checking the key with PushWard…');
  try {
    await liveApi('POST', { key });
    $('live-key').value = '';
    S.liveConnected = true; S.pushPlanSig = null;
    paintLiveSetting('Connected. Press Test to see a card on your iPhone.');
  } catch (e) { paintLiveSetting(e.message); }
};
$('live-key').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('live-save').click(); });
$('live-test').onclick = async () => {
  paintLiveSetting('Sending a test card…');
  try { await liveApi('POST', { test: true }); paintLiveSetting('Sent. Check your Lock Screen; it ends itself in about a minute.'); }
  catch (e) { paintLiveSetting(e.message); }
};
$('live-off').onclick = () => confirmAction('Disconnect PushWard? The Lock Screen card will stop.', 'Disconnect', async () => {
  try { await liveApi('POST', { key: '' }); S.liveConnected = false; paintLiveSetting('Disconnected.'); }
  catch (e) { paintLiveSetting(e.message); }
});
$('locktimer-test').onclick = () => startLockTimer(60, true);
// Only iPhones and iPads have the Clock timer Live Activity
if (!/iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)) {
  $('locktimer-setting').classList.add('hidden');
}
$('set-focusmusic').onclick = () => toggleSetting('focusMusic');
$('set-focusworked').onclick = () => toggleSetting('focusWorked');
$('set-focusclock').onclick = () => toggleSetting('focusClock');
document.querySelectorAll('[data-focussched]').forEach(btn => {
  btn.onclick = () => {
    saveSettings({ focusSchedule: btn.dataset.focussched });
    renderSettingsPanel();
    if (focusOn) renderSchedule();
  };
});

$('todo-clear').onclick = clearFinishedTodos;

$('cmd-input').addEventListener('input', renderCmdPreview);
$('cmd-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') runCommand(); });
$('cmd-run').onclick = runCommand;

$('music-pin').onclick = () => setPinned(!S.settings.pinned);

$('settings-courses').onclick = () => { if (!S.settings.pinned) closeHistory(); openCourseEditor(); };

$('deflen-down').onclick = () => { saveSettings({ defaultMinutes: stepMinutes(S.settings.defaultMinutes, -1) }); renderSettingsPanel(); };
$('deflen-up').onclick = () => { saveSettings({ defaultMinutes: stepMinutes(S.settings.defaultMinutes, 1) }); renderSettingsPanel(); };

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

$('history-tab').onclick = () => openHistory();
$('history-close').onclick = closeHistory;
$('history-scrim').onclick = closeHistory;
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if ($('tabbar').classList.contains('expanded')) setMenuExpanded(false);
  else if (focusOn) exitFocus(); else closeHistory();
});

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
    if (narrow && S.settings.pinned) setPinned(false);
    syncPinButton();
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

$('install-hint').textContent = "Your browser's menu has an Add to home screen option if no button appears here.";
restoreSnapshot();
if (S.userId) $('auth-button').classList.remove('skel');   // the last-known account's initial shows at once
syncDurationToggle();
syncPinButton();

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
