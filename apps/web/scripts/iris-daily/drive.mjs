import { createHash, randomBytes } from 'node:crypto';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const validId = value => typeof value === 'string' && /^[\w-]+$/.test(value);
const drive = 'https://www.googleapis.com/drive/v3/files';
const folderType = 'application/vnd.google-apps.folder';
const fields = 'id,name,parents,trashed,mimeType,size,md5Checksum,sha256Checksum,appProperties';

async function checked(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response;
}

export function hyperion(env, state) {
  let bearer, expires = 0, inventory;
  const files = new Map();
  const folders = new Map();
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
  async function scanShaft() {
    const root = await get(env.SHAFT_ROOT);
    if (root.name !== 'Shaft' || root.trashed || root.mimeType !== folderType || root.id !== env.SHAFT_ROOT) {
      throw new Error('Invalid Shaft root');
    }
    const queue = [root.id];
    folders.set(root.id, root);
    for (const folder of queue) {
      let pageToken;
      do {
        const params = new URLSearchParams({ q: "'" + folder + "' in parents and trashed=false", pageSize: '1000',
          fields: 'nextPageToken,incompleteSearch,files(' + fields + ')' });
        if (pageToken) params.set('pageToken', pageToken);
        const page = await (await google(drive + '?' + params)).json();
        if (page.incompleteSearch || !Array.isArray(page.files)) throw new Error('Incomplete Shaft inventory');
        for (const file of page.files) {
          if (file.trashed || !validId(file.id) || !file.parents?.includes(folder)) continue;
          if (file.mimeType === folderType && !folders.has(file.id)) {
            folders.set(file.id, file);
            queue.push(file.id);
          } else if (file.mimeType?.startsWith('image/')) index(file);
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
    }
  }
  const ready = () => inventory ??= scanShaft();
  async function validateDestination(folder) {
    const seen = new Set();
    let next = folder;
    for (;;) {
      if (!folders.has(next) || seen.has(next)) throw new Error('Invalid destination');
      seen.add(next);
      const entry = await get(next);
      if (entry.id !== next || entry.trashed || entry.mimeType !== folderType) throw new Error('Invalid destination');
      if (next === env.SHAFT_ROOT) {
        if (entry.name !== 'Shaft') throw new Error('Invalid Shaft root');
        return;
      }
      if (entry.parents?.length !== 1) throw new Error('Invalid destination');
      next = entry.parents[0];
    }
  }
  const receipt = file => ({ id: file.id, origin: file.appProperties?.irisHash === file.sha256Checksum &&
    file.sha256Checksum ? 'iris' : 'manual', checksum: file.sha256Checksum ?? null });

  async function archive(folder, item, response) {
    await ready();
    if (folder === env.SHAFT_ROOT || !folders.has(folder)) throw new Error('Invalid destination');
    const type = response.headers.get('content-type');
    if (!/^image\/(?:avif|gif|jpeg|png|webp)$/.test(type ?? '')) throw new Error('Invalid image type');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) throw new Error('Empty file');
    const hash = digest(bytes);
    if (hashes.has(hash)) return receipt(hashes.get(hash));
    await validateDestination(folder);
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
      const boundary = randomBytes(24).toString('hex');
      const metadata = { id, name: item.name, parents: [folder], appProperties: { irisHash: hash } };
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
    if (folder === env.SHAFT_ROOT || !folders.has(folder)) throw new Error('Invalid destination');
    if (previous?.checksum && files.get(previous.id)?.sha256Checksum === previous.checksum) return previous;
    const identified = fingerprints.get(fingerprint(item.md5, item.size));
    return identified ? receipt(identified) : null;
  }
  async function folderFor(parent, tag) {
    await ready();
    await validateDestination(parent);
    const matching = [...folders.values()].filter(f => f.name === tag && f.parents?.includes(parent));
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
  return { archive, find, folderFor };
}
