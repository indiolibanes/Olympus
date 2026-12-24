import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changePassword, createVault, maxItemBytes, normalizeRecovery, openBody, openMeta, passwordProblem, recoveryCode, renewRecovery, sealItem,
  unlockVault,
} from '../src/rhea/arca/crypto.mjs';
import { onRequest } from '../functions/api/rhea/arca.js';
import { driveFiles, folderType } from '../src/rhea/drive-files.mjs';

const encoder = new TextEncoder();
const text = bytes => new TextDecoder().decode(bytes);
const rounds = 1000; // Fast derivation for the browser-side tests only.

test('the vault opens with the password or the recovery code, and with nothing else', async () => {
  const { header, key, recovery } = await createVault('frase longa de teste', rounds);
  const sealed = await sealItem(key, 'id-1', { kind: 'text', title: 'Console', size: 6 }, encoder.encode('s3cret'));
  for (const secret of ['frase longa de teste', recovery, recovery.toLowerCase().replaceAll('-', ' ')]) {
    const opened = await unlockVault(header, secret);
    assert.equal((await openMeta(opened, 'id-1', sealed.meta)).title, 'Console');
    assert.equal(text(await openBody(opened, 'id-1', sealed.body)), 's3cret');
  }
  await assert.rejects(unlockVault(header, 'outra frase qualquer'), /incorretos/);
  const stored = JSON.stringify(header);
  assert.ok(!stored.includes('frase') && !stored.includes(recovery));
});

test('an item cannot be swapped for another or altered', async () => {
  const { key } = await createVault('frase longa de teste', rounds);
  const sealed = await sealItem(key, 'id-1', { kind: 'text', title: 'a', size: 1 }, encoder.encode('a'));
  await assert.rejects(openBody(key, 'id-2', sealed.body));
  await assert.rejects(openMeta(key, 'id-2', sealed.meta));
  const altered = Uint8Array.from(sealed.body);
  altered[altered.length - 1] ^= 1;
  await assert.rejects(openBody(key, 'id-1', altered));
});

test('changing the password keeps items and the recovery code', async () => {
  const { header, key, recovery } = await createVault('frase longa de teste', rounds);
  const sealed = await sealItem(key, 'id-1', { kind: 'text', title: 'a', size: 1 }, encoder.encode('a'));
  const next = await changePassword(header, recovery, 'uma nova frase bem longa', rounds);
  assert.equal(next.revision, 2);
  assert.deepEqual(next.recovery, header.recovery);
  await assert.rejects(unlockVault(next, 'frase longa de teste'));
  assert.equal(text(await openBody(await unlockVault(next, 'uma nova frase bem longa'), 'id-1', sealed.body)), 'a');
});

test('a new recovery code replaces the old one', async () => {
  const { header, recovery } = await createVault('frase longa de teste', rounds);
  const next = await renewRecovery(header, 'frase longa de teste', rounds);
  await unlockVault(next.header, next.recovery);
  await unlockVault(next.header, 'frase longa de teste');
  await assert.rejects(unlockVault(next.header, recovery));
});

test('weak passwords are refused and recovery codes are well formed', () => {
  assert.match(passwordProblem('curta', 'curta'), /12/);
  assert.ok(passwordProblem('aaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaa'));
  assert.ok(passwordProblem('frase longa de teste', 'frase longa de testx'));
  assert.equal(passwordProblem('frase longa de teste', 'frase longa de teste'), null);
  const code = recoveryCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(normalizeRecovery(code), code);
  assert.equal(normalizeRecovery('frase longa de teste'), null);
});

// ── Storage function against a synthetic Drive ──────────────────────────────
const cookieKey = 'k'.repeat(43);
const env = { RHEA_GOOGLE_CLIENT_ID: 'synthetic.apps.googleusercontent.com', RHEA_GOOGLE_CLIENT_SECRET: 'synthetic-secret', RHEA_COOKIE_KEY: cookieKey };
const sub = 'synthetic-actor';
const b64url = bytes => Buffer.from(bytes).toString('base64url');

async function sessionCookie() {
  const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', encoder.encode(cookieKey)), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const value = { sub, token: 'synthetic-token', account: 'account-1', name: 'pessoa@example.invalid', exp: Math.floor(Date.now() / 1000) + 600 };
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('drive') }, key, encoder.encode(JSON.stringify(value)));
  return '__Host-rhea-drive=' + b64url(iv) + '.' + b64url(new Uint8Array(data));
}

