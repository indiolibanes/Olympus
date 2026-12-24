import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mobileDrive } from '../src/rhea/mobile-drive.mjs';
import { mobileDriveConfiguration } from '../src/rhea/mcp/full-drive-config.mjs';
import { folderType } from '../src/rhea/drive-files.mjs';
import { driveLinks, fullDriveLinks } from '../src/rhea/mcp/drive-link.mjs';

const root = { id: 'real-root', name: 'Meu Drive', mimeType: folderType, capabilities: { canAddChildren: true } };
const source = { id: 'pixiv-folder', name: 'PIXIV', mimeType: folderType, capabilities: { canAddChildren: true } };
const library = { id: 'illustration-library', name: 'Illusts', mimeType: folderType };
const shaft = { id: 'illustration-shaft', name: 'Shaft', mimeType: folderType, parents: [library.id] };
const stills = { id: 'shaft-stills', name: 'Illusts', mimeType: folderType, parents: [shaft.id] };
const motion = { id: 'shaft-motion', name: 'Ugoira', mimeType: folderType, parents: [shaft.id] };
const artist = { id: 'artist-folder', name: 'Artista (42)', mimeType: folderType, parents: [stills.id],
  capabilities: { canAddChildren: true } };
const artwork = { id: 'artwork-22', name: 'Obra 12345678.jpg', version: '10', mimeType: 'image/jpeg',
  parents: [source.id], capabilities: { canMoveItemWithinDrive: true } };

test('native Drive browses the actual root, named searches and shared drives', async () => {
  const queries = [];
  const drive = mobileDrive('fixture-token', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    const path = new URL(url);
    if (path.pathname.endsWith('/files/root')) return Response.json(root);
    if (path.pathname.endsWith('/files/' + source.id)) return Response.json(source);
    if (path.pathname.endsWith('/drives')) return Response.json({ drives: [{ id: 'shared-drive', name: 'Equipe' }] });
    queries.push(path.searchParams.get('q'));
    return Response.json({ files: [source], nextPageToken: 'cursor-2' });
  });
  const home = await drive.children();
  assert.equal(home.folder.id, root.id);
  assert.equal(home.files[0].id, source.id);
  assert.equal(home.next, 'cursor-2');
  await drive.children({ search: "L'auteur" });
  await drive.children({ view: 'shared' });
  await drive.children({ search: 'Capa', within: source.id });
  assert.deepEqual(queries, ["trashed = false and 'real-root' in parents",
    "trashed = false and name contains 'L\\'auteur'", 'trashed = false and sharedWithMe = true',
    "trashed = false and '" + source.id + "' in parents and name contains 'Capa'"]);
  assert.equal((await drive.children({ view: 'drives' })).files[0].mimeType, folderType);
});

test('screens read pages of 100; folder lookups and whole-folder readers ask for 1000', async () => {
  const sizes = [];
  const drive = mobileDrive('fixture-token', async url => {
    const path = new URL(url);
    if (path.pathname.endsWith('/files/root')) return Response.json(root);
    sizes.push(path.searchParams.get('pageSize'));
    return Response.json({ files: [] });
  });
  await drive.children();
  await drive.children({ kind: 'folder' });
  await drive.children({ bulk: '1' });
  assert.deepEqual(sizes, ['100', '1000', '1000']);
});

function organization(original, collision = false, target = stills) {
  const destination = { ...artist, parents: [target.id] };
  const writes = [];
  const drive = mobileDrive('fixture-token', async (url, options) => {
    const path = new URL(url);
    if (options.method === 'PATCH') {
      writes.push(path);
      return Response.json({ ...original, parents: [artist.id] });
    }
    if (path.pathname.endsWith('/' + source.id)) return Response.json(source);
    if (path.pathname.endsWith('/' + artist.id)) return Response.json(destination);
    for (const folder of [library, shaft, stills, motion]) if (path.pathname.endsWith('/' + folder.id)) return Response.json(folder);
    if (path.pathname.endsWith('/' + artwork.id)) return Response.json(original);
    const q = path.searchParams.get('q');
    assert.ok(q);
    return Response.json({ files: q.includes(target.id) ? [destination] : collision ? [artwork] : [] });
  });
  const move = () => drive.organize({ folder: source.id, items: [{
    id: artwork.id, name: original.name, version: artwork.version, destination: artist.name, destinationParent: target.id,
  }] });
  return { writes, move };
}

test('organizer moves a confirmed image into the canonical artist folder and recognizes a retry', async () => {
  const original = organization(artwork);
  assert.equal((await original.move())[0].state, 'moved');
  assert.equal(original.writes.length, 1);
  assert.equal(original.writes[0].searchParams.get('removeParents'), source.id);
  assert.equal(original.writes[0].searchParams.get('addParents'), artist.id);

  const retry = organization({ ...artwork, parents: [artist.id], version: '11' });
  assert.equal((await retry.move())[0].state, 'already_moved');
  assert.equal(retry.writes.length, 0);
});

