// The Settings tab: grouped sections (Account, Appearance, Notifications, Schedule, Lock Screen,
// Focus mode, Week planner, App, Sign out) and the Live Activity and Clock timer sub-pages.
// The markup is in index.html (#panel-settings); drawer.js handles moving between pages.
import { onAuthStateChanged, signOut } from '../firebase.js';
import { S } from './state.js';
import { THEMES } from './config.js';
import { openCourseEditor } from './courses.js';
import { requireLogin, saveSettings } from './db.js';
import { $, escapeHtml } from './dom.js';
import { currentDrawerTab, isDrawerOpen, openSubpage } from './drawer.js';
import { focusOn, syncFocusMusicSlot } from './focus.js';
import { stepMinutes } from './helpers.js';
import { isAppleTouch } from './install.js';
import { startLockTimer } from './lock-timer.js';
import { confirmAction } from './modals.js';
import { liveApi, paintLiveSetting } from './notifications.js';
import { renderSchedule } from './schedule-view.js';
import { playChime } from './sound.js';
import { applyTheme } from './theme.js';
import { buildCalendar } from './week.js';

/** Switch rows: the row is the button (role="switch"); the pill inside is decoration. */
const SWITCHES = [
  ['set-smart', 'smartDurations'], ['set-autoadd', 'autoAdd'], ['set-chime', 'chime'],
  ['set-durations', 'showDurations'], ['set-locktimer', 'lockTimer'],
  ['set-focusmusic', 'focusMusic'], ['set-focusworked', 'focusWorked'], ['set-focusclock', 'focusClock'],
];

const CHECK = '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 6.2l2.2 2.2 4.8-4.8"/></svg>';

/* ------------------------------------------------------------------ *
 * Painting
 * ------------------------------------------------------------------ */

/** The six theme swatches, built once, each drawn in its own palette. */
function buildThemeGrid() {
  const grid = $('theme-grid');
  if (grid.children.length) return;
  THEMES.forEach(theme => {
    // Borrow the theme's class on a hidden probe to read its colours.
    const probe = document.createElement('div');
    probe.className = `theme-${theme.id}`;
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const read = (v) => cs.getPropertyValue(v).trim();
    const c = { bg: read('--bg'), panel: read('--panel'), accent: read('--accent'), line: read('--line') };
    probe.remove();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'theme-swatch';
    btn.dataset.theme = theme.id;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', 'false');
    btn.innerHTML = `
      <span class="theme-chip" style="--sw-bg:${c.bg || c.panel};--sw-panel:${c.panel};--sw-accent:${c.accent};--sw-line:${c.line}">
        <span class="theme-check">${CHECK}</span>
      </span>
      <span class="theme-name">${escapeHtml(theme.name)}</span>`;
    btn.onclick = () => pickTheme(theme.id);
    grid.appendChild(btn);
  });
  // A radio group: arrow keys move the choice, Tab leaves the group.
  grid.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = THEMES.findIndex(t => t.id === S.settings.theme);
    const next = THEMES[(i + step + THEMES.length) % THEMES.length];
    pickTheme(next.id);
    const btn = grid.querySelector(`[data-theme="${next.id}"]`);
    if (btn) btn.focus();
  });
}

function pickTheme(id) {
  if (id === S.settings.theme) return;
  applyTheme(id);
  saveSettings({ theme: id });
  paintThemeGrid();
}

function paintThemeGrid() {
  buildThemeGrid();
  $('theme-grid').querySelectorAll('.theme-swatch').forEach(b => {
    const on = b.dataset.theme === S.settings.theme;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  });
}

function paintAccount(user = S.auth && S.auth.currentUser) {
  const signedIn = !!user;
  const email = signedIn ? (user.email || '') : '';
  $('set-avatar').textContent = signedIn ? ((email.trim()[0] || '?').toUpperCase()) : '?';
  $('set-avatar').classList.toggle('is-empty', !signedIn);
  $('set-account-email').textContent = signedIn ? (email || 'Signed in') : 'Not signed in';
  $('set-account-sub').textContent = signedIn
    ? 'Your tasks and settings sync to this account.'
    : 'Log in to keep your tasks and settings in sync on every device.';
  $('set-login').hidden = signedIn;
  $('sg-signout').hidden = !signedIn;
}

/** Mirrors the Live Activity state (painted by notifications.js) into the rows that show it. */
function syncLiveStatus() {
  const s = $('live-status');
  if (!s.textContent) s.textContent = 'Off';   // notifications.js leaves it blank when off
  s.classList.toggle('is-good', S.liveConnected);
  const s2 = $('live-status-2');
  const text = S.liveConnected ? 'Connected' : 'Not connected';
  if (s2.textContent !== text) s2.textContent = text;
  s2.classList.toggle('is-good', S.liveConnected);
}

