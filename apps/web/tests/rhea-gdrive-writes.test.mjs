import assert from 'node:assert/strict';
import test from 'node:test';
import { DriveApiError } from '../src/rhea/gdrive/api.mjs';
import { createDriveWrites } from '../src/rhea/gdrive/writes.ts';

const folder = { id: 'origin', name: 'Origin' };
const target = { id: 'target', name: 'Destination' };
const file = { id: 'item', name: 'Before.txt', parent: folder.id, version: '1' };
const second = { ...file, id: 'second' };
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function setup(override = {}) {
  const scope = { account: 'synthetic-a', epoch: 0 };
  const state = { folder, trail: [folder], detail: null, view: '', search: '', kind: '', loading: 0, items: [file, second], selected: new Set() };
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

test('an account conflict stops a move batch and preserves its confirmed receipts', async () => {
  const failures = [];
  const { state, client, writes, receipts, calls, notices } = setup({ failure: error => failures.push(error) });
  const third = { ...file, id: 'third' };
  state.items.push(third);
  const conflict = new DriveApiError('A conta mudou.', 409);
  const move = client.move;
  client.move = async (item, destination, parent) => {
    if (item === second) {
      calls.push(['move', item.id, destination, parent]);
      throw conflict;
    }
    return move(item, destination, parent);
  };

  await writes.moveMany([file, second, third], target);

  assert.deepEqual(calls.map(([, id]) => id), [file.id, second.id]);
  assert.deepEqual(receipts.map(({ key, account, result }) => [key, account, result]),
    [[file.id, 'synthetic-a', 'confirmed'], [second.id, 'synthetic-a', 'failed']]);
  assert.deepEqual(state.items, [second, third]);
  assert.match(notices[0].message, /movido para/);
  assert.deepEqual(failures, [conflict]);
});

test('a file revision conflict does not stop the rest of a move batch', async () => {
  const failures = [];
  const { state, client, writes, receipts, calls } = setup({ failure: error => failures.push(error) });
  const conflict = new DriveApiError('O arquivo mudou desde a leitura.', 409);
  const move = client.move;
  client.move = async (item, destination, parent) => {
    if (item === file) {
      calls.push(['move', item.id, destination, parent]);
      throw conflict;
    }
    return move(item, destination, parent);
  };

  await writes.moveMany([file, second], target);

  assert.deepEqual(calls.map(([, id]) => id), [file.id, second.id]);
  assert.deepEqual(receipts.map(({ key, result }) => [key, result]),
    [[file.id, 'failed'], [second.id, 'confirmed']]);
  assert.deepEqual(state.items, [file]);
  assert.deepEqual(failures, [conflict]);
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

test('a late create receipt does not duplicate the folder after navigating away and returning', async () => {
  const created = deferred();
  const createdFolder = { id: 'created', name: 'After.txt', parent: folder.id };
  let paints = 0;
  const { state, client, writes, notices } = setup({ paint() { paints++; } });
  client.createFolder = () => created.promise;
  const create = writes.createFolder();
  await Promise.resolve();
  state.folder = target;
  state.loading++;
  state.folder = folder;
  state.loading++;
  state.items = [createdFolder, file, second];
  created.resolve(createdFolder);
  await create;
  assert.equal(paints, 0);
  assert.deepEqual(state.items, [createdFolder, file, second]);
  assert.match(notices[0].message, /criada/);
});

test('a late copy result does not repaint a refreshed listing in the same folder', async () => {
  const copied = deferred();
  const copiedFile = { ...file, id: 'new-file', name: 'Copied.txt' };
  let paints = 0;
  const { state, client, writes, notices } = setup({ paint() { paints++; } });
  client.copy = () => copied.promise;
  const copy = writes.copy(file);
  state.loading++;
  state.items = [file, copiedFile];
  copied.resolve(copiedFile);
  await copy;
  assert.equal(paints, 0);
  assert.deepEqual(state.items, [file, copiedFile]);
  assert.match(notices[0].message, /Cópia criada/);
});
