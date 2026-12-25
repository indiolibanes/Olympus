import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { illustrationAccess, previewGrants, setPreviewGrant } from '../src/rhea/mcp/illustrations.mjs';
import { fullDriveLinks, fullDriveScope } from '../src/rhea/mcp/drive-link.mjs';
import { configuration, digest, names } from '../src/rhea/mcp/security.mjs';
import { driveLinks } from '../src/rhea/mcp/drive-link.mjs';
import { privateMcp } from '../src/rhea/mcp/private.mjs';
import { fetchGateway } from '../src/rhea/mcp/rhea-mcp.mjs';

const folder = 'application/vnd.google-apps.folder';
const png = new Uint8Array([137, 80, 78, 71]);
const grant = { id: 'grant-fixture', actor: 'owner-fixture', account: 'account-fixture', scope: 'rhea:read' };
const env = { RHEA_FULL_DRIVE: 'true', RHEA_FULL_DRIVE_OWNER_SUB: grant.actor,
  RHEA_FULL_DRIVE_CLIENT_ID: 'fixture.apps.googleusercontent.com', RHEA_FULL_DRIVE_CLIENT_SECRET: 'synthetic' };

function database(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const name of ['0001_gateway.sql', '0002_proposals.sql', '0003_drive_links.sql', '0005_mcp_security.sql',
    '0006_full_drive_links.sql', '0009_illustration_previews.sql']) {
    sql.exec(readFileSync(new URL('../mcp-gateway/' + name, import.meta.url), 'utf8'));
  }
  return {
    prepare: query => ({ bind: (...values) => ({
      all: async () => ({ results: sql.prepare(query).all(...values) }),
      first: async () => sql.prepare(query).get(...values) ?? null,
      run: () => ({ meta: { changes: sql.prepare(query).run(...values).changes } }),
    }) }),
    async batch(items) {
      sql.exec('BEGIN');
      try { const result = items.map(item => item.run()); sql.exec('COMMIT'); return result; }
      catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
  };
}

const config = db => ({ db, names: names(), policy: { configured: true, mode: 'private', owners: [grant.actor] } });

test('illustration access is off until the owner allows that exact connection', async t => {
  const db = database(t);
  const cfg = config(db);
  assert.equal(await illustrationAccess(env, cfg, grant), null);
  await setPreviewGrant(db, grant.actor, grant.id, true);
  assert.deepEqual((await illustrationAccess(env, cfg, grant)).tools.map(tool => tool.name),
    ['iris_search_illustrations', 'iris_preview_illustration']);
  assert.equal(await illustrationAccess(env, cfg, { ...grant, id: 'another-grant' }), null);
  assert.equal(await illustrationAccess(env, cfg, { ...grant, actor: 'someone-else' }), null);
  assert.equal(await illustrationAccess({ ...env, RHEA_FULL_DRIVE: 'false' }, cfg, grant), null);
  assert.equal(await illustrationAccess({ ...env, RHEA_MCP_TENANT_ONLY: 'true' }, cfg, grant), null);
  await setPreviewGrant(db, grant.actor, grant.id, false);
  assert.equal(await illustrationAccess(env, cfg, grant), null);
});

test('a database without the permission table keeps previews off', async () => {
  const db = { prepare: () => { throw new Error('no such table'); } };
  assert.equal((await previewGrants(db, grant.actor)).size, 0);
});

test('the gateway publishes the iris tool names unchanged', () => {
  assert.equal(names('relay').publicTool('iris_preview_illustration'), 'iris_preview_illustration');
  assert.equal(names('relay').internalTool('iris_preview_illustration'), 'iris_preview_illustration');
});

// Illusts/Portfolio/inside.png is in the library; outside.png is a sibling of Illusts.
function syntheticDrive(calls) {
  const make = (id, name, parent, mimeType = 'image/png') => ({ id, name, parents: [parent], mimeType, trashed: false, size: '4',
    imageMediaMetadata: { width: 1080, height: 2400 }, capabilities: { canDownload: true },
    thumbnailLink: 'https://lh3.googleusercontent.com/thumb-' + id + '=s220' });
  const files = new Map([
    make('illusts-root', 'Illusts', 'my-drive', folder),
    make('portfolio-folder', 'Portfolio', 'illusts-root', folder),
    make('inside-image', 'art inside.png', 'portfolio-folder'),
    make('outside-image', 'art outside.png', 'my-drive'),
  ].map(file => [file.id, file]));
  return async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method ?? 'GET';
    calls.push(method + ' ' + url.host);
    if (url.host === 'lh3.googleusercontent.com') {
      assert.match(url.pathname, /=s768$/);
      return new Response(png, { headers: { 'Content-Type': 'image/png' } });
    }
    assert.equal(method, 'GET');
    const id = url.pathname.split('/')[4];
    if (id) return files.has(id) ? Response.json(files.get(id)) : new Response('{}', { status: 404 });
    const q = url.searchParams.get('q');
    let found = [...files.values()];
    const parent = /^'([^']+)' in parents/.exec(q)?.[1];
    if (parent) found = found.filter(file => file.parents[0] === parent);
    if (q.startsWith("name = 'Illusts'")) found = [files.get('illusts-root')];
    if (q.startsWith('name contains')) found = found.filter(file => file.name.startsWith('art'));
    if (q.includes("mimeType = '" + folder + "' and") && parent) found = found.filter(file => file.mimeType === folder);
    return Response.json({ files: found });
  };
}

