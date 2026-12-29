import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, wallpaperLink } from '../src/rhea/iris/wallpaper-request.mjs';
import { candidates, characterOrder, identify, classification, rankCharacters, soloCharacter, characterName } from '../src/rhea/iris/wallpapers.mjs';
import { irisRequest } from '../src/rhea/iris/server.mjs';

const post = (id, character, width, height, extra = {}) => ({ id, rating: 'g', score: id, file_size: 1000,
  file_url: `https://cdn.donmai.us/original/aa/bb/${id}.jpg`, image_width: width, image_height: height,
  tag_string_general: 'solo 1girl', tag_string: 'solo 1girl', tag_string_character: character, tag_string_artist: 'someone', ...extra });

test('a sentence in Portuguese becomes counts and a series', () => {
  assert.deepEqual(parseRequest('Escolha pra mim 15 imagens, uma de cada personagem, das minhas bonecas favoritas do Wuthering Waves para usar como wallpaper do celular e outras 15 para o tablet'),
    { work: 'wuthering_waves', phone: 15, tablet: 15 });
  assert.deepEqual(parseRequest('8 wallpapers de Genshin para o tablet'), { work: 'genshin_impact', phone: 0, tablet: 8 });
  assert.equal(wallpaperLink('https://example.test', { phone: 99, tablet: 0 }),
    'https://example.test/olympus/iris/wallpapers?obra=wuthering_waves&celular=30&tablet=0');
});

test('only one recognized woman per image, ranked by how often she is favorited', () => {
  assert.equal(soloCharacter(post(1, 'rover_(wuthering_waves) female_rover_(wuthering_waves)', 1, 1)), 'female_rover_(wuthering_waves)');
  assert.equal(soloCharacter(post(1, 'a b', 1, 1)), null);
  assert.equal(soloCharacter(post(1, 'a', 1, 1, { tag_string: 'solo 1girl comic' })), null);
  assert.deepEqual(rankCharacters([post(1, 'b', 1, 1), post(2, 'a', 1, 1), post(3, 'a', 1, 1)]).map(entry => entry.tag), ['a', 'b']);
  assert.equal(characterName('shorekeeper_(wuthering_waves)'), 'Shorekeeper');
});

const characters = [{ tag: 'a_(wuthering_waves)', name: 'Shorekeeper', favorite: true, total: 1 },
  { tag: 'phrolova_(wuthering_waves)', name: 'Phrolova', favorite: false, total: 9 }];
const file = (id, name, width, height) => ({ id, name, folder: 'Shaft', width, height });

test('a Drive file is named by its Danbooru post, or else by exactly one name in its labels', () => {
  assert.equal(identify(file('1', 'Shorekeeper (Wuthering Waves).png'), characters).name, 'Shorekeeper');
  assert.equal(identify(file('1', 'Shorekeeper e Phrolova.png'), characters), null);
  assert.equal(identify(file('1', '1_p0.png'), characters, { entry: { labels: [{ text: 'Phrolova (Wuthering Waves)' }], tags: [] } }).name, 'Phrolova');
  assert.equal(identify(file('1', 'Phrolova.png'), characters, { entry: { tags: [{ tag: 'R-18' }] } }).name, 'Phrolova');
  assert.equal(identify(file('1', 'Phrolova.png'), characters, { post: post(5, 'phrolova_(wuthering_waves)', 1, 1, { rating: 'e' }) }).name, 'Phrolova');
});

test('each device gets its own shape, the Danbooru favorite first, and favorites lead the order', () => {
  const { groups, unnamed } = candidates([
    file('a', 'Phrolova.png', 1080, 2340), file('b', 'Phrolova 2.png', 2560, 1600), file('c', 'Phrolova 3.png', 3840, 2400),
    file('d', 'danbooru-7.jpg', 1080, 2340), file('e', 'sem nome.png', 1080, 2340), file('f', 'Phrolova.png', 800, 800),
  ], characters, { posts: new Map([['7', post(7, 'a_(wuthering_waves)', 1, 1)]]), liked: new Set(['7']) });
  assert.deepEqual(groups.phone.get('Shorekeeper').map(item => [item.id, item.favorite]), [['d', true]]);
  assert.deepEqual(groups.tablet.get('Phrolova').map(item => item.id), ['c', 'b']);
  assert.equal(unnamed, 1);
  assert.deepEqual(characterOrder(characters, groups).map(item => item.name), ['Shorekeeper', 'Phrolova']);
});

