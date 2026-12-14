import assert from 'node:assert/strict';
import test from 'node:test';
import { workspaceStatus, destinationKey, readDestination, writeDestination } from '../src/rhea/foundation/workspace.ts';

test('status preserves missing and null identities, with no capability inferred from Drive', () => {
  const status = workspaceStatus({ drive: true, account: 'Synthetic', accountId: null });
  assert.deepEqual(status, { account: 'Synthetic', accountId: null, queueOwner: undefined,
    persistentSession: false, imageCatalog: false });
  assert.equal(workspaceStatus({ drive: true }).accountId, undefined);
  assert.equal(workspaceStatus({ drive: true, imageCatalog: 'true' }).imageCatalog, false);
  assert.equal(workspaceStatus({ drive: false, imageCatalog: true }).imageCatalog, true);
});

test('upload destination uses the original encoded key, shape and fallback', t => {
  const data = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  } });
  const key = destinationKey('synthetic:host', 'a/b', 'account A');
  assert.equal(key, 'synthetic%3Ahost:upload-destination:a%2Fb:account%20A');
  assert.equal(destinationKey('host', '', 'A'), null);
  assert.equal(destinationKey('host', 'actor', null), null);
  const folder = { id: 'syn_1', name: 'Synthetic' };
  assert.equal(writeDestination(null, folder), false);
  assert.equal(data.size, 0);
  assert.equal(writeDestination(key, { ...folder, extra: true }), true);
  assert.equal(data.get(key), JSON.stringify(folder));
  assert.deepEqual(readDestination(key), folder);
  assert.equal(readDestination(destinationKey('synthetic:host', 'a/b', 'account B')), null);
  assert.equal(writeDestination(key, null), true);
  assert.equal(data.size, 0);
  for (const raw of ['{', 'null', '[]', '{"id":"abcd","name":"X"}', '{"id":"abcde","name":3}',
    JSON.stringify({ ...folder, id: 'x'.repeat(201) }), '{"id":"a/bcd","name":"X"}']) {
    data.set(key, raw);
    assert.equal(readDestination(key), null);
  }
  Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('blocked'); } });
  assert.equal(readDestination(key), null);
  assert.equal(writeDestination(key, folder), false);
});
