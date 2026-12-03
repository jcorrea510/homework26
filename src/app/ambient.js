// Ambient sound, synthesised with the Web Audio API (no files to host).
import { audioCtx, ensureAudio } from './sound.js';

export let ambMode = 'off';
let ambNodes = null, ambTimer = null;

export function stopAmbient() {
  if (ambTimer) { clearInterval(ambTimer); ambTimer = null; }
  if (ambNodes && audioCtx) {
    const t = audioCtx.currentTime;
    try {
      ambNodes.master.gain.cancelScheduledValues(t);
      ambNodes.master.gain.setValueAtTime(ambNodes.master.gain.value, t);
      ambNodes.master.gain.linearRampToValueAtTime(0.0001, t + 1);
      ambNodes.voices.forEach(v => { v.osc.stop(t + 1.1); v.lfo.stop(t + 1.1); });
    } catch (e) { /* already stopped */ }
  }
  ambNodes = null;
  ambMode = 'off';
}

export function startAmbient(mode) {
  stopAmbient();
  ensureAudio();
  if (!audioCtx) return;
  ambMode = mode;

  const master = audioCtx.createGain();
  master.gain.value = 0.0001;
  master.connect(audioCtx.destination);
  master.gain.linearRampToValueAtTime(0.5, audioCtx.currentTime + 3);

  const filter = audioCtx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1500;
  filter.connect(master);

  const delay = audioCtx.createDelay(3);
  delay.delayTime.value = 0.62;
  const feedback = audioCtx.createGain();
  feedback.gain.value = 0.34;
  delay.connect(feedback); feedback.connect(delay); delay.connect(filter);

  // Three detuned sines drifting against each other never land in the same
  // place twice, which is what makes it endless without looping.
  const voices = [110, 164.81, 220].map(freq => {
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const gain = audioCtx.createGain();
    gain.gain.value = 0.07;
    const lfo = audioCtx.createOscillator();
    lfo.frequency.value = 0.03 + Math.random() * 0.06;
    const lfoGain = audioCtx.createGain();
    lfoGain.gain.value = 0.05;
    lfo.connect(lfoGain); lfoGain.connect(gain.gain);
    osc.connect(gain); gain.connect(filter);
    osc.start(); lfo.start();
    return { osc, lfo };
  });

  ambNodes = { master, filter, delay, voices };

  if (mode === 'keys') {
    const scale = [261.63, 293.66, 329.63, 392.00, 440.00, 523.25, 587.33, 659.25];
    ambTimer = setInterval(() => {
      if (!ambNodes || Math.random() > 0.6) return;
      const t = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = scale[Math.floor(Math.random() * scale.length)];
      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
      osc.connect(gain);
      gain.connect(ambNodes.filter);
      gain.connect(ambNodes.delay);
      osc.start(t); osc.stop(t + 2.8);
    }, 1500);
  }
}
