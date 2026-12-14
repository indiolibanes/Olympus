import { artistFolder } from '../pixiv.mjs';
import { artistCredits } from './content.mjs';

const reserved = /^(?:R18|AI|Pixiv|Para revisar|origens\.json|Artista não identificado|CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:$|\.)/i;

const encoder = new TextEncoder();

export function safeName(input, length = 135, byteLimit = 220) {
  const clean = String(input ?? '').normalize('NFC').replace(/\p{Cf}/gu, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_').replace(/^[. ]+/, '');
  const characters = [...clean].slice(0, length);
  let bytes = 0;
  let end = 0;
  while (end < characters.length) {
    bytes += encoder.encode(characters[end]).byteLength;
    if (bytes > byteLimit) break;
    end++;
  }
  return characters.slice(0, end).join('').replace(/[. ]+$/, '') || 'imagem';
}

export function archiveFolders() {
  const folders = new Map();
  const names = new Set();
  return item => {
    const category = [item.fromDanbooru && 'Pixiv', item.sourceDeleted === true && 'Para revisar', item.adult === true && 'R18', item.ai === true && 'AI'].filter(Boolean);
    let folder = 'Artista não identificado';
    const artists = artistCredits(item.artists?.length ? item.artists : item.credit)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR') || (a.id ?? '').localeCompare(b.id ?? ''));
    if (artists.length) {
      const key = JSON.stringify(artists.map(({ name, id }) => id ?? name));
      folder = folders.get(key);
      if (!folder) {
        const label = artists.map(({ name, id }) => item.platform === 'pixiv' && id
          ? artistFolder(safeName(name, 70, 160), id)
          : safeName(name, 70) + (id ? ' (' + id + ')' : '')).join(' & ');
        const base = (reserved.test(label) ? '_' : '') + safeName(label, 100);
        folder = base;
        for (let index = 2; names.has(folder.toLowerCase()); index++) folder = base + ' (' + index + ')';
        folders.set(key, folder);
        names.add(folder.toLowerCase());
      }
    }
    return [...category, folder].join('/');
  };
}

const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif' };

export function sourceFilename(url) {
  const segment = url.pathname.split('/').at(-1) || '';
  try { return decodeURIComponent(segment); }
  catch { return segment; }
}

// Some origins declare a download name separately from the URL used to store the bytes.
export function declaredFilename(disposition) {
  if (!disposition || disposition.length > 4096) return null;
  const extended = /;\s*filename\*=UTF-8'[^']*'([^;]+)/i.exec(disposition);
  const plain = /;\s*filename\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(disposition);
  let name = plain?.[1] ?? plain?.[2];
  if (extended) {
    try { name = decodeURIComponent(extended[1].trim()); } catch { /* Try the plain filename. */ }
  }
  return name && /^.+\.(?:avif|gif|jpe?g|jfif|png|webp)$/iu.test(name) &&
    !/[<>:"/\\|?*\p{Cc}\p{Cf}]/u.test(name) && name.length <= 200 ? name : null;
}

// Preserve the source spelling and extension whenever the name is safe as a single archive entry.
export function archiveFilename(name, mime) {
  const extension = name?.match(/\.[a-z0-9]{1,8}$/i)?.[0] || (extensions[mime] ? '.' + extensions[mime] : '');
  const stem = name?.replace(/\.[a-z0-9]{1,8}$/i, '') || '';
  const candidate = stem + extension;
  const safe = stem && !reserved.test(stem) && !/^[. ]|[. ]$|[<>:"/\\|?*\p{Cc}\p{Cf}]/u.test(stem) &&
    candidate.length <= 200 && encoder.encode(candidate).byteLength <= 255;
  if (safe) return candidate;
  const cleaned = safeName(stem || name, 160, 220);
  return (reserved.test(cleaned) ? '_' : '') + cleaned + extension;
}

// Keep the original basename even when different images have the same name.
export function uniqueArchivePath(name, used) {
  const split = name.lastIndexOf('/') + 1;
  const folder = name.slice(0, split);
  const basename = name.slice(split);
  let path = name;
  for (let index = 2; used.has(path.normalize('NFC').toLowerCase()); index++) {
    path = folder + index + '/' + basename;
  }
  used.add(path.normalize('NFC').toLowerCase());
  return path;
}

// A CDN storage key is not an author-supplied filename. Keep it in the manifest.
export function publicationFilename(original, mime, item, position) {
  const name = archiveFilename(original, mime);
  const hash = /^[a-f0-9]{32}(\.(?:jpe?g|gif|png|avif|webp))$/i.exec(name);
  const id = /\/posts\/([1-9]\d{0,15})\/?(?:[?#].*)?$/.exec(item.page ?? '')?.[1];
  if (!hash || !id || item.platform !== 'danbooru') return name;
  const prefix = Number.isSafeInteger(position) && position > 0 ? String(position).padStart(3, '0') + '-' : '';
  const title = typeof item.title === 'string' ? item.title.trim() : '';
  if (!title || /^[a-f0-9]{32}(?:\.\w+)?$/i.test(title)) return prefix + 'Danbooru ' + id + hash[1];
  return prefix + safeName(title, 100, 200) + ' [' + id + ']' + hash[1];
}
