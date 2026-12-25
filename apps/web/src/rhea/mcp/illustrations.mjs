import { DriveError } from '../drive-files.mjs';
import { illustrationCollection, illustrationRootName } from '../illustration-sources.mjs';
import { driveReadFetch } from './external-read.mjs';
import { fullDriveLinks } from './drive-link.mjs';
import { timestamp } from './security.mjs';

// Lets one approved assistant connection look through the owner's Illusts folder and see reduced copies of its images.
// It reuses the full Drive connection made in Olympus, so every request to Google here is a GET, every file is checked
// to be inside Illusts, and nothing leaves as a link or as the original file.

const api = 'https://www.googleapis.com/drive/v3/files';
const thumbnailOrigin = 'https://lh3.googleusercontent.com';
const folderType = 'application/vnd.google-apps.folder';
const rasterTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const previewTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const previewSide = 768;
const previewLimit = 600 * 1024;
const fields = 'id,name,mimeType,size,parents,trashed,imageMediaMetadata(width,height)';
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{5,200}$/.test(value);
const quote = value => "'" + value.replaceAll('\\', '\\\\').replaceAll("'", "\\'") + "'";
const missing = () => new DriveError(404, 'The file is not in the Illusts library.');

const id = { type: 'string', pattern: '^[A-Za-z0-9_-]{5,200}$' };
const definition = (name, description, properties, required = []) => ({
  name, description,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
});
export const illustrationTools = [
  definition('iris_search_illustrations', 'List or search the owner\'s illustration library (the Illusts folder and everything under it). ' +
    'Give folder_id to open a folder, name to find files and folders by the start of a word in their name, or nothing for the top folder. ' +
    'Images include their original width and height, so you can match a screen shape before looking. Paginate with page.',
  { folder_id: id, name: { type: 'string', minLength: 1, maxLength: 120 }, page: { type: 'string', maxLength: 2048 } }),
  definition('iris_preview_illustration', 'See a reduced copy of one image from the Illusts library, to judge composition, subject or style. ' +
    'Filter by name and dimensions first and preview only the best candidates. The original file is never returned.',
  { file_id: id }, ['file_id']),
];

// The permission needs the private owner, the full Drive connection configured here and a row for this exact grant.
function linkConfiguration(env, cfg, grant) {
  if (env.RHEA_MCP_TENANT_ONLY === 'true' || env.RHEA_FULL_DRIVE !== 'true' || !cfg.policy?.configured ||
      cfg.policy.mode !== 'private' || !cfg.policy.owners.includes(grant.actor) || grant.actor !== env.RHEA_FULL_DRIVE_OWNER_SUB ||
      !grant.scope?.split(' ').includes(cfg.names.scope.read)) return null;
  const clientId = env.RHEA_FULL_DRIVE_CLIENT_ID, clientSecret = env.RHEA_FULL_DRIVE_CLIENT_SECRET;
  if (!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId ?? '') || clientId === env.RHEA_GOOGLE_CLIENT_ID ||
      typeof clientSecret !== 'string' || !clientSecret || /\s/.test(clientSecret)) return null;
  return { ...cfg, persistent: true, google: { clientId, clientSecret } };
}

export async function previewGrants(db, actor) {
  try {
    const found = await db.prepare('SELECT grant_id FROM rhea_preview_grants WHERE actor=?').bind(actor).all();
    return new Set(found.results.map(row => row.grant_id));
  } catch { return new Set(); }
}

export async function setPreviewGrant(db, actor, grantId, allowed) {
  if (!allowed) {
    await db.prepare('DELETE FROM rhea_preview_grants WHERE grant_id=? AND actor=?').bind(grantId, actor).run();
    return;
  }
  await db.prepare('INSERT OR IGNORE INTO rhea_preview_grants(grant_id,actor,created) VALUES(?,?,?)')
    .bind(grantId, actor, timestamp()).run();
}

