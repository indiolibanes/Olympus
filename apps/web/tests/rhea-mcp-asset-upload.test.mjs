import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { folderType } from '../src/rhea/drive-files.mjs';
import { assetLimit, assetPlan, bufferedImportLimit, fetchImport } from '../src/rhea/mcp/asset-upload.mjs';
import { driveLinks } from '../src/rhea/mcp/drive-link.mjs';
import { privateMcp } from '../src/rhea/mcp/private.mjs';
import { fetchGateway } from '../src/rhea/mcp/rhea-mcp.mjs';
import { configuration, digest, random, timestamp } from '../src/rhea/mcp/security.mjs';

const origin = 'https://mcp.rhea.test';
const approval = 'https://private.rhea.test';
const resource = origin + '/mcp';
const callback = 'https://client.rhea.test/callback';
const verifier = 'Z'.repeat(50);
const actor = 'private-user';
const readOrganize = 'rhea:read rhea:organize';
const organizeUpload = 'rhea:read rhea:organize rhea:upload';
const md5 = value => createHash('md5').update(value).digest('hex');

function database(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const name of ['0001_gateway.sql', '0002_proposals.sql', '0003_drive_links.sql', '0005_mcp_security.sql', '0008_asset_uploads.sql']) {
    sql.exec(readFileSync(new URL('../mcp-gateway/' + name, import.meta.url), 'utf8'));
  }
  return {
    sql,
    prepare(query) {
      return { bind(...values) {
        const statement = sql.prepare(query);
        return {
          first: async () => statement.get(...values) ?? null,
          run: () => ({ meta: { changes: statement.run(...values).changes } }),
          all: async () => ({ results: statement.all(...values) }),
        };
      } };
    },
    async batch(items) {
      sql.exec('BEGIN');
      try {
        const result = items.map(item => item.run());
        sql.exec('COMMIT');
        return result;
      }
      catch (error) { sql.exec('ROLLBACK'); throw error; }
    },
  };
}

// An in-memory Drive: folders, resumable uploads, md5 checksums and the trash, plus the OAuth token endpoint.
function syntheticDrive() {
  const files = new Map();
  const sessions = new Map();
  const downloads = new Map();
  let sequence = 0;
  const add = entry => {
    const file = { id: entry.id ?? 'file-' + String(++sequence).padStart(4, '0'), trashed: false, ownedByMe: true, ...entry };
    files.set(file.id, file);
    return file;
  };
  add({ id: 'rhea-root', name: 'Olympus', mimeType: folderType, parents: ['my-drive'], appProperties: { rheaWorkspace: 'folder' } });
  const view = file => Object.fromEntries(Object.entries(file).filter(([key]) => key !== 'bytes'));
  const fetcher = async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method ?? 'GET';
    if (downloads.has(url.href)) return downloads.get(url.href)();
    if (url.origin === 'https://oauth2.googleapis.com') {
      return Response.json({ access_token: 'synthetic-access', expires_in: 3600 });
    }
    assert.equal(url.origin, 'https://www.googleapis.com');
    if (url.pathname.startsWith('/upload/')) {
      if (method === 'POST') {
        const id = 'session-' + ++sequence;
        sessions.set(id, JSON.parse(options.body));
        return new Response(null, { status: 200, headers: { Location: url.origin + url.pathname + '?upload_id=' + id } });
      }
      const metadata = sessions.get(url.searchParams.get('upload_id'));
      const bytes = Buffer.from(await new Response(options.body).arrayBuffer());
      return Response.json(view(add({ ...metadata, bytes, size: String(bytes.length), md5Checksum: md5(bytes) })));
    }
    if (url.pathname === '/drive/v3/files' && method === 'POST') return Response.json(view(add(JSON.parse(options.body))));
    if (url.pathname === '/drive/v3/files') {
      const q = url.searchParams.get('q');
      const parent = /'([^']+)' in parents/.exec(q)[1];
      const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1];
      const found = [...files.values()].filter(file => !file.trashed && (parent === 'root' ?
        file.parents[0] === 'my-drive' && file.mimeType === folderType && q.includes("name = '" + file.name + "'") :
        file.parents[0] === parent && (name == null || file.name === name)));
      return Response.json({ files: found.map(view) });
    }
    const file = files.get(url.pathname.split('/').at(-1));
    if (!file) return Response.json({}, { status: 404 });
    if (method === 'PATCH') Object.assign(file, JSON.parse(options.body));
    return Response.json(view(file));
  };
  const at = path => path.split('/').reduce((parent, name) => [...files.values()]
    .find(file => !file.trashed && file.parents[0] === parent?.id && file.name === name), files.get('rhea-root'));
  return { fetcher, files, downloads, add, at };
}

