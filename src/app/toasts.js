// Toast messages.
import { $, escapeHtml } from './dom.js';

/* ------------------------------------------------------------------ *
 * Toasts
 * ------------------------------------------------------------------ */

export function showToast(message, actionLabel, onAction, ms = 8000) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span class="flex-1">${escapeHtml(message)}</span>`;

  const dismiss = () => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  };

  if (actionLabel) {
    const btn = document.createElement('button');
    btn.className = 'shrink-0 font-semibold';
    btn.style.color = 'var(--accent)';
    btn.textContent = actionLabel;
    btn.onclick = () => { onAction(); dismiss(); };
    el.appendChild(btn);
  }

  const close = document.createElement('button');
  close.className = 'shrink-0 text-lg leading-none';
  close.style.color = 'var(--muted)';
  close.innerHTML = '&times;';
  close.onclick = dismiss;
  el.appendChild(close);

  $('toast-wrap').appendChild(el);
  setTimeout(dismiss, ms);
}
