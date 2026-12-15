import assert from 'node:assert/strict';
import { test } from 'node:test';
import { irisRequest } from '../src/rhea/iris/server.mjs';
import { preferredMedia } from '../src/rhea/iris/pixiv-media.mjs';

const secret = 'k'.repeat(40);
const workUrl = 'https://www.pixiv.net/en/artworks/123';
const file = (work, page) => 'https://i.pximg.net/img-original/img/2025/03/01/00/00/00/' + work + '_p' + page + '.jpg';
const urls = (work, page) => ({ original: file(work, page) });
const work = (id, extras = {}) => ({ id, userId: '42', userName: '画家', title: 'Public artwork', xRestrict: 0,
  aiType: 1, pageCount: 1, illustType: 0, urls: urls(id, 0), ...extras });
const response = body => Response.json({ error: false, body });
const call = (data, sub = 'owner', config = {}) => irisRequest(new Request('https://rhea.example/api/rhea/iris', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://rhea.example' },
  body: JSON.stringify(data),
}), { sub, secret, ...config });

test('a configured public Pixiv API registers an artist and reuses the signed listing across bundle pages', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const key = 'fixture-api-key';
  const author = { id: '42', name: 'Artista sintético' };
  const requests = [];
  const bytes = Uint8Array.of(255, 216, 255, 217);
  const hash = 'ab'.repeat(16);
  const originalWithHash = file('107', 0).replace('_p0', '-' + hash + '_p0');
  globalThis.fetch = async (href, init) => {
    const url = new URL(href);
    const headers = new Headers(init.headers);
    requests.push(url.pathname);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'manual');
    if (url.origin === 'https://i.pximg.net') {
      assert.equal(headers.has('x-api-key'), false);
      assert.equal(headers.get('Referer'), 'https://www.pixiv.net/artworks/107');
      assert.equal(url.href, originalWithHash);
      return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });
    }
    assert.equal(url.origin, 'https://api.api.sh');
    assert.equal(headers.get('x-api-key'), key);
    assert.equal(url.searchParams.get('raw'), '0');
    assert.equal(url.searchParams.get('include_nsfw'), 'false');
    const id = url.searchParams.get('id');
    if (url.pathname === '/pixiv/v1/user/works') {
      assert.equal(id, '42');
      assert.equal(url.searchParams.get('fresh'), '1');
      assert.equal(url.searchParams.get('page'), '1');
      return Response.json({ id, works: Array.from({ length: 7 }, (_, i) => ({ id: String(107 - i), user: author })),
        next_page: null });
    }
    assert.equal(url.pathname, '/pixiv/v1/artwork');
    return Response.json({ id, type: 'illust', user: author, title: 'Public artwork', page_count: id === '107' ? 2 : 1,
      ai_generated: id === '106', image_urls: { original: file(id, 0) },
      ...(id === '107' && { pages: [{ original: originalWithHash }, { original: file(id, 1) }] }) });
  };
  const options = { pixivApiShKey: key };
  const scan = data => call({ mode: 'scan', url: 'https://www.pixiv.net/users/42', followPreview: true,
    hideAi: true, ...data }, 'owner', options);
  const registration = await (await scan({ followOnly: true })).json();
  assert.deepEqual(registration.follow, { url: 'https://www.pixiv.net/users/42', tag: author.name, latestId: '107' });
  assert.deepEqual(registration.items, []);
  assert.deepEqual(requests, ['/pixiv/v1/user/works']);

  const first = await (await scan()).json();
  assert.equal(first.items.length, 5);
  assert.notEqual(first.items[0].historyKey, first.items[1].historyKey);
  assert.ok(first.next);
  assert.equal((await call({ mode: 'scan', url: registration.follow.url, followPreview: true,
    hideAi: true, before: first.next }, 'different-owner', options)).status, 403);
  const second = await (await scan({ before: first.next })).json();
  assert.deepEqual(second.items.map(item => item.postId), ['102', '101']);
  assert.equal(second.next, null);
  assert.equal(requests.filter(path => path === '/pixiv/v1/user/works').length, 2);

  const direct = await (await call({ mode: 'scan', url: 'https://www.pixiv.net/artworks/107' }, 'owner', options)).json();
  assert.equal(direct.items[0].historyKey, first.items[0].historyKey);
  assert.equal(direct.items[0].name, '107-' + hash + '_p0.jpg');
  const downloaded = await call({ mode: 'file', token: direct.items[0].token }, 'owner', options);
  assert.equal(downloaded.status, 200);
  assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), bytes);
});

