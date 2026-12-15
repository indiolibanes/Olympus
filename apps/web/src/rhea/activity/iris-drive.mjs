import { apiPath, headerName } from '../host.mjs';
import { driveClient, DriveApiError } from '../gdrive/api.mjs';
import { publicationFilename, safeName } from '../iris/archive.mjs';
import { archiveArtist, artistDestination } from '../iris/drive-destination.mjs';
import { irisTransfers, recordActivity } from './journal.mjs';
import { sameBytes } from '../iris/pixiv-media.mjs';
import { BodySizeError, readBytes } from '../iris/limits.mjs';
import { pause } from '../iris/engine.mjs';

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
  const value = await response.json().catch(error => {
    signal?.throwIfAborted();
    if (response.ok && (deadline.aborted || error instanceof TypeError)) {
      throw new DriveApiError('A resposta do envio foi interrompida.', 0);
    }
    return null;
  });
  signal?.throwIfAborted();
  if (deadline.aborted) throw new DriveApiError('O Drive não confirmou a etapa a tempo. Retome o lote para conferir o arquivo reservado.', 0);
  if (!response.ok || !value) {
    const detail = response.ok ? '' : ' (HTTP ' + response.status + ')';
    throw new DriveApiError(value?.error || 'O Drive não confirmou o envio' + detail + '.', response.status, value);
  }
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

const nameConflict = error => error.status === 409 && error.data?.code === 'name_conflict';
const conflictError = message => new DriveApiError(message, 409, { code: 'name_conflict' });
const interrupted = error => [0, 502, 503, 504].includes(error.status);
const retryDelays = [2000, 5000, 10000, 20000, 40000];

async function retryDrive(run, signal, notify, name = '') {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await run();
    } catch (error) {
      signal.throwIfAborted();
      if (!interrupted(error) || attempt >= retryDelays.length) throw error;
      const delay = retryDelays[attempt];
      const reason = error.status ? 'HTTP ' + error.status : 'Conexão interrompida';
      notify?.(reason + ' · Nova tentativa ' + (attempt + 1) + ' de ' + retryDelays.length
        + ' em ' + delay / 1000 + ' s. ' + name);
      await pause(delay, signal);
      // A suspended tab must not consume retries while waiting for the user or network.
      if (document.hidden || navigator.onLine === false) {
        await new Promise((resolve, reject) => {
          const listeners = new AbortController();
          const options = { signal: listeners.signal };
          function check() {
            if (!signal.aborted && (document.hidden || navigator.onLine === false)) {
              notify?.(navigator.onLine === false ? 'Aguardando conexão para continuar automaticamente.'
                : 'O envio continuará quando você voltar à Íris.');
              return;
            }
            listeners.abort();
            if (signal.aborted) reject(signal.reason);
            else resolve();
          }
          document.addEventListener('visibilitychange', check, options);
          window.addEventListener('online', check, options);
          window.addEventListener('pageshow', check, options);
          signal.addEventListener('abort', check, options);
          check();
        });
      }
      notify?.('Retomando a conferência no Drive… ' + name);
    }
  }
}

