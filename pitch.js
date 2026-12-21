// Pure pitch math for the tabla tuner: no DOM, no Web Audio.
// Loaded as an ES module by app.js in the browser and by the Node tests.

export const SWAR_NAMES = [
  'Sa', 'komal Re', 'Re', 'komal Ga', 'Ga', 'Ma',
  'tivra Ma', 'Pa', 'komal Dha', 'Dha', 'komal Ni', 'Ni',
];

export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/** Equal-tempered frequency of a note (index 0 = C) in the given octave (A4 = a4). */
export function noteFreq(index, octave = 4, a4 = 440) {
  const midi = 12 * (octave + 1) + index;
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/** Root-mean-square level of a buffer (0 for silence, ~0.707 for a full-scale sine). */
export function rms(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return buf.length ? Math.sqrt(sum / buf.length) : 0;
}

/**
 * YIN pitch detection (de Cheveigné & Kawahara, 2002).
 * Returns { freq, confidence } or null when no clear pitch lies in [minFreq, maxFreq].
 * confidence is 1 - (normalized difference at the chosen lag), so 1 means perfectly periodic.
 */
export function yin(buf, sampleRate, { minFreq = 60, maxFreq = 1000, threshold = 0.15 } = {}) {
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq));
  const tauMax = Math.min(Math.ceil(sampleRate / minFreq), Math.floor(buf.length / 2));
  if (tauMax <= tauMin + 1) return null;
  const W = buf.length - tauMax; // integration window, same length for every lag

  // Step 2: difference function d(tau).
  const d = new Float64Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i < W; i++) {
      const diff = buf[i] - buf[i + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }

  // Step 3: cumulative mean normalized difference d'(tau).
  const cmnd = new Float64Array(tauMax + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    cmnd[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }

  // Step 4: first dip below the threshold, then walk down to the bottom of that dip.
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 <= tauMax && cmnd[t + 1] < cmnd[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;
  // A dip that sits on the edge of the search range belongs to a pitch outside it.
  if (tau === tauMin && cmnd[tauMin - 1] < cmnd[tauMin]) return null;
  if (tau === tauMax) return null;
  // A pitch above maxFreq also dips at whole multiples of its period, which can land in range.
  // If a clear dip sits at tau/2 or tau/3 too, the real pitch is above the range.
  for (const k of [2, 3]) {
    const t = Math.round(tau / k);
    if (t < 2) break;
    if (Math.min(cmnd[t - 1], cmnd[t], cmnd[t + 1]) < threshold) return null;
  }

  // Step 5: parabolic interpolation on the raw difference function.
  const s0 = d[tau - 1], s1 = d[tau], s2 = d[tau + 1];
  const denom = s0 + s2 - 2 * s1;
  const shift = denom > 0 ? (s0 - s2) / (2 * denom) : 0;
  const period = tau + Math.max(-1, Math.min(1, shift));

  return { freq: sampleRate / period, confidence: 1 - cmnd[tau] };
}

/**
 * Map a frequency to the nearest swar relative to Sa (saIndex 0 = C … 11 = B).
 * Equal temperament; the octave is folded away (octaveOffset says how many octaves from Sa4).
 */
export function freqToSwar(freq, saIndex, a4 = 440) {
  if (!(freq > 0)) return null;
  const saFreq = noteFreq(saIndex, 4, a4);
  const semitones = 12 * Math.log2(freq / saFreq);
  const n = Math.round(semitones);
  const index = ((n % 12) + 12) % 12;
  return {
    index,
    name: SWAR_NAMES[index],
    cents: (semitones - n) * 100,
    octaveOffset: Math.floor(n / 12),
  };
}

/**
 * Nearest equal-tempered note, e.g. 138.6 Hz → { name: 'C♯', octave: 3, label: 'C♯3', cents: … }.
 * Octaves follow scientific pitch notation (middle C = C4, A4 = a4 Hz).
 */
export function freqToNote(freq, a4 = 440) {
  if (!(freq > 0)) return null;
  const midiFloat = 69 + 12 * Math.log2(freq / a4);
  const midi = Math.round(midiFloat);
  const index = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return {
    name: NOTE_NAMES[index],
    octave,
    label: `${NOTE_NAMES[index]}${octave}`,
    cents: (midiFloat - midi) * 100,
  };
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const toCents = (f) => 1200 * Math.log2(f / 440);
const fromCents = (c) => 440 * Math.pow(2, c / 1200);

/**
 * Steadies a stream of raw pitch estimates.
 *  - median of the last `window` estimates removes one-frame spikes;
 *  - an exponential moving average (in cents) smooths what is left;
 *  - a move of more than `jumpCents` that persists for `jumpFrames` frames snaps
 *    straight to the new pitch instead of gliding;
 *  - when input stops (null), the last value is held for `holdMs`, marked held: true.
 * push(freqOrNull, nowMs) returns { freq, held } or null.
 */
export function createSmoother({ window = 5, alpha = 0.3, jumpCents = 60, jumpFrames = 3, holdMs = 1500 } = {}) {
  let history = [];
  let pending = [];
  let ema = null;
  let lastSeen = 0;

  function reset() {
    history = [];
    pending = [];
    ema = null;
  }

  function push(freq, now) {
    if (!(freq > 0)) {
      pending = [];
      if (ema === null) return null;
      if (now - lastSeen <= holdMs) return { freq: fromCents(ema), held: true };
      reset();
      return null;
    }

    const c = toCents(freq);
    lastSeen = now;

    if (ema === null) {
      history = [c];
      ema = c;
    } else if (Math.abs(c - ema) > jumpCents) {
      pending.push(c);
      if (pending.length >= jumpFrames) {
        if (Math.max(...pending) - Math.min(...pending) <= jumpCents) {
          history = pending.slice(-window);
          ema = median(history);
          pending = [];
        } else {
          pending.shift(); // not a consistent new pitch yet
        }
      }
    } else {
      pending = [];
      history.push(c);
      if (history.length > window) history.shift();
      ema += alpha * (median(history) - ema);
    }
    return { freq: fromCents(ema), held: false };
  }

  return { push, reset };
}