test('public Pixiv tag search uses exact tags and reports a credit pause without trying a different route', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls = [];
  globalThis.fetch = async href => {
    const url = new URL(href);
    assert.equal(url.origin, 'https://api.api.sh');
    assert.equal(url.pathname, '/pixiv/v1/search');
    assert.equal(url.searchParams.get('query'), 'fixture tag');
    assert.equal(url.searchParams.get('match'), 'tag_exact');
    assert.equal(url.searchParams.get('type'), 'manga');
    assert.equal(url.searchParams.get('order'), 'newest');
    calls.push(String(url));
    return calls.length === 1 ? Response.json({ artworks: [{ id: '245' }], next_page: null })
      : Response.json({ success: false }, { status: 402 });
  };
  const input = { mode: 'scan', url: 'https://www.pixiv.net/tags/fixture%20tag/manga', followPreview: true, followOnly: true };
  const config = { pixivApiShKey: 'fixture-api-key' };
  assert.equal((await (await call(input, 'owner', config)).json()).follow.latestId, '245');
  const limited = await call(input, 'owner', config);
  assert.equal(limited.status, 503);
  assert.equal((await limited.json()).code, 'pixiv_provider_unavailable');
  assert.equal(calls.length, 2);
});

test('Pixiv reads adult and AI flags before fetching original pages and binds originals to the work and account', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (href, init) => {
    const url = new URL(href);
    calls.push(url.pathname);
    const headers = new Headers(init.headers);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'manual');
    assert.equal(headers.get('Referer'), 'https://www.pixiv.net/artworks/123');
    if (url.pathname === '/ajax/illust/123') return response(work('123', { xRestrict: 2, aiType: 2, pageCount: 3 }));
    if (url.pathname === '/ajax/illust/123/pages') return response([
      { urls: urls('123', 0) }, { urls: urls('123', 1) }, { urls: urls('124', 2) },
    ]);
    assert.equal(url.href, file('123', 0));
    const bytes = Uint8Array.from([255, 216, 255, 0, 0, 0, 0]);
    return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });
  };
  try {
    const hidden = await (await call({ mode: 'scan', url: workUrl, hideAdult: false, hideAi: true })).json();
    assert.deepEqual(hidden.items, []);
    assert.equal(hidden.filtered, 3);
    assert.deepEqual(calls, ['/ajax/illust/123']);
    assert.deepEqual((await (await call({ mode: 'scan', url: workUrl })).json()).items, []);
    const listed = await (await call({ mode: 'scan', url: workUrl, hideAdult: false })).json();
    assert.equal(listed.items.length, 2);
    assert.equal(listed.skipped, 1);
    assert.equal(listed.items[0].adult, true);
    assert.equal(listed.items[0].ai, true);
    assert.deepEqual(listed.items[0].artists, [{ name: '画家', id: '42' }]);
    const token = listed.items[0].token;
    assert.equal((await call({ mode: 'file', token }, 'other-user')).status, 403);
    assert.equal((await call({ mode: 'file', token })).status, 200);
    const repeat = await (await call({ mode: 'scan', url: workUrl, hideAdult: false })).json();
    assert.equal(repeat.items[0].historyKey, listed.items[0].historyKey);
    const other = await (await call({ mode: 'scan', url: workUrl, hideAdult: false }, 'other-user')).json();
    assert.notEqual(other.items[0].historyKey, listed.items[0].historyKey);
  } finally { globalThis.fetch = original; }
});

