import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicationFilename, archiveFilename, archiveFolders, uniqueArchivePath } from '../src/rhea/iris/archive.mjs';
import { irisArchiveProperties, irisReceiptName } from '../src/rhea/iris/artist-order.mjs';
import { contentMetadata, visibleContent } from '../src/rhea/iris/content.mjs';
import { mergeHistory } from '../src/rhea/iris/history.mjs';
import { structuredEvidence } from '../src/rhea/iris/strategies.mjs';

test('the host receipt contract recognizes ranked Iris originals with a matching archive marker', () => {
  const id = 'fixture-file';
  const properties = { ...irisArchiveProperties(id), irisRank: '003' };
  assert.deepEqual(properties, { irisArchive: id, irisRank: '003' });
  assert.equal(irisReceiptName({ name: 'original.jpg' }, 'original.jpg'), true);

  const ranked = { id, properties, name: '003-Character [42].jpg',
    description: 'https://danbooru.donmai.us/posts/42' };
  assert.equal(irisReceiptName(ranked, '001-Character [42].jpg'), true);
  assert.equal(irisReceiptName({ ...ranked, properties: { ...properties, irisArchive: 'other' } }, '001-Character [42].jpg'), false);
  assert.equal(irisReceiptName({ ...ranked, description: ranked.description + ' https://danbooru.donmai.us/posts/43' }, '001-Character [42].jpg'), false);
  assert.equal(irisReceiptName({ ...ranked, name: '003-42_p0.jpg',
    description: 'https://www.pixiv.net/en/artworks/42' }, '42_p0.jpg'), true);
});

test('archive folders keep artist attribution across classifications without using character names as paths', () => {
  const folder = archiveFolders();
  const artists = [{ name: '夜明け', id: '124' }];
  const item = { platform: 'pixiv', name: '456_p0.jpg', artists, characters: ['A character'] };
  assert.equal(folder(item), '夜明け (124)');
  assert.equal(folder({ ...item, adult: true }), 'R18/夜明け (124)');
  assert.equal(folder({ ...item, ai: true }), 'AI/夜明け (124)');
  assert.equal(folder({ ...item, adult: true, ai: true }), 'R18/AI/夜明け (124)');
  assert.equal(folder({ ...item, ai: true, sourceDeleted: true }), 'Para revisar/AI/夜明け (124)');
  assert.equal(folder({ artists: [{ name: 'Para revisar' }] }), '_Para revisar');
  assert.equal(folder({ artists: [], adult: true }), 'R18/Artista não identificado');
  assert.equal(folder({ artists: [{ name: 'AI' }] }), '_AI');
  assert.equal(folder({ artists: [{ name: 'A/B' }] }), 'A_B');
  assert.equal(folder({ artists: [{ name: 'A\\B' }] }), 'A_B (2)');
  assert.equal(folder({ artists: [{ name: 'colab' }, { name: 'artista' }] }), 'artista & colab');
});

test('archive entries retain original spelling and extensions and put collisions in separate folders', () => {
  const name = 'Aquarela 夜明け e\u0301.JPEG';
  assert.equal(archiveFilename(name, 'image/jpeg'), name);
  assert.equal(archiveFilename('456_p0.png', 'image/png'), '456_p0.png');
  assert.equal(archiveFilename('../arquivo.png', 'image/png'), '_arquivo.png');
  assert.match(archiveFilename('漢'.repeat(200) + '.png', 'image/png'), /\.png$/);
  assert.ok(Buffer.byteLength(archiveFilename('漢'.repeat(200) + '.png', 'image/png')) <= 255);
  const used = new Set();
  const path = 'Artista/' + name;
  assert.equal(uniqueArchivePath(path, used), path);
  assert.equal(uniqueArchivePath(path, used), 'Artista/2/' + name);
  assert.equal(uniqueArchivePath(path, used), 'Artista/3/' + name);
});

test('public portfolio metadata travels with each image and does not treat a title containing AI as a tag', () => {
  const portfolio = { '@graph': [
    { '@type': 'VisualArtwork', creator: { name: 'Rita' }, isFamilyFriendly: false,
      keywords: ['AI-generated'], characters: ['Uma personagem'], image: '/first.jpg' },
    { '@type': 'VisualArtwork', name: 'Conversando sobre AI', creator: { name: 'Lia' }, image: '/second.jpg' },
    { '@type': 'ImageObject', creator: { name: 'Lia' }, digitalSourceType: 'https://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia', contentUrl: '/third.jpg' },
  ] };
  const { images } = structuredEvidence(JSON.stringify(portfolio));
  assert.deepEqual(images.map(({ value, adult, ai, credit }) => [value, adult, ai, credit]).sort(), [
    ['/first.jpg', true, true, 'Rita'], ['/second.jpg', null, null, 'Lia'], ['/third.jpg', null, true, 'Lia'],
  ]);
  assert.deepEqual(images.find(item => item.value === '/first.jpg').characters, ['Uma personagem']);
  assert.deepEqual(images.filter(item => visibleContent(item, { hideAdult: true, hideAi: true })).map(item => item.value), ['/second.jpg']);
  assert.equal(contentMetadata({ rating: 'general', tags: ['R-18'] }).adult, true);
  assert.equal(contentMetadata({ rating: 'general' }).ai, null);
});

test('favoriting alone never records a download and older updates preserve the latest launch', () => {
  const favorite = mergeHistory({}, { favoritedAt: 10 });
  assert.deepEqual(favorite, { favoritedAt: 10, sourceAt: null, downloadAt: null });
  const downloaded = mergeHistory(favorite, { sourceAt: 12, downloadAt: 30 });
  assert.deepEqual(mergeHistory(downloaded, { favoritedAt: 14, downloadAt: 25 }), downloaded);
});

test('only Danbooru storage hashes use the publication fallback', () => {
  const item = { platform: 'danbooru', page: 'https://danbooru.donmai.us/posts/42', title: 'Character' };
  const name = 'a'.repeat(32) + '.jpg';
  assert.equal(publicationFilename(name, 'image/jpeg', item), 'Character [42].jpg');
  assert.equal(publicationFilename(name, null, { ...item, title: null }), 'Danbooru 42.jpg');
  assert.equal(publicationFilename(name, null, { ...item, title: 'A/B' }), 'A_B [42].jpg');
  assert.equal(publicationFilename(name, null, { ...item, title: '夜'.repeat(200) }).endsWith(' [42].jpg'), true);
  assert.equal(publicationFilename('Original.jpg', 'image/jpeg', item), 'Original.jpg');
  assert.equal(publicationFilename(name, 'image/jpeg', { ...item, platform: 'pixiv' }), name);
  assert.equal(publicationFilename(name, 'image/jpeg', { ...item, page: '' }), name);
});

test('generated filenames use the original one-based batch position and the post ID', () => {
  const item = { platform: 'danbooru', page: 'https://danbooru.donmai.us/posts/12345', title: 'Character (Series)' };
  const name = 'a'.repeat(32) + '.jpg';
  for (const [position, prefix] of [[1, '001'], [73, '073'], [151, '151'], [1000, '1000']]) {
    assert.equal(publicationFilename(name, null, item, position), prefix + '-Character (Series) [12345].jpg');
  }
  assert.equal(publicationFilename('Original.jpg', null, item, 73), 'Original.jpg');
});
