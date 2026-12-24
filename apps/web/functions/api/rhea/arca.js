// Arca storage: opaque encrypted files in the signed-in account's Drive. The folder sits at
// the root of My Drive, outside the Olympus workspace tree, so the workspace explorer and
// the MCP tools (both confined to that tree) cannot list, read or move anything in it.
// Encryption happens in the browser (src/rhea/arca/crypto.mjs); nothing here can decrypt.
import { driveSession, driveSetupIssue } from './[action].js';
import { DriveError, driveRequest, folderType, uploadEndpoint, validId } from '../../../src/rhea/drive-files.mjs';
import { maxItemBytes } from '../../../src/rhea/arca/crypto.mjs';

const api = 'https://www.googleapis.com/drive/v3';
const folderName = 'Olympus Arca';
const vaultName = 'vault.json';
const sealOverhead = 28; // AES-GCM IV and tag.
const maxHeader = 4096;
const maxMeta = 4096;
const maxPages = 20;
const fields = 'id,name,mimeType,parents,trashed,size,modifiedTime,createdTime,description,appProperties,ownedByMe,driveId';
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin' };
const json = (data, status = 200) => Response.json(data, { status, headers });
const fail = (status, message, code) => { throw new DriveError(status, message, code); };
const quote = value => "'" + value.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'";
const query = (url, params) => url + '?' + new URLSearchParams(params);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const base64 = /^[A-Za-z0-9+/]+={0,2}$/;

function store(token) {
  const call = (url, options) => driveRequest(url, token, options);
  const read = async (url, options) => (await call(url, options)).json();
  const list = (q, extra = {}) => read(query(api + '/files', {
    q, spaces: 'drive', fields: 'nextPageToken,incompleteSearch,files(' + fields + ')', pageSize: '100', ...extra,
  }));
  const own = (file, kind) => file?.trashed === false && file.ownedByMe === true && !file.driveId && file.appProperties?.rheaArca === kind;

  async function folder() {
    const marked = "mimeType = " + quote(folderType) + " and name = " + quote(folderName) + " and trashed = false";
    const atRoot = (await list("'root' in parents and " + marked)).files ?? [];
    const found = atRoot.filter(file => own(file, 'folder'));
    if (found.length > 1) fail(409, 'Há mais de uma pasta da Arca no Meu Drive. Deixe apenas uma na raiz.', 'ambiguous_folder');
    if (found.length) return found[0];
    // Moved elsewhere: refuse rather than silently start an empty second vault.
    if (((await list(marked)).files ?? []).some(file => own(file, 'folder')))
      fail(409, 'A pasta "Olympus Arca" foi movida. Devolva-a à raiz do Meu Drive.', 'moved_folder');
    return null;
  }

  async function children(parent) {
    const files = [];
    let page = '';
    for (let count = 0; count < maxPages; count += 1) {
      const result = await list(quote(parent) + ' in parents and trashed = false', page ? { pageToken: page } : {});
      if (result.incompleteSearch) fail(503, 'O Drive devolveu uma lista incompleta. Tente novamente.');
      files.push(...(result.files ?? []));
      page = result.nextPageToken ?? '';
      if (!page) return files;
    }
    return fail(409, 'A Arca passou do limite de itens. Apague alguns pelo Google Drive.', 'too_many_items');
  }

  async function upload(metadata, bytes) {
    const start = await call(query(uploadEndpoint, { uploadType: 'resumable', fields: 'id,size' }), {
      method: 'POST', body: JSON.stringify(metadata),
      headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'application/octet-stream',
        'X-Upload-Content-Length': String(bytes.byteLength) },
    });
    const url = new URL(start.headers.get('Location') ?? api);
    if (url.origin !== 'https://www.googleapis.com' || url.pathname !== '/upload/drive/v3/files' || !url.searchParams.has('upload_id'))
      fail(502, 'O Drive não iniciou o envio.');
    // The shared 20 s default is too short for a 10 MB item on a slow link.
    const result = await read(url.href, { method: 'PUT', body: bytes, signal: AbortSignal.timeout(120_000),
      headers: { 'Content-Type': 'application/octet-stream' } });
    if (!validId(result.id) || Number(result.size) !== bytes.byteLength) fail(502, 'O Drive não confirmou o envio completo.');
    return result.id;
  }

  async function media(id) { return call(query(api + '/files/' + id, { alt: 'media' }), { signal: AbortSignal.timeout(120_000) }); }

  async function vault(files) {
    // Two tabs creating at once could leave two headers; refuse instead of guessing.
    const found = files.filter(file => file.name === vaultName && own(file, 'vault'));
    if (found.length > 1) fail(409, 'Há dois cadastros de cofre na pasta da Arca. Apague o mais novo pelo Google Drive.', 'ambiguous_vault');
    if (!found.length) return null;
    if (!(Number(found[0].size) <= maxHeader)) fail(409, 'O cadastro do cofre está danificado.');
    let header;
    try { header = await (await media(found[0].id)).json(); } catch { fail(409, 'O cadastro do cofre está danificado.'); }
    return { id: found[0].id, header };
  }

  async function item(parent, id) {
    if (!validId(id)) fail(400, 'Item inválido.');
    const file = await read(query(api + '/files/' + id, { fields }));
    if (!own(file, 'item') || file.parents?.length !== 1 || file.parents[0] !== parent) fail(404, 'Item não encontrado na Arca.');
    return file;
  }

  return { call, read, folder, children, upload, media, vault, item };
}

