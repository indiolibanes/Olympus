import assert from 'node:assert/strict';
import test from 'node:test';
import { projectRows, createActions } from '../src/rhea/gdrive/rows.ts';
import { allowed, mountSelection } from '../src/rhea/gdrive/selection.ts';

const first = { id: 'one', can: { move: true, trash: true, restore: true } };
const second = { id: 'two', can: { move: false, trash: false, restore: false } };
const folder = { id: 'root' };

test('projection retains only selectable results and sorts a copy by similarity', () => {
  const hidden = { id: 'hidden' };
  const items = [first, folder, hidden, second];
  const selected = new Set([...items.map(item => item.id), 'removed']);
  const result = projectRows(items, selected, item => item === folder, item => item === folder,
    item => item !== hidden, new Map([['two', 0.9]]));
  assert.deepEqual(result, { folders: [folder], files: [second, first] });
  assert.deepEqual([...selected], ['one', 'two']);
  assert.deepEqual(items, [first, folder, hidden, second]);
});

test('every item must support a bulk mutation in the current view', () => {
  for (const action of ['move', 'trash', 'restore']) {
    const trash = action === 'restore';
    assert.equal(allowed([first], action, trash), true);
    assert.equal(allowed([first], action, !trash), false);
    for (const items of [[], [first, second], [folder], [{ can: { [action]: 'false' } }]]) {
      assert.equal(allowed(items, action, trash), false);
    }
  }
});

test('action dispatch rechecks the latest selection, view and lifetime', () => {
  const calls = [];
  let items = [first];
  let trash = false;
  const bar = mountSelection({}, () => ({ unmount() {} }), {
    selected: () => items, inTrash: () => trash,
    trash: (rows, flag) => calls.push([rows, flag]),
  });
  bar.run('trash');
  items = [second];
  bar.run('trash');
  trash = true;
  bar.run('restore');
  items = [first];
  bar.run('trash');
  bar.run('restore');
  bar.dispose();
  bar.run('restore');
  assert.deepEqual(calls, [[[first], true], [[first], false]]);
});

test('protected folders and trash expose only their own actions', () => {
  let trash = false;
  const actions = createActions({
    isFolder: item => item === folder, collectionEntry: item => item === folder, inTrash: () => trash,
  });
  assert.deepEqual(actions(folder).map(a => a.label), ['Abrir pasta', 'Abrir no Drive']);
  assert.equal(actions(first).find(a => a.label === 'Baixar').disabled, true);
  assert.equal(actions(second).find(a => a.label === 'Mover para…').disabled, true);
  trash = true;
  assert.deepEqual(actions(first).map(a => a.label), ['Restaurar', 'Abrir no Drive']);
  assert.equal(actions(first)[0].disabled, false);
  assert.equal(actions(second)[0].disabled, true);
});
