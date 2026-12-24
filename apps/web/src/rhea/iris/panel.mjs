import { mountActiveTransfer } from './ActiveTransfer.tsx';
import { mountOmissionsList } from './OmissionsList.tsx';
import { mountBackgroundArchive } from './background-client.mjs';
import { saveIrisArchive } from '../activity/iris-drive.mjs';
import { irisTransfers, recordActivity } from '../activity/journal.mjs';
import { driveClient } from '../gdrive/api.mjs';
import { irisStorageLifetime } from './local-owner.mjs';
import { BodySizeError, driveBufferBytes, maxBundleBytes, maxFileBytes, maxZipItems, readBytes } from './limits.mjs';
import { publicationFilename, archiveFolders, safeName, uniqueArchivePath } from './archive.mjs';
import { preferredMedia } from './pixiv-media.mjs';
import { blobCrc, storedZip } from './zip-blob.mjs';
import { discardZipJob, finishDriveStage, loadZipJob, noteDriveStageFailure, pinDriveStage, readZipJob, saveZipStep, startZipJob, withZipLock } from './zip-checkpoint.mjs';
import { mergeHistory, readHistory, recordHistory } from './history.mjs';
import { mountFollowing } from './following.mjs';
import { mergeContent } from './content.mjs';
import { irisApi, pause, transientIrisError } from './engine.mjs';
import { mountBatchResults } from './BatchResults.tsx';
import { mountPixivCuration } from './PixivCuration.tsx';
import { mountMediaCards } from './MediaCards.tsx';
import { mountZipRecovery } from './ZipRecovery.tsx';
import { mountBackgroundTransfer } from './BackgroundTransfer.tsx';

const find = name => document.getElementById('iris-' + name);
const form = find('form');
const field = find('url');
const hideAdult = find('hide-adult');
const hideAi = find('hide-ai');
const includeDeleted = find('include-deleted');
const scanButton = find('scan');
const gallery = find('gallery');
const status = find('status');
const cancel = find('cancel');
const next = find('next');
const pageCancel = find('page-cancel');
const select = find('select');
const selectNew = find('select-new');
const selectDeleted = find('select-deleted');
const favoriteSource = find('favorite-source');
const historyStatus = find('history-status');
const rights = find('rights');
const renderOmissionsList = mountOmissionsList(find('omissions-list'));
const preferPixiv = find('prefer-pixiv');
const pixivCuration = find('pixiv-curation');
const openedPixiv = new Set();
const confirmingPixiv = new Set();
const pixivResults = mountPixivCuration(find('pixiv-curation-list'), {
  open(key) {
    openedPixiv.add(key);
    pixivResults.refreshControls();
  },
  canConfirm: canConfirmPixiv,
  confirm: (key, curated) => void confirmPixivCuration(key, curated),
});
const renderActiveTransfer = mountActiveTransfer(find('active-transfer'), {
  prepare: () => {
    if (!active && !reading) void prepareZip(eligible().filter(item => selected.has(item.token)).map(item => ({ item })));
  },
  save: () => void saveSelectedToDrive(),
  pause: () => active?.abort(),
});
const transferProgress = { hidden: true, label: 'Preparação do ZIP', value: undefined, max: undefined };
const transferStatus = { message: '', state: null };
// Counts behind the step, number and bar of a running batch; the status sentence stays alongside.
let stage = null;
const download = find('download');
const downloadMissing = find('download-missing');
const batchPanel = find('batch');
const batchStatus = find('batch-status');
const batchList = find('batch-list');
const downloadDetails = find('download-details');
const retryAll = find('retry-all');
const retryMissing = find('retry-missing');
const recoveryView = mountZipRecovery(find('resume-panel'), {
  resume: resumeSavedZip,
  pause: () => active?.abort(),
  diagnose: () => { if (!recoveryBlocked()) void diagnoseSavedZip(); },
  discard: discardSavedZip,
});
let phase = '';
let resuming = false;
const driveStallMs = 45_000;
let driveRun;
let diagnosisRequest;
let recoveryStatus = '';
let recoveryNote = '';
let recoveryProgress = '';
let recoveryDiagnosis;

let sourceUrl = '';
let collection = null;
// Reading a source and sending a batch are independent: one of each may run at the same time.
let active = null;
let reading = null;
let restoring = false;
// Changes whenever the gallery or selection changes, so a batch that ends later is not taken as the current one.
let revision = 0;
let batch = [];
const batchResults = mountBatchResults(batchList, index => {
  const row = batch[index];
  if (row) void downloadIndividual(row);
});
let savedZip;
let directDriveId;
const driveSource = value => ['danbooru', 'pixiv'].includes(value);
const readyForDrive = () => savedZip?.done && driveSource(savedZip.platform) &&
  (directDriveId === savedZip.id ||
  [...archives.values()].some(archive => archive.jobId === savedZip.id && archive.revision === revision));
const archives = new Map();
const history = new Map();
let mediaCards = [];
let nextMediaKey = 0;
let lastScanAt = 0;
let autoPage = true;
const maxPagesPerSelection = 20;
const selected = new Set();
const selectable = new Set();
const mediaView = mountMediaCards(find('grid'), {
  isSelected: token => selected.has(token),
  historyLabel: key => historyBadgeText(history.get(key)),
  changeSelection: changeMediaSelection,
});
const eligible = () => collection?.items.filter(item => item.token) ?? [];
const backgroundView = mountBackgroundTransfer(find('background-transfer'), () => void backgroundArchive.cancel());
const backgroundArchive = mountBackgroundArchive(backgroundView, {
  onChange: updateControls,
  saveHistory: async (keys, changes) => {
    await saveHistory(keys, changes);
    await following.syncHistory();
  },
});
const following = mountFollowing({
  api: irisApi, pause, readHistory,
  getFilters: () => ({ hideAdult: hideAdult.checked, hideAi: hideAi.checked }),
  isBusy: () => Boolean(reading),
  isSending: () => Boolean(active) || backgroundArchive.busy(),
  exportBatch: {
    state: () => ({ running: phase === 'following-drive', resumable: Boolean(savedZip?.fromFollowing && savedZip.drivePending) }),
    start: exportFollowing,
    resume: () => prepareZip([], { resumeId: savedZip?.id, repair: true }),
    cancel: () => { if (phase === 'following-drive') active?.abort(); },
  },
  open(url) {
    if (reading) return;
    field.value = url;
    void scan(url, null);
  },
});
const moreDanbooru = () => collection?.platform === 'danbooru' && Boolean(collection.next);
const shouldClearSelection = () => selected.size > 0 && (selected.size === maxZipItems ||
  (!moreDanbooru() && selected.size === selectable.size));

function clearArchive(link) {
  const archive = archives.get(link);
  if (archive) URL.revokeObjectURL(archive.url);
  archives.delete(link);
  link.hidden = true;
  link.removeAttribute('href');
}

function resetBatch() {
  revision++;
  batch = [];
  batchPanel.open = false;
  directDriveId = null;
  clearArchive(download);
  clearArchive(downloadMissing);
  // A running transfer keeps its progress message while another source is read.
  if (!active) setTransferStatus('', null);
  renderBatch();
}

function updateSelection() {
  const count = selected.size;
  find('selection').textContent = count === 1 ? '1 selecionado' : count + ' selecionados';
  select.textContent = shouldClearSelection() ? 'Limpar seleção' : 'Selecionar tudo (até 500)';
  select.disabled = Boolean(reading) || (!selectable.size && !moreDanbooru());
  const candidates = eligible();
  selectNew.hidden = !candidates.some(item => history.get(item.historyKey)?.downloadAt);
  selectNew.disabled = Boolean(reading) || (!moreDanbooru() &&
    !candidates.some(item => !history.get(item.historyKey)?.downloadAt));
  selectDeleted.hidden = !includeDeleted.checked || (!moreDanbooru() && !candidates.some(item => item.sourceDeleted));
  selectDeleted.disabled = Boolean(reading);
  renderTransfer();
}

function renderTransfer() {
  const busy = Boolean(active);
  const ready = readyForDrive();
  renderActiveTransfer({
    stage: resuming ? null : stage,
    packDisabled: busy || Boolean(reading) || !selected.size || !rights.checked,
    drive: {
      available: driveSource(collection?.platform) || Boolean(ready),
      disabled: busy || Boolean(reading) || backgroundArchive.busy() || !rights.checked || (!selected.size && !ready),
      saving: phase === 'drive',
    },
    pause: {
      visible: busy && phase !== 'following-drive',
      label: { file: 'Cancelar download', drive: 'Pausar envio ao Drive' }[phase] ?? 'Pausar ZIP',
    },
    progress: transferProgress,
    status: transferStatus,
  });
}

