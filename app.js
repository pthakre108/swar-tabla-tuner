// Browser side of the tuner: microphone, audio graph, frame loop and UI.
// All pitch math lives in pitch.js.
import { yin, rms, freqToSwar, createSmoother, NOTE_NAMES } from './pitch.js';

const FFT_SIZE = 4096;        // ~85 ms at 48 kHz: several periods even for low bayan notes
const MIN_FREQ = 60;
const MAX_FREQ = 1000;
const YIN_THRESHOLD = 0.2;
const GATE_RMS = 0.01;        // below this level the frame is treated as silence
const IN_TUNE_CENTS = 5;
const CLOSE_CENTS = 15;
const DIAL_DEG_PER_CENT = 60 / 50; // ±50 cents fills ±60° of the dial
const STORAGE_KEY = 'swar.sa';

const $ = (id) => document.getElementById(id);
const els = {
  sa: $('sa'), start: $('start'), status: $('status'),
  swar: $('swar'), details: $('details'), needle: $('needle'),
  ticks: $('ticks'), zone: $('zone'),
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
  els.details.textContent = `${sign}${Math.round(abs)} cents · ${reading.freq.toFixed(1)} Hz`;
  const deg = Math.max(-50, Math.min(50, cents)) * DIAL_DEG_PER_CENT;
  els.needle.setAttribute('transform', `rotate(${deg.toFixed(2)} ${CX} ${CY})`);
  setState(abs <= IN_TUNE_CENTS ? 'in-tune' : abs <= CLOSE_CENTS ? 'close' : 'off', reading.held);
}

function setStatus(text, isError = false) {
  els.status.textContent = text;
  els.status.classList.toggle('error', isError);
}

// ---------- Audio ----------

let ctx = null;
let stream = null;
let analyser = null;
let buf = null;
let rafId = 0;
let wakeLock = null;
const smoother = createSmoother();

function setButton(mode) {
  els.start.dataset.mode = mode;
  els.start.className = mode === 'start' ? '' : mode;
  els.start.textContent = { start: 'Start', stop: 'Stop', resume: 'Tap to resume' }[mode];
}

function frame() {
  rafId = requestAnimationFrame(frame);
  if (!analyser || ctx.state !== 'running') return;
  analyser.getFloatTimeDomainData(buf);
  let freq = null;
  if (rms(buf) >= GATE_RMS) {
    const r = yin(buf, ctx.sampleRate, { minFreq: MIN_FREQ, maxFreq: MAX_FREQ, threshold: YIN_THRESHOLD });
    if (r) freq = r.freq;
  }
  render(smoother.push(freq, performance.now()));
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

  analyser = ctx.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  buf = new Float32Array(analyser.fftSize);
  ctx.createMediaStreamSource(stream).connect(analyser);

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
  render(null);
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
  else start();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !ctx) return;
  if (ctx.state === 'running') requestWakeLock();
  else { setButton('resume'); setStatus('Paused. Tap to resume.'); }
});

setButton('start');
