// Swipe actions on task rows: drag a row sideways to reveal an action, then let go past the
// threshold (or flick) to run it. Used by tonight.js and schedule-view.js; styles in
// src/styles/swipe.css. Pointer Events throughout, one row at a time.
//
// How a row is built: attachSwipe(li, { lead, trail }) moves the row's children into a
// .swipe-fg layer (the part that slides) and puts one .swipe-bg layer per side behind it.
// The row itself stays put and clips both. The foreground is transparent, so the coloured
// layer is clipped to the strip the content has uncovered; that reads exactly like an
// opaque row sliding over a coloured background, and the row keeps its own background,
// border and the list's separators.
//
// Gesture rules (the numbers below):
//   - Starts on pointerdown on the row itself: primary button, not on an input, button,
//     select, link or stepper, not while Sortable has picked the row up, and (in a browser
//     tab, not the Home Screen app) not within 20px of the screen's left edge.
//   - Direction: nothing moves until the pointer has gone 10px. Then it's a swipe only if
//     |dx| > 1.2 * |dy|; otherwise the gesture is left to the page (scrolling) for good.
//   - Follows the finger 1:1 up to the commit distance, min(35% of the row, 120px), then
//     with resistance (35%), never past 75% of the row. A side with no action barely moves.
//   - Crossing the commit distance arms the row (solid colour, bigger icon, a tick of
//     haptics where the device allows). Letting go armed runs the action; so does a flick
//     of at least 48px moving faster than 0.45px/ms in the same direction. Anything else
//     springs back.
//   - A second finger, a pointercancel, Escape or the page losing focus cancels.
//   - After a sideways gesture the next click on the row is swallowed, so a swipe never
//     also opens a schedule row.

const LOCK_PX = 10;          // movement before the direction is decided
const LOCK_RATIO = 1.2;      // horizontal wins only if |dx| > |dy| * this
const COMMIT_FRAC = 0.35;    // commit distance as a share of the row's width...
const COMMIT_MAX = 120;      // ...but never more than this
const RUBBER = 0.35;         // how much of the finger's travel past the commit point shows
const CAP_FRAC = 0.75;       // furthest the row moves, as a share of its width
const DEAD_MAX = 18;         // furthest a row moves towards a side with no action
const FLING_V = 0.45;        // px/ms over the last 80ms
const FLING_MIN = 48;        // a flick has to travel at least this far
const EDGE_PX = 20;          // system back-swipe area in a browser tab

const OUT_MS = 240;          // slide out
const BACK_MS = 340;         // spring back
const COLLAPSE_MS = 200;     // row closes up after sliding out
const FADE_MS = 120;         // reduced motion: the whole change

const NO_START = 'input, textarea, select, button, a, label, [contenteditable], .stepper, .sched-stepper, [data-no-swipe]';

