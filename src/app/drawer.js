// The sidebar (drawer): its tabs, opening and closing, pinning, and the iPhone tab bar.
import { S } from './state.js';
import { saveSettings } from './db.js';
import { $ } from './dom.js';
import { renderHistory } from './history.js';
import { renderMusicPanel } from './music.js';
import { renderCmdPreview } from './quick-add.js';
import { renderSettingsPanel } from './settings-panel.js';
import { renderTodos } from './todo.js';
import { renderUpcoming } from './upcoming.js';

export let currentDrawerTab = 'history';
const DRAWER_TITLES = { add: 'Add', todo: 'To-do', history: 'History', upcoming: 'Upcoming', music: 'Music', settings: 'Settings' };

export function showDrawerTab(name) {
  currentDrawerTab = name;
  document.querySelectorAll('.drawer-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('panel-off', p.dataset.panel !== name));
  $('drawer-title').textContent = DRAWER_TITLES[name];
  if (name === 'add') { renderCmdPreview(); setTimeout(() => $('cmd-input').focus(), 60); }
  if (name === 'todo') { renderTodos(); setTimeout(() => { const f = $('todo-doc').querySelector('.todo-text'); if (f) f.focus(); }, 60); }
  if (name === 'history') renderHistory();
  if (name === 'upcoming') renderUpcoming();
  if (name === 'settings') renderSettingsPanel();
  if (name === 'music') renderMusicPanel();
  syncTabbar();
}

export function openHistory(tab) {
  showDrawerTab(tab || currentDrawerTab);
  $('history-drawer').classList.add('open');
  $('history-scrim').classList.remove('hidden');
  syncTabbar();
}
export function closeHistory() {
  if (S.settings.pinned) setPinned(false);
  $('history-drawer').classList.remove('open');
  $('history-scrim').classList.add('hidden');
  syncTabbar();
}

/* iPhone tab bar: Today is the main page; the rest open the menu sheet. */
export const MORE_TABS = ['upcoming', 'music', 'settings'];
function syncTabbar() {
  const open = $('history-drawer').classList.contains('open');
  const key = !open ? null : MORE_TABS.includes(currentDrawerTab) ? 'more' : currentDrawerTab;
  document.querySelectorAll('#tabbar [data-go]').forEach(b => b.classList.toggle('active', b.dataset.go === key));
  $('history-drawer').dataset.tab = currentDrawerTab;
}

export function setPinned(on) {
  const pinned = on && !S.mobileMode;
  document.body.classList.toggle('pinned', pinned);
  if (pinned) {
    $('history-drawer').classList.add('open');
    $('history-scrim').classList.add('hidden');
  }
  if (S.settings.pinned !== pinned) saveSettings({ pinned });
  else S.settings.pinned = pinned;
  syncPinButton();
}

export function syncPinButton() {
  const btn = $('music-pin');
  const hint = $('pin-hint');
  if (S.mobileMode) {
    btn.disabled = true;
    btn.style.opacity = '.4';
    btn.textContent = 'Pin sidebar open';
    hint.textContent = 'Pinning needs a wider screen \u2014 there isn\'t room beside the sidebar on a phone.';
    return;
  }
  btn.disabled = false;
  btn.style.opacity = '1';
  btn.textContent = S.settings.pinned ? 'Unpin sidebar' : 'Pin sidebar open';
  hint.textContent = S.settings.pinned
    ? 'The page sits beside the sidebar, so your video and your schedule are both on screen.'
    : '';
}
export function setMenuExpanded(on) {
  $('tabbar').classList.toggle('expanded', on);
  $('tab-toggle').setAttribute('aria-expanded', String(on));
  $('tab-toggle').setAttribute('aria-label', on ? 'Close menu' : 'Open menu');
}
