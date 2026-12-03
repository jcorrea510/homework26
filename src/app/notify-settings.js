// The Notifications section of Settings: notifications on or off for this device
// (with what's in the way, if anything), a test, and which notifications to get
// (saved to the account as settings.notify, so every device follows them).
//
// API for the Settings panel: put <div id="settings-notifications"></div> where the
// section goes and call renderNotifySettings() (main.js calls initNotifySettings()
// once at startup, which renders it and keeps it up to date). Without that element,
// the section goes at the top of the Settings panel.
import { S } from './state.js';
import { saveSettings } from './db.js';
import { $ } from './dom.js';
import {
  deviceName, isAppleTouch, pushErrorText, pushState, restorePush, resyncNow,
  sendTestNotification, turnOffNotifications, turnOnNotifications,
} from './notifications.js';
import { BREAK_MINUTES, WARN_MINUTES, currentNotify, normalizeNotify } from './schedule-engine.js';

const SLOT_ID = 'settings-notifications';

let root = null;        // the element the section was built in
let testTimer = null;

/* ------------------------------------------------------------------ *
 * Copy for each state of this device
 * ------------------------------------------------------------------ */

const ALWAYS = 'They come from the server, so they arrive even when Homework Hub is closed.';

function deviceCopy(state) {
  const device = deviceName();
  const apple = isAppleTouch();
  switch (state) {
    case 'needs-install': return {
      status: 'Needs the Home Screen app', tone: 'muted', disabled: true,
      foot: 'On iPhone and iPad, notifications only work from the Home Screen app. In Safari, tap Share, then Add to Home Screen, and open Homework Hub from there.',
    };
    case 'unsupported': return {
      status: 'Not available here', tone: 'muted', disabled: true,
      foot: apple ? 'Notifications need iOS 16.4 or later. Update in Settings › General › Software Update.'
                  : "This browser can't get web notifications. Try Safari, Chrome or Edge.",
    };
    case 'signed-out': return { status: 'Sign in to turn them on', tone: 'muted', disabled: true, foot: ALWAYS };
    case 'blocked': return {
      status: `Blocked in ${apple ? device : 'browser'} settings`, tone: 'bad', disabled: true,
      foot: apple ? 'Open Settings › Notifications › Homework and turn on Allow Notifications, then come back here.'
                  : "Allow notifications for this site in your browser's settings, then come back here.",
    };
    case 'asking': return { status: 'Waiting for your answer…', tone: 'muted', on: true, busy: true, foot: ALWAYS };
    case 'connecting': return { status: 'Connecting…', tone: 'muted', on: true, busy: true, foot: ALWAYS };
    case 'on': return {
      status: `On for this ${device}`, tone: 'good', on: true, test: true,
      foot: `${ALWAYS} Turn them on for each device you use.`,
    };
    case 'error': return {
      status: "Couldn't connect. Tap to try again", tone: 'bad', on: true,
      foot: pushErrorText() || ALWAYS,
    };
    case 'unavailable': return {
      status: "Can't reach the server. Tap to try again", tone: 'bad',
      foot: "The server that sends notifications isn't answering right now. While Homework Hub is open, you'll still get them here.",
    };
    default: return { status: `Off on this ${device}`, tone: 'muted', foot: ALWAYS };
  }
}

/* ------------------------------------------------------------------ *
 * Markup
 * ------------------------------------------------------------------ */

const switchRow = (id, title, sub, { cls = '' } = {}) => `
  <button type="button" class="set-row${cls}" id="${id}" role="switch" aria-checked="false" aria-describedby="${id}-sub">
    <span class="set-text"><span class="set-title">${title}</span>
      <span class="set-sub" id="${id}-sub">${sub}</span></span>
    <span class="switch" aria-hidden="true"></span>
  </button>`;

const choiceRow = (id, label, values, unit) => `
  <div class="set-row is-sub nset-choice" id="row-${id}">
    <span class="set-text"><span class="set-title" id="${id}-label">${label}</span></span>
    <div class="segmented nset-seg" id="${id}" role="radiogroup" aria-labelledby="${id}-label">
      ${values.map(v => `<button type="button" role="radio" aria-checked="false" tabindex="-1" data-value="${v}" aria-label="${v} ${unit}${v === 1 ? '' : 's'}">${v}</button>`).join('')}
    </div>
  </div>`;

