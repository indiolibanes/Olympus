import { apiPath, headerName } from '../host.mjs';
import { driveClient, DriveApiError } from '../gdrive/api.mjs';
import { publicationFilename, safeName } from '../iris/archive.mjs';
import { archiveArtist, artistDestination } from '../iris/drive-destination.mjs';
import { irisTransfers, recordActivity } from './journal.mjs';

export { archiveArtist };

async function uploadResponse(action, account, { body, signal, headers = {}, range } = {}) {
  const deadline = AbortSignal.timeout(45_000);
  const boundedSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let response;
  try {
    response = await fetch(apiPath('mobile-drive-iris-' + action), {
      method: range ? 'PUT' : 'POST', redirect: 'manual', credentials: 'same-origin', signal: boundedSignal,
      headers: { Accept: 'application/json', [headerName('Account')]: account, ...headers,
        ...(range ? { 'Content-Range': range } : { 'Content-Type': 'application/json' }) },
      body: range ? body : JSON.stringify(body ?? {}),
    });
  } catch {
    signal?.throwIfAborted();
    throw new DriveApiError('O Drive não respondeu à etapa de envio. Retome o lote para conferir o arquivo reservado.', 0);
  }
  const value = await response.json().catch(() => null);
  signal?.throwIfAborted();
  if (deadline.aborted) throw new DriveApiError('O Drive não confirmou a etapa a tempo. Retome o lote para conferir o arquivo reservado.', 0);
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
    const destination = artistDestination(client,
      id => uploadResponse('target', account, { body: { id }, signal }), signal);
    const transfers = irisTransfers(account, job.id);
    const action = { id: job.id, type: 'iris-drive', at: Date.now(), label: job.label, scheduledAt: job.scheduledAt };
    const summary = { confirmed: 0, prior: 0, failed: 0 };
    for (const [index, entry] of files.entries()) {
      signal.throwIfAborted();
      let path;
      const stored = entry.originalFilename ?? safeName(entry.metadata.arquivo_pixiv ?? entry.metadata.nome_original, 160);
      const key = String(entry.index);
      const state = await transfers.get(key);
      const meta = entry.metadata;
      // A sealed reservation must retain the name it was issued for, even across upgrades.
      const name = state?.reservation ? stored : publicationFilename(stored, entry.mime, {
        platform: meta.provedor_download, page: meta.pagina, title: meta.titulo,
      }, (job.indices?.[entry.index] ?? entry.index) + 1);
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
        progress(index + 1, files.length, path, summary.confirmed + summary.prior);
        const legacy = meta.nome_original;
        if (!state?.reservation && meta.provedor_download === 'danbooru' && legacy !== name &&
            /^[a-f0-9]{32}\.\w{2,5}$/i.test(legacy)) {
          const existing = await client.list({ folder: target.id, within: target.id, search: legacy }, signal);
          if (existing.account !== account || existing.next) throw new Error('Não foi possível conferir a pasta do Drive.');
          if (existing.files.some(file => file.name === legacy)) {
            throw new Error('Já existe um arquivo com o nome original no Drive. Confira antes de enviar outra cópia.');
          }
        }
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
