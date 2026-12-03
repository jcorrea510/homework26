// Installing to the home screen: the App group in Settings (hidden when already installed),
// the browser's install prompt, and the Safari instructions on iPhone and iPad.
// The icon, launch screens and manifest are static files (icons/, manifest.webmanifest).
import { $ } from './dom.js';

let installPrompt = null;

/** iPhone, iPad (which reports itself as a Mac with touch) or iPod. */
export function isAppleTouch() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

/** Running as the installed Home Screen app. */
export function isInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

function paintInstall() {
  const installed = isInstalled();
  const ios = isAppleTouch();
  $('sg-app').hidden = installed;
  $('install-btn').hidden = installed || !installPrompt;
  $('install-ios').hidden = installed || !ios || !!installPrompt;
  $('install-other').hidden = installed || ios || !!installPrompt;
}

/** Runs once at startup, from main.js. */
export function initInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    paintInstall();
  });
  window.addEventListener('appinstalled', () => { installPrompt = null; paintInstall(); });

  $('install-btn').onclick = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    paintInstall();
  };
  paintInstall();
}