function setStage(next) {
  stage = next;
  if (phase === 'following-drive') following.reportStage(next);
  else if (resuming) updateRecoveryControls();
  else renderTransfer();
}

// The scan line: its state decides the title, the colour and the moving bar around the sentence.
function say(message, state, title) {
  status.textContent = message;
  status.dataset.state = state;
  if (title) status.dataset.title = title;
  else delete status.dataset.title;
}

function setTransferStatus(message, state = transferStatus.state) {
  Object.assign(transferStatus, { message, state });
  renderTransfer();
}

function setTransferProgress(update) {
  Object.assign(transferProgress, update);
  renderTransfer();
}

function updateControls() {
  const busy = Boolean(active) || Boolean(reading);
  const readLocked = Boolean(reading) || restoring;
  field.disabled = scanButton.disabled = next.disabled = rights.disabled = favoriteSource.disabled = hideAdult.disabled = hideAi.disabled = includeDeleted.disabled = preferPixiv.disabled = readLocked;
  cancel.hidden = !reading;
  pageCancel.hidden = cancel.hidden || !collection?.next;
  mediaView.setBusy(readLocked);
  retryAll.disabled = retryMissing.disabled = busy || !rights.checked;
  pixivResults.setBusy(busy);
  updateRecoveryControls();
  batchResults.setDisabled(busy || !rights.checked);
  following.syncControls();
  updateSelection();
}

const api = irisApi;
const readAheadCount = 2;
const readAheadBytes = 12 * 1024 ** 2;

// Gallery keys are long UUIDs: keep the start and the ending (size and extension).
const shortName = name => name.length > 30 ? name.slice(0, 10) + '…' + name.slice(-16) : name;

function storageUnavailable() {
  historyStatus.hidden = false;
  historyStatus.textContent = 'O navegador não conseguiu salvar o histórico de downloads neste aparelho.';
}

function historyBadgeText(entry) {
  const marks = [];
  if (entry?.favoritedAt) marks.push(entry.sourceAt ? 'Favorito no Danbooru' : 'Favorito na Íris');
  if (entry?.downloadAt) marks.push('Download solicitado em ' + when(entry.downloadAt));
  return marks.join(' · ');
}

function updateGalleryHistory(key, entry) {
  const previous = history.get(key);
  history.set(key, entry);
  return historyBadgeText(previous) !== historyBadgeText(entry);
}

async function saveHistory(keys, changes) {
  const valid = keys.filter(Boolean);
  let changed = false;
  for (const key of valid) {
    if (updateGalleryHistory(key, mergeHistory(history.get(key), changes))) changed = true;
  }
  if (changed) mediaView.refresh();
  try {
    changed = false;
    for (const [key, entry] of await recordHistory(valid, changes)) {
      // Another operation may have updated the card while the transaction was open.
      if (updateGalleryHistory(key, mergeHistory(entry, history.get(key)))) changed = true;
    }
    if (changed) mediaView.refresh();
  } catch { storageUnavailable(); }
}

function changeMediaSelection(token, checked) {
  if (reading || restoring || !selectable.has(token)) return;
  if (checked && selected.size >= maxZipItems) {
    say('Você pode selecionar até 500 imagens por ZIP. Prepare outro ZIP para as demais.', 'partial');
    return;
  }
  if (checked) selected.add(token);
  else selected.delete(token);
  rights.checked = false;
  resetBatch();
  mediaView.refresh();
  updateSelection();
}

function showCollection(value, append = false) {
  let incoming = value.items;
  if (append && collection) {
    const existing = new Map(collection.items.map(item => [item.historyKey, item]));
    const hidden = new Set(value.hiddenKeys ?? []);
    for (const key of hidden) {
      const item = existing.get(key);
      if (!item) continue;
      if (selected.delete(item.token)) {
        rights.checked = false;
        resetBatch();
      }
      selectable.delete(item.token);
      existing.delete(key);
    }
    if (hidden.size) mediaCards = mediaCards.filter(card => !card.historyKey || !hidden.has(card.historyKey));
    incoming = incoming.filter(item => {
      const previous = existing.get(item.historyKey);
      if (!previous) return true;
      Object.assign(previous, mergeContent(previous, item));
      if (!previous.credit && item.credit) {
        previous.credit = item.credit;
        previous.artists = item.artists;
      }
      return false;
    });
    const follow = collection.follow?.url === value.follow?.url && collection.follow?.latestId > value.follow?.latestId
      ? collection.follow : value.follow;
    const omissions = new Map((collection.omissions ?? []).map(item => [item.postId, item]));
    for (const item of value.omissions ?? []) omissions.set(item.postId, item);
    for (const item of incoming) omissions.delete(item.postId);
    collection = { ...value, follow, items: [...existing.values(), ...incoming], omissions: [...omissions.values()] };
  } else {
    collection = value;
    selected.clear();
    selectable.clear();
    mediaCards = [];
    favoriteSource.checked = false;
    rights.checked = false;
  }
  find('favorite-source-label').hidden = !value.canFavoriteAtSource;
  find('prefer-pixiv-label').hidden = collection.platform !== 'danbooru';
  for (const item of incoming) {
    const title = item.title || publicationFilename(item.name, null, item);
    const { token, historyKey, page, credit, sourceDeleted, ai } = item;
    if (token) selectable.add(token);
    mediaCards.push({ key: ++nextMediaKey, title, label: shortName(title), token, historyKey, page, credit, sourceDeleted, ai });
  }
  mediaView.show(mediaCards);
  const heading = find('source');
  heading.textContent = collection.label;
  find('gallery-title').textContent = 'Mídias encontradas (' + collection.items.length + ')';
  following.setSource(collection.follow ?? null);
  next.hidden = !collection.next;
  const omissions = renderOmissions();
  find('results').hidden = !active && !collection.items.length && !collection.next && !omissions;
  if (!append) heading.focus();
  return omissions;
}

async function readScanPage(url, before, signal) {
  const delay = lastScanAt + 1000 - Date.now();
  if (delay > 0) await pause(delay, signal);
  signal.throwIfAborted();
  lastScanAt = Date.now();
  const response = await api({ mode: 'scan', url, before, hideAdult: hideAdult.checked, hideAi: hideAi.checked,
    includeDeleted: includeDeleted.checked }, signal);
  const value = await response.json();
  try {
    const keys = value.items.map(item => item.historyKey).filter(Boolean);
    for (const [key, entry] of await readHistory(keys)) history.set(key, mergeHistory(history.get(key), entry));
  } catch { storageUnavailable(); }
  signal.throwIfAborted();
  return value;
}

async function scan(url, before, selection = null) {
  if (reading || restoring) return;
  if (!before) {
    // The transfer controls live inside the gallery: keep them on screen while a batch is running.
    if (!active) gallery.open = false;
    resetBatch();
  }
  const controller = new AbortController();
  reading = controller;
  updateControls();
  const host = URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '';
  try {
    let value;
    let filtered = 0;
    let excluded = 0;
    let skipped = false;
    let pages = 0;
    const cursors = new Set();
    do {
      say(selection ? 'Carregando seleção… ' + selected.size + ' de até ' + maxZipItems + ' imagens.'
        : 'Consultando a fonte…', 'working', ['Verificando', host, pages ? 'página ' + (pages + 1) : ''].filter(Boolean).join(' · '));
      cursors.add(before);
      value = await readScanPage(url, before, controller.signal);
      if (value.next && cursors.has(value.next)) {
        throw new Error('A fonte repetiu uma página. A seleção já carregada foi mantida.');
      }
      excluded = showCollection(value, Boolean(before));
      sourceUrl = url;
      if (selection) applySelectionMode(selection);
      updateControls();
      before = value.next;
      filtered += value.filtered ?? 0;
      skipped ||= Boolean(value.skipped);
      pages++;
    } while (selection && before && selected.size < maxZipItems && pages < maxPagesPerSelection);

    autoPage = true;
    const total = collection.items.length;
    say(total ? count(total, 'mídia encontrada', 'mídias encontradas') + '.'
      : 'Nenhuma imagem ou GIF identificável neste lote.', value.limited || skipped ? 'partial' : 'success');
    if (selection && selected.size === maxZipItems) status.textContent += ' Limite de 500 imagens por ZIP atingido.';
    else if (selection && value.next) status.textContent += ' Clique novamente para continuar a seleção.';
    else if (value.next && moreDanbooru()) status.textContent += ' Role para carregar mais ou use a seleção em lote.';
    else if (value.next) status.textContent += ' Continue a busca para consultar outras páginas.';
    if (value.limited) status.textContent += ' A busca atingiu um limite de páginas, links ou imagens.';
    if (excluded) status.textContent += ' ' + count(excluded, 'publicação sem seleção', 'publicações sem seleção') + '.';
    if (filtered && !collection.omissions?.length) status.textContent += ' ' + count(filtered, 'imagem filtrada', 'imagens filtradas') + '.';
    if (skipped) status.textContent += ' Alguns itens ou páginas da fonte estavam indisponíveis.';
    if (!total && !value.next) field.focus();
  } catch (error) {
    autoPage = false;
    say(controller.signal.aborted ? 'Busca cancelada.' : error.message, controller.signal.aborted ? 'paused' : 'error');
  } finally {
    reading = null;
    updateControls();
    if (controller.signal.aborted) field.focus();
  }
}

