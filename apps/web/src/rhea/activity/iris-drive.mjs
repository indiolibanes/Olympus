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

const uploadStages = {
  reserve: 'reserva do arquivo',
  start: 'abertura da sessão de envio',
  probe: 'conferência da sessão de envio',
  chunk: 'envio de trecho',
};
const chunkAlignment = 256 * 1024;
const expiredSession = error => ['expired_upload', 'invalid_upload'].includes(error.data?.code);

function uploadIssue(error, stage) {
  return new DriveApiError(uploadStages[stage] + ': ' + error.message, error.status, error.data);
}

async function transfer(account, folder, entry, name, state, checkpoint, signal) {
  const { blob } = entry;
  const send = async (action, options, stage = action) => {
    try {
      return await uploadResponse(action, account, { ...options, signal });
    } catch (error) {
      signal.throwIfAborted();
      throw uploadIssue(error, stage);
    }
  };
  const reservation = state?.reservation ?? (await send('reserve', {
    body: { parent: folder.id, name, size: blob.size, origins: [entry.metadata.pagina, entry.metadata.fonte,
      ...(entry.metadata.outras_origens ?? [])].filter(Boolean).slice(0, 4), mimeType: entry.mime || ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
      avif: 'image/avif', webp: 'image/webp' })[name.split('.').at(-1)?.toLowerCase()] },
  })).reservation;
  if (!reservation) throw new Error('O Drive não reservou um identificador para o envio.');

  const saved = { reservation, target: folder.id };
  if (!state?.reservation || !state.target) await checkpoint(saved);
  let { ticket, chunkSize } = state ?? {};
  let offset = 0;
  const sendChunk = (range, body, stage) => send('chunk', {
    headers: { [headerName('Upload')]: ticket }, range, body,
  }, stage);

  if (ticket) {
    try {
      const probe = await sendChunk('bytes */' + blob.size, undefined, 'probe');
      if (probe.file) return probe.file;
      offset = probe.offset;
    } catch (error) {
      if (!expiredSession(error)) throw error;
      await checkpoint(saved);
      ticket = undefined;
    }
  }
  if (!ticket) {
    // Opening a new session with the same reservation checks for an already committed file.
    const opened = await send('start', { headers: { [headerName('Reservation')]: reservation } });
    if (opened.file) return opened.file;
    ({ ticket, chunkSize } = opened);
    if (!ticket || !Number.isSafeInteger(chunkSize) || chunkSize < chunkAlignment ||
        chunkSize > 2 * 1024 ** 2 || chunkSize % chunkAlignment !== 0) {
      throw new DriveApiError('O Drive não abriu uma sessão de envio válida.', 502);
    }
    await checkpoint({ ...saved, ticket, chunkSize });
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= blob.size || offset % chunkAlignment !== 0) {
    throw new DriveApiError('O Drive não confirmou um ponto válido para retomar o arquivo.', 502);
  }
  while (offset < blob.size) {
    signal.throwIfAborted();
    const end = Math.min(offset + chunkSize, blob.size);
    const result = await sendChunk('bytes ' + offset + '-' + (end - 1) + '/' + blob.size, blob.slice(offset, end));
    if (result.file) return result.file;
    if (result.offset !== end || end === blob.size) {
      throw new DriveApiError('O Drive não confirmou o trecho enviado.', 502);
    }
    offset = end;
  }
}

// Each file costs three sequential round trips, so a few travel side by side.
export const driveConcurrency = 3;

