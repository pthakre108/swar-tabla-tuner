// Browser side of the tuner: microphone, audio graph, frame loop and UI.
// All pitch math lives in pitch.js; the reference tone is generated in tone.js.
import { yin, rms, freqToSwar, freqToNote, noteFreq, createSmoother, NOTE_NAMES } from './pitch.js?v=6';
import { makeToneWav } from './tone.js?v=6';

// Bump this, and every ?v= in index.html and the import above, whenever a served file changes,
// so phones fetch fresh copies instead of reusing cached ones. tests/version.test.js checks they match.
export const APP_VERSION = '6';

const FFT_SIZE = 4096;        // ~85 ms at 48 kHz: several periods even for low bayan notes
const MIN_FREQ = 60;
const MAX_FREQ = 1000;
const YIN_THRESHOLD = 0.2;
const GATE_RMS = 0.003;       // about −50 dB: below this the frame is treated as silence
const IN_TUNE_CENTS = 5;
const CLOSE_CENTS = 15;
const DIAL_DEG_PER_CENT = 60 / 50; // ±50 cents fills ±60° of the dial
const STORAGE_KEY = 'swar.sa';
const SILENCE_MS = 2000;      // a real microphone is never exactly silent for this long
const LEVEL_MIN_DB = -70;     // left end of the level meter

const $ = (id) => document.getElementById(id);
$('version').textContent = `v${APP_VERSION}`;

// Diagnostics line, shown by tapping the version label: what the audio and detector are doing.
const diag = { el: $('diag'), on: false, last: 0, peakDb: -Infinity, pitched: 0, frames: 0 };
$('version').addEventListener('click', () => {
  diag.on = !diag.on;
  diag.el.hidden = !diag.on;
  if (diag.on) diag.el.textContent = ctx ? '…' : 'audio off (tap Start)';
});
const toDb = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
const fmtDb = (db) => (db === -Infinity ? '−∞' : `${Math.round(db)}`.replace('-', '−'));

function renderDiag(now, level, raw) {
  if (!diag.on) return;
  diag.frames++;
  if (raw) diag.pitched++;
  diag.peakDb = Math.max(diag.peakDb, toDb(level));
  if (now - diag.last < 250) return;
  const pitch = raw ? `${raw.freq.toFixed(1)} Hz (${raw.confidence.toFixed(2)})` : 'none';
  diag.el.textContent =
    `${ctx.state} · ${ctx.sampleRate} Hz · level ${fmtDb(toDb(level))} dB, max ${fmtDb(diag.peakDb)}, ` +
    `gate ${fmtDb(toDb(GATE_RMS))} · pitch ${pitch} · ${diag.pitched}/${diag.frames} frames`;
  diag.last = now;
  diag.peakDb = -Infinity;
  diag.pitched = 0;
  diag.frames = 0;
}
const els = {
  sa: $('sa'), start: $('start'), status: $('status'),
  swar: $('swar'), note: $('note'), details: $('details'), needle: $('needle'),
  ticks: $('ticks'), zone: $('zone'),
  level: $('level'), levelFill: $('level-fill'), levelGate: $('level-gate'),
};

// ---------- Sa picker (saved between visits) ----------

function loadSa() {
  try {
    const v = parseInt(localStorage.getItem(STORAGE_KEY), 10);
    if (v >= 0 && v < 12) return v;
  } catch { /* storage can be unavailable, e.g. some private modes */ }
  return 0;
}

function saveSa(v) {
  try { localStorage.setItem(STORAGE_KEY, String(v)); } catch { /* ignore */ }
}

let saIndex = loadSa();
NOTE_NAMES.forEach((name, i) => els.sa.add(new Option(name, String(i))));
els.sa.value = String(saIndex);
els.sa.addEventListener('change', () => {
  saIndex = parseInt(els.sa.value, 10);
  saveSa(saIndex);
  if (tonePlaying) playTone(); // switch the reference to the new Sa (this change event is a tap)
});

// ---------- Dial ----------

const CX = 100, CY = 112, R = 84;
const SVG_NS = 'http://www.w3.org/2000/svg';

function polar(cents, r) {
  const a = (cents * DIAL_DEG_PER_CENT * Math.PI) / 180;
  return [CX + r * Math.sin(a), CY - r * Math.cos(a)];
}

function drawDial() {
  for (let c = -50; c <= 50; c += 5) {
    const major = c % 25 === 0;
    const [x1, y1] = polar(c, major ? R - 12 : R - 7);
    const [x2, y2] = polar(c, R);
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', x1); line.setAttribute('y1', y1);
    line.setAttribute('x2', x2); line.setAttribute('y2', y2);
    if (major) line.setAttribute('class', 'major');
    els.ticks.appendChild(line);
  }
  const [zx1, zy1] = polar(-IN_TUNE_CENTS, R + 6);
  const [zx2, zy2] = polar(IN_TUNE_CENTS, R + 6);
  els.zone.setAttribute('d', `M ${zx1} ${zy1} A ${R + 6} ${R + 6} 0 0 1 ${zx2} ${zy2}`);
}
drawDial();

