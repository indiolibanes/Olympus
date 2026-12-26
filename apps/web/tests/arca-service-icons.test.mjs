import assert from 'node:assert/strict';
import test from 'node:test';
import { serviceIcon } from '../src/rhea/arca/service-icons.mjs';

test('names an item after its service, by whole words', () => {
  const key = title => serviceIcon(title)?.key ?? null;
  assert.deepEqual(['LinkedIn', '1P', 'ChatGPT', 'Claude', 'Google', 'GitHub token'].map(key),
    ['linkedin', 'onepassword', 'openai', 'claude', 'google', 'github']);
  assert.equal(key('Google Gemini'), 'gemini');
  assert.equal(key('1page'), null);
  assert.equal(key('Omega'), null);
});