test('Pixiv profile pagination keeps the last unprocessed artwork and rejects a foreign cursor', async () => {
  const original = globalThis.fetch;
  const artworks = ['103', '99', '101', '102', '104', '98'];
  globalThis.fetch = async href => {
    const url = new URL(href);
    if (url.pathname === '/ajax/user/42/profile/all') {
      return response({ illusts: Object.fromEntries(artworks.map(id => [id, null])), manga: { 104: null } });
    }
    const id = url.pathname.split('/').at(-1);
    return response(work(id, { aiType: id === '102' ? 2 : 1 }));
  };
  try {
    const request = { mode: 'scan', url: 'https://www.pixiv.net/users/42/artworks', hideAi: true };
    const first = await (await call(request)).json();
    assert.deepEqual(first.items.map(item => item.name), ['104_p0.jpg', '103_p0.jpg', '101_p0.jpg', '99_p0.jpg']);
    assert.ok(first.next);
    assert.equal((await call({ ...request, before: first.next }, 'other-user')).status, 403);
    assert.equal((await call({ ...request, before: first.next, hideAi: false })).status, 403);
    const second = await (await call({ ...request, before: first.next })).json();
    assert.deepEqual(second.items.map(item => item.name), ['98_p0.jpg']);
    assert.equal(second.next, null);
  } finally { globalThis.fetch = original; }
});

test('resolves the linked Pixiv original for lyc0ris_radiat4 and reports unavailable work for the Danbooru fallback', async () => {
  const originalFetch = globalThis.fetch;
  const workId = '153057446';
  const userId = '120812414';
  const source = 'https://www.pixiv.net/artworks/' + workId;
  const danbooruFile = 'https://cdn.donmai.us/original/ab/cd/example.jpg';
  const child = { id: 12731369, parent_id: 12732210, rating: 'g', tag_string_artist: 'lyc0ris_radiat4',
    tag_string_character: 'shorekeeper_(wuthering_waves)', file_url: danbooruFile,
    source: 'https://x.com/cl4zziq/status/2130731935895093655', image_width: 1486, image_height: 2048 };
  let unavailable = false;
  const calls = [];
  globalThis.fetch = async href => {
    const url = new URL(href);
    calls.push(url.href);
    if (url.pathname === '/posts.json') return Response.json([child]);
    if (url.pathname === '/posts/12732210.json') return Response.json({ ...child, id: 12732210, source });
    if (url.pathname === '/ajax/illust/' + workId) {
      return unavailable ? Response.json({ error: true }) : response(work(workId, {
        userId, userName: 'ていね', width: 2480, height: 3508,
      }));
    }
    assert.ok([danbooruFile, file(workId, 0)].includes(href));
    return new Response(Uint8Array.of(255, 216, 255, 0), { headers: { 'Content-Type': 'image/jpeg' } });
  };
  try {
    const { items: [item] } = await (await call({ mode: 'scan',
      url: 'https://danbooru.donmai.us/posts?tags=lyc0ris_radiat4' })).json();
    const lookup = { mode: 'pixiv-candidates', token: item.token, search: true };
    assert.equal((await call(lookup, 'other-user')).status, 403);
    const result = await (await call(lookup)).json();
    assert.equal(result.proof, 'related_post');
    assert.equal(result.candidates[0].page, source);
    assert.deepEqual(result.candidates[0].artists, [{ id: userId, name: 'ていね' }]);
    assert.deepEqual([result.candidates[0].width, result.candidates[0].height], [2480, 3508]);
    const media = await call({ mode: 'file', token: result.candidates[0].token });
    assert.equal(media.status, 200);
    await media.arrayBuffer();
    assert.equal(calls.at(-1), file(workId, 0));
    unavailable = true;
    assert.equal((await call(lookup)).status, 404);
    const fallback = await call({ mode: 'file', token: item.token });
    assert.equal(fallback.status, 200);
    await fallback.arrayBuffer();
    assert.equal(calls.at(-1), danbooruFile);
  } finally { globalThis.fetch = originalFetch; }
});

