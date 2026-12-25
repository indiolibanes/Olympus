import assert from 'node:assert/strict';
import test from 'node:test';
import { requestDrive } from '../src/rhea/drive-tools.ts';

const bare = () => new Response('<html>busy</html>', { status: 503, headers: { 'Content-Type': 'text/html' } });
const ok = () => Response.json({ plans: [] });

async function run(t, answers, options) {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => answers[calls++]());
  const result = await requestDrive('/api/rhea/mcp-plans', options).then(value => value.status, error => error.message);
  return { calls, result };
}

test('a bare 503 on a read is retried once', async t => {
  assert.deepEqual(await run(t, [bare, ok]), { calls: 2, result: 200 });
});

test('a second bare 503 is reported', async t => {
  const { calls, result } = await run(t, [bare, bare]);
  assert.equal(calls, 2);
  assert.match(result, /HTTP 503/);
});

test('writes and the API\'s own 503 are never repeated', async t => {
  assert.equal((await run(t, [bare, ok], { method: 'POST' })).calls, 1);
  t.mock.restoreAll();
  assert.deepEqual(await run(t, [() => Response.json({ error: 'indisponível' }, { status: 503 }), ok]),
    { calls: 1, result: 'indisponível' });
});
