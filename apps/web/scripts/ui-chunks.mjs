// Inventory the selected build only. Only an explicit update replaces the canonical inventory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const { values } = parseArgs({ options: {
  inventory: { type: 'boolean' },
  reference: { type: 'string' },
} });
const dist = resolve(process.env.RHEA_DIST || fileURLToPath(new URL('../dist/', import.meta.url)));
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => relative(dist, resolve(entry.parentPath, entry.name)).split(sep).join('/'))
  .sort();
const assets = {};
const routes = {};
const deferred = ['main.browser-es', 'image-catalog-embedding', 'image-catalog-tagger', 'solar-scene'];
const imports = {};
for (const file of files) {
  const data = readFileSync(resolve(dist, file));
  if (file.endsWith('.html')) {
    const urls = [...data.toString().matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/gi)]
      .map(match => match[1]).filter(path => path.startsWith('/') && /\.(?:m?js|css|wasm)$/.test(path));
    routes['/' + file.replace(/index\.html$/, '')] = urls;
  }
  if (!file.startsWith('_astro/') && !/\.(?:m?js|css|wasm)$/.test(file)) continue;
  assets['/' + file] = {
    bytes: data.length,
    gzip: gzipSync(data, { level: 9 }).length,
    brotli: brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
    sha256: createHash('sha256').update(data).digest('hex'),
  };
  if (!file.endsWith('.js')) continue;
  // Only literal relative imports emitted by this bundler. Browser tests check actual requests.
  for (const match of data.toString().matchAll(/\bimport\(\s*["'`]\.\/([^"'`]+\.js)["'`]\s*\)/g)) {
    const target = '/' + file.slice(0, file.lastIndexOf('/') + 1) + match[1];
    (imports[target] ??= []).push('/' + file);
  }
}
assert.equal(Object.keys(routes).length, 11, 'Unexpected HTML output count');
for (const [route, urls] of Object.entries(routes)) {
  for (const url of urls) {
    assert(assets[url], route + ' missing asset ' + url);
    assert(!deferred.some(name => url.startsWith('/_astro/' + name + '.')), route + ' eager ' + url);
  }
}
for (const name of deferred) {
  const matches = Object.keys(assets).filter(path => path.startsWith('/_astro/' + name + '.') && path.endsWith('.js'));
  assert.equal(matches.length, 1, 'Missing or ambiguous chunk ' + name);
  assert(imports[matches[0]]?.length, 'No dynamic import for ' + name);
}
const inventory = { assets, routes, imports };
const golden = fileURLToPath(new URL('../tests/support/golden/chunks.json', import.meta.url));
if (process.env.RHEA_UPDATE_CHUNKS === '1') {
  assert(!values.inventory && !values.reference, 'Only update the complete canonical inventory');
  writeFileSync(golden, JSON.stringify(inventory, null, 2) + '\n');
  console.log('Updated', golden);
} else if (values.inventory) {
  console.log(JSON.stringify(inventory, null, 2));
} else {
  const reference = values.reference ?? golden;
  const expected = JSON.parse(readFileSync(reference, 'utf8'));
  const changed = [];
  for (const section of Object.keys(inventory)) {
    const before = expected[section];
    const after = inventory[section];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changed.push(section + ': ' + key);
    }
  }
  // S3-R02 temporary evidence: reproduce the flagged update outside the
  // checkout. The normal comparison below must still reject a stale reference.
  if (changed.length && process.env.GITHUB_ACTIONS === 'true' && !values.reference && dist === resolve(process.cwd(), "dist")) {
    const { mkdtempSync, mkdirSync, copyFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { execFileSync } = await import('node:child_process');
    const tmp = mkdtempSync(resolve(tmpdir(), 'shell-reference-'));
    mkdirSync(resolve(tmp, 'scripts'));
    mkdirSync(resolve(tmp, 'tests/support/golden'), {recursive: true});
    const script = resolve(tmp, 'scripts/ui-chunks.mjs');
    copyFileSync(fileURLToPath(import.meta.url), script);
    execFileSync(process.execPath, [script], {
      env: { RHEA_DIST: dist, RHEA_UPDATE_CHUNKS: '1' },
    });
    const data = readFileSync(resolve(tmp, 'tests/support/golden/chunks.json'), 'utf8');
    assert.equal(data, JSON.stringify(inventory, null, 2) + '\n');
    for (const part of data.match(/.{1,1000}/gs)) console.log('S3-INVENTORY ' + JSON.stringify(part));
  }
  assert.deepEqual(changed, [], 'Chunk inventory mismatch: ' + changed.join(', '));
  console.log(Object.keys(assets).length, 'assets, 11 routes, four deferred entries verified');
}