test('keeps Danbooru when variants are ambiguous or reverse lookup only looks similar', async () => {
  const item = { platform: 'danbooru', postId: 12731369, width: 1486, height: 2048 };
  const original = { blob: new Blob(['fixture-original']), mime: 'image/png' };
  const candidates = [{ name: '153057446_p0.jpg' }, { name: '153057446_p1.jpg' }];
  const files = new Map(candidates.map((entry, index) =>
    [entry, { blob: new Blob(['different candidate ' + index]), mime: 'image/jpeg' }]));
  const signal = new AbortController().signal;
  const compare = async () => ({ ratio: 1, pixels: new Uint8Array(24 * 24 * 4) });
  let result = await preferredMedia(item, original, {
    resolve: async () => ({ candidates, proof: 'work_link' }),
    download: async entry => files.get(entry), limit: 1000, signal, compare,
  });
  assert.equal(result.reason, 'paginas_ambiguas');
  assert.equal(result.blob, original.blob);
  result = await preferredMedia(item, original, {
    resolve: async () => ({ candidates: candidates.slice(0, 1), proof: 'reverse_search' }),
    download: async entry => files.get(entry), limit: 1000, signal, compare,
  });
  assert.equal(result.reason, 'correspondencia_pixiv_incerta');
  assert.equal(result.blob, original.blob);
  result = await preferredMedia(item, original, {
    resolve: async () => ({ candidates: candidates.slice(0, 1), proof: 'related_post' }),
    download: async entry => files.get(entry), limit: 1000, signal, compare,
  });
  assert.equal(result.proof, 'related_post_comparacao_visual');
  assert.equal(result.item.fromDanbooru, 12731369);
});

test('the server-side Pixiv catalogue can resume below a removed work without exposing its cursor mode', async t => {
  t.mock.method(globalThis, 'fetch', async href => {
    const path = new URL(href).pathname;
    if (path === '/ajax/user/42/profile/all') return response({ illusts: { 104: null, 102: null, 101: null } });
    const id = path.split('/').at(-1);
    return response(work(id, { createDate: '2025-03-01T00:00:00Z' }));
  });
  const url = 'https://www.pixiv.net/users/42';
  const cursor = { work: '103', offset: 2 };
  assert.equal((await call({ mode: 'scan', url, before: cursor })).status, 403);
  const result = await irisRequest(new Request('https://rhea.example/api/rhea/iris', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://rhea.example' },
    body: JSON.stringify({ mode: 'scan', url }),
  }), { sub: 'owner', secret, pixivCatalog: { cursor } });
  assert.equal(result.status, 200);
  assert.deepEqual((await result.json()).items.map(item => item.name), ['102_p0.jpg', '101_p0.jpg']);
});

test('Pixiv validates only the image signature and preserves a large first chunk', async t => {
  const original = new Uint8Array(1_500_000).fill(0xba);
  original.set([0xff, 0xd8, 0xff]);
  let valid = true;
  t.mock.method(globalThis, 'fetch', async href => {
    if (href !== file('123', 0)) return response(work('123'));
    const first = valid ? original : new Uint8Array(original.length);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(first.subarray(0, 2));
        controller.enqueue(first.subarray(2));
        controller.close();
      },
    }), { headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(original.length) } });
  });
  const scan = await (await call({ mode: 'scan', url: workUrl })).json();
  const token = scan.items[0].token;
  const result = await call({ mode: 'file', token, resume: true });
  assert.equal(result.status, 200);
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), original);
  valid = false;
  assert.equal((await call({ mode: 'file', token, resume: true })).status, 415);
});