async function connected(t) {
  const db = database(t);
  const cfg = { ...config(db), secret: 'k'.repeat(43) };
  const links = fullDriveLinks({ ...cfg, persistent: true, google: { clientId: env.RHEA_FULL_DRIVE_CLIENT_ID, clientSecret: 'synthetic' } });
  await links.connect(grant.actor, { account: grant.account, token: 'synthetic-token', name: 'Fixture',
    exp: Math.floor(Date.now() / 1000) + 3000 }, 'synthetic-refresh');
  await setPreviewGrant(db, grant.actor, grant.id, true);
  const calls = [];
  return { db, cfg, calls, library: await illustrationAccess(env, cfg, grant, syntheticDrive(calls)) };
}

test('search and preview stay inside Illusts and only read', async t => {
  const { library, calls } = await connected(t);
  const top = await library.call('iris_search_illustrations', {});
  assert.deepEqual(top.items.map(item => item.id), ['portfolio-folder']);
  const found = await library.call('iris_search_illustrations', { name: 'art' });
  assert.deepEqual(found.items.map(item => [item.id, item.width, item.height]), [['inside-image', 1080, 2400]]);
  const shown = await library.call('iris_preview_illustration', { file_id: 'inside-image' });
  assert.equal(shown.image.mimeType, 'image/png');
  assert.equal(shown.image.data, Buffer.from(png).toString('base64'));
  assert.ok(!JSON.stringify(shown.info).includes('googleusercontent'));
  await assert.rejects(library.call('iris_preview_illustration', { file_id: 'outside-image' }), { status: 404 });
  await assert.rejects(library.call('iris_search_illustrations', { folder_id: 'my-drive' }), { status: 404 });
  assert.ok(calls.every(call => call.startsWith('GET ')));
});

test('switching the permission off stops an instance already built', async t => {
  const { library, db } = await connected(t);
  await setPreviewGrant(db, grant.actor, grant.id, false);
  await assert.rejects(library.call('iris_search_illustrations', {}), { status: 403 });
});

test('the owner switches a connection on in Olympus and the gateway returns an image to it', async t => {
  const origin = 'https://mcp.example.test', approval = 'https://app.example.test';
  const callback = 'https://assistant.example.test/callback', resource = origin + '/mcp';
  const key = 'k'.repeat(43), verifier = 'v'.repeat(64), actor = grant.actor;
  const full = { ...env, RHEA_COOKIE_KEY: key, RHEA_DRIVE_PERSISTENCE: 'true',
    RHEA_GOOGLE_CLIENT_ID: 'workspace.apps.googleusercontent.com', RHEA_GOOGLE_CLIENT_SECRET: 'synthetic',
    RHEA_MCP_ORIGIN: origin, RHEA_MCP_APPROVAL_ORIGIN: approval, RHEA_MCP_KEY: key, RHEA_MCP_DB: database(t),
    RHEA_MCP_ACCESS_POLICY: JSON.stringify({ owners: [actor] }),
    RHEA_MCP_CLIENTS: JSON.stringify({ claude: { provider: 'claude', label: 'Synthetic', redirects: [callback] } }) };
  const cfg = configuration(full);
  const session = { token: 'synthetic-token', name: 'Fixture', account: grant.account, exp: Math.floor(Date.now() / 1000) + 3000 };
  assert.equal(await driveLinks(cfg).connect(actor, session, 'synthetic-refresh'), true);
  await fullDriveLinks({ ...cfg, persistent: true, google: { clientId: env.RHEA_FULL_DRIVE_CLIENT_ID, clientSecret: 'synthetic' } })
    .connect(actor, session, 'synthetic-refresh');
  const linked = (await driveLinks(cfg).session(actor)).session;

  const app = privateMcp(full, approval);
  const nonce = await app.start(actor, { client: 'claude' });
  const begin = await fetchGateway(new Request(origin + '/authorize?' + new URLSearchParams({ response_type: 'code', client_id: 'claude',
    redirect_uri: callback, state: 'synthetic-state', code_challenge_method: 'S256', code_challenge: await digest(verifier),
    resource, scope: 'rhea:read' })), full);
  const request = new URL(begin.headers.get('Location')).searchParams.get('mcp_request');
  const review = await app.review(request, actor, linked, nonce);
  const consent = await app.approve({ id: request, accepted: true, proof: review.proof }, actor, linked, nonce);
  const token = await (await fetchGateway(new Request(origin + '/token', { method: 'POST', body: new URLSearchParams({
    grant_type: 'authorization_code', client_id: 'claude', redirect_uri: callback, resource,
    code: new URL(consent.callback).searchParams.get('code'), code_verifier: verifier }) }), full)).json();

  const drive = syntheticDrive([]);
  const rpc = async (method, params) => (await (await fetchGateway(new Request(resource, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token.access_token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }), full, drive)).json()).result;
  const listed = async () => (await rpc('tools/list', {})).tools.some(tool => tool.name === 'iris_preview_illustration');

  const [connection] = (await app.state(actor)).grants;
  assert.equal(connection.previews, false);
  assert.equal(await listed(), false);
  assert.equal(await app.previews(connection.id, 'someone-else', true), null);
  assert.deepEqual(await app.previews(connection.id, actor, true), { allowed: true });
  assert.equal(await listed(), true);

  const shown = await rpc('tools/call', { name: 'iris_preview_illustration', arguments: { file_id: 'inside-image' } });
  assert.equal(shown.content[0].type, 'image');
  assert.equal(shown.structuredContent, undefined);
  assert.equal(JSON.parse(shown.content[1].text).width, 1080);
  const refused = await rpc('tools/call', { name: 'iris_preview_illustration', arguments: { file_id: 'outside-image' } });
  assert.equal(refused.isError, true);
});
