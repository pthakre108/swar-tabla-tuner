// Checks that the version label and every ?v= cache-busting number agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('version label and ?v= numbers match', () => {
  const app = read('app.js');
  const html = read('index.html');
  const version = app.match(/export const APP_VERSION = '([^']+)'/)?.[1];
  assert.ok(version, 'APP_VERSION not found in app.js');

  const refs = [
    ['index.html: style.css', html.match(/href="style\.css\?v=([^"]+)"/)?.[1]],
    ['index.html: app.js', html.match(/src="app\.js\?v=([^"]+)"/)?.[1]],
  ];
  const imports = [...app.matchAll(/from '\.\/([\w-]+\.js)(?:\?v=([^']+))?'/g)];
  assert.ok(imports.length >= 2, 'expected app.js to import pitch.js and tone.js');
  for (const [, file, v] of imports) refs.push([`app.js: ${file} import`, v]);
  for (const [where, v] of refs) {
    assert.equal(v, version, `${where} has ?v=${v}, APP_VERSION is ${version}`);
  }
});
