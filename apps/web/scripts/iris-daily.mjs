// Single-owner, single-volume job. Run under flock at 18:00 America/Campo_Grande.
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { irisRequest } from '../src/rhea/iris/server.mjs';
import { pixivSource } from '../src/rhea/iris/pixiv-source.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const origin = 'https://iris.invalid';
const drive = 'https://www.googleapis.com/drive/v3/files';
const validId = value => typeof value === 'string' && /^[\w-]+$/.test(value);

async function checked(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response;
}

export function hyperion(env, state) {
  let bearer, expires = 0;
  async function google(url, options = {}) {
    if (Date.now() >= expires) {
      const body = new URLSearchParams({ grant_type: 'refresh_token', client_id: env.HYPERION_CLIENT_ID,
        client_secret: env.HYPERION_CLIENT_SECRET, refresh_token: env.HYPERION_REFRESH_TOKEN });
      const token = await (await checked('https://oauth2.googleapis.com/token', { method: 'POST', body })).json();
      if (!token.access_token) throw new Error('OAuth');
      bearer = token.access_token;
      expires = Date.now() + 3000000;
    }
    return checked(url, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + bearer } });
  }
  const fields = 'id,name,parents,trashed,mimeType,sha256Checksum,appProperties';
  const get = async id => (await google(drive + '/' + id + '?fields=' + fields)).json();
  async function validate(folder) {
    const root = await get(env.SHAFT_ROOT);
    const child = await get(folder);
    if (root.name !== 'Shaft' || !child.parents?.includes(root.id) ||
        [root, child].some(f => f.trashed || f.mimeType !== 'application/vnd.google-apps.folder')) {
      throw new Error('Invalid destination');
    }
  }
  return async (folder, item, response) => {
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) throw new Error('Empty file');
    const hash = digest(bytes);
    const key = 'file:' + folder + ':' + hash;
    await validate(folder);
    let id = state.get(key);
    if (!id) {
      const query = "'" + folder + "' in parents and trashed=false";
      const md5 = createHash('md5').update(bytes).digest('hex');
      // Drive does not support checksum queries. Inspect every page in this artist folder.
      let pageToken;
      do {
        const params = new URLSearchParams({ q: query, pageSize: '1000',
          fields: 'nextPageToken,incompleteSearch,files(id,md5Checksum,sha256Checksum)' });
        if (pageToken) params.set('pageToken', pageToken);
        const page = await (await google(drive + '?' + params)).json();
        if (page.incompleteSearch) throw new Error('Incomplete folder');
        id = page.files.find(f => f.md5Checksum === md5 && f.sha256Checksum === hash)?.id;
        pageToken = page.nextPageToken;
      } while (!id && pageToken);
      if (!id) id = (await (await google(drive + '/generateIds?count=1')).json()).ids[0];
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
        JSON.stringify(metadata) + '\r\n--' + boundary + '\r\nContent-Type: ' +
        response.headers.get('content-type') + '\r\n\r\n'), bytes, Buffer.from('\r\n--' + boundary + '--\r\n')]);
      const upload = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
      await google(upload, { method: 'POST', body, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary } });
      file = await get(id);
    }
    if (file.trashed || !file.parents?.includes(folder) || file.sha256Checksum !== hash) throw new Error('Verification failed');
    return id;
  };
}

