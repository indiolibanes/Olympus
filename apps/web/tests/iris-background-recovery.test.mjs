import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { archiveJobs } from '../src/rhea/iris/background-jobs.mjs';
import { archiveBackgroundItem, orderBackgroundArtist } from '../src/rhea/iris/background-drive.mjs';
import { unconfirmed } from '../src/rhea/iris/background-client.mjs';

const bytes = Uint8Array.from([255, 216, 255, 225, 0, 8, 69, 120, 105, 102, 0, 0, 255, 217]);
const md5 = createHash('md5').update(bytes).digest('hex');
const name = md5 + '.jpg';
const fileUrl = 'https://cdn.donmai.us/original/ab/00/' + name;
const folderType = 'application/vnd.google-apps.folder';

function memoryStorage() {
  const data = new Map();
  const api = {
    get: async key => structuredClone(data.get(key)),
    put: async (key, value) => {
      for (const [k, v] of typeof key === 'string' ? [[key, value]] : Object.entries(key)) data.set(k, structuredClone(v));
    },
    delete: async key => { for (const k of [key].flat()) data.delete(k); },
    setAlarm: async () => {},
    transaction: async run => run(api),
  };
  return { ...api, data };
}

// A synthetic Drive and source. FixedLengthStream is a workerd class; the identity pipe stands in for it here.
function world(t, { upload }) {
  const files = new Map();
  const drafts = new Map();
  for (const [id, label, parent] of [['root1', 'Illusts', 'drive-root'], ['dan01', 'Danbooru', 'root1'], ['art01', 'artist', 'dan01']]) {
    files.set(id, { id, name: label, parents: [parent], mimeType: folderType, capabilities: { canAddChildren: true } });
  }
  const state = { files, puts: 0, ids: 0 };
  const commit = draft => files.set(draft.id, { ...draft, size: bytes.length, md5Checksum: md5 });
  const oldFetch = globalThis.fetch;
  const oldStream = globalThis.FixedLengthStream;
  globalThis.FixedLengthStream = class extends TransformStream { constructor() { super(); } };
  globalThis.fetch = async (href, options = {}) => {
    const url = new URL(href);
    if (url.hostname === 'cdn.donmai.us') {
      return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(bytes.length) } });
    }
    if (url.pathname === '/drive/v3/files/generateIds') return Response.json({ ids: ['reserved-' + ++state.ids] });
    if (url.pathname.startsWith('/drive/v3/files/')) {
      const file = files.get(url.pathname.split('/').at(-1));
      if (file && options.method === 'PATCH') {
        Object.assign(file, JSON.parse(options.body));
      }
      return file ? Response.json(file) : new Response(null, { status: 404 });
    }
    if (url.pathname === '/drive/v3/files') {
      const q = url.searchParams.get('q');
      const parent = /'([^']+)' in parents/.exec(q)?.[1];
      const wanted = /name (?:=|contains) '([^']+)'/.exec(q)?.[1];
      return Response.json({ files: [...files.values()].filter(file =>
        (!parent || file.parents.includes(parent)) && (!wanted || file.name === wanted)) });
    }
    if (options.method === 'POST') {
      const draft = JSON.parse(options.body);
      drafts.set(draft.id, draft);
      return new Response(null, { headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=' + draft.id } });
    }
    state.puts++;
    await new Response(options.body).arrayBuffer();
    return upload(() => commit(drafts.get(url.searchParams.get('upload_id'))));
  };
  t.after(() => { globalThis.fetch = oldFetch; globalThis.FixedLengthStream = oldStream; });
  return state;
}

function queue(order = false) {
  const storage = memoryStorage();
  const config = { links: { session: async () => ({ session: { token: 'fixture-token' } }) },
    mappings: { root: null, artists: [] } };
  const jobs = archiveJobs(storage, (...args) => archiveBackgroundItem(config, ...args),
    order ? (...args) => orderBackgroundArtist(config, ...args) : undefined);
  const source = { platform: 'danbooru', title: 'Character (Series)', page: 'https://danbooru.donmai.us/posts/42', file: fileUrl, md5,
    artist: { name: 'artist' }, historyKey: 'history-42', archiveUntil: Date.now() + 3600_000 };
  return {
    storage,
    async run(id) {
      const input = { sub: 'owner', account: 'account-a', linkId: 'link-a', deadline: Date.now() + 3600_000 };
      await jobs.request('start', { ...input, job: { id, items: [structuredClone(source)] } });
      let job;
      for (let i = 0; i < 6; i++) {
        await jobs.alarm();
        job = (await (await jobs.request('status', input)).json()).job;
        if (job.state === 'finished' || job.state === 'canceled') break;
      }
      return job;
    },
  };
}

const lost = () => new Response(null, { status: 503 });

test('a reply lost after the commit on the last attempt is confirmed by the reserved ID', async t => {
  let attempts = 0;
  const drive = world(t, { upload: commit => { if (++attempts === 3) commit(); return lost(); } });
  const job = await queue().run('batch-1');
  assert.equal(job.confirmed, 1);
  assert.equal(job.receipts[0].file.id, 'reserved-1');
  assert.equal(drive.puts, 3);
  assert.equal(job.receipts[0].file.name, '001-Character (Series) [42].jpg');
});

