# Swar tabla tuner

A mobile-first tabla tuner for iPhone Safari (and other modern browsers). Pick your Sa, tap **Start**, and strike the tabla. It shows the nearest swar in sargam and a needle for cents sharp or flat, which turns green within ±5 cents.

Plain HTML, CSS and JavaScript: no frameworks, no build step, nothing to install.

## Use it

Open the GitHub Pages link on your phone. The microphone only works on `https` pages, which GitHub Pages provides. Your Sa choice is remembered between visits.

**Add it to your Home Screen** to use it like an app: in Safari tap Share → Add to Home Screen. It opens full screen with its own icon.

**Reference tone:** tap **♪ Play Sa** to hear your Sa (middle octave), and tap again to stop. It plays even when the phone is on silent, and the tuner pauses its reading while it plays.

Tips:

- Strike cleanly near the edge (kinar) and hold the phone close. After the sound dies away, the reading stays on screen, dimmed, for about 1.5 s.
- Swars use equal temperament relative to Sa, with A4 = 440 Hz. The octave doesn't matter: a Pa in any octave reads as Pa.

## Files

| File | What it does |
| --- | --- |
| `index.html`, `style.css` | The page and its styles |
| `app.js` | Microphone, audio, frame loop and display |
| `tone.js` | Generates the looping reference-tone WAV for **Play Sa**. No DOM or audio code. |
| `pitch.js` | Pure pitch math: YIN pitch detection, frequency → swar + cents, smoothing. No DOM or audio code. |
| `icon.svg` | App icon source; the PNG icons are rendered from it with `node tools/make-icons.js` (only needed after editing the icon; needs Playwright) |
| `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` | Home Screen and manifest icons |
| `manifest.webmanifest` | App name, icons and full-screen display for the Home Screen |
| `tests/pitch.test.js` | Unit tests using generated sine and harmonic tones |
| `tests/e2e.js` | Headless Chromium test that plays a generated tone in as the microphone |
| `package.json` | Only `"type": "module"` so Node loads the ES modules; no dependencies |

## Test

```sh
node --test          # unit tests (Node 18+, no npm install)
node tests/e2e.js    # optional browser test; needs Playwright with Chromium
```

To try it locally, serve the folder (ES modules don't load from `file://`):

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

On a desktop, `localhost` is allowed to use the microphone. To test on an iPhone, use the GitHub Pages URL, because the phone needs `https`.

## Deploy

On GitHub: **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `(root)`**. `.nojekyll` makes Pages serve the files exactly as they are.
