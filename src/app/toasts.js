// Toast messages: short notes at the bottom corner (on the phone, just above the tab bar).
//
//   showToast(message, { action, onAction, ms = 5000, tone = 'info' })
//   showToast(message, actionLabel, onAction, ms = 8000)      (older form, still works)
//
// tone 'error' adds an alert icon, is announced right away (role="alert") and stays until
// it's dismissed or its action is used. At most three toasts show; a fourth replaces the
// oldest. The same message again while it's still up refreshes it rather than stacking.
// Timers pause while a finger or the pointer is on a toast. Returns { dismiss }.
import { $, escapeHtml } from './dom.js';

const MAX_TOASTS = 3;
const MERGE_MS = 5000;
const ERROR_ICON = '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>';

const live = [];   // the toasts on screen, oldest first

function normalise(actionOrOpts, onAction, ms) {
  if (actionOrOpts && typeof actionOrOpts === 'object') {
    const o = actionOrOpts;
    return { action: o.action || null, onAction: o.onAction || null, ms: o.ms ?? 5000, tone: o.tone || 'info' };
  }
  if (typeof actionOrOpts === 'string' || ms !== undefined) {
    return { action: actionOrOpts || null, onAction: onAction || null, ms: ms ?? 8000, tone: 'info' };
  }
  return { action: null, onAction: null, ms: 5000, tone: 'info' };
}

export function showToast(message, actionOrOpts, onActionArg, msArg) {
  const { action, onAction, ms, tone } = normalise(actionOrOpts, onActionArg, msArg);
  const wrap = $('toast-wrap');
  if (!wrap) return { dismiss() {} };
  const sticky = tone === 'error';

  // The same note again: refresh the one on screen instead of stacking a copy.
  const same = live.find(t => t.message === message && t.tone === tone && (sticky || Date.now() - t.at < MERGE_MS));
  if (same) {
    same.at = Date.now();
    same.setAction(action, onAction);
    same.restart(ms);
    return { dismiss: same.dismiss };
  }

  const el = document.createElement('div');
  el.className = 'toast';
  el.dataset.tone = tone;
  el.setAttribute('role', sticky ? 'alert' : 'status');
  el.innerHTML = `${sticky ? ERROR_ICON : ''}<span class="toast-msg flex-1">${escapeHtml(message)}</span>`;

  let timer = null, remaining = ms, startedAt = 0, gone = false, paused = false;
  const entry = { el, message, tone, at: Date.now() };

  const dismiss = () => {
    if (gone) return;
    gone = true;
    clearTimeout(timer);
    const i = live.indexOf(entry);
    if (i >= 0) live.splice(i, 1);
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  };
  const start = () => {
    if (sticky || gone || paused) return;
    clearTimeout(timer);
    startedAt = Date.now();
    timer = setTimeout(dismiss, remaining);
  };
  const pause = () => {
    if (sticky || paused) return;
    paused = true;
    clearTimeout(timer);
    remaining = Math.max(1200, remaining - (Date.now() - startedAt));
  };
  const resume = () => { if (paused) { paused = false; start(); } };

  let btn = null;
  const setAction = (label, fn) => {
    if (!label) { if (btn) { btn.remove(); btn = null; } return; }
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      el.querySelector('.toast-msg').after(btn);
    }
    btn.textContent = label;
    btn.onclick = () => { dismiss(); if (fn) fn(); };
  };
  setAction(action, onAction);

  // Close: on longer toasts and errors, which don't go away on their own.
  if (sticky || ms >= 8000) {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss');
    close.innerHTML = '<span aria-hidden="true">&times;</span>';
    close.onclick = dismiss;
    el.appendChild(close);
  }

  el.addEventListener('pointerenter', pause);
  el.addEventListener('pointerdown', pause);
  el.addEventListener('pointerleave', resume);
  el.addEventListener('focusin', pause);
  el.addEventListener('focusout', resume);

  Object.assign(entry, {
    dismiss, setAction,
    restart(newMs) { remaining = newMs; paused = false; start(); },
  });
  live.push(entry);
  while (live.length > MAX_TOASTS) live[0].dismiss();

  wrap.appendChild(el);
  start();
  return { dismiss };
}