// Runs tasks that share a key one after another; other keys are not delayed.
function serial() {
  const tails = new Map();
  return (key, run) => {
    const next = (tails.get(key) ?? Promise.resolve()).then(run);
    tails.set(key, next.catch(() => {}));
    return next;
  };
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
      if ((!interrupted(error) && error.data?.code !== 'expired_upload') || attempt >= retryDelays.length) throw error;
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
  const list = async () => {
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
    return files;
  };
  if (!inventory.has(target.id)) {
    inventory.set(target.id, list().catch(error => {
      inventory.delete(target.id);
      throw error;
    }));
  }
  const matches = (await inventory.get(target.id)).filter(file => file.parent === target.id &&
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
    const { artists } = await retry(() => uploadResponse('targets', account, { signal }));
    const destination = artistDestination(client,
      id => retry(() => uploadResponse('target', account, { body: { id }, signal })), signal);
    const transfers = irisTransfers(account, job.id);
    const action = { id: job.id, type: 'iris-drive', at: Date.now(), label: job.label, scheduledAt: job.scheduledAt };
    const summary = { confirmed: 0, prior: 0, failed: 0, conflicts: [] };
    const queue = serial();
    let started = 0;
    let stopped = false;
    const upload = async entry => {
      let path;
      const stored = entry.originalFilename ?? safeName(entry.metadata.arquivo_pixiv ?? entry.metadata.nome_original, 160);
      const key = String(entry.index);
      let state = await transfers.get(key);
      const meta = entry.metadata;
      const ordinal = (job.indices?.[entry.index] ?? entry.index) + 1;
      // A sealed reservation must retain the name it was issued for, even across upgrades.
      const name = state?.reservation ? stored : publicationFilename(stored, entry.mime, {
        platform: meta.provedor_download, page: meta.pagina, title: meta.titulo,
      }, ordinal);
      if (state?.file) {
        onConfirmed?.(entry);
        await recordActivity('iris', account, action, { key: state.file.id, at: state.at,
          name: state.file.name, to: state.path, result: 'confirmed' });
        summary.prior++;
        return;
      }

      let file;
      const send = async target => {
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
          (await inventory.get(target.id))?.push(file);
        }
      };
      try {
        const route = archiveArtist(job, entry, artists, Boolean(state?.reservation && !state.target));
        // One folder lookup at a time: two files of a new artist must not create two folders.
        const target = await queue('folders', () => destination(route, state));
        path = target.path;
        progress(++started + summary.prior, files.length, path, summary.confirmed + summary.prior);
        await queue(target.id + '/' + name, () => send(target));
      } catch (error) {
        signal.throwIfAborted();
        // Already kept in the Pixiv collection: nothing to upload, and nothing to retry.
        if (error.data?.code === 'owned_on_pixiv') {
          summary.prior++;
          onConfirmed?.(entry);
          return;
        }
        await recordActivity('iris', account, action, { key: 'failed:' + key + ':' + Date.now(), at: Date.now(),
          name, to: path, result: 'failed', note: error.message });
        if (nameConflict(error)) {
          summary.conflicts.push({ indices: entry.indices, name, issue: error.message });
          return;
        }
        summary.failed++;
        const status = error.status && !error.message.includes('HTTP ' + error.status) ? ' (HTTP ' + error.status + ')' : '';
        summary.issue ??= 'Arquivo ' + ordinal + ' · ' + name + ' · ' + error.message + status;
        // No new file starts after this; the ones already on their way still finish.
        stopped ||= !job.fromFollowing || interrupted(error) || [401, 403, 429].includes(error.status);
        return;
      }
      const at = Date.now();
      await transfers.save(key, { file, at, path });
      onConfirmed?.(entry);
      await recordActivity('iris', account, action, { key: file.id, at, name: file.name, to: path, result: 'confirmed' });
      summary.confirmed++;
    };
    let next = 0;
    const worker = async () => {
      while (!stopped && next < files.length) {
        signal.throwIfAborted();
        await upload(files[next++]);
      }
    };
    // Let every upload settle before reporting, so no file is still in flight when the caller resumes.
    const results = await Promise.allSettled(
      Array.from({ length: Math.min(driveConcurrency, files.length) }, () => worker().catch(error => {
        stopped = true;
        throw error;
      })));
    const rejected = results.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    return { ...summary, pending: files.length - summary.confirmed - summary.prior - summary.failed - summary.conflicts.length };
  };
  return navigator.locks?.request
    ? navigator.locks.request('rhea-iris-drive-' + account, { ifAvailable: true }, lock => {
      if (!lock) throw new Error('Já há um envio da Íris para esta conta.');
      return execute();
    }) : execute();
}