function validHeader(header) {
  const slot = value => value && typeof value.salt === 'string' && base64.test(value.salt) &&
    typeof value.data === 'string' && base64.test(value.data);
  return header?.v === 1 && Number.isInteger(header.revision) && header.revision > 0 &&
    Number.isInteger(header.iterations) && header.iterations >= 600_000 && header.iterations <= 5_000_000 &&
    slot(header.password) && slot(header.recovery) &&
    Object.keys(header).every(key => ['v', 'revision', 'iterations', 'password', 'recovery'].includes(key));
}

async function boundedBytes(request, max) {
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'Envie o conteúdo do item.');
  const parts = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      fail(413, 'Cada item da Arca pode ter até 10 MB.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

async function headerBody(request) {
  let header;
  try { header = JSON.parse(new TextDecoder().decode(await boundedBytes(request, maxHeader))); }
  catch (error) {
    if (error instanceof DriveError) throw error;
    fail(400, 'Cadastro de cofre inválido.');
  }
  if (!validHeader(header)) fail(400, 'Cadastro de cofre inválido.');
  return header;
}

export async function onRequest({ request, env, data }) {
  const sub = data.cloudflareAccess?.JWT?.payload?.sub;
  if (typeof sub !== 'string' || !sub) return json({ error: 'Entre no Olympus para continuar.' }, 401);
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(request.method)) return json({ error: 'Operação indisponível.' }, 405);
  const url = new URL(request.url);
  try {
    if (driveSetupIssue(env)) fail(503, 'A conexão com o Drive ainda não está configurada.');
    const session = await driveSession(env, request, sub);
    if (!session) {
      if (request.method === 'GET' && !url.search) return json({ connected: false });
      fail(401, 'Conecte a sua conta Google no Olympus.');
    }
    const expected = request.headers.get('X-Rhea-Account');
    if ((request.method !== 'GET' || expected !== null) && expected !== session.account)
      fail(409, 'A conta Google mudou. Recarregue a Arca.');
    const drive = store(session.token);
    const folder = await drive.folder();

    if (request.method === 'GET') {
      const id = url.searchParams.get('item');
      if (id !== null) {
        if (!folder) fail(404, 'Item não encontrado na Arca.');
        const file = await drive.item(folder.id, id);
        if (!(Number(file.size) <= maxItemBytes + sealOverhead)) fail(413, 'Item maior que o permitido.');
        const response = await drive.media(file.id);
        return new Response(response.body, { headers: { ...headers, 'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment', 'Content-Security-Policy': "default-src 'none'; sandbox" } });
      }
      const files = folder ? await drive.children(folder.id) : [];
      const vault = await drive.vault(files);
      const items = files.filter(file => file.appProperties?.rheaArca === 'item' && file.ownedByMe === true)
        .map(file => ({ id: file.id, key: file.appProperties.arcaKey, meta: file.description ?? '', modified: file.createdTime }));
      return json({ connected: true, account: session.account, name: session.name, vault: vault?.header ?? null, items });
    }

    if (request.method === 'DELETE') {
      if (!folder) fail(404, 'Item não encontrado na Arca.');
      const file = await drive.item(folder.id, url.searchParams.get('item'));
      // Trash, not permanent deletion: Drive keeps it recoverable for a while.
      await drive.call(api + '/files/' + file.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }) });
      return new Response(null, { status: 204, headers });
    }

    if (url.searchParams.has('vault')) {
      const header = await headerBody(request);
      const bytes = new TextEncoder().encode(JSON.stringify(header));
      if (request.method === 'POST') {
        const parent = folder ?? await drive.read(api + '/files', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: folderName, mimeType: folderType, appProperties: { rheaArca: 'folder' } }) });
        if (folder && await drive.vault(await drive.children(folder.id))) fail(409, 'A Arca já foi criada. Recarregue a página.', 'vault_exists');
        if (header.revision !== 1) fail(400, 'Cadastro de cofre inválido.');
        await drive.upload({ name: vaultName, parents: [parent.id], appProperties: { rheaArca: 'vault' } }, bytes);
        return json({ saved: true }, 201);
      }
      const current = folder && await drive.vault(await drive.children(folder.id));
      if (!current || current.header.revision !== header.revision - 1) fail(409, 'O cofre mudou em outra aba. Recarregue a página.', 'vault_changed');
      // One slot at a time (a new password or a new recovery code), never the key derivation.
      const changed = ['password', 'recovery'].filter(slot => JSON.stringify(current.header[slot]) !== JSON.stringify(header[slot]));
      if (changed.length !== 1 || current.header.iterations !== header.iterations)
        fail(400, 'Cadastro de cofre inválido.');
      await drive.call(query(uploadEndpoint + '/' + current.id, { uploadType: 'media' }),
        { method: 'PATCH', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
      return json({ saved: true });
    }

    if (request.method !== 'POST') fail(405, 'Operação indisponível.');
    if (!folder) fail(409, 'Crie a Arca antes de guardar itens.');
    const key = url.searchParams.get('key') ?? '';
    const meta = request.headers.get('X-Arca-Meta') ?? '';
    if (!uuid.test(key) || !meta || meta.length > maxMeta || !base64.test(meta)) fail(400, 'Item inválido.');
    const bytes = await boundedBytes(request, maxItemBytes + sealOverhead);
    if (bytes.byteLength <= sealOverhead) fail(400, 'O item está vazio.');
    const id = await drive.upload({ name: key + '.arca', parents: [folder.id], description: meta,
      appProperties: { rheaArca: 'item', arcaKey: key } }, bytes);
    return json({ id }, 201);
  } catch (error) {
    if (error instanceof DriveError) return json({ error: error.message, code: error.code }, error.status);
    return json({ error: 'A operação não foi concluída. Tente novamente.' }, 502);
  }
}