function fakeDrive() {
  const files = new Map();
  const uploads = new Map();
  let count = 0;
  const add = (meta, content = new Uint8Array()) => {
    const id = 'synthetic-' + String(++count).padStart(6, '0');
    files.set(id, { id, trashed: false, ownedByMe: true, parents: ['root-folder-id'], createdTime: new Date(count).toISOString(),
      ...meta, size: String(content.byteLength), content });
    return id;
  };
  const visible = ({ content, ...file }) => file;
  async function fetcher(input, options = {}) {
    const url = new URL(input);
    assert.equal(options.headers.Authorization, 'Bearer synthetic-token');
    const method = options.method ?? 'GET';
    if (url.pathname.startsWith('/upload/')) {
      if (method === 'POST') {
        const ticket = String(++count);
        uploads.set(ticket, JSON.parse(options.body));
        return new Response(null, { headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=' + ticket } });
      }
      if (method === 'PUT') {
        const content = new Uint8Array(options.body);
        const id = add(uploads.get(url.searchParams.get('upload_id')), content);
        return Response.json({ id, size: String(content.byteLength) });
      }
      const file = files.get(url.pathname.split('/').pop());
      file.content = new Uint8Array(options.body);
      file.size = String(file.content.byteLength);
      return Response.json({ id: file.id });
    }
    const id = url.pathname.split('/')[4];
    if (!id && method === 'POST') return Response.json({ id: add(JSON.parse(options.body)) });
    if (!id) {
      const q = url.searchParams.get('q');
      const parent = /^'([^']+)' in parents/.exec(q)?.[1];
      const names = [...q.matchAll(/name = '([^']+)'/g)].map(match => match[1]);
      const found = [...files.values()].filter(file => !file.trashed &&
        (!parent || file.parents[0] === (parent === 'root' ? 'root-folder-id' : parent)) &&
        (!names.length || names.includes(file.name)));
      return Response.json({ files: found.map(visible) });
    }
    const file = files.get(id);
    if (!file) return new Response('{}', { status: 404 });
    if (method === 'PATCH') { Object.assign(file, JSON.parse(options.body)); return Response.json(visible(file)); }
    if (url.searchParams.get('alt') === 'media') return new Response(file.content);
    return Response.json(visible(file));
  }
  return { files, fetcher, add };
}

async function harness(t) {
  const drive = fakeDrive();
  t.mock.method(globalThis, 'fetch', drive.fetcher);
  const cookie = await sessionCookie();
  const call = async (query, { method = 'GET', body, headers = {}, account = 'account-1', signedIn = true } = {}) => onRequest({
    env, data: { cloudflareAccess: { JWT: { payload: { sub } } } },
    request: new Request('https://olympus.example.invalid/api/rhea/arca' + query, { method, body,
      headers: { ...(signedIn ? { Cookie: cookie } : {}), ...(account ? { 'X-Rhea-Account': account } : {}), ...headers } }),
  });
  return { drive, call };
}
const header = () => ({ v: 1, revision: 1, iterations: 600_000, password: { salt: 'AAAA', data: 'BBBB' }, recovery: { salt: 'CCCC', data: 'DDDD' } });
const itemKey = '11111111-2222-4333-8444-555555555555';

test('a signed-out Drive is reported, never written to', async t => {
  const { call, drive } = await harness(t);
  assert.deepEqual(await (await call('', { signedIn: false, account: null })).json(), { connected: false });
  assert.equal((await call('?vault', { method: 'POST', body: JSON.stringify(header()), signedIn: false })).status, 401);
  assert.equal(drive.files.size, 0);
});

