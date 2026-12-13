import { apiPath, headerName } from '../host.mjs';
import { driveClient, DriveApiError } from '../gdrive/api.mjs';
import { safeName } from '../iris/archive.mjs';
import { illustrationRootName, normalizedFolderName } from '../illustration-sources.mjs';
import { irisTransfers, recordActivity } from './journal.mjs';

const folderType = 'application/vnd.google-apps.folder';

async function matches(client, query, name, signal) {
  const found = new Map();
  const pages = new Set();
  let page;
  do {
    if (pages.has(page) || pages.size >= 200) throw new Error('A listagem do Drive ficou incompleta.');
    pages.add(page);
    const response = await client.list({ ...query, page, kind: 'folder' }, signal);
    for (const file of response.files) {
      if (file.mimeType === folderType && normalizedFolderName(file.name) === normalizedFolderName(name)) found.set(file.id, file);
    }
    page = response.next;
  } while (page);
  return [...found.values()];
}

async function catalog(client, signal) {
  const roots = await matches(client, { search: illustrationRootName }, illustrationRootName, signal);
  const destinations = [];
  for (const root of roots) {
    destinations.push(...await matches(client, { folder: root.id }, 'Danbooru', signal));
  }
  if (destinations.length !== 1) throw new Error(destinations.length
    ? 'Há mais de uma pasta Illusts/Danbooru no Drive. Revise os destinos duplicados.'
    : 'A pasta Illusts/Danbooru precisa existir no Meu Drive.');
  return destinations[0];
}

async function artistFolder(client, root, name, signal) {
  const find = () => matches(client, { folder: root.id }, name, signal);
  const existing = await find();
  if (existing.length > 1) throw new Error('Há mais de uma pasta para este artista.');
  if (existing.length) return existing[0];
  try { return await client.createFolder(root.id, name); }
  catch (error) {
    if (error.status !== 409) throw error;
    const retry = await find();
    if (retry.length === 1) return retry[0];
    throw error;
  }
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
  await checkpoint({ reservation });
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

export async function saveIrisArchive(job, files, { signal, progress, client = driveClient() }) {
  const session = await client.session(signal);
  if (!session.connected || !session.account) throw new Error('Conecte o Meu Drive para guardar as ilustrações.');
  const { account } = session;
  document.dispatchEvent(new CustomEvent('rhea:activity-account', { detail: { account } }));
  const execute = async () => {
    const root = await catalog(client, signal);
    const dirs = new Map();
    const transfers = irisTransfers(account, job.id);
    const action = { id: job.id, type: 'iris-drive', at: Date.now(), label: job.label, scheduledAt: job.scheduledAt };
    const summary = { confirmed: 0, prior: 0, failed: 0 };
    for (const [index, entry] of files.entries()) {
      signal.throwIfAborted();
      const artist = safeName(entry.metadata.autoria || 'Artista não identificado', 100);
      const path = 'Illusts/Danbooru/' + artist;
      const name = safeName(entry.metadata.arquivo_pixiv ?? entry.metadata.nome_original, 160);
      const key = String(entry.index);
      progress(index + 1, files.length, path);
      const state = await transfers.get(key);
      if (state?.file) {
        await recordActivity('iris', account, action, { key: state.file.id, at: state.at,
          name: state.file.name, to: state.path, result: 'confirmed' });
        summary.prior++;
        continue;
      }

      let file;
      try {
        if (!dirs.has(artist)) dirs.set(artist, await artistFolder(client, root, artist, signal));
        const target = dirs.get(artist);
        file = await transfer(account, target, entry, name, state, value => transfers.save(key, value), signal);
        if (!file?.id || file.name !== name || file.size !== entry.blob.size || file.parent !== target.id) {
          throw new Error('O Drive devolveu um arquivo divergente.');
        }
      } catch (error) {
        signal.throwIfAborted();
        await recordActivity('iris', account, action, { key: 'failed:' + key + ':' + Date.now(), at: Date.now(),
          name, to: path, result: 'failed', note: error.message });
        summary.failed++;
        if ([0, 401, 403, 429, 503].includes(error.status)) break;
        continue;
      }
      const at = Date.now();
      await transfers.save(key, { file, at, path });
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
