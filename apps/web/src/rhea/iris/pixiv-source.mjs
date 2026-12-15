import { artworkLink, artistLink, comparePixivIds, parseWorkTags, pixivCollection, pixivId } from '../pixiv.mjs';
import { artistCredits, contentMetadata, visibleContent } from './content.mjs';
import { maxFollowRecent, maxItems } from './limits.mjs';
import { IrisError, webUrl } from './public-network.mjs';

const origin = 'https://www.pixiv.net';
const hosts = new Set(['www.pixiv.net', 'pixiv.net']);
const worksPerScan = 5;
const searchPageSize = 60;
const originalName = /\/([1-9]\d{0,19})(?:-[0-9a-f]{32})?(_p\d+)\.(?:avif|gif|jpe?g|png|webp)$/i;

export function pixivSource(url) {
  if (url.hostname === 'i.pximg.net') {
    const id = originalName.exec(url.pathname)?.[1];
    return id && pixivOriginal(url.href, id) ? { work: id, original: url.href } : null;
  }
  if (!hosts.has(url.hostname)) return null;
  const path = url.pathname.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/)/i, '');
  const work = /^\/artworks\/(\d+)\/?$/.exec(path)?.[1] ??
    (path === '/member_illust.php' ? url.searchParams.get('illust_id') : null);
  if (pixivId.test(work ?? '')) return { work };
  return pixivCollection(url);
}

export function pixivOriginal(value, work) {
  const url = webUrl(value);
  if (url?.origin !== 'https://i.pximg.net' || !pixivId.test(work ?? '') || url.search) return null;
  if (!/^\/img-original\/img\/(?:\d+\/){6}[^/]+$/.test(url.pathname)) return null;
  return originalName.exec(url.pathname)?.[1] === work ? url : null;
}

function body(payload) {
  if (payload?.error === true) throw new IrisError(404, 'O Pixiv não disponibilizou esta obra ou perfil.');
  if (payload?.error !== false || !payload.body || typeof payload.body !== 'object') {
    throw new IrisError(502, 'O Pixiv respondeu com metadados inválidos.');
  }
  return payload.body;
}

function workItems(record, work, filters) {
  const id = String(record.userId ?? '');
  if (String(record.id ?? record.illustId) !== work || !pixivId.test(id) || typeof record.userName !== 'string' || !record.userName.trim()) {
    throw new IrisError(502, 'O Pixiv respondeu sem autoria verificável.');
  }
  const rating = Number.isInteger(record.xRestrict) ? ['general', 'R18', 'R18G'][record.xRestrict] : null;
  const content = contentMetadata({
    rating, ai: record.aiType === 2 ? true : record.aiType === 1 ? false : null,
    tags: parseWorkTags({ body: record }).flatMap(({ tag, en }) => en ? [tag, en] : [tag]),
  });
  if (!visibleContent(content, filters)) return null;
  const artists = artistCredits({ name: record.userName, id });
  return {
    platform: 'pixiv', pageCount: record.pageCount, postedAt: Date.parse(record.createDate) || null, page: artworkLink(work), title: typeof record.title === 'string' ? record.title.slice(0, 180) : null,
    source: null, artists, credit: artists[0].name, size: null, preview: null, ...content,
  };
}

const byNewest = (a, b) => comparePixivIds(b, a);

export function pixivWeb(read) {
  return {
    async list(source, batch) {
      if (source.user) {
        const profile = body(await read('/ajax/user/' + source.user + '/profile/all', artistLink(source.user)));
        return { ids: [...Object.keys(profile.illusts ?? {}), ...Object.keys(profile.manga ?? {})] };
      }
      const tag = encodeURIComponent(source.tag);
      const section = source.section;
      const types = { artworks: 'all', illustrations: 'illust_and_ugoira', manga: 'manga' };
      const groups = { artworks: 'illustManga', illustrations: 'illust', manga: 'manga' };
      const params = new URLSearchParams({ word: source.tag, type: types[section], order: 'date_d',
        mode: 'all', s_mode: 's_tag_full', p: String(batch) });
      const query = body(await read('/ajax/search/' + section + '/' + tag + '?' + params, source.url));
      const results = query[groups[section]];
      if (!Array.isArray(results?.data)) throw new IrisError(502, 'O Pixiv retornou uma busca inválida.');
      const lastPage = results.lastPage ?? Math.ceil(results.total / searchPageSize);
      return { ids: results.data.map(entry => String(entry?.id ?? '')),
        nextBatch: results.data.length && Number.isSafeInteger(lastPage) && batch < lastPage ? batch + 1 : null };
    },
    work: async id => body(await read('/ajax/illust/' + id, artworkLink(id))),
    pages: async id => body(await read('/ajax/illust/' + id + '/pages', artworkLink(id))),
  };
}

