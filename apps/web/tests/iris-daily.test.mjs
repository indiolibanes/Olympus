import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run, synchronize } from '../scripts/iris-daily.mjs';
import { digest, hyperion } from '../scripts/iris-daily/drive.mjs';
import { savedArtistTags } from '../scripts/iris-daily/danbooru.mjs';

const artist = { tag: 'example', folder: 'target', pixiv: '123' };
const original = { name: '44_p0.jpg', pageCount: 1, pixiv: { work: '44' }, historyKey: 'p0',
  artists: [{ id: '123' }], token: 'original', postedAt: 150 };
const post = { artists: [{ name: 'example' }], postedAt: 160, historyKey: 'd1',
  token: 'copy', source: 'https://www.pixiv.net/artworks/44' };
const stored = { id: 'driveId', origin: 'iris', checksum: 'hash' };

function archiveFixture(archive) {
  return { archive, async find(_folder, _item, record) { return record ?? null; } };
}

test('baseline, original preference and recovery after a failed favorite', async () => {
  const state = new Map();
  const events = [];
  let fail = true;
  const api = async ({ mode, url, token }) => {
    if (mode === 'scan') return { items: [url.includes('pixiv') ? original : post] };
    events.push([mode, token]);
    if (mode === 'favorite' && fail) throw new Error('offline');
    return { saved: true };
  };
  const drive = archiveFixture(async folder => { events.push(['save', folder]); return stored; });
  await synchronize(artist, state, api, drive, 100);
  assert.equal(events.length, 0);
  await assert.rejects(synchronize(artist, state, api, drive, 200), /offline/);
  fail = false;
  await synchronize(artist, state, api, drive, 300);
  assert.deepEqual(events, [['file','original'], ['save','target'], ['favorite','copy'], ['favorite','copy']]);
  assert.deepEqual(state.get('saved:target:d1'), stored);
});

test('manual works complete the daily scan without download; mixed days still archive missing works', async () => {
  const state = new Map();
  const account = { tag: artist.tag, folder: artist.folder };
  const manual = { id: 'manualFile', origin: 'manual', checksum: 'manualHash' };
  const missing = { ...post, historyKey: 'd2', postedAt: 260, token: 'new' };
  const api = async ({ mode, token }) => {
    if (mode === 'scan') return { items: [post, missing] };
    assert.equal(token, 'new');
    return { saved: true };
  };
  const drive = {
    async find(_folder, item, previous) { return item === post ? manual : previous; },
    async archive() { return stored; },
  };
  await synchronize(account, state, api, drive, 100);
  const first = await synchronize(account, state, api, drive, 200);
  assert.equal(first.manualOnly, true);
  assert.deepEqual(state.get('saved:target:d1'), manual);
  const later = await synchronize(account, state, api, drive, 300);
  assert.equal(later.manualOnly, false);
  assert.equal(later.daily.iris, 1);
});

test('historical pages resume from the last committed cursor after a failed write', async () => {
  const state = new Map();
  const account = { tag: artist.tag, folder: artist.folder, backfill: true };
  const withoutSource = { ...post, source: null };
  const seen = [];
  let fail = false;
  const api = async ({ mode, before }) => {
    if (mode !== 'scan') return { saved: true };
    seen.push(before);
    return before
      ? { items: [{ ...withoutSource, historyKey: 'older', postedAt: 50 }] }
      : { items: [withoutSource], next: 500 };
  };
  const drive = archiveFixture(async () => {
    if (fail) throw new Error('Drive');
    return stored;
  });
  const limits = { daily: 8, history: 1 };
  assert.equal((await synchronize(account, state, api, drive, 200, limits)).historyPending, true);
  fail = true;
  await assert.rejects(synchronize(account, state, api, drive, 201, limits), /Drive/);
  fail = false;
  assert.equal((await synchronize(account, state, api, drive, 202, limits)).historyPending, false);
  assert.deepEqual(seen, [undefined, undefined, 500, undefined, 500]);
  assert.ok(state.has('saved:target:older'));
});

