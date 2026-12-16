import assert from 'node:assert/strict';
import test from 'node:test';
import { preferences, reverseDirection, orders } from '../src/rhea/gdrive/display.ts';

test('display settings tolerate unavailable storage and reject unknown choices', () => {
  const defaults = { layout: 'list', order: 'name', direction: '' };
  const denied = preferences(true, () => { throw new Error('blocked'); });
  assert.deepEqual(denied.initial(), defaults);
  denied.save('layout', 'grid');
  const invalid = preferences(false, () => ({ getItem: () => 'constructor' }));
  assert.deepEqual(invalid.initial(), defaults);
});

test('display preferences are isolated by consumer and never persist direction', () => {
  const data = new Map();
  const storage = () => ({ getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) });
  const drive = preferences(false, storage);
  const collection = preferences(true, storage);
  drive.save('order', 'modified');
  collection.save('layout', 'grid');
  assert.deepEqual(drive.initial(), { layout: 'list', order: 'modified', direction: '' });
  assert.deepEqual(collection.initial(), { layout: 'grid', order: 'name', direction: '' });
  assert.deepEqual([...data.keys()], ['rhea-gdrive-order', 'rhea-iris-acervo-layout']);
});

test('first inversion respects the default of each sort and subsequent clicks toggle it', () => {
  for (const { value: order } of orders) {
    const state = { order, layout: 'list', direction: '' };
    state.direction = reverseDirection(state);
    assert.equal(state.direction, order === 'name' ? 'desc' : 'asc');
    assert.equal(reverseDirection(state), order === 'name' ? 'asc' : 'desc');
  }
});
