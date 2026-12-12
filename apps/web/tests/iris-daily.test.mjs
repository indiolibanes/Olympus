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
  const root = folder('root', 'Shaft');
  const target = folder('target', 'Example', ['root']);
  const illusts = folder('old', 'Illusts', ['root']);
  const file = { id: 'manual', name: 'old-image', parents: ['old'], mimeType: 'image/jpeg',
    sha256Checksum: digest(image), md5Checksum: md5, size: String(image.length) };
  const requested = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes('oauth2')) return Response.json({ access_token: 'fixture', expires_in: 3600 });
    assert.ok(!options.method, 'manual matches cannot write to Drive');
    const query = new URL(url).searchParams.get('q');
    if (!query) return Response.json(root);
    requested.push(query);
    if (query.includes("'root'")) return Response.json({ files: [target, illusts] });
    if (query.includes("'old'")) return Response.json({ files: [file] });
    return Response.json({ files: [] });
  });
  const drive = hyperion({ SHAFT_ROOT: 'root' }, new Map());
  const expected = { id: file.id, origin: 'manual', checksum: file.sha256Checksum };
  assert.deepEqual(await drive.find('target', { md5, size: image.length }), expected);
  assert.equal(await drive.find('target', { md5, size: image.length + 1 }), null);
  assert.deepEqual(await drive.archive('target', { name: 'different-name.jpg' },
    new Response(image, { headers: { 'Content-Type': 'image/jpeg' } })), expected);
  await assert.rejects(drive.find('outside', {}), /Invalid destination/);
  assert.equal(requested.length, 3);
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