const count = (value, one, many) => value.toLocaleString('pt-BR') + ' ' + (value === 1 ? one : many);
const when = time => new Date(time).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

// Server and network failures are often momentary: try again twice, a little later each time.
async function fetchImage(item, limit, signal, resume = false, { optional = false } = {}) {
  const requestSignal = optional ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : signal;
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await api({ mode: 'file', token: item.token, ...(resume ? { resume: true } : {}) }, requestSignal);
      const mime = response.headers.get('Content-Type').split(';')[0].trim().toLowerCase();
      const encoded = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      let originalName = item.name;
      if (encoded) {
        try { originalName = decodeURIComponent(encoded); } catch { /* Keep the scanned source name. */ }
      }
      return { mime, originalName, blob: await readBytes(response, limit, requestSignal) };
    } catch (error) {
      signal.throwIfAborted();
      if (optional || attempt >= 2 || !transientIrisError(error)) throw error;
      await pause(attempt ? 6000 : 2000, signal);
    }
  }
}

function renderOmissions() {
  const unavailable = collection.items.filter(item => !item.token)
    .map(item => ({ ...item, reason: 'file_limit' }));
  const omissions = [...(collection.omissions ?? []), ...unavailable];
  find('omissions').hidden = !omissions.length;
  find('omissions-count').textContent = count(omissions.length, 'publicação sem seleção', 'publicações sem seleção');
  renderOmissionsList(omissions);
  return omissions.length;
}

const missingRows = () => batch.filter(row => !row.entry && !row.started);
const archiveFull = 'Este ZIP atingiu o limite de 2 GiB. Prepare outro ZIP só com os faltantes.';
const formatSize = bytes => bytes.toLocaleString('pt-BR', { style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 });
const downloadReason = error => error instanceof BodySizeError
  ? 'O original ultrapassa o limite de 60 MB (' + formatSize(error.size / 1_000_000) + ' ou mais).'
  : error.message || 'Falha ao obter o arquivo.';

const pixivReasons = {
  sem_obra_pixiv: 'Obra não localizada no Pixiv.',
  sem_original_pixiv: 'Pixiv sem original disponível.',
  paginas_sem_confirmacao: 'Páginas do Pixiv sem confirmação suficiente.',
  filtro_pixiv: 'A obra do Pixiv está oculta pelos filtros ativos.',
  pixiv_indisponivel: 'Pixiv indisponível nesta tentativa.',
  busca_pixiv_em_pausa: 'Consulta ao Pixiv em pausa.',
  paginas_ambiguas: 'Correspondência entre páginas do Pixiv ficou ambígua.',
  correspondencia_pixiv_incerta: 'Correspondência visual com o Pixiv ficou incerta.',
  original_pixiv_indisponivel: 'Original do Pixiv indisponível nesta tentativa.',
};

function canConfirmPixiv(key, curated) {
  const state = history.get(key);
  return !confirmingPixiv.has(key) && !state?.sourceAt && Boolean(state?.favoritedAt) === curated &&
    (!curated || openedPixiv.has(key));
}

async function confirmPixivCuration(key, curated) {
  if (active || !canConfirmPixiv(key, curated)) return;
  confirmingPixiv.add(key);
  pixivResults.refreshControls();
  try {
    await saveHistory([key], curated ? { sourceAt: Date.now() } : { favoritedAt: Date.now() });
  } finally {
    confirmingPixiv.delete(key);
    renderPixivCuration();
  }
}

function renderPixivCuration() {
  const works = new Map();
  for (const row of batch) if (row.started && row.pixiv) works.set(row.pixiv.key, row.pixiv);
  pixivCuration.hidden = !works.size;
  pixivResults.show([...works.values()].map(work => {
    const state = history.get(work.key) ?? {};
    return { key: work.key, title: work.title || 'Obra #' + work.work, page: work.page,
      state: state.sourceAt ? 'confirmed' : state.favoritedAt ? 'curated' : 'pending' };
  }));
}

function pixivResolution(signal) {
  let next = 0;
  let paused = false;
  const resolve = async item => {
    if (paused) return { candidates: [], reason: 'busca_pixiv_em_pausa' };
    const delay = next - Date.now();
    if (delay > 0) await pause(delay, signal);
    signal.throwIfAborted();
    next = Date.now() + 1000;
    try {
      const response = await api({ mode: 'pixiv-candidates', token: item.token, search: true }, signal);
      return await response.json();
    } catch (error) {
      if (error.status === 429) paused = true;
      throw error;
    }
  };
  resolve.pause = () => { paused = true; };
  return resolve;
}

function pixivContext(media) {
  const pixiv = media.item.pixiv;
  if (!pixiv) return null;
  return { ...pixiv, title: media.item.title || null };
}

function renderBatch() {
  batchPanel.hidden = downloadDetails.hidden = !batch.length;
  renderPixivCuration();
  const missing = missingRows();
  retryMissing.hidden = !missing.length;
  batchStatus.textContent = batch.length
    ? count(batch.filter(row => row.started).length, 'download solicitado', 'downloads solicitados') + ' · ' +
      count(batch.filter(row => row.entry && !row.started).length, 'arquivo preparado', 'arquivos preparados') + ' · ' +
      count(missing.length, 'arquivo faltante', 'arquivos faltantes')
    : '';
  const unresolved = new Set(missing);
  const ordered = [...missing, ...batch.filter(row => !unresolved.has(row))];
  const available = new Set([...archives.values()].flatMap(archive => archive.rows));
  batchResults.show(ordered.map(row => {
    const { item } = row;
    const index = batch.indexOf(row);
    const filename = publicationFilename(item.name, null, item, index + 1);
    const label = item.title && filename === item.name ? item.title + ' (' + filename + ')' : filename;
    const prepared = row.uploaded ? 'Confirmado no Drive' : savedZip?.driveOnly ? 'Preparado para o Drive'
      : available.has(row) ? 'Incluído em um ZIP disponível' : 'Incluído em um ZIP anterior';
    const note = [
      row.started ? 'Download solicitado ao navegador.' : '',
      row.entry ? prepared + ' · ' + row.entry + '.' : '',
      row.reason || '',
      row.pixivReason ? 'Usado o Danbooru. ' + (pixivReasons[row.pixivReason] ?? '') : '',
      row.individualError || '',
    ].filter(Boolean).join(' ');
    return { index, filename, label, note, page: item.page };
  }), Boolean(active) || Boolean(reading) || !rights.checked);
}

function markDownload(rows) {
  for (const row of rows) row.started = true;
  void saveHistory(rows.map(row => row.item.historyKey), { downloadAt: Date.now() }).then(() => following.syncHistory());
  renderBatch();
  updateControls();
}

