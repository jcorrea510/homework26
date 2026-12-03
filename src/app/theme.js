// Themes and the per-course colours.
import { S } from './state.js';
import { PALETTE, SUBJECT_COLORS, THEMES } from './config.js';
import { readableOn } from './contrast.js';
import { $ } from './dom.js';
import { currentDrawerTab, showDrawerTab } from './drawer.js';
import { renderSchedule } from './schedule-view.js';
import { renderTonight } from './tonight.js';
import { buildCalendar } from './week.js';

/* Course colours must read as text (4.5:1) on the row background, --panel-2, in every
   theme: darkened on light themes and lightened on dark ones only as far as needed.
   --panel-2 is read once per theme. */
let panel2 = { theme: null, hex: '' };
function rowBackground() {
  const id = document.body.className.match(/\btheme-(\w+)/)?.[1] || '';
  if (panel2.theme !== id) {
    panel2 = { theme: id, hex: getComputedStyle(document.body).getPropertyValue('--panel-2').trim() };
  }
  return panel2.hex;
}

/** Tints the browser's bar with the theme's background (not its accent). The Home
    Screen status bar style is picked once at launch, by the script in <head>. */
export function paintThemeMeta() {
  const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim();
  const meta = document.getElementById('meta-theme-color');
  if (meta && bg) meta.setAttribute('content', bg);
}

export function colorFor(cls) {
  const name = String(cls || '');
  let base;
  const custom = S.settings.courseColors && S.settings.courseColors[name];
  if (custom) base = custom;
  else if (SUBJECT_COLORS[name]) base = SUBJECT_COLORS[name];
  else if (!name.trim()) base = "#8b95ab";
  else {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    base = PALETTE[h % PALETTE.length];
  }
  return readableOn(base, rowBackground());
}

export function applyTheme(id) {
  const theme = THEMES.find(t => t.id === id) || THEMES[0];
  THEMES.forEach(t => document.body.classList.remove(`theme-${t.id}`));
  document.body.classList.add(`theme-${theme.id}`);
  S.themeIsLight = theme.light;
  S.settings.theme = theme.id;
  try { localStorage.setItem('hh-theme', theme.id); } catch (e) { /* private mode */ }
  paintThemeMeta();
  // Subject colours are written as inline styles, so everything has to repaint.
  S.tonightSignature = null;
  S.scheduleSignature = null;
  renderTonight();
  buildCalendar();
  renderSchedule();
  if ($('history-drawer').classList.contains('open')) showDrawerTab(currentDrawerTab);
}