// ---------- Display ----------

let lastState = 'idle';

function setState(state, held) {
  const cls = held ? `${state} held` : state;
  if (cls !== lastState) {
    document.body.className = cls;
    lastState = cls;
  }
}

function render(reading) {
  if (!reading) {
    els.swar.textContent = '—';
    els.note.innerHTML = '&nbsp;';
    els.details.innerHTML = '&nbsp;';
    els.needle.setAttribute('transform', `rotate(0 ${CX} ${CY})`);
    setState('idle', false);
    return;
  }
  const s = freqToSwar(reading.freq, saIndex);
  const cents = s.cents;
  const abs = Math.abs(cents);
  const sign = cents > 0.5 ? '+' : cents < -0.5 ? '−' : '±';
  els.swar.textContent = s.name;
  els.note.textContent = freqToNote(reading.freq).label;
  els.details.textContent = `${sign}${Math.round(abs)} cents · ${reading.freq.toFixed(1)} Hz`;
  const deg = Math.max(-50, Math.min(50, cents)) * DIAL_DEG_PER_CENT;
  els.needle.setAttribute('transform', `rotate(${deg.toFixed(2)} ${CX} ${CY})`);
  setState(abs <= IN_TUNE_CENTS ? 'in-tune' : abs <= CLOSE_CENTS ? 'close' : 'off', reading.held);
}

function setStatus(text, isError = false) {
  els.status.textContent = text;
  els.status.classList.toggle('error', isError);
}

const levelPct = (level) => {
  const db = 20 * Math.log10(Math.max(level, 1e-6));
  return Math.max(0, Math.min(100, ((db - LEVEL_MIN_DB) / -LEVEL_MIN_DB) * 100));
};
els.levelGate.style.left = `${levelPct(GATE_RMS)}%`;

function renderLevel(level) {
  els.levelFill.style.width = `${levelPct(level)}%`;
  els.level.classList.toggle('loud', level >= GATE_RMS);
}

// ---------- Audio ----------

let ctx = null;
let stream = null;
let analyser = null;
let buf = null;
let rafId = 0;
let wakeLock = null;
let lastSound = 0;      // last time the mic gave anything but exact zeros
const smoother = createSmoother();

function setButton(mode) {
  els.start.dataset.mode = mode;
  els.start.className = mode === 'start' ? '' : mode;
  els.start.textContent = { start: 'Start', stop: 'Stop', resume: 'Tap to resume', restart: 'Restart' }[mode];
}

function frame() {
  rafId = requestAnimationFrame(frame);
  if (!analyser || ctx.state !== 'running') return;
  analyser.getFloatTimeDomainData(buf);
  const now = performance.now();
  const level = rms(buf);
  renderLevel(level);

  // Watchdog: a live microphone always has some noise. Pure zeros mean no audio is arriving.
  if (level > 0) {
    lastSound = now;
    if (els.start.dataset.mode === 'restart') { setButton('stop'); setStatus('Listening…'); }
  } else if (now - lastSound > SILENCE_MS && els.start.dataset.mode === 'stop') {
    setButton('restart');
    setStatus('No sound is reaching the tuner. Tap Restart.', true);
  }

  // While the reference Sa plays, the mic hears it too, so don't read pitch.
  if (tonePlaying) return;

  let raw = null;
  if (level >= GATE_RMS) {
    raw = yin(buf, ctx.sampleRate, { minFreq: MIN_FREQ, maxFreq: MAX_FREQ, threshold: YIN_THRESHOLD });
  }
  renderDiag(now, level, raw);
  render(smoother.push(raw ? raw.freq : null, now));
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch { /* not supported or refused: the screen may sleep, which is fine */ }
}