async function downloadIndividual(row) {
  if (active || reading || !rights.checked) return;
  const position = batch.indexOf(row) + 1;
  const controller = new AbortController();
  const { signal } = controller;
  active = controller;
  phase = 'file';
  updateControls();
  batchStatus.textContent = 'Preparando ' + publicationFilename(row.item.name, null, row.item, position) + '…';
  try {
    const original = await fetchImage(row.item, maxFileBytes, signal, true);
    const media = preferPixiv.checked ? await preferredMedia(row.item, original, {
      resolve: pixivResolution(signal), download: fetchImage, limit: maxFileBytes, signal,
    }) : { ...original, item: row.item };
    const { blob, mime, originalName } = media;
    if (!blob.size) throw new Error('A fonte retornou um arquivo vazio.');
    signal.throwIfAborted();
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = publicationFilename(originalName, mime, media.item, position);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    row.individualError = '';
    row.reason = '';
    row.pixiv = pixivContext(media);
    row.pixivReason = media.reason;
    await loadCuration([row]);
    markDownload([row]);
  } catch (error) {
    row.individualError = signal.aborted ? 'Download individual cancelado.' : downloadReason(error);
  } finally {
    active = null;
    phase = '';
    renderBatch();
    updateControls();
    batchList.querySelector('[data-batch-index="' + batch.indexOf(row) + '"]')?.focus();
  }
}

const pendingDriveRecovery = job => job?.driveOnly && (!job.done || job.drivePending !== false || job.driveIssue);
const recoveryBlocked = () => Boolean(active) && !driveRun?.stalled;
const resumeBlocked = () => recoveryBlocked() || Boolean(reading) || Boolean(driveRun?.restart);

function updateRecoveryControls() {
  const stalled = driveRun?.stalled === true;
  const running = Boolean(active);
  const resumeLabel = stalled || pendingDriveRecovery(savedZip) ? 'Diagnosticar e retomar'
    : savedZip?.fromFollowing ? 'Retomar envio das novidades' : savedZip?.driveOnly ? 'Retomar envio ao Drive'
      : savedZip?.done ? 'Abrir ZIP guardado' : 'Retomar ZIP';
  const total = savedZip ? savedZip.total ?? savedZip.indices.length : 0;
  recoveryView.render({
    tone: running && resuming && !stalled ? 'running'
      : stalled || savedZip?.driveIssue || savedZip?.driveConflicts ? 'attention'
        : !running && pendingDriveRecovery(savedZip) ? 'paused' : 'saved',
    note: recoveryNote,
    stats: savedZip ? [
      { value: savedZip.next + '/' + total, label: savedZip.driveOnly ? 'originais processados' : 'arquivos verificados' },
      ...(savedZip.driveSaved ? [{ value: String(savedZip.driveSaved), label: 'no Drive', tone: 'drive' }] : []),
      ...(savedZip.driveConflicts ? [{ value: String(savedZip.driveConflicts), label: 'para revisar', tone: 'warn' }] : []),
    ] : [],
    stage: resuming && running ? stage : null,
    status: recoveryStatus,
    progress: recoveryProgress,
    diagnosis: recoveryDiagnosis,
    hasJob: Boolean(savedZip),
    running: resuming && running && !stalled,
    showResume: Boolean(savedZip && (!savedZip.fromFollowing || savedZip.drivePending)),
    resumeLabel,
    resumeDisabled: resumeBlocked(),
    showPause: running && (resuming || stalled),
    diagnosisDisabled: recoveryBlocked() || Boolean(diagnosisRequest),
    discardLabel: savedZip?.driveOnly ? 'Descartar lote guardado' : 'Descartar ZIP guardado',
    discardDisabled: running,
  });
}

function showSavedZip(job, message = '') {
  if (job?.id !== savedZip?.id) clearDiagnosis();
  savedZip = job;
  if (!job) recoveryDiagnosis = undefined;
  const checkpoint = job && (job.done && !job.driveOnly ? 'ZIP guardado neste navegador. ' : 'Lote guardado neste navegador. ') +
    job.next + ' de ' + (job.total ?? job.indices.length) + (job.driveOnly ? ' originais processados.' : ' arquivos verificados.');
  const received = job?.driveSaved && !pendingDriveRecovery(job)
    ? count(job.driveSaved, 'arquivo confirmado no Drive', 'arquivos confirmados no Drive') + '.' : '';
  const conflicts = job?.driveConflicts ? count(job.driveConflicts, 'conflito de nome para revisar', 'conflitos de nome para revisar') + '.' : '';
  recoveryNote = message;
  recoveryStatus = [message, checkpoint, received, conflicts].filter(Boolean).join(' ');
  updateRecoveryControls();
  following.syncControls();
}

function watchDriveProgress() {
  const run = driveRun;
  if (!run?.id || run.stalled || run.controller.signal.aborted) return;
  clearTimeout(run.timer);
  const delay = Math.max(0, run.lastProgress + driveStallMs - Date.now());
  run.timer = setTimeout(() => {
    if (driveRun !== run || document.hidden || run.controller.signal.aborted) return;
    run.stalled = true;
    recoveryProgress = 'O lote está sem progresso. Última etapa: ' + run.step;
    updateRecoveryControls();
    void diagnoseSavedZip();
  }, delay);
}

function makeZipJob(rows, { missingOnly, driveOnly, fromFollowing, unavailable = 0 }) {
  return {
    id: crypto.randomUUID(), createdAt: Date.now(), next: 0, missingOnly, driveOnly,
    url: fromFollowing ? rows[0].item.page : sourceUrl,
    label: fromFollowing ? 'Novas ilustrações' : collection.label,
    platform: fromFollowing ? 'danbooru' : collection.platform,
    ...(fromFollowing && { fromFollowing: true, drivePending: true, unavailable }),
    filters: { adult: hideAdult.checked, ai: hideAi.checked, deleted: includeDeleted.checked },
    canFavorite: !fromFollowing && collection.canFavoriteAtSource,
    preferPixiv: preferPixiv.checked, favorite: !fromFollowing && favoriteSource.checked && collection.canFavoriteAtSource,
    rows: (fromFollowing ? rows : batch).map(({ item, started, entry, reason, pixiv, pixivReason }) =>
      ({ item, started, entry, reason, pixiv, pixivReason })),
    indices: rows.map((row, index) => fromFollowing ? index : batch.indexOf(row)),
  };
}

async function checkArchive(job, signal) {
  await api({ mode: 'archive-check', token: job.rows[job.indices[0]].item.token }, signal);
}

async function restoreZipJob(job, signal) {
  await checkArchive(job, signal);
  const items = job.rows.map(row => row.item);
  resetBatch();
  sourceUrl = field.value = job.url;
  hideAdult.checked = job.filters.adult;
  hideAi.checked = job.filters.ai;
  includeDeleted.checked = job.filters.deleted === true;
  showCollection({ label: job.label, platform: job.platform, items, canFavoriteAtSource: job.canFavorite });
  batch = job.rows.map(row => {
    selected.add(row.item.token);
    return { ...row };
  });
  mediaView.refresh();
  favoriteSource.checked = Boolean(job.favorite);
  preferPixiv.checked = job.preferPixiv === true;
  rights.checked = true;
  const keys = items.map(item => item.historyKey).filter(Boolean);
  for (const [key, entry] of await readHistory(keys).catch(() => new Map())) {
    history.set(key, mergeHistory(history.get(key), entry));
  }
  mediaView.refresh();
  for (const row of batch) row.started ||= (history.get(row.item.historyKey)?.downloadAt ?? 0) >= job.createdAt;
}

async function loadCuration(rows) {
  const keys = [...new Set(rows.flatMap(row => row.pixiv ? [row.pixiv.key] : []))];
  try {
    for (const [key, entry] of await readHistory(keys)) history.set(key, mergeHistory(entry, history.get(key)));
  } catch { storageUnavailable(); }
}

function groupArchiveFiles(entries) {
  const files = [];
  const byPixivPage = new Map();
  const usedPaths = new Set();
  const names = new Map();
  for (const entry of entries) {
    if (!entry.blob) continue;
    const { name, metadata, index, crc } = entry;
    const key = entry.pixiv && JSON.stringify([name.slice(0, name.lastIndexOf('/')), metadata.arquivo_pixiv, crc, entry.blob.size]);
    const prior = key && byPixivPage.get(key);
    if (prior) {
      prior.indices.push(index);
      prior.metadata.outras_origens = [...new Set([
        ...(prior.metadata.outras_origens ?? []), metadata.pagina, metadata.fonte, ...(metadata.outras_origens ?? []),
      ].filter(Boolean))];
      names.set(index, prior.name);
    } else {
      const path = uniqueArchivePath(name, usedPaths);
      const file = { ...entry, name: path, metadata: { ...metadata, arquivo: path }, indices: [index] };
      files.push(file);
      names.set(index, path);
      if (key) byPixivPage.set(key, file);
    }
  }
  return { files, names };
}

