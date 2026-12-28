// Device drafts and ciphertext reuse, with the real engine and a synthetic Drive only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const root = path.join(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, name), 'utf8');

async function setup() {
  const page = vm.createContext({URL, URLSearchParams, TextEncoder, TextDecoder, ReadableStream, TransformStream,
    WritableStream, Blob, Response, Request, Headers, AbortSignal, CompressionStream, DecompressionStream,
    MessageChannel, setTimeout, clearTimeout, crypto, Uint8Array, ArrayBuffer, atob, btoa, console});
  page.window = page;
  for (const name of ['web/runtime.js', 'web/session.js',
    'tests/qa-drive.fixture.js']) vm.runInContext(source(name).replace("folder(root,'Scrinium Web QA',parent)", "folder(root,'Scrinium',parent)"), page);
  return vm.runInContext(`(async () => {
    const drive = testDrive(), keys = await createKey();
    const counts = {media: 0};
    const {service} = drive.transport;
    const transport = {...drive.transport, service: {...service, media: (...args) => (counts.media++, service.media(...args))}};
    const open = () => scriniumWebSession({transport, vaultName: 'Scrinium Web QA', includeAttachments: false});
    const local = new Map(), bytes = new TextEncoder().encode('one');
    local.set('A.md', {bytes, digest: await ScriniumSync.digest(bytes)});
    await ScriniumSync.sync({...drive.transport, local, identity: keys.identity, recipient: keys.recipient,
      vaultName: 'Scrinium Web QA', includeAttachments: false, allowed: allowedVaultPath, active() {}, readLocal: () => local,
      openArchive: (e, m) => revisionStream(e, m, keys.recipient), apply() {}, persist() {}});
    const session = open();
    await session.sync(keys.identity);
    return {session, open, identity: keys.identity, counts};
  })()`, page);
}

const plain = value => JSON.parse(JSON.stringify(value));

test('the uploaded revision is reused instead of downloaded again', async () => {
  const {session, identity, counts} = await setup();
  const opened = counts.media;
  session.edit('A.md', 'two');
  await session.sync(identity);
  session.edit('A.md', 'three');
  await session.sync(identity);
  await session.sync(identity);
  assert.equal(counts.media, opened);
  assert.equal(session.read('A.md'), 'three');
});

test('a draft is described with its base and restored onto the same revision', async () => {
  const {session, open, identity} = await setup();
  session.edit('A.md', 'typed');
  const saved = plain(session.pending());
  assert.deepEqual(saved, [{path: 'A.md', base: 'one', text: 'typed'}]);
  const reloaded = open();
  await reloaded.sync(identity);
  assert.deepEqual(plain(reloaded.restore(saved)), ['A.md']);
  assert.equal(reloaded.read('A.md'), 'typed');
  assert.deepEqual(plain(reloaded.restore(saved)), []);
});

test('a recovered draft never overwrites a note that moved on', async () => {
  const {session, open, identity} = await setup();
  session.edit('A.md', 'typed here');
  const saved = plain(session.pending());
  const other = open();
  await other.sync(identity);
  other.edit('A.md', 'written elsewhere');
  await other.sync(identity);
  const reloaded = open();
  await reloaded.sync(identity);
  assert.deepEqual(plain(reloaded.restore(saved)), ['A (rascunho recuperado).md']);
  assert.equal(reloaded.read('A.md'), 'written elsewhere');
  assert.equal(reloaded.read('A (rascunho recuperado).md'), 'typed here');
  assert.deepEqual(plain(reloaded.restore(saved)), []);
});

test('a draft whose upload landed just before a reload continues from the sent text', async () => {
  const {session, open, identity} = await setup();
  session.edit('A.md', 'sent');
  const sync = session.sync(identity);
  session.edit('A.md', 'sent and more');
  const saved = plain(session.pending());
  await sync;
  const reloaded = open();
  await reloaded.sync(identity);
  assert.deepEqual(plain(reloaded.restore(saved)), ['A.md']);
  assert.equal(reloaded.read('A.md'), 'sent and more');
});

test('uploads are grouped into intervals of a few minutes', () => {
  const vault = source('web/vault.js');
  const code = vault.slice(vault.indexOf('  const quietBeforeUpload'), vault.indexOf('  function scheduleEdit'));
  const page = vm.createContext({Date, Math});
  const delay = (lastDraftEdit, lastUpload, now) =>
    vm.runInContext(`(() => {${code}; lastDraftEdit = ${lastDraftEdit}; lastUpload = ${lastUpload}; return draftDelay(${now}); })()`, page);
  assert.equal(delay(1000000, 0, 1000000), 30000);
  assert.equal(delay(1010000, 1000000, 1020000), 160000);
  assert.equal(delay(1189999, 900000, 1190000), 29999);
  assert.equal(delay(1159999, 900000, 1190000), 0);
  assert.equal(delay(1100000, 900000, 1110000), 20000);
});

test('a discarded conflict copy stays deleted, and nothing else can be discarded', async () => {
  const {session, open, identity} = await setup();
  const other = open();
  await other.sync(identity);
  session.edit('A.md', 'here');
  other.edit('A.md', 'there');
  await other.sync(identity);
  await session.sync(identity);
  const copy = session.notes().find(path => path.startsWith('Conflito Scrinium - '));
  assert.ok(copy);
  assert.throws(() => session.discard('A.md'));
  session.discard(copy);
  assert.deepEqual(plain(session.notes()), ['A.md']);
  await session.sync(identity);
  const reloaded = open();
  await reloaded.sync(identity);
  assert.deepEqual(plain(reloaded.notes()), ['A.md']);
});
