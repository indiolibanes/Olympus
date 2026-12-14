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

test('a pending artifact keeps its original project and missing context uses the fallback', async () => {
  const f = fixtures();
  const reserve = f.transport.reserve;
  const projects = [];
  f.transport.reserve = async (input, project) => {
    projects.push(project);
    if (projects.length === 1) throw Error('Connection dropped');
    return reserve(input);
  };
  const archive = automaticArchive('actor', f.journal, f.serialize, f.transport);
  await assert.rejects(archive(generated, read, 'Example A'), /dropped/);
  assert.equal((await archive(generated, read, 'Example B')).project, 'Example A');
  const another = fromGpt({ ...raw, library_file_id: 'another' });
  assert.equal((await archive(another, read)).project, 'Sem projeto');
  await assert.rejects(archive(fromGpt({ ...raw, library_file_id: 'invalid' }), read, '../elsewhere'), /projeto/);
  assert.deepEqual(projects, ['Example A', 'Example A', 'Sem projeto']);
});

test('provider clients only read generated output IDs and deliver original bytes in project context', async () => {
  const { receiveOpenAi, receiveClaude } = await import('./provider-api.ts');
  const { openAiOutputFiles, claudeOutputFiles } = await import('./provider-server.ts');
  const calls = [];
  const fakeFetch = async (value, init) => {
    const url = new URL(value);
    calls.push(url.href);
    assert.equal(init.redirect, 'error');
    if (url.hostname === 'api.openai.com') {
      assert.equal(init.headers.Authorization, 'Bearer example-openai');
      const id = url.pathname.split('/').at(-1);
      if (id === 'content') return new Response(Uint8Array.of(1, 2));
      return Response.json({ id, container_id: 'container-one', source: id === 'attachment' ? 'user' : 'assistant', bytes: 2 });
    }
    assert.equal(url.hostname, 'api.anthropic.com');
    assert.equal(init.headers['x-api-key'], 'example-claude');
    if (url.pathname.endsWith('/content')) return new Response(Uint8Array.of(1, 2));
    return Response.json({ id: 'claude-file', filename: raw.name, size_bytes: 2, downloadable: true });
  };
  const deliveries = [];
  const receive = async (artifact, read, project) => {
    deliveries.push([artifact.provider, project, (await read()).name]);
    return null;
  };
  const cite = id => ({ type: 'container_file_citation', file_id: id, container_id: 'container-one', filename: raw.name });
  const gpt = openAiOutputFiles('example-openai', fakeFetch);
  const claude = claudeOutputFiles('example-claude', fakeFetch);
  await receiveOpenAi({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [
    { type: 'output_text', annotations: [cite('actual'), cite('attachment'), cite('actual')] },
  ] }] }, gpt, receive, 'Example A');
  await receiveClaude({ role: 'assistant', content: [
    { type: 'text', content: { type: 'bash_code_execution_result', return_code: 0, content: [{ type: 'bash_code_execution_output', file_id: 'ignored' }] } },
    { type: 'bash_code_execution_tool_result', content: { type: 'bash_code_execution_result', return_code: 0, content: [{ type: 'bash_code_execution_output', file_id: 'claude-file' }] } },
  ] }, claude, receive, 'Example B');
  assert.deepEqual(deliveries, [['gpt', 'Example A', raw.name], ['claude', 'Example B', raw.name]]);
  assert.ok(!calls.some(call => /attachment\/content|ignored/.test(call)));
  await assert.rejects(async () => gpt.metadata('..', 'actual'), /identifier/);
  await assert.rejects(gpt.read('container-one', 'actual', raw.name, 1), /more bytes/);
});
