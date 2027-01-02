import assert from 'node:assert/strict';
import test from 'node:test';
import { inputFor, mtprotoResult } from '../src/rhea/library/mtproto-contract.mjs';
import { belongsToLetter, reviewLetterTopics } from './letter-review.mjs';

const filename = '[Alpha] Ordinary Story - 01 [BD].mkv';
const topic = (id, title) => ({ className: 'ForumTopic', id, title });
const cover = { message: 'Ordinary Story', media: { className: 'MessageMediaPhoto', photo: { id: '80' } } };
const file = { message: filename, media: { className: 'MessageMediaDocument', document: {
  id: '90', size: '1234', attributes: [{ className: 'DocumentAttributeFilename', fileName: filename }],
} } };

function fixture() {
  const forums = new Map([
    ['111', { topics: [topic(1, 'General'), topic(10, 'Letter O'), topic(20, 'O [NEW]'), topic(30, 'Other')],
      rows: new Map([[10, [file]], [20, [cover, file]]]) }],
    ['222', { topics: [topic(40, 'Letter O'), topic(50, 'O'), topic(60, 'Letter X')],
      rows: new Map([[40, [cover]], [50, [cover, file]]]) }],
  ]);
  const mutations = [];
  const getForum = peer => forums.get(peer.channelId.toString());
  const raw = (channel, root, value, offset) => ({ className: 'Message', id: root + offset + 1,
    peerId: { channelId: channel }, replyTo: { replyToTopId: root }, ...value });
  const config = { key: 'synthetic', actor: 'actor', ownerId: 'owner',
    forum: { channelId: '111' }, backupForum: { channelId: '222' } };
  const record = { selection: { replacementTopicId: 20, backupTopicId: 50 }, total: 2,
    copies: [51, 52].map(destinationId => ({ destinationId })),
    localCopies: [21, 22].map(destinationId => ({ destinationId })) };
  const params = { config, record, letter: 'O', markdown: '## O\n\n### Ordinary Story\n\n' + filename,
    privateChat: async scope => ({ id: scope.channelId, megagroup: true, forum: true, creator: true }),
    peerFor: chat => ({ channelId: chat.id }),
    async invoke(request) {
      const { className, peer, msgId, topicId, channel, topMsgId, id, title } = request;
      const side = getForum(peer ?? channel);
      const rows = side.rows;
      if (className === 'messages.GetForumTopics') return { count: side.topics.length, topics: side.topics };
      if (className === 'messages.GetForumTopicsByID') return { topics: side.topics.filter(row => request.topics.includes(row.id)) };
      if (className === 'messages.GetReplies') return { className: 'messages.Messages',
        messages: (rows.get(msgId) ?? []).map((post, index) => raw(peer.channelId, msgId, post, index)).reverse() };
      mutations.push([className, (peer ?? channel).channelId.toString(), topicId ?? topMsgId]);
      if (className === 'messages.EditForumTopic') {
        // As Telegram does: closing cannot come with another change.
        if (request.closed !== undefined && title !== undefined) throw new Error('TOPIC_CLOSE_SEPARATELY');
        Object.assign(side.topics.find(row => row.id === topicId),
          { ...(title !== undefined && { title }), ...(request.closed && { closed: true }) });
        return {};
      }
      if (className === 'channels.DeleteMessages') {
        for (const key of rows.keys()) {
          rows.set(key, rows.get(key).filter((_, index) => !id.includes(key + index + 1)));
        }
        return {};
      }
      if (className === 'channels.GetMessages') {
        mutations.pop();
        return { messages: id.map(value => ({ id: value.id, className: 'MessageEmpty' })) };
      }
      if (className === 'messages.DeleteTopicHistory') {
        side.topics = side.topics.filter(row => row.id !== topMsgId);
        return { offset: 0 };
      }
      throw new Error(className);
    },
  };
  return { params, forums, mutations };
}

