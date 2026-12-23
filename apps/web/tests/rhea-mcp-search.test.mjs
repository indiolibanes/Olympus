import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTool } from '../src/rhea/mcp/tools.mjs';

const folder = 'application/vnd.google-apps.folder';
const node = (id, name, mimeType, parent) => ({ id, name, mimeType, parents: [parent], ownedByMe: true, trashed: false });
const all = [{ ...node('root-folder', 'Olympus', folder, 'my-drive'), appProperties: { rheaWorkspace: 'folder' } }, node('alpha-folder', 'Assets', folder, 'root-folder'),
  node('beta-folder', 'Notas', folder, 'root-folder'), node('file-one1', 'Notas soltas.md', 'text/markdown', 'alpha-folder')];

test('search issues one child query per folder and matches nested names', async () => {
  const queries = [];
  const fetcher = async input => {
    const url = new URL(input);
    const q = url.searchParams.get('q');
    let body;
    if (q) {
      const parent = q.match(/'([^']+)' in parents/)?.[1];
      if (parent && parent !== 'root') queries.push(parent);
      const word = q.match(/name contains '([^']+)'/)?.[1]?.toLowerCase();
      body = { files: all.filter(item => parent && parent !== 'root' ? item.parents[0] === parent &&
        (!word || item.name.toLowerCase().startsWith(word) || item.mimeType === folder) : item.id === 'root-folder') };
    } else body = all.find(item => url.pathname.endsWith('/' + item.id)) ?? { id: 'my-drive', name: 'My Drive', mimeType: folder };
    return Response.json(body);
  };
  const result = await readTool('rhea_search_files', { query: 'Nota' }, 'synthetic-token', fetcher);
  assert.deepEqual(result.files.map(file => file.name).sort(), ['Notas', 'Notas soltas.md']);
  assert.equal(queries.filter(id => id === 'alpha-folder').length, 1);
});
