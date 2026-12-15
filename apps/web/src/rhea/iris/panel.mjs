import { mountDriveAction } from './DriveAction.tsx';
import { mountBackgroundArchive } from './background-client.mjs';
import { saveIrisArchive } from '../activity/iris-drive.mjs';
import { irisTransfers, recordActivity } from '../activity/journal.mjs';
import { driveClient } from '../gdrive/api.mjs';
import { host } from '../host.mjs';
import { BodySizeError, driveBufferBytes, maxBundleBytes, maxFileBytes, maxZipItems, readBytes } from './limits.mjs';
import { publicationFilename, archiveFolders, safeName, uniqueArchivePath } from './archive.mjs';
import { preferredMedia } from './pixiv-media.mjs';
import { blobCrc, storedZip } from './zip-blob.mjs';
import { discardZipJob, finishDriveStage, loadZipJob, noteDriveStageFailure, pinDriveStage, readZipJob, saveZipStep, startZipJob, withZipLock } from './zip-checkpoint.mjs';
import { mergeHistory, readHistory, recordHistory } from './history.mjs';
import { mountFollowing } from './following.mjs';
import { mergeContent } from './content.mjs';
import { irisApi, pause, transientIrisError } from './engine.mjs';

const find = name => document.getElementById('iris-' + name);
const form = find('form');
const field = find('url');
const hideAdult = find('hide-adult');
const hideAi = find('hide-ai');
const includeDeleted = find('include-deleted');
const scanButton = find('scan');
const grid = find('grid');
const gallery = find('gallery');
const status = find('status');
const progress = find('progress');
const cancel = find('cancel');
const next = find('next');
const pageCancel = find('page-cancel');
const select = find('select');
const selectNew = find('select-new');
const selectDeleted = find('select-deleted');
const favoriteSource = find('favorite-source');
const historyStatus = find('history-status');
const rights = find('rights');
const renderDriveAction = mountDriveAction(find('drive-action'));
const preferPixiv = find('prefer-pixiv');
const pixivCuration = find('pixiv-curation');
const pixivCurationList = find('pixiv-curation-list');
const openedPixiv = new Set();
const pack = find('pack');
const packStatus = find('pack-status');
const followingExportStatus = find('following-export-status');
const packCancel = find('pack-cancel');
const download = find('download');
const downloadMissing = find('download-missing');
const batchPanel = find('batch');
const batchStatus = find('batch-status');
const batchList = find('batch-list');
const downloadDetails = find('download-details');
const retryAll = find('retry-all');
const retryMissing = find('retry-missing');
const resumePanel = find('resume-panel');
const resumeStatus = find('resume-status');
const resumeZip = find('resume-zip');
const discardZip = find('discard-zip');
const diagnose = find('diagnose');
const diagnosis = find('diagnosis');
const resumeLive = find('resume-live');
const pauseResume = find('resume-pause');
let phase = '';
let resuming = false;
const driveStallMs = 45_000;
let driveRun;
let diagnosisRequest;

let sourceUrl = '';
let collection = null;
let active = null;
let batch = [];
let savedZip;
let directDriveId;
const driveSource = value => ['danbooru', 'pixiv'].includes(value);
const readyForDrive = () => savedZip?.done && driveSource(savedZip.platform) &&
  (directDriveId === savedZip.id || [...archives.values()].some(archive => archive.jobId === savedZip.id));
const archives = new Map();
const history = new Map();
const historyBadges = new Map();
const cards = new Map();
let lastScanAt = 0;
let autoPage = true;
const maxPagesPerSelection = 20;
const selected = new Set();
const controls = new Map();
const eligible = () => collection?.items.filter(item => item.token) ?? [];
const backgroundArchive = mountBackgroundArchive(find('background-status'), find('background-cancel'), {
  onChange: updateControls,
  saveHistory: async (keys, changes) => {
    await saveHistory(keys, changes);
    await following.syncHistory();
  },
});
const following = mountFollowing({
  storage: host.storage, api: irisApi, pause, readHistory,
  getFilters: () => ({ hideAdult: hideAdult.checked, hideAi: hideAi.checked }),
  isBusy: () => Boolean(active) || backgroundArchive.busy(),
  exportBatch: {
    state: () => ({ running: phase === 'following-drive', resumable: Boolean(savedZip?.fromFollowing && savedZip.drivePending) }),
    start: exportFollowing,
    resume: () => prepareZip([], { resumeId: savedZip?.id, repair: true }),
    cancel: () => { if (phase === 'following-drive') active?.abort(); },
  },
  open(url) {
    if (active) return;
    field.value = url;
    void scan(url, null);
  },
});
const moreDanbooru = () => collection?.platform === 'danbooru' && Boolean(collection.next);
const shouldClearSelection = () => selected.size > 0 && (selected.size === maxZipItems ||
  (!moreDanbooru() && selected.size === controls.size));

