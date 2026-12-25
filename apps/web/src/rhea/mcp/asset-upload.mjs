// Uploads of assistant-generated files into the workspace `Assets` folder.
//
// The MCP protocol carries no file bytes from a chat assistant, so there are two transports:
// a single-use upload link (assistants with a code sandbox send the file to it) and a file
// reference (ChatGPT passes a temporary download URL that the gateway reads). Both end in
// `storeAsset`, which only creates: it never renames, moves, overwrites or deletes user files.
import { DriveError, driveFiles, folderType, publicFile, requireName, uploadEndpoint, uploadMetadata, validId } from '../drive-files.mjs';
import { driveLinks, durableId } from './drive-link.mjs';
import { digest, json, random, secretValue, timestamp } from './security.mjs';

export const assetLimit = 64 * 1024 ** 2;
// The Worker cannot safely hold multiple full-size copies of an unknown-length import.
export const bufferedImportLimit = 16 * 1024 ** 2;
export const ticketLifetime = 600;
const api = 'https://www.googleapis.com/drive/v3';
const assetsFolder = 'Assets';
const noProject = 'Sem projeto';
const transferTimeout = 280_000;
const fields = 'id,name,mimeType,parents,trashed,size,md5Checksum,ownedByMe,driveId';

const kinds = new Map(Object.entries({
  'Modelos 3D': 'glb gltf fbx obj stl usdz 3mf blend vrm ply step stp',
  Imagens: 'png jpg jpeg webp gif svg avif heic psd tif tiff bmp exr hdr ktx2',
  'Vídeos': 'mp4 webm mov mkv avi',
  'Áudio': 'mp3 wav ogg flac m4a aac opus',
  Documentos: 'pdf md txt docx doc xlsx xls pptx ppt csv odt rtf epub',
  'Código': 'js mjs cjs ts tsx jsx py html css json yaml yml toml sh sql c cpp h rs go java kt swift glsl',
  Pacotes: 'zip tar gz tgz 7z rar apk',
}).flatMap(([folder, extensions]) => extensions.split(' ').map(extension => [extension, folder])));

// Messages with an `asset_` code are written for the assistant and may be shown as they are.
const refuse = (status, message) => new DriveError(status, message, 'asset_refused');

function plainName(value) {
  const name = typeof value === 'string' ? value.trim() : value;
  try { requireName(name); }
  catch { throw refuse(400, 'Use a file or folder name with 1 to 200 characters.'); }
  if (/[/\\]/.test(name)) throw refuse(400, 'Names cannot contain slashes.');
  return name;
}

function day(time, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(time);
}

// Assets / project / section or file kind / date
export function assetPlan({ name, project, section }, timeZone, time = Date.now()) {
  const file = plainName(name);
  const extension = file.includes('.') ? file.slice(file.lastIndexOf('.') + 1).toLowerCase() : '';
  return { name: file, path: [assetsFolder, project == null ? noProject : plainName(project),
    section == null ? kinds.get(extension) ?? 'Outros' : plainName(section), day(time, timeZone)] };
}

async function assetFolder(service, permit, path) {
  const root = await service.root();
  if (!root) throw refuse(409, 'The Olympus workspace folder does not exist yet. Open Olympus and connect Google Drive.');
  let parent = root.id;
  for (const name of path) {
    const found = await service.matches(parent, name);
    if (found.length > 1 || (found[0] && (found[0].mimeType !== folderType || found[0].ownedByMe !== true || found[0].driveId))) {
      throw refuse(409, 'An existing item prevents using the folder "' + name + '".');
    }
    if (found[0]) { parent = found[0].id; continue; }
    await permit();
    const created = await (await service.call(api + '/files?fields=id', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, parents: [parent], mimeType: folderType }) })).json();
    if (!validId(created.id)) throw refuse(502, 'Google Drive did not confirm the new folder.');
    parent = created.id;
  }
  // One lineage read covers every level: the destination must still sit inside the workspace.
  const location = await service.authorize(parent, true);
  if (location.chain.length !== path.length + 1 || location.chain.slice(1).some((folder, index) => folder.name !== path[index])) {
    throw refuse(409, 'The destination folder changed while it was being prepared.');
  }
  return location;
}

