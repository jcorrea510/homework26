// The Settings tab.
import { S } from './state.js';
import { THEMES } from './config.js';
import { saveSettings } from './db.js';
import { $ } from './dom.js';
import { syncPinButton } from './drawer.js';
import { focusOn, syncFocusMusicSlot } from './focus.js';
import { paintLiveSetting } from './notifications.js';
import { renderSchedule } from './schedule-view.js';
import { applyTheme } from './theme.js';
import { buildCalendar } from './week.js';

/* ------------------------------------------------------------------ *
 * Settings panel
 * ------------------------------------------------------------------ */

export function renderSettingsPanel() {
  paintLiveSetting();
  const grid = $('theme-grid');
  grid.innerHTML = '';
  THEMES.forEach(theme => {
    const btn = document.createElement('button');
    btn.className = 'text-left';
    // Render each swatch in its own palette by borrowing the theme class.
    const probe = document.createElement('div');
    probe.className = `theme-${theme.id}`;
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const bg = cs.getPropertyValue('--panel').trim();
    const accent = cs.getPropertyValue('--accent').trim();
    const line = cs.getPropertyValue('--line').trim();
    probe.remove();

    btn.innerHTML = `
      <span class="swatch block ${S.settings.theme === theme.id ? 'active' : ''}"
            style="background:${bg};border-color:${S.settings.theme === theme.id ? 'var(--accent)' : line}">
        <span style="position:absolute;left:7px;top:9px;width:16px;height:16px;border-radius:5px;background:${accent}"></span>
      </span>
      <span class="text-xs block mt-1" style="color:var(--muted)">${theme.name}</span>`;
    btn.onclick = () => { applyTheme(theme.id); saveSettings({ theme: theme.id }); };
    grid.appendChild(btn);
  });

  $('deflen-value').textContent = `${S.settings.defaultMinutes} min`;
  [['sw-smart', 'smartDurations'], ['sw-chime', 'chime'],
   ['sw-autoadd', 'autoAdd'], ['sw-durations', 'showDurations'],
   ['sw-focusmusic', 'focusMusic'], ['sw-focusworked', 'focusWorked'],
   ['sw-focusclock', 'focusClock'], ['sw-locktimer', 'lockTimer']]
    .forEach(([id, key]) => $(id).classList.toggle('on', !!S.settings[key]));

  document.querySelectorAll('[data-focussched]').forEach(b =>
    b.classList.toggle('active', b.dataset.focussched === S.settings.focusSchedule));
  syncPinButton();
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