async function setup(t, { upload = true } = {}) {
  const env = {
    RHEA_DRIVE_PERSISTENCE: 'true', RHEA_GOOGLE_CLIENT_ID: 'synthetic.apps.googleusercontent.com',
    RHEA_GOOGLE_CLIENT_SECRET: 'synthetic-client-secret', RHEA_MCP_ORIGIN: origin, RHEA_MCP_APPROVAL_ORIGIN: approval,
    RHEA_MCP_KEY: random(), RHEA_MCP_DB: database(t), RHEA_MCP_ACCESS_POLICY: JSON.stringify({ owners: [actor] }),
    RHEA_MCP_CLIENTS: JSON.stringify({
      claude: { provider: 'claude', label: 'Synthetic sandbox client', redirects: [callback], organize: true, upload },
      chat: { provider: 'gpt', label: 'Synthetic chat client', redirects: [callback], propose: true, organize: true, upload },
    }),
  };
  const drive = syntheticDrive();
  const links = driveLinks(configuration(env));
  const temporary = { token: 'synthetic-access', name: 'Synthetic account', account: 'mock-google-account', exp: timestamp() + 1400 };
  assert.equal(await links.connect(actor, temporary, 'synthetic-refresh'), true);
  const { session } = await links.session(actor);
  return { env, drive, session };
}

async function connect({ env, session }, client, decision, scope = 'rhea:read') {
  const app = privateMcp(env, approval);
  const nonce = await app.start(actor, { client });
  const begin = await fetchGateway(new Request(origin + '/authorize?' + new URLSearchParams({ response_type: 'code',
    client_id: client, redirect_uri: callback, state: 'synthetic-state', code_challenge_method: 'S256',
    code_challenge: await digest(verifier), resource, scope })), env);
  assert.equal(begin.status, 303);
  const id = new URL(begin.headers.get('Location')).searchParams.get('mcp_request');
  const review = await app.review(id, actor, session, nonce);
  const consent = await app.approve({ id, accepted: true, proof: review.proof, ...decision }, actor, session, nonce);
  if (!consent) return { review, consent };
  const token = await (await fetchGateway(new Request(origin + '/token', { method: 'POST', body: new URLSearchParams({
    grant_type: 'authorization_code', client_id: client, redirect_uri: callback, resource,
    code: new URL(consent.callback).searchParams.get('code'), code_verifier: verifier }) }), env)).json();
  return { review, consent, token };
}

const rpc = ({ env, drive }, token, method, params) => fetchGateway(new Request(resource, { method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }), env, drive.fetcher);
const call = async (world, token, name, args) => (await (await rpc(world, token, 'tools/call', { name, arguments: args })).json()).result;
const tools = async (world, token) => (await (await rpc(world, token, 'tools/list', {})).json()).result.tools;
const put = ({ env, drive }, url, bytes, headers = {}) => fetchGateway(new Request(url, { method: 'PUT', body: bytes,
  headers: { 'Content-Length': String(Buffer.byteLength(bytes)), ...headers } }), env, drive.fetcher);
const describe = (name, text, extra = {}) => ({ name, size: Buffer.byteLength(text), md5: md5(text), ...extra });

test('files are organized by project, kind and date, with invalid names refused', () => {
  const noon = Date.UTC(2026, 0, 2, 12);
  assert.deepEqual(assetPlan({ name: 'scene.GLB', project: 'Sophia' }, 'America/Sao_Paulo', noon).path,
    ['Assets', 'Sophia', 'Modelos 3D', '2026-01-02']);
  assert.deepEqual(assetPlan({ name: 'unknown.bin' }, 'America/Sao_Paulo', noon).path, ['Assets', 'Sem projeto', 'Outros', '2026-01-02']);
  assert.deepEqual(assetPlan({ name: 'a.png', project: 'Sophia', section: 'Palco' }, 'UTC', noon).path,
    ['Assets', 'Sophia', 'Palco', '2026-01-02']);
  assert.equal(assetPlan({ name: 'a.png' }, 'America/Sao_Paulo', Date.UTC(2026, 0, 2, 1)).path.at(-1), '2026-01-01');
  for (const input of [{ name: '../a.png' }, { name: 'a.png', project: 'x/y' }, { name: 'a.png', section: '..' }, { name: ' ' }]) {
    assert.throws(() => assetPlan(input, 'UTC'), { code: 'asset_refused' });
  }
});