async function siblings(service, folder) {
  const files = [];
  let page = '';
  for (let round = 0; round < 4; round++) {
    const url = api + '/files?' + new URLSearchParams({ q: "'" + folder + "' in parents and trashed = false", spaces: 'drive',
      pageSize: '200', fields: 'nextPageToken,incompleteSearch,files(' + fields + ')', ...(page ? { pageToken: page } : {}) });
    const result = await (await service.call(url)).json();
    if (result.incompleteSearch) throw refuse(503, 'Google Drive returned an incomplete list. Retry shortly.');
    files.push(...(result.files ?? []));
    page = result.nextPageToken;
    if (!page) return files;
  }
  throw refuse(409, 'The destination folder holds too many files.');
}

function freeName(name, present) {
  const taken = new Set(present.map(file => file.name));
  const dot = name.lastIndexOf('.');
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let copy = 1; copy < 100; copy++) {
    const candidate = copy === 1 ? name : stem.slice(0, 190 - extension.length) + ' (' + copy + ')' + extension;
    if (!taken.has(candidate)) return candidate;
  }
  throw refuse(409, 'Too many files share this name in the destination folder.');
}

// Workers send a stream with a known length only through FixedLengthStream, which also enforces it.
const sized = (body, size) => body instanceof ReadableStream && typeof FixedLengthStream === 'function' ?
  body.pipeThrough(new FixedLengthStream(size)) : body;
const cancel = body => body?.cancel?.().catch(() => {});

async function send(service, permit, { folder, name, mimeType, size, body }) {
  await permit();
  const start = await service.call(uploadEndpoint + '?uploadType=resumable&fields=' + fields, { method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mimeType, 'X-Upload-Content-Length': String(size) },
    body: JSON.stringify({ name, parents: [folder], mimeType, appProperties: { olympusAsset: 'mcp' } }) });
  const session = start.headers.get('Location');
  if (!session?.startsWith(uploadEndpoint + '?')) throw refuse(502, 'Google Drive did not open an upload session.');
  const response = await service.call(session, { method: 'PUT', headers: { 'Content-Type': mimeType, 'Content-Length': String(size) },
    body: sized(body, size), duplex: 'half', signal: AbortSignal.timeout(transferTimeout) });
  if (response.status === 308) throw refuse(502, 'Google Drive received only part of the file.');
  return response.json();
}

// Only ever applied to the file this request has just created.
const discard = (service, id) => service.call(api + '/files/' + id, { method: 'PATCH',
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });

export async function storeAsset({ token, fetcher, permit, plan, mimeType, size, md5, body }) {
  const service = driveFiles(token, fetcher, { mcp: true, beforeWrite: permit });
  const location = await assetFolder(service, permit, plan.path);
  const folder = location.file.id;
  const present = await siblings(service, folder);
  const identical = checksum => present.find(file => checksum && file.md5Checksum === checksum && Number(file.size) === size);
  const stored = (state, file) => ({ state, file: publicFile(file), path: [...plan.path, file.name].join('/') });
  if (identical(md5)) {
    await cancel(body);
    return stored('ALREADY_STORED', identical(md5));
  }
  await service.checkAncestry(location);
  const created = await send(service, permit, { folder, name: freeName(plan.name, present), mimeType, size, body });
  if (!validId(created.id)) throw refuse(502, 'Google Drive did not confirm the file.');
  if (Number(created.size) !== size || created.parents?.[0] !== folder || (md5 && created.md5Checksum !== md5)) {
    await discard(service, created.id);
    throw refuse(422, 'The stored file did not match the declared size and checksum. It was moved to the trash.');
  }
  // Without a declared checksum, identical content is only known after Drive has hashed it.
  const twin = md5 ? null : identical(created.md5Checksum);
  if (twin) {
    await discard(service, created.id);
    return stored('ALREADY_STORED', twin);
  }
  return stored('STORED', created);
}

