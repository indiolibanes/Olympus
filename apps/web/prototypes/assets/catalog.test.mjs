import test from 'node:test';
import assert from 'node:assert/strict';
import { automaticArchive, fromClaude, fromGpt } from './automatic.ts';
import { category } from './catalog.ts';

const raw = { library_file_id: 'example', kind: 'file', surface: 'library', model_generated: true, name: 'scene.glb.gz', size_bytes: 2 };
const generated = fromGpt(raw);
const file = new File([Uint8Array.of(1, 2)], raw.name);
const read = async () => file;

test('origin comes from the provider, not from the file extension or name', () => {
  assert.equal(fromGpt({ ...raw, model_generated: false }), null);
  assert.equal(fromGpt({ ...raw, is_shared: true }), null);
  assert.equal(fromClaude(new Set(['expected']), { id: 'unrelated', filename: raw.name, size_bytes: 2, downloadable: true }), null);
  assert.equal(fromClaude(new Set(['expected']), { id: 'expected', filename: raw.name, size_bytes: 2 }), null);
  assert.equal(category(raw.name), 'Modelos 3D');
});

function fixtures() {
  const rows = new Map();
  const lock = new Map();
  const calls = [];
  const journal = {
    async get(owner, id) { return rows.get(JSON.stringify([owner, id])); },
    async put(receipt) { rows.set(JSON.stringify([receipt.owner, receipt.id]), receipt); },
  };
  const serialize = async (key, run) => {
    const prior = lock.get(key) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(run);
    lock.set(key, next);
    return next;
  };
  const transport = {
    async reserve() { calls.push('reserve'); return 'draft'; },
    async start() { calls.push('start'); return { ticket: 'ticket', chunkSize: 256 * 1024 }; },
    async chunk(_ticket, range, body) {
      calls.push(range);
      assert.deepEqual(await body.bytes(), Uint8Array.of(1, 2));
      return { file: { id: 'drive-file', size: 2 } };
    },
  };
  return { rows, journal, serialize, transport, calls };
}

test('concurrent delivery and replay after manual removal only write once', async () => {
  const f = fixtures();
  const archive = automaticArchive('actor-A', f.journal, f.serialize, f.transport);
  assert.equal(await archive(null, () => { throw new Error('An attachment must not be read'); }), null);
  const [first, second] = await Promise.all([archive(generated, read), archive(generated, read)]);
  assert.deepEqual(first, second);
  assert.deepEqual(f.calls, ['reserve', 'start', 'bytes 0-1/2']);

  // A fresh receiver has no source bytes or remote file. The receipt still wins.
  const reopened = automaticArchive('actor-A', f.journal, f.serialize, {});
  assert.equal((await reopened(generated, () => { throw new Error('Must not read again'); })).remoteId, 'drive-file');

  const other = automaticArchive('actor-B', f.journal, f.serialize, f.transport);
  await other(generated, read);
  assert.equal(f.calls.filter(call => call === 'reserve').length, 2);
});

test('a replay after an ambiguous final response recovers the existing receipt', async () => {
  const f = fixtures();
  f.transport.chunk = async (_ticket, range) => {
    f.calls.push(range);
    if (!range.startsWith('bytes */')) throw Error('Response dropped');
    return { file: { id: 'already-written', size: 2 } };
  };
  const run = automaticArchive('actor', f.journal, f.serialize, f.transport);
  await assert.rejects(run(generated, read), /dropped/);
  const done = await run(generated, () => { throw new Error('Should recover before reading bytes'); });
  assert.equal(done.remoteId, 'already-written');
  assert.deepEqual(f.calls, ['reserve', 'start', 'bytes 0-1/2', 'bytes */2']);
});
