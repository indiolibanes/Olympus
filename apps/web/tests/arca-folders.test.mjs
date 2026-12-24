import assert from 'node:assert/strict';
import test from 'node:test';
import { droppedFiles, folderMap, folderOf, folderPath, trail } from '../src/rhea/arca/folders.mjs';

const folder = (uid, title, parent) => ({ meta: { kind: 'folder', uid, title, folder: parent, size: 1 } });

test('folders nest, and lost parents or loops never hide or hang anything', () => {
  const folders = folderMap([folder('a', 'Chaves'), folder('b', 'Jogos', 'a'), folder('c', 'x', 'd'), folder('d', 'y', 'c')]);
  assert.equal(folderPath('b', folders), 'Chaves / Jogos');
  assert.equal(folderOf({ meta: { folder: 'a' } }, folders), 'a');
  assert.equal(folderOf({ meta: { folder: 'apagada' } }, folders), '');
  assert.equal(folderOf({ meta: null }, folders), '');
  assert.equal(trail('c', folders).length, 2);
});

test('a dropped folder keeps its structure; loose files stay loose', async () => {
  const file = name => ({ isFile: true, name, file: done => done({ name }) });
  const directory = (name, ...children) => ({ isDirectory: true, name, createReader() {
    const batches = [children, []];
    return { readEntries: done => done(batches.shift()) };
  } });
  const item = entry => ({ kind: 'file', webkitGetAsEntry: () => entry });
  const found = await droppedFiles({ files: [], items: [item(directory('A', file('1'), directory('B', file('2')))), item(file('3'))] });
  assert.deepEqual(found.map(({ file: { name }, path }) => [...path, name].join('/')), ['A/1', 'A/B/2', '3']);
  assert.deepEqual(await droppedFiles({ files: [{ name: 'solto' }], items: [item(file('solto'))] }), [{ file: { name: 'solto' }, path: [] }]);
});