test('verifies O in both groups, archives the backup and removes only obsolete primary topics after approval', async () => {
  const { params, forums, mutations } = fixture();
  const review = await reviewLetterTopics(params);
  assert.equal(review.reason, undefined);
  assert.equal(review.coverage, 'complete');
  assert.deepEqual(review.topics.map(row => row.id), [10, 20, 40, 50]);
  assert.deepEqual(mutations, []);
  assert.deepEqual(await review.apply(), { state: 'rebuild_letter_done', removed: 1, total: 1 });
  assert.deepEqual(forums.get('111').topics.map(row => row.title), ['General', 'O', 'Other']);
  assert.deepEqual(forums.get('222').topics.map(row => row.title), ['O [OLD]', 'O', 'Letter X']);
  assert.equal(forums.get('222').rows.get(40).length, 1);
  assert.ok(mutations.every(([method, channel]) => channel === '111' || method === 'messages.EditForumTopic'));
  assert.equal((await reviewLetterTopics(params)).reason, 'settled');
  assert.equal((await reviewLetterTopics(params)).coverage, 'updated');
});

test('shows the original post of an OVA found only in a previous backup topic', async () => {
  const { params, forums, mutations } = fixture();
  const filename = '[Alpha] Ordinary Story (OVA).mkv';
  const orphan = { ...file, media: { ...file.media, document: { ...file.media.document, id: '92',
    attributes: [{ className: 'DocumentAttributeFilename', fileName: filename }] } } };
  forums.get('222').topics.push(topic(70, 'Letter O [NEW] [REPAIR 20 101] [OLD]'));
  forums.get('222').rows.set(70, [orphan]);
  const review = await reviewLetterTopics(params);
  assert.equal(review.reason, 'unique');
  assert.equal(review.coverage, undefined);
  assert.deepEqual(review.comparison, { missingMain: 1, missingBackup: 1, unidentified: false,
    examples: [{ group: 'backup', channelId: '222', topicId: 70, postId: 71, filename, main: true, backup: true }] });
  const response = mtprotoResult('rebuild_letter_review', review, 'rebuildletterreview');
  assert.equal(response.status, 200);
  assert.deepEqual(mutations, []);
});

test('shows the verified topic histories without opening cleanup when a forum count is inconsistent', async () => {
  const { params, mutations } = fixture();
  const invoke = params.invoke;
  params.invoke = async request => {
    const result = await invoke(request);
    return request.className === 'messages.GetForumTopics' ? { ...result, count: result.count - 1 } : result;
  };
  const review = await reviewLetterTopics(params);
  assert.equal(review.reason, 'history');
  assert.deepEqual(review.topics.map(row => row.id), [10, 20, 40, 50]);
  assert.equal(review.comparison.missingMain, 0);
  assert.equal(review.apply, undefined);
  assert.deepEqual(mutations, []);
});

// Telegram keeps counting removed topics: the next page comes back empty and the total never adds up.
function overstated(params, search) {
  const invoke = params.invoke;
  params.invoke = async request => {
    const result = await invoke(request);
    if (request.className !== 'messages.GetForumTopics') return result;
    const count = result.count + 1;
    if (request.q) return { count, topics: search(result.topics) };
    return { count, orderByCreateDate: true,
      topics: request.offsetTopic ? [] : result.topics.map(topic => ({ ...topic, date: 1, topMessage: topic.id })) };
  };
}

test('a total that counts removed topics is settled by a title search', async () => {
  const { params, mutations } = fixture();
  overstated(params, topics => topics);
  const review = await reviewLetterTopics(params);
  assert.equal(review.reason, undefined);
  assert.equal(typeof review.apply, 'function');
  assert.deepEqual(mutations, []);
});

test('a search that misses a listed topic keeps cleanup closed', async () => {
  const { params, mutations } = fixture();
  overstated(params, topics => topics.slice(1));
  const review = await reviewLetterTopics(params);
  assert.equal(review.reason, 'history');
  assert.equal(review.apply, undefined);
  assert.deepEqual(mutations, []);
});

