import { artistId, artworkLink, pixivMediaId } from '../pixiv.mjs';
import { descriptionSources } from '../illustration-sources.mjs';
import { safeName } from './archive.mjs';
import { needsImageName } from './naming.mjs';
import { pixivSource } from './pixiv-source.mjs';

const fieldsStart = '[[Metadados da Íris]]';
const fieldsEnd = '[[/Metadados da Íris]]';
const postPattern = '[1-9][0-9]{0,15}';
const booruHosts = new Set(['danbooru.donmai.us', 'safebooru.donmai.us']);
const postPath = new RegExp('^/posts/(' + postPattern + ')/?$');
const postName = new RegExp('(?:^|[ _-])danbooru[ _-](' + postPattern + ')$| \\[(' + postPattern + ')\\]$', 'i');
const md5 = /^[a-f0-9]{32}$/;
const imagePage = /(?:^|[ _-])([1-9]\d{0,19})_p(\d{1,5})(?:_(?:master|square)\d+|_\d{8}_\d{6})?$/i;

export function metadataLine(value, length = 140) {
  return typeof value === 'string' ? value.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, length).trim() : '';
}

function storedRank(file) {
  const rank = file.appProperties?.irisRank;
  return file.appProperties?.irisArchive === file.id && /^\d{3,12}$/.test(rank ?? '') &&
    file.name.startsWith(rank + '-') ? rank : '';
}

function withoutRank(file) {
  const rank = storedRank(file);
  return rank ? file.name.slice(rank.length + 1) : file.name;
}

export function illustrationIdentity(file, branch, folderName, extraLinks = []) {
  const links = [...descriptionSources(file.description), ...extraLinks];
  const pixiv = new Set();
  const danbooru = new Set();
  const pixivPages = [];
  for (const href of links) {
    const url = new URL(href);
    if (url.port) continue;
    const source = pixivSource(url);
    if (source?.work) {
      pixiv.add(source.work);
      if (source.original) pixivPages.push(url.pathname.split('/').at(-1));
    }
    const post = booruHosts.has(url.hostname) && postPath.exec(url.pathname)?.[1];
    if (post) danbooru.add(post);
  }
  const name = withoutRank(file);
  const stem = name.replace(/\.[^.]+$/, '');
  const namedPost = postName.exec(stem);
  if (namedPost?.[1] || (namedPost?.[2] && branch === 'Danbooru' &&
      (storedRank(file) || /^\d{3,12}-/.test(stem)))) danbooru.add(namedPost[1] || namedPost[2]);

  const namedWork = imagePage.exec(stem)?.[1] ?? pixivMediaId(name);
  const pixivConvention = imagePage.test(stem) || /^illust_/i.test(stem) || /_ugoira(?:\d+x\d+)?$/i.test(stem);
  const parentArtist = artistId(folderName);
  // A generic numeric suffix alone could be a sequence number, even in a Pixiv artist's folder.
  const expectedArtist = namedWork && !pixiv.has(namedWork) && !pixivConvention ? parentArtist : null;
  if (namedWork && branch !== 'Danbooru' && (pixivConvention || expectedArtist)) pixiv.add(namedWork);

  const platform = branch === 'Danbooru' ? (danbooru.size || !pixiv.size ? 'danbooru' : 'pixiv')
    : (pixiv.size ? 'pixiv' : 'danbooru');
  const ids = platform === 'pixiv' ? pixiv : danbooru;
  if (ids.size > 1) return { ambiguous: true, reason: 'Há mais de uma origem possível para este arquivo.' };
  const [id] = ids;
  if (platform === 'pixiv' && id) {
    const pages = new Set([name, ...pixivPages].flatMap(value => {
      const page = imagePage.exec(value.replace(/\.[^.]+$/, ''));
      return page?.[1] === id ? [Number(page[2])] : [];
    }));
    return { platform, id, page: pages.size === 1 ? [...pages][0] : null, ambiguousPage: pages.size > 1,
      ...(id === namedWork && expectedArtist && { expectedArtist }) };
  }
  if (id) return { platform, id };
  if (md5.test(file.md5Checksum ?? '')) return { platform: 'danbooru', checksum: file.md5Checksum };
  return { reason: 'Sem vínculo verificável com uma publicação do Pixiv ou do Danbooru.' };
}

export function illustrationChanges(file, identity, meta) {
  const source = identity.platform === 'pixiv' ? artworkLink(meta.id) : 'https://danbooru.donmai.us/posts/' + meta.id;
  const title = metadataLine(meta.title);
  const artist = metadataLine(meta.artist, 180);
  const tags = [...new Set((meta.tags ?? []).map(tag => metadataLine(tag, 60)).filter(Boolean))]
    .slice(0, 24).join(', ').slice(0, 750);
  const naming = refreshedName(file, identity, meta);
  const separator = file.description ? '\n\n' : '';
  const linkedPixiv = meta.pixiv && (meta.pixiv.original ?? artworkLink(meta.pixiv.id));
  const block = [fieldsStart, source, linkedPixiv, title && 'Título: ' + title, artist && 'Artista: ' + artist,
    tags && 'Tags: ' + tags, meta.published && 'Publicação: ' + meta.published,
    meta.rating && 'Classificação: ' + meta.rating, fieldsEnd].filter(Boolean).join('\n');
  const current = file.description ?? '';
  const delimiters = [...current.matchAll(/^\[\[(?:\/)?Metadados da Íris\]\]$/gm)];
  const [start, end] = delimiters;
  // A malformed or repeated block is left intact for manual review.
  if (delimiters.length && (delimiters.length !== 2 || start[0] !== fieldsStart || end[0] !== fieldsEnd)) return null;
  const description = start ? current.slice(0, start.index) + block + current.slice(end.index + fieldsEnd.length)
    : current + separator + block;
  if (new TextEncoder().encode(description).length > 8192) return null;
  return { ...naming, description, details: { source, title, artist, tags, published: meta.published, rating: meta.rating } };
}

function refreshedName(file, identity, meta) {
  const suffix = /\.[a-z0-9]{1,8}$/i.exec(file.name)?.[0];
  const pending = namePending => ({ name: file.name, namePending });
  if (!suffix) return pending('O arquivo não tem uma extensão verificável.');
  const title = metadataLine(meta.title);
  const rank = storedRank(file);
  const order = rank ? rank + '-' : '';
  if (identity.platform === 'danbooru') {
    const oldOrder = /^(\d{3,12}-)(.+)$/.exec(file.name);
    const archiveOrder = oldOrder && postName.test(oldOrder[2].slice(0, -suffix.length)) ? oldOrder[1] : '';
    if (!title && !needsImageName(withoutRank(file))) return pending('O Danbooru não forneceu um título para sugerir outro nome.');
    return { name: (order || archiveOrder) + safeName(title || 'Danbooru', 68, 145) + ' [' + meta.id + ']' + suffix };
  }
  if (!title) return pending('O Pixiv não forneceu o título desta obra.');
  if (meta.ugoira) return { name: order + safeName(title, 68, 145) + ' ' + meta.id + '_ugoira' + suffix };
  if (/^video\//i.test(file.mimeType)) return pending('O Pixiv não identificou a obra como animação.');
  const page = identity.page ?? (meta.pages === 1 ? 0 : null);
  if (identity.ambiguousPage || page === null || page >= meta.pages) {
    return pending('A página do Pixiv ainda precisa ser confirmada para renomear.');
  }
  return { name: order + safeName(title, 68, 145) + ' ' + meta.id + '_p' + page + suffix };
}
