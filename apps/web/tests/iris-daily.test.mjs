import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { synchronize } from '../scripts/iris-daily.mjs';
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
  entries.set('older-work', { id: 'older-work', name: '001-Gordia [41].png', parents: ['booru-artist'],
    mimeType: 'image/png', version: '1', description: 'https://danbooru.donmai.us/posts/41',
    properties: { irisArchive: 'older-work' } });
  const uploads = [];
  let dropUpdate = true;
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
    if (options.method === 'PATCH') {
      const patch = JSON.parse(options.body);
      Object.assign(file, patch);
      if (dropUpdate) {
        dropUpdate = false;
        return new Response(null, { status: 503 });
      }
    }
    return file ? Response.json(file) : new Response(null, { status: 404 });
  });
  const state = new Map();
  const drive = hyperion({ SHAFT_ROOT: 'shaft' }, state);
  const artist = { id: '42', name: 'Example' };
  const send = (platform, mime) => drive.archive('old-artist', {
    platform, name: 'work', artistTag: 'example_tag', artists: [artist],
    page: platform === 'danbooru' ? 'https://danbooru.donmai.us/posts/42' : 'https://www.pixiv.net/artworks/70',
  }, new Response(platform + mime, { headers: { 'Content-Type': mime } }));
  await send('danbooru', 'image/png');
  await send('pixiv', 'image/png');
  await send('pixiv', 'image/gif');
  assert.deepEqual(uploads, ['booru-artist', 'still-artist', 'motion-artist']);
  await assert.rejects(drive.orderArtist('old-artist'), /HTTP 503/);
  const resumed = hyperion({ SHAFT_ROOT: 'shaft' }, state);
  await resumed.orderArtist('old-artist');
  assert.equal(entries.get('older-work').name, '002-Gordia [41].png');
  assert.equal(entries.get('reserved-1').name, '001-work.png');
  assert.equal(entries.get('reserved-2').name, '001-work.png');
  assert.equal(entries.get('reserved-3').name, '001-work.gif');
  assert.deepEqual(state.get('order:old-artist'), {});
  assert.equal(uploads.length, 3);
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
