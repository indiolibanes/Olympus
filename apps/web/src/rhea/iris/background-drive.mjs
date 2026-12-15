import { irisArchiveProperties, irisReceiptName } from './artist-order.mjs';
import { archiveFilename, publicationFilename, declaredFilename, sourceFilename } from './archive.mjs';
import { archiveArtist, artistDestination } from './drive-destination.mjs';
import { DriveError, publicFile, uploadEndpoint, validId } from '../drive-files.mjs';
import { irisUploadDrive, mobileDrive } from '../mobile-drive.mjs';
import { downloadQueuedOriginal } from './server.mjs';
import { maxBundleBytes, maxFileBytes } from './limits.mjs';


async function currentSession(links, job) {
  const { session } = await links.session(job.sub, job.account, job.linkId);
  if (!session || Date.now() >= job.deadline) throw new DriveError(401, 'A vinculação do Drive ou a sessão expirou.');
  return session;
}

async function confirmedFile(service, { id, size, type, name, target, md5 }) {
  let file;
  try { ({ file } = await service.authorize(id)); }
  catch (error) {
    if ([404, 410].includes(error.status)) return null;
    throw error;
  }
  if (file.id !== id || Number(file.size) !== size || !irisReceiptName(file, name) || file.mimeType !== type ||
      (md5 && file.md5Checksum !== md5) || file.parents?.length !== 1 || file.parents[0] !== target || file.appProperties?.rheaUpload !== id) {
    throw new DriveError(409, 'O Drive devolveu um arquivo divergente.');
  }
  return publicFile(file);
}

async function sendOriginal(service, reservation, body, origins, legacy, branch) {
  const { id, size, type, name, target, md5 } = reservation;
  const others = (await service.originalMatches(target, name, origins.join('\n'), branch)).filter(file => file.id !== id);
  if (legacy && legacy !== name) {
    others.push(...(await service.matches(target, legacy)).filter(file => file.id !== id));
  }
  if (others.length) {
    // The same bytes under the same name were saved before, even if their receipt is gone.
    const [file] = others;
    if (others.length === 1 && md5 && file.md5Checksum === md5 && Number(file.size) === size && file.mimeType === type) {
      return publicFile(file);
    }
    throw new DriveError(409, 'Já existe um item com este nome na pasta.');
  }
  await service.authorize(target, true, type);
  const start = await service.call(uploadEndpoint + '?uploadType=resumable&supportsAllDrives=true', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size) },
    body: JSON.stringify({ id, name, mimeType: type, parents: [target], description: origins.join('\n'), properties: irisArchiveProperties(id),
      appProperties: { rheaWorkspace: 'asset', rheaUpload: id } }),
  });
  const location = new URL(start.headers.get('Location') ?? 'https://invalid.invalid');
  if (location.origin !== 'https://www.googleapis.com' || location.pathname !== '/upload/drive/v3/files' ||
      location.username || location.password || location.hash || !location.searchParams.has('upload_id') || location.href.length > 1500) {
    throw new DriveError(502, 'O Drive não abriu uma sessão de envio válida.');
  }

  // The Worker pipes the original into Drive without buffering the photograph or changing its bytes.
  const { readable, writable } = new FixedLengthStream(size);
  await service.authorize(target, true, type);
  const pipe = new AbortController();
  const copied = body.pipeTo(writable, { signal: pipe.signal });
  const uploaded = service.call(location.href, { method: 'PUT', body: readable,
    headers: { 'Content-Type': type, 'Content-Range': 'bytes 0-' + (size - 1) + '/' + size } });
  try {
    const [response] = await Promise.all([uploaded, copied]);
    if (response.status === 308) throw new DriveError(502, 'O Drive não confirmou o arquivo.');
  } catch (error) {
    // The caller retains the reserved Drive ID, including when the response is lost after commit.
    pipe.abort();
    await readable.cancel().catch(() => {});
    if (error.status === 409) {
      const file = await confirmedFile(service, reservation);
      if (file) return file;
      throw new DriveError(503, 'O Drive ainda está confirmando o identificador reservado.');
    }
    // A lost reply may follow a commit: ask about the reserved ID before giving up.
    const file = await confirmedFile(service, reservation).catch(() => null);
    if (file) return file;
    throw error;
  }
  const file = await confirmedFile(service, reservation);
  if (!file) throw new DriveError(503, 'O Drive ainda está confirmando o envio.');
  return file;
}

