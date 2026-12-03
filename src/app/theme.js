// Themes and the per-course colours.
import { S } from './state.js';
import { PALETTE, SUBJECT_COLORS, THEMES } from './config.js';
import { $ } from './dom.js';
import { currentDrawerTab, showDrawerTab } from './drawer.js';
import { renderSchedule } from './schedule-view.js';
import { renderTonight } from './tonight.js';
import { buildCalendar } from './week.js';

function darken(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.round(((n >> 16) & 255) * (1 - amount));
  const g = Math.round(((n >> 8) & 255) * (1 - amount));
  const b = Math.round((n & 255) * (1 - amount));
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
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
  // The subject palette is tuned for dark panels; on a light theme it washes out.
  return S.themeIsLight ? darken(base, 0.38) : base;
}

export function applyTheme(id) {
  const theme = THEMES.find(t => t.id === id) || THEMES[0];
  THEMES.forEach(t => document.body.classList.remove(`theme-${t.id}`));
  document.body.classList.add(`theme-${theme.id}`);
  S.themeIsLight = theme.light;
  S.settings.theme = theme.id;
  try { localStorage.setItem('hh-theme', theme.id); } catch (e) { /* private mode */ }
  const accent = getComputedStyle(document.body).getPropertyValue('--accent').trim();
  const meta = document.getElementById('meta-theme-color');
  if (meta && accent) meta.setAttribute('content', accent);
  // Subject colours are written as inline styles, so everything has to repaint.
  S.tonightSignature = null;
  S.scheduleSignature = null;
  renderTonight();
  buildCalendar();
  renderSchedule();
  if ($('history-drawer').classList.contains('open')) showDrawerTab(currentDrawerTab);
}
