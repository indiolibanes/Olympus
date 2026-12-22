import assert from 'node:assert/strict';
import test from 'node:test';
import { scanIllustrationDuplicates, trashIllustrationDuplicates } from '../src/rhea/gdrive/illustration-duplicates.mjs';
import { fingerprintEdge } from '../src/rhea/image-fingerprint.mjs';

const folder_ = (...args) => folder(...args);
const folder = (id, name, parent) => ({ id, name, parent, mimeType: 'application/vnd.google-apps.folder' });
const image = (id, parent, fields = {}) => ({
  id, name: id + '.jpg', parent, image: true, preview: true, mimeType: 'image/jpeg',
  size: 80_000, width: 1000, height: 1000, can: { trash: true }, version: '1', ...fields,
});
const callbacks = { signal: new AbortController().signal, onStep() {}, cached: async () => new Map(),
  cache: { read: async () => new Map(), write: async () => {} }, delays: [] };
const root = folder('illusts', 'Illusts');
const shaft = folder('shaft', 'Shaft', root.id);
const danbooru = folder('danbooru', 'Danbooru', root.id);
const portfolio = folder('portfolio', 'Portfolio', root.id);
const legacy = folder('old-illusts', 'Illusts', shaft.id);
const md5 = 'abcde12345'.repeat(3) + '12';

function patternedImage(shift = 0) {
  const pixels = new Uint8Array(fingerprintEdge ** 2 * 4);
  for (let cell = 0; cell < pixels.length / 4; cell++) {
    const color = ((cell % fingerprintEdge) % 9 > 4 ? 64 : 180) + shift;
    pixels.set([color, color, color, 255], cell * 4);
  }
  return { pixels, ratio: 1 };
}

test('walks the three collections and checks exact and re-encoded copies without writing', async () => {
  const lists = {
    shaft: [[legacy], [image('loose-at-shaft-root', shaft.id, { md5 })]],
    'old-illusts': [[folder('pixiv', 'Artist (123)', legacy.id), image('shaft-exact', legacy.id, { md5, starred: true })]],
    pixiv: [[image('shaft-visual', 'pixiv'), image('other-composition', 'pixiv')]],
    danbooru: [[image('danbooru-exact', danbooru.id, { md5, preview: false }),
      image('danbooru-visual', danbooru.id, { width: 2000, height: 2000, size: 70_000 })]],
    portfolio: [[image('artist-original', portfolio.id, { md5 }), image('artist-visual', portfolio.id, { width: 2000, height: 2000 })]],
  };
  const client = {
    list: async ({ search, folder, page }) => {
      if (search === 'Illusts') return page ? { files: [root] } : { files: [legacy], next: 'p2' };
      if (folder === root.id) return { files: [shaft, danbooru, portfolio] };
      return { files: lists[folder][page ? 1 : 0], next: lists[folder].length > 1 && !page ? 'p2' : '' };
    },
    image: async id => id,
    trash: () => assert.fail('The scan attempted to write to Drive'),
  };
  const plan = await scanIllustrationDuplicates(client, { ...callbacks,
    fingerprint: async id => patternedImage(id === 'other-composition' ? 25 : id === 'artist-original' ? 55 : id === 'danbooru-visual' ? 2 : 0),
  });
  assert.equal(plan.total, 7);
  assert.equal(plan.rootId, root.id);
  assert.deepEqual(plan.missing, []);
  assert.deepEqual(plan.rows.map(row => [row.exact, row.keeper.id, row.copies.map(file => file.id)]), [
    [true, 'artist-original', ['shaft-exact', 'danbooru-exact']],
    [false, 'artist-visual', ['danbooru-visual', 'shaft-visual']],
  ]);
  assert.match(plan.rows[1].reason, /origem direta do artista/);
  assert.equal(plan.rows[1].copies[1].path, 'Illusts/Shaft/Illusts/Artist (123)');
});

test('ignores the inner Shaft/Illusts folder as a root and compares available collections', async () => {
  const list = async ({ search, folder }) => {
    if (search) return { files: [root, legacy] };
    if (folder === root.id) return { files: [shaft, portfolio] };
    if (folder === shaft.id) return { files: [legacy] };
    if (folder === legacy.id) return { files: [image('copy', legacy.id, { md5 })] };
    if (folder === portfolio.id) return { files: [image('direct', portfolio.id, { md5 })] };
    return { files: [] };
  };
  const plan = await scanIllustrationDuplicates({ list }, { ...callbacks, fingerprint: async () => patternedImage() });
  assert.deepEqual(plan.missing, ['Danbooru']);
  assert.equal(plan.rows[0].keeper.id, 'direct');
  await assert.rejects(scanIllustrationDuplicates({
    list: async query => query.folder === root.id ? { files: [portfolio, { ...portfolio, id: 'another' }] } : list(query),
  }, callbacks), /mais de uma pasta Portfolio/);
});

test('finds cross-source copies inside a Pixiv ZIP imported into Danbooru', async () => {
  const pixiv = folder('pixiv-archive', 'Pixiv', danbooru.id);
  const artist = folder('teine', 'ていね (120812414)', pixiv.id);
  const list = async ({ search, folder }) => {
    if (search) return { files: [root] };
    if (folder === root.id) return { files: [danbooru] };
    if (folder === danbooru.id) return { files: [pixiv, image('booru-copy', danbooru.id, { md5 })] };
    if (folder === pixiv.id) return { files: [artist] };
    return { files: [image('pixiv-original', artist.id, { md5, name: 'danbooru-12732210 153057446_p0.jpg' })] };
  };
  const plan = await scanIllustrationDuplicates({ list }, { ...callbacks, fingerprint: async () => patternedImage() });
  assert.equal(plan.rows[0].keeper.source, 'Pixiv');
  assert.equal(plan.rows[0].copies[0].source, 'Danbooru');
});

