// The message and confirm dialogs, and the open/close behaviour every popup shares:
// focus moves in and back out, Tab stays inside, and Escape closes the top popup
// (as Cancel) without also closing the menu or focus mode behind it.
import { $ } from './dom.js';

/* ------------------------------------------------------------------ *
 * Popups
 * ------------------------------------------------------------------ */

const stack = [];   // open popups, top last: { overlay, returnTo, onEscape }
let keysWired = false;

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function visibleFocusables(overlay) {
  return [...overlay.querySelectorAll(FOCUSABLE)].filter(el => !el.closest('.hidden'));
}

function onKey(e) {
  const top = stack[stack.length - 1];
  if (!top) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();   // the menu and focus mode stay as they are
    (top.onEscape || (() => closeModal(top.overlay)))();
  } else if (e.key === 'Tab') {
    const items = visibleFocusables(top.overlay);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    const inside = top.overlay.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
  }
}

/**
 * Shows a popup (a .modal-overlay) above everything else. `focusEl` gets focus, or
 * else the popup's first button; `onEscape` runs for Escape (default: close).
 */
export function openModal(overlay, focusEl = null, onEscape = null) {
  if (!keysWired) { document.addEventListener('keydown', onKey, true); keysWired = true; }
  const existing = stack.findIndex(m => m.overlay === overlay);
  const prev = existing >= 0 ? stack.splice(existing, 1)[0] : null;
  const active = document.activeElement;
  const returnTo = prev ? prev.returnTo : (active && active !== document.body && !overlay.contains(active) ? active : null);
  stack.push({ overlay, onEscape, returnTo });
  overlay.classList.remove('hidden');
  const target = focusEl || visibleFocusables(overlay)[0];
  if (target) { try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); } }
}

export function closeModal(overlay) {
  overlay.classList.add('hidden');
  const i = stack.findIndex(m => m.overlay === overlay);
  if (i < 0) return;
  const [entry] = stack.splice(i, 1);
  if (entry.returnTo && entry.returnTo.isConnected && !entry.returnTo.closest('.hidden')) {
    try { entry.returnTo.focus({ preventScroll: true }); } catch (e) { /* gone */ }
  }
}

/** True while any popup is open. */
export const modalOpen = () => stack.length > 0;

export function showMessage(text) {
  const modal = $('message-modal');
  $('modal-text').textContent = text;
  $('modal-cancel-btn').classList.add('hidden');
  $('modal-close-btn').textContent = 'OK';
  $('modal-close-btn').onclick = () => closeModal(modal);
  openModal(modal, $('modal-close-btn'));
}

export function confirmAction(text, confirmLabel, onConfirm) {
  const modal = $('message-modal');
  $('modal-text').textContent = text;
  $('modal-cancel-btn').classList.remove('hidden');
  $('modal-close-btn').textContent = confirmLabel;
  $('modal-cancel-btn').onclick = () => closeModal(modal);
  $('modal-close-btn').onclick = () => {
    closeModal(modal);
    onConfirm();
  };
  // Focus starts on Cancel, so a stray Enter doesn't sign out or clear the list.
  openModal(modal, $('modal-cancel-btn'));
}