export async function fetchImport(address, hosts, fetcher) {
  let url;
  try { url = new URL(address); }
  catch { throw refuse(400, 'The file reference has no valid download URL.'); }
  const allowed = hosts.some(host => host.startsWith('.') ? url.hostname.endsWith(host) : url.hostname === host);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowed) {
    throw refuse(403, 'The file host ' + url.hostname.slice(0, 120) + ' is not in the allowed list. The administrator can add it to RHEA_MCP_IMPORT_HOSTS.');
  }
  let response;
  try { response = await fetcher(url.href, { redirect: 'manual', signal: AbortSignal.timeout(transferTimeout) }); }
  catch { throw refuse(502, 'The file host did not answer.'); }
  if (response.status !== 200 || !response.body) throw refuse(502, 'The file host did not return the file (HTTP ' + response.status + ').');
  const type = response.headers.get('Content-Type')?.split(';')[0].trim();
  const declared = Number(response.headers.get('Content-Length'));
  const tooLarge = () => refuse(413, 'Files are limited to ' + assetLimit / 1024 ** 2 + ' MiB.');
  if ((response.headers.get('Content-Encoding') ?? 'identity') === 'identity' && Number.isSafeInteger(declared) && declared > 0) {
    if (declared > assetLimit) { await cancel(response.body); throw tooLarge(); }
    return { size: declared, body: response.body, type };
  }
  // Without a trustworthy size, keep a single bounded buffer rather than copying chunks
  // through Blob and arrayBuffer (which can exceed the Worker memory limit).
  const buffer = new Uint8Array(bufferedImportLimit);
  let total = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length > bufferedImportLimit - total) {
        await reader.cancel();
        throw refuse(413, 'File references without an uncompressed Content-Length are limited to 16 MiB. Use the upload link for files up to 64 MiB.');
      }
      buffer.set(value, total);
      total += value.length;
    }
  } finally { reader.releaseLock(); }
  if (!total) throw refuse(400, 'The file is empty.');
  return { size: total, body: buffer.subarray(0, total), type };
}

export function uploadTickets(cfg) {
  const statement = (sql, ...args) => cfg.db.prepare(sql).bind(...args);
  return {
    async create(grant, payload) {
      const token = random();
      await statement('INSERT INTO rhea_upload_tickets(hash,grant_id,payload,expires) VALUES(?,?,?,?)',
        await digest(token), grant.id, JSON.stringify(payload), timestamp() + ticketLifetime).run();
      return token;
    },
    async peek(token) {
      if (!secretValue(token)) return null;
      return statement('SELECT grant_id,payload FROM rhea_upload_tickets WHERE hash=? AND consumed IS NULL AND expires>?',
        await digest(token), timestamp()).first();
    },
    async consume(token) {
      return Boolean(await statement(`UPDATE rhea_upload_tickets SET consumed=? WHERE hash=? AND consumed IS NULL AND expires>?
        RETURNING grant_id`, timestamp(), await digest(token), timestamp()).first());
    },
    cleanup: () => statement('DELETE FROM rhea_upload_tickets WHERE expires < ?', timestamp()).run(),
  };
}

const text = maxLength => ({ type: 'string', minLength: 1, maxLength });
const tool = (name, description, properties, required, extra = {}) => ({
  name: 'rhea_' + name, description,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  outputSchema: { type: 'object' }, ...extra,
});
const placement = { project: text(80), section: text(80) };
const organization = 'Olympus files it under Assets / project / section or file kind / date and never overwrites. Pass the project name when you know it.';

const linkTool = tool('request_asset_upload',
  'Save a file you generated to Olympus. Returns a single-use upload link: send the bytes with HTTP PUT from your code sandbox, for example curl -sS -T FILE "UPLOAD_URL". Needs the exact size in bytes and the lowercase MD5 of the file. ' + organization,
  { name: text(200), size: { type: 'integer', minimum: 1, maximum: assetLimit }, md5: { type: 'string', pattern: '^[a-f0-9]{32}$' },
    mime_type: text(120), ...placement }, ['name', 'size', 'md5']);