test('Pixiv bundle follows canonical profiles with bounded public scans and account-bound pagination', async t => {
  const latest = '99999999999999999999';
  const ids = [latest, '108', '107', '106', '105', '104', '103'];
  const fetched = [];
  t.mock.method(globalThis, 'fetch', async href => {
    const { pathname } = new URL(href);
    if (pathname.endsWith('/profile/all')) return response({ illusts: Object.fromEntries(ids.map(id => [id, null])) });
    const id = pathname.split('/').at(-1);
    fetched.push(id);
    return response(work(id, { xRestrict: id === latest ? 1 : 0, aiType: id === '107' ? 2 : 1 }));
  });

  const input = { mode: 'scan', url: 'https://pixiv.net/en/users/42/artworks?utm_source=fixture',
    followPreview: true, hideAdult: true, hideAi: true };
  const first = await (await call(input)).json();
  assert.equal(first.platform, 'pixiv');
  assert.deepEqual(first.follow, { url: 'https://www.pixiv.net/users/42', tag: '画家', latestId: latest });
  assert.deepEqual(first.items.map(item => item.postId), ['108', '106', '105']);
  assert.ok(first.items.every(item => item.historyKey && !item.token && !item.file));
  assert.ok(first.next);
  assert.equal((await call({ ...input, before: first.next }, 'another')).status, 403);
  assert.equal((await call({ ...input, before: first.next, hideAi: false })).status, 403);
  const second = await (await call({ ...input, url: first.follow.url, before: first.next })).json();
  assert.deepEqual(second.items.map(item => item.postId), ['104', '103']);
  fetched.length = 0;
  const updates = await (await call({ ...input, after: '107' })).json();
  assert.deepEqual(fetched, [latest, '108']);
  assert.deepEqual(updates.items.map(item => item.postId), ['108']);
  assert.equal(updates.next, null);
  assert.equal((await call({ ...input, after: 107 })).status, 400);
  assert.equal((await call({ ...input, url: workUrl })).status, 400);
});

test('Pixiv tag follow keeps canonical search links and distinct history keys for pages of one work', async t => {
  t.mock.method(globalThis, 'fetch', async href => {
    const url = new URL(href);
    if (url.pathname.startsWith('/ajax/search/illustrations/')) {
      assert.equal(url.searchParams.get('s_mode'), 's_tag_full');
      assert.equal(url.searchParams.get('word'), 'art tag');
      return response({ illust: { data: [{ id: '123' }], total: 1 } });
    }
    if (url.pathname.endsWith('/pages')) return response([{ urls: urls('123', 0) }, { urls: urls('123', 1) }]);
    return response(work('123', { pageCount: 2 }));
  });

  const followed = await (await call({ mode: 'scan', url: 'https://pixiv.net/ja/tags/art%20tag/illustrations',
    followPreview: true })).json();
  assert.deepEqual(followed.follow, { url: 'https://www.pixiv.net/tags/art%20tag/illustrations', tag: 'art tag',
    latestId: '123' });
  assert.deepEqual(followed.items.map(item => item.postId), ['123', '123']);
  const ordinary = await (await call({ mode: 'scan', url: workUrl })).json();
  assert.deepEqual(followed.items.map(item => item.historyKey), ordinary.items.map(item => item.historyKey));
  assert.equal(new Set(followed.items.map(item => item.historyKey)).size, 2);
});

test('an upstream Pixiv profile refusal is identified without treating it as a challenge', async t => {
  t.mock.method(globalThis, 'fetch', async href => {
    assert.equal(new URL(href).pathname, '/ajax/user/42/profile/all');
    return new Response('Forbidden', { status: 403 });
  });

  const response = await call({ mode: 'scan', url: 'https://www.pixiv.net/users/42', followPreview: true });
  assert.equal(response.status, 403);
  const error = await response.json();
  assert.equal(error.code, 'pixiv_access_refused');
  assert.match(error.error, /Pixiv recusou a consulta do perfil \(HTTP 403\)/);
  assert.doesNotMatch(error.error, /verificação de acesso/);
});

test('a Pixiv bundle cannot save a watermark when the provider refuses all recent works', async t => {
  t.mock.method(globalThis, 'fetch', async href => {
    const url = new URL(href);
    if (url.pathname.endsWith('/profile/all')) return response({ illusts: { 123: null } });
    assert.equal(url.pathname, '/ajax/illust/123');
    return new Response('Forbidden', { status: 403 });
  });

  const result = await call({ mode: 'scan', url: 'https://www.pixiv.net/users/42', followPreview: true });
  assert.equal(result.status, 403);
  assert.equal((await result.json()).code, 'pixiv_access_refused');
});