function clearArchive(link) {
  const archive = archives.get(link);
  if (archive) URL.revokeObjectURL(archive.url);
  archives.delete(link);
  link.hidden = true;
  link.removeAttribute('href');
}

function resetBatch() {
  batch = [];
  batchPanel.open = false;
  directDriveId = null;
  clearArchive(download);
  clearArchive(downloadMissing);
  packStatus.textContent = '';
  delete packStatus.dataset.state;
  renderBatch();
}

function updateSelection() {
  const count = selected.size;
  find('selection').textContent = count === 1 ? '1 selecionado' : count + ' selecionados';
  select.textContent = shouldClearSelection() ? 'Limpar seleção' : 'Selecionar tudo (até 500)';
  select.disabled = Boolean(active) || (!controls.size && !moreDanbooru());
  const candidates = eligible();
  selectNew.hidden = !candidates.some(item => history.get(item.historyKey)?.downloadAt);
  selectNew.disabled = Boolean(active) || (!moreDanbooru() &&
    !candidates.some(item => !history.get(item.historyKey)?.downloadAt));
  selectDeleted.hidden = !includeDeleted.checked || (!moreDanbooru() && !candidates.some(item => item.sourceDeleted));
  selectDeleted.disabled = Boolean(active);
  pack.disabled = Boolean(active) || !count || !rights.checked;
  renderDriveAction({
    available: driveSource(collection?.platform) || Boolean(readyForDrive()),
    disabled: Boolean(active) || backgroundArchive.busy() || !rights.checked || (!count && !readyForDrive()),
    saving: phase === 'drive',
    onSave: () => void saveSelectedToDrive(),
  });
}

function updateControls() {
  const busy = Boolean(active);
  field.disabled = scanButton.disabled = next.disabled = rights.disabled = favoriteSource.disabled = hideAdult.disabled = hideAi.disabled = includeDeleted.disabled = busy;
  cancel.hidden = !busy || phase !== 'scan';
  pageCancel.hidden = cancel.hidden || !collection?.next;
  packCancel.hidden = !busy || phase === 'scan' || phase === 'following-drive';
  packCancel.textContent = { file: 'Cancelar download', drive: 'Pausar envio ao Drive' }[phase] ?? 'Pausar ZIP';
  for (const control of controls.values()) control.disabled = busy;
  retryAll.disabled = retryMissing.disabled = busy || !rights.checked;
  preferPixiv.disabled = busy;
  for (const button of pixivCurationList.querySelectorAll('button')) button.disabled = busy ||
    (button.dataset.openWork && !openedPixiv.has(button.dataset.openWork));
  updateRecoveryControls();
  for (const button of batchList.querySelectorAll('button')) button.disabled = busy || !rights.checked;
  following.syncControls();
  updateSelection();
}

const api = irisApi;

// Gallery keys are long UUIDs: keep the start and the ending (size and extension).
const shortName = name => name.length > 30 ? name.slice(0, 10) + '…' + name.slice(-16) : name;

function storageUnavailable() {
  historyStatus.hidden = false;
  historyStatus.textContent = 'O navegador não conseguiu salvar o histórico de downloads neste aparelho.';
}

function updateHistoryBadge(key) {
  const badge = historyBadges.get(key);
  if (!badge) return;
  const entry = history.get(key);
  const marks = [];
  if (entry?.favoritedAt) marks.push(entry.sourceAt ? 'Favorito no Danbooru' : 'Favorito na Íris');
  if (entry?.downloadAt) marks.push('Download solicitado em ' + when(entry.downloadAt));
  badge.hidden = !marks.length;
  badge.textContent = marks.join(' · ');
}

async function saveHistory(keys, changes) {
  const valid = keys.filter(Boolean);
  for (const key of valid) {
    history.set(key, mergeHistory(history.get(key), changes));
    updateHistoryBadge(key);
  }
  try {
    for (const [key, entry] of await recordHistory(valid, changes)) {
      // Another operation may have updated the card while the transaction was open.
      history.set(key, mergeHistory(entry, history.get(key)));
      updateHistoryBadge(key);
    }
  } catch { storageUnavailable(); }
}

