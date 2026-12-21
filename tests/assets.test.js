// Checks the Home Screen app files: manifest, icons and the links to them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const url = (f) => new URL(`../${f}`, import.meta.url);
const read = (f) => fs.readFileSync(url(f), 'utf8');

/** Width, height and colour type from a PNG header. */
function pngInfo(file) {
  const b = fs.readFileSync(url(file));
  assert.equal(b.toString('latin1', 1, 4), 'PNG', `${file} is not a PNG`);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25] };
}

test('manifest is valid and its icons match their declared sizes', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, './');
  assert.ok(m.name && m.short_name);
  assert.ok(m.icons.length >= 2);
  for (const icon of m.icons) {
    const [w, h] = icon.sizes.split('x').map(Number);
    const info = pngInfo(icon.src);
    assert.deepEqual([info.width, info.height], [w, h], `${icon.src} size`);
  }
});

test('apple-touch-icon is a 180×180 PNG with no transparency', () => {
  const info = pngInfo('apple-touch-icon.png');
  assert.deepEqual([info.width, info.height], [180, 180]);
  // PNG colour types 4 and 6 carry alpha; iOS shows transparent areas as black.
  assert.ok(![4, 6].includes(info.colorType), `colour type ${info.colorType} has alpha`);
});

test('index.html links the manifest and icons, and the files exist', () => {
  const html = read('index.html');
  for (const [pattern, file] of [
    [/rel="manifest" href="manifest\.webmanifest"/, 'manifest.webmanifest'],
    [/rel="apple-touch-icon" href="apple-touch-icon\.png"/, 'apple-touch-icon.png'],
    [/href="icon-192\.png"/, 'icon-192.png'],
    [/href="icon\.svg"/, 'icon.svg'],
  ]) {
    assert.match(html, pattern);
    assert.ok(fs.existsSync(url(file)), `${file} missing`);
  }
});
