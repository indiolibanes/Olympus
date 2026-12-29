import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mobileDrive } from '../src/rhea/mobile-drive.mjs';
import { folderType } from '../src/rhea/drive-files.mjs';
import { illustrationChanges, illustrationIdentity } from '../src/rhea/iris/illustration-metadata.mjs';
import { illustrationReviewSource, illustrationReviewTokens } from '../src/rhea/iris/server.mjs';

const checksum = 'd'.repeat(32);
const pixiv = { id: '123456', title: 'Noite / Luz', artist: 'Artista fictício', tags: ['lua'], pages: 3, published: '2026-01-01' };
const workLink = 'https://www.pixiv.net/artworks/' + pixiv.id;
const booru = { id: '789', title: 'Personagem (Obra)', artist: 'ilustrador de teste', tags: ['sky'], rating: 'Livre' };
const postLink = 'https://danbooru.donmai.us/posts/' + booru.id;

test('Pixiv proposals keep extensions, page indices, existing notes and source links', () => {
  const file = { name: 'illust_123456_p2_20260101_070000.PNG', mimeType: 'image/png', description: 'Notas próprias\n' + postLink };
  const identity = illustrationIdentity(file, 'Shaft/Illusts', 'Artista (52)');
  assert.deepEqual(identity, { platform: 'pixiv', id: pixiv.id, page: 2, ambiguousPage: false });
  const proposed = illustrationChanges(file, identity, pixiv);
  assert.equal(proposed.name, 'Noite _ Luz 123456_p2.PNG');
  assert.ok(proposed.description.startsWith(file.description + '\n\n'));
  assert.match(proposed.description, /Artista: Artista fictício/);
  const refreshed = { ...file, name: proposed.name, description: proposed.description };
  assert.deepEqual(illustrationChanges(refreshed, illustrationIdentity(refreshed, 'Shaft/Illusts', 'Artista (52)'), pixiv), proposed);
  const corrected = illustrationChanges(refreshed, identity, { ...pixiv, title: 'Correção' });
  assert.match(corrected.description, /Título: Correção/);
  assert.equal(corrected.description.match(/\[\[Metadados da Íris\]\]/g).length, 1);
});

test('Pixiv avoids a guessed page and keeps animation identity and artist order', () => {
  const motion = { name: '007-123456_ugoira1920x1080.mp4', id: 'animation-id', mimeType: 'video/mp4',
    appProperties: { irisArchive: 'animation-id', irisRank: '007' } };
  const artwork = { name: 'capture.jpg', description: workLink };
  const identity = illustrationIdentity(artwork, 'Shaft/Illusts', 'Artista (52)');
  const pending = illustrationChanges(artwork, identity, pixiv);
  assert.equal(pending.name, artwork.name);
  assert.match(pending.namePending, /página do Pixiv/);
  assert.equal(illustrationChanges(artwork, identity, { ...pixiv, pages: 1 }).name, 'Noite _ Luz 123456_p0.jpg');
  assert.equal(illustrationChanges(motion, illustrationIdentity(motion, 'Shaft/Ugoira', 'Artista (52)'),
    { ...pixiv, ugoira: true, pages: 1 }).name, '007-Noite _ Luz 123456_ugoira.mp4');
  const ambiguous = illustrationIdentity({ name: '999999_p0.png', description: workLink }, 'Shaft/Illusts', 'Artista (52)');
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(illustrationIdentity({ name: 'Folder title 123456.jpg' }, 'Shaft/Illusts', 'Artista (52)').expectedArtist, '52');
});

test('Danbooru refreshes an established post or resolves a legacy checksum without touching other descriptions', () => {
  const legacy = { name: checksum + '.jpg', md5Checksum: checksum, description: 'Anotação' };
  assert.deepEqual(illustrationIdentity(legacy, 'Danbooru', 'Artista'), { platform: 'danbooru', checksum });
  assert.deepEqual(illustrationIdentity(legacy, 'Shaft', 'Shaft'), { platform: 'danbooru', checksum });
  const ranked = { name: '004-Nome antigo [789].jpg', description: workLink };
  const identified = illustrationIdentity(ranked, 'Danbooru', 'Artista');
  assert.deepEqual(identified, { platform: 'danbooru', id: '789' });
  assert.equal(illustrationChanges(ranked, identified, booru).name, '004-Personagem (Obra) [789].jpg');
  assert.equal(illustrationChanges({ ...ranked, description: '[[Metadados da Íris]]' }, identified, booru), null);
});

