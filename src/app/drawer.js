// The menu: the phone tab bar (Today, Upcoming, To-do, More and the round Add button), the
// sidebar on iPad and laptop with its segmented switcher and header buttons, pinning, the
// Settings sub-pages, and which overlay the Escape key closes.
import { S } from './state.js';
import { saveSettings } from './db.js';
import { $ } from './dom.js';
import { exitFocus, focusOn } from './focus.js';
import { renderHistory } from './history.js';
import { renderMusicPanel } from './music.js';
import { renderCmdPreview, runCommand } from './quick-add.js';
import { renderSettingsPanel } from './settings-panel.js';
import { renderTodos } from './todo.js';
import { renderUpcoming } from './upcoming.js';

export let currentDrawerTab = 'upcoming';
const DRAWER_TITLES = { add: 'Add', todo: 'To-do', history: 'History', upcoming: 'Upcoming', music: 'Music', settings: 'Settings' };
const SUBPAGE_TITLES = { 'sp-live': 'Live Activity', 'sp-locktimer': 'Clock timer' };

/** The phone's More tab holds these, under a segmented control. */
export const MORE_TABS = ['history', 'music', 'settings'];
const MORE_KEY = 'hh-more-tab';
let lastMoreTab = 'settings';

/** Pinning needs room for the page beside the sidebar. */
const PIN_MIN_WIDTH = 1100;

const scrollPos = {};          // tab -> scrollTop of the drawer's list, so each tab keeps its place
let settingsScroll = 0;        // Settings' own place while a sub-page is open
let openSubpageId = null;
let opener = null;             // what had focus before the drawer opened, to hand it back
let beforeSettings = 'upcoming';   // wide screens: where the gear button returns to

const drawer = () => $('history-drawer');
const scroller = () => $('drawer-scroll');
export const isDrawerOpen = () => drawer().classList.contains('open');
const isPinnedNow = () => document.body.classList.contains('pinned');
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function canPin() {
  return !S.mobileMode && window.matchMedia(`(min-width: ${PIN_MIN_WIDTH}px)`).matches;
}

/* ------------------------------------------------------------------ *
 * Tabs
 * ------------------------------------------------------------------ */

/** Plays a short entrance animation on el (the class comes off when it ends). */
function animateIn(el, cls) {
  if (!el || reducedMotion()) return;
  el.classList.remove(cls);
  void el.offsetWidth;   // restart it
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

/**
 * Sets the drawer's mode (data-tab) without animating the change. Used while it's closed,
 * so the next open slides or fades in from the right starting place for that mode.
 */
function setModeInstantly(name) {
  const d = drawer();
  if (d.dataset.tab === name) return;
  d.classList.add('no-anim');
  d.dataset.tab = name;
  void d.offsetWidth;
  d.classList.remove('no-anim');
}

export function showDrawerTab(name) {
  if (!DRAWER_TITLES[name]) name = 'upcoming';
  const prev = currentDrawerTab;
  const changed = prev !== name;
  const list = scroller();

  if (changed) {
    if (openSubpageId) closeSubpage(false);
    scrollPos[prev] = list.scrollTop;
  }
  currentDrawerTab = name;
  if (MORE_TABS.includes(name) && name !== lastMoreTab) {
    lastMoreTab = name;
    try { localStorage.setItem(MORE_KEY, name); } catch (e) { /* private mode */ }
  }

  if (isDrawerOpen()) drawer().dataset.tab = name;
  else setModeInstantly(name);

  // A roving tab stop: the selected segment, or Upcoming when none is (Add, and Settings on wide screens).
  const tabs = [...document.querySelectorAll('.drawer-tab')];
  const anySelected = tabs.some(b => b.dataset.tab === name);
  tabs.forEach(b => {
    const on = b.dataset.tab === name;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on || (!anySelected && b.dataset.tab === 'upcoming') ? 0 : -1;
  });
  document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('panel-off', p.dataset.panel !== name));
  $('drawer-title').textContent = DRAWER_TITLES[name];
  syncHeader();

  if (name === 'add') {
    renderCmdPreview();
    setTimeout(() => { if (currentDrawerTab === 'add' && isDrawerOpen()) $('cmd-input').focus({ preventScroll: true }); }, 60);
  }
  if (name === 'todo') {
    renderTodos();
    // On a phone this would pop the keyboard up on every visit; there you tap a line to type.
    if (!S.mobileMode) setTimeout(() => { const f = $('todo-doc').querySelector('.todo-text'); if (f && currentDrawerTab === 'todo') f.focus(); }, 60);
  }
  if (name === 'history') renderHistory();
  if (name === 'upcoming') renderUpcoming();
  if (name === 'settings') renderSettingsPanel();
  if (name === 'music') renderMusicPanel();

  if (changed) {
    list.scrollTop = scrollPos[name] || 0;
    if (isDrawerOpen()) animateIn(document.querySelector(`[data-panel="${name}"]`), 'panel-enter');
  }
  syncTabbar();
}

