// Regenerates the PNG app icons from icon.svg. Only needed after editing the icon;
// the site itself has no build step. Needs Playwright with Chromium.
// Run from the repo root: node tools/make-icons.js
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = fs.readFileSync(path.join(ROOT, 'icon.svg'), 'utf8');

const OUTPUTS = [
  ['apple-touch-icon.png', 180], // iPhone / iPad Home Screen
  ['icon-192.png', 192],         // manifest
  ['icon-512.png', 512],         // manifest, splash screens
];

const browser = await chromium.launch();
try {
  for (const [file, size] of OUTPUTS) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(
      `<html><body style="margin:0">${svg.replace('<svg ', `<svg style="display:block;width:${size}px;height:${size}px" `)}</body></html>`,
    );
    await page.screenshot({ path: path.join(ROOT, file), omitBackground: false });
    await page.close();
    console.log(`wrote ${file} (${size}×${size})`);
  }
} finally {
  await browser.close();
}