test('items are stored as received, listed, read back and moved to the trash', async t => {
  const { call, drive } = await harness(t);
  assert.equal((await call('?key=' + itemKey, { method: 'POST', body: new Uint8Array(40), headers: { 'X-Arca-Meta': 'AAAA' } })).status, 409);
  assert.equal((await call('?vault', { method: 'POST', body: JSON.stringify(header()) })).status, 201);
  assert.equal((await call('?vault', { method: 'POST', body: JSON.stringify(header()) })).status, 409);

  const cipher = crypto.getRandomValues(new Uint8Array(64));
  const added = await call('?key=' + itemKey, { method: 'POST', body: cipher, headers: { 'X-Arca-Meta': 'bWV0YQ==' } });
  assert.equal(added.status, 201);
  const { id } = await added.json();
  const listing = await (await call('')).json();
  assert.equal(listing.vault.revision, 1);
  assert.deepEqual(listing.items.map(item => [item.id, item.key, item.meta]), [[id, itemKey, 'bWV0YQ==']]);
  assert.deepEqual(new Uint8Array(await (await call('?item=' + id)).arrayBuffer()), cipher);

  assert.equal((await call('?item=' + id, { method: 'DELETE' })).status, 204);
  assert.equal(drive.files.get(id).trashed, true);
  assert.deepEqual((await (await call('')).json()).items, []);
});

test('writes require the listed account, a valid item and the size limit', async t => {
  const { call, drive } = await harness(t);
  await call('?vault', { method: 'POST', body: JSON.stringify(header()) });
  const before = drive.files.size;
  const post = (query, options) => call(query, { method: 'POST', body: new Uint8Array(64), headers: { 'X-Arca-Meta': 'AAAA' }, ...options });
  assert.equal((await post('?key=' + itemKey, { account: 'account-2' })).status, 409);
  assert.equal((await post('?key=' + itemKey, { account: null })).status, 409);
  assert.equal((await post('?key=not-a-uuid')).status, 400);
  assert.equal((await post('?key=' + itemKey, { body: new Uint8Array(maxItemBytes + 29) })).status, 413);
  assert.equal(drive.files.size, before);
});

test('only Arca items can be read or removed through the function', async t => {
  const { call, drive } = await harness(t);
  await call('?vault', { method: 'POST', body: JSON.stringify(header()) });
  const outside = drive.add({ name: 'document.txt', appProperties: {} }, encoder.encode('unrelated'));
  assert.equal((await call('?item=' + outside)).status, 404);
  assert.equal((await call('?item=' + outside, { method: 'DELETE' })).status, 404);
  assert.equal(drive.files.get(outside).trashed, false);
});

test('a vault update cannot skip a revision, replace both slots or weaken the derivation', async t => {
  const { call } = await harness(t);
  await call('?vault', { method: 'POST', body: JSON.stringify(header()) });
  const put = next => call('?vault', { method: 'PUT', body: JSON.stringify(next) });
  assert.equal((await put({ ...header(), revision: 3 })).status, 409);
  const other = { salt: 'EEEE', data: 'FFFF' };
  assert.equal((await put({ ...header(), revision: 2, password: other, recovery: other })).status, 400);
  assert.equal((await put({ ...header(), revision: 2, iterations: 1 })).status, 400);
  assert.equal((await put({ ...header(), revision: 2, password: { salt: 'EEEE', data: 'FFFF' } })).status, 200);
  assert.equal((await (await call('')).json()).vault.password.salt, 'EEEE');
});

test('a moved Arca folder is reported instead of starting an empty vault', async t => {
  const { call, drive } = await harness(t);
  await call('?vault', { method: 'POST', body: JSON.stringify(header()) });
  const folder = [...drive.files.values()].find(file => file.mimeType === folderType);
  folder.parents = ['somewhere-else'];
  const response = await call('');
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'moved_folder');
});

test('the Olympus workspace and the MCP tools cannot reach Arca files', async t => {
  const { call, drive } = await harness(t);
  const root = drive.add({ name: 'Olympus', mimeType: folderType, appProperties: { rheaWorkspace: 'folder' } });
  const inside = drive.add({ name: 'nota.txt', parents: [root] }, encoder.encode('workspace'));
  await call('?vault', { method: 'POST', body: JSON.stringify(header()) });
  const added = await (await call('?key=' + itemKey, { method: 'POST', body: new Uint8Array(64), headers: { 'X-Arca-Meta': 'AAAA' } })).json();
  const folder = [...drive.files.values()].find(file => file.name === 'Olympus Arca');
  for (const mcp of [false, true]) {
    const workspace = driveFiles('synthetic-token', drive.fetcher, { mcp });
    // Positive control: a file under the workspace root is reachable in this same fake.
    assert.equal((await workspace.authorize(inside)).file.id, inside);
    for (const id of [added.id, folder.id]) await assert.rejects(workspace.authorize(id), { status: 404 });
  }
});