/** Opens the drawer (the sheet, on a phone) on a tab; with no tab, the last one browsed. */
export function openHistory(tab) {
  const name = tab || (currentDrawerTab === 'add' ? 'upcoming' : currentDrawerTab);
  const d = drawer();
  if (!isDrawerOpen()) {
    const active = document.activeElement;
    opener = active && active !== document.body && !d.contains(active) ? active : null;
  } else if (S.mobileMode && (name === 'add') !== (currentDrawerTab === 'add')) {
    // On a phone Add is a sheet over the page and the tabs are a full screen, so switching
    // between them closes one and opens the other instead of morphing in place.
    d.classList.add('no-anim');
    d.classList.remove('open');
    void d.offsetWidth;
    d.classList.remove('no-anim');
  }
  showDrawerTab(name);
  d.classList.add('open');
  if (!isPinnedNow()) $('history-scrim').classList.add('show');
  if (name === 'add') $('cmd-input').focus({ preventScroll: true });   // inside the tap, so iOS shows the keyboard
  syncTabbar();
}

export function closeHistory() {
  if (isPinnedNow()) setPinned(false);
  const d = drawer();
  const hadFocus = d.contains(document.activeElement);
  d.classList.remove('open');
  $('history-scrim').classList.remove('show');
  if (hadFocus) {
    document.activeElement.blur();
    if (opener && opener.isConnected && !d.contains(opener)) opener.focus({ preventScroll: true });
  }
  opener = null;
  syncTabbar();
}

/** The round + on the phone, "+ Add" in the top bar, and the N key. */
export function openAdd() {
  openHistory('add');
}

/* ------------------------------------------------------------------ *
 * Header and tab bar state
 * ------------------------------------------------------------------ */

function syncHeader() {
  $('drawer-settings').setAttribute('aria-pressed', String(currentDrawerTab === 'settings'));
  $('sheet-back').hidden = !openSubpageId;
  if (openSubpageId) drawer().dataset.subpage = openSubpageId;
  else delete drawer().dataset.subpage;
}

