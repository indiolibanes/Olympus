import assert from 'node:assert/strict';
import test from 'node:test';
import { createDrag } from '../src/rhea/gdrive/drag.ts';
import { allowed } from '../src/rhea/gdrive/selection.ts';

test('drop rechecks the entire batch, consumes it once and clears targets', () => {
  const moves = [];
  const drag = createDrag((...args) => moves.push(args), allowed);
  const target = Object.assign(new EventTarget(), {
    dataset: {}, textContent: ' Folder ', removeAttribute() { delete this.dataset.drop; },
  });
  const emit = type => Object.assign(new Event(type, { cancelable: true }), { dataTransfer: { setData() {} } });
  const item = { id: 'a', name: 'A', can: { move: true } };
  const folder = { ...item, id: 'b' };
  const controller = new AbortController();
  drag.wireDrop(target, 'b', controller.signal);
  drag.start(emit('dragstart'), [item, folder], false);
  assert.equal(target.dispatchEvent(emit('dragover')), true);
  target.dispatchEvent(emit('drop'));
  assert.deepEqual(moves, []);
  drag.start(emit('dragstart'), [item], false);
  target.dispatchEvent(emit('dragover'));
  assert.equal(target.dataset.drop, 'true');
  item.can.move = false;
  target.dispatchEvent(emit('drop'));
  assert.deepEqual(moves, []);
  assert.equal(target.dataset.drop, undefined);
  item.can.move = true;
  drag.start(emit('dragstart'), [item], false);
  target.dispatchEvent(emit('drop'));
  target.dispatchEvent(emit('drop'));
  assert.deepEqual(moves, [[[item], { id: 'b', name: 'Folder' }]]);
  controller.abort();
  drag.start(emit('dragstart'), [item], false);
  target.dispatchEvent(emit('drop'));
  assert.equal(moves.length, 1);
});