async function finishZip(job, rows, entries, signal, startedAt) {
  const { files, names } = groupArchiveFiles(entries);
  const indexed = new Map(entries.map(entry => [entry.index, entry]));
  const skipped = entries.filter(entry => entry.failure).map(entry => entry.failure);
  if (job.blocked) {
    const reason = 'Não solicitado. A tentativa foi interrompida pela resposta da fonte.';
    for (const { item } of rows.slice(job.next)) skipped.push({ nome: item.name, pagina: item.page, motivo: reason });
  }
  if (!files.length) {
    setTransferStatus(job.blocked === 'danbooru_media_challenge'
      ? 'O servidor de mídias do Danbooru bloqueou o download dos originais.'
        + (job.driveOnly ? ' Nenhum arquivo foi enviado.' : ' Nenhum ZIP foi criado.')
      : 'Nenhum arquivo incluído. ' + (skipped[0]?.motivo || ''));
  } else if (!job.driveOnly) {
    const manifest = new Blob([JSON.stringify({
      colecao: job.label, pagina: job.url, arquivos: files.map(entry => entry.metadata), ignorados: skipped,
    }, null, 2)]);
    const crc = await blobCrc(manifest, signal);
    signal.throwIfAborted();
    const url = URL.createObjectURL(storedZip([...files, { name: 'origens.json', blob: manifest, crc }], job.createdAt));
    const link = job.missingOnly ? downloadMissing : download;
    clearArchive(link);
    archives.set(link, { url, jobId: job.id, revision: startedAt, label: job.label, fileCount: files.length,
      rows: files.flatMap(entry => entry.indices.map(index => rows[index])) });
    link.href = url;
    link.download = 'iris-' + safeName(job.label).slice(0, 80) + (job.missingOnly ? '-faltantes' : '') + '.zip';
    // Another source may have been read meanwhile, which clears the confirmation for that gallery.
    link.hidden = !rights.checked;
    if (rights.checked) link.focus();
    setTransferStatus('ZIP pronto com ' + count(files.length, 'arquivo', 'arquivos') + '.'
      + (rights.checked ? '' : ' Marque a confirmação de direitos para baixar.')
      + (job.sourceFailures ? ' Alguns favoritos ficaram apenas na Íris.' : '')
      + (skipped.length ? ' ' + count(skipped.length, 'arquivo faltante', 'arquivos faltantes') + '.' : ''));
  }
  for (const [index, row] of rows.entries()) {
    const entry = indexed.get(index);
    row.uploaded = Boolean(entry?.uploaded);
    if (entry?.uploaded) {
      row.entry = entry.name;
      row.reason = '';
    } else if (entry?.blob) {
      row.entry = names.get(index);
      row.reason = '';
      row.pixiv = entry.pixiv;
      row.pixivReason = entry.pixivReason;
    } else {
      row.entry = undefined;
      row.reason = entry?.failure?.motivo || 'Ainda aguarda preparação.';
    }
    row.individualError = '';
  }
  await loadCuration(rows);
  return { files, skipped };
}

function reportUpload(message, state, fromFollowing = false) {
  if (state === 'working') {
    if (resuming) recoveryProgress = message;
    else if (driveRun?.stalled) recoveryProgress = '';
    if (driveRun) {
      if (driveRun.stalled) clearDiagnosis();
      Object.assign(driveRun, { lastProgress: Date.now(), step: message, stalled: false });
      watchDriveProgress();
    }
    if (resuming || driveRun) updateRecoveryControls();
  }
  if (fromFollowing) following.reportExport(message, state);
  else setTransferStatus(message, state);
}

async function loadNews(items, signal) {
  const rows = [];
  let issue = '';
  for (const [index, item] of items.entries()) {
    setStage({ step: 'check', done: index, total: items.length, drive: true });
    reportUpload('Conferindo novidade ' + (index + 1) + ' de ' + items.length + '…', 'working', true);
    try {
      const page = await readScanPage(item.page, null, signal);
      const candidate = page.items.find(found => found.postId === item.postId && found.historyKey === item.historyKey);
      if (candidate?.token) rows.push({ item: candidate });
      else issue ||= 'O original saiu da seleção ou não está disponível nesta conta.';
    } catch (error) {
      signal.throwIfAborted();
      issue ||= error.message;
      if ([401, 403, 429, 503].includes(error.status)) break;
    }
  }
  return { rows, unavailable: items.length - rows.length, issue };
}

async function exportFollowing(items) {
  let confirmed = 0;
  let unavailable = 0;
  for (let index = 0; index < items.length; index += maxZipItems) {
    const outcome = await prepareZip([], { news: items.slice(index, index + maxZipItems) });
    if (!outcome || outcome.summary.failed || outcome.summary.pending) return;
    confirmed += outcome.summary.confirmed + outcome.summary.prior;
    unavailable += outcome.skipped;
  }
  if (items.length > maxZipItems) {
    reportUpload(count(confirmed, 'ilustração confirmada no Drive', 'ilustrações confirmadas no Drive') + '.'
      + (unavailable ? ' ' + count(unavailable, 'original indisponível', 'originais indisponíveis') + '.' : ''),
      unavailable ? 'partial' : 'success', true);
  }
}