const ICON = (d) => `<svg class="sw-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  check: ICON('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  undo: ICON('<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>'),
  moonOff: ICON('<path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/><path d="M3 3l18 18"/>'),
  clockPlus: ICON('<path d="M20.5 13A8.5 8.5 0 1111 4.06"/><path d="M12 8v4l2.5 1.5"/><path d="M18 2.5v6M15 5.5h6"/>'),
};

/** What each kind of swipe looks like. */
export const SWIPE_KINDS = {
  done:       { label: 'Done',        icon: ICONS.check,     tone: 'good' },
  notDone:    { label: 'Not done',    icon: ICONS.undo,      tone: 'accent' },
  notTonight: { label: 'Not tonight', icon: ICONS.moonOff,   tone: 'warn' },
  plus5:      { label: '+5 min',      icon: ICONS.clockPlus, tone: 'accent' },
};

export const prefersReducedMotion = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
};

const isStandalone = () => {
  try { return navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches; } catch (e) { return false; }
};

const IS_IOS = typeof navigator !== 'undefined' &&
  (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/* ------------------------------------------------------------------ *
 * Haptics: navigator.vibrate where it exists (Android). iOS has no API,
 * but Safari 18 gives a tick when a switch checkbox is toggled through
 * its label, so on iOS we toggle a hidden one. Best effort either way.
 * ------------------------------------------------------------------ */
let hapticLabel = null;
function haptic() {
  try {
    if (typeof navigator.vibrate === 'function') { navigator.vibrate(8); return; }
    if (!IS_IOS) return;
    if (!hapticLabel) {
      hapticLabel = document.createElement('label');
      hapticLabel.setAttribute('aria-hidden', 'true');
      hapticLabel.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      input.tabIndex = -1;
      hapticLabel.appendChild(input);
      // Keep the synthetic click, input and change events away from the page's own listeners.
      ['click', 'input', 'change'].forEach(t => hapticLabel.addEventListener(t, e => e.stopPropagation()));
      document.body.appendChild(hapticLabel);
    }
    hapticLabel.click();
  } catch (e) { /* no haptics here */ }
}

/* ------------------------------------------------------------------ *
 * The gesture
 * ------------------------------------------------------------------ */

let g = null;                  // the gesture in progress, if any
const entering = new Map();    // 'listId|taskId' -> time, for the fade-in after a rebuild

/**
 * Makes a row swipeable. Call after the row's markup and listeners are in place; the row's
 * children move into a .swipe-fg layer (listeners and querySelector refs keep working).
 *   lead   action for a swipe to the right, or null
 *   trail  action for a swipe to the left, or null
 * An action is { kind, run, finish, instant }:
 *   kind     a key of SWIPE_KINDS (label, icon, colour)
 *   run()    does it; may return a promise
 *   finish   'slide' (row slides out, then the list repaints it), 'collapse' (slides out
 *            and closes up, for a row that leaves the list) or 'snap' (springs back)
 *   instant  optional () => bool: run at the moment of release, with no slide first
 *            (for actions that must run inside the gesture, like opening Shortcuts)
 *   onLock   optional, called when a gesture on this row turns into a swipe
 *   scope    which list the row belongs to ('tonight', 'schedule'); a rebuilt row fades in
 *            only in the list where it was swiped
 */
export function attachSwipe(li, { lead = null, trail = null, onLock = null, scope = '' } = {}) {
  if (li.querySelector(':scope > .swipe-fg')) return;
  const fg = document.createElement('div');
  fg.className = 'swipe-fg';
  while (li.firstChild) fg.appendChild(li.firstChild);
  // Fading a whole row would fade the action colour too, so the fade moves to the content.
  if (li.style.opacity) { fg.style.opacity = li.style.opacity; li.style.opacity = ''; }

  const bgs = {};
  for (const [side, action] of [['lead', lead], ['trail', trail]]) {
    if (!action) continue;
    const k = SWIPE_KINDS[action.kind];
    const bg = document.createElement('div');
    bg.className = `swipe-bg swipe-bg-${side}`;
    bg.dataset.tone = k.tone;
    bg.setAttribute('aria-hidden', 'true');
    bg.innerHTML = side === 'lead' ? `${k.icon}<span>${k.label}</span>` : `<span>${k.label}</span>${k.icon}`;
    li.appendChild(bg);
    bgs[side] = bg;
  }
  li.appendChild(fg);
  li.classList.add('swipe-row');
  li._swipe = { fg, bgs, lead, trail, onLock, scope };

  // A row rebuilt right after its own swipe fades in rather than popping back.
  const key = enterKey(li);
  const t = entering.get(key);
  if (t && Date.now() - t < 1500) {
    entering.delete(key);
    fadeIn(li);
  }

  li.addEventListener('pointerdown', onPointerDown);
  // iOS: once the row has the gesture, keep the page from scrolling under the finger.
  li.addEventListener('touchmove', (e) => {
    if (g && g.li === li && g.phase === 'swipe' && e.cancelable) e.preventDefault();
  }, { passive: false });
}

/** Drops the gesture in progress (Sortable calls this when it picks a row up). */
export function cancelSwipe() {
  if (!g) return;
  const { li, phase } = g;
  endGesture();
  if (phase === 'swipe') settleBack(li);
}

function onPointerDown(e) {
  const li = e.currentTarget;
  const sw = li._swipe;
  if (g) { cancelSwipe(); return; }                        // a second finger cancels
  if (!sw || !e.isPrimary) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.target.closest?.(NO_START)) return;
  if (li.classList.contains('sortable-chosen') || li.classList.contains('swipe-busy')) return;
  if (e.pointerType !== 'mouse' && !isStandalone() && e.clientX < EDGE_PX) return;

  g = {
    li, id: e.pointerId, type: e.pointerType, phase: 'pending',
    x0: e.clientX, y0: e.clientY, dx: 0, x: 0, w: 0, commit: 0, armed: false, side: null,
    samples: [{ t: now(), x: e.clientX }],
  };
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('keydown', onKey);
  window.addEventListener('blur', cancelSwipe);
  window.addEventListener('pointerdown', onOtherPointerDown);
}

/** A second finger anywhere (a pinch, say) ends the swipe. */
function onOtherPointerDown(e) {
  if (g && e.pointerId !== g.id) cancelSwipe();
}

function onPointerMove(e) {
  if (!g || e.pointerId !== g.id) return;
  const { li } = g;
  if (!li.isConnected || li.classList.contains('sortable-chosen')) { cancelSwipe(); return; }
  const dx = e.clientX - g.x0;
  const dy = e.clientY - g.y0;

  if (g.phase === 'pending') {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK_PX) return;
    if (Math.abs(dx) <= Math.abs(dy) * LOCK_RATIO) { endGesture(); return; }   // vertical: the page scrolls
    g.phase = 'swipe';
    g.w = rowWidth(li);
    g.commit = Math.min(g.w * COMMIT_FRAC, COMMIT_MAX);
    try { li.setPointerCapture?.(e.pointerId); } catch (err) { /* not capturable */ }
    clearTimeout(li._swipeTimer);                 // caught mid spring-back: take over from here
    li.classList.remove('settle-back', 'settle-out', 'hinting');
    li.classList.add('swiping');
    try { li._swipe.onLock?.(); } catch (err) { /* only a courtesy */ }
  }

  if (e.cancelable && g.type === 'mouse') e.preventDefault();   // no text selection while dragging
  const t = now();
  g.samples.push({ t, x: e.clientX });
  while (g.samples.length > 2 && t - g.samples[0].t > 100) g.samples.shift();
  g.dx = dx;
  render(dx);
}

/** Moves the row for a finger offset dx, and sets the side and armed state. */
function render(dx) {
  const { li } = g;
  const sw = li._swipe;
  const side = dx > 0 ? 'lead' : dx < 0 ? 'trail' : null;
  const action = side && sw[side];
  const abs = Math.abs(dx);
  let x;
  if (!action) {
    x = Math.sign(dx) * Math.min(DEAD_MAX, abs * 0.2);
  } else {
    const over = Math.max(0, abs - g.commit);
    x = Math.sign(dx) * Math.min(g.w * CAP_FRAC, abs <= g.commit ? abs : g.commit + over * RUBBER);
  }
  const armed = !!action && abs >= g.commit;
  if (armed && !g.armed) haptic();
  g.armed = armed;
  g.side = action ? side : null;
  g.x = x;
  li.classList.toggle('dir-lead', side === 'lead' && !!action);
  li.classList.toggle('dir-trail', side === 'trail' && !!action);
  li.classList.toggle('armed', armed);
  paint(li, x, g.w);
}

/** Puts the foreground at x and uncovers exactly that much of the action's colour. */
function paint(li, x, w) {
  const { fg, bgs } = li._swipe;
  fg.style.transform = x ? `translate3d(${x}px,0,0)` : '';
  const width = w || rowWidth(li);
  const lead = Math.max(0, x), trail = Math.max(0, -x);
  if (bgs.lead) setClip(bgs.lead, `inset(0 ${Math.max(0, width - lead)}px 0 0)`);
  if (bgs.trail) setClip(bgs.trail, `inset(0 0 0 ${Math.max(0, width - trail)}px)`);
}

function setClip(el, v) { el.style.clipPath = v; el.style.webkitClipPath = v; }

function onPointerUp(e) {
  if (!g || e.pointerId !== g.id) return;
  const st = g;
  st.samples.push({ t: now(), x: e.clientX });  // a pause before letting go is not a flick
  endGesture();
  if (st.phase !== 'swipe') return;             // a tap: leave it to the click
  swallowNextClick(st.li);

  const action = st.side && st.li._swipe[st.side];
  if (action && (st.armed || isFling(st))) commit(st, action);
  else settleBack(st.li);
}

function onPointerCancel(e) {
  if (!g || e.pointerId !== g.id) return;
  cancelSwipe();
}

function onKey(e) { if (e.key === 'Escape') cancelSwipe(); }

function endGesture() {
  if (g) { try { g.li.releasePointerCapture?.(g.id); } catch (e) { /* already released */ } }
  g = null;
  window.removeEventListener('pointermove', onPointerMove, { passive: false });
  window.removeEventListener('pointerup', onPointerUp);
  window.removeEventListener('pointercancel', onPointerCancel);
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('blur', cancelSwipe);
  window.removeEventListener('pointerdown', onOtherPointerDown);
}

function isFling(st) {
  if (Math.abs(st.dx) < FLING_MIN) return false;
  const t = now();
  const pts = st.samples.filter(s => t - s.t <= 80);
  if (pts.length < 2) return false;
  const a = pts[0], b = pts[pts.length - 1];
  const v = (b.x - a.x) / Math.max(1, b.t - a.t);
  return Math.abs(v) > FLING_V && Math.sign(v) === Math.sign(st.dx);
}

function swallowNextClick(li) {
  const swallow = (e) => { e.stopPropagation(); e.preventDefault(); };
  li.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => li.removeEventListener('click', swallow, { capture: true }), 400);
}

/* ------------------------------------------------------------------ *
 * Endings
 * ------------------------------------------------------------------ */

function settleBack(li) {
  if (!li._swipe) return;
  if (prefersReducedMotion()) { resetRow(li); return; }
  li.classList.remove('swiping');
  li.classList.add('settle-back');
  void li.offsetWidth;
  paint(li, 0, rowWidth(li));
  li.classList.remove('armed');
  clearTimeout(li._swipeTimer);
  li._swipeTimer = setTimeout(() => resetRow(li), BACK_MS + 20);
}

function resetRow(li) {
  const sw = li._swipe;
  if (!sw) return;
  clearTimeout(li._swipeTimer);
  li.classList.remove('swiping', 'settle-back', 'settle-out', 'armed', 'dir-lead', 'dir-trail', 'swipe-busy', 'collapsing', 'rm-fade');
  sw.fg.style.transform = '';
  Object.values(sw.bgs).forEach(bg => setClip(bg, ''));
  for (const p of ['height', 'minHeight', 'paddingTop', 'paddingBottom', 'opacity']) li.style[p] = '';
}

function commit(st, action) {
  const { li } = st;
  const dir = st.side === 'lead' ? 1 : -1;
  li.classList.add('swipe-busy');
  const run = () => {
    try {
      Promise.resolve(action.run()).catch(err => console.error('Swipe action failed:', err));
    } catch (err) { console.error('Swipe action failed:', err); }
  };
  // If the list doesn't repaint the row (the change was refused, say), bring it back.
  const restoreLater = (ms) => setTimeout(() => {
    if (li.isConnected && li.classList.contains('swipe-busy')) {
      resetRow(li);
      fadeIn(li);
    }
  }, ms);

  if (action.instant?.()) {
    run();
    resetRow(li);
    return;
  }
  if (action.finish === 'snap') {
    li.classList.remove('swipe-busy');
    run();
    settleBack(li);
    return;
  }

  entering.set(enterKey(li), Date.now());
  if (prefersReducedMotion()) {
    li.classList.remove('swiping');
    li.classList.add('rm-fade');
    li.style.opacity = '0';
    setTimeout(() => { run(); restoreLater(700); }, FADE_MS);
    return;
  }

  li.classList.remove('swiping');
  li.classList.add('settle-out', 'armed');
  void li.offsetWidth;
  const w = rowWidth(li);
  paint(li, dir * (w + 8), w);
  setTimeout(() => {
    if (action.finish !== 'collapse') { run(); restoreLater(900); return; }
    const h = li.getBoundingClientRect().height || li.offsetHeight;
    li.style.height = `${h}px`;
    void li.offsetWidth;
    li.classList.add('collapsing');
    li.style.height = '0px';
    li.style.minHeight = '0px';
    li.style.paddingTop = '0px';
    li.style.paddingBottom = '0px';
    li.style.opacity = '0';
    setTimeout(() => { run(); restoreLater(900); }, COLLAPSE_MS);
  }, OUT_MS);
}

/* ------------------------------------------------------------------ *
 * Small extras
 * ------------------------------------------------------------------ */

/** Briefly tints elements (a row's times after +5 min), so the change is noticed. */
export function flashChange(...els) {
  els.filter(Boolean).forEach(el => {
    el.classList.remove('swipe-flash');
    void el.offsetWidth;
    el.classList.add('swipe-flash');
    setTimeout(() => el.classList.remove('swipe-flash'), 800);
  });
}

const HINT_KEY = 'hh-swipe-hinted';

/**
 * The first time a touch device shows two or more rows in this list, nudges the first
 * row that has a left-swipe action, once, so swiping is discoverable.
 */
export function maybeSwipeHint(list) {
  try {
    if (localStorage.getItem(HINT_KEY)) return;
    if (!window.matchMedia('(hover: none) and (pointer: coarse)').matches || prefersReducedMotion()) return;
  } catch (e) { return; }
  const rows = [...list.children].filter(li => li._swipe);
  if (rows.length < 2) return;
  const li = rows.find(r => r._swipe.trail);
  if (!li) return;
  setTimeout(() => {
    if (!li.isConnected || g || !li.offsetParent) return;           // hidden or busy: try another time
    try { localStorage.setItem(HINT_KEY, '1'); } catch (e) { /* private mode */ }
    li.classList.add('hinting');
    setTimeout(() => li.classList.remove('hinting'), 1400);
  }, 700);
}

function enterKey(li) { return `${li._swipe?.scope || ''}|${li.dataset.id}`; }

function fadeIn(li) {
  li.classList.add('swipe-in');
  setTimeout(() => li.classList.remove('swipe-in'), 400);
}

function rowWidth(li) {
  return li.getBoundingClientRect().width || li.offsetWidth || 320;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
