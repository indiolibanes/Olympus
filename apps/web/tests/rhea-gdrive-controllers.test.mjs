import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoader, filterFiles, query } from '../src/rhea/gdrive/listing.ts';
import { runRecognition } from '../src/rhea/gdrive/recognition.ts';
import { createDialogs } from '../src/rhea/gdrive/dialogs.ts';

const root = { id: 'r', name: 'Drive' };
const shaft = { id: 's', parent: 'r', name: 'Shaft' };
const branch = { id: 'b', parent: 's', source: 'Shaft' };
const collection = { root, children: new Map([['Shaft', shaft]]), branches: new Map([['b', branch]]) };

test('only the collection scopes search and filters children, branches and media', () => {
  const state = { folder: shaft, search: 'art', view: 'recent' };
  assert.equal(query(state).within, undefined);
  assert.equal(query({ ...state, collection }).within, shaft.id);
  const other = { id: 'other', parent: 'r' };
  const files = [other, shaft, branch, { ...other, parent: 's' }];
  assert.equal(filterFiles(null, files, 'r'), files);
  assert.deepEqual(filterFiles(collection, files, 'r'), [shaft]);
  assert.deepEqual(filterFiles(collection, files, 's'), [branch]);
  // A registered folder listed under another parent stays out of the collection root and of Shaft.
  assert.deepEqual(filterFiles(collection, [{ ...shaft, parent: 'elsewhere' }, shaft], 'r'), [shaft]);
  assert.deepEqual(filterFiles(collection, [{ ...branch, parent: 'elsewhere' }, branch], 's'), [branch]);
  const art = { id: 'art', image: true, parent: 'b' };
  assert.deepEqual(filterFiles(collection, [art, { ...art, parent: 's' }, { ...other, parent: 'b' }], 'b'), [art]);
});

for (const late of ['success', 'error']) {
  test('superseded ' + late + ' cannot change results, consent or busy state', async () => {
    const pending = [];
    const state = { folder: root, loading: 0, selected: new Set(), collection: null };
    const events = [];
    const { load } = createLoader({
      state, root,
      client: { list(params, signal) {
        const request = Promise.withResolvers();
        pending.push({ ...request, params, signal });
        return request.promise;
      } },
      byId: () => ({ setAttribute() {}, removeAttribute() { events.push('ready'); } }),
      skeleton() {}, paint() { events.push('paint'); },
      failure() { events.push('failure'); }, setStatus() { events.push('status'); },
    });
    const first = load();
    const second = load();
    assert.ok(pending[0].signal.aborted);
    pending[1].resolve({ files: [shaft], next: 'cursor' });
    await second;
    const more = load({ append: true });
    assert.equal(pending[2].params.page, 'cursor');
    if (late === 'error') pending[0].reject(Object.assign(new Error('expired'), { status: 401 }));
    else pending[0].resolve({ files: [] });
    await first;
    assert.deepEqual(events, ['paint', 'ready']);
    pending[2].resolve({ files: [branch] });
    await more;
    assert.deepEqual(state.items, [shaft, branch]);
    assert.deepEqual(events, ['paint', 'ready', 'paint', 'ready']);
  });
}

test('recognition reports progress and restores controls after cancellation', async () => {
  const controller = new AbortController();
  const nodes = {};
  const messages = [];
  let refreshed = 0;
  await runRecognition({
    isCurrent: () => true,
    images: [], signal: controller.signal, state: { items: [{ image: true, preview: true }] },
    byId: id => nodes[id] ??= {}, refreshBadges() { refreshed++; }, recogStatus: text => messages.push(text),
    recognizer: { async run(_, { signal, onProgress }) {
      onProgress(1, 3);
      controller.abort();
      signal.throwIfAborted();
    } },
  });
  assert.deepEqual(messages, ['Analisando 2 de 3…', 'Análise cancelada.']);
  assert.equal(refreshed, 1);
  assert.deepEqual(nodes['gd-progress'], { hidden: true, max: 3, value: 1 });
  assert.equal(nodes['gd-recognize-stop'].hidden, true);
  assert.equal(nodes['gd-recognize'].disabled, false);
});