// ChatGPT fills `file` with a temporary download URL. Its schema rules require these four properties.
const importTool = tool('save_asset', 'Save a file from this conversation to Olympus. ' + organization,
  { file: { type: 'object', properties: { download_url: { type: 'string', maxLength: 4096 }, file_id: { type: 'string', maxLength: 512 },
    mime_type: { type: 'string', maxLength: 200 }, file_name: { type: 'string', maxLength: 512 } }, required: ['download_url', 'file_id'] },
  name: text(200), ...placement }, ['file'], { _meta: { 'openai/fileParams': ['file'] } });

export const assetTools = client => client.provider === 'gpt' ? [importTool, linkTool] : [linkTool];

export async function assetTool(action, args, { cfg, grant, token, fetcher, permit }) {
  if (action === 'rhea_request_asset_upload') {
    const plan = assetPlan(args, cfg.assetTimeZone);
    const { mimeType } = uploadMetadata({ name: plan.name, size: args.size, mimeType: args.mime_type });
    await permit();
    const ticket = await uploadTickets(cfg).create(grant, { plan, mimeType, size: args.size, md5: args.md5 });
    return { state: 'READY', upload_url: cfg.origin + '/upload/' + ticket, method: 'PUT', expires_in: ticketLifetime,
      destination: [...plan.path, plan.name].join('/'),
      next: 'Send the file bytes to upload_url with HTTP PUT once. The response reports STORED or ALREADY_STORED. If the sandbox cannot reach the host, tell the person that the gateway domain must be allowed.' };
  }
  const source = await fetchImport(args.file.download_url, cfg.importHosts, fetcher);
  try {
    const plan = assetPlan({ ...args, name: args.name ?? args.file.file_name }, cfg.assetTimeZone);
    const { mimeType } = uploadMetadata({ name: plan.name, size: source.size, mimeType: args.file.mime_type ?? source.type });
    return await storeAsset({ token, fetcher, permit, plan, mimeType, size: source.size, body: source.body });
  } catch (error) {
    await cancel(source.body);
    throw error;
  }
}

// The link is the credential: it is random, expires quickly, works once and can only create the file it was issued for.
export async function receiveUpload(request, link, cfg, db, fetcher) {
  if (!await db.rate('upload:' + (request.headers.get('CF-Connecting-IP') ?? 'local'), 30)) {
    return json({ error: 'rate_limit' }, 429, { 'Retry-After': '60' });
  }
  const tickets = uploadTickets(cfg);
  const ticket = await tickets.peek(link);
  if (!ticket) return json({ error: 'invalid_or_used_link' }, 404);
  const { plan, mimeType, size, md5 } = JSON.parse(ticket.payload);
  if (!request.body || Number(request.headers.get('Content-Length')) !== size) return json({ error: 'size_mismatch' }, 400);
  const permitted = async () => {
    const grant = await db.grantById(ticket.grant_id);
    return grant?.scope.split(' ').includes(cfg.names.scope.upload) ? grant : null;
  };
  const grant = await permitted();
  if (!grant) return json({ error: 'authorization_revoked' }, 403);
  if (!await tickets.consume(link)) return json({ error: 'invalid_or_used_link' }, 404);
  const audit = { actor: await digest(cfg.secret + ':audit:' + grant.actor), client: grant.client, action: 'rhea_asset_upload' };
  await Promise.all([db.audit({ ...audit, result: 'started' }), db.activity(grant.id, timestamp())]);
  try {
    const token = (await driveLinks(cfg, fetcher)?.session(grant.actor, grant.account, durableId(grant.google)))?.session?.token;
    if (!token) throw refuse(401, 'Reconnect the Google Drive account in Olympus.');
    const permit = async () => { if (!await permitted()) throw refuse(403, 'The authorization was revoked.'); };
    const result = await storeAsset({ token, fetcher, permit, plan, mimeType, size, md5, body: request.body });
    await db.audit({ ...audit, result: 'succeeded' });
    return json(result, result.state === 'STORED' ? 201 : 200);
  } catch (error) {
    await db.audit({ ...audit, result: 'refused_or_failed' });
    return json({ error: error?.code === 'asset_refused' ? error.message : 'Olympus could not store the file. Request a new link and retry.' },
      error?.status >= 400 && error.status < 600 ? error.status : 502);
  }
}
