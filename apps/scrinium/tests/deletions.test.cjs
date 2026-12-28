// Deletions and renames travel between the two sides; edits are never lost. Synthetic data only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

function reconcileFrom(file) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const start = source.indexOf('  async function reconcile(base, local, remote) {');
  const body = source.slice(start, source.indexOf('  function revision(', start));
  return vm.runInNewContext('const fileOrder = m => [...m.keys()].sort(), encode = s => s, digest = async () => "0".repeat(64);\n' + body + '; reconcile');
}
const files = entries => new Map(Object.entries(entries).map(([name, digest]) => [name, {digest}]));

for (const file of ['web/runtime.js', 'plugin/rhea-drive-backup/main.js']) {
  test(file + ': deletions and renames propagate, edited files survive', async () => {
    const reconcile = reconcileFrom(file);
    const run = async (base, local, remote) => {
      const result = await reconcile(files(base), files(local), files(remote));
      return [[...result.files.keys()].sort().join(), [...result.conflicts].join()];
    };
    assert.deepEqual(await run({'a.md':'1'}, {}, {'a.md':'1'}), ['', '']);
    assert.deepEqual(await run({'a.md':'1'}, {'a.md':'1'}, {}), ['', '']);
    assert.deepEqual(await run({'a.md':'1'}, {'b.md':'1'}, {'a.md':'1'}), ['b.md', '']);
    assert.deepEqual(await run({'a.md':'1'}, {}, {'a.md':'2'}), ['a.md', 'a.md']);
    assert.deepEqual(await run({}, {'new.md':'1'}, {}), ['new.md', '']);
    // Settings and plugins keep the earlier, additive behaviour.
    assert.deepEqual(await run({'.obsidian/app.json':'1'}, {}, {'.obsidian/app.json':'1'}), ['.obsidian/app.json', '.obsidian/app.json']);
  });
}
