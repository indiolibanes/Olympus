// The Private relay uses this contract to verify receipts from older Iris uploads.
import { descriptionSources } from '../illustration-sources.mjs';

export const irisArchiveProperties = id => ({ irisArchive: id });

function publication(file, branch) {
  const isDanbooru = branch === 'Danbooru';
  const ids = new Set();
  for (const source of descriptionSources(file.description)) {
    const { origin, pathname } = new URL(source);
    const id = isDanbooru
      ? (['https://danbooru.donmai.us', 'https://safebooru.donmai.us'].includes(origin) &&
        /^\/posts\/([1-9]\d{0,19})\/?$/.exec(pathname)?.[1])
      : (origin === 'https://www.pixiv.net' &&
        /^\/(?:[a-z]{2}\/)?artworks\/([1-9]\d{0,19})\/?$/.exec(pathname)?.[1]);
    if (id) ids.add(id);
  }
  return ids.size === 1 ? [...ids][0] : null;
}

function legacyBase(name, post) {
  if (name.includes(' [' + post + '].') || new RegExp('^\\d{3,}-Danbooru ' + post + '\\.').test(name)) {
    return name.replace(/^\d{3,}-/, '');
  }
  return name;
}

export function irisReceiptName(file, expected) {
  if (file.name === expected) return true;
  if (file.properties?.irisArchive !== file.id || !/^\d{3,}$/.test(file.properties?.irisRank ?? '')) return false;
  return ['Danbooru', 'Shaft'].some(branch => {
    const post = publication(file, branch);
    if (!post) return false;
    const original = branch === 'Danbooru' ? legacyBase(expected, post) : expected;
    return file.name === file.properties.irisRank + '-' + original;
  });
}