export function renderSettingsPanel() {
  paintAccount();
  paintThemeGrid();
  paintLiveSetting();
  syncLiveStatus();

  // TODO(merge): renderNotifySettings($('settings-notifications')) from './notify-settings.js' goes here.
  $('sg-notify').hidden = !$('settings-notifications').childElementCount;

  $('deflen-value').textContent = `${S.settings.defaultMinutes} min`;
  SWITCHES.forEach(([id, key]) => {
    const on = !!S.settings[key];
    $(id).setAttribute('aria-checked', String(on));
    const pill = $(id).querySelector('.switch');
    if (pill) pill.classList.toggle('on', on);
  });
  $('locktimer-status').textContent = S.settings.lockTimer ? 'On' : 'Off';
  $('locktimer-status').classList.toggle('is-good', !!S.settings.lockTimer);
  $('courses-count').textContent = String(S.classList.length);

  document.querySelectorAll('[data-focussched]').forEach(b => {
    const on = b.dataset.focussched === S.settings.focusSchedule;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  });
}

/** Re-paints Settings if it's the tab on screen (after a change made elsewhere). */
function refreshIfShown() {
  if (currentDrawerTab === 'settings' && isDrawerOpen()) renderSettingsPanel();
}

export function toggleSetting(key) {
  saveSettings({ [key]: !S.settings[key] });
  renderSettingsPanel();
  if (key === 'showDurations') { syncDurationToggle(); buildCalendar(); }
  if (key === 'focusMusic') syncFocusMusicSlot();
  if (focusOn) renderSchedule();
}

export function syncDurationToggle() {
  $('toggle-durations').textContent = S.settings.showDurations ? 'Hide times' : 'Show times';
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

function setFocusSchedule(value) {
  saveSettings({ focusSchedule: value });
  renderSettingsPanel();
  if (focusOn) renderSchedule();
}

/** Runs once at startup, from main.js. */
export function initSettingsPanel() {
  // Account. Signed out, the top bar's account button is "Log in", so reuse it.
  $('set-login').onclick = () => $('auth-button').click();
  $('set-signout').onclick = () => {
    const email = S.auth && S.auth.currentUser && S.auth.currentUser.email;
    confirmAction(email ? `Signed in as ${email}. Sign out of Homework Hub?` : 'Sign out of Homework Hub?',
      'Sign out', () => signOut(S.auth));
  };
  if (S.auth) onAuthStateChanged(S.auth, (user) => paintAccount(user));
  paintAccount(null);

  // Switches
  SWITCHES.forEach(([id, key]) => {
    $(id).onclick = () => {
      toggleSetting(key);
      if (key === 'chime' && S.settings.chime) playChime();
    };
  });

  // Default task length
  $('deflen-down').onclick = () => { saveSettings({ defaultMinutes: stepMinutes(S.settings.defaultMinutes, -1) }); renderSettingsPanel(); };
  $('deflen-up').onclick = () => { saveSettings({ defaultMinutes: stepMinutes(S.settings.defaultMinutes, 1) }); renderSettingsPanel(); };

  // Focus mode: "Show what's next" is a radio group
  const radios = [...document.querySelectorAll('[data-focussched]')];
  radios.forEach(btn => { btn.onclick = () => setFocusSchedule(btn.dataset.focussched); });
  if (radios.length) {
    radios[0].parentElement.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const i = radios.findIndex(b => b.dataset.focussched === S.settings.focusSchedule);
      const next = radios[(i + step + radios.length) % radios.length];
      setFocusSchedule(next.dataset.focussched);
      next.focus();
    });
  }

  // Sub-pages
  document.querySelectorAll('[data-subpage]').forEach(b => { b.onclick = () => openSubpage(b.dataset.subpage); });

  // Live Activity (PushWard)
  $('live-save').onclick = async () => {
    const key = $('live-key').value.trim();
    if (!key) { paintLiveSetting('Paste your PushWard key first.'); return; }
    if (!requireLogin('connect PushWard')) return;
    paintLiveSetting('Checking the key with PushWard…');
    try {
      await liveApi('POST', { key });
      $('live-key').value = '';
      S.liveConnected = true; S.pushPlanSig = null;
      paintLiveSetting('Connected. Tap Send a test card to see it on your Lock Screen.');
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
  // notifications.js paints #live-status whenever the connection changes; mirror it.
  new MutationObserver(syncLiveStatus).observe($('live-status'), { childList: true, characterData: true, subtree: true });
  new MutationObserver(syncLiveStatus).observe($('live-connected'), { attributes: true, attributeFilter: ['class'] });

  // Clock timer (Shortcuts). Only iPhone and iPad have the Clock timer on the Lock Screen.
  $('locktimer-test').onclick = () => startLockTimer(60, true);
  if (!isAppleTouch()) {
    $('locktimer-setting').hidden = true;
    $('lock-foot').textContent = 'Shows your current task and its countdown on your iPhone’s Lock Screen. You can connect it here or on your iPhone.';
  }

  // Week planner. The course editor opens over the drawer, so you come back to Settings.
  $('settings-courses').onclick = () => openCourseEditor();
  new MutationObserver(() => setTimeout(refreshIfShown, 50))
    .observe($('courses-modal'), { attributes: true, attributeFilter: ['class'] });
}
