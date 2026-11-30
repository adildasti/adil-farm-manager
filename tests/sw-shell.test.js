// The offline file list in sw.js must cover every local file index.html loads, and the version notes must agree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const norm = p => p.split('?')[0].replace(/^\.?\//, '');

const sw = read('sw.js');
const shell = new Set([...read('sw.js').match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => norm(m[1])));

test('every local script and stylesheet in index.html is in the service worker file list', () => {
  const html = read('index.html');
  const refs = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g), ...html.matchAll(/<link[^>]*\bhref="([^"]+)"/g)].map(m => m[1]).filter(r => !/^(https?:)?\/\//.test(r));
  const missing = [...new Set(refs.map(norm))].filter(r => !shell.has(r));
  assert.deepEqual(missing, [], 'add to SHELL in sw.js (and bump CACHE): ' + missing.join(', '));
});

test('every web-app-manifest icon is in the service worker file list', () => {
  const missing = JSON.parse(read('manifest.json')).icons.map(i => norm(i.src)).filter(r => !shell.has(r));
  assert.deepEqual(missing, []);
});

test('the cache name in FIXES.md matches sw.js, and sw.js does not carry a second, different version number', () => {
  const cache = sw.match(/const CACHE = '([^']+)'/)[1];
  assert.ok(read('FIXES.md').includes('`' + cache + '`'), 'FIXES.md should mention ' + cache);
  assert.ok(!/Service Worker v\d|\[SW v\d/.test(sw), 'sw.js has a hard-coded version tag that can drift from CACHE');
});