async function prepareZip(rows, { missingOnly = false, resumeId = null, driveOnly = false, news = null, repair = false } = {}) {
  const fromFollowing = Boolean(news || (resumeId && savedZip?.fromFollowing));
  const uploading = Boolean(fromFollowing || driveOnly || (resumeId && savedZip?.driveOnly));
  driveOnly ||= fromFollowing;
  if (active || (!resumeId && !news && reading) || (uploading && backgroundArchive.busy()) || (!resumeId && !news && (!rights.checked || !rows.length))) return;
  if (!resumeId && savedZip && (!savedZip.done || savedZip.drivePending)) {
    const message = 'Retome ou descarte o lote guardado antes de começar outro.';
    showSavedZip(savedZip, message);
    if (uploading) reportUpload(message, 'error', fromFollowing);
    if (!fromFollowing) recoveryView.focusResume();
    return;
  }
  if (!resumeId && !fromFollowing && !missingOnly && rows !== batch) {
    resetBatch();
    batch = rows;
  }
  // Taken before any wait: the gallery and its filters may change while this batch runs.
  const prepared = !resumeId && !news ? makeZipJob(rows, { missingOnly, driveOnly, fromFollowing }) : null;
  clearDiagnosis();
  resuming = Boolean(resumeId);
  recoveryProgress = resuming ? 'Abrindo o ponto salvo…' : '';
  const controller = new AbortController();
  const { signal } = controller;
  const lookahead = new AbortController();
  active = controller;
  if (uploading) driveRun = { controller, id: resumeId };
  phase = fromFollowing ? 'following-drive' : uploading ? 'drive' : 'pack';
  Object.assign(transferProgress, { label: uploading ? 'Preparação do envio ao Drive' : 'Preparação do ZIP',
    hidden: fromFollowing, value: 0, max: Math.max(1, rows.length) });
  if (uploading) reportUpload('Abrindo o lote para envio ao Drive…', 'working', fromFollowing);
  else setTransferStatus('Abrindo a preparação do ZIP…', null);
  updateControls();
  try {
    return await withZipLock(async () => {
      let job;
      if (resumeId) {
        ({ job } = await loadZipJob(resumeId));
        if (fromFollowing) {
          await checkArchive(job, signal);
          rows = job.indices.map(index => job.rows[index]);
        } else {
          // Resuming rewrites the gallery, so no source read may overlap it.
          reading?.abort();
          restoring = true;
          updateControls();
          try { await restoreZipJob(job, signal); } finally { restoring = false; }
          rows = job.indices.map(index => batch[index]);
          updateControls();
        }
      } else {
        let unavailable;
        if (news) {
          const found = await loadNews(news, signal);
          rows = found.rows;
          unavailable = found.unavailable;
          if (!rows.length) throw new Error(found.issue || 'Nenhuma novidade pôde ser preparada.');
        }
        job = prepared ?? makeZipJob(rows, { missingOnly, driveOnly, fromFollowing, unavailable });
        await startZipJob(job);
      }
      showSavedZip(job);
      const startedAt = revision;
      if (driveRun) {
        driveRun.id = job.id;
        watchDriveProgress();
      }
      setTransferProgress({ max: rows.length, value: job.next });
      const folderFor = archiveFolders();
      const folders = rows.map(row => folderFor(row.item));
      const resolvePixiv = pixivResolution(signal);
      let sourceFavorites = job.favorite && !job.sourceFavoritesPaused;
      let sourceFailures = job.sourceFailures ?? 0;
      let lastFavoriteAt = 0;
      let cached = new Set();
      if (resumeId && job.driveOnly) {
        const { entries } = await loadZipJob(job.id, true);
        cached = new Set(entries.filter(entry => entry.index >= job.next).map(entry => entry.index));
      }
      // The next originals are read while the current one is checked and saved.
      const reads = new Map();
      const readSignal = AbortSignal.any([signal, lookahead.signal]);
      const read = index => {
        let request = reads.get(index);
        if (!request) {
          request = fetchImage(rows[index].item, maxFileBytes, readSignal, true);
          request.catch(() => {});
          reads.set(index, request);
        }
        return request;
      };
      // Only after the source has answered once: a blocked source receives a single request.
      let sourceAnswers = false;
      const readAhead = from => {
        if (!sourceAnswers) return;
        for (let index = from + 1; index <= from + readAheadCount && index < rows.length; index++) {
          // Large originals are read one at a time, so a phone never holds several of them at once.
          if (!cached.has(index) && (rows[index].item.size || 0) <= readAheadBytes) read(index);
        }
      };
      for (;;) {
        let size = job.bytes ?? 0;
        for (let index = job.next; index < rows.length && !job.blocked && !job.driveStageReady && !job.done; index++) {
          const { item } = rows[index];
          signal.throwIfAborted();
          if (cached.has(index)) {
            job = await saveZipStep(job, index + 1, null);
            continue;
          }
          const preparing = 'Preparando arquivo ' + (index + 1) + ' de ' + rows.length + '…';
          setStage({ step: 'read', done: index, total: rows.length, drive: uploading });
          if (uploading) reportUpload(preparing, 'working', fromFollowing);
          else {
            setTransferStatus(preparing);
            if (resuming) {
              recoveryProgress = preparing;
              updateRecoveryControls();
            }
          }
          let entry;
          let blocked;
          const remaining = (job.driveOnly ? driveBufferBytes : maxBundleBytes) - size;
          const limit = Math.min(remaining, maxFileBytes);
          try {
            if (item.size > maxFileBytes) throw new BodySizeError(item.size);
            if (remaining <= 0 || item.size > remaining) throw new BodySizeError(item.size || 1);
            if (!fromFollowing && !history.get(item.historyKey)?.favoritedAt) await saveHistory([item.historyKey], { favoritedAt: Date.now() });
            signal.throwIfAborted();
            if (sourceFavorites && !item.sourceDeleted && !history.get(item.historyKey)?.sourceAt) {
              try {
                await pause(Math.max(0, lastFavoriteAt + 1000 - Date.now()), signal);
                lastFavoriteAt = Date.now();
                await api({ mode: 'favorite', token: item.token }, signal);
                await saveHistory([item.historyKey], { sourceAt: Date.now() });
              } catch (error) {
                signal.throwIfAborted();
                sourceFailures++;
                if ([401, 403, 429].includes(error.status)) sourceFavorites = false;
              }
            }
            const request = read(index);
            readAhead(index);
            const original = await request.finally(() => reads.delete(index));
            sourceAnswers = true;
            if (original.blob.size > limit) throw new BodySizeError(original.blob.size);
            const media = job.preferPixiv === true ? await preferredMedia(item, original, {
              resolve: resolvePixiv,
              download: uploading ? (candidate, bytes, requestSignal) => fetchImage(candidate, bytes, requestSignal, true, { optional: true })
                : fetchImage,
              limit, signal,
            }) : { ...original, item };
            if (media.reason === 'busca_pixiv_em_pausa') resolvePixiv.pause();
            const { mime, blob, originalName, item: archived } = media;
            if (!blob.size) throw new Error('A fonte retornou um arquivo vazio.');
            const originalFilename = publicationFilename(originalName, mime, archived, job.indices[index] + 1);
            const name = (archived.fromDanbooru ? folderFor(archived) : folders[index]) + '/' + originalFilename;
            const pixiv = pixivContext(media);
            // The archive format needs a CRC. A direct Drive upload only needs it to group Pixiv copies.
            const crc = !job.driveOnly || pixiv ? await blobCrc(blob, signal) : undefined;
            const metadata = { arquivo: name, nome_original: originalName, identificacao: null,
              titulo: archived.title ?? null, publicado_em: archived.postedAt ?? null,
              autoria: archived.credit || null, artistas: archived.artists ?? [], personagens: archived.characters ?? [],
              pagina: item.page, fonte: item.source, etiquetas: archived.tags ?? [],
              classificacao: archived.rating ?? null, adulto_ou_sensivel: archived.adult ?? null, ia: archived.ai ?? null,
              ...(item.sourceDeleted ? { excluida_na_origem: true } : {}),
              provedor_download: archived.platform ?? job.platform ?? null, largura: archived.width ?? null,
              altura: archived.height ?? null, bytes: blob.size,
              ...(pixiv ? { obra_pixiv: pixiv.work, arquivo_pixiv: originalName,
                outras_origens: [archived.page], correspondencia_pixiv: media.proof ?? 'link_pixiv' } : {}),
              ...(media.reason ? { tentativa_pixiv: media.reason } : {}) };
            entry = { index, name, originalFilename, blob, mime, crc, metadata, pixiv, pixivReason: media.reason,
              ...(pixiv && item.platform === 'danbooru' ? { danbooruArtists: (item.artists ?? []).map(artist => artist.name) } : {}) };
          } catch (error) {
            signal.throwIfAborted();
            // Keep the current row pending on temporary source failures so resume retries this exact original.
            if (job.driveOnly && (transientIrisError(error) || [401, 429].includes(error.status))) throw error;
            const stageFull = error instanceof BodySizeError && limit < maxFileBytes &&
              !(item.size > maxFileBytes);
            if (job.driveOnly && stageFull) break; // Retry this same item after the current part is safely sent.
            entry = { index, failure: { nome: item.name, pagina: item.page, motivo: stageFull ? archiveFull : downloadReason(error),
              ...(stageFull ? { codigo: 'zip_capacity' } : error instanceof BodySizeError ? { codigo: 'file_size' } : {}) } };
            if (error.code === 'danbooru_media_challenge' || [401, 429].includes(error.status)) {
              blocked = error.code || String(error.status);
            }
          }
          signal.throwIfAborted();
          const bytes = size + (entry.blob?.size ?? 0);
          try {
            job = await saveZipStep(job, index + 1, entry, {
              bytes, blocked, sourceFailures, sourceFavoritesPaused: job.favorite && !sourceFavorites,
            });
          } catch (error) {
            if (job.driveOnly && size > 0 && entry.blob && error.name === 'QuotaExceededError') break;
            throw error;
          }
          size = bytes;
          setTransferProgress({ value: job.next });
          showSavedZip(job);
        }
        if (!job.driveOnly) {
          setStage({ step: 'zip', done: rows.length, total: rows.length, drive: false });
          setTransferStatus('Finalizando o ZIP…');
        }
        if (job.driveOnly && !job.done && !job.driveStageReady) {
          job = await saveZipStep(job, job.next, null, { driveStageReady: true });
        }
        // Reload only the durable Blob handles. Retire a Drive part only after all its receipts exist.
        const { entries } = await loadZipJob(job.id, true);
        const result = fromFollowing ? groupArchiveFiles(entries) : await finishZip(job, rows, entries, signal, startedAt);
        if (!job.driveOnly) {
          if (!job.done) job = await saveZipStep(job, job.next, null, { done: true });
          showSavedZip(job);
          return;
        }
        const unavailable = entries.filter(entry => entry.failure && entry.failure.codigo !== 'drive_name_conflict').length
          + (job.unavailable ?? 0);
        const summary = result.files.length ? await sendArchive(job, result.files, signal, Boolean(resumeId))
          : { confirmed: 0, prior: 0, failed: 0, pending: 0, conflicts: [] };
        if (summary.failed || summary.pending) {
          const issue = summary.issue ?? 'Há arquivos aguardando confirmação do Drive.';
          // A failed file stays queued too: files sent alongside it may have left nothing else waiting.
          const queued = summary.pending + summary.failed;
          const pending = queued
            ? ' ' + count(queued, 'arquivo segue na fila', 'arquivos seguem na fila') + ' nesta parte do lote.'
            : '';
          job = await noteDriveStageFailure(job, issue + pending);
          showSavedZip(job, 'Envio pausado. ' + job.driveIssue);
          return { summary, skipped: unavailable };
        }
        const blocked = job.blocked;
        const retry = repair && !blocked && entries.some(entry => entry.failure);
        job = await finishDriveStage(job, summary.confirmed + summary.prior, retry, summary.conflicts);
        const deferred = new Map(summary.conflicts.flatMap(({ indices, issue }) => indices.map(index => [index, issue])));
        repair = false;
        cached = new Set(entries.filter(entry => entry.index >= job.next && !(retry && entry.failure)).map(entry => entry.index));
        showSavedZip(job);
        if (job.done || blocked) {
          for (const entry of result.files) {
            for (const index of entry.indices) {
              const issue = deferred.get(index);
              rows[index].uploaded = !issue;
              if (issue) {
                rows[index].entry = undefined;
                rows[index].reason = issue;
              }
            }
          }
          if (!fromFollowing && startedAt === revision) directDriveId = job.id;
          const total = summary.confirmed + summary.prior;
          const prior = job.driveSaved - summary.confirmed;
          const message = count(job.driveSaved, 'ilustração confirmada no Drive', 'ilustrações confirmadas no Drive') + '.'
            + (prior ? ' ' + count(prior, 'já confirmada neste lote', 'já confirmadas neste lote') + '.' : '')
            + (unavailable ? ' ' + count(unavailable, 'original indisponível', 'originais indisponíveis') + '.' : '')
            + (job.driveConflicts ? ' ' + count(job.driveConflicts, 'conflito de nome ficou para revisão', 'conflitos de nome ficaram para revisão') + '.' : '')
            + (blocked ? ' A fonte interrompeu a preparação. Retome após resolver o bloqueio.' : '');
          if (blocked || job.driveConflicts) showSavedZip(job, message);
          reportUpload(message, blocked || unavailable || job.driveConflicts ? 'partial' : 'success', fromFollowing);
          return { summary: { ...summary, prior: summary.prior + job.driveSaved - total }, skipped: unavailable + job.driveConflicts };
        }
      }
    });
  } catch (error) {
    const saved = await readZipJob().catch(() => savedZip);
    const message = signal.aborted ? (uploading ? 'Envio pausado.' : 'Preparação pausada.') : error.name === 'QuotaExceededError'
      ? 'O navegador ficou sem espaço para guardar o próximo arquivo.'
      : error.message || 'O navegador não conseguiu guardar a preparação.';
    showSavedZip(saved, message + (saved && !saved.done ? ' O progresso anterior foi preservado.' : ''));
    if (uploading) reportUpload(recoveryStatus, signal.aborted ? 'paused' : 'error', fromFollowing);
    else setTransferStatus(recoveryStatus);
  } finally {
    lookahead.abort();
    setStage(null);
    const restart = driveRun?.restart && driveRun.id === savedZip?.id;
    clearTimeout(driveRun?.timer);
    driveRun = undefined;
    active = null;
    phase = '';
    transferProgress.hidden = true;
    resuming = false;
    recoveryProgress = '';
    renderBatch();
    updateControls();
    if (restart) void prepareZip([], { resumeId: savedZip.id, repair: true });
    else {
      if (uploading && pendingDriveRecovery(savedZip)) void diagnoseSavedZip();
      if (signal.aborted && savedZip && !fromFollowing) recoveryView.focusResume();
    }
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (!reading) scan(field.value.trim(), null);
});
for (const filter of [hideAdult, hideAi, includeDeleted]) filter.addEventListener('change', () => {
  if (filter !== includeDeleted) following.refreshView();
  if (!reading && !restoring && sourceUrl) {
    showCollection({ label: '', items: [], next: null });
    void scan(sourceUrl, null);
  }
});
next.addEventListener('click', () => {
  if (!reading && collection?.next) scan(sourceUrl, collection.next);
});
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting) && moreDanbooru() && autoPage && !reading &&
        selected.size < maxZipItems && !rights.checked && !archives.size) {
      void scan(sourceUrl, collection.next);
    }
  }, { rootMargin: '0px 0px 200px 0px' });
  observer.observe(next);
  window.addEventListener('pagehide', () => observer.disconnect());
}
select.addEventListener('click', () => {
  if (shouldClearSelection()) applySelection(() => false);
  else selectPages('all');
});
selectNew.addEventListener('click', () => selectPages('new'));
selectDeleted.addEventListener('click', () => selectPages('deleted'));
function selectPages(mode) {
  applySelectionMode(mode);
  if (moreDanbooru() && selected.size < maxZipItems) void scan(sourceUrl, collection.next, mode);
  else if (selected.size === maxZipItems) say('Limite de 500 imagens por ZIP atingido.', 'partial');
}
function applySelectionMode(mode) {
  if (mode === 'all') {
    applySelection(() => true);
    return;
  }
  const wanted = eligible().filter(item => mode === 'deleted' ? item.sourceDeleted : !history.get(item.historyKey)?.downloadAt);
  const tokens = new Set(wanted.map(item => item.token));
  applySelection(token => tokens.has(token));
}
function applySelection(wanted) {
  selected.clear();
  for (const token of selectable) {
    if (selected.size === maxZipItems) break;
    if (wanted(token)) selected.add(token);
  }
  rights.checked = false;
  resetBatch();
  mediaView.refresh();
  updateSelection();
}
for (const link of [download, downloadMissing]) {
  link.addEventListener('click', event => {
    const archive = archives.get(link);
    if (!rights.checked || !archive) event.preventDefault();
    else {
      markDownload(archive.rows);
      const at = Date.now();
      void recordActivity('iris', '', { id: crypto.randomUUID(), type: 'zip', at, label: archive.label },
        { key: archive.jobId, result: 'requested', at, count: archive.fileCount }).catch(storageUnavailable);
    }
  });
}
downloadDetails.addEventListener('click', () => {
  batchPanel.open = true;
  find('batch-title').focus();
});
rights.addEventListener('change', () => {
  for (const link of archives.keys()) link.hidden = !rights.checked;
  updateControls();
});
retryAll.addEventListener('click', () => void prepareZip(batch));
retryMissing.addEventListener('click', () => void prepareZip(missingRows(), { missingOnly: true }));
function clearDiagnosis() {
  diagnosisRequest?.abort();
  diagnosisRequest = undefined;
  recoveryDiagnosis = undefined;
}

