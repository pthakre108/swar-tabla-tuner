// Run with: node --test   (from the repo root; no npm install needed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yin, rms, freqToSwar, freqToNote, noteFreq, createSmoother, SWAR_NAMES } from '../pitch.js';

const N = 4096; // same buffer size the app uses

// Deterministic PRNG so noisy tests are reproducible.
function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sum of harmonics: amps[k] is the amplitude of harmonic k+1. */
function tone(freq, sampleRate, { amps = [1], noise = 0, phase = 0.3, seed = 1 } = {}) {
  const rand = mulberry32(seed);
  const buf = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let v = 0;
    amps.forEach((a, k) => { v += a * Math.sin(2 * Math.PI * freq * (k + 1) * i / sampleRate + phase * (k + 1)); });
    buf[i] = 0.5 * v + noise * (rand() * 2 - 1);
  }
  return buf;
}

const centsOff = (got, want) => 1200 * Math.log2(got / want);

for (const sr of [44100, 48000]) {
  test(`YIN: pure sines within ±1 cent at ${sr} Hz`, () => {
    for (const f of [80, 110, 146.83, 196, 261.63, 277.18, 329.63, 440, 523.25, 659.26, 880, 900]) {
      const r = yin(tone(f, sr), sr);
      assert.ok(r, `no pitch for ${f} Hz`);
      const off = centsOff(r.freq, f);
      assert.ok(Math.abs(off) < 1, `${f} Hz read as ${r.freq.toFixed(3)} (${off.toFixed(2)} cents)`);
      assert.ok(r.confidence > 0.9);
    }
  });

  test(`YIN: harmonic-rich tones, no octave errors at ${sr} Hz`, () => {
    const spectra = [
      [1, 0.6, 0.4, 0.25, 0.15],   // decaying overtones
      [0.5, 1, 0.5, 0.3],          // second harmonic louder than the fundamental
      [1, 0, 0.7, 0, 0.4],         // odd harmonics only
    ];
    for (const amps of spectra) {
      for (const f of [98, 196, 277.18, 392, 523.25]) {
        const r = yin(tone(f, sr, { amps }), sr);
        assert.ok(r, `no pitch for ${f} Hz, amps ${amps}`);
        const off = centsOff(r.freq, f);
        assert.ok(Math.abs(off) < 2, `${f} Hz (amps ${amps}) read as ${r.freq.toFixed(2)} (${off.toFixed(1)} cents)`);
      }
    }
  });

  // Single-frame accuracy under ~22 dB SNR must stay inside the ±5 cent "in tune" zone;
  // the smoother then averages across frames.
  test(`YIN: sine with noise still within ±5 cents at ${sr} Hz`, () => {
    for (const f of [130.81, 261.63, 523.25]) {
      const r = yin(tone(f, sr, { noise: 0.05, seed: Math.round(f) }), sr, { threshold: 0.2 });
      assert.ok(r, `no pitch for ${f} Hz with noise`);
      const off = centsOff(r.freq, f);
      assert.ok(Math.abs(off) < 5, `${f} Hz noisy read as ${r.freq.toFixed(2)} (${off.toFixed(1)} cents)`);
    }
  });
}

test('YIN: silence and white noise give no pitch', () => {
  assert.equal(yin(new Float32Array(N), 48000), null);
  const rand = mulberry32(42);
  const noise = Float32Array.from({ length: N }, () => rand() * 2 - 1);
  assert.equal(yin(noise, 48000), null);
});

test('YIN: pitches outside the search range are rejected', () => {
  for (const f of [1100, 1500, 2000, 3000]) {
    assert.equal(yin(tone(f, 48000), 48000, { minFreq: 60, maxFreq: 1000 }), null, `${f} Hz`);
  }
  assert.equal(yin(tone(40, 48000), 48000, { minFreq: 60, maxFreq: 1000 }), null);
});

test('rms', () => {
  assert.equal(rms(new Float32Array(16)), 0);
  const s = tone(440, 48000); // amplitude 0.5
  assert.ok(Math.abs(rms(s) - 0.5 / Math.SQRT2) < 0.01);
});

test('noteFreq: reference pitches', () => {
  assert.ok(Math.abs(noteFreq(9, 4) - 440) < 1e-9);
  assert.ok(Math.abs(noteFreq(0, 4) - 261.6256) < 1e-3);
  assert.ok(Math.abs(noteFreq(1, 4) - 277.1826) < 1e-3);
  assert.ok(Math.abs(noteFreq(0, 4, 442) - 261.6256 * 442 / 440) < 1e-3);
});

