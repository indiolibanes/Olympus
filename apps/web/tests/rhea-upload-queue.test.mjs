import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { uploadQueue } from '../src/rhea/upload-queue.mjs';

function fixture() {
  const db = new Map();
  const store = {
    put: async item => db.set(item.id, { ...item }),
    get: async (owner, id) => db.get(id)?.owner === owner ? db.get(id) : null,
    all: async owner => [...db.values()].filter(item => item.owner === owner),
    remove: async item => db.delete(item.id),
  };
  const file = name => new File(['the original bytes'], name, { type: 'text/plain' });
  const error = (status, code) => Object.assign(new Error(code), { status, code });
  const until = async check => {
    for (let n = 0; n < 200; n++) {
      if (check()) return;
      await delay(5);
    }
    assert.fail('Queue did not reach the expected state');
  };
  return { db, store, file, error, until };
}

test('selection queues ten uploads, caps concurrency, and isolates a failed item', async () => {
  const { db, store, file, error, until } = fixture();
  let running = 0, peak = 0, starts = 0;
  let initialCount = 0;
  const queue = uploadQueue({ store, update: items => { initialCount ||= items.length; }, api: {
    bootstrap: async () => {},
    reserve: async item => ({ reservation: item.id }),
    start: async item => { starts++; return { ticket: item.id, chunkSize: 262144 }; },
    chunk: async (item, range, part) => {
      peak = Math.max(peak, ++running);
      await delay(6);
      running--;
      assert.equal(await part.text(), 'the original bytes');
      assert.equal(range, 'bytes 0-17/18');
      if (item.name === 'bad.txt') throw error(403, 'permission');
      return { file: { id: item.id, size: item.size } };
    },
  } });
  await queue.setContext('access-user', 'google-user');
  await queue.add(Array.from({ length: 10 }, (_, i) => file(i === 3 ? 'bad.txt' : i + '.txt')));
  await until(() => queue.snapshot().filter(i => i.state === 'synced').length === 9);
  assert.equal(initialCount, 10);
  assert.equal(starts, 10);
  assert.equal(peak, 2);
  assert.equal([...db.values()].filter(item => item.state === 'synced' && 'data' in item).length, 0);
  assert.equal(queue.snapshot().filter(i => i.state === 'failed').length, 1);
});

test('lost final response is probed using the same ticket and reservation', async () => {
  const { store, file, until, error } = fixture();
  let reserves = 0, chunks = 0, probes = 0;
  const queue = uploadQueue({ store, wait: async () => {}, api: {
    bootstrap: async () => {},
    reserve: async () => { reserves++; return { reservation: 'reserved' }; },
    start: async () => ({ ticket: 'ticket', chunkSize: 262144 }),
    chunk: async (item, range) => {
      assert.equal(item.reservation, 'reserved');
      if (range.startsWith('bytes */')) { probes++; return { file: { id: 'remote', size: item.size } }; }
      chunks++;
      throw error(503, 'lost_response');
    },
  } });
  await queue.setContext('actor', 'account');
  await queue.add([file('a.txt')]);
  await until(() => queue.snapshot()[0]?.state === 'synced');
  assert.deepEqual([reserves, chunks, probes], [1, 1, 1]);
});

test('reload restores preserved bytes and account pinning, then requires a decision for a name conflict', async () => {
  const { store, file, until, error } = fixture();
  let starts = 0;
  const api = {
    bootstrap: async () => {},
    reserve: async () => ({ reservation: 'r' }),
    start: async item => {
      starts++;
      if (!item.keepBoth) throw error(409, 'name_conflict');
      return { ticket: 'ticket', chunkSize: 262144 };
    },
    chunk: async item => ({ file: { id: 'remote', size: item.size } }),
  };
  const first = uploadQueue({ store, online: () => false, api });
  await first.setContext('actor', 'first-account');
  await first.add([file('a.txt')]);
  const second = uploadQueue({ store, api });
  await second.setContext('actor', 'other-account');
  assert.equal(second.snapshot()[0].state, 'paused');
  assert.equal(starts, 0);
  await second.setContext('actor', 'first-account');
  await until(() => second.snapshot()[0].state === 'conflict');
  await second.retry(second.snapshot()[0], true);
  await until(() => second.snapshot()[0].state === 'synced');
  await second.setContext('other-actor', 'first-account');
  assert.equal(second.snapshot().length, 0);
});

test('expired Google session pauses work until the same account reconnects', async () => {
  const { store, file, until, error } = fixture();
  let connected = false;
  const queue = uploadQueue({ store, api: {
    bootstrap: async () => {},
    reserve: async () => ({ reservation: 'r' }),
    start: async item => {
      if (!connected) throw error(401, 'session');
      return { file: { id: 'remote', size: item.size } };
    },
  } });
  await queue.setContext('actor', 'account');
  await queue.add([file('a.txt')]);
  await until(() => queue.snapshot()[0]?.state === 'login');
  connected = true;
  await queue.setContext('actor', 'account');
  await until(() => queue.snapshot()[0]?.state === 'synced');
});