async function diagnoseSavedZip() {
  if (!savedZip) return;
  const id = savedZip.id;
  clearDiagnosis();
  const request = new AbortController();
  diagnosisRequest = request;
  const current = () => diagnosisRequest === request && savedZip?.id === id;
  recoveryDiagnosis = 'Verificando o lote guardado…';
  updateRecoveryControls();
  try {
    const { job, entries } = await loadZipJob(id, true);
    const files = entries.filter(entry => entry.blob);
    let confirmed = job.driveSaved ?? 0;
    let reserved = 0;
    let accountNote = '';
    if (job.driveOnly && files.length && (job.driveAccount || job.driveStageReady || job.done)) {
      try {
        // Pinned stages have a local receipt journal even when the Drive fails to respond.
        const account = job.driveAccount ?? (await driveClient().session(
          AbortSignal.any([request.signal, AbortSignal.timeout(12_000)]))).account;
        if (!account) {
          accountNote = 'Reconecte a conta do Drive para consultar os recibos desta parte.';
        } else {
          const keys = groupArchiveFiles(files).files.map(entry => String(entry.index));
          const states = await irisTransfers(account, id).readStates(keys);
          for (const state of states) {
            if (state?.file) confirmed++;
            else if (state?.reservation) reserved++;
          }
        }
      } catch {
        accountNote = 'Não foi possível consultar todos os recibos locais.';
      }
    }
    if (!current()) return;
    const failures = entries.filter(entry => entry.failure);
    const capacity = failures.filter(entry => entry.failure.codigo === 'zip_capacity').length;
    const oversized = failures.filter(entry => entry.failure.codigo === 'file_size').length;
    const conflicts = failures.filter(entry => entry.failure.codigo === 'drive_name_conflict').length;
    const legacy = failures.filter(entry => entry.failure.motivo === 'Limite de tamanho atingido.').length;
    const bytes = files.reduce((sum, entry) => sum + entry.blob.size, 0);
    const waiting = Math.max(0, job.indices.length - entries.length);
    const guidance = job.driveOnly
      ? reserved ? 'A retomada confere as reservas no Drive antes de reenviar.' : ''
      : job.done ? ' Abra o ZIP guardado para preparar outro só com os faltantes.' : ' Use Retomar ZIP para continuar do ponto salvo.';
    recoveryDiagnosis = [
      count(files.length, 'original guardado', 'originais guardados') + ' (' + formatSize(bytes / 1_000_000) + ').',
      job.driveOnly ? count(confirmed, 'arquivo confirmado', 'arquivos confirmados') + ' nos recibos locais.' : '',
      job.driveIssue ? 'Última interrupção: ' + job.driveIssue : '',
      reserved ? count(reserved, 'reserva a conferir', 'reservas a conferir') + ' no Drive.' : '',
      waiting ? count(waiting, 'original ainda aguarda leitura', 'originais ainda aguardam leitura') + '.' : '',
      failures.length > conflicts ? count(failures.length - conflicts, 'original com falha de preparação', 'originais com falha de preparação') + '.' : '',
      conflicts ? count(conflicts, 'original com conflito no Drive', 'originais com conflito no Drive') + '.' : '',
      capacity ? count(capacity, 'original fora do espaço deste ZIP', 'originais fora do espaço deste ZIP') + '.' : '',
      oversized ? count(oversized, 'original acima de 60 MB', 'originais acima de 60 MB') + '.' : '',
      legacy ? count(legacy, 'erro de tamanho sem detalhe na versão anterior', 'erros de tamanho sem detalhe na versão anterior') + '.' : '',
      accountNote.trim(), guidance.trim(),
    ].filter(Boolean).join(' ');
  } catch (error) {
    if (current()) recoveryDiagnosis = error.message || 'Não foi possível verificar o lote guardado.';
  } finally {
    if (diagnosisRequest === request) {
      diagnosisRequest = undefined;
      updateRecoveryControls();
    }
  }
}