export async function synchronize(artist, state, api, save, now = Date.now()) {
  const { tag, pixiv, folder } = artist;
  if (!validId(folder) || !/^[^\s:]+$/.test(tag || '') || (pixiv && !/^[1-9]\d*$/.test(pixiv))) throw new Error('Invalid artist');
  const cursor = 'since:' + JSON.stringify([tag, pixiv, folder]);
  const since = state.get(cursor);
  if (!since) {
    state.set(cursor, now);
    return;
  }
  const works = new Map();
  const posts = [];
  async function scan(url, collect) {
    let before;
    do {
      const page = await api({ mode: 'scan', url, before });
      if (page.skipped || page.omissions?.some(o => ['missing_original','invalid_original'].includes(o.reason))) {
        throw new Error('Incomplete scan');
      }
      for (const item of page.items) {
        if (!item.postedAt) throw new Error('Missing date');
        if (item.postedAt >= since && item.postedAt < now) collect(item);
      }
      before = page.next;
      if (page.items.some(i => i.postedAt < since)) break;
    } while (before);
  }
  if (pixiv) await scan('https://www.pixiv.net/users/' + pixiv, item => {
    if (item.artists.some(a => a.id === String(pixiv))) {
      const work = item.pixiv.work;
      if (!works.has(work)) works.set(work, []);
      works.get(work).push(item);
    }
  });
  await scan('https://danbooru.donmai.us/posts?' + new URLSearchParams({ tags: tag }), item => {
    if (item.artists.some(a => a.name === tag)) posts.push(item);
  });
  async function store(item) {
    const key = 'saved:' + folder + ':' + item.historyKey;
    if (!state.get(key)) {
      const file = await api({ mode: 'file', token: item.token });
      state.set(key, await save(folder, item, file));
    }
    return state.get(key);
  }
  for (const pages of works.values()) for (const item of pages) await store(item);
  for (const post of posts) {
    const key = 'saved:' + folder + ':' + post.historyKey;
    const linked = post.source && pixivSource(new URL(post.source))?.work;
    if (linked && post.pixivWorkId && linked !== post.pixivWorkId) throw new Error('Conflicting original');
    const work = linked || post.pixivWorkId;
    if (!state.get(key) && work && pixiv) {
      if (!works.has(work)) {
        const pages = [];
        let before;
        do {
          const result = await api({ mode: 'scan', url: 'https://www.pixiv.net/artworks/' + work, before });
          if (result.skipped || result.filtered) throw new Error('Incomplete original');
          pages.push(...result.items);
          before = result.next;
        } while (before);
        works.set(work, pages);
      }
      const pages = works.get(work);
      const match = pages.length === 1 ? pages[0] : pages.find(p => linked && new URL(post.source).pathname.endsWith('/' + p.name));
      if (!match?.artists.some(a => a.id === String(pixiv))) throw new Error('Ambiguous original');
      state.set(key, await store(match));
    }
    await store(post);
    if (!state.get('favorite:' + post.historyKey)) {
      const result = await api({ mode: 'favorite', token: post.token });
      if (!result.saved) throw new Error('Unconfirmed favorite');
      state.set('favorite:' + post.historyKey, true);
    }
  }
  state.set(cursor, now);
}

async function run(env) {
  for (const key of ['SHAFT_DB','SHAFT_ROOT','SHAFT_ARTISTS','IRIS_SUB','DANBOORU_FAVORITES',
    'HYPERION_CLIENT_ID','HYPERION_CLIENT_SECRET','HYPERION_REFRESH_TOKEN']) {
    if (!env[key]) throw new Error('Missing ' + key);
  }
  if (!validId(env.SHAFT_ROOT) || JSON.parse(env.DANBOORU_FAVORITES).sub !== env.IRIS_SUB) throw new Error('Invalid scope');
  const db = new DatabaseSync(env.SHAFT_DB);
  db.exec('CREATE TABLE IF NOT EXISTS ledger (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const scope = digest(JSON.stringify([env.IRIS_SUB, env.SHAFT_ROOT]));
  const state = {
    get: key => JSON.parse(db.prepare('SELECT value FROM ledger WHERE key=?').get(scope + key)?.value ?? 'null'),
    set: (key, value) => db.prepare('INSERT OR REPLACE INTO ledger VALUES (?,?)').run(scope + key, JSON.stringify(value)),
  };
  const save = hyperion(env, state);
  const config = { sub: env.IRIS_SUB, secret: randomBytes(32).toString('hex'),
    danbooruRead: env.DANBOORU_READ, danbooruFavorites: env.DANBOORU_FAVORITES };
  const api = async data => {
    await pause(1100);
    const response = await irisRequest(new Request(origin, { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, hideAdult: true, hideAi: true }) }), config);
    if (!response.ok) throw new Error('Iris ' + response.status);
    return data.mode === 'file' ? response : response.json();
  };
  try {
    for (const [index, artist] of JSON.parse(env.SHAFT_ARTISTS).entries()) {
      try { await synchronize(artist, state, api, save); }
      catch { console.error('Pending artist', index); process.exitCode = 1; }
    }
  } finally { db.close(); }
}

if (import.meta.main) await run(process.env);
