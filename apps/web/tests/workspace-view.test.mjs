import assert from 'node:assert/strict';
import test from 'node:test';
import { selectWorkspaceView } from '../src/rhea/workspace-view.ts';

test('workspace fragments and query presence select without probing session state', () => {
  const unexpected = () => assert.fail('unexpected session read');
  for (const [hash, search, expected] of [
    ['', '', 'explorador'],
    ['#conteudo', '', 'explorador'],
    ['#unknown', '?drive=connected', 'explorador'],
    ['#enviar', '', 'explorador'],
    ['#assistente', '', 'assistente'],
    ['#mcp-review', '', 'assistente'],
    ['#enviar', '?mcp_request=', 'assistente'],
    ['#explorador', '?mcp_request', 'assistente'],
    ['#telegram', '?mcp_request=synthetic', 'telegram'],
    ['#armazenamento', '?drive=connected&mcp_request=', 'assistente'],
    ['#armazenamento', '?drive=failed&drive=connected', 'explorador'],
  ]) assert.equal(selectWorkspaceView(hash, search, unexpected), expected, hash + search);
});

test('only a connected Drive return consults the pending request, exactly once', () => {
  for (const pending of [true, false]) {
    let reads = 0;
    const view = selectWorkspaceView('#armazenamento', '?drive=connected', () => {
      reads++;
      return pending;
    });
    assert.equal(view, pending ? 'assistente' : 'explorador');
    assert.equal(reads, 1);
  }
});