function resumeSavedZip() {
  if (!savedZip || resumeBlocked()) return;
  if (driveRun?.stalled) {
    driveRun.restart = true;
    recoveryProgress = 'Encerrando a tentativa atual para conferir o ponto salvo…';
    updateRecoveryControls();
    driveRun.controller.abort();
    return;
  }
  if (savedZip.fromFollowing) {
    find('following').open = true;
    following.focusExport();
  }
  void prepareZip([], { resumeId: savedZip.id, repair: savedZip.driveOnly });
}
async function sendArchive(job, files, signal, reconcile = false) {
  const fromFollowing = job.fromFollowing === true;
  const confirmedKeys = new Set();
  const priorSaved = job.driveSaved ?? 0;
  setTransferProgress({ hidden: fromFollowing, value: priorSaved,
    max: Math.max(1, files.length + priorSaved), label: 'Arquivos salvos no Drive' });
  const total = files.length + priorSaved;
  setStage({ step: 'send', done: priorSaved, total, drive: true });
  reportUpload('Localizando as pastas dos artistas no Meu Drive…', 'working', fromFollowing);
  // Files travel side by side: the sentence is rewritten both when one starts and when one is confirmed.
  let sending;
  const showSending = () => {
    const { index, count: part, path } = sending;
    setStage({ step: 'send', done: transferProgress.value, total: part + priorSaved, drive: true, folder: path });
    reportUpload('Arquivos salvos no Drive: ' + transferProgress.value + ' · Enviando arquivo ' + index + ' de ' + part +
      ' desta parte · ' + path, 'working', fromFollowing);
  };
  let summary;
  try {
    summary = await saveIrisArchive(job, files, { signal, reconcile,
      onAccount: job.driveOnly ? account => pinDriveStage(job, account) : undefined,
      onRetry: message => reportUpload(message, 'working', fromFollowing),
      progress: (index, part, path, saved) => {
        transferProgress.value = saved + priorSaved;
        sending = { index, count: part, path };
        showSending();
      },
      onConfirmed: entry => {
        setTransferProgress({ value: transferProgress.value + 1 });
        for (const index of entry.indices) confirmedKeys.add(job.rows[job.indices[index]].item.historyKey);
        if (sending) showSending();
        else setStage({ step: 'send', done: transferProgress.value, total, drive: true });
      },
    });
  } finally {
    if (confirmedKeys.size) {
      await saveHistory([...confirmedKeys], { downloadAt: Date.now() });
      await following.syncHistory();
    }
  }
  const message = count(summary.confirmed, 'ilustração confirmada no Drive', 'ilustrações confirmadas no Drive') + '.'
    + (summary.prior ? ' ' + count(summary.prior, 'já confirmada neste lote', 'já confirmadas neste lote') + '.' : '')
    + (summary.failed ? ' ' + count(summary.failed, 'falha', 'falhas') + '. ' + (summary.issue || 'Confira o histórico.') : '')
    + (summary.conflicts.length ? ' ' + count(summary.conflicts.length, 'conflito de nome', 'conflitos de nome') + '.' : '')
    + (summary.pending ? ' ' + count(summary.pending, 'arquivo pendente nesta parte', 'arquivos pendentes nesta parte') + '.' : '');
  setStage(null);
  const state = summary.failed || summary.pending || summary.conflicts.length ? (summary.confirmed || summary.prior ? 'partial' : 'error') : 'success';
  reportUpload(message, state, fromFollowing);
  return summary;
}

async function saveSelectedToDrive() {
  if (active || reading || backgroundArchive.busy() || !rights.checked) return;
  if (savedZip?.driveOnly && readyForDrive()) {
    return prepareZip([], { resumeId: savedZip.id, repair: true });
  }
  if (!readyForDrive()) {
    if (!driveSource(collection?.platform)) return;
    const items = eligible().filter(item => selected.has(item.token));
    const requiresPixivComparison = collection.platform === 'danbooru' && preferPixiv.checked;
    const requiresSourceFavorite = collection.canFavoriteAtSource && favoriteSource.checked;
    if (!backgroundArchive.available() || requiresPixivComparison || requiresSourceFavorite || savedZip?.drivePending ||
        (savedZip && !savedZip.done) || !items.length || items.some(item => item.artists?.length !== 1)) {
      await prepareZip(items.map(item => ({ item })), { driveOnly: true });
      return;
    }
    const controller = new AbortController();
    active = controller;
    phase = 'drive';
    updateControls();
    try {
      await backgroundArchive.start(items, controller.signal);
      reportUpload('', 'success');
    } catch (error) {
      reportUpload(error.message, 'error');
    } finally {
      active = null;
      phase = '';
      updateControls();
    }
    return;
  }
  const controller = new AbortController();
  const { signal } = controller;
  active = controller;
  phase = 'drive';
  reportUpload('Preparando o envio ao Drive…', 'working');
  updateControls();
  try {
    const { job, entries } = await loadZipJob(savedZip.id, true);
    await checkArchive(job, signal);
    const { files } = groupArchiveFiles(entries);
    await sendArchive(job, files, signal);
  } catch (error) {
    reportUpload(signal.aborted ? 'Envio pausado. Os arquivos confirmados continuam no histórico.' : error.message,
      signal.aborted ? 'paused' : 'error');
  } finally {
    setStage(null);
    active = null;
    phase = '';
    transferProgress.hidden = true;
    updateControls();
  }
}
async function discardSavedZip() {
  if (active || !savedZip || !window.confirm('Descartar o lote guardado neste navegador?')) return;
  const id = savedZip.id;
  try {
    await withZipLock(() => discardZipJob(id));
    resetBatch();
    showSavedZip(await readZipJob());
  } catch (error) { showSavedZip(savedZip, error.message); }
}
void readZipJob().then(job => {
  if (active) return;
  showSavedZip(job, job?.driveIssue ? 'Envio pausado. ' + job.driveIssue : '');
  if (pendingDriveRecovery(job)) void diagnoseSavedZip();
}).catch(() => {});
for (const button of [cancel, pageCancel]) button.addEventListener('click', () => reading?.abort());
document.addEventListener('visibilitychange', watchDriveProgress);
function stopLocalWork() {
  if (driveRun) driveRun.restart = false;
  active?.abort();
  reading?.abort();
  diagnosisRequest?.abort();
  resetBatch();
}
window.addEventListener('pagehide', stopLocalWork);
irisStorageLifetime.addEventListener('abort', stopLocalWork, { once: true });
updateControls();
