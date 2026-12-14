import { apiPath, headerName } from '../host.mjs';
import { driveClient, DriveApiError } from '../gdrive/api.mjs';
import { safeName } from '../iris/archive.mjs';
import { artistCredits } from '../iris/content.mjs';
import { mappedArtistFolder } from '../iris/drive-targets.mjs';
import { artistFolder as pixivFolder, artistId, pixivId } from '../pixiv.mjs';
import { illustrationDestination, illustrationPath, normalizedFolderName } from '../illustration-sources.mjs';
import { findIllustrationLibrary } from '../gdrive/illustration-library.mjs';
import { irisTransfers, recordActivity } from './journal.mjs';

const folderType = 'application/vnd.google-apps.folder';

async function matches(client, query, match, signal) {
  const found = new Map();
  const pages = new Set();
  let page;
  do {
    if (pages.has(page) || pages.size >= 200) throw new Error('A listagem do Drive ficou incompleta.');
    pages.add(page);
    const response = await client.list({ ...query, page, kind: 'folder' }, signal);
    if (response.account !== client.account) throw new DriveApiError('A conta do Drive mudou.', 409);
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
  if (artists.length !== 1) throw new Error('Confirme a autoria da ilustração antes de enviá-la ao Drive.');
  const artist = artists[0];
  const pixiv = destination === 'Shaft' && pixivId.test(artist.id ?? '') ? artist.id : null;
  if (destination === 'Shaft' && !pixiv) throw new Error('O Pixiv não informou um ID de artista verificável.');
  const tags = destination === 'Danbooru' ? [artist.name] : (entry.danbooruArtists ?? []);
  const mapped = mappedArtistFolder(mappings, { tags, pixiv });
  const mime = entry.mime || (/\.gif$/i.test(metadata.arquivo_pixiv ?? metadata.nome_original ?? '') ? 'image/gif' : '');
  return { collection: illustrationDestination(destination, mime), mapped, pixiv,
    name: pixiv ? pixivFolder(safeName(artist.name, 70, 160), pixiv) : safeName(artist.name, 100) };
}

async function uploadResponse(action, account, { body, signal, headers = {}, range } = {}) {
  const response = await fetch(apiPath('mobile-drive-iris-' + action), {
    method: range ? 'PUT' : 'POST', redirect: 'manual', credentials: 'same-origin', signal,
    headers: { Accept: 'application/json', [headerName('Account')]: account, ...headers,
      ...(range ? { 'Content-Range': range } : { 'Content-Type': 'application/json' }) },
    body: range ? body : JSON.stringify(body ?? {}),
  });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value) throw new DriveApiError(value?.error || 'O Drive não confirmou o envio.', response.status, value);
  return value;
}

async function transfer(account, folder, entry, name, state, checkpoint, signal) {
  const { blob } = entry;
  const send = (action, options) => uploadResponse(action, account, { ...options, signal });
  const reservation = state?.reservation ?? (await send('reserve', {
    body: { parent: folder.id, name, size: blob.size, origins: [entry.metadata.pagina, entry.metadata.fonte,
      ...(entry.metadata.outras_origens ?? [])].filter(Boolean).slice(0, 4), mimeType: entry.mime || ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
      avif: 'image/avif', webp: 'image/webp' })[name.split('.').at(-1)?.toLowerCase()] },
  })).reservation;
  if (!reservation) throw new Error('O Drive não reservou um identificador para o envio.');
  await checkpoint({ reservation, target: folder.id });
  // Reopening a reservation first rechecks the reserved file ID on the server. It doesn't duplicate a confirmed upload.
  const start = await send('start', { headers: { [headerName('Reservation')]: reservation } });
  if (start.file) return start.file;
  if (!start.ticket || !Number.isSafeInteger(start.chunkSize) || start.chunkSize < 256 * 1024 || start.chunkSize > 2 * 1024 ** 2) {
    throw new Error('O Drive não abriu uma sessão de envio válida.');
  }
  let offset = 0;
  while (offset < blob.size) {
    signal.throwIfAborted();
    const end = Math.min(offset + start.chunkSize, blob.size);
    const result = await send('chunk', {
      headers: { [headerName('Upload')]: start.ticket },
      range: 'bytes ' + offset + '-' + (end - 1) + '/' + blob.size, body: blob.slice(offset, end),
    });
    if (result.file) return result.file;
    if (result.offset !== end || end === blob.size) throw new Error('O Drive não confirmou a etapa de envio.');
    offset = end;
  }
  throw new Error('O Drive não confirmou o arquivo.');
}

export async function saveIrisArchive(job, files, { signal, progress, onConfirmed, client = driveClient() }) {
  const session = await client.session(signal);
  if (!session.connected || !session.account) throw new Error('Conecte o Meu Drive para guardar as ilustrações.');
  const { account } = session;
  document.dispatchEvent(new CustomEvent('rhea:activity-account', { detail: { account } }));
  const execute = async () => {
    const { artists } = await uploadResponse('targets', account, { signal });
    let library;
    const dirs = new Map();
    const inspect = id => uploadResponse('target', account, { body: { id }, signal });
    async function destination(route, state) {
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
    }
    const transfers = irisTransfers(account, job.id);
    const action = { id: job.id, type: 'iris-drive', at: Date.now(), label: job.label, scheduledAt: job.scheduledAt };
    const summary = { confirmed: 0, prior: 0, failed: 0 };
    for (const [index, entry] of files.entries()) {
      signal.throwIfAborted();
      let path;
      const name = entry.originalFilename ?? safeName(entry.metadata.arquivo_pixiv ?? entry.metadata.nome_original, 160);
      const key = String(entry.index);
      const state = await transfers.get(key);
      if (state?.file) {
        onConfirmed?.(entry);
        await recordActivity('iris', account, action, { key: state.file.id, at: state.at,
          name: state.file.name, to: state.path, result: 'confirmed' });
        summary.prior++;
        continue;
      }

      let file;
      try {
        const route = archiveArtist(job, entry, artists, Boolean(state?.reservation && !state.target));
        const target = await destination(route, state);
        path = target.path;
        progress(index + 1, files.length, path);
        file = await transfer(account, target, entry, name, state,
          value => transfers.save(key, { ...value, mapped: Boolean(target.mapped) }), signal);
        if (!file?.id || file.name !== name || file.size !== entry.blob.size || file.parent !== target.id) {
          throw new Error('O Drive devolveu um arquivo divergente.');
        }
      } catch (error) {
        signal.throwIfAborted();
        await recordActivity('iris', account, action, { key: 'failed:' + key + ':' + Date.now(), at: Date.now(),
          name, to: path, result: 'failed', note: error.message });
        summary.failed++;
        summary.issue ??= error.message;
        if ([0, 401, 403, 429, 503].includes(error.status)) break;
        continue;
      }
      const at = Date.now();
      await transfers.save(key, { file, at, path });
      onConfirmed?.(entry);
      await recordActivity('iris', account, action, { key: file.id, at, name, to: path, result: 'confirmed' });
      summary.confirmed++;
    }
    return { ...summary, pending: files.length - summary.confirmed - summary.prior - summary.failed };
  };
  return navigator.locks?.request
    ? navigator.locks.request('rhea-iris-drive-' + account, { ifAvailable: true }, lock => {
      if (!lock) throw new Error('Já há um envio da Íris para esta conta.');
      return execute();
    }) : execute();
}