async function backgroundServices({ links, mappings }, job, signal) {
  if (!links || !mappings) throw new DriveError(503, 'O Drive da Íris está indisponível.');
  const { token } = await currentSession(links, job);
  const drive = mobileDrive(token, async (url, options) => {
    signal.throwIfAborted();
    if (options.method && options.method !== 'GET') {
      const { token } = await currentSession(links, job);
      options.headers.Authorization = 'Bearer ' + token;
    }
    return fetch(url, { ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(65_000)]) });
  });
  return { drive, service: irisUploadDrive(drive, mappings) };
}

export async function orderBackgroundArtist(config, job, folder, signal) {
  const { service } = await backgroundServices(config, job, signal);
  return service.orderArtist(folder);
}

export async function archiveBackgroundItem(config, job, item, saveReservation, signal) {
  const { drive, service } = await backgroundServices(config, job, signal);
  const { mappings } = config;
  const { source } = item;
  const receipt = file => ({ file, historyKey: source.historyKey, at: Date.now() });
  if (item.reservation) {
    const { target, type } = item.reservation;
    const location = await service.authorize(target, true, type);
    const file = await confirmedFile(service, item.reservation);
    if (file) return { ...receipt(file), path: location.path, folder: target };
  }
  const original = await downloadQueuedOriginal(source, signal);
  try {
    const type = original.headers.get('Content-Type');
    const size = Number(original.headers.get('Content-Length'));
    if (!Number.isSafeInteger(size) || size < 1 || size > maxFileBytes || !/^image\/(jpeg|png|gif|webp|avif)$/.test(type ?? '')) {
      throw new DriveError(415, 'A fonte não informou um tamanho de imagem compatível com o envio em segundo plano.');
    }
    if (size > maxBundleBytes - job.bytes) throw new DriveError(413, 'O lote atingiu o limite total de 2 GiB.');
    const legacy = archiveFilename(declaredFilename(original.headers.get('Content-Disposition')) ?? sourceFilename(new URL(source.file)), type);
    // A retry can move to a different slot. Keep the original reservation's ordinal.
    const reserved = item.reservation?.name;
    const base = publicationFilename(legacy, type, source);
    const name = reserved === legacy || (base !== legacy && reserved?.replace(/^\d{3,}-/, '') === base)
      ? reserved : publicationFilename(legacy, type, source, job.next + 1);
    const entry = { mime: type, metadata: { artistas: [source.artist], provedor_download: source.platform } };
    const route = archiveArtist({}, entry, mappings.artists);
    const client = {
      list: ({ page, ...query }) => drive.children({ ...query, page }),
      createFolder: (parent, name) => drive.createFolder({ parent, name }),
    };
    const resolve = artistDestination(client, id => service.artistTarget(id), signal);
    const folder = await resolve(route, item.reservation);
    const reservation = item.reservation ?? { target: folder.id, mapped: Boolean(folder.mapped),
      id: await service.reserveId(), size, type, name, md5: source.md5 ?? null };
    if (!validId(reservation.id) || reservation.size !== size || reservation.type !== type || reservation.name !== name) {
      throw new DriveError(409, 'A imagem da fonte mudou durante a retomada.');
    }
    if (!item.reservation) await saveReservation(reservation);
    const origins = [...new Set([source.page, source.source].filter(link =>
      typeof link === 'string' && link.length <= 2048 && /^https:\/\/[^\s]+$/.test(link)))];
    const { branch } = await service.authorize(reservation.target, true, type);
    const file = await sendOriginal(service, reservation, original.body, origins, legacy, branch);
    return { ...receipt(file), path: folder.path, folder: reservation.target };
  } finally { await original.body?.cancel().catch(() => {}); }
}
