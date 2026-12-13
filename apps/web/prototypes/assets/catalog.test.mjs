import test from 'node:test';
import assert from 'node:assert/strict';
import { category, makeBatch } from './catalog.ts';

test('the import keeps the originals and records paths and context in the index', async () => {
  const files = [
    new File([new Uint8Array([0, 1, 2])], 'character.glb.gz', { lastModified: 50 }),
    new File(['Example'], 'scene-prompt.md'),
    new File([new Uint8Array([8, 9])], 'references.zip'),
  ];
  const chosen = files.map((file, index) => ({ id: String(index), file, group: category(file.name), note: 'Example note' }));
  const batch = makeBatch('Example project', 'Example context', chosen);
  assert.equal(batch.files.length, 4);
  assert.equal(batch.files[0].webkitRelativePath, batch.folder + '/Modelos 3D/character.glb.gz');
  assert.equal(batch.files[1].webkitRelativePath, batch.folder + '/Prompts/scene-prompt.md');
  assert.equal(batch.files[2].webkitRelativePath, batch.folder + '/Arquivos compactados/references.zip');
  assert.deepEqual(await batch.files[0].bytes(), await files[0].bytes());
  assert.deepEqual(await batch.files[2].bytes(), await files[2].bytes());
  const index = JSON.parse(await batch.files.at(-1).text());
  assert.equal(index.context, 'Example context');
  assert.equal(index.items[0].bytes, 3);
  assert.equal(index.items[0].path, 'Modelos 3D/character.glb.gz');
  assert.equal(index.items[0].note, 'Example note');
});

test('unsafe names, empty inputs and collisions cannot reach the queue', () => {
  const item = { id: 'a', file: new File(['example'], 'A.glb'), group: 'Modelos 3D', note: '' };
  assert.throws(() => makeBatch('../unrelated', '', [item]), /projeto/);
  assert.throws(() => makeBatch('Example', '', [{ ...item, file: new File([], 'zero.zip') }]), /incompatível/);
  assert.throws(() => makeBatch('Example', '', [item, { ...item, file: new File(['x'], 'a.glb') }]), /mesmo destino/);
});