test('withholds cleanup for missing or unique files and detects pre-approval edits', async () => {
  const { params, forums, mutations } = fixture();
  const original = await reviewLetterTopics(params);
  forums.get('111').rows.set(10, [{ ...file, message: 'New caption' }]);
  assert.notEqual((await reviewLetterTopics(params)).evidence, original.evidence);
  forums.get('111').rows.set(10, [{ ...file, media: { ...file.media, document: { ...file.media.document, id: '91' } } }]);
  assert.equal((await reviewLetterTopics(params)).reason, 'unique');
  forums.get('222').rows.set(50, [cover]);
  const broken = await reviewLetterTopics(params);
  assert.equal(broken.reason, 'copies');
  assert.equal(broken.apply, undefined);
  assert.deepEqual(mutations, []);
});

test('the review says what is wrong in each destination without changing anything', async () => {
  const { params, forums, mutations } = fixture();
  forums.get('111').rows.set(20, [file, file]);
  const review = await reviewLetterTopics(params);
  const kinds = group => review.issues.filter(row => row.group === group).map(row => row.kind);
  assert.ok(kinds('main').includes('cover'));
  assert.deepEqual(review.issues.find(row => row.kind === 'duplicate'),
    { group: 'main', topicId: 20, kind: 'duplicate', total: 1, examples: [filename] });
  assert.deepEqual(kinds('backup'), []);
  const body = await mtprotoResult('rebuild_letter_review', review, 'rebuildletterreview').json();
  assert.deepEqual(body.issues, review.issues);
  assert.deepEqual(mutations, []);
});

// The names a finished letter ends with, after the older main topics are gone.
function finished() {
  const value = fixture();
  value.forums.get('111').topics = [topic(1, 'General'), topic(20, 'O'), topic(30, 'Other')];
  value.forums.get('222').topics = [topic(40, 'O [OLD]'), topic(50, 'O'), topic(60, 'Letter X')];
  return value;
}

test('a finished letter edited by hand is settled while both groups hold the same files', async () => {
  const { params, mutations } = finished();
  params.record.total = 5;
  const review = await reviewLetterTopics(params);
  assert.equal(review.reason, 'settled');
  assert.equal(review.coverage, 'updated');
  assert.equal(review.apply, undefined);
  assert.deepEqual(mutations, []);
});

test('a finished letter whose groups differ is still reported', async () => {
  const { params, forums } = finished();
  forums.get('222').rows.set(50, [cover]);
  forums.get('222').rows.set(40, []);
  assert.equal((await reviewLetterTopics(params)).reason, 'copies');
});

test('the title search also finds a letter titled with the letter alone', async () => {
  const { params } = finished();
  // Telegram matches the typed words, so "Letter O" never answers a topic titled "O".
  const invoke = params.invoke;
  params.invoke = async request => {
    const result = await invoke(request);
    if (request.className !== 'messages.GetForumTopics') return result;
    const count = result.count + 1;
    if (request.q) return { count, topics: result.topics.filter(row => row.title.includes(request.q)) };
    return { count, orderByCreateDate: true,
      topics: request.offsetTopic ? [] : result.topics.map(row => ({ ...row, date: 1, topMessage: row.id })) };
  };
  assert.equal((await reviewLetterTopics(params)).reason, 'settled');
});

test('a failed backup rename stops the operation before primary writes', async () => {
  const { params, mutations } = fixture();
  const invoke = params.invoke;
  params.invoke = async request => {
    if (request.className === 'messages.EditForumTopic' && request.peer.channelId === '222') throw new Error('refused');
    return invoke(request);
  };
  assert.equal((await (await reviewLetterTopics(params)).apply()).state, 'rebuild_letter_partial');
  assert.deepEqual(mutations, []);
});