test('the server lists characters and describes posts, and refuses anything else as an id', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const asked = [];
  globalThis.fetch = async url => {
    asked.push(new URL(url).searchParams.get('tags'));
    return new Response(JSON.stringify([post(5, 'a_(wuthering_waves)', 1, 1)]), { headers: { 'Content-Type': 'application/json' } });
  };
  const run = body => irisRequest(new Request('https://olympus.test/api/rhea/iris', { method: 'POST',
    headers: { Origin: 'https://olympus.test', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  { sub: 'owner', secret: 'x'.repeat(40) });
  const list = await (await run({ mode: 'wallpaper-characters', work: 'wuthering_waves' })).json();
  assert.equal(list.characters[0].name, 'A');
  assert.equal(list.personal, false);
  const described = await (await run({ mode: 'wallpaper-posts', ids: ['5'] })).json();
  assert.equal(described.posts[0].rating, 'g');
  assert.equal(asked.at(-1), 'id:5');
  assert.equal((await run({ mode: 'wallpaper-posts', ids: ['5 rating:e'] })).status, 400);
});

test('owned sources with adult markers and unknown classifications remain eligible for manual curation', () => {
  const local = new Blob(['synthetic-owned-bytes'], { type: 'image/png' });
  const records = [
    { ...file('1', 'Phrolova.png', 1080, 1920), folder: 'Illusts/R18+/Artist', source: 'drive', account: 'synthetic' },
    { ...file('2', 'Phrolova danbooru-7.jpg', 1080, 1920), source: 'drive', account: 'synthetic' },
    { ...file('3', 'Phrolova.png', 1080, 1920), source: 'local', file: local },
    { ...file('4', '123456_p0.png', 2560, 1600), source: 'local', file: local },
    { ...file('5', 'danbooru-8.jpg', 1080, 1920), source: 'drive', account: 'synthetic' },
  ];
  const pixivMetadata = new Map([['123456', { tags: [{ tag: 'Phrolova' }, { tag: 'R-18' }], rating: 'R18' }]]);
  const posts = new Map([['8', post(8, 'phrolova_(wuthering_waves)', 1, 1, { rating: 'e', file_url: 'https://example.invalid/not-owned.png' })]]);
  const { groups } = candidates(records, characters, { posts, pixivMetadata });
  const phone = groups.phone.get('Phrolova');
  assert.deepEqual(new Map(phone.map(item => [item.id, item.rating])), new Map([['1', 'adult'], ['2', 'unknown'], ['3', 'unknown'], ['5', 'adult']]));
  assert.strictEqual(phone.find(item => item.id === '3').file, local);
  assert.equal(groups.tablet.get('Phrolova')[0].rating, 'adult');
  assert.ok(phone.every(item => !('file_url' in item) && !('preview_file_url' in item)));
  assert.equal(classification(records[0], { pixiv: { rating: 'general' } }), 'adult');
  assert.equal(classification(records[2], { pixiv: { rating: null } }), 'unknown');
});

test('Pixiv metadata endpoint needs no Drive and returns no provider image URLs or bytes', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const asked = [];
  globalThis.fetch = async url => {
    asked.push(String(url));
    return new Response(JSON.stringify({ error: false, body: {
      id: '123456', xRestrict: 1, tags: { tags: [{ tag: 'Phrolova' }, { tag: 'R-18' }] },
      urls: { original: 'https://i.pximg.net/original/not-owned.png' },
    } }), { headers: { 'Content-Type': 'application/json' } });
  };
  const run = body => irisRequest(new Request('https://olympus.test/api/rhea/iris', { method: 'POST',
    headers: { Origin: 'https://olympus.test', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  { sub: 'owner', secret: 'x'.repeat(40) });
  const response = await run({ mode: 'wallpaper-pixiv', id: '123456' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: '123456', tags: [{ tag: 'Phrolova' }, { tag: 'R-18' }], rating: 'R18' });
  assert.deepEqual(asked, ['https://www.pixiv.net/ajax/illust/123456']);
  assert.equal((await run({ mode: 'wallpaper-pixiv', id: 'https://example.invalid/image.png' })).status, 400);
  assert.equal(asked.length, 1);
});

test('a Danbooru checksum is traced to the Pixiv artist, leaving out works Pixiv no longer serves', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const found = 'a'.repeat(32), gone = 'b'.repeat(32);
  globalThis.fetch = async url => {
    const address = new URL(url);
    const tags = address.searchParams.get('tags');
    if (tags) {
      const md5 = tags.slice(4);
      return new Response(JSON.stringify([{ id: md5 === found ? 5 : 6, md5, pixiv_id: md5 === found ? 100 : 200 }]),
        { headers: { 'Content-Type': 'application/json' } });
    }
    const served = address.pathname.endsWith('/100');
    return new Response(JSON.stringify(served ? { error: false, body: { userId: '7', userName: 'Artist' } } : { error: true }),
      { headers: { 'Content-Type': 'application/json' } });
  };
  const run = body => irisRequest(new Request('https://olympus.test/api/rhea/iris', { method: 'POST',
    headers: { Origin: 'https://olympus.test', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  { sub: 'owner', secret: 'x'.repeat(40) });
  const response = await run({ mode: 'pixiv-owners', md5: [found, gone] });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { owners: { [found]: { id: '7', name: 'Artist', post: 5 } } });
  assert.equal((await run({ mode: 'pixiv-owners', md5: ['not-a-checksum'] })).status, 400);
});