async function conflictOriginal(client, target, account, entry, names, signal) {
  const candidates = new Map();
  for (const name of new Set(names)) {
    const existing = await client.list({ folder: target.id, within: target.id, search: name.slice(0, 150) }, signal);
    if (existing.account !== account) throw new DriveApiError('A conta do Drive mudou.', 403);
    if (existing.next) throw new DriveApiError('A conferência do nome no Drive ficou incompleta.', 503);
    for (const file of existing.files) {
      if (file.name === name && file.parent === target.id && file.size === entry.blob.size &&
          file.mimeType === entry.mime) candidates.set(file.id, file);
    }
  }
  // Verify the bytes of a single same-name candidate. A name and size alone are
  // not a receipt, and ambiguous or different copies must stay untouched.
  if (!candidates.size) {
    let page;
    const seen = new Set();
    const aliases = new Set(names.flatMap(name => [name, name.replace(/^\d{3,}-(?=.+ \[\d+\]\.|Danbooru \d+\.)/, '')]));
    do {
      if (seen.has(page) || seen.size >= 200) throw new DriveApiError('A conferência dos nomes no Drive ficou incompleta.', 503);
      seen.add(page);
      const existing = await client.list({ folder: target.id, kind: 'image', page }, signal);
      if (existing.account !== account) throw new DriveApiError('A conta do Drive mudou.', 403);
      for (const file of existing.files) {
        const rank = /^\d{3,}-/.exec(file.name);
        if (rank && aliases.has(file.name.slice(rank[0].length)) && file.parent === target.id &&
            file.size === entry.blob.size && file.mimeType === entry.mime) candidates.set(file.id, file);
      }
      page = existing.next;
    } while (page);
  }
  if (candidates.size !== 1) return null;
  const [candidate] = candidates.values();
  if (/^[0-9a-f]{64}$/.test(candidate.sha256 ?? '')) {
    const content = await entry.blob.arrayBuffer();
    signal.throwIfAborted();
    const hash = await crypto.subtle.digest('SHA-256', content);
    signal.throwIfAborted();
    const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    return hex === candidate.sha256 ? candidate : null;
  }
  const compareSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  try {
    const response = await fetch(apiPath('mobile-drive-image') + '?' + new URLSearchParams({ id: candidate.id, quality: 'analysis' }), {
      signal: compareSignal, redirect: 'error', cache: 'no-store', credentials: 'same-origin',
      headers: { [headerName('Account')]: account, Accept: '*/*' },
    });
    if ([401, 403, 429].includes(response.status)) {
      await response.body?.cancel();
      throw new DriveApiError('O Drive interrompeu a conferência do arquivo existente.', response.status);
    }
    if ([404, 413, 415].includes(response.status)) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new DriveApiError('O Drive não confirmou o conteúdo do arquivo existente.', response.status);
    }
    const bytes = await readBytes(response, entry.blob.size, compareSignal);
    return await sameBytes(entry.blob, bytes, compareSignal) ? candidate : null;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof BodySizeError) return null;
    if (error instanceof TypeError || compareSignal.aborted) {
      throw new DriveApiError('A conferência do arquivo existente foi interrompida.', 0);
    }
    throw error;
  }
}

async function existingOriginal(client, target, account, entry, source, signal, inventory) {
  if (entry.metadata.provedor_download !== 'danbooru' || !source?.md5) return null;
  if (!inventory.has(target.id)) {
    const files = [];
    let page;
    const pages = new Set();
    do {
      signal.throwIfAborted();
      if (pages.has(page) || pages.size >= 200) throw new DriveApiError('Não foi possível conferir toda a pasta do Drive.', 503);
      pages.add(page);
      const existing = await client.list({ folder: target.id, kind: 'image', page }, signal);
      if (existing.account !== account) throw new DriveApiError('A conta do Drive mudou.', 403);
      files.push(...existing.files);
      page = existing.next;
    } while (page);
    inventory.set(target.id, files);
  }
  const matches = inventory.get(target.id).filter(file => file.parent === target.id &&
    file.md5 === source.md5 && file.size === entry.blob.size && file.mimeType === entry.mime);
  if (matches.length > 1) throw conflictError('O Drive já contém mais de uma cópia deste original. Confira o arquivo em conflito.');
  return matches[0] ?? null;
}

