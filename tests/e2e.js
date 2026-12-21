// End-to-end check in headless Chromium: a generated tone is fed in as the microphone.
// Run with: node tests/e2e.js   (needs Playwright with Chromium available; not part of `node --test`)
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SR = 48000;

/** 16-bit mono WAV of a harmonic tone. */
function writeTone(file, freq, seconds = 4, amp = 0.3) {
  const n = SR * seconds;
  const data = Buffer.alloc(n * 2);
  const amps = [1, 0.5, 0.3, 0.15];
  for (let i = 0; i < n; i++) {
    let v = 0;
    amps.forEach((a, k) => { v += a * Math.sin(2 * Math.PI * freq * (k + 1) * i / SR); });
    data.writeInt16LE(Math.round(v * amp * 32767 / 1.95), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(ROOT, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

let failures = 0;
function check(cond, msg) {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failures++;
}

async function run(freq, saIndex, expectSwar, expectState, expectNote, amp = 0.3) {
  const wav = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tuner-')), 'tone.wav');
  writeTone(wav, freq, 4, amp);
  const browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${wav}`,
    ],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);

    check(await page.evaluate(() => document.body.classList.contains('idle')), 'idle before the tap');
    const wantVersion = `v${fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8').match(/APP_VERSION = '([^']+)'/)[1]}`;
    const shownVersion = await page.textContent('#version');
    check(shownVersion === wantVersion, `version label "${shownVersion}" (want "${wantVersion}")`);
    await page.selectOption('#sa', String(saIndex));
    await page.click('#start');
    await page.waitForFunction((want) => document.getElementById('swar').textContent === want, expectSwar, { timeout: 8000 })
      .catch(() => {});
    await page.waitForTimeout(800); // let the smoother settle
    const swar = await page.textContent('#swar');
    const details = await page.textContent('#details');
    const cls = await page.evaluate(() => document.body.className);
    check(swar === expectSwar, `${freq.toFixed(2)} Hz, Sa=${saIndex}: swar "${swar}" (want "${expectSwar}"), ${details}`);
    check(cls.includes(expectState), `state "${cls}" (want "${expectState}")`);
    const note = await page.textContent('#note');
    check(note === expectNote, `note "${note}" (want "${expectNote}")`);
    const levelWidth = await page.evaluate(() => parseFloat(document.getElementById('level-fill').style.width));
    check(levelWidth > 40, `level meter shows sound (${levelWidth.toFixed(0)}%)`);
    check((await page.textContent('#start')) === 'Stop', 'button shows Stop while listening');
    await page.click('#version');
    await page.waitForTimeout(600);
    const diagText = await page.textContent('#diag');
    check(await page.isVisible('#diag') && /running · \d+ Hz · level/.test(diagText) && !/pitch none/.test(diagText),
      `diagnostics line shows audio and a pitch: "${diagText}"`);

    await page.reload();
    check((await page.inputValue('#sa')) === String(saIndex), 'Sa choice survives a reload');
    check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  } finally {
    await browser.close();
  }
}

async function runSilent() {
  const wav = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tuner-')), 'silence.wav');
  writeTone(wav, 200, 4, 0); // all zeros: what Safari gives when no audio reaches the analyser
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`],
  });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.click('#start');
    await page.waitForTimeout(3500);
    const btn = await page.textContent('#start');
    const status = await page.textContent('#status');
    check(btn === 'Restart', `silent mic: button "${btn}" (want "Restart"), status "${status}"`);
    await page.click('#start');
    await page.waitForTimeout(300);
    check((await page.textContent('#start')) === 'Stop', 'Restart tap starts listening again');
  } finally {
    await browser.close();
  }
}

async function runTone() {
  // Mic hears a G3 (196 Hz); the reference button should play Sa and pause the reading.
  const wav = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tuner-')), 'tone.wav');
  writeTone(wav, 196.0);
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    const audio = () => page.evaluate(() => {
      const a = document.getElementById('tone-audio');
      return { paused: a.paused, freq: a.dataset.freq, hasSrc: a.hasAttribute('src') };
    });

    // Works before the tuner is started.
    await page.selectOption('#sa', '1'); // C♯
    await page.click('#tone');
    await page.waitForTimeout(400);
    let a = await audio();
    check(!a.paused && a.freq === '277.18', `Play Sa before Start: playing ${a.freq} Hz (want 277.18), paused=${a.paused}`);
    check((await page.textContent('#tone')) === '■ Stop Sa', 'button shows Stop Sa while playing');
    check((await page.textContent('#note')) === 'C♯4' && (await page.textContent('#swar')) === 'Sa',
      `readout shows the reference: ${await page.textContent('#swar')} ${await page.textContent('#note')}`);

    // While listening, the reading pauses and the reference stays on screen.
    await page.click('#start');
    await page.waitForTimeout(1200);
    const cls = await page.evaluate(() => document.body.className);
    check(cls === 'tone' && (await page.textContent('#note')) === 'C♯4', `tuner paused while Sa plays (state "${cls}")`);

    // Changing Sa while playing switches the tone.
    await page.selectOption('#sa', '2'); // D
    await page.waitForTimeout(300);
    a = await audio();
    check(!a.paused && a.freq === '293.66', `Sa → D while playing: ${a.freq} Hz (want 293.66)`);

    // Stopping the tone brings the mic reading back: G3 over Sa = D is Ma.
    await page.click('#tone');
    await page.waitForTimeout(1200);
    a = await audio();
    check(a.paused && !a.hasSrc, 'Stop Sa stops the audio');
    check((await page.textContent('#tone')) === '♪ Play Sa', 'button back to Play Sa');
    const swar = await page.textContent('#swar');
    check(swar === 'Ma', `reading resumes after the tone: "${swar}" (want "Ma")`);
    check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`);
  } finally {
    await browser.close();
  }
}

const server = await serve();
const url = `http://127.0.0.1:${server.address().port}/`;
try {
  await run(196.0, 0, 'Pa', 'in-tune', 'G3');                               // G3 over Sa = C
  await run(196.0 * Math.pow(2, 25 / 1200), 7, 'Sa', 'off', 'G3');           // G + 25 cents over Sa = G
  await run(155.56 * Math.pow(2, -10 / 1200), 0, 'komal Ga', 'close', 'D♯3'); // D♯3 − 10 cents over Sa = C
  await run(138.59, 1, 'Sa', 'in-tune', 'C♯3');                              // C♯3 over Sa = C♯
  await run(220.0, 9, 'Sa', 'in-tune', 'A3', 0.02);                          // quiet tone: below the old gate, above the new one
  await runSilent();
  await runTone();
} finally {
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
