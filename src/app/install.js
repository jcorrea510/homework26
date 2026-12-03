// Installing to the home screen: the generated icon and manifest, and the install button.
import { $ } from './dom.js';

/* ------------------------------------------------------------------ *
 * Installable app
 *
 * The icon is drawn on a canvas and the manifest is built as a blob, so the
 * whole thing still ships as one file with nothing to upload alongside it.
 * ------------------------------------------------------------------ */

let installPrompt = null;

function buildAppIcon() {
  const size = 512, r = 112;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cs = getComputedStyle(document.body);
  const accent = cs.getPropertyValue('--accent').trim() || '#5b8def';
  const ink = cs.getPropertyValue('--on-accent').trim() || '#ffffff';

  ctx.fillStyle = accent;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(0, 0, size, size, r);
  else ctx.rect(0, 0, size, size);
  ctx.fill();

  // A clock face with a tick mark through it: time plus done.
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 26;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 150, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 46;
  ctx.beginPath();
  ctx.moveTo(168, 262);
  ctx.lineTo(232, 328);
  ctx.lineTo(348, 190);
  ctx.stroke();

  return canvas.toDataURL('image/png');
}

export function installAppBits() {
  try {
    const icon = buildAppIcon();
    const cs = getComputedStyle(document.body);

    const apple = document.createElement('link');
    apple.rel = 'apple-touch-icon';
    apple.href = icon;
    document.head.appendChild(apple);

    const favicon = document.createElement('link');
    favicon.rel = 'icon';
    favicon.type = 'image/png';
    favicon.href = icon;
    document.head.appendChild(favicon);

    const manifest = {
      name: 'Homework Hub',
      short_name: 'Homework',
      start_url: location.pathname,
      scope: location.pathname,
      display: 'standalone',
      orientation: 'portrait',
      background_color: cs.getPropertyValue('--bg').trim() || '#0a0d14',
      theme_color: cs.getPropertyValue('--accent').trim() || '#5b8def',
      icons: [{ src: icon, sizes: '512x512', type: 'image/png', purpose: 'any maskable' }]
    };
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' }));
    document.head.appendChild(link);
  } catch (e) {
    console.error("Couldn't set up the app icon:", e);
  }
}

/** Runs once at startup, from main.js. */
export function initInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    $('install-btn').classList.remove('hidden');
    $('install-hint').textContent = 'Adds a Homework Hub icon to your home screen and opens without the browser bars.';
  });

  $('install-btn').onclick = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    $('install-btn').classList.add('hidden');
  };
}