export async function saveIrisArchive(job, files, { signal, progress, onConfirmed, onAccount, onRetry, reconcile = false, client = driveClient() }) {
  const retry = (run, name) => retryDrive(run, signal, onRetry, name);
  const session = await retry(() => client.session(signal));
  if (!session.connected || !session.account) throw new Error('Conecte o Meu Drive para guardar as ilustrações.');
  const { account } = session;
  document.dispatchEvent(new CustomEvent('rhea:activity-account', { detail: { account } }));
  const execute = async () => {
    await onAccount?.(account);
    const inventory = new Map();
    const orderedFolders = new Set();
    const { artists } = await retry(() => uploadResponse('targets', account, { signal }));
    const destination = artistDestination(client,
      id => retry(() => uploadResponse('target', account, { body: { id }, signal })), signal);
    const transfers = irisTransfers(account, job.id);
    const action = { id: job.id, type: 'iris-drive', at: Date.now(), label: job.label, scheduledAt: job.scheduledAt };
    const summary = { confirmed: 0, prior: 0, failed: 0, conflicts: [] };
    for (const [index, entry] of files.entries()) {
      signal.throwIfAborted();
      let path;
      const stored = entry.originalFilename ?? safeName(entry.metadata.arquivo_pixiv ?? entry.metadata.nome_original, 160);
      const key = String(entry.index);
      let state = await transfers.get(key);
      const meta = entry.metadata;
      // A sealed reservation must retain the name it was issued for, even across upgrades.
      const name = state?.reservation ? stored : publicationFilename(stored, entry.mime, {
        platform: meta.provedor_download, page: meta.pagina, title: meta.titulo,
      }, (job.indices?.[entry.index] ?? entry.index) + 1);
      if (state?.file) {
        const parent = state.target ?? state.file.parent;
        if (parent) orderedFolders.add(parent);
        onConfirmed?.(entry);
        await recordActivity('iris', account, action, { key: state.file.id, at: state.at,
          name: state.file.name, to: state.path, result: 'confirmed' });
        summary.prior++;
        continue;
      }

      let file, folder;
      try {
        const route = archiveArtist(job, entry, artists, Boolean(state?.reservation && !state.target));
        const target = await destination(route, state);
        folder = target.id;
        path = target.path;
        progress(index + 1, files.length, path, summary.confirmed + summary.prior);
        if (reconcile && !state?.reservation) {
          file = await existingOriginal(client, target, account, entry, job.rows[job.indices[entry.index]]?.item, signal, inventory);
        }
        const legacy = meta.nome_original;
        const hasLegacyName = meta.provedor_download === 'danbooru' && legacy !== name && /^[a-f0-9]{32}\.\w{2,5}$/i.test(legacy);
        if (!file && !state?.reservation && hasLegacyName) {
          const existing = await client.list({ folder: target.id, within: target.id, search: legacy }, signal);
          if (existing.account !== account) throw new DriveApiError('A conta do Drive mudou.', 403);
          if (existing.next) throw new DriveApiError('A conferência do nome no Drive ficou incompleta.', 503);
          if (existing.files.some(file => file.name === legacy)) {
            file = await conflictOriginal(client, target, account, entry, [legacy], signal);
            if (!file) throw conflictError('Já existe um arquivo com o nome original, mas a identidade do conteúdo não foi comprovada.');
          }
        }
        if (!file) {
          await retry(async () => {
            try {
              file = await transfer(account, target, entry, name, state, async value => {
                state = { ...value, mapped: Boolean(target.mapped) };
                await transfers.save(key, state);
              }, signal);
              if (!file?.id || file.name !== name || file.size !== entry.blob.size || file.parent !== target.id) {
                throw new Error('O Drive devolveu um arquivo divergente.');
              }
              return;
            } catch (error) {
              signal.throwIfAborted();
              // The start endpoint checks the reserved ID before reporting this conflict.
              if (nameConflict(error)) {
                file = await conflictOriginal(client, target, account, entry, hasLegacyName ? [name, legacy] : [name], signal);
                if (file) return;
                throw conflictError('O Drive contém um arquivo com este nome e o conteúdo idêntico não foi comprovado.');
              }
              throw error;
            }
          }, name);
          inventory.get(target.id)?.push(file);
        }
      } catch (error) {
        signal.throwIfAborted();
        await recordActivity('iris', account, action, { key: 'failed:' + key + ':' + Date.now(), at: Date.now(),
          name, to: path, result: 'failed', note: error.message });
        if (nameConflict(error)) {
          summary.conflicts.push({ indices: entry.indices, name, issue: error.message });
          continue;
        }
        summary.failed++;
        summary.issue ??= error.message;
        if (interrupted(error) || [401, 403, 429].includes(error.status)) break;
        continue;
      }
      const at = Date.now();
      await transfers.save(key, { file, at, path, target: folder });
      orderedFolders.add(folder);
      onConfirmed?.(entry);
      await recordActivity('iris', account, action, { key: file.id, at, name: file.name, to: path, result: 'confirmed' });
      summary.confirmed++;
    }
    if (!summary.failed) {
      for (const id of orderedFolders) {
        onRetry?.('Atualizando a ordem das ilustrações na pasta do artista…');
        try {
          let result;
          do {
            result = await retry(() => uploadResponse('order', account, { body: { id }, signal }));
            if (typeof result.complete !== 'boolean') throw new Error('O Drive não confirmou a ordem da pasta.');
          } while (!result.complete);
        } catch (error) {
          signal.throwIfAborted();
          summary.issue = 'A ordem da pasta ainda precisa ser atualizada. ' + error.message;
          return { ...summary, pending: 0, orderPending: true };
        }
      }
    }
    return { ...summary, pending: files.length - summary.confirmed - summary.prior - summary.failed - summary.conflicts.length };
  };
  return navigator.locks?.request
    ? navigator.locks.request('rhea-iris-drive-' + account, { ifAvailable: true }, lock => {
      if (!lock) throw new Error('Já há um envio da Íris para esta conta.');
      return execute();
    }) : execute();
}
