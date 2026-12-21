import { safeName } from './archive.mjs';
import { artistCredits } from './content.mjs';
import { mappedArtistFolder } from './drive-targets.mjs';
import { artistFolder as pixivFolder, artistId, pixivId } from '../pixiv.mjs';
import { illustrationDestination, illustrationPath, normalizedFolderName } from '../illustration-sources.mjs';
import { findIllustrationLibrary } from '../gdrive/illustration-library.mjs';

const folderType = 'application/vnd.google-apps.folder';

async function matches(client, query, match, signal) {
  const found = new Map();
  const pages = new Set();
  let page;
  do {
    if (pages.has(page) || pages.size >= 200) throw new Error('A listagem do Drive ficou incompleta.');
    pages.add(page);
    const response = await client.list({ ...query, page, kind: 'folder' }, signal);
    if (response.account !== client.account) throw Object.assign(new Error('A conta do Drive mudou.'), { status: 409 });
    for (const file of response.files) {
      if (file.mimeType === folderType && match(file.name)) found.set(file.id, file);
    }
    page = response.next;
  } while (page);
  return [...found.values()];
}

const exactName = name => candidate => normalizedFolderName(candidate) === normalizedFolderName(name);

async function artistFolder(client, root, { name, pixiv, legacy }, signal) {
  const find = () => matches(client, { folder: root.id },
    pixiv ? candidate => artistId(candidate) === pixiv : exactName(name), signal);
  const existing = await find();
  if (existing.length > 1) throw new Error('Há mais de uma pasta para este artista.');
  if (existing.length) return existing[0];
  if (legacy) throw new Error('A pasta do envio anterior mudou. Confira o histórico antes de iniciar outro lote.');
  signal.throwIfAborted();
  try { return await client.createFolder(root.id, name); }
  catch (error) {
    if (error.status !== 409) throw error;
    const retry = await find();
    if (retry.length === 1) return retry[0];
    throw error;
  }
}

export function archiveArtist(job, entry, mappings, legacy = false) {
  const { metadata } = entry;
  if (legacy) return { collection: 'Danbooru', name: safeName(metadata.autoria || 'Artista não identificado', 100), legacy };
  const provider = metadata.provedor_download ?? job.platform;
  const destination = provider === 'danbooru' ? 'Danbooru' : provider === 'pixiv' ? 'Shaft' : null;
  if (!destination) throw new Error('A origem desta ilustração não tem um destino no acervo.');
  const artists = artistCredits(metadata.artistas);
  const galleryPrefix = 'Danbooru · ';
  const galleryArtist = destination === 'Danbooru' && job.platform === 'danbooru' && job.label?.startsWith(galleryPrefix)
    ? job.label.slice(galleryPrefix.length) : null;
  // A saved artist gallery can route a collaboration while retaining every credit.
  const artist = artists.length === 1 ? artists[0] : artists.find(credit => credit.name === galleryArtist);
  if (!artist) throw new Error('Confirme a autoria da ilustração antes de enviá-la ao Drive.');
  const pixiv = destination === 'Shaft' && pixivId.test(artist.id ?? '') ? artist.id : null;
  if (destination === 'Shaft' && !pixiv) throw new Error('O Pixiv não informou um ID de artista verificável.');
  const tags = destination === 'Danbooru' ? [artist.name] : (entry.danbooruArtists ?? []);
  const mapped = mappedArtistFolder(mappings, { tags, pixiv });
  const mime = entry.mime || (/\.gif$/i.test(metadata.arquivo_pixiv ?? metadata.nome_original ?? '') ? 'image/gif' : '');
  return { collection: illustrationDestination(destination, mime), mapped, pixiv,
    name: pixiv ? pixivFolder(safeName(artist.name, 70, 160), pixiv) : safeName(artist.name, 100) };
}

export function artistDestination(client, inspect, signal) {
  let library;
  const dirs = new Map();
  return async function destination(route, state) {
    const { mapped, collection, pixiv, name, legacy } = route;
    if (state?.target) {
      if (state.mapped && mapped !== state.target) {
        throw new Error('O destino mudou durante o envio. Confira o destino anterior e o histórico antes de iniciar outro lote.');
      }
      const target = await inspect(state.target);
      if (target.branch !== collection) throw new Error('O envio anterior aponta para outra coleção. Confira o histórico antes de iniciar outro lote.');
      return { ...target, mapped: state.mapped };
    }
    const key = JSON.stringify([collection, mapped, pixiv ?? name, Boolean(legacy)]);
    if (dirs.has(key)) return dirs.get(key);
    if (mapped && !legacy) {
      const target = await inspect(mapped).catch(error => {
        if (![403, 404].includes(error.status)) throw error;
        return null;
      });
      if (target?.branch === collection) {
        const resolved = { ...target, mapped: true };
        dirs.set(key, resolved);
        return resolved;
      }
    }
    library ??= await findIllustrationLibrary(client, signal);
    const root = library?.branches.get(collection);
    if (!root) throw new Error('A pasta ' + illustrationPath(collection) + ' precisa existir no Meu Drive.');
    const folder = await artistFolder(client, root, route, signal);
    const target = await inspect(folder.id);
    if (target.branch !== collection) throw new Error('A pasta do artista saiu de ' + illustrationPath(collection) + '.');
    dirs.set(key, target);
    return target;
  };
}
