import assert from 'node:assert/strict';
import test from 'node:test';
import { createDriveWrites } from '../src/rhea/gdrive/writes.ts';

const folder = { id: 'origin', name: 'Origin' };
const target = { id: 'target', name: 'Destination' };
const file = { id: 'item', name: 'Before.txt', parent: folder.id, version: '1' };
const second = { ...file, id: 'second' };
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function setup(override = {}) {
  const scope = { account: 'synthetic-a', epoch: 0 };
  const state = { folder, trail: [folder], detail: null, view: '', search: '', kind: '', items: [file, second], selected: new Set() };
  const calls = [], notices = [], receipts = [];
  const defaults = {
    state, collectionMode: false, session: () => scope, ask: async () => 'After.txt', pickFolder: async () => target,
    isFolder: () => false, trailName: id => id,
    toast: (message, options) => notices.push({ message, ...options }),
    journal: (account, type) => async receipt => receipts.push({ account, type, ...receipt }),
    failure: error => { throw error; },
    paint() {}, openDetail() {}, markFresh() {}, reload: async () => {},
  };
  const client = {
    async rename(item, name) { calls.push(['rename', item.id, name]); return { ...item, name, version: '2' }; },
    async createFolder(parent, name) { calls.push(['folder', parent, name]); return { id: 'created', name, parent }; },
    async move(item, destination, parent) {
      calls.push(['move', item.id, destination, parent]);
      return { ...item, parent: destination, version: '2' };
    },
    async trash(item, trashed) { calls.push(['trash', item.id, trashed]); return { ...item, trashed, version: '2' }; },
    async star(item, starred) { calls.push(['star', item.id, starred]); return { ...item, starred }; },
    async copy(item) { calls.push(['copy', item.id]); return { ...item, id: 'new-file' }; },
  };
  const config = { ...defaults, ...override };
  return { scope, state, client, calls, notices, receipts,
    writes: createDriveWrites({ ...config, client }) };
}

test('a folder change invalidates an open rename and a pending folder picker', async () => {
  const name = deferred(), destination = deferred();
  const { state, writes, notices, calls } = setup({ ask: () => name.promise, pickFolder: () => destination.promise });
  const rename = writes.rename(file);
  const move = writes.moveWithPicker([file]);
  state.folder = target;
  name.resolve('Other.txt');
  destination.resolve({ id: 'third', name: 'Third' });
  await Promise.all([rename, move]);
  assert.deepEqual(calls, []);
  assert.equal(notices.length, 2);
  assert.match(notices[0].message, /visualização mudou/);
});

test('a session change invalidates a confirmed Acervo trash action', async () => {
  const confirm = deferred();
  const { scope, writes, calls } = setup({ collectionMode: true, ask: () => confirm.promise });
  const trash = writes.trashMany([file], true);
  scope.epoch++;
  confirm.resolve(true);
  await trash;
  assert.deepEqual(calls, []);
});

test('keeps the original receipt when the account changes during a batch', async () => {
  const { state, scope, client, writes, receipts, calls, notices } = setup();
  client.move = async item => {
    calls.push(item.id);
    scope.account = 'synthetic-b';
    return { ...item, parent: target.id };
  };
  await writes.moveMany([file, second], target);
  assert.deepEqual(calls, ['item']);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].account, 'synthetic-a');
  assert.equal(receipts[0].result, 'confirmed');
  assert.deepEqual(state.items, [file, second]);
  assert.deepEqual(notices, []);
});

test('move undo uses the captured origin and refuses a different session', async () => {
  const { state, scope, writes, calls, notices, receipts } = setup();
  await writes.moveMany([file], target);
  state.folder = target;
  await notices[0].undo();
  assert.deepEqual(calls, [['move', 'item', 'target', 'origin'], ['move', 'item', 'origin', 'target']]);
  assert.deepEqual(receipts.map(record => [record.type, record.fromId, record.toId]),
    [['move', 'origin', 'target'], ['undo', 'target', 'origin']]);
  scope.epoch++;
  await assert.rejects(notices[0].undo(), /sessão do Drive mudou/);
  assert.equal(calls.length, 2);
});

test('a late create response does not insert a folder into the new current view', async () => {
  const created = deferred();
  const { state, client, writes, notices, calls } = setup();
  client.createFolder = (parent, name) => {
    calls.push(['folder', parent, name]);
    return created.promise;
  };
  const create = writes.createFolder();
  await Promise.resolve();
  state.folder = target;
  created.resolve({ id: 'created', name: 'After.txt', parent: folder.id });
  await create;
  assert.deepEqual(calls, [['folder', 'origin', 'After.txt']]);
  assert.deepEqual(state.items, [file, second]);
  assert.match(notices[0].message, /criada/);
});
