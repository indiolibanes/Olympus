import { irisArchiveProperties, reconcileIrisOrder } from '../../src/rhea/iris/artist-order.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { artistFolder, pixivId } from '../../src/rhea/pixiv.mjs';
import { publicationFilename, declaredFilename, safeName } from '../../src/rhea/iris/archive.mjs';
import { appendSourceLinks, illustrationBranch, illustrationDestination, illustrationPath, illustrationRootName, normalizedFolderName } from '../../src/rhea/illustration-sources.mjs';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const validId = value => typeof value === 'string' && /^[\w-]+$/.test(value);
const drive = 'https://www.googleapis.com/drive/v3/files';
const folderType = 'application/vnd.google-apps.folder';
const fields = 'id,name,parents,trashed,mimeType,size,md5Checksum,sha256Checksum,appProperties,properties,description,version,capabilities(canRename)';

async function checked(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response;
}

export function hyperion(env, state) {
  let bearer, expires = 0, inventory;
  const files = new Map();
  const folders = new Map();
  const branches = new Map();
  const hashes = new Map();
  const fingerprints = new Map();
  async function google(url, options = {}) {
    if (Date.now() >= expires) {
      const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: env.HYPERION_CLIENT_ID,
        client_secret: env.HYPERION_CLIENT_SECRET, refresh_token: env.HYPERION_REFRESH_TOKEN });
      const token = await (await checked('https://oauth2.googleapis.com/token', { method: 'POST', body })).json();
      if (!token.access_token || !(token.expires_in > 0)) throw new Error('OAuth');
      bearer = token.access_token;
      expires = Date.now() + Math.max(0, token.expires_in - 60) * 1000;
    }
    return checked(url, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + bearer } });
  }
  async function get(id) {
    if (!validId(id)) throw new Error('Invalid Drive ID');
    return (await google(drive + '/' + id + '?fields=' + fields)).json();
  }
  const fingerprint = (md5, size) => /^[0-9a-f]{32}$/.test(md5 ?? '') && /^\d+$/.test(String(size))
    ? md5 + ':' + size : null;
  function index(file) {
    files.set(file.id, file);
    if (!hashes.has(file.sha256Checksum) && /^[0-9a-f]{64}$/.test(file.sha256Checksum ?? '')) {
      hashes.set(file.sha256Checksum, file);
    }
    const key = fingerprint(file.md5Checksum, file.size);
    if (key && !fingerprints.has(key)) fingerprints.set(key, file);
  }
  function isFolder(file) {
    return file?.mimeType === folderType && !file.trashed && validId(file.id);
  }
  const onlyParent = file => file.parents?.length === 1 ? file.parents[0] : null;
  async function* children(parent) {
    let pageToken;
    const seen = new Set();
    do {
      if (seen.has(pageToken)) throw new Error('Repeated Drive inventory page');
      seen.add(pageToken);
      const params = new URLSearchParams({ q: "'" + parent + "' in parents and trashed=false", pageSize: '1000',
        fields: 'nextPageToken,incompleteSearch,files(' + fields + ')' });
      if (pageToken) params.set('pageToken', pageToken);
      const page = await (await google(drive + '?' + params)).json();
      if (page.incompleteSearch || !Array.isArray(page.files)) throw new Error('Incomplete Drive inventory');
      yield* page.files.filter(file => !file.trashed && validId(file.id) && onlyParent(file) === parent);
      pageToken = page.nextPageToken;
    } while (pageToken);
  }
  async function shaftRoots() {
    const shaft = await get(env.SHAFT_ROOT);
    if (!isFolder(shaft) || shaft.id !== env.SHAFT_ROOT || normalizedFolderName(shaft.name) !== 'shaft' ||
        !onlyParent(shaft)) throw new Error('Invalid Shaft root');
    const root = await get(onlyParent(shaft));
    if (!isFolder(root) || root.id !== onlyParent(shaft) || normalizedFolderName(root.name) !== normalizedFolderName(illustrationRootName)) {
      throw new Error('Shaft must be inside Illusts');
    }
    return { root, shaft };
  }
  async function scanLibrary() {
    const { root, shaft } = await shaftRoots();
    function add(file, names) {
      if (!isFolder(file)) return;
      const branch = illustrationBranch(names);
      if (!branch) return;
      if (branches.has(branch)) throw new Error('Ambiguous archive branch: ' + illustrationPath(branch));
      branches.set(branch, file.id);
      folders.set(file.id, file);
    }
    for await (const file of children(root.id)) {
      if (normalizedFolderName(file.name) === 'danbooru') add(file, [root.name, file.name]);
      if (normalizedFolderName(file.name) === 'shaft' && file.id !== shaft.id && isFolder(file)) throw new Error('Ambiguous Shaft root');
    }
    for await (const file of children(shaft.id)) add(file, [root.name, shaft.name, file.name]);
    const queue = [...branches.values()];
    for (const parent of queue) {
      for await (const child of children(parent)) {
        if (isFolder(child) && !folders.has(child.id)) {
          folders.set(child.id, child);
          queue.push(child.id);
        } else if (/^(?:image|video)\//i.test(child.mimeType ?? '')) index(child);
      }
    }
  }
  const ready = () => inventory ??= scanLibrary();
  function cachedInside(folder, root) {
    const seen = new Set();
    for (let next = folder; folders.has(next) && !seen.has(next); next = onlyParent(folders.get(next))) {
      if (next === root) return true;
      seen.add(next);
    }
    return false;
  }
  async function validateDestination(folder, branch) {
    const branchId = branches.get(branch);
    const seen = new Set();
    for (let next = folder; folders.has(next) && !seen.has(next);) {
      seen.add(next);
      const entry = await get(next);
      if (entry.id !== next || !isFolder(entry)) break;
      if (next === branchId) {
        const { root, shaft } = await shaftRoots();
        const parent = branch === 'Danbooru' ? root : shaft;
        const ancestry = branch === 'Danbooru' ? [root.name, entry.name] : [root.name, shaft.name, entry.name];
        if (onlyParent(entry) === parent.id && illustrationBranch(ancestry) === branch) return;
        break;
      }
      next = onlyParent(entry);
    }
    throw new Error('Invalid destination: ' + illustrationPath(branch));
  }
  async function resolveArtistFolder(hint, item, mime) {
    const provider = item.platform ?? (item.artistTag ? 'danbooru' : 'pixiv');
    if (!['danbooru', 'pixiv'].includes(provider)) throw new Error('Invalid illustration source');
    const branch = illustrationDestination(provider === 'pixiv' ? 'Shaft' : 'Danbooru', mime);
    const root = branches.get(branch);
    if (!root) throw new Error('Missing archive destination: ' + illustrationPath(branch));
    if (hint !== root && cachedInside(hint, root)) {
      await validateDestination(hint, branch);
      return { folder: hint, branch };
    }
    const artist = item.artists?.length === 1 ? item.artists[0] : null;
    const artistIdentity = provider === 'pixiv' ? artist?.id : item.artistTag || artist?.name;
    if (!artistIdentity || (provider === 'pixiv' && !pixivId.test(artistIdentity))) throw new Error('Unverified archive artist');
    const tag = provider === 'pixiv' ? artistFolder(artist.name, artistIdentity) : safeName(artistIdentity, 100);
    return { folder: await folderFor(tag, branch), branch };
  }
  const receipt = file => ({ id: file.id, origin: file.appProperties?.irisHash === file.sha256Checksum &&
    file.sha256Checksum ? 'iris' : 'manual', checksum: file.sha256Checksum ?? null });

  async function archive(hint, item, response) {
    await ready();
    const type = response.headers.get('content-type');
    if (!/^image\/(?:avif|gif|jpeg|png|webp)$/.test(type ?? '')) throw new Error('Invalid image type');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) throw new Error('Empty file');
    const hash = digest(bytes);
    if (hashes.has(hash)) return receipt(hashes.get(hash));
    const { folder, branch } = await resolveArtistFolder(hint, item, type);
    const orderingKey = 'order:' + hint;
    const pending = state.get(orderingKey) ?? {};
    if (pending[folder] !== branch) state.set(orderingKey, { ...pending, [folder]: branch });
    const key = 'file:' + folder + ':' + hash;
    let id = state.get(key);
    if (!id) {
      id = (await (await google(drive + '/generateIds?count=1')).json()).ids[0];
      if (!validId(id)) throw new Error('Missing Drive id');
      state.set(key, id);
    }
    let file;
    try { file = await get(id); }
    catch (error) {
      if (error.message !== 'HTTP 404') throw error;
      await validateDestination(folder, branch);
      const boundary = randomBytes(24).toString('hex');
      // Store provenance independently of the display filename.
      const origins = [item.page, item.source].filter(url => typeof url === 'string' &&
        url.length <= 2048 && /^https?:\/\/[^\s]+$/.test(url));
      const metadata = { id, name: publicationFilename(declaredFilename(response.headers.get('content-disposition')) ?? item.name, type, item, item.position), mimeType: type, parents: [folder], appProperties: { irisHash: hash }, properties: irisArchiveProperties(id),
        ...(origins.length ? { description: appendSourceLinks('', origins) } : {}) };
      const body = Buffer.concat([Buffer.from('--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' +
        JSON.stringify(metadata) + '\r\n--' + boundary + '\r\nContent-Type: ' + type + '\r\n\r\n'),
      bytes, Buffer.from('\r\n--' + boundary + '--\r\n')]);
      const upload = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
      await google(upload, { method: 'POST', body, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary } });
      file = await get(id);
    }
    if (file.trashed || !file.parents?.includes(folder) || file.sha256Checksum !== hash) throw new Error('Verification failed');
    index(file);
    return receipt(file);
  }
  async function find(folder, item, previous) {
    await ready();
    if (previous?.checksum && files.get(previous.id)?.sha256Checksum === previous.checksum) return previous;
    const identified = fingerprints.get(fingerprint(item.md5, item.size));
    return identified ? receipt(identified) : null;
  }
  async function folderFor(tag, branch = 'Danbooru') {
    await ready();
    const parent = branches.get(branch);
    if (!parent) throw new Error('Missing archive destination: ' + illustrationPath(branch));
    await validateDestination(parent, branch);
    const pixiv = branch !== 'Danbooru' ? / \((\d+)\)$/.exec(tag)?.[1] : null;
    const matching = [];
    for await (const file of children(parent)) {
      if (!isFolder(file)) continue;
      folders.set(file.id, file);
      if (pixiv ? file.name.endsWith(' (' + pixiv + ')') : normalizedFolderName(file.name) === normalizedFolderName(tag)) {
        matching.push(file);
      }
    }
    if (matching.length > 1) throw new Error('Ambiguous artist folder');
    if (matching.length === 1) return matching[0].id;

    const key = 'artist-folder:' + parent + ':' + tag;
    let id = state.get(key);
    if (!id) {
      id = (await (await google(drive + '/generateIds?count=1')).json()).ids[0];
      if (!validId(id)) throw new Error('Missing Drive id');
      state.set(key, id);
    }
    await google(drive + '?fields=' + fields, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name: tag, parents: [parent], mimeType: folderType }),
    });
    const folder = await get(id);
    if (folder.id !== id || folder.name !== tag || folder.trashed || folder.mimeType !== folderType ||
      !folder.parents?.includes(parent)) throw new Error('Artist folder verification failed');
    folders.set(id, folder);
    return id;
  }
  async function orderArtist(hint) {
    const key = 'order:' + hint;
    const pending = state.get(key) ?? {};
    for (const [parent, branch] of Object.entries(pending)) {
      await ready();
      let result;
      do {
        result = await reconcileIrisOrder({
          parent, branch, list: () => children(parent), read: get,
          authorize: () => validateDestination(parent, branch),
          write: async (id, data) => (await google(drive + '/' + id + '?fields=' + fields, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
          })).json(),
        });
      } while (!result.complete);
      delete pending[parent];
      state.set(key, pending);
    }
  }
  return { archive, find, folderFor, orderArtist };
}
