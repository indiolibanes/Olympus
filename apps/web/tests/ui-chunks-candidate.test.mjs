import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = fileURLToPath(new URL('../scripts/ui-chunks.mjs', import.meta.url));

test('chunk candidates are review-only and still reject changes or eager deferred entries', t => {
  const root = mkdtempSync(join(tmpdir(), 'rhea-chunk-candidate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dist = join(root, 'dist');
  mkdirSync(join(dist, '_astro'), { recursive: true });
  const deferred = ['main.browser-es', 'image-catalog-embedding', 'image-catalog-tagger', 'solar-scene'];
  for (const name of deferred) writeFileSync(join(dist, '_astro', name + '.test.js'), 'export default 1;\n');
  const entry = join(dist, '_astro', 'entry.test.js');
  writeFileSync(entry, deferred.map(name => "import('./" + name + ".test.js');").join('\n'));
  for (let index = 0; index < 15; index++) {
    const dir = join(dist, index === 0 ? '' : 'route-' + index);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), '<script src="/_astro/entry.test.js"></script>');
  }
  const run = (...args) => spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8', env: { ...process.env, RHEA_DIST: dist, RHEA_UPDATE_CHUNKS: '0' },
  });
  const pristine = run('--inventory');
  assert.equal(pristine.status, 0, pristine.stderr);
  const reference = join(root, 'reference.json');
  writeFileSync(reference, pristine.stdout);
  // An actual content mutation (without renaming the asset) still fails exact comparison.
  writeFileSync(entry, readFileSync(entry, 'utf8') + '\nconsole.log("changed");\n');
  const candidate = join(root, 'candidate.json');
  const dirty = run('--reference', reference, '--candidate', candidate);
  assert.notEqual(dirty.status, 0);
  assert.match(dirty.stderr, /Chunk inventory mismatch/);
  assert.equal(readFileSync(reference, 'utf8'), pristine.stdout);
  assert.notEqual(readFileSync(candidate, 'utf8'), pristine.stdout);
  // The observed candidate is a complete inventory; normal verification against it passes.
  assert.equal(run('--reference', candidate).status, 0);
  assert.notEqual(run('--reference', reference, '--candidate', candidate).status, 0);
  assert.notEqual(run('--reference', reference, '--candidate', reference).status, 0);

  // Structural failure must not produce a promotable candidate.
  writeFileSync(join(dist, 'index.html'), '<script src="/_astro/solar-scene.test.js"></script>');
  const invalid = join(root, 'invalid.json');
  const rejected = run('--reference', reference, '--candidate', invalid);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /eager/);
  assert(!existsSync(invalid));
});