test('rejects an incomplete listing before producing a cleanup plan', async () => {
  await assert.rejects(scanIllustrationDuplicates({
    list: async ({ search, folder }) => search ? { files: [root] } : folder === root.id
      ? { files: [shaft, danbooru] } : { files: [], next: 'same-page' },
  }, callbacks), /listagem do Drive ficou incompleta/);
});

test('keeps the retained version returned by Drive for each subsequent copy in the group', async () => {
  const keeper = image('keep', portfolio.id);
  const copies = [image('first', danbooru.id), image('second', shaft.id)];
  const receipts = [];
  const requests = [];
  const client = {
    async trashDuplicate(file, retained, rootId) {
      requests.push([file.id, retained.version, rootId]);
      return { file: { ...file, trashed: true }, keeper: { ...retained, version: String(requests.length + 1) } };
    },
  };
  await trashIllustrationDuplicates(client, root.id, [{ keeper, copies }], { ...callbacks, onResult: result => receipts.push(result) });
  assert.deepEqual(requests, [['first', '1', 'illusts'], ['second', '2', 'illusts']]);
  assert.equal(receipts.length, 2);
  assert.ok(receipts.every(result => result.file.trashed));
});

test('rechecks the original scope before each copy and keeps the completed receipt', async () => {
  const keeper = image('keeper', portfolio.id);
  const copies = [image('first', shaft.id), image('second', danbooru.id)];
  const requests = [];
  const receipts = [];
  const client = {
    async trashDuplicate(copy, retained) {
      requests.push(copy.id);
      return { file: { ...copy, trashed: true }, keeper: { ...retained, version: '2' } };
    },
  };
  await assert.rejects(trashIllustrationDuplicates(client, root.id, [{ keeper, copies }], {
    ...callbacks,
    verifyScope() { if (receipts.length) throw new Error('Synthetic scope changed'); },
    onResult(receipt) { receipts.push(receipt); },
  }), /Synthetic scope changed/);
  assert.deepEqual(requests, ['first']);
  assert.deepEqual(receipts.map(receipt => receipt.file.id), ['first']);
});

test('records a failure on a cancelled in-flight write and does not submit later copies', async () => {
  const keeper = image('keeper', portfolio.id);
  const copies = [image('first', shaft.id), image('second', danbooru.id)];
  const controller = new AbortController();
  const requests = [];
  const receipts = [];
  const failure = Object.assign(new Error('Synthetic Drive refusal'), { status: 403 });
  const client = {
    async trashDuplicate(copy) {
      requests.push(copy.id);
      controller.abort();
      throw failure;
    },
  };
  await assert.rejects(trashIllustrationDuplicates(client, root.id, [{ keeper, copies }], {
    ...callbacks, signal: controller.signal, onResult(receipt) { receipts.push(receipt); },
  }), { name: 'AbortError' });
  assert.deepEqual(requests, ['first']);
  assert.deepEqual(receipts, [{ file: copies[0], error: failure }]);
});

const pair = (shaftFields = {}, danbooruFields = {}) => {
  const list = ({ search, folder }) => search ? { files: [root] }
    : folder === root.id ? { files: [shaft, danbooru] }
      : folder === shaft.id ? { files: [folder_('pixiv-art', 'Illusts', shaft.id)] }
        : folder === 'pixiv-art' ? { files: [image('from-pixiv', 'pixiv-art', shaftFields)] }
          : { files: [image('from-danbooru', danbooru.id, danbooruFields)] };
  return { account: 'account-1', image: async id => id,
    list: async query => ({ ...list(query), account: 'account-1' }) };
};

test('prefers the Pixiv copy of equal quality even over a starred Danbooru one', async () => {
  const plan = await scanIllustrationDuplicates(pair({}, { starred: true }), {
    ...callbacks, fingerprint: async () => patternedImage(),
  });
  assert.equal(plan.rows[0].keeper.id, 'from-pixiv');
  assert.match(plan.rows[0].reason, /preferência ao Pixiv/);
});

test('reuses saved samples and reads nothing on the next review', async () => {
  const saved = new Map();
  const cache = {
    read: async (account, files) => new Map(files.filter(file => saved.has(account + file.id))
      .map(file => [file.id, saved.get(account + file.id)])),
    write: async (account, file, sample) => { saved.set(account + file.id, sample); },
  };
  const options = { ...callbacks, cache, fingerprint: async () => patternedImage() };
  await scanIllustrationDuplicates(pair(), options);
  const client = { ...pair(), image: () => assert.fail('the image was downloaded again') };
  assert.equal((await scanIllustrationDuplicates(client, options)).rows.length, 1);
});

test('waits for the network to return and retries a busy Drive', async () => {
  const client = pair();
  const failures = [0, 429];
  let offline = false;
  let restored = 0;
  client.image = async id => {
    const status = failures.shift();
    if (status === undefined) return id;
    if (status === 0) offline = true;
    throw Object.assign(new Error('unavailable'), { status });
  };
  const plan = await scanIllustrationDuplicates(client, {
    ...callbacks, delays: [0], fingerprint: async () => patternedImage(),
    network: { offline: () => offline, restored: async () => { restored++; offline = false; } },
  });
  assert.equal(restored, 1);
  assert.equal(plan.skipped, 0);
  assert.equal(plan.rows.length, 1);
});

test('an expired session stops the review', async () => {
  const client = pair();
  client.image = async () => { throw Object.assign(new Error('expired'), { status: 401 }); };
  await assert.rejects(scanIllustrationDuplicates(client, callbacks), /expired/);
});