test('upload is a separate consent that needs the client flag', async t => {
  const world = await setup(t);
  const metadata = await (await fetchGateway(new Request(origin + '/.well-known/oauth-authorization-server'), world.env)).json();
  assert.ok(metadata.scopes_supported.includes('rhea:upload'));

  const organizer = await connect(world, 'claude', { organize: true });
  assert.equal(organizer.review.canUpload, true);
  assert.equal(organizer.token.scope, readOrganize);
  assert.ok(!(await tools(world, organizer.token.access_token)).some(tool => /asset_upload|save_asset/.test(tool.name)));
  const denied = await rpc(world, organizer.token.access_token, 'tools/call', { name: 'rhea_request_asset_upload', arguments: {} });
  assert.equal(denied.status, 403);
  assert.ok(denied.headers.get('WWW-Authenticate').includes('scope="' + organizeUpload + '"'));

  assert.equal((await connect(world, 'claude', { upload: true, organize: true })).consent, null);
  const uploader = await connect(world, 'claude', { upload: true }, 'rhea:read rhea:propose rhea:organize rhea:upload');
  assert.equal(uploader.token.scope, organizeUpload);
  const names = (await tools(world, uploader.token.access_token)).map(tool => tool.name);
  assert.ok(names.includes('rhea_organize_files') && names.includes('rhea_request_asset_upload'));
  assert.ok(!names.includes('rhea_save_asset'));
  const status = await call(world, uploader.token.access_token, 'rhea_connection_status', {});
  assert.deepEqual(status.structuredContent.permissions, ['read', 'organize', 'upload']);

  const refresh = scope => fetchGateway(new Request(origin + '/token', { method: 'POST', body: new URLSearchParams({
    grant_type: 'refresh_token', client_id: 'claude', refresh_token: uploader.token.refresh_token, scope }) }), world.env);
  assert.equal((await (await refresh(readOrganize)).json()).scope, readOrganize);

  const chat = await connect(world, 'chat', { upload: true });
  const importTool = (await tools(world, chat.token.access_token)).find(tool => tool.name === 'rhea_save_asset');
  assert.deepEqual(importTool._meta['openai/fileParams'], ['file']);
  assert.deepEqual(importTool.inputSchema.properties.file.required, ['download_url', 'file_id']);
  assert.deepEqual(Object.keys(importTool.inputSchema.properties.file.properties), ['download_url', 'file_id', 'mime_type', 'file_name']);
});

test('a deployment without the upload flag advertises and serves nothing new', async t => {
  const world = await setup(t, { upload: false });
  const metadata = await (await fetchGateway(new Request(origin + '/.well-known/oauth-authorization-server'), world.env)).json();
  assert.deepEqual(metadata.scopes_supported, ['rhea:read', 'rhea:propose', 'rhea:organize']);
  const refused = await connect(world, 'claude', { upload: true });
  assert.equal(refused.review.canUpload, false);
  assert.equal(refused.consent, null);
  assert.equal((await put(world, origin + '/upload/' + random(), 'bytes')).status, 404);
});

test('a single-use link stores the file once under Assets and never overwrites', async t => {
  const world = await setup(t);
  const { token } = await connect(world, 'claude', { upload: true });
  const request = async (name, text) => (await call(world, token.access_token, 'rhea_request_asset_upload',
    describe(name, text, { project: 'Sophia' }))).structuredContent;

  const first = await request('stage.zip', 'synthetic bytes');
  assert.equal(first.state, 'READY');
  assert.ok(first.upload_url.startsWith(origin + '/upload/'));
  assert.equal(world.drive.files.size, 1, 'asking for a link writes nothing to Drive');
  const stored = await put(world, first.upload_url, 'synthetic bytes');
  assert.equal(stored.status, 201);
  const result = await stored.json();
  assert.match(result.path, /^Assets\/Sophia\/Pacotes\/\d{4}-\d\d-\d\d\/stage\.zip$/);
  assert.equal(world.drive.at(result.path).bytes.toString(), 'synthetic bytes');
  assert.equal((await put(world, first.upload_url, 'synthetic bytes')).status, 404, 'the link works once');

  const again = await (await put(world, (await request('stage.zip', 'synthetic bytes')).upload_url, 'synthetic bytes')).json();
  assert.equal(again.state, 'ALREADY_STORED');
  assert.equal(again.file.id, result.file.id);
  const changed = await (await put(world, (await request('stage.zip', 'other synthetic')).upload_url, 'other synthetic')).json();
  assert.match(changed.path, /stage \(2\)\.zip$/);
  assert.equal(world.drive.at(result.path).bytes.toString(), 'synthetic bytes');
});

