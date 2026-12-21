// Tests for the reference tone. Run with: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loopLength, toneSamples, encodeWav, makeToneWav } from '../tone.js';
import { yin, noteFreq } from '../pitch.js';

const cents = (a, b) => 1200 * Math.log2(a / b);

test('loop holds a whole number of cycles and stays within 0.1 cent of the target', () => {
  for (const sr of [44100, 48000]) {
    for (let sa = 0; sa < 12; sa++) {
      const f = noteFreq(sa, 4);
      const { periods, samples, actualFreq } = loopLength(f, sr);
      assert.ok(Number.isInteger(periods) && Number.isInteger(samples));
      assert.ok(Math.abs(cents(actualFreq, f)) < 0.1, `${f} Hz at ${sr}: ${cents(actualFreq, f)} cents`);
      assert.ok(samples > sr * 0.9 && samples < sr * 1.1, 'about one second long');
    }
  }
});

test('loop joins without a click: the sample after the end matches the first', () => {
  const f = noteFreq(1, 4); // C♯4
  const x = toneSamples(f, 44100);
  const { periods, samples } = loopLength(f, 44100);
  // Continue the waveform one step past the end; it must equal sample 0 (and the step size be normal).
  const next = toneSamples(f, 44100)[0];
  const step = Math.abs(x[1] - x[0]);
  assert.ok(Math.abs(x[samples - 1] - next) <= step * 1.5 + 1e-6, 'end flows into start');
  assert.equal(x.length, samples);
  assert.ok(periods > 200);
});

test('generated tone reads as the right pitch with YIN, for every Sa', () => {
  for (let sa = 0; sa < 12; sa++) {
    const f = noteFreq(sa, 4);
    const x = toneSamples(f, 48000);
    const r = yin(x.subarray(0, 4096), 48000);
    assert.ok(r, `no pitch for Sa ${sa}`);
    assert.ok(Math.abs(cents(r.freq, f)) < 1, `Sa ${sa}: ${f} Hz read as ${r.freq} (${cents(r.freq, f).toFixed(2)} cents)`);
  }
});

test('tone peak is normalised', () => {
  const x = toneSamples(277.18, 44100, { peak: 0.5 });
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(Math.abs(peak - 0.5) < 1e-6);
});

test('WAV encoding has a correct header and data', () => {
  const sr = 44100;
  const samples = Float32Array.from([0, 0.5, -0.5, 1, -1, 2]);
  const bytes = encodeWav(samples, sr);
  const view = new DataView(bytes.buffer);
  const text = (o, n) => String.fromCharCode(...bytes.slice(o, o + n));
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(text(8, 4), 'WAVE');
  assert.equal(view.getUint32(4, true), bytes.length - 8);
  assert.equal(view.getUint16(20, true), 1);   // PCM
  assert.equal(view.getUint16(22, true), 1);   // mono
  assert.equal(view.getUint32(24, true), sr);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), samples.length * 2);
  const pcm = [...Array(samples.length)].map((_, i) => view.getInt16(44 + i * 2, true));
  const expected = [0, 0.5, -0.5, 1, -1, 1].map((v) => Math.round(v * 32767)); // 2 is clipped to 1
  assert.deepEqual(pcm, expected);
});

test('makeToneWav produces a WAV of the right length', () => {
  const bytes = makeToneWav(261.63, 44100);
  assert.equal(bytes.length, 44 + loopLength(261.63, 44100).samples * 2);
});
