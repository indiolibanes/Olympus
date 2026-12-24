import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, wallpaperLink } from '../src/rhea/iris/wallpaper-request.mjs';
import { pickWallpapers, rankCharacters, soloCharacter, characterName } from '../src/rhea/iris/wallpapers.mjs';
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

test('each device gets its own shape, favorites first, never a non-general post', () => {
  const picked = pickWallpapers([post(1, 'a', 1080, 2340)],
    [post(9, 'a', 1080, 2340), post(8, 'a', 2560, 1600), post(20, 'a', 2560, 1600, { rating: 's' })], 'a', 5000);
  assert.deepEqual([picked.phone[0].id, picked.phone[1], picked.tablet[0].id, picked.tablet[1]], [1, true, 8, false]);
});

test('the page lists characters and signs one file per device', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const asked = [];
  globalThis.fetch = async url => {
    asked.push(new URL(url).searchParams.get('tags'));
    return new Response(JSON.stringify([post(5, 'a_(wuthering_waves)', 1080, 2340)]), { headers: { 'Content-Type': 'application/json' } });
  };
  const run = body => irisRequest(new Request('https://olympus.test/api/rhea/iris', { method: 'POST',
    headers: { Origin: 'https://olympus.test', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  { sub: 'owner', secret: 'x'.repeat(40) });
  const list = await (await run({ mode: 'wallpaper-characters', work: 'wuthering_waves' })).json();
  assert.equal(list.characters[0].name, 'A');
  assert.equal(list.personal, false);
  const images = await (await run({ mode: 'wallpaper-images', tag: 'a_(wuthering_waves)' })).json();
  assert.match(images.phone.token, /^[\w-]+\.[\w-]{43}$/);
  assert.equal(images.tablet, null);
  assert.ok(asked.every(tags => tags.includes('rating:g')));
  assert.equal((await run({ mode: 'wallpaper-images', tag: 'user:someone' })).status, 400);
});