test('organizer routes animations to Shaft/Ugoira and refuses media in the wrong branch', async () => {
  for (const mimeType of ['image/gif', 'video/mp4']) {
    const file = { ...artwork, mimeType };
    assert.equal((await organization(file, false, motion).move())[0].state, 'moved');
    assert.equal((await organization(file, false, stills).move())[0].state, 'skipped');
  }
  assert.equal((await organization(artwork, false, motion).move())[0].state, 'skipped');
});

test('organizer does not move a changed revision, an unrelated file or a name collision', async () => {
  for (const scenario of [
    organization({ ...artwork, version: '11' }),
    organization({ ...artwork, parents: [] }),
    organization(artwork, true),
  ]) {
    assert.equal((await scenario.move())[0].state, 'skipped');
    assert.equal(scenario.writes.length, 0);
  }
});

test('full-scope links are stored separately and do not mutate MCP grants', async () => {
  const writes = [];
  const stmt = sql => ({
    bind: () => ({ first: async () => { writes.push(sql); return null; }, run: async () => { writes.push(sql); }, sql }),
  });
  const cfg = { persistent: true, google: {}, secret: 'A'.repeat(43), names: { namespace: 'rhea' },
    db: { prepare: stmt, batch: async statements => {
      writes.push(...statements.map(statement => statement.sql));
      return [{ meta: { changes: 1 } }];
    } } };
  await fullDriveLinks(cfg).connect('actor', { account: 'user', token: 'mock-token', exp: 3600 }, 'mock-refresh');
  await fullDriveLinks(cfg).disconnect('actor');
  assert.ok(writes.every(sql => sql.includes('rhea_full_drive_links')));
  assert.ok(writes.every(sql => !sql.includes('oauth_grants')));
  writes.length = 0;
  await driveLinks(cfg).session('actor');
  assert.ok(writes[0].includes('rhea_drive_links'));

  assert.equal(mobileDriveConfiguration({ RHEA_FULL_DRIVE: 'true', RHEA_MCP_TENANT_ONLY: 'true' }), null);
  assert.equal(mobileDriveConfiguration({ RHEA_FULL_DRIVE: 'true' }), null);
});

test('web move validates the selected parent, revision and destination before writing', async () => {
  for (const [version, collision, expectedStatus] of [['10', false, 200], ['11', false, 409], ['10', true, 409]]) {
    let writes = 0;
    const service = mobileDrive('fixture-token', async (url, options) => {
      const path = new URL(url);
      if (options.method === 'PATCH') {
        writes++;
        assert.equal(path.searchParams.get('addParents'), artist.id);
        assert.equal(path.searchParams.get('removeParents'), source.id);
        return Response.json({ ...artwork, parents: [artist.id] });
      }
      if (path.pathname.endsWith('/' + artist.id)) return Response.json(artist);
      if (path.pathname.endsWith('/' + artwork.id)) return Response.json(artwork);
      return Response.json({ files: collision ? [artwork] : [] });
    });
    const move = () => service.move({ folder: source.id, fileId: artwork.id, version, destination: artist.id });
    if (expectedStatus === 200) assert.equal((await move()).id, artwork.id);
    else await assert.rejects(move, { status: expectedStatus });
    assert.equal(writes, Number(expectedStatus === 200));
  }
});

test('only the configured Access owner may start or finish full Drive consent', async () => {
  const { onRequest } = await import('../functions/api/rhea/[action].js');
  const env = {
    RHEA_FULL_DRIVE: 'true', RHEA_FULL_DRIVE_OWNER_SUB: 'owner',
    RHEA_COOKIE_KEY: 'a'.repeat(43), RHEA_MCP_KEY: 'b'.repeat(43),
    RHEA_MCP_ORIGIN: 'https://mcp.example', RHEA_MCP_APPROVAL_ORIGIN: 'https://app.example',
    RHEA_MCP_DB: {}, RHEA_MCP_CLIENTS: JSON.stringify({
      client: { label: 'Test', redirects: ['https://client.example/callback'] },
    }),
    RHEA_FULL_DRIVE_CLIENT_ID: 'full.apps.googleusercontent.com', RHEA_FULL_DRIVE_CLIENT_SECRET: 'fixture',
  };
  assert.ok(mobileDriveConfiguration(env, 'owner'));
  assert.equal(mobileDriveConfiguration({ ...env, RHEA_MCP_TENANT_ONLY: 'true' }, 'owner'), null);
  assert.equal(mobileDriveConfiguration({ ...env, RHEA_FULL_DRIVE_OWNER_SUB: '' }, 'owner'), null);
  assert.equal(mobileDriveConfiguration(env, 'guest'), null);
  for (const action of ['mobile-drive-connect', 'mobile-drive-callback', 'mobile-drive']) {
    const response = await onRequest({ request: new Request('https://app.example/api/rhea/' + action),
      params: { action }, env, data: { cloudflareAccess: { JWT: { payload: { sub: 'guest' } } } } });
    assert.equal(response.status, 503);
    assert.equal(response.headers.has('Location'), false);
  }
});