function markup(withHead) {
  return `
  <section class="set-group nset-group" aria-labelledby="sg-notify">
    <h3 class="set-head${withHead ? '' : ' sr-only'}" id="sg-notify">Notifications</h3>
    <div class="set-list">
      <button type="button" class="set-row" id="set-notify" role="switch" aria-checked="false" aria-describedby="notify-status">
        <span class="set-text">
          <span class="set-title">Notifications</span>
          <span class="set-sub" id="notify-status"></span>
        </span>
        <span class="switch" aria-hidden="true"></span>
      </button>
      <button type="button" class="set-row" id="notify-test" hidden>
        <span class="set-text"><span class="set-title set-title-accent">Send a test notification</span></span>
        <span class="set-value" id="notify-test-msg" aria-live="polite"></span>
      </button>
    </div>
    <p class="set-foot" id="notify-foot"></p>
  </section>

  <section class="set-group nset-group" id="sg-notify-types" aria-labelledby="sg-notify-types-h">
    <h3 class="set-head" id="sg-notify-types-h">Notify me</h3>
    <div class="set-list">
      ${switchRow('set-n-start', 'Time to start', 'When a task’s start time arrives.')}
      ${switchRow('set-n-warn', 'Minutes left', 'A heads-up before time runs out.')}
      ${choiceRow('set-n-warn-min', 'Minutes before time’s up', WARN_MINUTES, 'minute')}
      ${switchRow('set-n-end', 'Time’s up', 'When a task’s time runs out.')}
      ${switchRow('set-n-endnext', 'Say what’s next', 'Adds the next task, like “Next up: Lab report.”', { cls: ' is-sub' })}
      ${switchRow('set-n-break', 'Break reminder', 'A nudge to come back if a break runs long.')}
      ${choiceRow('set-n-break-min', 'Minutes into a break', BREAK_MINUTES, 'minute')}
    </div>
    <p class="set-foot" id="notify-types-foot"></p>
  </section>`;
}

/* ------------------------------------------------------------------ *
 * Painting
 * ------------------------------------------------------------------ */

function setSwitch(el, on) {
  el.setAttribute('aria-checked', String(!!on));
  el.querySelector('.switch')?.classList.toggle('on', !!on);
}

/** A dependent row: dimmed and out of the tab order while its parent switch is off. */
function setEnabled(row, enabled) {
  row.classList.toggle('is-off', !enabled);
  row.querySelectorAll('button').forEach(b => { b.disabled = !enabled; });
  if (row.getAttribute('role') === 'switch') { row.disabled = !enabled; }
}

function paintChoice(id, value) {
  root.querySelectorAll(`#${id} [role="radio"]`).forEach(b => {
    const on = Number(b.dataset.value) === value;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  });
}

function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }

/** Brings the section in line with this device and the account's settings. */
export function paintNotifySettings() {
  if (!root || !root.isConnected) return;
  const state = pushState();
  const c = deviceCopy(state);
  const main = $('set-notify');
  setSwitch(main, c.on);
  main.setAttribute('aria-disabled', String(!!c.disabled));
  main.setAttribute('aria-busy', String(!!c.busy));
  main.classList.toggle('is-locked', !!c.disabled);
  const status = $('notify-status');
  status.textContent = c.status;
  status.className = `set-sub nset-status is-${c.tone}`;
  $('notify-foot').textContent = c.foot;
  $('notify-test').hidden = !c.test;

  const n = currentNotify();
  setSwitch($('set-n-start'), n.start);
  setSwitch($('set-n-warn'), n.warn);
  $('set-n-warn-sub').textContent = n.warn
    ? `A heads-up ${plural(n.warnMinutes, 'minute')} before time runs out.`
    : 'A heads-up before time runs out.';
  paintChoice('set-n-warn-min', n.warnMinutes);
  setEnabled($('row-set-n-warn-min'), n.warn);

  setSwitch($('set-n-end'), n.end);
  setSwitch($('set-n-endnext'), n.end && n.nextUp);
  setEnabled($('set-n-endnext'), n.end);

  setSwitch($('set-n-break'), n.breakEnd);
  $('set-n-break-sub').textContent = n.breakEnd
    ? `A nudge to come back once a break hits ${plural(n.breakMinutes, 'minute')}.`
    : 'A nudge to come back if a break runs long.';
  paintChoice('set-n-break-min', n.breakMinutes);
  setEnabled($('row-set-n-break-min'), n.breakEnd);

  const here = state === 'on' ? '' : state === 'needs-install' || state === 'unsupported'
    ? ' This device can’t get them, but your others will.'
    : ` Turn on notifications above to get them on this ${deviceName()} too.`;
  $('notify-types-foot').textContent =
    `These apply on every device signed in to your account. Minutes left is skipped for tasks shorter than the warning.${here}`;
}