test('closing the folder picker invalidates a delayed response and restores focus', async t => {
  class Control extends EventTarget {
    classList = { toggle() {} };
    append() {}
    replaceChildren() {}
    focus() { this.focused = true; }
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const opener = new Control();
  t.after(() => { delete globalThis.document; delete globalThis.HTMLElement; });
  globalThis.document = { activeElement: opener };
  globalThis.HTMLElement = Control;
  const reply = Promise.withResolvers();
  const nodes = {};
  const byId = id => nodes[id] ??= new Control();
  let filtered = false;
  const { pickFolder } = createDialogs({
    state: { collection }, root, byId, element: () => new Control(), button: () => new Control(),
    client: { list: () => reply.promise }, collectionFiles() { filtered = true; return []; },
  });
  const result = pickFolder('Mover');
  assert.equal(byId('gd-dialog-confirm').disabled, true);
  byId('gd-dialog-cancel').dispatchEvent(new Event('click'));
  assert.equal(await result, null);
  reply.resolve({ files: [shaft] });
  await reply.promise;
  assert.equal(filtered, false);
  assert.equal(opener.focused, true);
  assert.equal(byId('gd-dialog-confirm').disabled, false);
});

for (const outcome of ['returned', 'thrown', 'completed']) {
  test('recognition keeps partial counts and respects cancellation: ' + outcome, async () => {
    const abort = new AbortController();
    const nodes = {};
    const messages = [];
    let refreshed = 0;
    await runRecognition({
      isCurrent: () => true,
      images: [], state: { items: [] }, signal: abort.signal,
      byId: id => nodes[id] ??= {}, recogStatus: text => messages.push(text),
      refreshBadges() { refreshed++; },
      recognizer: { async run(_, { onItem, onProgress, signal }) {
        onItem('one');
        onItem('two');
        if (outcome !== 'completed') abort.abort();
        onProgress(2, 4);
        if (outcome === 'thrown') signal.throwIfAborted();
        return { analyzed: 1, failed: 1, skipped: 2 };
      } },
    });
    const counts = '1 imagem analisada, 1 com falha, 2 sem prévia.';
    assert.equal(messages.at(-1), outcome === 'completed' ? counts :
      outcome === 'returned' ? 'Análise cancelada. ' + counts : 'Análise cancelada. 2 itens processados.');
    if (outcome !== 'completed') assert.equal(messages.length, 1);
    assert.equal(refreshed, 1);
    assert.equal(nodes['gd-progress'].hidden, true);
    assert.equal(nodes['gd-recognize-stop'].hidden, true);
    assert.equal(nodes['gd-recognize'].disabled, true);
  });
}

for (const result of ['finished', 'rejected']) {
  test('recognition leaves a superseding session untouched when the old run ' + result, async () => {
    const nodes = {};
    const messages = [];
    let current = true;
    let refreshed = 0;
    await runRecognition({
      images: [], state: { items: [] }, signal: new AbortController().signal,
      isCurrent: () => current,
      byId: id => nodes[id] ??= {},
      recogStatus: text => messages.push(text),
      refreshBadges() { refreshed++; },
      recognizer: { async run(_, { onProgress }) {
        current = false;
        Object.assign(nodes['gd-progress'], { value: 7, max: 9, hidden: false });
        nodes['gd-recognize-stop'].hidden = false;
        nodes['gd-recognize'].disabled = false;
        onProgress(2, 3);
        if (result === 'rejected') throw new Error('Synthetic old-session response');
        return { analyzed: 1, failed: 0, skipped: 0 };
      } },
    });
    assert.deepEqual(messages, []);
    assert.equal(refreshed, 0);
    assert.deepEqual(nodes['gd-progress'], { value: 7, max: 9, hidden: false });
    assert.equal(nodes['gd-recognize-stop'].hidden, false);
    assert.equal(nodes['gd-recognize'].disabled, false);
  });
}