export async function scanPixiv(source, cursor, filters, provider, { followAfter = null, followOnly = false } = {}) {
  const following = followAfter !== null;
  const limit = following ? maxFollowRecent : maxItems;
  const batch = cursor?.batch ?? 1;
  const list = source.work ? { ids: [source.work] }
    : cursor?.list ?? await provider.list(source, batch, filters);
  let ids = [...new Set(list.ids.filter(id => pixivId.test(id)))].sort(byNewest);
  let nextBatch = list.nextBatch;
  let label = source.work ? 'Pixiv' : 'Pixiv · ' + (source.tag ?? list.artist ?? source.user);
  let follow;
  if (following) {
    const latestId = ids.reduce((latest, id) => comparePixivIds(id, latest) > 0 ? id : latest, followAfter);
    follow = { url: source.url, tag: source.tag ?? list.artist ?? label, latestId };
    if (followOnly) {
      if (source.user && !list.artist && ids.length) {
        const record = await provider.work(ids[0], filters);
        const metadata = workItems(record, ids[0], { hideAdult: false, hideAi: false });
        if (String(record.userId) !== source.user) throw new IrisError(502, 'O Pixiv retornou uma obra de outro artista.');
        follow.tag = metadata.credit;
        label = 'Pixiv · ' + follow.tag;
      }
      return { label, items: [], skipped: 0, filtered: 0, cursor: null, follow };
    }
    const newer = ids.filter(id => comparePixivIds(id, followAfter) > 0);
    if (newer.length !== ids.length) nextBatch = null;
    ids = newer;
  }
  let resumed = cursor?.work ? ids.indexOf(cursor.work) : 0;
  if (resumed < 0 && source.user && cursor.catalog) {
    resumed = ids.findIndex(id => byNewest(id, cursor.work) > 0);
    if (resumed < 0) return { label, items: [], filtered: 0, skipped: 0, cursor: null };
  }
  if (resumed < 0) throw new IrisError(409, 'A lista de obras do Pixiv mudou. Analise o endereço novamente.');
  const items = [];
  let skipped = 0;
  let refusal;
  let filtered = 0;
  let nextState = nextBatch ? { batch: nextBatch } : null;
  const continueWork = (work, offset) => ({ work, batch, ...(offset && { offset }),
    ...(provider.reuseList && !source.work && { list }) });
  for (const [index, work] of ids.slice(resumed).entries()) {
    if (index >= worksPerScan || items.length === limit) {
      nextState = continueWork(work);
      break;
    }
    let record;
    try { record = await provider.work(work, filters); }
    catch (error) {
      if (source.work || ![403, 404].includes(error.status)) throw error;
      if (error.status === 403) refusal ??= error;
      skipped++;
      continue;
    }
    const metadata = workItems(record, work, filters);
    if (source.user && String(record.userId) !== source.user) {
      throw new IrisError(502, 'O Pixiv retornou uma obra de outro artista.');
    }
    if (!metadata) {
      filtered += !source.original && Number.isSafeInteger(record.pageCount) && record.pageCount > 0 ? record.pageCount : 1;
      continue;
    }
    if (source.work || source.user) label = 'Pixiv · ' + metadata.credit;
    if (follow && source.user) follow.tag = metadata.credit;
    // Ugoira uses a separate archive/animation format; ordinary pages come from the original image endpoints.
    if (record.illustType === 2) { skipped++; continue; }
    let pages = [{ urls: record.urls }];
    if (record.pageCount > 1) {
      try { pages = await provider.pages(work, record); }
      catch (error) {
        if (source.work || ![403, 404].includes(error.status)) throw error;
        if (error.status === 403) refusal ??= error;
        skipped++;
        continue;
      }
      if (!Array.isArray(pages)) throw new IrisError(502, 'O Pixiv retornou uma lista de imagens inválida.');
    }
    const offset = cursor?.work === work ? cursor.offset ?? 0 : 0;
    for (const [i, entry] of pages.slice(offset).entries()) {
      if (items.length === limit) {
        nextState = continueWork(work, offset + i);
        return { label, items, skipped, filtered, cursor: nextState, ...(follow && { follow }) };
      }
      const file = pixivOriginal(entry?.urls?.original, work);
      if (!file) { skipped++; continue; }
      if (source.original && file.href !== source.original) continue;
      const name = file.pathname.split('/').at(-1);
      const width = entry.width ?? record.width;
      const height = entry.height ?? record.height;
      const part = originalName.exec(file.pathname)[2].toLowerCase();
      items.push({ ...metadata, ...(following && { postId: work }), mediaKey: 'pixiv:' + work + part, file: file.href, name,
        width: Number.isSafeInteger(width) && width > 0 ? width : null,
        height: Number.isSafeInteger(height) && height > 0 ? height : null });
    }
  }
  if (refusal && !items.length && !filtered) throw refusal;
  return { label, items, skipped, filtered, cursor: nextState, ...(follow && { follow }) };
}