test('a directory selection creates its hierarchy once and restores files under the confirmed folders', async () => {
  const { store, file, until } = fixture();
  let online = true;
  const created = [];
  const destinations = [];
  const api = {
    bootstrap: async () => assert.fail('The selected destination already exists'),
    folder: async item => {
      created.push([item.name, item.parent]);
      return { file: { id: 'drive-' + item.name } };
    },
    reserve: async item => {
      destinations.push([item.path, item.parent, item.account]);
      return { reservation: item.id };
    },
    start: async item => {
      online = false;
      return { file: { id: item.id, size: item.size } };
    },
  };
  const selected = ['Trip/Photos/a.txt', 'Trip/Notes/a.txt', 'Trip/Notes/b.txt'].map(path =>
    Object.defineProperty(file(path.split('/').at(-1)), 'webkitRelativePath', { value: path }));
  const queue = uploadQueue({ api, store, online: () => online, concurrency: 1 });
  await queue.setContext('actor', 'account');
  await queue.add(selected, 'chosen-destination');
  await until(() => queue.snapshot().filter(item => item.state === 'synced').length === 3);
  assert.deepEqual(created, [['Trip', 'chosen-destination'], ['Photos', 'drive-Trip']]);

  const restored = uploadQueue({ api: { ...api, start: async item => ({ file: { id: item.id, size: item.size } }) }, store, online: () => online });
  online = true;
  await restored.setContext('actor', 'another-account');
  assert.equal(restored.snapshot().filter(item => item.state === 'paused').length, 3);
  await restored.setContext('actor', 'account');
  await until(() => restored.snapshot().every(item => item.state === 'synced'));
  assert.deepEqual(created, [
    ['Trip', 'chosen-destination'], ['Photos', 'drive-Trip'], ['Notes', 'drive-Trip'],
  ]);
  assert.deepEqual(destinations.sort(), [
    ['Trip/Notes/a.txt', 'drive-Notes', 'account'],
    ['Trip/Notes/b.txt', 'drive-Notes', 'account'],
    ['Trip/Photos/a.txt', 'drive-Photos', 'account'],
  ]);
});

test('transient retries stop after five attempts with bounded exponential waits', async () => {
  const { store, file, error, until } = fixture();
  const waits = [];
  let attempts = 0;
  const api = { reserve: async () => { attempts++; throw error(429, 'busy'); } };
  const queue = uploadQueue({ store, api, wait: async ms => { waits.push(ms); } });
  await queue.setContext('owner', 'account');
  await queue.add([file('busy.txt')], 'parent');
  await until(() => queue.snapshot()[0].state === 'failed');
  assert.equal(attempts, 5);
  const bases = [500, 1000, 2000, 4000];
  assert.ok(waits.length === bases.length && waits.every((ms, i) => ms >= bases[i] && ms < bases[i] + 200));
});

test('keep both preserves the selected name, local ID and reservation across a conflict', async () => {
  const { store, file, error, until } = fixture();
  const starts = [];
  let reservations = 0;
  const api = {
    reserve: async () => ({ reservation: 'proof-' + ++reservations }),
    start: async item => {
      starts.push([item.id, item.name, item.reservation, item.keepBoth]);
      if (starts.length === 1) throw error(409, 'name_conflict');
      return { file: { id: 'remote', size: item.size } };
    },
  };
  const queue = uploadQueue({ store, api });
  await queue.setContext('owner', 'account');
  await queue.add([file('same.txt')], 'parent');
  const [item] = queue.snapshot();
  const id = item.id;
  await until(() => item.state === 'conflict');
  await queue.retry(item, true);
  await until(() => item.state === 'synced');
  assert.deepEqual(starts, [[id, 'same.txt', 'proof-1', undefined], [id, 'same.txt', 'proof-1', true]]);
});

test('active cancellation is ignored and failed cancellation clears persisted transfer material', async () => {
  const { store, db, file, error, until } = fixture();
  const pending = Promise.withResolvers();
  const api = {
    reserve: async () => ({ reservation: 'proof' }),
    start: async () => ({ ticket: 'ticket', chunkSize: 262144 }),
    chunk: () => pending.promise,
  };
  const queue = uploadQueue({ store, api });
  await queue.setContext('owner', 'account');
  await queue.add([file('cancel.txt')], 'parent');
  const [item] = queue.snapshot();
  await until(() => item.state === 'confirming');
  await queue.cancel(item);
  assert.equal(item.state, 'confirming');
  pending.reject(error(403, 'refused'));
  await until(() => item.state === 'failed');
  await queue.cancel(item);
  const saved = db.get(item.id);
  assert.deepEqual([saved.state, saved.data, saved.reservation, saved.ticket],
    ['cancelled', undefined, undefined, undefined]);
});