test('counts an old title cover as replaced only when both destinations have a cover for that title', async () => {
  const { params, forums, mutations } = fixture();
  const old = (message, extra) => ({ message, media: { className: 'MessageMediaPhoto', photo: { id: '81' } }, ...extra });
  const renamed = { ...cover, message: 'Ordinary Story' };
  // The rebuilt cover carries its sheet, with a link, under the title.
  const sheet = { ...renamed, message: 'Ordinary Story [6,31 GiB]\n\nFicha técnica · Ordinary Story',
    entities: [{ className: 'MessageEntityTextUrl' }] };
  forums.get('111').rows.set(20, [sheet, file]);
  forums.get('222').rows.set(50, [sheet, file]);
  // Case and a colon are not part of the title; "!" and a season are.
  forums.get('111').rows.set(10, [old('ORDINARY: STORY [6.78GB]'), file]);
  const review = await reviewLetterTopics(params);
  assert.equal(review.reason, undefined);
  assert.deepEqual(review.replaced, [{ old: 'ORDINARY: STORY [6.78GB]', next: 'Ordinary Story [6,31 GiB]' }]);
  const report = { ...review, approval: 'a'.repeat(43) };
  const response = mtprotoResult('rebuild_letter_review', report, 'rebuildletterreview');
  assert.deepEqual((await response.json()).replaced, review.replaced);
  assert.deepEqual(mutations, []);
  const film = { ...sheet, message: 'Ordinary Story (Movie) [6,31 GiB]\n\nFicha técnica · Ordinary Story (Movie)' };
  forums.get('111').rows.set(20, [film, file]);
  forums.get('222').rows.set(50, [film, file]);
  forums.get('111').rows.set(10, [old('Ordinary Story'), file]);
  assert.deepEqual((await reviewLetterTopics(params)).replaced,
    [{ old: 'Ordinary Story', next: 'Ordinary Story (Movie) [6,31 GiB]' }]);
  forums.get('111').rows.set(20, [sheet, file]);
  forums.get('222').rows.set(50, [sheet, file]);
  forums.get('111').rows.set(10, [old('Ordinary Story [6 GB]\n\nFicha técnica · Ordinary Story\nOlder text',
    { entities: [{ className: 'MessageEntityTextUrl' }] }), file]);
  assert.deepEqual((await reviewLetterTopics(params)).replaced,
    [{ old: 'Ordinary Story [6 GB]', next: 'Ordinary Story [6,31 GiB]' }]);
  for (const caption of ['Ordinary Story!', 'Ordinary Story 2nd Season', 'Ordinary Story\nFansub notes']) {
    forums.get('111').rows.set(10, [old(caption), file]);
    assert.equal((await reviewLetterTopics(params)).reason, 'unique', caption);
  }
  forums.get('111').rows.set(10, [old('Ordinary Story', { entities: [{ className: 'MessageEntityTextUrl' }] }), file]);
  assert.equal((await reviewLetterTopics(params)).reason, 'unique');
  assert.deepEqual(mutations, []);
});

test('restricts letter labels, reader input and operation-specific replies', async () => {
  assert.ok(belongsToLetter('O', topic(20, 'O [OLD]')));
  assert.ok(belongsToLetter('O', topic(20, 'Letter O [NEW] [PREVIOUS 40]')));
  assert.ok(!belongsToLetter('O', topic(1, 'O')));
  assert.ok(!belongsToLetter('O', topic(20, 'Old stories')));
  assert.equal(inputFor('rebuildletterapply', { approval: 'a'.repeat(43) }), null);
  assert.ok(inputFor('rebuildletterapply', { approval: 'a'.repeat(43), confirm: true }));
  assert.equal(inputFor('rebuildletterapply', { approval: 'a'.repeat(43), confirm: true, replaced: 8 }).replaced, 8);
  assert.equal(inputFor('rebuildletterapply', { approval: 'a'.repeat(43), confirm: true, replaced: 0 }), null);
  const value = await reviewLetterTopics(fixture().params);
  const report = { ...value, approval: 'a'.repeat(43) };
  assert.equal(mtprotoResult('rebuild_letter_review', report, 'rebuildletterreview').status, 200);
  assert.equal(mtprotoResult('rebuild_letter_review', report, 'rebuildletterapply').status, 503);
});

test('a forum total that leaves the General topic out is a complete reading', async () => {
  const { params, forums, mutations } = fixture();
  forums.get('222').topics.unshift({ ...forums.get('111').topics[0] });
  const invoke = params.invoke;
  params.invoke = async request => {
    const result = await invoke(request);
    return request.className === 'messages.GetForumTopics' ? { ...result, count: result.count - 1 } : result;
  };
  const review = await reviewLetterTopics(params);
  assert.equal(review.reason, undefined);
  assert.equal(typeof review.apply, 'function');
  assert.deepEqual(mutations, []);
});
