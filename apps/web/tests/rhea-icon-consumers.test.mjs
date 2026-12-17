import assert from 'node:assert/strict';
import test from 'node:test';

test('the workspace explorer imports in Node', async () => {
  await import('../src/rhea/explorer.mjs');
});

// Static linking precedes evaluation. Stop at the first DOM read, before a
// controller can start a session or issue a request. Link errors must escape.
for (const path of ['cloud-browser.mjs', 'gdrive/browser.mjs']) {
  test(`${path} links its dependencies before browser startup`, async t => {
    const boundary = new Error('browser startup');
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, 'document', previous);
      else delete globalThis.document;
    });
    globalThis.document = {
      getElementById() { throw boundary; },
      get documentElement() { throw boundary; },
    };
    await assert.rejects(import(`../src/rhea/${path}`), error => error === boundary);
  });
}