test('cancelling a queued directory cascades only through its descendants', async () => {
  const { store, file } = fixture();
  const queue = uploadQueue({ store, api: {}, online: () => false });
  await queue.setContext('owner', 'account');
  const nested = Object.assign(file('a.txt'), { webkitRelativePath: 'Root/Sub/a.txt' });
  await queue.add([nested, file('outside.txt')]);
  await queue.cancel(queue.snapshot()[0]);
  assert.deepEqual(queue.snapshot().map(item => [item.name, item.state]), [
    ['Root', 'cancelled'], ['Sub', 'cancelled'], ['a.txt', 'cancelled'], ['outside.txt', 'offline'],
  ]);
});

test('missing-status and 5xx failures share the transient retry ceiling', async () => {
  const { store, file, error, until } = fixture();
  const failures = [new Error('network'), error(503, 'unavailable'), error(500, 'server'), error(429, 'busy'), new Error('network')];
  let attempts = 0;
  const api = { reserve: async () => { throw failures[attempts++]; } };
  const queue = uploadQueue({ store, api, wait: async () => {} });
  await queue.setContext('owner', 'account');
  await queue.add([file('mixed.txt')], 'parent');
  await until(() => queue.snapshot()[0].state === 'failed');
  assert.equal(attempts, 5);
});

test('each transient wait adds jitter below 200 ms to its exponential base', async () => {
  const { store, file, error, until } = fixture();
  const random = Math.random;
  const waits = [];
  Math.random = () => 0.999;
  try {
    const api = { reserve: async () => { throw error(429, 'busy'); } };
    const queue = uploadQueue({ store, api, wait: async ms => { waits.push(ms); } });
    await queue.setContext('owner', 'account');
    await queue.add([file('jitter.txt')], 'parent');
    await until(() => queue.snapshot()[0].state === 'failed');
  } finally {
    Math.random = random;
  }
  assert.deepEqual(waits.map(ms => Math.round(ms * 10) / 10), [699.8, 1199.8, 2199.8, 4199.8]);
});

test('losing connectivity stops retries and waits offline', async () => {
  const { store, file, until } = fixture();
  let up = true;
  let attempts = 0;
  const waits = [];
  const api = { reserve: async () => { attempts++; up = false; throw new Error('network'); } };
  const queue = uploadQueue({ store, api, online: () => up, wait: async ms => { waits.push(ms); } });
  await queue.setContext('owner', 'account');
  await queue.add([file('offline.txt')], 'parent');
  await until(() => queue.snapshot()[0].state === 'offline');
  assert.deepEqual([attempts, waits], [1, []]);
});

test('an expired session releases the account before other queued work starts', async () => {
  const { store, file, error, until } = fixture();
  let reserves = 0;
  const api = { reserve: async () => { reserves++; throw error(401, 'session'); } };
  const queue = uploadQueue({ store, api, concurrency: 1 });
  await queue.setContext('owner', 'account');
  await queue.add([file('first.txt'), file('second.txt')], 'parent');
  await until(() => queue.snapshot()[0].state === 'login');
  await delay(50);
  assert.deepEqual([reserves, queue.snapshot()[1].state], [1, 'waiting']);
});

test('keep both stays selected for a later manual retry', async () => {
  const { store, file, error, until } = fixture();
  const starts = [];
  const api = {
    reserve: async () => ({ reservation: 'proof' }),
    start: async item => {
      starts.push(item.keepBoth);
      if (starts.length === 1) throw error(409, 'name_conflict');
      if (starts.length === 2) throw error(403, 'refused');
      return { file: { id: 'remote', size: item.size } };
    },
  };
  const queue = uploadQueue({ store, api });
  await queue.setContext('owner', 'account');
  await queue.add([file('same.txt')], 'parent');
  const [item] = queue.snapshot();
  await until(() => item.state === 'conflict');
  await queue.retry(item, true);
  await until(() => item.state === 'failed');
  await queue.retry(item);
  await until(() => item.state === 'synced');
  assert.deepEqual(starts, [undefined, true, true]);
});

test('cancellation drops local bytes and leaves terminal records untouched', async () => {
  const { store, db, file } = fixture();
  const created = Date.now();
  const base = { owner: 'owner', account: 'account', parent: 'parent', batch: 'batch', created, offset: 0 };
  db.set('folder', { ...base, id: 'folder', name: 'Root', folder: true, size: 0, state: 'failed' });
  db.set('done', { ...base, id: 'done', folderId: 'folder', name: 'done.txt', size: 1, state: 'synced' });
  db.set('open', { ...base, id: 'open', folderId: 'folder', name: 'open.txt', size: 1, state: 'failed' });
  const queue = uploadQueue({ store, api: {}, online: () => false });
  await queue.setContext('owner', 'account');
  await queue.add([file('local.txt')], 'parent');
  const byName = name => queue.snapshot().find(item => item.name === name);
  await queue.cancel(byName('done.txt'));
  await queue.cancel(byName('Root'));
  await queue.cancel(byName('local.txt'));
  assert.deepEqual(['Root', 'done.txt', 'open.txt', 'local.txt'].map(name => byName(name).state),
    ['cancelled', 'synced', 'cancelled', 'cancelled']);
  assert.equal(byName('local.txt').data, undefined);
});
