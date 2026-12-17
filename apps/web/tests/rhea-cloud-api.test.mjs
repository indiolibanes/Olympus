import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import { cloud } from '../src/rhea/cloud/api.mjs';

const catalog = () => Response.json({ state: 'cloud_catalog', sources: [] });

test('an already cancelled Cloud request does not reach fetch', async t => {
  const controller = new AbortController();
  controller.abort();
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    signal.throwIfAborted();
    return catalog();
  });

  await assert.rejects(cloud.organizedTopics(controller.signal), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('cancellation while waiting on the Cloud lane skips the queued fetch', async t => {
  const first = Promise.withResolvers();
  const started = Promise.withResolvers();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    calls++;
    signal?.throwIfAborted();
    started.resolve();
    return first.promise;
  });

  const loading = cloud.organizedTopics();
  await started.promise;
  const controller = new AbortController();
  const cancelled = assert.rejects(cloud.organizedTopics(controller.signal), { name: 'AbortError' });
  controller.abort();
  first.resolve(catalog());

  await loading;
  await cancelled;
  assert.equal(calls, 1);
});

test('cancelling as a busy reply is decoded does not trigger a retry', async t => {
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, { signal }) => {
    signal.throwIfAborted();
    return {
      ok: true,
      headers: new Headers(),
      async json() {
        controller.abort();
        return { state: 'busy' };
      },
    };
  });

  await assert.rejects(cloud.organizedTopics(controller.signal), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('a cancelled Cloud download does not deliver a late binary response', async t => {
  const controller = new AbortController();
  const onChunk = t.mock.fn();
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    controller.abort();
    return new Response(Uint8Array.of(1, 2, 3), {
      headers: { 'Content-Type': 'application/octet-stream', 'X-Cloud-Size': '3' },
    });
  });

  await assert.rejects(cloud.download({ id: 42, size: 3, signal: controller.signal, onChunk }), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(onChunk.mock.callCount(), 0);
});

test('a completed Cloud backoff releases its abort listener', async t => {
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    return ++calls === 1 ? Response.json({ state: 'busy' }) : catalog();
  });

  assert.deepEqual(await cloud.organizedTopics(controller.signal), { state: 'cloud_catalog', sources: [] });
  assert.equal(calls, 2);
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), []);
});