test('wrong bytes, revoked grants and expired links store nothing', async t => {
  const world = await setup(t);
  const { token } = await connect(world, 'claude', { upload: true });
  const request = async () => (await call(world, token.access_token, 'rhea_request_asset_upload', describe('model.glb', 'expected'))).structuredContent;
  const live = () => [...world.drive.files.values()].filter(file => file.bytes && !file.trashed);

  const short = await request();
  assert.equal((await put(world, short.upload_url, 'short')).status, 400);
  assert.equal((await put(world, short.upload_url, 'exp3cted')).status, 422, 'same size, different checksum');
  assert.equal(live().length, 0);

  const expired = await request();
  world.env.RHEA_MCP_DB.sql.exec('UPDATE rhea_upload_tickets SET expires=0');
  assert.equal((await put(world, expired.upload_url, 'expected')).status, 404);

  const revoked = await request();
  const app = privateMcp(world.env, approval);
  for (const grant of (await app.state(actor)).grants) await app.revoke(grant.id, actor);
  assert.equal((await put(world, revoked.upload_url, 'expected')).status, 403);
  assert.equal(live().length, 0);
  assert.equal((await put(world, origin + '/upload/not-a-link', 'expected')).status, 404);

  const oversized = await connect(world, 'claude', { upload: true });
  const reply = await (await rpc(world, oversized.token.access_token, 'tools/call', { name: 'rhea_request_asset_upload',
    arguments: { name: 'big.bin', size: assetLimit + 1, md5: md5('x') } })).json();
  assert.equal(reply.error.code, -32602);
});

test('a ChatGPT file reference is read only from an allowed host and deduplicated', async t => {
  const world = await setup(t);
  const { token } = await connect(world, 'chat', { upload: true });
  const address = 'https://files.oaiusercontent.com/file-synthetic?sig=synthetic';
  world.drive.downloads.set(address, () => new Response('generated image', { headers: { 'Content-Type': 'image/png' } }));
  const save = url => call(world, token.access_token, 'rhea_save_asset',
    { file: { download_url: url, file_id: 'file-synthetic', file_name: 'poster.png' }, project: 'Sophia' });

  const saved = (await save(address)).structuredContent;
  assert.equal(saved.state, 'STORED');
  assert.match(saved.path, /^Assets\/Sophia\/Imagens\/\d{4}-\d\d-\d\d\/poster\.png$/);
  assert.equal(world.drive.at(saved.path).mimeType, 'image/png');
  assert.equal((await save(address)).structuredContent.state, 'ALREADY_STORED');
  assert.equal([...world.drive.files.values()].filter(file => file.bytes && !file.trashed).length, 1);

  for (const url of ['https://evil.rhea.test/x', 'http://files.oaiusercontent.com/x', 'https://oaiusercontent.com.rhea.test/x']) {
    const refused = await save(url);
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /not in the allowed list/);
  }
  world.drive.downloads.set(address, () => new Response(null, { status: 302, headers: { Location: 'https://evil.rhea.test/x' } }));
  assert.match((await save(address)).content[0].text, /did not return the file/);
});


test('unknown-length imports are bounded while 64 MiB known-length imports stay streamed', async () => {
  const address = 'https://files.oaiusercontent.com/asset';
  const hosts = ['.oaiusercontent.com'];
  const makeBody = size => {
    let remaining = size;
    const chunk = new Uint8Array(1024 * 1024);
    return new ReadableStream({ pull(controller) {
      if (!remaining) { controller.close(); return; }
      const n = Math.min(remaining, chunk.length);
      controller.enqueue(chunk.subarray(0, n));
      remaining -= n;
    } });
  };
  const bounded = await fetchImport(address, hosts, async () => new Response(makeBody(bufferedImportLimit)));
  assert.equal(bounded.size, bufferedImportLimit);
  assert.equal(bounded.body.byteLength, bufferedImportLimit);
  await assert.rejects(fetchImport(address, hosts, async () => new Response(makeBody(bufferedImportLimit + 1))),
    error => error.status === 413 && /16 MiB/.test(error.message));
  const streamed = await fetchImport(address, hosts, async () => new Response(makeBody(assetLimit), {
    headers: { 'Content-Length': String(assetLimit) },
  }));
  assert.equal(streamed.size, assetLimit);
  assert.ok(streamed.body instanceof ReadableStream);
  await streamed.body.cancel();
  await assert.rejects(fetchImport(address, hosts, async () => new Response(makeBody(1), {
    headers: { 'Content-Length': String(assetLimit + 1) },
  })), error => error.status === 413);
});
