import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mtprotoPage } from '../functions/api/rhea/telegram-mtproto.js';
import { inputFor, mtprotoResult } from '../src/rhea/library/mtproto-contract.mjs';
import { mtprotoControl } from './control.mjs';
import { rebuildPrepare } from './rebuild-prepare.mjs';

const markdown = ['# Animes', '### Tidal Library',
  '- `[Fixture] Tidal Library - 01.mkv`', '- `[Fixture] Tidal Library - 02.mkv`'].join('\n');
const video = (id, name) => ({ id, kind: 'document', caption: '', filename: name, sizeBytes: 1000, protected: false });
const requestsPosts = [video(32, '[Fixture] Tidal Library - 02.mkv'), video(31, '[Fixture] Tidal Library - 01.mkv')];
const titles = [[1, 'General'], [7, 'Requests'], [20, 'Letter T']];
const backups = [[90, 'Letter T']];

function fake({ posts = {}, extra = [], waits = 0 } = {}) {
  const calls = [];
  const topic = ([id, title]) => ({ id, title, closed: false, hidden: false });
  const read = async (operation, input) => {
    calls.push([operation, input]);
    if (waits-- > 0) return { state: 'rate_limited', retryAfter: 1 };
    if (operation === 'forumtopics') {
      const list = input.scope === 'backup' ? backups : [...titles, ...extra];
      return { state: 'forum_topics', forum: { channelId: '1', next: null, topics: list.map(topic) } };
    }
    return { state: 'forum_page', forum: { channelId: '1', topicId: input.topicId, next: null,
      posts: ({ 7: requestsPosts, ...posts })[input.topicId] ?? [] } };
  };
  return { calls, read };
}

async function run(options, input = {}) {
  const { read, calls } = fake(options);
  const preparation = rebuildPrepare({ read, sleep: async () => {} });
  assert.equal(preparation.status().state, 'rebuild_prepare_idle');
  const started = preparation.start({ letter: 'T', reference: markdown, fansubs: [], ...input });
  assert.equal(started.preparation.phase, 'reading');
  await preparation.settled();
  return { preparation: preparation.status().preparation, calls };
}

test('a letter whose topic is empty is ready and only reads', async () => {
  const { preparation, calls } = await run({ waits: 1 });
  assert.equal(preparation.phase, 'ready');
  assert.equal(preparation.read, 2);
  assert.deepEqual(preparation.selection.order, [31, 32]);
  assert.equal(preparation.selection.useCurrentTopic, true);
  assert.equal(preparation.selection.replacementTopicId, 20);
  assert.equal(preparation.selection.backupTopicId, 90);
  assert.deepEqual(preparation.works.map(work => [work.files, work.fromRequests]), [[2, true]]);
  assert.ok(calls.every(([operation]) => operation === 'forumtopics' || operation === 'forumpage'));
  // What the preparation approves is what the durable check accepts.
  assert.ok(inputFor('rebuildcheck', { selection: preparation.selection }));
});

test('an occupied destination goes on to the check, which asks before rewriting it', async () => {
  const { preparation, calls } = await run({ extra: [[21, 'Letter T [NEW]']],
    posts: { 20: [video(40, 'Old show - 01.mkv')], 21: [video(50, 'Old show - 01.mkv')] } });
  assert.equal(preparation.phase, 'ready');
  assert.equal(preparation.occupied, true);
  assert.equal(preparation.selection.replacementTopicId, 21);
  assert.ok(inputFor('rebuildcheck', { selection: preparation.selection }));
  assert.ok(calls.every(([operation]) => operation === 'forumtopics' || operation === 'forumpage'));
});

test('a missing destination is reported, never chosen', async () => {
  const missing = await run({ posts: { 20: [video(40, 'Old show - 01.mkv')] } });
  assert.equal(missing.preparation.reason, 'destination');
});

test('it stops with a reason instead of guessing', async () => {
  assert.equal((await run({}, { letter: 'Q' })).preparation.reason, 'nothing');
  assert.equal((await run({}, { reference: 'nothing here' })).preparation.reason, 'reference');
  const twice = await run({ extra: [[22, 'Letra T']], posts: { 20: [video(40, 'a.mkv')], 22: [video(41, 'b.mkv')] } });
  assert.equal(twice.preparation.reason, 'multiple');
});

test('the page sends only the letter and the server adds the reference', async () => {
  const env = { RHEA_TELEGRAM_MTPROTO_ORIGIN: 'https://reader.example', RHEA_TELEGRAM_MTPROTO_KEY: 'k'.repeat(43),
    RHEA_TELEGRAM_CF_CLIENT_ID: 'id', RHEA_TELEGRAM_CF_CLIENT_SECRET: 'secret' };
  const sent = [];
  const call = (body, sources) => mtprotoPage({ env, data: { cloudflareAccess: { JWT: { payload: { sub: 'actor' } } } },
    request: new Request('https://page.example/api/rhea/telegram-mtproto?op=rebuildprepare', { method: 'POST',
      headers: { Origin: 'https://page.example', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) },
  async (url, options) => {
    sent.push(JSON.parse(options.body));
    return mtprotoResult('rebuild_prepare', { preparation: { letter: 'T', phase: 'reading', read: 0 } }, 'rebuildprepare');
  }, sources);

  const reply = await call({ letter: 'T' }, async () => ({ reference: markdown, fansubs: ['Fixture'] }));
  assert.equal((await reply.json()).preparation.phase, 'reading');
  assert.deepEqual(sent, [{ letter: 'T', reference: markdown, fansubs: ['Fixture'] }]);
  assert.equal((await (await call({ letter: 'T', reference: 'mine' }, async () => ({}))).json()).state, 'invalid_request');
  assert.deepEqual(await (await call({ letter: 'T' }, async () => ({ reason: 'drive' }))).json(),
    { state: 'rebuild_prepare_blocked', reason: 'drive' });
  assert.equal(sent.length, 1);
});

test('the reader serves a preparation through its own lane and connector key', async () => {
  const { read } = fake();
  const config = { actor: 'actor', key: 'k'.repeat(43), ownerId: '700', rebuildEnabled: true,
    forum: { channelId: '1', inviteHash: 'fixture-source' }, backupForum: { channelId: '2', inviteHash: 'fixture-backup' } };
  const handle = mtprotoControl(config, { read: async () => 'fixture-session' },
    (_session, task) => task({ forumInventory: read }));
  const call = (operation, method, body) => handle(new Request('https://reader.example/v1/' + operation, { method,
    headers: { Authorization: 'Bearer ' + config.key, 'X-Rhea-Access-Subject': config.actor, 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }) })).then(response => response.json());
  assert.equal((await call('rebuildpreparestatus', 'GET')).state, 'rebuild_prepare_idle');
  assert.equal((await call('rebuildprepare', 'POST', { letter: 'T' })).state, 'invalid_request');
  assert.equal((await call('rebuildprepare', 'POST', { letter: 'T', reference: markdown, fansubs: [] })).state, 'rebuild_prepare');
  let preparation;
  for (let turn = 0; turn < 100 && preparation?.phase !== 'ready'; turn++) {
    await new Promise(resolve => setImmediate(resolve));
    preparation = (await call('rebuildpreparestatus', 'GET')).preparation;
  }
  assert.equal(preparation.phase, 'ready');
  assert.deepEqual(preparation.selection.order, [31, 32]);
});