test('provider reads use confirmed IDs or an exact checksum and return metadata only', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async href => {
    const url = new URL(href);
    requests.push(url);
    if (url.hostname === 'www.pixiv.net') return Response.json({ error: false, body: {
      id: pixiv.id, title: pixiv.title, userId: '52', userName: pixiv.artist, pageCount: 3, createDate: pixiv.published,
      tags: { tags: [{ tag: '月', translation: { en: 'moon' } }] },
    } });
    return Response.json([{ id: 456, md5: 'e'.repeat(32) },
      { id: Number(booru.id), md5: checksum, rating: 'g', tag_string_character: 'hero', tag_string_artist: 'artist_test',
        pixiv_id: pixiv.id, source: 'https://i.pximg.net/img-original/img/2026/01/01/00/00/00/123456_p2.png' }]);
  });
  const context = { sub: 'test-sub' };
  assert.deepEqual((await illustrationReviewSource({ platform: 'pixiv', id: pixiv.id }, context)).tags, ['moon']);
  const found = await illustrationReviewSource({ platform: 'danbooru', checksum }, context);
  assert.equal(found.id, booru.id);
  assert.equal(found.artist, 'artist test');
  assert.equal(found.rating, 'Livre');
  assert.deepEqual(found.pixiv, { platform: 'pixiv', id: pixiv.id, page: 2,
    original: 'https://i.pximg.net/img-original/img/2026/01/01/00/00/00/123456_p2.png' });
  assert.equal(requests[1].searchParams.get('tags'), 'md5:' + checksum);
  assert.equal(Object.hasOwn(found, 'file'), false);
  assert.equal(await illustrationReviewSource({ platform: 'pixiv', id: pixiv.id, expectedArtist: '88' }, context), null);
});

test('Drive only updates the previewed revision and refuses cross-session tokens or new name collisions', async () => {
  const folder = (id, name, parent) => ({ id, name, mimeType: folderType, parents: parent ? [parent] : [] });
  const root = folder('paint-root', 'Illusts');
  const branch = folder('paint-danbooru', 'Danbooru', root.id);
  const artist = folder('paint-artist', 'Artist', branch.id);
  const writes = [];
  let original = { id: 'paint-file', name: 'Danbooru 789.jpg', description: 'Notas\n' + postLink,
    mimeType: 'image/jpeg', version: '3', parents: [artist.id], capabilities: { canEdit: true, canRename: true } };
  let collision = false;
  const drive = mobileDrive('fixture-token', async (url, opt) => {
    if (opt.method === 'PATCH') {
      const patch = JSON.parse(opt.body);
      writes.push(patch);
      original = { ...original, ...patch, version: '4' };
      return Response.json(original);
    }
    const path = new URL(url);
    if (path.searchParams.has('q')) return Response.json({ files: collision ? [{ id: 'other-file' }] : [] });
    const file = [root, branch, artist, original].find(entry => path.pathname.endsWith('/' + entry.id));
    assert.ok(file);
    return Response.json(file);
  });
  const input = { root: root.id, folder: artist.id, fileId: original.id, version: original.version };
  const tokens = await illustrationReviewTokens('x'.repeat(43), 'fixture-session');
  const options = { ...tokens, lookup: async identity => {
    assert.equal(identity.id, booru.id);
    return booru;
  }, beforeWrite: async () => {} };
  const preview = await drive.reviewIllustration({ ...input, mode: 'preview' }, options);
  assert.equal(preview.state, 'ready');
  assert.equal(writes.length, 0);
  const review = { ...input, mode: 'apply', token: preview.token };
  const other = await illustrationReviewTokens('x'.repeat(43), 'other-fixture-session');
  await assert.rejects(drive.reviewIllustration(review, { ...options, ...other }), { status: 400 });
  await assert.rejects(drive.reviewIllustration({ ...review, folder: branch.id }, options), { status: 409 });
  collision = true;
  await assert.rejects(drive.reviewIllustration(review, options), { status: 409 });
  assert.equal(writes.length, 0);
  collision = false;
  const result = await drive.reviewIllustration(review, options);
  assert.equal(result.file.name, 'Personagem (Obra) [789].jpg');
  assert.match(writes[0].description, /^Notas\n/);
  await assert.rejects(drive.reviewIllustration(review, options), { status: 409 });
  const next = await drive.reviewIllustration({ ...input, version: '4', mode: 'preview' }, options);
  assert.equal(next.state, 'current');
  assert.equal(writes.length, 1);
});