test('freqToSwar: every swar for every Sa', () => {
  for (let sa = 0; sa < 12; sa++) {
    for (let k = 0; k < 12; k++) {
      const f = noteFreq(sa, 4) * Math.pow(2, k / 12);
      const s = freqToSwar(f, sa);
      assert.equal(s.index, k);
      assert.equal(s.name, SWAR_NAMES[k]);
      assert.ok(Math.abs(s.cents) < 1e-6);
    }
  }
});

test('freqToSwar: known examples', () => {
  const s1 = freqToSwar(277.18, 1); // Sa = C♯, playing C♯4
  assert.equal(s1.name, 'Sa');
  assert.ok(Math.abs(s1.cents) < 0.1);
  assert.equal(freqToSwar(392, 0).name, 'Pa');        // G over Sa = C
  assert.equal(freqToSwar(349.23, 0).name, 'Ma');     // F over Sa = C
  assert.equal(freqToSwar(369.99, 0).name, 'tivra Ma');
  assert.equal(freqToSwar(311.13, 0).name, 'komal Ga');
  assert.equal(freqToSwar(440, 4).name, 'Ma');        // A over Sa = E
});

test('freqToSwar: cents sign and rounding near ±50', () => {
  const sa = noteFreq(0, 4);
  const at = (c) => freqToSwar(sa * Math.pow(2, c / 1200), 0);
  assert.equal(at(10).name, 'Sa');  assert.ok(Math.abs(at(10).cents - 10) < 1e-6);
  assert.equal(at(-10).name, 'Sa'); assert.ok(Math.abs(at(-10).cents + 10) < 1e-6);
  assert.equal(at(49).name, 'Sa');
  assert.equal(at(51).name, 'komal Re'); assert.ok(Math.abs(at(51).cents + 49) < 1e-6);
  assert.equal(at(-49).name, 'Sa');
  assert.equal(at(-51).name, 'Ni');      assert.ok(Math.abs(at(-51).cents - 49) < 1e-6);
});

test('freqToSwar: octaves fold to the same swar; Ni wraps to upper Sa', () => {
  const sa = noteFreq(2, 4); // D
  for (const oct of [-2, -1, 0, 1, 2]) {
    const s = freqToSwar(sa * Math.pow(2, oct) * Math.pow(2, 7 / 12), 2);
    assert.equal(s.name, 'Pa');
    assert.equal(s.octaveOffset, oct);
  }
  const s = freqToSwar(sa * 2 * Math.pow(2, -30 / 1200), 2); // 30 cents below upper Sa
  assert.equal(s.name, 'Sa');
  assert.equal(s.octaveOffset, 1);
  assert.ok(Math.abs(s.cents + 30) < 1e-6);
});

test('freqToSwar: invalid input', () => {
  assert.equal(freqToSwar(0, 0), null);
  assert.equal(freqToSwar(-5, 0), null);
  assert.equal(freqToSwar(NaN, 0), null);
});

test('smoother: a single outlier is ignored', () => {
  const sm = createSmoother();
  let t = 0;
  for (let i = 0; i < 10; i++) sm.push(261.63, (t += 16));
  const spike = sm.push(523.25, (t += 16)); // one-frame octave error
  assert.ok(Math.abs(centsOff(spike.freq, 261.63)) < 1);
  const after = sm.push(261.63, (t += 16));
  assert.ok(Math.abs(centsOff(after.freq, 261.63)) < 1);
});

test('smoother: a sustained jump snaps within jumpFrames', () => {
  const sm = createSmoother({ jumpFrames: 3 });
  let t = 0, out;
  for (let i = 0; i < 10; i++) sm.push(261.63, (t += 16));
  for (let i = 0; i < 3; i++) out = sm.push(392, (t += 16));
  assert.ok(Math.abs(centsOff(out.freq, 392)) < 1, `got ${out.freq}`);
});

test('smoother: converges on a steady input and damps jitter', () => {
  const sm = createSmoother();
  let t = 0, out;
  out = sm.push(440 * Math.pow(2, 20 / 1200), (t += 16)); // start 20 cents off
  for (let i = 0; i < 40; i++) {
    const jitter = (i % 2 ? 4 : -4); // ±4 cents flicker
    out = sm.push(440 * Math.pow(2, jitter / 1200), (t += 16));
  }
  assert.ok(Math.abs(centsOff(out.freq, 440)) < 2, `got ${centsOff(out.freq, 440)} cents`);
});

