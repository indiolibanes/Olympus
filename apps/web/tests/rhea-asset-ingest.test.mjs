import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { onRequest } from '../functions/api/rhea/[action].js';
import { withAssetJournal } from '../asset-delivery/journal.mjs';
import { configuration, random, timestamp } from '../src/rhea/mcp/security.mjs';
import { driveLinks } from '../src/rhea/mcp/drive-link.mjs';
import { folderType } from '../src/rhea/drive-files.mjs';

const owner = 'fixture-owner';
const account = 'fixture-drive';
const content = new Uint8Array(2 * 1024 ** 2 + 9).fill(38);

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  for (const name of ['0001_gateway.sql', '0002_proposals.sql', '0003_drive_links.sql', '0005_mcp_security.sql', '0007_asset_delivery.sql'])
    sqlite.exec(readFileSync(new URL('../mcp-gateway/' + name, import.meta.url), 'utf8'));
  const db = {
    prepare: sql => ({ bind: (...args) => ({
      first: async () => sqlite.prepare(sql).get(...args) ?? null,
      run: async () => ({ meta: { changes: sqlite.prepare(sql).run(...args).changes } }),
    }) }),
    batch: rows => Promise.all(rows.map(row => row.run())),
  };
  const env = {
    RHEA_DRIVE_PERSISTENCE: 'true', RHEA_GOOGLE_CLIENT_ID: 'fixture.apps.googleusercontent.com',
    RHEA_GOOGLE_CLIENT_SECRET: 'fixture-secret', RHEA_COOKIE_KEY: random(),
    RHEA_MCP_ORIGIN: 'https://mcp.example.test', RHEA_MCP_APPROVAL_ORIGIN: 'https://private.example.test',
    RHEA_MCP_KEY: random(), RHEA_MCP_DB: db, RHEA_MCP_CLIENTS: JSON.stringify({
      claude: { provider: 'claude', label: 'Claude', redirects: ['https://claude.ai/api/mcp/auth_callback'] },
    }),
    RHEA_ASSET_IMPORT_ENABLED: 'true', RHEA_ASSET_IMPORT_OWNER_SUB: owner,
    RHEA_ASSET_OPENAI_API_KEY: 'fixture-openai', RHEA_ASSET_ANTHROPIC_API_KEY: 'fixture-claude',
  };
  return { env, sqlite, db };
}
const request = (env, input, { actor = owner, destination = account } = {}) => onRequest({
  env, data: { cloudflareAccess: { JWT: { payload: { sub: actor } } } }, params: { action: 'asset-ingest' },
  request: new Request('https://private.example.test/api/rhea/asset-ingest', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rhea-Account': destination },
    body: JSON.stringify(input),
  }),
});

function fakeProviders(t) {
  const directory = (id, name, parent) => ({ id, name, parents: [parent], mimeType: folderType, trashed: false, ownedByMe: true });
  const root = { ...directory('work-root', 'RHEA', 'google-root'), appProperties: { rheaWorkspace: 'folder' } };
  const files = new Map([[root.id, root]]);
  const sessions = new Map();
  const ranges = [];
  let sequence = 0;
  let providerRequests = 0;
  let loseFinal = false;
  let hideProviders = false;
  const replace = globalThis.fetch;
  t.after(() => { globalThis.fetch = replace; });

  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'api.openai.com' || url.hostname === 'api.anthropic.com') {
      providerRequests++;
      if (hideProviders) return Response.json({}, { status: 404 });
      if (url.pathname.endsWith('/content')) return new Response(content);
      const id = url.pathname.split('/').at(-1);
      if (url.hostname === 'api.openai.com') {
        return Response.json({ id, container_id: 'fixture-container', source: id === 'attached' ? 'user' : 'assistant',
          path: '/mnt/data/example.glb.gz', bytes: content.length });
      }
      return Response.json({ id, filename: 'example.glb.gz', size_bytes: content.length, downloadable: id !== 'attached' });
    }
    assert.equal(url.hostname, 'www.googleapis.com');
    assert.equal(options.headers.Authorization, 'Bearer fixture-drive-token');
    const path = url.pathname.replace(/^\/upload/, '');
    if (path.endsWith('/generateIds')) return Response.json({ ids: ['file-' + ++sequence] });

    if (url.pathname.startsWith('/upload/') && options.method === 'PUT') {
      const id = url.searchParams.get('upload_id');
      const entry = sessions.get(id);
      assert.ok(entry);
      const range = options.headers['Content-Range'];
      ranges.push(range);
      if (range.startsWith('bytes */')) {
        if (files.has(id)) return Response.json(files.get(id));
        return new Response(null, { status: 308, headers: entry.offset ? { Range: 'bytes=0-' + (entry.offset - 1) } : {} });
      }
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
      const first = Number(match[1]), last = Number(match[2]);
      assert.equal(first, entry.offset);
      assert.deepEqual(new Uint8Array(options.body), content.slice(first, last + 1));
      entry.offset = last + 1;
      if (entry.offset < content.length) return new Response(null, { status: 308, headers: { Range: 'bytes=0-' + last } });
      const file = { ...entry.file, size: String(content.length), trashed: false, ownedByMe: true };
      files.set(id, file);
      if (loseFinal) {
        loseFinal = false;
        throw new Error('Network failed after Drive stored the file');
      }
      return Response.json(file);
    }
    if (options.method === 'POST') {
      const data = JSON.parse(options.body);
      if (url.pathname.startsWith('/upload/')) {
        sessions.set(data.id, { file: data, offset: 0 });
        return new Response(null, { headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=' + data.id } });
      }
      const file = { ...directory('folder-' + ++sequence, data.name, data.parents[0]), appProperties: data.appProperties };
      files.set(file.id, file);
      return Response.json(file);
    }
    if (path.endsWith('/files')) {
      const filter = url.searchParams.get('q');
      const [, parent] = /^'([^']+)' in parents/.exec(filter);
      const names = [...filter.matchAll(/(?:\(| or | and )name = '([^']+)'/g)].map(match => match[1]);
      return Response.json({ files: [...files.values()].filter(file =>
        file.parents[0] === (parent === 'root' ? 'google-root' : parent) && (!names.length || names.includes(file.name))) });
    }
    const file = files.get(path.split('/').at(-1));
    return file ? Response.json(file) : Response.json({}, { status: 404 });
  };
  return { files, ranges, countProviderCalls: () => providerRequests,
    loseFinal: () => { loseFinal = true; }, hideProviders: () => { hideProviders = true; } };
}

