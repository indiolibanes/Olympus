import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installScrinium } from '../src/rhea/scrinium-install.mjs';

function folder(name, entries = {}) {
  const get = (child, make, create) => {
    if (!entries[child]) {
      if (!create) return Promise.reject(Object.assign(new Error('missing'), { name: 'NotFoundError' }));
      entries[child] = make();
    }
    return Promise.resolve(entries[child]);
  };
  return { name, entries,
    getDirectoryHandle: (child, options) => get(child, () => folder(child), options?.create),
    getFileHandle: (child, options) => get(child, () => file(''), options?.create) };
}
function file(text) {
  const handle = { text, getFile: async () => ({ text: async () => handle.text }),
    createWritable: async () => ({ write: async value => { handle.text = value; }, close: async () => {} }) };
  return handle;
}
const files = { 'main.js': 'code', 'manifest.json': '{}' };
const installed = config => config.entries.plugins.entries['rhea-drive-backup'].entries['main.js'].text;

test('a new folder gets the hidden configuration and the enabled plugin', async () => {
  const vault = folder('Notes');
  assert.equal(await installScrinium(vault, files, () => true), true);
  const config = vault.entries['.obsidian'];
  assert.equal(installed(config), 'code');
  assert.deepEqual(JSON.parse(config.entries['community-plugins.json'].text), ['rhea-drive-backup']);
});

test('other plugins stay enabled and picking .obsidian itself works', async () => {
  const config = folder('.obsidian', { 'community-plugins.json': file('["other"]') });
  await installScrinium(config, files, () => assert.fail('no question'));
  assert.equal(installed(config), 'code');
  assert.deepEqual(JSON.parse(config.entries['community-plugins.json'].text), ['other', 'rhea-drive-backup']);
});

test('nothing is written when declined or when the list is damaged', async () => {
  const vault = folder('Downloads');
  assert.equal(await installScrinium(vault, files, () => false), false);
  assert.deepEqual(vault.entries, {});
  const damaged = folder('Notes', { '.obsidian': folder('.obsidian', { 'community-plugins.json': file('{') }) });
  await assert.rejects(installScrinium(damaged, files, () => true));
  assert.equal(damaged.entries['.obsidian'].entries.plugins, undefined);
});