async function start() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setStatus('The microphone needs a secure (https) page. Open the GitHub Pages link.', true);
    return;
  }
  // iOS: the AudioContext must be created and resumed inside the tap handler, before any await.
  const AC = window.AudioContext || window.webkitAudioContext;
  ctx = new AC();
  const resumed = ctx.resume();
  setStatus('Asking for the microphone…');
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    stop();
    const msg = {
      NotAllowedError: 'Microphone access was blocked. Allow it in Settings › Safari › Microphone, then tap Start.',
      NotFoundError: 'No microphone was found.',
      NotReadableError: 'The microphone is busy in another app.',
    }[err.name] || `Could not open the microphone (${err.name || err}).`;
    setStatus(msg, true);
    return;
  }
  await resumed;

  // The mic may have switched the audio session while the permission prompt was up.
  if (ctx.state !== 'running') ctx.resume().catch(() => {});

  analyser = ctx.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  buf = new Float32Array(analyser.fftSize);
  // Safari only processes nodes that lead to the output, so route the analyser into a
  // muted gain node connected to the destination. Without this the analyser reads silence.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  ctx.createMediaStreamSource(stream).connect(analyser);
  analyser.connect(mute);
  mute.connect(ctx.destination);
  lastSound = performance.now();

  ctx.onstatechange = () => {
    if (!ctx) return;
    if (ctx.state === 'running') { setButton('stop'); setStatus('Listening…'); }
    else { setButton('resume'); setStatus('Paused. Tap to resume.'); }
  };
  stream.getAudioTracks().forEach((t) => {
    t.onended = () => { stop(); setStatus('The microphone was disconnected. Tap Start.', true); };
  });

  smoother.reset();
  setButton(ctx.state === 'running' ? 'stop' : 'resume');
  setStatus(ctx.state === 'running' ? 'Listening…' : 'Paused. Tap to resume.');
  requestWakeLock();
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(frame);
}

// Synchronous on purpose, so a tap handler can stop and restart without losing the gesture.
function stop() {
  cancelAnimationFrame(rafId);
  rafId = 0;
  stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
  stream = null;
  analyser = null;
  if (ctx) {
    ctx.onstatechange = null;
    ctx.close().catch(() => {});
  }
  ctx = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  smoother.reset();
  if (tonePlaying) renderTone(); else render(null);
  renderLevel(0);
  setButton('start');
}

function resume() {
  // After an iOS interruption the mic track can be dead: rebuild within this tap.
  const live = stream?.getAudioTracks().some((t) => t.readyState === 'live');
  if (!ctx || !live) {
    stop();
    start();
    return;
  }
  ctx.resume().then(requestWakeLock, () => {
    stop();
    setStatus('Could not resume audio. Tap Start.', true);
  });
}

els.start.addEventListener('click', () => {
  const mode = els.start.dataset.mode;
  if (mode === 'stop') { stop(); setStatus('Stopped. Tap Start to listen again.'); }
  else if (mode === 'resume') resume();
  else if (mode === 'restart') { stop(); start(); }
  else start();
});

// ---------- Reference tone ----------
// An <audio> element plays a generated, seamlessly looping WAV of Sa. Unlike Web Audio,
// media playback still sounds when the iPhone's silent switch is on.

const TONE_OCTAVE = 4;
const toneAudio = $('tone-audio');
const toneButton = $('tone');
let tonePlaying = false;
let toneUrl = null;

function renderTone() {
  const f = noteFreq(saIndex, TONE_OCTAVE);
  els.swar.textContent = 'Sa';
  els.note.textContent = `${NOTE_NAMES[saIndex]}${TONE_OCTAVE}`;
  els.details.textContent = `Reference tone · ${f.toFixed(1)} Hz`;
  els.needle.setAttribute('transform', `rotate(0 ${CX} ${CY})`);
  setState('tone', false);
}

function playTone() {
  const f = noteFreq(saIndex, TONE_OCTAVE);
  if (toneUrl) URL.revokeObjectURL(toneUrl);
  toneUrl = URL.createObjectURL(new Blob([makeToneWav(f)], { type: 'audio/wav' }));
  toneAudio.src = toneUrl;
  toneAudio.dataset.freq = f.toFixed(2);
  tonePlaying = true;
  toneButton.textContent = '■ Stop Sa';
  toneButton.setAttribute('aria-pressed', 'true');
  renderTone();
  toneAudio.play().catch(() => {
    stopTone();
    setStatus('Could not play the reference tone.', true);
  });
}

function stopTone() {
  toneAudio.pause();
  toneAudio.removeAttribute('src');
  toneAudio.load();
  delete toneAudio.dataset.freq;
  if (toneUrl) { URL.revokeObjectURL(toneUrl); toneUrl = null; }
  if (!tonePlaying) return;
  tonePlaying = false;
  toneButton.textContent = '♪ Play Sa';
  toneButton.setAttribute('aria-pressed', 'false');
  smoother.reset();
  render(null);
}

toneButton.addEventListener('click', () => (tonePlaying ? stopTone() : playTone()));

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') stopTone(); // don't keep playing in a pocket
  if (document.visibilityState !== 'visible' || !ctx) return;
  if (ctx.state === 'running') requestWakeLock();
  else { setButton('resume'); setStatus('Paused. Tap to resume.'); }
});

setButton('start');