test('Shaft uses exact content for a loose file and resolves a lost Pixiv page without moving it', async () => {
  const root = { id: 'shaft-root', name: 'Illusts', mimeType: folderType };
  const folder = { id: 'shaft-main', name: 'Shaft', mimeType: folderType, parents: [root.id] };
  const original = { id: 'loose-image', name: 'download.jpg', version: '3', mimeType: 'image/jpeg',
    parents: [folder.id], md5Checksum: checksum, capabilities: { canEdit: true, canRename: true } };
  const writes = [];
  const drive = mobileDrive('fixture-token', async (url, options) => {
    const uri = new URL(url);
    if (options.method === 'PATCH') {
      const patch = JSON.parse(options.body);
      writes.push(patch);
      return Response.json({ ...original, ...patch, version: '4' });
    }
    if (uri.searchParams.has('q')) return Response.json({ files: [] });
    const entry = [root, folder, original].find(item => uri.pathname.endsWith('/' + item.id));
    assert.ok(entry, uri.pathname);
    return Response.json(entry);
  });
  const references = [];
  let pixivAvailable = true;
  const options = {
    ...await illustrationReviewTokens('x'.repeat(43), 'shaft-fixture'),
    async lookup(identity) {
      references.push(identity);
      if (identity.platform === 'pixiv' && !pixivAvailable) throw Object.assign(new Error('Pixiv unavailable'), { status: 403 });
      return identity.platform === 'pixiv' ? pixiv : { ...booru, pixiv: { platform: 'pixiv', id: pixiv.id, page: 2 } };
    },
    beforeWrite: async () => {},
  };
  const input = { root: root.id, folder: folder.id, fileId: original.id, version: original.version };
  const preview = await drive.reviewIllustration({ ...input, mode: 'preview' }, options);
  assert.deepEqual(references, [{ platform: 'danbooru', checksum }, { platform: 'pixiv', id: pixiv.id, page: 2 }]);
  assert.equal(preview.newName, 'Noite _ Luz 123456_p2.jpg');
  assert.equal(preview.details.source, workLink);
  assert.equal(writes.length, 0);
  await drive.reviewIllustration({ ...input, mode: 'apply', token: preview.token }, options);
  assert.deepEqual(Object.keys(writes[0]).sort(), ['description', 'name']);
  pixivAvailable = false;
  const fallback = await drive.reviewIllustration({ ...input, mode: 'preview' }, options);
  assert.equal(fallback.details.source, postLink);
  assert.match(fallback.note, /cópia idêntica no Danbooru/);
  await drive.reviewIllustration({ ...input, mode: 'apply', token: fallback.token }, options);
  assert.ok(writes[1].description.includes(workLink), 'retains Pixiv provenance for the next scan');
});

test('the phone answers for Pixiv, so the server never asks it', async t => {
  const hosts = [];
  t.mock.method(globalThis, 'fetch', async href => { hosts.push(new URL(href).hostname); return Response.json([]); });
  const identity = { platform: 'pixiv', id: pixiv.id };
  const context = { sub: 'test-sub', phone: true };
  await assert.rejects(illustrationReviewSource(identity, context), error => error.needsPixiv === pixiv.id);
  const answers = [{ id: pixiv.id, error: false, body: {
    id: pixiv.id, title: pixiv.title, userId: '52', userName: pixiv.artist, pageCount: 1,
    tags: { tags: [{ tag: '月', translation: { en: 'moon' } }] },
  } }];
  assert.deepEqual((await illustrationReviewSource(identity, { ...context, answers })).tags, ['moon']);
  assert.equal(await illustrationReviewSource(identity, { ...context, answers: [{ id: pixiv.id, error: true }] }), null);
  assert.deepEqual(hosts, []);
});