test('smoother: holds the last reading, then expires', () => {
  const sm = createSmoother({ holdMs: 1500 });
  for (let t = 0; t <= 160; t += 16) sm.push(293.66, t);
  const held = sm.push(null, 1000);
  assert.equal(held.held, true);
  assert.ok(Math.abs(centsOff(held.freq, 293.66)) < 1);
  assert.equal(sm.push(null, 2000), null);
  assert.equal(sm.push(null, 2016), null);
  const fresh = sm.push(392, 2032); // new strike after expiry starts fresh
  assert.equal(fresh.held, false);
  assert.ok(Math.abs(centsOff(fresh.freq, 392)) < 1e-6);
});

// ---- Requested checks: swar + cents for different Sa choices, YIN within 2 cents ----

test('freqToSwar: swar and cents for different Sa choices', () => {
  // [Sa index, Sa name, frequency, expected swar, expected cents]
  // Expected cents were computed independently (Python, equal temperament, A4 = 440).
  const cases = [
    [0, 'C', 261.63, 'Sa', 0.03],
    [1, 'C♯', 277.18, 'Sa', -0.02],
    [0, 'C', 277.18, 'komal Re', -0.02],
    [2, 'D', 440.0, 'Pa', 0.0],
    [8, 'G♯', 415.3, 'Sa', -0.02],
    [11, 'B', 493.88, 'Sa', -0.01],
    [9, 'A', 444.0, 'Sa', 15.67],
    [4, 'E', 323.0, 'Sa', -35.16],
    [5, 'F', 466.16, 'Ma', -0.01],
    [6, 'F♯', 185.0, 'Sa', 0.03],
    [0, 'C', 300.0, 'Re', 36.95],
    [7, 'G', 98.0, 'Sa', 0.02],
    [3, 'D♯', 155.56, 'Sa', -0.04],
    [10, 'A♯', 233.08, 'Sa', -0.01],
  ];
  for (const [sa, saName, f, swar, cents] of cases) {
    const s = freqToSwar(f, sa);
    const msg = `Sa=${saName}, ${f} Hz → ${s.name} ${s.cents.toFixed(2)}¢ (want ${swar} ${cents}¢)`;
    assert.equal(s.name, swar, msg);
    assert.ok(Math.abs(s.cents - cents) < 0.01, msg);
  }
});

for (const sr of [44100, 48000]) {
  test(`YIN: generated sine waves within 2 cents at ${sr} Hz`, () => {
    for (const f of [261.63, 277.18, 146.83, 196.0, 220.0, 293.66, 349.23, 392.0, 440.0, 523.25]) {
      const r = yin(tone(f, sr), sr);
      assert.ok(r, `no pitch for ${f} Hz`);
      const off = centsOff(r.freq, f);
      assert.ok(Math.abs(off) < 2, `${f} Hz read as ${r.freq.toFixed(3)} Hz (${off.toFixed(3)} cents)`);
    }
  });
}

test('freqToNote: exact note name and octave', () => {
  // [frequency, expected label, expected cents]
  const cases = [
    [261.63, 'C4', 0.03],
    [277.18, 'C♯4', -0.02],
    [440.0, 'A4', 0],
    [138.59, 'C♯3', -0.02],
    [98.0, 'G2', 0.02],
    [523.25, 'C5', 0.0],
    [493.88, 'B4', -0.01],
    [65.41, 'C2', 0.1],
    [444.0, 'A4', 15.67],
    [254.0, 'B3', 48.79],    // just under halfway to C4
    [255.0, 'C4', -44.41],   // just over halfway, so rounds up into the next octave
  ];
  for (const [f, label, cents] of cases) {
    const n = freqToNote(f);
    assert.equal(n.label, label, `${f} Hz → ${n.label}`);
    assert.ok(Math.abs(n.cents - cents) < 0.05, `${f} Hz → ${n.cents.toFixed(2)} cents (want ${cents})`);
  }
  assert.equal(freqToNote(0), null);
});

test('freqToNote and freqToSwar agree on cents when Sa is that note', () => {
  for (const f of [110, 146.83, 200, 277.18, 333.3, 523.25]) {
    const n = freqToNote(f);
    const saIndex = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'].indexOf(n.name);
    const s = freqToSwar(f, saIndex);
    assert.equal(s.name, 'Sa');
    assert.ok(Math.abs(s.cents - n.cents) < 1e-9);
  }
});
