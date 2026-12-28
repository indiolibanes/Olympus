import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from 'teleproto';
import { publication, removeRepeatedCovers } from './cover-cleanup.mjs';
import { replaceCover } from './cover-fix.mjs';
import { inputFor, mtprotoResult, operationAllowed } from '../src/rhea/library/mtproto-contract.mjs';
import { captionWithCoverDetails, coverDetails } from '../src/rhea/library/catalog-caption-contract.mjs';

const cover = (title, id) => captionWithCoverDetails(title + ' [1,20 GiB]', coverDetails({ provider: 'mal', id, titles: [title] },
  { extended: true }));
const topic = 3;
const message = (id, media, text = '') => ({ className: 'Message', id, message: text, media,
  replyTo: { replyToTopId: topic, replyToMsgId: topic, forumTopic: true } });
const photo = (id, text) => message(id, { className: 'MessageMediaPhoto', photo: { className: 'Photo', id: BigInt(id) } }, text);
const video = (id, name) => message(id, { className: 'MessageMediaDocument', document: { className: 'Document', id: BigInt(id),
  mimeType: 'video/x-matroska', size: 10n, attributes: [{ className: 'DocumentAttributeFilename', fileName: name }] } });

// A topic that answers history reads and deletions, and nothing else.
function group(messages) {
  const rows = new Map(messages.map(row => [row.id, row]));
  const deleted = [];
  const invoke = async query => {
    if (query.className === 'messages.GetReplies') {
      const older = [...rows.values()].filter(row => !query.offsetId || row.id < query.offsetId).sort((a, b) => b.id - a.id);
      return { className: 'messages.ChannelMessages', count: rows.size, messages: older.slice(0, query.limit) };
    }
    if (query.className === 'channels.DeleteMessages') {
      for (const id of query.id) { deleted.push(id); rows.delete(id); }
      return {};
    }
    if (query.className === 'channels.GetMessages') {
      return { messages: query.id.map(({ id }) => rows.get(id) ?? { className: 'MessageEmpty', id }) };
    }
    throw new Error('unexpected ' + query.className);
  };
  return { deleted, run: ids => removeRepeatedCovers({ invoke, chat: { id: 701n, accessHash: 1n },
    peer: new Api.InputPeerChannel({ channelId: 701n, accessHash: 1n }), topicId: topic, ids }) };
}

const library = () => [photo(10, cover('Aurora', 1)), video(11, 'Aurora - 01.mkv'), photo(12, cover('Aurora', 1)),
  photo(13, cover('Borealis', 2)), video(14, 'Borealis - 01.mkv')];

test('only a cover still repeated, with no file of its own, is deleted', async () => {
  const kept = group(library());
  assert.deepEqual(await kept.run([10]), { state: 'covers_changed' });
  assert.deepEqual(await kept.run([13]), { state: 'covers_changed' });
  assert.deepEqual(await kept.run([12, 13]), { state: 'covers_changed' });
  assert.deepEqual(await kept.run([11]), { state: 'covers_changed' });
  assert.deepEqual(kept.deleted, []);
  assert.deepEqual(await kept.run([12]), { state: 'covers_removed', removed: 1 });
  assert.deepEqual(kept.deleted, [12]);
});

test('publications are read as the series index reads them', () => {
  assert.equal(publication(photo(1, 'Aurora')).kind, 'cover');
  assert.equal(publication(video(2, 'Aurora - 01.mkv')).kind, 'file');
  assert.equal(publication(message(3, undefined, 'a note')), null);
});

test('the request names the topic and the covers, and must be confirmed', () => {
  assert.equal(operationAllowed('covercleanup', 'POST'), true);
  assert.deepEqual(inputFor('covercleanup', { topicId: 3, ids: [12], confirm: true }), { topicId: 3, ids: [12], confirm: true });
  for (const value of [{ topicId: 3, ids: [12] }, { topicId: 3, ids: [], confirm: true }, { topicId: 3, ids: [2], confirm: true },
    { topicId: 3, ids: [12, 12], confirm: true }, { topicId: 3, ids: [12], confirm: true, extra: 1 }]) {
    assert.equal(inputFor('covercleanup', value), null);
  }
  assert.equal(mtprotoResult('covers_removed', { removed: 1 }, 'covercleanup').status, 200);
  assert.equal(mtprotoResult('covers_removed', { removed: 1 }, 'inventory').status, 503);
});

test('a cover is replaced only when the message is a cover of that topic, keeping the size of its files', async () => {
  const rows = new Map([photo(10, 'Aurora [1,20 GiB]'), video(11, 'Aurora - 01.mkv')]
    .map(row => [row.id, { ...row, peerId: { channelId: 701n } }]));
  const edits = [];
  const invoke = async query => {
    if (query.className === 'channels.GetMessages') return { messages: query.id.map(({ id }) => rows.get(id)).filter(Boolean) };
    if (query.className === 'messages.EditMessage') {
      edits.push(query);
      rows.set(query.id, { ...rows.get(query.id), message: query.message });
      return {};
    }
    throw new Error('unexpected ' + query.className);
  };
  const details = coverDetails({ provider: 'mal', id: 2, titles: ['Borealis'] });
  const image = 'https://cdn.myanimelist.net/images/anime/1/2.jpg';
  const fix = id => replaceCover({ invoke, chat: { id: 701n, accessHash: 1n },
    peer: new Api.InputPeerChannel({ channelId: 701n, accessHash: 1n }), topicId: topic, id, title: 'Borealis', details, image });
  assert.deepEqual(await fix(11), { state: 'cover_refused' });
  assert.deepEqual(await fix(99), { state: 'cover_refused' });
  assert.equal(edits.length, 0);
  assert.deepEqual(await fix(10), { state: 'cover_fixed' });
  assert.equal(edits[0].message.split('\n')[0], 'Borealis [1,20 GiB]');
  assert.equal(edits[0].media.url, image);
  // The release group of the old caption survives, at the cost of synopsis when there is no room.
  rows.set(10, { ...rows.get(10), message: 'Aurora\n\nFansub: Exemplo Fansub' });
  assert.deepEqual(await fix(10), { state: 'cover_fixed' });
  assert.match(edits.at(-1).message, /^Fansub: Exemplo Fansub\nhttps:\/\/myanimelist\.net\/anime\/2$/mu);
  const long = 'Ficha técnica\nSinopse: ' + 'a'.repeat(990) + '\nhttps://myanimelist.net/anime/2';
  assert.deepEqual(await replaceCover({ invoke, chat: { id: 701n, accessHash: 1n },
    peer: new Api.InputPeerChannel({ channelId: 701n, accessHash: 1n }), topicId: topic, id: 10, title: 'Borealis',
    details: long, image }), { state: 'cover_fixed' });
  assert.ok(edits.at(-1).message.length <= 1024);
  assert.match(edits.at(-1).message, /Fansub: Exemplo Fansub/u);
  const request = { topicId: 3, id: 10, title: 'Borealis', details, image, confirm: true };
  assert.deepEqual(inputFor('coverfix', request), request);
  assert.equal(inputFor('coverfix', { ...request, image: 'https://example.invalid/a.jpg' }), null);
  assert.equal(inputFor('coverfix', { ...request, title: 'a\nb' }), null);
  assert.equal(inputFor('coverfix', { ...request, confirm: false }), null);
});