test('a pending file keeps its reserved ID and the next batch checks it before writing', async t => {
  let pending;
  const drive = world(t, { upload: commit => { pending = commit; return lost(); } });
  const work = queue();
  const first = await work.run('batch-1');
  assert.equal(first.confirmed, 0);
  assert.equal(first.pending, 1);
  assert.equal((await work.storage.get('item:0')).reservation.id, 'reserved-1');
  pending(); // Drive finishes the commit after the batch gave up.
  const puts = drive.puts;
  const second = await work.run('batch-2');
  assert.equal(second.confirmed, 1);
  assert.equal(second.receipts[0].file.id, 'reserved-1');
  assert.equal(drive.puts, puts, 'nothing was written again');
  assert.equal(drive.ids, 1);
});

test('the same bytes already in the folder count as confirmed once the reservation is gone', async t => {
  const drive = world(t, { upload: commit => { commit(); return Response.json({}); } });
  await queue().run('batch-1');
  const later = await queue().run('batch-2');
  assert.equal(later.confirmed, 1);
  assert.equal(later.receipts[0].file.id, 'reserved-1');
  assert.equal(drive.puts, 1);
});

test('a different file with the same name is refused, not overwritten or counted as pending', async t => {
  const drive = world(t, { upload: () => assert.fail('nothing should be written') });
  drive.files.set('other-1', { id: 'other-1', name, parents: ['art01'], mimeType: 'image/jpeg', size: 3, md5Checksum: 'f'.repeat(32) });
  const job = await queue().run('batch-1');
  assert.equal(job.confirmed, 0);
  assert.equal(job.pending, 0);
  assert.equal(job.failed, 1);
});

test('a batch stopped with a write unanswered keeps that reserved ID', async t => {
  world(t, { upload: lost });
  const storage = memoryStorage();
  const jobs = archiveJobs(storage, async (job, item, save) => {
    await save({ id: 'reserved-9' });
    throw Object.assign(new Error('Sem resposta do Google Drive.'), { status: 503 });
  });
  const input = { sub: 'owner', account: 'account-a', linkId: 'link-a', deadline: Date.now() + 3600_000 };
  await jobs.request('start', { ...input, job: { id: 'batch-1', items: [{ historyKey: 'history-42' }] } });
  await jobs.alarm();
  await jobs.request('cancel', { ...input, job: { id: 'batch-1' } });
  await jobs.alarm();
  assert.deepEqual(await storage.get('item:0'), { failed: true, historyKey: 'history-42', reservation: { id: 'reserved-9' } });
});

test('the panel separates pending files from refused ones', () => {
  assert.equal(unconfirmed({ total: 10, next: 10, failed: 0, pending: 0 }), '');
  assert.equal(unconfirmed({ total: 10, next: 9, failed: 3, pending: 2, issue: 'Motivo.' }),
    ' 3 pendentes. 1 recusada. Motivo.');
});

test('a verified legacy hash is reused before writing a readable name', async t => {
  const drive = world(t, { upload: () => assert.fail('duplicate upload') });
  drive.files.set('legacy-1', { id: 'legacy-1', name, parents: ['art01'], mimeType: 'image/jpeg', size: bytes.length, md5Checksum: md5 });
  const job = await queue().run('batch-1');
  assert.equal(job.receipts[0].file.id, 'legacy-1');
  assert.equal(drive.puts, 0);
});

test('a background job orders the artist before finishing and reuses the ranked upload on replay', async t => {
  const drive = world(t, { upload: commit => { commit(); return Response.json({}); } });
  drive.files.set('older-work', { id: 'older-work', name: '001-Gordia [41].jpg', parents: ['art01'], mimeType: 'image/jpeg',
    version: '1', description: 'https://danbooru.donmai.us/posts/41', appProperties: { rheaUpload: 'older-work' } });
  const queueWithOrder = queue(true);
  const first = await queueWithOrder.run('batch-1');
  assert.equal(first.state, 'finished');
  assert.equal(first.orderPending, false);
  assert.equal(drive.files.get('older-work').name, '002-Gordia [41].jpg');
  // Simulate another writer introducing a more recent work before the original is requested again.
  drive.files.set('newer-work', { id: 'newer-work', name: 'Newest.jpg', parents: ['art01'], mimeType: 'image/jpeg',
    version: '1', description: 'https://danbooru.donmai.us/posts/43', properties: { irisArchive: 'newer-work' } });
  const second = await queueWithOrder.run('batch-2');
  assert.equal(second.confirmed, 1);
  assert.equal(drive.files.get('reserved-1').name, '002-Character (Series) [42].jpg');
  const third = await queueWithOrder.run('batch-3');
  assert.equal(third.receipts[0].file.id, 'reserved-1');
  assert.equal(drive.puts, 1);
});
