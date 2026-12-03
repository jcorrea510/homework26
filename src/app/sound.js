// The shared AudioContext and the synthesised chime.

export let audioCtx = null;
export function ensureAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { /* no audio available; not worth interrupting anyone over */ }
}

/** Two-note chime, synthesised so there's no file to host. */
export function playChime() {
  ensureAudio();
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime;
  [880, 1174.66].forEach((freq, i) => {
    const at = t0 + i * 0.19;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(0.22, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.75);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(at);
    osc.stop(at + 0.8);
  });
}

/** Runs once at startup, from main.js. */
export function initSound() {
  document.addEventListener('pointerdown', ensureAudio);
}
