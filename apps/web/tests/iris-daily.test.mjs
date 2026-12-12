import test from 'node:test';
import assert from 'node:assert/strict';
import { synchronize, hyperion } from '../scripts/iris-daily.mjs';

const artist = { tag: 'example', folder: 'target', pixiv: '123' };
const original = { name: '44_p0.jpg', pixiv: { work: '44' }, historyKey: 'p0',
  artists: [{ id: '123' }], token: 'original', postedAt: 150 };
const post = { artists: [{ name: 'example' }], postedAt: 160, historyKey: 'd1',
  token: 'copy', source: 'https://www.pixiv.net/artworks/44' };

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
  const save = async folder => { events.push(['save', folder]); return 'driveId'; };
  await synchronize(artist, state, api, save, 100);
  assert.equal(state.size, 1);
  await assert.rejects(synchronize(artist, state, api, save, 200), /offline/);
  fail = false;
  await synchronize(artist, state, api, save, 300);
  assert.deepEqual(events, [['file','original'], ['save','target'], ['favorite','copy'], ['favorite','copy']]);
  assert.equal(state.get('saved:target:d1'), 'driveId');
});

test('ambiguous page and Drive failures never trigger a favorite', async () => {
  const state = new Map();
  const api = async ({ mode, url }) => {
    assert.notEqual(mode, 'favorite');
    if (mode === 'scan') return { items: url.includes('pixiv') ?
      [original, { ...original, name: '44_p1.jpg', historyKey: 'p1' }] : [post] };
  };
  await synchronize(artist, state, api, null, 100);
  await assert.rejects(synchronize(artist, state, api, async () => { throw new Error('drive'); }, 200), /drive/);
  await assert.rejects(synchronize(artist, state, api, async () => 'id', 200), /Ambiguous/);
  assert.equal(state.has('saved:target:d1'), false);
});

test('Hyperion refuses folders outside Shaft before upload', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('oauth2')) return Response.json({ access_token: 'fixture' });
    assert.ok(!url.includes('upload'));
    return Response.json({ id: 'root', name: 'Shaft', parents: ['other'], mimeType: 'application/vnd.google-apps.folder' });
  });
  const save = hyperion({ SHAFT_ROOT: 'root' }, new Map());
  await assert.rejects(save('target', original, new Response('bytes')), /Invalid destination/);
});
