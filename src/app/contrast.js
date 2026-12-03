// Colour contrast helpers (WCAG 2.1): no imports, so tests can load this file directly.

function channels(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function toHex([r, g, b]) {
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** Relative luminance of a #rrggbb colour. */
export function luminance(hex) {
  return channels(hex)
    .map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
}

/** Contrast ratio between two #rrggbb colours, 1 to 21. */
export function contrastRatio(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Moves a colour toward black (amount > 0) or white (amount < 0), 0 to 1. */
export function shade(hex, amount) {
  const target = amount < 0 ? 255 : 0;
  const k = Math.abs(amount);
  return toHex(channels(hex).map(v => Math.round(v + (target - v) * k)));
}

const cache = new Map();
/**
 * The colour, darkened on a light background or lightened on a dark one, in small
 * steps until it reads at `min`:1 against `bg` (4.5 for text). Cached per pair.
 */
export function readableOn(hex, bg, min = 4.5) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '') || !/^#[0-9a-f]{6}$/i.test(bg || '')) return hex;
  const key = `${hex}|${bg}|${min}`;
  if (cache.has(key)) return cache.get(key);
  const dir = luminance(bg) > 0.4 ? 1 : -1;
  let out = hex, amt = 0;
  while (contrastRatio(out, bg) < min && amt < 0.8) { amt += 0.04; out = shade(hex, dir * amt); }
  cache.set(key, out);
  return out;
}
