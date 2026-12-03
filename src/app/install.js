// Installing to the home screen: the browser's install prompt and the Settings button.
// The icon, launch screens and manifest are static files (icons/, manifest.webmanifest).
import { $ } from './dom.js';

let installPrompt = null;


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
