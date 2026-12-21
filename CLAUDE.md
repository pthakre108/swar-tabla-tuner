# Swar tabla tuner

Mobile-first tabla tuner, served as static files from the repo root on GitHub Pages.

## Rules

- **Plain HTML/JS only.** HTML, CSS and vanilla JavaScript (ES modules). No frameworks, no libraries, no bundler, no build step. The site must run straight from the files in the repo; npm is never needed to run it.
- **Must work on iPhone Safari.** Check every Web API used against Safari/iOS support. Keep layouts mobile-first and touch-friendly, and respect safe-area insets.
- **Audio only starts from a user tap.** Create/resume the `AudioContext` and call `getUserMedia` only inside a tap handler. Never start audio on page load. Recover from iOS interruptions (calls, screen lock) with a tap, too.
- **Keep pitch math separate from UI.** `pitch.js` holds the pure math (YIN, frequency → swar + cents, smoothing) and must not touch the DOM or Web Audio. `app.js` holds the mic, audio and UI code and imports from `pitch.js`, never the other way round.
- **Bump the version when a served file changes.** Update `APP_VERSION` in `app.js` and every `?v=` (in `index.html` and the `pitch.js`/`tone.js` imports in `app.js`) to the same new number, so phones fetch fresh files instead of cached ones. `tests/version.test.js` checks they match.
- **Run tests before saying anything is done.** Run `node --test` from the repo root and report the result. If a change touches the browser side, also run `node tests/e2e.js`.

## Layout

- `index.html`, `style.css`, `app.js`: the page, its styles and the browser code
- `pitch.js`: the pure pitch math
- `tone.js`: pure generation of the looping reference-tone WAV (no DOM or Web Audio); played by `app.js` through an `<audio>` element so it sounds even on silent
- `icon.svg`: app icon source; `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` are rendered from it with `node tools/make-icons.js` (only after editing the icon)
- `manifest.webmanifest`: Home Screen name, icons and full-screen display
- `tests/pitch.test.js`: unit tests with generated sine waves (`node --test`)
- `tests/tone.test.js`: reference tone loop length, pitch and WAV encoding
- `tests/version.test.js`: checks the version label and every `?v=` cache-busting number agree
- `tests/e2e.js`: headless Chromium test that feeds a generated tone in as the microphone
- `package.json`: only sets `"type": "module"` so Node loads the ES modules; no dependencies
