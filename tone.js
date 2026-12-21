// Reference tone for the "Play Sa" button: a seamlessly looping WAV of a harmonium-like note.
// Pure functions: no DOM, no Web Audio. app.js plays the result through an <audio> element,
// which (unlike Web Audio) still sounds when an iPhone's silent switch is on.

/** Relative amplitudes of harmonics 1, 2, 3 … Overtones make a low note audible on small phone speakers. */
export const TONE_HARMONICS = [1, 0.6, 0.4, 0.25, 0.15, 0.1];

/**
 * Pick a loop that holds a whole number of cycles, so it repeats without a click.
 * Returns { periods, samples, actualFreq }; actualFreq differs from freq by a tiny fraction of a cent.
 */
export function loopLength(freq, sampleRate, targetSeconds = 1) {
  const periods = Math.max(1, Math.round(freq * targetSeconds));
  const samples = Math.round((periods * sampleRate) / freq);
  return { periods, samples, actualFreq: (periods * sampleRate) / samples };
}

/** One loop of the tone as Float32 samples, peak-normalised to `peak`. */
export function toneSamples(freq, sampleRate = 44100, { seconds = 1, harmonics = TONE_HARMONICS, peak = 0.5 } = {}) {
  const { periods, samples } = loopLength(freq, sampleRate, seconds);
  const out = new Float32Array(samples);
  let max = 0;
  for (let i = 0; i < samples; i++) {
    const phase = (2 * Math.PI * periods * i) / samples; // exactly `periods` cycles over the loop
    let v = 0;
    for (let k = 0; k < harmonics.length; k++) v += harmonics[k] * Math.sin((k + 1) * phase);
    out[i] = v;
    max = Math.max(max, Math.abs(v));
  }
  const scale = max > 0 ? peak / max : 0;
  for (let i = 0; i < samples; i++) out[i] *= scale;
  return out;
}

/** 16-bit mono PCM WAV file bytes for the given samples (-1 … 1). */
export function encodeWav(samples, sampleRate) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset, s) => { for (let i = 0; i < s.length; i++) bytes[offset + i] = s.charCodeAt(i); };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);          // fmt chunk size
  view.setUint16(20, 1, true);           // PCM
  view.setUint16(22, 1, true);           // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);           // block align
  view.setUint16(34, 16, true);          // bits per sample
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return bytes;
}

/** A looping reference tone at `freq` Hz, as WAV file bytes. */
export function makeToneWav(freq, sampleRate = 44100, options) {
  return encodeWav(toneSamples(freq, sampleRate, options), sampleRate);
}
