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
    ['app.js: pitch.js import', app.match(/from '\.\/pitch\.js\?v=([^']+)'/)?.[1]],
  ];
  for (const [where, v] of refs) {
    assert.equal(v, version, `${where} has ?v=${v}, APP_VERSION is ${version}`);
  }
});
