// The message and confirm dialogs.
import { $ } from './dom.js';

/* ------------------------------------------------------------------ *
 * Modals
 * ------------------------------------------------------------------ */

export function showMessage(text) {
  $('modal-text').textContent = text;
  $('modal-cancel-btn').classList.add('hidden');
  $('modal-close-btn').textContent = 'OK';
  $('message-modal').classList.remove('hidden');
  $('modal-close-btn').onclick = () => $('message-modal').classList.add('hidden');
}

export function confirmAction(text, confirmLabel, onConfirm) {
  $('modal-text').textContent = text;
  $('modal-cancel-btn').classList.remove('hidden');
  $('modal-close-btn').textContent = confirmLabel;
  $('message-modal').classList.remove('hidden');
  $('modal-cancel-btn').onclick = () => $('message-modal').classList.add('hidden');
  $('modal-close-btn').onclick = () => {
    $('message-modal').classList.add('hidden');
    onConfirm();
  };
}