/* ------------------------------------------------------------------ *
 * Actions
 * ------------------------------------------------------------------ */

/** Saves a change to the account's notification settings and resends tonight's plan. */
function saveNotify(change) {
  // Always the whole object: a merge write replaces nested maps
  saveSettings({ notify: normalizeNotify({ ...currentNotify(), ...change }) });
  paintNotifySettings();
  resyncNow();
}

function onMainSwitch() {
  const state = pushState();
  if (state === 'on') turnOffNotifications();
  else if (state === 'off' || state === 'error' || state === 'unavailable') turnOnNotifications();   // inside the tap: iOS needs that
  paintNotifySettings();
}

async function onTest() {
  const btn = $('notify-test'), msg = $('notify-test-msg');
  clearTimeout(testTimer);
  btn.disabled = true;
  msg.textContent = 'Sending…';
  msg.className = 'set-value';
  const { result, text } = await sendTestNotification();
  btn.disabled = false;
  msg.textContent = text;
  msg.className = `set-value ${result === 'sent' ? 'is-good' : result === 'local' ? '' : 'is-bad'}`;
  testTimer = setTimeout(() => { msg.textContent = ''; msg.className = 'set-value'; }, 4000);
}

/** Radio group keys: arrows move and choose, Home/End jump. */
function wireChoice(id, key) {
  const group = $(id);
  const pick = (b) => { if (b && !b.disabled) { saveNotify({ [key]: Number(b.dataset.value) }); b.focus(); } };
  group.addEventListener('click', (e) => pick(e.target.closest('[role="radio"]')));
  group.addEventListener('keydown', (e) => {
    const all = [...group.querySelectorAll('[role="radio"]')];
    const i = all.indexOf(document.activeElement);
    if (i < 0) return;
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    pick(all[Math.max(0, Math.min(all.length - 1, to))]);
  });
}

function wire() {
  $('set-notify').addEventListener('click', onMainSwitch);
  $('notify-test').addEventListener('click', onTest);
  const toggle = (id, key) => $(id).addEventListener('click', () => {
    if ($(id).disabled) return;
    saveNotify({ [key]: !currentNotify()[key] });
  });
  toggle('set-n-start', 'start');
  toggle('set-n-warn', 'warn');
  toggle('set-n-end', 'end');
  toggle('set-n-endnext', 'nextUp');
  toggle('set-n-break', 'breakEnd');
  wireChoice('set-n-warn-min', 'warnMinutes');
  wireChoice('set-n-break-min', 'breakMinutes');
}

/**
 * Builds the section in `container` (default: #settings-notifications; if the page
 * has none, a new one at the top of the Settings panel) the first time, then paints it.
 * Safe to call on every render of the Settings panel.
 */
export function renderNotifySettings(container = $(SLOT_ID)) {
  if (!container) {
    const panel = document.querySelector('[data-panel="settings"]');
    if (!panel) return;
    container = document.createElement('div');
    container.id = SLOT_ID;
    panel.prepend(container);
  }
  if (root !== container || !container.querySelector('#set-notify')) {
    root = container;
    root.classList.add('nset');
    // Inside a group that already has the "Notifications" heading, don't repeat it
    root.innerHTML = markup(!container.closest('.set-group'));
    wire();
  }
  paintNotifySettings();
}

/** Runs once at startup, from main.js. */
export function initNotifySettings() {
  renderNotifySettings();
  window.addEventListener('hh-notify-state', paintNotifySettings);
  // Coming back from the system settings (say, after allowing notifications there)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!S.pushReady && S.userId) restorePush();
    paintNotifySettings();
  });
}