/** Today is the page itself; Upcoming and To-do are sheets; More holds History, Music and Settings. */
function syncTabbar() {
  const open = isDrawerOpen();
  const tab = currentDrawerTab;
  const key = !open || tab === 'add' ? 'today' : MORE_TABS.includes(tab) ? 'more' : tab;
  document.querySelectorAll('#tabbar .tab-item').forEach(b => {
    if (b.dataset.go === key) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.body.classList.toggle('drawer-open', open);
  $('history-tab').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('add-open', open && tab === 'add');
}

function scrollToTop(el) {
  const behavior = reducedMotion() ? 'auto' : 'smooth';
  if (el === window) window.scrollTo({ top: 0, behavior });
  else if (typeof el.scrollTo === 'function') el.scrollTo({ top: 0, behavior });
  else el.scrollTop = 0;
}

function goTab(go) {
  const open = isDrawerOpen();
  if (go === 'today') {
    if (open && !isPinnedNow()) closeHistory();
    else scrollToTop(window);
    return;
  }
  const target = go === 'more' ? (MORE_TABS.includes(currentDrawerTab) ? currentDrawerTab : lastMoreTab) : go;
  if (open && currentDrawerTab === target) {
    // Tapping the tab you're on goes back a level, then to the top, as on iOS.
    if (openSubpageId) closeSubpage();
    else scrollToTop(scroller());
    return;
  }
  openHistory(target);
}

/* ------------------------------------------------------------------ *
 * Pinning (wide screens only)
 * ------------------------------------------------------------------ */

function applyPinned(on) {
  document.body.classList.toggle('pinned', on);
  if (on) {
    if (!isDrawerOpen()) showDrawerTab(currentDrawerTab === 'add' ? 'upcoming' : currentDrawerTab);
    drawer().classList.add('open');
    $('history-scrim').classList.remove('show');
  }
  syncTabbar();
}

/** Pins or unpins the sidebar and saves the choice. Below 1100px pinning does nothing. */
export function setPinned(on) {
  if (on && !canPin()) { syncPinButton(); return; }
  applyPinned(on);
  if (S.settings.pinned !== on) saveSettings({ pinned: on });
  syncPinButton();
}

/**
 * Applies the account's saved choice to this screen. A narrow screen leaves the sidebar
 * unpinned without changing the saved setting, so the laptop stays pinned.
 */
export function restorePinned() {
  if (S.settings.pinned && canPin() && !isPinnedNow()) {
    if (!isDrawerOpen()) openHistory('music');   // pinned is for keeping the player beside the page
    applyPinned(true);
  }
  syncPinButton();
}

/** Re-applies pinning after the window changes size (crossing 640px or 1100px). */
export function syncDrawerLayout() {
  if (isPinnedNow() && !canPin()) {
    document.body.classList.remove('pinned');
    drawer().classList.remove('open');
    $('history-scrim').classList.remove('show');
  } else {
    restorePinned();
  }
  syncHeader();
  syncTabbar();
  syncPinButton();
}

export function syncPinButton() {
  const btn = $('drawer-pin');
  if (!btn) return;
  btn.hidden = !canPin();
  const pinned = isPinnedNow();
  const label = pinned ? 'Unpin sidebar' : 'Pin sidebar open';
  btn.setAttribute('aria-pressed', String(pinned));
  btn.setAttribute('aria-label', label);
  btn.title = label;
}

/* ------------------------------------------------------------------ *
 * Settings sub-pages (Live Activity, Clock timer)
 * ------------------------------------------------------------------ */

export function openSubpage(id) {
  if (!SUBPAGE_TITLES[id]) return;
  if (currentDrawerTab !== 'settings' || !isDrawerOpen()) openHistory('settings');
  settingsScroll = scroller().scrollTop;
  $('settings-main').hidden = true;
  document.querySelectorAll('.set-subpage').forEach(p => { p.hidden = p.id !== id; });
  openSubpageId = id;
  $('drawer-title').textContent = SUBPAGE_TITLES[id];
  $('sheet-back-label').textContent = 'Settings';
  syncHeader();
  scroller().scrollTop = 0;
  animateIn($(id), 'subpage-enter');
  $('sheet-back').focus({ preventScroll: true });
}

export function closeSubpage(restoreFocus = true) {
  if (!openSubpageId) return;
  const id = openSubpageId;
  openSubpageId = null;
  document.querySelectorAll('.set-subpage').forEach(p => { p.hidden = true; });
  $('settings-main').hidden = false;
  $('drawer-title').textContent = DRAWER_TITLES[currentDrawerTab];
  syncHeader();
  scroller().scrollTop = settingsScroll;
  if (restoreFocus) {
    animateIn($('settings-main'), 'subpage-back');
    const row = document.querySelector(`[data-subpage="${id}"]`);
    if (row) row.focus({ preventScroll: true });
  }
}

/* ------------------------------------------------------------------ *
 * Keys. Escape closes the topmost thing only: a popup, then focus mode,
 * then a Settings sub-page, then the drawer.
 * ------------------------------------------------------------------ */

/** The open popup on top, if any. The message popup can sit over the others. */
export function topPopup() {
  const open = [...document.querySelectorAll('.modal-overlay:not(.hidden)')];
  if (!open.length) return null;
  return open.find(m => m.id === 'message-modal') || open[open.length - 1];
}

/** Closes a popup the way its own Cancel (or, for a plain message, OK) button would. */
function dismissPopup(popup) {
  const visible = (b) => !!b && !b.classList.contains('hidden') && !b.hidden;
  const cancel = [...popup.querySelectorAll('[data-dismiss], [id$="cancel"], [id$="cancel-btn"]')].find(visible);
  const ok = popup.querySelector('#modal-close-btn');
  if (cancel) cancel.click();
  else if (visible(ok)) ok.click();
  else popup.classList.add('hidden');
}

const isEditable = (el) => !!el && (el.isContentEditable || /^(TEXTAREA|SELECT)$/.test(el.tagName)
  || (el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|color|file)$/i.test(el.type)));

function onKeydown(e) {
  if (e.defaultPrevented) return;
  if (e.key === 'Escape') {
    const popup = topPopup();
    if (popup) {
      e.preventDefault();
      e.stopPropagation();
      dismissPopup(popup);
      return;
    }
    if (focusOn) { exitFocus(); return; }
    if (openSubpageId && isDrawerOpen()) { closeSubpage(); return; }
    if (isDrawerOpen() && !isPinnedNow()) closeHistory();
    return;
  }
  // N adds an assignment, when you aren't typing and nothing covers the page.
  if ((e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey && !e.altKey
      && !isEditable(e.target) && !topPopup() && !focusOn) {
    e.preventDefault();
    openAdd();
  }
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

/** Runs once at startup, from main.js. */
export function initDrawer() {
  try { const t = localStorage.getItem(MORE_KEY); if (MORE_TABS.includes(t)) lastMoreTab = t; } catch (e) { /* private mode */ }
  drawer().dataset.tab = currentDrawerTab;

  document.querySelectorAll('.drawer-tab').forEach(btn => {
    btn.onclick = () => (isDrawerOpen() ? showDrawerTab(btn.dataset.tab) : openHistory(btn.dataset.tab));
  });
  // Arrow keys move along the segmented control, as in any tab list.
  $('drawer-seg').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const all = [...document.querySelectorAll('.drawer-tab')];
    const shown = all.filter(b => b.getClientRects().length);
    const list = shown.length ? shown : all;
    let i = list.indexOf(document.activeElement);
    if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = list.length - 1;
    else i = (i + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length;
    e.preventDefault();
    list[i].focus();
    showDrawerTab(list[i].dataset.tab);
  });

  document.querySelectorAll('#tabbar .tab-item').forEach(btn => { btn.onclick = () => goTab(btn.dataset.go); });
  $('tab-add').onclick = openAdd;
  $('topbar-add').onclick = openAdd;

  $('history-tab').onclick = () => (isDrawerOpen() && !isPinnedNow() ? closeHistory() : openHistory());
  $('history-close').onclick = closeHistory;
  $('history-scrim').onclick = closeHistory;
  $('drawer-settings').onclick = () => {
    if (currentDrawerTab !== 'settings') {
      beforeSettings = currentDrawerTab === 'add' ? 'upcoming' : currentDrawerTab;
      showDrawerTab('settings');
    } else if (openSubpageId) closeSubpage();
    else showDrawerTab(beforeSettings);
  };
  $('drawer-pin').onclick = () => setPinned(!isPinnedNow());
  $('sheet-back').onclick = () => closeSubpage();
  $('sheet-cancel').onclick = closeHistory;
  $('sheet-add').onclick = () => {
    runCommand();
    // It worked when the box cleared; an unfinished line stays so you can fix it.
    if (!$('cmd-input').value) closeHistory();
  };

  document.addEventListener('keydown', onKeydown, true);

  // Phone: hide the tab bar while the on-screen keyboard is up, or it rides on top of it.
  document.addEventListener('focusin', (e) => {
    if (isEditable(e.target)) document.body.classList.add('kb-open');
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => { if (!isEditable(document.activeElement)) document.body.classList.remove('kb-open'); }, 0);
  });

  // Pinning needs 1100px; main.js handles crossing the 640px phone line.
  let wide = canPin();
  let timer = null;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (canPin() === wide) return;
      wide = canPin();
      syncDrawerLayout();
    }, 150);
  });

  syncHeader();
  syncTabbar();
  syncPinButton();
}