export async function illustrationAccess(env, cfg, grant, fetcher = fetch) {
  const config = linkConfiguration(env, cfg, grant);
  if (!config) return null;
  const allowed = async () => (await previewGrants(cfg.db, grant.actor)).has(grant.id);
  if (!await allowed()) return null;

  let token;
  const transport = driveReadFetch(fetcher);
  const known = new Map();
  async function read(url) {
    const response = await transport(url, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(12_000) });
    if (!response.ok) throw new DriveError([401, 403, 404, 429].includes(response.status) ? response.status : 502, 'Google Drive refused the request.');
    return response.json();
  }
  const file = async (value, extra = '') => {
    const found = await read(api + '/' + value + '?' + new URLSearchParams({ fields: fields + extra, supportsAllDrives: 'true' }));
    known.set(found.id, found);
    return found;
  };
  const list = (q, pageToken, pageSize = 50) => read(api + '?' + new URLSearchParams({ q, pageSize: String(pageSize),
    orderBy: 'folder,name_natural', fields: 'nextPageToken,incompleteSearch,files(' + fields + ')', ...(pageToken ? { pageToken } : {}) }));

  // Illusts is the owner's folder with that name that holds the known collections.
  async function libraryRoot() {
    const named = await list("name = " + quote(illustrationRootName) + " and mimeType = '" + folderType + "' and trashed = false and 'me' in owners", '', 10);
    const roots = [];
    for (const candidate of named.files ?? []) {
      const children = await list(quote(candidate.id) + " in parents and mimeType = '" + folderType + "' and trashed = false", '', 50);
      if ((children.files ?? []).some(child => illustrationCollection(child.name))) roots.push(candidate);
    }
    if (roots.length !== 1) throw new DriveError(409, 'The Illusts library could not be identified.');
    return roots[0].id;
  }

  // Follows the parents of a file up to Illusts; anything else is outside the permission.
  async function inside(entry, root) {
    const seen = new Set();
    let current = entry;
    while (current && !current.trashed && seen.size <= 12) {
      if (current.id === root) return true;
      seen.add(current.id);
      const parent = current.parents?.length === 1 ? current.parents[0] : null;
      if (parent === root) return true;
      if (!parent || seen.has(parent)) return false;
      current = known.get(parent) ?? await file(parent).catch(error => {
        if (error.status === 404 || error.status === 403) return null;
        throw error;
      });
    }
    return false;
  }

  const describe = entry => entry.mimeType === folderType ? { id: entry.id, name: entry.name, kind: 'folder' } : {
    id: entry.id, name: entry.name, kind: 'image', bytes: Number(entry.size) || null,
    width: entry.imageMediaMetadata?.width ?? null, height: entry.imageMediaMetadata?.height ?? null,
  };
  const shown = entry => !entry.trashed && (entry.mimeType === folderType || rasterTypes.has(entry.mimeType));

  async function search(args) {
    if (args.folder_id && args.name) throw new DriveError(400, 'Use a folder or a name, not both.');
    const root = await libraryRoot();
    let query;
    if (args.name) {
      query = 'name contains ' + quote(args.name) + " and (mimeType = '" + folderType + "' or mimeType contains 'image/') and trashed = false";
    } else {
      const folder = args.folder_id ?? root;
      if (folder !== root) {
        const entry = await file(folder);
        if (entry.mimeType !== folderType || !await inside(entry, root)) throw missing();
      }
      query = quote(folder) + ' in parents and trashed = false';
    }
    // Each result of a name search costs requests to check where it is, so that page is smaller.
    const found = await list(query, args.page, args.name ? 20 : 50);
    if (found.incompleteSearch) throw new DriveError(503, 'Google Drive returned an incomplete search.');
    const items = [];
    for (const entry of (found.files ?? []).filter(shown)) {
      known.set(entry.id, entry);
      // A name search covers the whole Drive, so each result is checked before it is returned.
      if (!args.name || await inside(entry, root)) items.push(describe(entry));
    }
    return { library: illustrationRootName, items, next: found.nextPageToken ?? null };
  }

  async function preview(args) {
    const root = await libraryRoot();
    const entry = await file(args.file_id, ',thumbnailLink,capabilities(canDownload)');
    if (!rasterTypes.has(entry.mimeType) || entry.capabilities?.canDownload !== true || !await inside(entry, root)) throw missing();
    const unavailable = () => new DriveError(415, 'No preview is available for this image.');
    let url;
    try { url = new URL(entry.thumbnailLink); } catch { throw unavailable(); }
    if (url.origin !== thumbnailOrigin || url.username || url.password || url.hash) throw unavailable();
    url.href = url.href.replace(/=s\d+(?:-[a-z0-9-]+)?$/i, '=s' + previewSide);
    const response = await fetcher(url.href, { method: 'GET', redirect: 'manual', headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(12_000) });
    const mimeType = response.headers.get('Content-Type')?.split(';')[0].trim();
    if (!response.ok || !previewTypes.has(mimeType)) { await response.body?.cancel(); throw unavailable(); }
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > previewLimit) throw new DriveError(415, 'The preview is too large to return.');
      chunks.push(chunk);
    }
    let binary = '';
    for (const chunk of chunks) for (let at = 0; at < chunk.length; at += 8192) binary += String.fromCharCode(...chunk.subarray(at, at + 8192));
    return { image: { type: 'image', data: btoa(binary), mimeType }, info: describe(entry) };
  }

  return {
    tools: illustrationTools,
    async call(name, args) {
      const linked = (await fullDriveLinks(config, fetcher).session(grant.actor, grant.account))?.session;
      if (!linked?.token) throw new DriveError(401, 'Reconnect the full Drive in Olympus.');
      token = linked.token;
      const result = name === 'iris_preview_illustration' ? await preview(args) : await search(args);
      // The permission may have been switched off while Google was answering.
      if (!await allowed()) throw new DriveError(403, 'The permission was revoked.');
      return result;
    },
  };
}
