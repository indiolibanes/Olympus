import { pixivId } from '../pixiv.mjs';
import { IrisError } from './public-network.mjs';

export const pixivApiShOrigin = 'https://api.api.sh';

// API.SH supplies public metadata. Image requests still go directly to Pixiv's CDN.
export function pixivApiSh(read) {
  const request = (endpoint, query, filters) => read(pixivApiShOrigin + '/pixiv/v1/' + endpoint + '?' +
    new URLSearchParams({ ...query, raw: '0', include_nsfw: String(!filters.hideAdult) }));

  return {
    reuseList: true,
    async list(source, batch, filters) {
      const page = String(batch);
      const types = { artworks: 'all', illustrations: 'illust', manga: 'manga' };
      const result = source.user
        ? await request('user/works', { id: source.user, type: 'illusts', page, fresh: '1',
          fields: 'id,works.id,works.user' }, filters)
        : await request('search', { query: source.tag, type: types[source.section], page, fresh: '1',
          match: 'tag_exact', order: 'newest', fields: 'artworks.id' }, filters);
      const entries = source.user ? result?.works : result?.artworks;
      if (!Array.isArray(entries) || entries.length > 60 || (source.user && String(result.id) !== source.user) ||
          entries.some(entry => !pixivId.test(String(entry?.id ?? '')) ||
            (source.user && String(entry?.user?.id) !== source.user))) {
        throw new IrisError(502, 'A API do Pixiv retornou uma lista de obras inválida.');
      }
      const artist = entries[0]?.user?.name;
      return { ids: entries.map(entry => String(entry.id)),
        ...(source.user && typeof artist === 'string' && artist.trim() && { artist: artist.trim().slice(0, 180) }),
        nextBatch: entries.length && result.next_page === batch + 1 ? result.next_page : null };
    },
    async work(id, filters) {
      const result = await request('artwork', { id,
        fields: 'id,title,type,tags,created_at,width,height,page_count,ai_generated,user,rating,image_urls,pages' }, filters);
      const types = { illust: 0, manga: 1, ugoira: 2 };
      if (String(result?.id) !== id || !Object.hasOwn(types, result.type) ||
          !Number.isSafeInteger(result.page_count) || result.page_count < 1) {
        throw new IrisError(502, 'A API do Pixiv retornou uma obra inválida.');
      }
      const rating = String(result.rating ?? '').toLowerCase().replace('-', '');
      return { id, userId: result.user?.id, userName: result.user?.name, title: result.title,
        illustType: types[result.type], createDate: result.created_at, pageCount: result.page_count,
        xRestrict: rating === 'r18g' ? 2 : rating === 'r18' ? 1 : filters.hideAdult ? 0 : null,
        aiType: result.ai_generated === true ? 2 : result.ai_generated === false ? 1 : null,
        tags: { tags: Array.isArray(result.tags) ? result.tags.slice(0, 40).map(entry => ({
          tag: entry?.tag, translation: { en: entry?.translation },
        })) : [] },
        width: result.width, height: result.height,
        urls: { original: result.pages?.[0]?.original ?? result.image_urls?.original }, originalPages: result.pages };
    },
    pages(id, record) {
      if (!Array.isArray(record.originalPages) || record.originalPages.length !== record.pageCount) {
        throw new IrisError(502, 'A API do Pixiv retornou uma obra com páginas incompletas.');
      }
      return record.originalPages.map(page => ({ urls: { original: page?.original }, width: page?.width, height: page?.height }));
    },
  };
}
