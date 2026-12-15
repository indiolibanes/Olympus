import assert from 'node:assert/strict';
import test from 'node:test';
import { irisNameKey, irisReceiptName, reconcileIrisOrder } from '../src/rhea/iris/artist-order.mjs';

const parent = 'artist-folder';

function file(id, name, description, extra = {}) {
  return { id, name, description, mimeType: 'image/png', parents: [parent], version: '1',
    properties: { irisArchive: id }, ...extra };
}

function fixture(entries, branch = 'Danbooru') {
  const files = new Map(entries.map(entry => [entry.id, entry]));
  const writes = [];
  const drive = {
    parent, branch,
    list: async function* () { yield* files.values(); },
    read: async id => files.get(id),
    authorize: async () => {},
    write: async (id, patch) => {
      const entry = files.get(id);
      const updated = { ...entry, ...patch, properties: { ...entry.properties, ...patch.properties },
        version: String(Number(entry.version) + 1) };
      files.set(id, updated);
      writes.push(id);
      return updated;
    },
  };
  return { files, writes, drive };
}

const booru = id => 'https://danbooru.donmai.us/posts/' + id;
const pixiv = id => 'https://www.pixiv.net/artworks/' + id;

test('a new work becomes 001 and the former 001 keeps its Drive ID and original receipt', async () => {
  const gordia = file('gordia-id', '001-Gordia [21].png', booru(21), {
    properties: { userTag: 'favorite' }, appProperties: { relayUpload: 'gordia-id' },
  });
  const newWork = file('new-work-id', 'Silver Palace.png', booru(22));
  const manual = file('manual-id', 'Manually named.png', booru(23), { properties: {} });
  const unproven = file('unknown-id', 'Ambiguous.png', booru(23) + '\n' + booru(24));
  const other = file('other-id', 'Other folder.png', booru(25), { parents: ['another-folder'] });
  const { files, writes, drive } = fixture([gordia, newWork, manual, unproven, other]);
  assert.deepEqual(await reconcileIrisOrder(drive, 1), { complete: false });
  assert.equal(files.get(newWork.id).name, '001-Silver Palace.png');
  assert.deepEqual(await reconcileIrisOrder(drive, 1), { complete: false });
  assert.deepEqual(await reconcileIrisOrder(drive, 1), { complete: true });
  assert.equal(files.get(gordia.id).name, '002-Gordia [21].png');
  assert.equal(files.get(gordia.id).properties.userTag, 'favorite');
  assert.equal(files.get(gordia.id).properties.irisNameKey, await irisNameKey(gordia.name, gordia.description, 'Danbooru'));
  assert.equal(irisReceiptName(files.get(gordia.id), gordia.name), true);
  assert.equal(irisReceiptName(files.get(gordia.id), '001-another picture [21].png'), false);
  assert.deepEqual(writes, [newWork.id, gordia.id]);
  assert.equal(files.get(manual.id), manual);
  assert.equal(files.get(unproven.id), unproven);
  assert.equal(files.get(other.id), other);
});

test('Pixiv pages stay in page order even when an older artwork is backfilled later', async () => {
  const first = file('page-zero', '002-81_p0.png', pixiv(81));
  const second = file('page-one', '81_p1.png', pixiv(81));
  const older = file('older-work', '80_p0.png', pixiv(80));
  const { files, drive } = fixture([older, second, first], 'Shaft/Illusts');
  await reconcileIrisOrder(drive);
  assert.equal(files.get(first.id).name, '001-002-81_p0.png', 'the original basename can start with numbers');
  assert.equal(files.get(second.id).name, '002-81_p1.png');
  assert.equal(files.get(older.id).name, '003-80_p0.png');
  assert.deepEqual(await reconcileIrisOrder(drive), { complete: true });
});

test('a concurrent edit or incomplete inventory stops writes and a fresh pass recovers', async () => {
  const entry = file('artist-work', 'Title.png', booru(15));
  const { drive, files, writes } = fixture([entry]);
  await assert.rejects(reconcileIrisOrder({ ...drive, list: async function* () { yield entry; throw new Error('offline'); } }), /offline/);
  await assert.rejects(reconcileIrisOrder({ ...drive, read: async () => ({ ...entry, version: '2' }) }), { status: 503 });
  assert.deepEqual(writes, []);
  const realWrite = drive.write;
  await assert.rejects(reconcileIrisOrder({ ...drive, write: async (...args) => {
    await realWrite(...args);
    throw new Error('lost response');
  } }), /lost response/);
  assert.equal(files.get(entry.id).name, '001-Title.png');
  assert.deepEqual(await reconcileIrisOrder(drive), { complete: true });
  assert.deepEqual(writes, [entry.id]);
});