test('asset intake checks owner and account, recovers committed bytes and honours deletion', async t => {
  const { env } = fixture(t);
  const links = driveLinks(configuration(env));
  assert.ok(links);
  assert.ok(await links.connect(owner, { account, name: 'Example', token: 'fixture-drive-token', exp: timestamp() + 600 }, 'fixture-refresh'));
  const upstream = fakeProviders(t);
  const input = { provider: 'gpt', containerId: 'fixture-container', fileId: 'fixture-artifact', project: 'Example A' };
  assert.equal((await request({ ...env, RHEA_ASSET_IMPORT_ENABLED: 'false' }, input)).status, 404);
  assert.equal((await request(env, input, { actor: 'different-owner' })).status, 403);
  assert.equal((await request(env, input, { destination: 'different-drive' })).status, 409);
  assert.equal(upstream.countProviderCalls(), 0);
  assert.equal((await request(env, { ...input, fileId: 'attached' })).status, 403);

  upstream.loseFinal();
  assert.equal((await request(env, input)).status, 503);
  const retry = await request(env, { ...input, project: 'Example B' });
  assert.equal(retry.status, 200, await retry.clone().text());
  const received = await retry.json();
  assert.equal(received.project, 'Example A');
  const asset = upstream.files.get(received.fileId);
  const project = upstream.files.get(asset.parents[0]);
  assert.equal(project.name, 'Example A');
  assert.equal(upstream.files.get(project.parents[0]).name, 'Assets');
  assert.deepEqual(upstream.ranges, ['bytes 0-2097151/2097161', 'bytes 2097152-2097160/2097161', 'bytes */2097161']);

  const claude = await request(env, { provider: 'claude', fileId: 'fixture-claude-output' });
  assert.equal(claude.status, 200, await claude.clone().text());
  const claudeFile = await claude.json();
  assert.equal(claudeFile.project, 'Sem projeto');

  upstream.files.delete(received.fileId);
  upstream.hideProviders();
  const before = upstream.countProviderCalls();
  assert.deepEqual(await (await request(env, input)).json(), received);
  assert.equal(upstream.countProviderCalls(), before);
  assert.equal(upstream.files.has(received.fileId), false);
  await links.disconnect(owner);
  assert.equal((await request(env, { ...input, fileId: 'new-output' })).status, 409);
  assert.equal(upstream.countProviderCalls(), before);
});

test('an expired lease cannot update receipts or release a replacement lease', async t => {
  const { db, sqlite } = fixture(t);
  const actor = 'fixture-scope';
  let replacement;
  let releaseReplacement;
  const holdReplacement = new Promise(resolve => { releaseReplacement = resolve; });
  await withAssetJournal(db, actor, async (first) => {
    await assert.rejects(withAssetJournal(db, actor, () => assert.fail()), { code: 'asset_busy' });
    sqlite.prepare('UPDATE rhea_asset_leases SET expires=0 WHERE owner=?').run(actor);
    await new Promise((resolve, reject) => {
      replacement = withAssetJournal(db, actor, async (second) => {
        resolve();
        await holdReplacement;
        await second.put({ owner: actor, id: 'example', state: 'pending' });
        assert.equal((await second.get(actor, 'example')).state, 'pending');
      });
      void replacement.catch(reject);
    });
    await assert.rejects(first.put({ owner: actor, id: 'example', state: 'sent' }), { code: 'asset_lease_lost' });
  });
  try {
    await assert.rejects(withAssetJournal(db, actor, () => assert.fail()), { code: 'asset_busy' });
  } finally {
    releaseReplacement();
    await replacement;
  }
});