function showCollection(value, append = false) {
  let incoming = value.items;
  if (append && collection) {
    const existing = new Map(collection.items.map(item => [item.historyKey, item]));
    for (const key of value.hiddenKeys ?? []) {
      const item = existing.get(key);
      if (!item) continue;
      cards.get(key)?.remove();
      cards.delete(key);
      historyBadges.delete(key);
      if (selected.delete(item.token)) {
        rights.checked = false;
        resetBatch();
      }
      controls.delete(item.token);
      existing.delete(key);
    }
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
    controls.clear();
    cards.clear();
    historyBadges.clear();
    grid.replaceChildren();
    favoriteSource.checked = false;
    rights.checked = false;
  }
  find('favorite-source-label').hidden = !value.canFavoriteAtSource;
  find('prefer-pixiv-label').hidden = collection.platform !== 'danbooru';
  for (const item of incoming) {
    const card = document.createElement('li');
    const title = item.title || publicationFilename(item.name, null, item);
    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    if (item.preview) image.src = item.preview;
    else image.hidden = true;
    card.append(image);
    const label = document.createElement('label');
    label.className = 'iris-check';
    if (item.token) {
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.addEventListener('change', () => {
        if (check.checked && selected.size >= maxZipItems) {
          check.checked = false;
          status.textContent = 'Você pode selecionar até 500 imagens por ZIP. Prepare outro ZIP para as demais.';
          return;
        }
        if (check.checked) selected.add(item.token);
        else selected.delete(item.token);
        rights.checked = false;
        resetBatch();
        updateSelection();
      });
      controls.set(item.token, check);
      label.append(check);
    }
    const text = document.createElement('span');
    text.className = 'iris-file';
    text.textContent = shortName(title);
    if (text.textContent !== title) text.title = title;
    label.append(text);
    card.append(label);
    const origin = document.createElement('a');
    origin.className = 'meta';
    origin.href = item.page;
    origin.target = '_blank';
    origin.rel = 'noopener noreferrer';
    origin.textContent = item.credit ? 'Origem · ' + item.credit : 'Abrir origem';
    card.append(origin);
    const labels = [
      item.sourceDeleted && 'Publicação marcada como excluída na origem',
      item.ai === true && 'Ilustração marcada como IA na origem',
    ].filter(Boolean);
    if (labels.length) {
      const note = document.createElement('p');
      note.className = 'meta';
      note.textContent = labels.join(' · ');
      card.append(note);
    }
    if (item.historyKey) {
      const badge = document.createElement('p');
      badge.className = 'meta';
      historyBadges.set(item.historyKey, badge);
      cards.set(item.historyKey, card);
      updateHistoryBadge(item.historyKey);
      card.append(badge);
    }
    if (!item.token) {
      const note = document.createElement('p');
      note.className = 'meta muted';
      note.textContent = 'Acima do limite por arquivo.';
      card.append(note);
    }
    grid.append(card);
  }
  const heading = find('source');
  heading.textContent = collection.label;
  find('gallery-title').textContent = 'Mídias encontradas (' + collection.items.length + ')';
  following.setSource(collection.follow ?? null);
  next.hidden = !collection.next;
  const omissions = renderOmissions();
  find('results').hidden = !collection.items.length && !collection.next && !omissions;
  if (!append) heading.focus();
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
  if (!before) {
    gallery.open = false;
    resetBatch();
  }
  const controller = new AbortController();
  active = controller;
  phase = 'scan';
  updateControls();
  try {
    let value;
    let filtered = 0;
    let skipped = false;
    let pages = 0;
    const cursors = new Set();
    do {
      status.textContent = selection ? 'Carregando seleção… ' + selected.size + ' de até ' + maxZipItems + ' imagens.'
        : 'Consultando a fonte…';
      cursors.add(before);
      value = await readScanPage(url, before, controller.signal);
      if (value.next && cursors.has(value.next)) {
        throw new Error('A fonte repetiu uma página. A seleção já carregada foi mantida.');
      }
      showCollection(value, Boolean(before));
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
    status.textContent = total ? count(total, 'mídia encontrada', 'mídias encontradas') + '.'
      : 'Nenhuma imagem ou GIF identificável neste lote.';
    if (selection && selected.size === maxZipItems) status.textContent += ' Limite de 500 imagens por ZIP atingido.';
    else if (selection && value.next) status.textContent += ' Clique novamente para continuar a seleção.';
    else if (value.next && moreDanbooru()) status.textContent += ' Role para carregar mais ou use a seleção em lote.';
    else if (value.next) status.textContent += ' Continue a busca para consultar outras páginas.';
    if (value.limited) status.textContent += ' A busca atingiu um limite de páginas, links ou imagens.';
    const excluded = find('omissions-list').childElementCount;
    if (excluded) status.textContent += ' ' + count(excluded, 'publicação sem seleção', 'publicações sem seleção') + '.';
    if (filtered && !collection.omissions?.length) status.textContent += ' ' + count(filtered, 'imagem filtrada', 'imagens filtradas') + '.';
    if (skipped) status.textContent += ' Alguns itens ou páginas da fonte estavam indisponíveis.';
    if (!total && !value.next) field.focus();
  } catch (error) {
    autoPage = false;
    status.textContent = controller.signal.aborted ? 'Busca cancelada.' : error.message;
  } finally {
    active = null;
    phase = '';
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

const omissionReasons = {
  deleted: 'Publicação marcada como excluída na origem, sem original disponível para a Íris.',
  deleted_available: 'Publicação marcada como excluída na origem. Ative a inclusão de excluídas para tentar baixar o original.',
  restricted: 'Publicação restrita na origem.',
  unknown_rating: 'Classificação desconhecida.',
  missing_original: 'A fonte não disponibilizou o arquivo original.',
  invalid_original: 'O endereço do original não é aceito pela Íris.',
  unsupported_format: 'O formato do original não é suportado.',
  adult_filter: 'Ocultada pelo filtro de conteúdo adulto ou sensível.',
  ai_filter: 'Ocultada pelo filtro de ilustrações marcadas como IA na origem.',
  file_limit: 'O original excede o limite de 60 MB por arquivo.',
};

function originLink(item, label) {
  if (!item.page) return document.createTextNode(label);
  const link = document.createElement('a');
  link.href = item.page;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = label;
  return link;
}

function renderOmissions() {
  const unavailable = collection.items.filter(item => !item.token)
    .map(item => ({ ...item, reason: 'file_limit' }));
  const omissions = [...(collection.omissions ?? []), ...unavailable];
  find('omissions').hidden = !omissions.length;
  find('omissions-count').textContent = count(omissions.length, 'publicação sem seleção', 'publicações sem seleção');
  find('omissions-list').replaceChildren(...omissions.map(item => {
    const row = document.createElement('li');
    row.append(originLink(item, item.postId ? '#' + item.postId : item.name), ' · ' + omissionReasons[item.reason]);
    return row;
  }));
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

function renderPixivCuration() {
  const works = new Map();
  for (const row of batch) if (row.started && row.pixiv) works.set(row.pixiv.key, row.pixiv);
  pixivCuration.hidden = !works.size;
  pixivCurationList.replaceChildren(...[...works.values()].map(work => {
    const state = history.get(work.key) ?? {};
    const li = document.createElement('li');
    const text = document.createElement('p');
    text.className = 'meta';
    text.textContent = (work.title || 'Obra #' + work.work) + ' · ' + (state.sourceAt ? 'Coração privado confirmado por você'
      : state.favoritedAt ? 'Curadoria confirmada · coração privado pendente' : 'Curadoria pendente');
    li.append(text);
    if (state.favoritedAt && !state.sourceAt) {
      const link = originLink(work, 'Abrir obra no Pixiv');
      link.addEventListener('click', () => {
        openedPixiv.add(work.key);
        updateControls();
      });
      li.append(link);
    }
    if (!state.sourceAt) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'editorial-action';
      if (state.favoritedAt) button.dataset.openWork = work.key;
      button.disabled = Boolean(active) || (state.favoritedAt && !openedPixiv.has(work.key));
      button.textContent = state.favoritedAt ? 'Confirmei o coração privado' : 'Confirmar curadoria';
      button.addEventListener('click', async () => {
        button.disabled = true;
        await saveHistory([work.key], state.favoritedAt ? { sourceAt: Date.now() } : { favoritedAt: Date.now() });
        renderPixivCuration();
      });
      li.append(button);
    }
    return li;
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
  batchList.replaceChildren(...ordered.map(row => {
    const { item } = row;
    const li = document.createElement('li');
    const filename = publicationFilename(item.name, null, item, batch.indexOf(row) + 1);
    const label = item.title && filename === item.name ? item.title + ' (' + filename + ')' : filename;
    const note = document.createElement('p');
    note.className = 'meta';
    const prepared = row.uploaded ? 'Confirmado no Drive' : savedZip?.driveOnly ? 'Preparado para o Drive'
      : available.has(row) ? 'Incluído em um ZIP disponível' : 'Incluído em um ZIP anterior';
    note.textContent = [
      row.started ? 'Download solicitado ao navegador.' : '',
      row.entry ? prepared + ' · ' + row.entry + '.' : '',
      row.reason || '',
      row.pixivReason ? 'Usado o Danbooru. ' + (pixivReasons[row.pixivReason] ?? '') : '',
      row.individualError || '',
    ].filter(Boolean).join(' ');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'editorial-action';
    button.textContent = 'Baixar individualmente';
    button.setAttribute('aria-label', button.textContent + ' · ' + filename);
    button.dataset.batchIndex = batch.indexOf(row);
    button.addEventListener('click', () => void downloadIndividual(row));
    li.append(originLink(item, label), note, button);
    return li;
  }));
}

function markDownload(rows) {
  for (const row of rows) row.started = true;
  void saveHistory(rows.map(row => row.item.historyKey), { downloadAt: Date.now() }).then(() => following.syncHistory());
  renderBatch();
  updateControls();
}

async function downloadIndividual(row) {
  if (active || !rights.checked) return;
  const controller = new AbortController();
  const { signal } = controller;
  active = controller;
  phase = 'file';
  updateControls();
  batchStatus.textContent = 'Preparando ' + publicationFilename(row.item.name, null, row.item, batch.indexOf(row) + 1) + '…';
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
    link.download = publicationFilename(originalName, mime, media.item, batch.indexOf(row) + 1);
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

function updateRecoveryControls() {
  const stalled = driveRun?.stalled === true;
  const running = Boolean(active);
  resumeZip.disabled = (running && !stalled) || Boolean(driveRun?.restart);
  diagnose.disabled = (running && !stalled) || Boolean(diagnosisRequest);
  discardZip.disabled = running;
  pauseResume.hidden = !running || (!resuming && !stalled);
  resumePanel.dataset.running = String(resuming && running && !stalled);
  resumeZip.textContent = stalled || pendingDriveRecovery(savedZip) ? 'Diagnosticar e retomar'
    : savedZip?.fromFollowing ? 'Retomar envio das novidades' : savedZip?.driveOnly ? 'Retomar envio ao Drive'
      : savedZip?.done ? 'Abrir ZIP guardado' : 'Retomar ZIP';
}

function showSavedZip(job, message = '') {
  if (job?.id !== savedZip?.id) clearDiagnosis();
  savedZip = job;
  resumePanel.hidden = !job && !message;
  diagnose.hidden = discardZip.hidden = !job;
  if (!job) diagnosis.hidden = true;
  discardZip.textContent = job?.driveOnly ? 'Descartar lote guardado' : 'Descartar ZIP guardado';
  resumeZip.hidden = !job || (job.fromFollowing && !job.drivePending);
  const checkpoint = job && (job.done && !job.driveOnly ? 'ZIP guardado neste navegador. ' : 'Lote guardado neste navegador. ') +
    job.next + ' de ' + (job.total ?? job.indices.length) + (job.driveOnly ? ' originais processados.' : ' arquivos verificados.');
  const received = job?.driveSaved && !pendingDriveRecovery(job)
    ? count(job.driveSaved, 'arquivo confirmado no Drive', 'arquivos confirmados no Drive') + '.' : '';
  const conflicts = job?.driveConflicts ? count(job.driveConflicts, 'conflito de nome para revisar', 'conflitos de nome para revisar') + '.' : '';
  resumeStatus.textContent = [message, checkpoint, received, conflicts].filter(Boolean).join(' ');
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
    resumeLive.textContent = 'O lote está sem progresso. Última etapa: ' + run.step;
    updateRecoveryControls();
    void diagnoseSavedZip();
  }, delay);
}

function makeZipJob(rows, { missingOnly, driveOnly, fromFollowing, unavailable = 0 }) {
  return {
    id: crypto.randomUUID(), createdAt: Date.now(), next: 0, missingOnly, driveOnly,
    url: fromFollowing ? rows[0].item.page : sourceUrl,
    label: fromFollowing ? 'Novas ilustrações' : collection.label,
    platform: fromFollowing ? rows[0].item.platform : collection.platform,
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
    controls.get(row.item.token).checked = true;
    return { ...row };
  });
  favoriteSource.checked = Boolean(job.favorite);
  preferPixiv.checked = job.preferPixiv === true;
  rights.checked = true;
  const keys = items.map(item => item.historyKey).filter(Boolean);
  for (const [key, entry] of await readHistory(keys).catch(() => new Map())) {
    history.set(key, mergeHistory(history.get(key), entry));
    updateHistoryBadge(key);
  }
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

async function finishZip(job, rows, entries, signal) {
  const { files, names } = groupArchiveFiles(entries);
  const indexed = new Map(entries.map(entry => [entry.index, entry]));
  const skipped = entries.filter(entry => entry.failure).map(entry => entry.failure);
  if (job.blocked) {
    const reason = 'Não solicitado. A tentativa foi interrompida pela resposta da fonte.';
    for (const { item } of rows.slice(job.next)) skipped.push({ nome: item.name, pagina: item.page, motivo: reason });
  }
  if (!files.length) {
    packStatus.textContent = job.blocked === 'danbooru_media_challenge'
      ? 'O servidor de mídias do Danbooru bloqueou o download dos originais.'
        + (job.driveOnly ? ' Nenhum arquivo foi enviado.' : ' Nenhum ZIP foi criado.')
      : 'Nenhum arquivo incluído. ' + (skipped[0]?.motivo || '');
  } else if (!job.driveOnly) {
    const manifest = new Blob([JSON.stringify({
      colecao: job.label, pagina: job.url, arquivos: files.map(entry => entry.metadata), ignorados: skipped,
    }, null, 2)]);
    const crc = await blobCrc(manifest, signal);
    signal.throwIfAborted();
    const url = URL.createObjectURL(storedZip([...files, { name: 'origens.json', blob: manifest, crc }], job.createdAt));
    const link = job.missingOnly ? downloadMissing : download;
    clearArchive(link);
    archives.set(link, { url, jobId: job.id, label: job.label, fileCount: files.length,
      rows: files.flatMap(entry => entry.indices.map(index => rows[index])) });
    link.href = url;
    link.download = 'iris-' + safeName(job.label).slice(0, 80) + (job.missingOnly ? '-faltantes' : '') + '.zip';
    link.hidden = false;
    link.focus();
    packStatus.textContent = 'ZIP pronto com ' + count(files.length, 'arquivo', 'arquivos') + '.'
      + (job.sourceFailures ? ' Alguns favoritos ficaram apenas na Íris.' : '')
      + (skipped.length ? ' ' + count(skipped.length, 'arquivo faltante', 'arquivos faltantes') + '.' : '');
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
  const target = fromFollowing ? followingExportStatus : packStatus;
  if (state === 'working') {
    if (resuming) resumeLive.textContent = message;
    else if (driveRun?.stalled) resumeLive.textContent = '';
    if (driveRun) {
      if (driveRun.stalled) clearDiagnosis();
      Object.assign(driveRun, { lastProgress: Date.now(), step: message, stalled: false });
      watchDriveProgress();
      updateRecoveryControls();
    }
  }
  target.dataset.state = state;
  target.textContent = message;
}

async function loadNews(items, signal) {
  const rows = [];
  const artworks = new Map();
  const deniedArtworks = new Set();
  let issue = '';
  for (const [index, item] of items.entries()) {
    if (deniedArtworks.has(item.page)) continue;
    reportUpload('Conferindo novidade ' + (index + 1) + ' de ' + items.length + '…', 'working', true);
    try {
      const pixiv = item.platform === 'pixiv';
      const page = artworks.get(item.page) ?? await readScanPage(item.page, null, signal);
      if (pixiv) artworks.set(item.page, page);
      const candidate = page.items.find(found => (pixiv ? found.platform === 'pixiv' : found.postId === item.postId) &&
        found.historyKey === item.historyKey);
      if (candidate?.token) rows.push({ item: candidate });
      else issue ||= 'O original saiu da seleção ou não está disponível nesta conta.';
    } catch (error) {
      signal.throwIfAborted();
      issue ||= error.message;
      if (error.code === 'pixiv_access_refused') deniedArtworks.add(item.page);
      else if ([401, 403, 429, 503].includes(error.status)) break;
    }
  }
  return { rows, unavailable: items.length - rows.length, issue };
}

async function exportFollowing(items) {
  let confirmed = 0;
  let unavailable = 0;
  for (let index = 0; index < items.length; index += maxZipItems) {
    const outcome = await prepareZip([], { news: items.slice(index, index + maxZipItems) });
    if (!outcome || outcome.summary.failed || outcome.summary.pending || outcome.summary.orderPending) return;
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
  if (active || (uploading && backgroundArchive.busy()) || (!resumeId && !news && (!rights.checked || !rows.length))) return;
  if (!resumeId && savedZip && (!savedZip.done || savedZip.drivePending)) {
    const message = 'Retome ou descarte o lote guardado antes de começar outro.';
    showSavedZip(savedZip, message);
    if (uploading) reportUpload(message, 'error', fromFollowing);
    if (!fromFollowing) resumeZip.focus();
    return;
  }
  if (!resumeId && !fromFollowing && !missingOnly && rows !== batch) {
    resetBatch();
    batch = rows;
  }
  clearDiagnosis();
  resuming = Boolean(resumeId);
  resumeLive.textContent = resuming ? 'Abrindo o ponto salvo…' : '';
  const controller = new AbortController();
  const { signal } = controller;
  active = controller;
  if (uploading) driveRun = { controller, id: resumeId };
  phase = fromFollowing ? 'following-drive' : uploading ? 'drive' : 'pack';
  progress.setAttribute('aria-label', uploading ? 'Preparação do envio ao Drive' : 'Preparação do ZIP');
  progress.hidden = fromFollowing;
  progress.value = 0;
  progress.max = Math.max(1, rows.length);
  if (uploading) reportUpload('Abrindo o lote para envio ao Drive…', 'working', fromFollowing);
  else {
    delete packStatus.dataset.state;
    packStatus.textContent = 'Abrindo a preparação do ZIP…';
  }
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
          await restoreZipJob(job, signal);
          rows = job.indices.map(index => batch[index]);
        }
      } else {
        let unavailable;
        if (news) {
          const found = await loadNews(news, signal);
          rows = found.rows;
          unavailable = found.unavailable;
          if (!rows.length) throw new Error(found.issue || 'Nenhuma novidade pôde ser preparada.');
        }
        job = makeZipJob(rows, { missingOnly, driveOnly, fromFollowing, unavailable });
        await startZipJob(job);
      }
      showSavedZip(job);
      if (driveRun) {
        driveRun.id = job.id;
        watchDriveProgress();
      }
      progress.max = rows.length;
      progress.value = job.next;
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
          if (uploading) reportUpload(preparing, 'working', fromFollowing);
          else {
            packStatus.textContent = preparing;
            if (resuming) resumeLive.textContent = preparing;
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
            const original = await fetchImage(item, limit, signal, true);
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
          progress.value = job.next;
          showSavedZip(job);
        }
        if (!job.driveOnly) packStatus.textContent = 'Finalizando o ZIP…';
        if (job.driveOnly && !job.done && !job.driveStageReady) {
          job = await saveZipStep(job, job.next, null, { driveStageReady: true });
        }
        // Reload only the durable Blob handles. Retire a Drive part only after all its receipts exist.
        const { entries } = await loadZipJob(job.id, true);
        const result = fromFollowing ? groupArchiveFiles(entries) : await finishZip(job, rows, entries, signal);
        if (!job.driveOnly) {
          if (!job.done) job = await saveZipStep(job, job.next, null, { done: true });
          showSavedZip(job);
          return;
        }
        const unavailable = entries.filter(entry => entry.failure && entry.failure.codigo !== 'drive_name_conflict').length
          + (job.unavailable ?? 0);
        const summary = result.files.length ? await sendArchive(job, result.files, signal, Boolean(resumeId))
          : { confirmed: 0, prior: 0, failed: 0, pending: 0, conflicts: [] };
        if (summary.failed || summary.pending || summary.orderPending) {
          const issue = summary.issue ?? 'Há arquivos aguardando confirmação do Drive.';
          job = await noteDriveStageFailure(job, issue);
          showSavedZip(job, (summary.orderPending ? '' : 'Envio pausado. ') + issue);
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
          if (!fromFollowing) directDriveId = job.id;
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
    if (uploading) reportUpload(resumeStatus.textContent, signal.aborted ? 'paused' : 'error', fromFollowing);
    else packStatus.textContent = resumeStatus.textContent;
  } finally {
    const restart = driveRun?.restart && driveRun.id === savedZip?.id;
    clearTimeout(driveRun?.timer);
    driveRun = undefined;
    active = null;
    phase = '';
    progress.hidden = true;
    resuming = false;
    resumeLive.textContent = '';
    renderBatch();
    updateControls();
    if (restart) void prepareZip([], { resumeId: savedZip.id, repair: true });
    else {
      if (uploading && pendingDriveRecovery(savedZip)) void diagnoseSavedZip();
      if (signal.aborted && savedZip && !fromFollowing) resumeZip.focus();
    }
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (!active) scan(field.value.trim(), null);
});
for (const filter of [hideAdult, hideAi, includeDeleted]) filter.addEventListener('change', () => {
  if (filter !== includeDeleted) following.refreshView();
  if (!active && sourceUrl) {
    showCollection({ label: '', items: [], next: null });
    void scan(sourceUrl, null);
  }
});
next.addEventListener('click', () => {
  if (!active && collection?.next) scan(sourceUrl, collection.next);
});
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting) && moreDanbooru() && autoPage && !active &&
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
  else if (selected.size === maxZipItems) status.textContent = 'Limite de 500 imagens por ZIP atingido.';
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
  for (const [token, control] of controls) {
    control.checked = selected.size < maxZipItems && wanted(token);
    if (control.checked) selected.add(token);
  }
  rights.checked = false;
  resetBatch();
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
pack.addEventListener('click', () => {
  if (!active) void prepareZip(eligible().filter(item => selected.has(item.token)).map(item => ({ item })));
});
retryAll.addEventListener('click', () => void prepareZip(batch));
retryMissing.addEventListener('click', () => void prepareZip(missingRows(), { missingOnly: true }));
function clearDiagnosis() {
  diagnosisRequest?.abort();
  diagnosisRequest = undefined;
  diagnosis.hidden = true;
}

async function diagnoseSavedZip() {
  if (!savedZip) return;
  const id = savedZip.id;
  clearDiagnosis();
  const request = new AbortController();
  diagnosisRequest = request;
  const current = () => diagnosisRequest === request && savedZip?.id === id;
  updateRecoveryControls();
  diagnosis.hidden = false;
  diagnosis.textContent = 'Verificando o lote guardado…';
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
    diagnosis.textContent = [
      count(files.length, 'original guardado', 'originais guardados') + ' (' + formatSize(bytes / 1_000_000) + ').',
      job.driveOnly ? count(confirmed, 'arquivo confirmado', 'arquivos confirmados') + ' nos recibos locais.' : '',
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
    if (current()) diagnosis.textContent = error.message || 'Não foi possível verificar o lote guardado.';
  } finally {
    if (diagnosisRequest === request) {
      diagnosisRequest = undefined;
      updateRecoveryControls();
    }
  }
}

diagnose.addEventListener('click', () => {
  if (!active || driveRun?.stalled) void diagnoseSavedZip();
});
resumeZip.addEventListener('click', () => {
  if (!savedZip || resumeZip.disabled) return;
  if (driveRun?.stalled) {
    driveRun.restart = true;
    resumeLive.textContent = 'Encerrando a tentativa atual para conferir o ponto salvo…';
    updateRecoveryControls();
    driveRun.controller.abort();
    return;
  }
  if (savedZip.fromFollowing) {
    find('following').open = true;
    find('following-export').focus();
  }
  void prepareZip([], { resumeId: savedZip.id, repair: savedZip.driveOnly });
});
async function sendArchive(job, files, signal, reconcile = false) {
  const fromFollowing = job.fromFollowing === true;
  reportUpload('Localizando as pastas dos artistas no Meu Drive…', 'working', fromFollowing);
  const confirmedKeys = new Set();
  progress.hidden = fromFollowing;
  progress.value = job.driveSaved ?? 0;
  progress.max = Math.max(1, files.length + (job.driveSaved ?? 0));
  progress.setAttribute('aria-label', 'Arquivos salvos no Drive');
  let summary;
  try {
    summary = await saveIrisArchive(job, files, { signal, reconcile,
      onAccount: job.driveOnly ? account => pinDriveStage(job, account) : undefined,
      onRetry: message => reportUpload(message, 'working', fromFollowing),
      progress: (index, total, path, saved) => {
        progress.value = saved + (job.driveSaved ?? 0);
        reportUpload('Arquivos salvos no Drive: ' + progress.value + ' · Enviando arquivo ' + index + ' de ' + total +
          ' desta parte · ' + path, 'working', fromFollowing);
      },
      onConfirmed: entry => {
        progress.value++;
        for (const index of entry.indices) confirmedKeys.add(job.rows[job.indices[index]].item.historyKey);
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
    + (summary.orderPending ? ' ' + summary.issue : '')
    + (summary.pending ? ' ' + count(summary.pending, 'arquivo pendente nesta parte', 'arquivos pendentes nesta parte') + '.' : '');
  const state = summary.failed || summary.pending || summary.orderPending || summary.conflicts.length ? (summary.confirmed || summary.prior ? 'partial' : 'error') : 'success';
  reportUpload(message, state, fromFollowing);
  return summary;
}

async function saveSelectedToDrive() {
  if (active || backgroundArchive.busy() || !rights.checked) return;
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
    active = null;
    phase = '';
    progress.hidden = true;
    updateControls();
  }
}
discardZip.addEventListener('click', async () => {
  if (active || !savedZip || !window.confirm('Descartar o lote guardado neste navegador?')) return;
  const id = savedZip.id;
  try {
    await withZipLock(() => discardZipJob(id));
    resetBatch();
    showSavedZip(await readZipJob());
  } catch (error) { showSavedZip(savedZip, error.message); }
});
void readZipJob().then(job => {
  if (active) return;
  showSavedZip(job, job?.driveIssue ? 'Envio pausado. ' + job.driveIssue : '');
  if (pendingDriveRecovery(job)) void diagnoseSavedZip();
}).catch(() => {});
for (const button of [cancel, pageCancel, packCancel, pauseResume]) button.addEventListener('click', () => active?.abort());
document.addEventListener('visibilitychange', watchDriveProgress);
window.addEventListener('pagehide', () => {
  if (driveRun) driveRun.restart = false;
  active?.abort();
  resetBatch();
});
updateControls();