test('the recursive Drive inventory finds manual files in Illusts and rejects other destinations', async t => {
  const image = Buffer.from('image fixture');
  const md5 = createHash('md5').update(image).digest('hex');
  const folder = (id, name, parents = []) => ({ id, name, parents, mimeType: 'application/vnd.google-apps.folder' });
  const outer = folder('outer', 'Illusts');
  const root = folder('root', 'Shaft', ['outer']);
  const ugoira = folder('ugoira', 'Ugoira', ['root']);
  const illusts = folder('old', 'Illusts', ['root']);
  const target = folder('target', 'Example', ['old']);
  const file = { id: 'manual', name: 'old-image', parents: ['old'], mimeType: 'image/jpeg',
    sha256Checksum: digest(image), md5Checksum: md5, size: String(image.length) };
  const requested = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes('oauth2')) return Response.json({ access_token: 'fixture', expires_in: 3600 });
    assert.ok(!options.method, 'manual matches cannot write to Drive');
    const query = new URL(url).searchParams.get('q');
    if (!query) {
      const id = new URL(url).pathname.split('/').at(-1);
      return Response.json({ outer, root, old: illusts, ugoira, target }[id]);
    }
    requested.push(query);
    if (query.includes("'outer'")) return Response.json({ files: [root] });
    if (query.includes("'root'")) return Response.json({ files: [illusts, ugoira] });
    if (query.includes("'old'")) return Response.json({ files: [target, file] });
    return Response.json({ files: [] });
  });
  const drive = hyperion({ SHAFT_ROOT: 'root' }, new Map());
  const expected = { id: file.id, origin: 'manual', checksum: file.sha256Checksum };
  assert.deepEqual(await drive.find('target', { md5, size: image.length }), expected);
  assert.equal(await drive.find('target', { md5, size: image.length + 1 }), null);
  assert.deepEqual(await drive.archive('target', { name: 'different-name.jpg' },
    new Response(image, { headers: { 'Content-Type': 'image/jpeg' } })), expected);
  assert.equal(await drive.find('old-layout-artist', {}), null);
  assert.equal(requested.length, 5);
});

test('the daily archive separates verified Pixiv originals and motion from Danbooru without writing outside Illusts', async t => {
  const folder = (id, name, parent) => ({ id, name, parents: parent ? [parent] : [],
    mimeType: 'application/vnd.google-apps.folder' });
  const entries = new Map([
    folder('outer', 'Illusts'), folder('shaft', 'Shaft', 'outer'), folder('still', 'Illusts', 'shaft'),
    folder('motion', 'Ugoira', 'shaft'), folder('danbooru', 'Danbooru', 'outer'), folder('old', 'Pixiv', 'outer'),
    folder('still-artist', 'Renamed (42)', 'still'), folder('motion-artist', 'Renamed (42)', 'motion'),
    folder('booru-artist', 'example_tag', 'danbooru'), folder('old-artist', 'Example (42)', 'old'),
  ].map(entry => [entry.id, entry]));
  const uploads = [];
  let generated = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url);
    if (path.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'fixture', expires_in: 3600 });
    if (path.pathname.endsWith('/generateIds')) return Response.json({ ids: ['reserved-' + ++generated] });
    if (path.searchParams.has('uploadType')) {
      const [, metadata, bytes] = options.body.toString().split('\r\n\r\n');
      const file = JSON.parse(metadata.split('\r\n')[0]);
      uploads.push(file.parents[0]);
      entries.set(file.id, { ...file, sha256Checksum: digest(Buffer.from(bytes.split('\r\n')[0])) });
      return Response.json({ id: file.id });
    }
    const query = path.searchParams.get('q');
    if (query) return Response.json({ files: [...entries.values()].filter(entry => query.includes("'" + entry.parents[0] + "'")) });
    const file = entries.get(path.pathname.split('/').at(-1));
    return file ? Response.json(file) : new Response(null, { status: 404 });
  });
  const drive = hyperion({ SHAFT_ROOT: 'shaft' }, new Map());
  const artist = { id: '42', name: 'Example' };
  const send = (platform, mime) => drive.archive('old-artist', {
    platform, name: 'work', artistTag: 'example_tag', artists: [artist],
  }, new Response(platform + mime, { headers: { 'Content-Type': mime } }));
  await send('danbooru', 'image/png');
  await send('pixiv', 'image/png');
  await send('pixiv', 'image/gif');
  assert.deepEqual(uploads, ['booru-artist', 'still-artist', 'motion-artist']);
});

