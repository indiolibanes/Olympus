import assert from 'node:assert/strict';
import test from 'node:test';
import * as tools from '../src/rhea/tools.mjs';

test('workspace tools keep their public entry points and reject an unbound bootstrap', () => {
  assert.deepEqual(Object.keys(tools).sort(), [
    'bootstrapDriveWorkspace', 'clearMediaPreview', 'driveAccount', 'enqueueFiles', 'json',
    'openOnDrive', 'request', 'setUpTools', 'setUploadDestination', 'showMediaPreview', 'submitDrive',
  ].sort());
  assert.equal(tools.driveAccount(), undefined);
  assert.throws(() => tools.bootstrapDriveWorkspace('synthetic'), /Atualize a conexão/);
});

test('Drive requests preserve the response, host headers and manual redirect policy', async t => {
  const response = Response.json({ ok: true });
  const fetch = t.mock.method(globalThis, 'fetch', async () => response);
  assert.equal(await tools.request('status'), response);
  assert.deepEqual(fetch.mock.calls[0].arguments, ['/api/rhea/status', {
    headers: { Accept: 'application/json' }, redirect: 'manual', cache: 'no-store',
  }]);
  assert.deepEqual(await tools.json('files', {
    headers: { Accept: 'text/plain', 'X-Rhea-Account': 'synthetic' }, cache: 'default', redirect: 'follow',
  }), { ok: true });
  assert.deepEqual(fetch.mock.calls[1].arguments[1], {
    headers: { Accept: 'text/plain', 'X-Rhea-Account': 'synthetic' }, redirect: 'manual', cache: 'no-store',
  });
});

test('Drive failures preserve provider diagnostics and localize transport errors', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('network'); });
  await assert.rejects(tools.request('status'), /Não foi possível alcançar a API do Olympus/);
  fetch.mock.mockImplementation(async () => ({ type: 'opaqueredirect' }));
  await assert.rejects(tools.request('status'), { status: 401, message: 'Entre novamente no Olympus.' });
  fetch.mock.mockImplementation(async () => Response.json({ error: 'Conflito', code: 'name_conflict' }, { status: 409 }));
  await assert.rejects(tools.json('start'), { status: 409, code: 'name_conflict', message: 'Conflito' });
  fetch.mock.mockImplementation(async () => Response.json(null, { status: 403 }));
  await assert.rejects(tools.request('status'), { status: 403, message: /HTTP 403/ });
  fetch.mock.mockImplementation(async () => new Response('unavailable', { status: 503 }));
  await assert.rejects(tools.request('status'), { status: 503, message: /HTTP 503 no Cloudflare/ });
});

test('Drive links encode the id and preview object URLs are retired exactly once', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  globalThis.document = { createElement: tag => ({ tag, addEventListener() {} }) };
  const link = tools.openOnDrive({ id: 'a/b?x&y' });
  assert.equal(link.tag, 'a');
  assert.equal(link.className, 'editorial-action');
  assert.equal(link.href, 'https://drive.google.com/open?id=a%2Fb%3Fx%26y');
  assert.equal(link.target, '_blank');
  assert.equal(link.rel, 'noopener noreferrer');
  let count = 0;
  t.mock.method(URL, 'createObjectURL', () => 'blob:synthetic-' + ++count);
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {});
  const container = { isConnected: true, replaceChildren(node) { this.media = node; } };
  const file = { name: 'a.png', size: 1, data: new Blob(['a'], { type: 'image/png' }) };
  await tools.showMediaPreview(container, file);
  assert.equal(container.media.src, 'blob:synthetic-1');
  await tools.showMediaPreview(container, file);
  tools.clearMediaPreview();
  tools.clearMediaPreview();
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments), [['blob:synthetic-1'], ['blob:synthetic-2']]);
});
