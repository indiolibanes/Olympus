import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, wallpaperLink } from '../src/rhea/iris/wallpaper-request.mjs';
import { candidates, characterOrder, identify, rankCharacters, soloCharacter, characterName } from '../src/rhea/iris/wallpapers.mjs';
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

test('only one safe woman per image, ranked by how often she is favorited', () => {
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
  assert.equal(identify(file('1', 'Phrolova.png'), characters, { entry: { tags: [{ tag: 'R-18' }] } }), null);
  assert.equal(identify(file('1', 'Phrolova.png'), characters, { post: post(5, 'phrolova_(wuthering_waves)', 1, 1, { rating: 'e' }) }), null);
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