test('saved searches require the designated label and a verified artist tag', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(options.headers.Authorization, /^Basic /);
    const path = new URL(url);
    if (path.pathname === '/saved_searches.json') return Response.json([
      { query: 'artist_one', labels: ['shaft'] }, { query: 'artist_two rating:g', labels: ['shaft'] },
      { query: 'character', labels: ['shaft'] }, { query: 'other', labels: ['different'] },
    ]);
    const name = path.searchParams.get('search[name]');
    return Response.json(name === 'artist_one' ? [{ name }] : []);
  });
  const env = { SHAFT_SAVED_SEARCH_LABEL: 'shaft', IRIS_SUB: 'synthetic',
    DANBOORU_READ: JSON.stringify({ sub: 'synthetic', username: 'example', apiKey: 'x'.repeat(24) }) };
  assert.deepEqual(await savedArtistTags(env, async () => {}), ['artist_one']);
});

test('a linked Pixiv work that the filters hide is not archived through its Danbooru repost', async () => {
  const state = new Map();
  const account = { tag: artist.tag, folder: artist.folder };
  const linked = [];
  const api = async ({ mode, url }, options) => {
    assert.equal(mode, 'scan', 'nothing is fetched or favorited');
    if (!url.includes('pixiv')) return { items: [post] };
    linked.push(options.linked);
    return { items: [], filtered: 1 };
  };
  const drive = archiveFixture(async () => assert.fail('the repost was archived'));
  await synchronize(account, state, api, drive, 100);
  const result = await synchronize(account, state, api, drive, 200);
  assert.deepEqual(linked, [true]);
  assert.equal(result.daily.filtered, 1);
  assert.equal(result.daily.iris, 0);
});

const runEnv = folder => ({ SHAFT_DB: join(folder, 'ledger.sqlite'), SHAFT_ROOT: 'shaftRoot', IRIS_SUB: 'owner',
  DANBOORU_FAVORITES: '{"sub":"owner"}', HYPERION_CLIENT_ID: 'a', HYPERION_CLIENT_SECRET: 'b',
  HYPERION_REFRESH_TOKEN: 'c', SHAFT_ARTISTS: JSON.stringify([artist, { ...artist, tag: 'second' }]) });
const quiet = { info() {}, error() {} };

test('each run records whether it succeeded, partly succeeded or failed', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'iris-run-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const env = runEnv(folder);
  const counts = { daily: { manual: 1, iris: 2 }, history: { iris: 1 }, dailyPending: false };
  const lastRun = async () => JSON.parse(await readFile(join(folder, 'last-run.json'), 'utf8'));
  const deps = sync => ({ openDrive: () => ({}), sync, log: quiet });

  assert.equal((await run(env, deps(async () => counts))).status, 'success');
  assert.deepEqual([(await lastRun()).succeeded, (await lastRun()).iris], [2, 6]);

  let calls = 0;
  await run(env, deps(async () => { if (calls++) throw new Error('HTTP 500'); return counts; }));
  assert.equal((await lastRun()).status, 'partial');
  assert.deepEqual((await lastRun()).errors, ['Artist 1: HTTP 500']);

  await run(env, deps(async () => { throw Object.assign(new Error('Iris 429'), { status: 429 }); }));
  assert.deepEqual([(await lastRun()).status, (await lastRun()).skipped], ['failed', 1]);

  await run({ ...env, DANBOORU_FAVORITES: '{"apiKey": private' }, deps(async () => counts));
  assert.deepEqual((await lastRun()).errors, ['Run aborted: Invalid JSON configuration']);
  assert.equal((await readFile(join(folder, 'runs.jsonl'), 'utf8')).trim().split('\n').length, 4);
});
