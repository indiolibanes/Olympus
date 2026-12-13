import { pixivId } from '../pixiv.mjs';

const driveId = /^[\w-]{5,200}$/;
const tagName = /^[^\s,;]{1,180}$/u;

export function irisDriveMappings(env, actor) {
  if (!actor || actor !== env.IRIS_SUB || !env.SHAFT_ARTISTS) return { root: null, artists: [] };
  try {
    const artists = JSON.parse(env.SHAFT_ARTISTS);
    if (!driveId.test(env.SHAFT_ROOT ?? '') || !Array.isArray(artists) || artists.length > 500) return null;
    if (artists.some(row => typeof row?.folder !== 'string' || !driveId.test(row.folder) || row.folder === env.SHAFT_ROOT ||
      !(row.tag || row.pixiv) || (row.tag && (typeof row.tag !== 'string' || !tagName.test(row.tag))) ||
      (row.pixiv && (typeof row.pixiv !== 'string' || !pixivId.test(row.pixiv))))) return null;
    return { root: env.SHAFT_ROOT, artists: artists.map(({ tag, pixiv, folder }) => ({ tag, pixiv, folder })) };
  } catch { return null; }
}

export function mappedArtistFolder(artists, { tags, pixiv }) {
  const forPixiv = pixiv ? artists.filter(row => row.pixiv === pixiv) : [];
  const matches = forPixiv.length ? forPixiv : artists.filter(row => row.tag && tags.includes(row.tag));
  const folders = new Set(matches.map(row => row.folder));
  if (folders.size > 1) throw new Error('Há mais de um destino do Hyperion para este artista. Revise os vínculos.');
  return [...folders][0] ?? null;
}
