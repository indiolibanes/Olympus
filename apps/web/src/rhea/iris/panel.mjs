import { mountDriveAction } from './DriveAction.tsx';
import { saveIrisArchive } from '../activity/iris-drive.mjs';
import { recordActivity } from '../activity/journal.mjs';
import { host } from '../host.mjs';
import { maxBundleBytes, maxFileBytes, maxZipItems, readBytes } from './limits.mjs';
import { archiveFolders, safeName, zipEntryName } from './archive.mjs';
import { preferredMedia } from './pixiv-media.mjs';
import { blobCrc, storedZip } from './zip-blob.mjs';
import { completeFollowingUpload, discardZipJob, loadZipJob, readZipJob, saveZipStep, startZipJob, withZipLock } from './zip-checkpoint.mjs';
import { mergeHistory, readHistory, recordHistory } from './history.mjs';
import { mountFollowing } from './following.mjs';
import { mergeContent } from './content.mjs';
import { galleryTitle, imageNameStem, needsImageName } from './naming.mjs';
import { maxHints, parseHints } from './shaft-match.mjs';
import { canonical, expandedHint, irisApi, knownNames, otherNamesFor, pause, recognition, resolveHints } from './engine.mjs';
import { sourceStem } from './learning-core.mjs';
import { forgetModel, loadModel, saveModel } from './model-store.mjs';
import { shaftHints, shaftSuggestions } from './shaft-index.mjs';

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
const model = find('model');
const tags = find('tags');
const hintsField = find('hints');
const hintsState = find('hints-status');
const hintsSuggest = find('hints-suggest');
const analyze = find('analyze');
const analyzeStatus = find('analyze-status');
const modelStatus = find('model-status');
const modelForget = find('model-forget');
const nameFields = new Map();
const previews = new Map();
const candidates = new Map();
let phase = '';
let storedModel = null;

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
const following = mountFollowing({
  storage: host.storage, api: irisApi, pause, readHistory,
  getFilters: () => ({ hideAdult: hideAdult.checked, hideAi: hideAi.checked }),
  isBusy: () => Boolean(active),
  exportBatch: {
    state: () => ({ running: phase === 'following-drive', resumable: Boolean(savedZip?.fromFollowing && savedZip.drivePending) }),
    start: exportFollowing,
    resume: () => prepareZip([], { resumeId: savedZip?.id }),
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
  directDriveId = null;
  clearArchive(download);
  clearArchive(downloadMissing);
  packStatus.textContent = '';
  delete packStatus.dataset.state;
  renderBatch();
}

// Only images with no name of their own (opaque file names, no title) go through recognition.
const analyzable = item => nameFields.has(item.token) && !nameFields.get(item.token).descriptive && !galleryTitle(item);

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
    disabled: Boolean(active) || !rights.checked || (!count && !readyForDrive()),
    saving: phase === 'drive',
    onSave: () => void saveSelectedToDrive(),
  });
  analyze.disabled = Boolean(active) || !eligible().some(item => selected.has(item.token) && analyzable(item));
}

function updateControls() {
  const busy = Boolean(active);
  field.disabled = scanButton.disabled = next.disabled = rights.disabled = favoriteSource.disabled = hideAdult.disabled = hideAi.disabled = includeDeleted.disabled = busy;
  model.disabled = tags.disabled = hintsField.disabled = modelForget.disabled = busy;
  cancel.hidden = !busy || phase !== 'scan';
  pageCancel.hidden = cancel.hidden || !collection?.next;
  packCancel.hidden = !busy || phase === 'scan' || phase === 'following-drive';
  packCancel.textContent = { analyze: 'Cancelar análise', file: 'Cancelar download', drive: 'Pausar envio ao Drive' }[phase] ?? 'Pausar ZIP';
  for (const [token, row] of nameFields) {
    row.input.disabled = busy;
    row.apply.disabled = busy || !candidates.has(token);
  }
  for (const control of controls.values()) control.disabled = busy;
  retryAll.disabled = retryMissing.disabled = busy || !rights.checked;
  preferPixiv.disabled = busy;
  for (const button of pixivCurationList.querySelectorAll('button')) button.disabled = busy ||
    (button.dataset.openWork && !openedPixiv.has(button.dataset.openWork));
  resumeZip.disabled = discardZip.disabled = busy;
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
      nameFields.delete(item.token);
      candidates.delete(item.token);
      const preview = previews.get(item.token);
      if (preview?.src.startsWith('blob:')) URL.revokeObjectURL(preview.src);
      previews.delete(item.token);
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
    nameFields.clear();
    candidates.clear();
    cards.clear();
    historyBadges.clear();
    for (const image of previews.values()) if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
    previews.clear();
    analyzeStatus.textContent = '';
    grid.replaceChildren();
    favoriteSource.checked = false;
    rights.checked = false;
  }
  find('favorite-source-label').hidden = !value.canFavoriteAtSource;
  find('prefer-pixiv-label').hidden = collection.platform !== 'danbooru';
  for (const item of incoming) {
    const card = document.createElement('li');
    const title = item.title || item.name;
    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    if (item.preview) image.src = item.preview;
    else image.hidden = true;
    if (item.token) previews.set(item.token, image);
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
    if (item.token) addNameReview(card, item);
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
      const changed = galleryKey(sourceUrl) !== galleryKey(url);
      showCollection(value, Boolean(before));
      sourceUrl = url;
      if (changed && !before) loadHints();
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

const ownName = (item, row) => galleryTitle(item) || (row.descriptive ? sourceStem(item.name) : '');

function addNameReview(card, item) {
  const row = { accepted: null, edited: false, descriptive: !needsImageName(item.name) };
  const field = document.createElement('label');
  field.className = 'iris-name-review';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 100;
  input.placeholder = ownName(item, row) || 'Nome original';
  input.setAttribute('aria-label', 'Nome no ZIP para ' + item.name);
  const note = document.createElement('p');
  note.className = 'meta';
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'editorial-action';
  apply.textContent = 'Usar sugestão';
  apply.hidden = true;
  const caption = document.createElement('span');
  caption.textContent = 'Nome do arquivo no ZIP';
  field.append(caption, input);
  card.append(field, note, apply);
  Object.assign(row, { input, note, apply });
  nameFields.set(item.token, row);

  input.addEventListener('input', () => {
    row.accepted = null;
    row.edited = true;
    resetBatch();
  });
  apply.addEventListener('click', () => {
    const suggestion = candidates.get(item.token);
    if (!suggestion) return;
    row.accepted = suggestion;
    row.edited = false;
    input.value = suggestion.name;
    resetBatch();
  });

  const title = galleryTitle(item);
  if (title && !row.descriptive) showSuggestion(item.token, { name: title, kind: 'metadados da fonte' });
  else if (title || row.descriptive) {
    note.dataset.state = 'none';
    note.textContent = title ? 'Título na fonte: ' + title + '.' : 'Arquivo original: ' + item.name + '.';
  }
  // What the owner taught about this name: the artist's "baal" is their Raiden Shogun.
  const source = ownName(item, row);
  if (source) void canonical(source).then(learned => {
    if (!learned || !nameFields.has(item.token) || row.edited) return;
    showSuggestion(item.token, { name: learned, kind: 'aprendido com você (a fonte diz "' + source + '")' });
    row.apply.hidden = true;
  }).catch(() => {});
}

function showSuggestion(token, suggestion, message) {
  const { note, apply } = nameFields.get(token);
  if (suggestion) candidates.set(token, suggestion);
  else candidates.delete(token);
  const likeness = suggestion?.score ? ' · ' + Math.round(suggestion.score * 100) + '% de semelhança' : '';
  note.textContent = !suggestion ? message : suggestion.tentative
    ? 'Provável: ' + suggestion.name + likeness + '. Confira a imagem e toque em Usar se estiver certo.'
    : suggestion.name + ' · ' + suggestion.kind + likeness;
  note.dataset.state = !suggestion ? 'none' : suggestion.tentative ? 'tentative' : 'found';
  apply.hidden = !suggestion;
}

const modelFiles = () => model.files.length && tags.files.length
  ? { model: model.files[0], tags: tags.files[0] } : storedModel;

function showPreview(token, blob) {
  const image = previews.get(token);
  if (!image || !blob) return;
  if (image.src.startsWith('blob:')) URL.revokeObjectURL(image.src);
  image.src = URL.createObjectURL(blob);
  image.hidden = false;
}

const count = (value, one, many) => value.toLocaleString('pt-BR') + ' ' + (value === 1 ? one : many);

// What each typed name finds in the Shaft, shown while typing so a misspelt name is caught before the analysis.
// The local count comes first; the other names, asked online, refine it a moment later.
// Typed names are kept per gallery, so returning to a portfolio brings its characters back.
const hintsKey = () => host.storage + '-iris-hints' + (sourceUrl ? ':' + galleryKey(sourceUrl) : '');
const galleryKey = url => { try { const page = new URL(url); return page.hostname.replace(/^www\./, '') + page.pathname.replace(/\/$/, ''); } catch { return url; } };
let hintsTimer = 0;

function hintLine({ hint, name, kind, count: found }, expanded) {
  const line = document.createElement('li');
  line.dataset.state = found ? 'found' : 'none';
  const known = expanded?.online?.[0];
  const what = kind === 'work' ? 'obra' : 'personagem';
  if (found) {
    line.textContent = hint + ': ' + count(found, 'ilustração', 'ilustrações') + ' na Shaft' +
      (name.toLowerCase() !== hint.toLowerCase() ? ' (' + name + ')' : '') + (kind === 'work' ? ' · obra: a Íris procura a personagem dentro dela' : '') + '.';
  } else if (expanded?.lookup === 'pending') {
    line.textContent = hint + ': nada na Shaft com esse nome; procurando outros nomes (Danbooru, MyAnimeList)…';
  } else if (known) {
    const where = known.source === 'myanimelist' ? 'MyAnimeList' : 'Danbooru';
    line.textContent = hint + ': ' + what + ' conhecida no ' + where + ' (' + known.name + (known.work ? ', ' + known.work : '') +
      '), mas nenhuma ilustração dela está na Shaft. Sem referência, a Íris não tem com o que comparar.';
  } else if (expanded?.lookup === 'done') {
    line.dataset.state = 'oc';
    line.textContent = hint + ': não está na Shaft, no Danbooru nem no MyAnimeList. Pode ser um OC (personagem original) do artista ou um nome escrito de outra forma.';
  } else {
    line.textContent = hint + ': nada na Shaft com esse nome, e a busca por outros nomes falhou agora' +
      (expanded?.error ? ' (' + expanded.error.replace(/\.$/, '') + ')' : '') + '. Confira a grafia ou tente de novo.';
  }
  return line;
}

async function showHints() {
  const text = hintsField.value;
  try { localStorage.setItem(hintsKey(), text); } catch { /* The field still works without storage. */ }
  showGalleryHints();
  const hints = parseHints(text);
  const render = async expanded => {
    const { indexed, groups } = await shaftHints(expanded).catch(() => ({ indexed: 0, groups: [] }));
    if (hintsField.value !== text) return;
    hintsState.replaceChildren();
    if (!indexed) {
      hintsState.textContent = 'A Shaft ainda não foi lida: os nomes passam a valer quando a leitura terminar.';
      return;
    }
    const list = document.createElement('ul');
    groups.forEach((group, index) => list.append(hintLine(group, expanded[index])));
    hintsState.append(list);
    if (text.split(/[,;\n]+/).filter(part => part.trim()).length > maxHints) {
      hintsState.append(document.createTextNode('A Íris usa os ' + maxHints + ' primeiros nomes.'));
    }
  };
  if (!hints.length) { hintsState.replaceChildren(); return; }
  await render(hints.map(hint => expandedHint(hint, knownNames(hint))));
  if (hints.some(hint => !knownNames(hint))) await render(await resolveHints(hints));
}

// Names the gallery itself suggests (configured for a known portfolio), as chips that add the name when tapped.
const hintsGallery = find('hints-gallery');
function showGalleryHints() {
  const typed = new Set(parseHints(hintsField.value).map(hint => hint.toLowerCase()));
  const offered = (collection?.hints ?? []).filter(hint => !typed.has(hint.toLowerCase()));
  hintsGallery.replaceChildren(...offered.map(hint => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'iris-chip';
    button.dataset.name = hint;
    button.textContent = hint;
    return button;
  }));
  hintsGallery.hidden = !offered.length;
  hintsGallery.previousElementSibling.hidden = !offered.length;
}
hintsGallery.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const text = hintsField.value.replace(/[,;\s]*$/, '');
  hintsField.value = (text ? text + ', ' : '') + button.dataset.name + ', ';
  showHints();
});

function loadHints() {
  try { hintsField.value = localStorage.getItem(hintsKey()) ?? ''; } catch { /* Nothing saved. */ }
  showHints();
}
try { hintsField.value = localStorage.getItem(hintsKey()) ?? ''; } catch { /* Nothing saved. */ }
hintsField.addEventListener('input', () => {
  clearTimeout(hintsTimer);
  hintsTimer = setTimeout(showHints, 350);
  clearTimeout(suggestTimer);
  suggestTimer = setTimeout(showSuggestions, 120);
});

// Suggestions for the name under the cursor: tapping one completes it and starts the next name.
let suggestTimer = 0;
function currentTerm() {
  const text = hintsField.value;
  const caret = hintsField.selectionStart ?? text.length;
  const start = Math.max(...[',', ';', '\n'].map(separator => text.lastIndexOf(separator, caret - 1))) + 1;
  const after = text.slice(caret).search(/[,;\n]/);
  const end = after < 0 ? text.length : caret + after;
  return { start, end, term: text.slice(start, end).trim() };
}

function chip({ name, count: images }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'iris-chip';
  button.dataset.name = name;
  button.textContent = name;
  const total = document.createElement('span');
  total.textContent = images.toLocaleString('pt-BR');
  total.setAttribute('aria-label', count(images, 'ilustração', 'ilustrações'));
  button.append(total);
  return button;
}

// Shaft names first, at once. From three letters, the names known online ("mar" → "Marcille Donato") are added a
// moment later when the Shaft has images under any of their other names, such as the Japanese Pixiv tag.
async function showSuggestions() {
  const { term } = currentTerm();
  const others = parseHints(hintsField.value).filter(hint => hint.toLowerCase() !== term.toLowerCase());
  const found = term.length >= 2 ? await shaftSuggestions(term, others).catch(() => []) : [];
  if (currentTerm().term !== term) return;
  hintsSuggest.replaceChildren(...found.map(chip));
  hintsSuggest.hidden = !found.length;
  if (term.length < 3 || found.length >= 6) return;
  await new Promise(resolve => setTimeout(resolve, 400));
  if (currentTerm().term !== term) return;
  const matches = await otherNamesFor(term).catch(() => []);
  const shown = new Set([...found.map(item => item.name.toLowerCase()), ...others.map(hint => hint.toLowerCase())]);
  const fresh = matches.filter(match => !shown.has(match.name.toLowerCase()));
  if (!fresh.length) return;
  const { groups } = await shaftHints(fresh.map(match => ({ hint: match.name, aliases: match.aliases, kind: match.kind })))
    .catch(() => ({ groups: [] }));
  if (currentTerm().term !== term) return;
  const online = groups.filter(group => group.count).map(group => ({ name: group.hint, count: group.count }));
  if (!online.length) return;
  hintsSuggest.append(...online.slice(0, 6 - found.length).map(chip));
  hintsSuggest.hidden = false;
}

function chooseSuggestion(name) {
  const { start, end } = currentTerm();
  const text = hintsField.value;
  const before = text.slice(0, start).replace(/\s*$/, start ? ' ' : '');
  const rest = text.slice(end).replace(/^[,;\s]*/, '');
  hintsField.value = before + name + ', ' + rest;
  const caret = (before + name + ', ').length;
  hintsField.focus();
  hintsField.setSelectionRange(caret, caret);
  hintsSuggest.hidden = true;
  hintsSuggest.replaceChildren();
  showHints();
}

// pointerdown keeps the focus in the field, so the keyboard stays open on the phone.
hintsSuggest.addEventListener('pointerdown', event => { if (event.target.closest('button')) event.preventDefault(); });
hintsSuggest.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button) chooseSuggestion(button.dataset.name);
});
hintsField.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !hintsSuggest.hidden) { hintsSuggest.hidden = true; event.preventDefault(); }
  if (event.key === 'ArrowDown' && !hintsSuggest.hidden) { hintsSuggest.querySelector('button')?.focus(); event.preventDefault(); }
});
hintsSuggest.addEventListener('keydown', event => {
  const buttons = [...hintsSuggest.querySelectorAll('button')];
  const at = buttons.indexOf(document.activeElement);
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') buttons[(at + 1) % buttons.length]?.focus();
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') (at > 0 ? buttons[at - 1] : hintsField).focus();
  else if (event.key === 'Escape') { hintsSuggest.hidden = true; hintsField.focus(); }
  else return;
  event.preventDefault();
});
showHints();

const when = time => new Date(time).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

// One session per operation, created only when an image actually needs recognition.
function taggerSession(signal) {
  let pending;
  let failure = '';
  return {
    get failure() { return failure; },
    load() {
      const files = modelFiles();
      if (!files) return null;
      pending ??= import('../image-catalog-tagger.mjs')
        .then(module => { signal.throwIfAborted(); return module.createTagger(files.model, files.tags); })
        .catch(error => { failure = error.message || 'Falha ao abrir o modelo.'; return null; });
      return pending;
    },
    async release() { await (await pending)?.release().catch(() => {}); },
  };
}

function showModel() {
  modelStatus.textContent = storedModel
    ? 'Modelo salvo neste dispositivo: ' + storedModel.model.name + '. A identificação é automática.'
    : 'Escolha os dois arquivos uma vez; a Íris os guarda neste dispositivo.';
  modelForget.hidden = !storedModel;
  updateSelection();
}

async function rememberModel() {
  if (!model.files.length || !tags.files.length) return;
  const files = { model: model.files[0], tags: tags.files[0] };
  try {
    await saveModel(files);
    storedModel = files;
    showModel();
  } catch {
    modelStatus.textContent = 'O navegador não guardou o modelo. Ele vale só enquanto esta página estiver aberta.';
  }
}

async function analyzeNames() {
  const controller = new AbortController();
  const { signal } = controller;
  const items = eligible().filter(item => selected.has(item.token) && analyzable(item));
  if (!items.length) return;
  const tagger = taggerSession(signal);
  const engine = recognition({ signal, hints: parseHints(hintsField.value), loadTagger: tagger.load,
    onThumbnail: (item, thumb) => showPreview(item.token, thumb) });
  let found = 0;
  let likely = 0;
  let failed = 0;
  active = controller;
  phase = 'analyze';
  progress.hidden = false;
  progress.value = 0;
  progress.max = items.length;
  progress.setAttribute('aria-label', 'Análise de imagens');
  updateControls();
  try {
    analyzeStatus.textContent = 'Preparando a análise neste dispositivo…';
    for (const [index, item] of items.entries()) {
      signal.throwIfAborted();
      analyzeStatus.textContent = 'Analisando ' + (index + 1) + ' de ' + items.length + '…';
      try {
        const { blob } = await fetchImage(item, maxFileBytes, signal);
        const suggestion = await engine.name(item, blob);
        if (tagger.failure) throw new Error(tagger.failure);
        signal.throwIfAborted();
        showSuggestion(item.token, suggestion, engine.reasons.get(item.token) || 'Nenhuma identificação clara.');
        if (suggestion?.tentative) likely++;
        else if (suggestion) found++;
      } catch (error) {
        signal.throwIfAborted();
        failed++;
        showSuggestion(item.token, null, 'Não foi possível analisar esta imagem.');
        if (tagger.failure || [401, 403, 429].includes(error.status)) throw error;
      } finally {
        progress.value = index + 1;
      }
    }
    analyzeStatus.textContent = analysisSummary(items.length, found, failed, likely);
  } catch (error) {
    analyzeStatus.textContent = signal.aborted ? 'Análise cancelada.' : error.message;
  } finally {
    await tagger.release();
    active = null;
    phase = '';
    progress.hidden = true;
    updateControls();
    if (signal.aborted) analyze.focus();
  }
}

// One sentence with the outcome, then what to do about it.
function analysisSummary(total, found, failed, likely = 0) {
  const missing = total - found - failed - likely;
  const toCheck = likely ? ' ' + count(likely, 'tem um nome provável', 'têm um nome provável') +
    ' para você conferir na lista (toque em Usar); sem confirmação, o arquivo mantém o nome original.' : '';
  const hinted = parseHints(hintsField.value).length;
  const advice = hinted
    ? ' Para as que ficaram sem nome, confira a grafia dos nomes digitados ou acrescente outros.'
    : ' Digite acima os nomes das personagens desta galeria para a Íris procurar na Shaft.';
  const unread = failed ? ' ' + count(failed, 'imagem não pôde ser lida', 'imagens não puderam ser lidas') + '.' : '';
  if (!found) return (total === 1 ? 'A imagem analisada não foi reconhecida com segurança.' : 'Nenhuma das ' + total + ' imagens analisadas foi reconhecida com segurança.') +
    unread + toCheck + (missing ? advice : '');
  if (found === total) return total === 1 ? 'A imagem foi reconhecida.' : 'Todas as ' + total + ' imagens foram reconhecidas.';
  return count(found, 'imagem reconhecida', 'imagens reconhecidas') + ' de ' + total + '.' +
    (missing ? ' ' + count(missing, 'ficou', 'ficaram') + ' sem nome.' : '') + unread + toCheck + (missing ? advice : '');
}

// Typed names win. Then what the owner taught (this very image, or the artist's name for it). An emptied field keeps
// the original name; everything else is named automatically.
async function chosenName(item, blob, engine, signal) {
  const row = nameFields.get(item.token);
  if (!row) return { custom: '', suggestion: null };
  const typed = imageNameStem(row.input.value);
  if (row.edited || typed) return { custom: typed, suggestion: typed ? row.accepted : null };
  let suggestion = await engine.taught(blob).catch(() => null);
  const source = ownName(item, row);
  if (!suggestion && source) {
    const learned = await engine.canonical(source).catch(() => null);
    if (learned) suggestion = { name: learned, kind: 'aprendido com você (a fonte diz "' + source + '")' };
  }
  if (!suggestion && row.descriptive) return { custom: '', suggestion: null };
  suggestion ??= candidates.get(item.token);
  if (!suggestion) {
    try {
      suggestion = await engine.name(item, blob);
    } catch {
      signal.throwIfAborted();
    }
    showSuggestion(item.token, suggestion, engine.reasons.get(item.token) || 'Nenhuma identificação clara.');
  }
  // A tentative name waits for the owner: it is shown in the list, but the file keeps its original name.
  if (!suggestion || suggestion.tentative) return { custom: '', suggestion: null };
  row.accepted = suggestion;
  row.input.value = suggestion.name;
  row.apply.hidden = true;
  return { custom: imageNameStem(suggestion.name), suggestion };
}

// Server and network failures are often momentary: try again twice, a little later each time.
async function fetchImage(item, limit, signal, resume = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await api({ mode: 'file', token: item.token, ...(resume ? { resume: true } : {}) }, signal);
      const mime = response.headers.get('Content-Type').split(';')[0].trim().toLowerCase();
      return { mime, blob: await readBytes(response, limit, signal) };
    } catch (error) {
      signal.throwIfAborted();
      const passing = error.status === undefined || error.status >= 500 || error.status === 408;
      if (attempt >= 2 || !passing || error instanceof RangeError) throw error;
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
const downloadReason = error => error instanceof RangeError ? 'Limite de tamanho atingido.'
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
    const label = item.title ? item.title + ' (' + item.name + ')' : item.name;
    const note = document.createElement('p');
    note.className = 'meta';
    const prepared = available.has(row) ? 'Incluído em um ZIP disponível' : 'Incluído em um ZIP anterior';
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
    button.setAttribute('aria-label', button.textContent + ' · ' + item.name);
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
  batchStatus.textContent = 'Preparando ' + row.item.name + '…';
  try {
    const original = await fetchImage(row.item, maxFileBytes, signal, true);
    const media = preferPixiv.checked ? await preferredMedia(row.item, original, {
      resolve: pixivResolution(signal), download: fetchImage, limit: maxFileBytes, signal,
    }) : { ...original, item: row.item };
    const { blob, mime, item } = media;
    if (!blob.size) throw new Error('A fonte retornou um arquivo vazio.');
    signal.throwIfAborted();
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    const custom = imageNameStem(nameFields.get(row.item.token)?.input.value ?? '');
    link.download = zipEntryName('', batch.indexOf(row) + 1, item, custom, mime).split('/').pop();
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

function showSavedZip(job, message = '') {
  savedZip = job;
  resumePanel.hidden = !job && !message;
  discardZip.hidden = !job;
  discardZip.textContent = job?.driveOnly ? 'Descartar lote guardado' : 'Descartar ZIP guardado';
  resumeZip.hidden = !job || (job.fromFollowing && !job.drivePending);
  resumeZip.textContent = job?.fromFollowing ? 'Retomar envio das novidades' : job?.driveOnly ? 'Retomar envio ao Drive' : job?.done ? 'Abrir ZIP guardado' : 'Retomar ZIP';
  resumeStatus.textContent = message || (job
    ? (job.done && !job.driveOnly ? 'ZIP guardado neste navegador. ' : 'Lote guardado neste navegador. ') +
      job.next + ' de ' + (job.total ?? job.indices.length) + ' arquivos verificados.'
    : '');
  following.syncControls();
}

function makeZipJob(rows, { missingOnly, driveOnly, fromFollowing, unavailable = 0 }) {
  return {
    id: crypto.randomUUID(), createdAt: Date.now(), next: 0, missingOnly, driveOnly,
    url: fromFollowing ? rows[0].item.page : sourceUrl,
    label: fromFollowing ? 'Novas ilustrações' : collection.label,
    platform: fromFollowing ? 'danbooru' : collection.platform,
    ...(fromFollowing && { fromFollowing: true, drivePending: true, unavailable }),
    filters: { adult: hideAdult.checked, ai: hideAi.checked, deleted: includeDeleted.checked },
    hints: fromFollowing ? '' : hintsField.value, canFavorite: !fromFollowing && collection.canFavoriteAtSource,
    preferPixiv: preferPixiv.checked, favorite: !fromFollowing && favoriteSource.checked && collection.canFavoriteAtSource,
    rows: (fromFollowing ? rows : batch).map(row => {
      const naming = nameFields.get(row.item.token);
      return { item: row.item, started: row.started, entry: row.entry, reason: row.reason, pixiv: row.pixiv,
        pixivReason: row.pixivReason,
        name: naming && { text: naming.input.value, edited: naming.edited, accepted: naming.accepted } };
    }),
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
  batch = job.rows.map(({ name, ...row }) => {
    selected.add(row.item.token);
    controls.get(row.item.token).checked = true;
    const naming = nameFields.get(row.item.token);
    if (naming && name) {
      naming.input.value = name.text;
      naming.edited = name.edited;
      naming.accepted = name.accepted;
    }
    return row;
  });
  hintsField.value = job.hints;
  favoriteSource.checked = Boolean(job.favorite);
  preferPixiv.checked = job.preferPixiv !== false;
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
      const file = { ...entry, metadata: { ...metadata }, indices: [index] };
      files.push(file);
      names.set(index, name);
      if (key) byPixivPage.set(key, file);
    }
  }
  return { files, names };
}

async function finishZip(job, rows, entries, signal) {
  const { files, names } = groupArchiveFiles(entries);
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
    const unnamed = files.filter(entry => entry.unnamed).length;
    packStatus.textContent = 'ZIP pronto com ' + count(files.length, 'arquivo', 'arquivos') + '.'
      + (job.sourceFailures ? ' Alguns favoritos ficaram apenas na Íris.' : '')
      + (skipped.length ? ' ' + count(skipped.length, 'arquivo faltante', 'arquivos faltantes') + '.' : '')
      + (unnamed ? ' ' + unnamed + ' com o nome original'
        + (job.taggerFailure ? ' (o modelo não abriu: ' + job.taggerFailure + ').' : '.') : '');
  }
  for (const [index, row] of rows.entries()) {
    const entry = entries[index];
    if (entry?.blob) {
      row.entry = names.get(index);
      row.reason = '';
      row.pixiv = entry.pixiv;
      row.pixivReason = entry.pixivReason;
    } else {
      row.reason = entry?.failure?.motivo || 'Não solicitado após a interrupção da fonte.';
    }
    row.individualError = '';
  }
  await loadCuration(rows);
  return { files, skipped };
}

function reportUpload(message, state, fromFollowing = false) {
  const target = fromFollowing ? followingExportStatus : packStatus;
  target.dataset.state = state;
  target.textContent = message;
}

async function loadNews(items, signal) {
  const rows = [];
  let issue = '';
  for (const [index, item] of items.entries()) {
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

async function prepareZip(rows, { missingOnly = false, resumeId = null, driveOnly = false, news = null } = {}) {
  const fromFollowing = Boolean(news || (resumeId && savedZip?.fromFollowing));
  const uploading = Boolean(fromFollowing || driveOnly || (resumeId && savedZip?.driveOnly));
  driveOnly ||= fromFollowing;
  if (active || (!resumeId && !news && (!rights.checked || !rows.length))) return;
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
  const controller = new AbortController();
  const { signal } = controller;
  active = controller;
  phase = fromFollowing ? 'following-drive' : uploading ? 'drive' : 'pack';
  progress.setAttribute('aria-label', uploading ? 'Preparação do envio ao Drive' : 'Preparação do ZIP');
  progress.hidden = fromFollowing;
  progress.value = 0;
  progress.max = Math.max(1, rows.length);
  if (uploading) reportUpload('Preparando o envio ao Drive…', 'working', fromFollowing);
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
      progress.max = rows.length;
      progress.value = job.next;
      const folderFor = archiveFolders();
      const folders = rows.map(row => folderFor(row.item));
      const tagger = taggerSession(signal);
      const engine = recognition({ signal, hints: parseHints(job.hints), loadTagger: tagger.load });
      const resolvePixiv = pixivResolution(signal);
      let size = job.bytes ?? 0;
      let sourceFavorites = job.favorite && !job.sourceFavoritesPaused;
      let sourceFailures = job.sourceFailures ?? 0;
      let lastFavoriteAt = 0;
      try {
        for (let index = job.next; index < rows.length && !job.blocked; index++) {
          const { item } = rows[index];
          signal.throwIfAborted();
          const preparing = 'Preparando arquivo ' + (index + 1) + ' de ' + rows.length + '…';
          if (uploading) reportUpload(preparing, 'working', fromFollowing);
          else packStatus.textContent = preparing;
          let entry;
          let blocked;
          try {
            const remaining = maxBundleBytes - size;
            if (!remaining || item.size > remaining) throw new RangeError();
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
            const limit = Math.min(remaining, maxFileBytes);
            const original = await fetchImage(item, limit, signal, true);
            const media = job.preferPixiv === true ? await preferredMedia(item, original, {
              resolve: resolvePixiv, download: fetchImage, limit, signal,
            }) : { ...original, item };
            if (media.reason === 'busca_pixiv_em_pausa') resolvePixiv.pause();
            const { mime, blob, item: archived } = media;
            if (!blob.size) throw new Error('A fonte retornou um arquivo vazio.');
            const { custom, suggestion } = await chosenName(item, blob, engine, signal);
            const name = zipEntryName(archived.fromDanbooru ? folderFor(archived) : folders[index], index + 1, archived, custom, mime);
            const pixiv = pixivContext(media);
            const crc = await blobCrc(blob, signal);
            const metadata = { arquivo: name, nome_original: item.name, identificacao: custom ? {
              nome: custom, origem: suggestion?.kind || 'nome informado', pontuacao_modelo: suggestion?.score ?? null,
              vistas_concordantes: suggestion?.views ?? null,
            } : null, autoria: archived.credit || null, artistas: archived.artists ?? [], personagens: archived.characters ?? [],
            pagina: item.page, fonte: item.source, etiquetas: archived.tags ?? [],
            classificacao: archived.rating ?? null, adulto_ou_sensivel: archived.adult ?? null, ia: archived.ai ?? null,
            ...(item.sourceDeleted ? { excluida_na_origem: true } : {}),
            provedor_download: archived.platform ?? job.platform ?? null, largura: archived.width ?? null,
            altura: archived.height ?? null, bytes: blob.size,
            ...(pixiv ? { obra_pixiv: pixiv.work, arquivo_pixiv: archived.name,
              outras_origens: [archived.page], correspondencia_pixiv: media.proof ?? 'link_pixiv' } : {}),
            ...(media.reason ? { tentativa_pixiv: media.reason } : {}) };
            entry = { index, name, blob, mime, crc, metadata, pixiv, pixivReason: media.reason,
              ...(pixiv && item.platform === 'danbooru' ? { danbooruArtists: (item.artists ?? []).map(artist => artist.name) } : {}),
              unnamed: !custom && nameFields.has(item.token) && !nameFields.get(item.token).descriptive };
          } catch (error) {
            signal.throwIfAborted();
            entry = { index, failure: { nome: item.name, pagina: item.page, motivo: downloadReason(error) } };
            if (error.code === 'danbooru_media_challenge' || [401, 429].includes(error.status)) {
              blocked = error.code || String(error.status);
            }
          }
          signal.throwIfAborted();
          size += entry.blob?.size ?? 0;
          job = await saveZipStep(job, index + 1, entry, {
            bytes: size, blocked, sourceFailures, sourceFavoritesPaused: job.favorite && !sourceFavorites,
            taggerFailure: tagger.failure || job.taggerFailure,
          });
          progress.value = job.next;
          showSavedZip(job);
        }
        if (!job.driveOnly) packStatus.textContent = 'Finalizando o ZIP…';
        // Reload only the durable Blob handles. Keeping the original fetch Blobs would retain the batch in memory.
        const { entries } = await loadZipJob(job.id, true);
        const result = fromFollowing ? groupArchiveFiles(entries) : await finishZip(job, rows, entries, signal);
        if (!job.done) job = await saveZipStep(job, job.next, null, { done: true });
        showSavedZip(job);
        if (job.driveOnly) {
          const skipped = fromFollowing ? rows.length - entries.filter(entry => entry.blob).length + job.unavailable
            : result.skipped.length;
          if (result.files.length) {
            if (!fromFollowing) directDriveId = job.id;
            const summary = await sendArchive(job, result.files, signal, skipped);
            if (fromFollowing && !summary.failed && !summary.pending) showSavedZip(await completeFollowingUpload(job));
            return { summary, skipped };
          } else {
            reportUpload('Nenhum arquivo foi enviado. ' + (entries[0]?.failure?.motivo ?? 'Os originais estão indisponíveis.'), 'error', fromFollowing);
            if (fromFollowing) showSavedZip(await completeFollowingUpload(job));
          }
        }
      } finally {
        await tagger.release();
      }
    });
  } catch (error) {
    const saved = await readZipJob().catch(() => null);
    const message = signal.aborted ? (uploading ? 'Envio pausado.' : 'Preparação pausada.') : error.name === 'QuotaExceededError'
      ? 'O navegador ficou sem espaço para guardar o próximo arquivo.'
      : error.message || 'O navegador não conseguiu guardar a preparação.';
    showSavedZip(saved, message + (saved && !saved.done ? ' O progresso anterior foi preservado.' : ''));
    if (uploading) reportUpload(resumeStatus.textContent, signal.aborted ? 'paused' : 'error', fromFollowing);
    else packStatus.textContent = resumeStatus.textContent;
  } finally {
    active = null;
    phase = '';
    progress.hidden = true;
    renderBatch();
    updateControls();
    if (signal.aborted && savedZip && !fromFollowing) resumeZip.focus();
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
downloadDetails.addEventListener('click', () => find('batch-title').focus());
rights.addEventListener('change', () => {
  for (const link of archives.keys()) link.hidden = !rights.checked;
  updateControls();
});
for (const input of [model, tags]) input.addEventListener('change', updateSelection);
for (const input of [model, tags]) input.addEventListener('change', () => void rememberModel());
modelForget.addEventListener('click', async () => {
  await forgetModel().catch(() => {});
  storedModel = null;
  model.value = tags.value = '';
  showModel();
});
analyze.addEventListener('click', () => { if (!active) void analyzeNames(); });
pack.addEventListener('click', () => {
  if (!active) void prepareZip(eligible().filter(item => selected.has(item.token)).map(item => ({ item })));
});
retryAll.addEventListener('click', () => void prepareZip(batch));
retryMissing.addEventListener('click', () => void prepareZip(missingRows(), { missingOnly: true }));
resumeZip.addEventListener('click', () => {
  if (!savedZip) return;
  if (savedZip.fromFollowing) {
    find('following').open = true;
    find('following-export').focus();
  }
  void prepareZip([], { resumeId: savedZip.id });
});
async function sendArchive(job, files, signal, skipped = 0) {
  const fromFollowing = job.fromFollowing === true;
  reportUpload('Localizando as pastas dos artistas no Meu Drive…', 'working', fromFollowing);
  const confirmedKeys = new Set();
  let summary;
  try {
    summary = await saveIrisArchive(job, files, { signal, progress: (index, total, path) => {
      progress.setAttribute('aria-label', 'Envio de ilustrações ao Drive');
      progress.hidden = fromFollowing;
      progress.max = total;
      progress.value = index - 1;
      reportUpload('Enviando ' + index + ' de ' + total + ' · ' + path, 'working', fromFollowing);
    }, onConfirmed: entry => {
      for (const index of entry.indices) confirmedKeys.add(job.rows[job.indices[index]].item.historyKey);
    } });
  } finally {
    if (confirmedKeys.size) {
      await saveHistory([...confirmedKeys], { downloadAt: Date.now() });
      await following.syncHistory();
    }
  }
  const message = count(summary.confirmed, 'ilustração confirmada no Drive', 'ilustrações confirmadas no Drive') + '.'
    + (summary.prior ? ' ' + count(summary.prior, 'já confirmada neste lote', 'já confirmadas neste lote') + '.' : '')
    + (summary.failed ? ' ' + count(summary.failed, 'falha', 'falhas') + '. ' + (summary.issue || 'Confira o histórico.') : '')
    + (summary.pending ? ' ' + count(summary.pending, 'arquivo pendente', 'arquivos pendentes') + '.' : '')
    + (skipped ? ' ' + count(skipped, 'original indisponível', 'originais indisponíveis') + '.' : '');
  const state = summary.failed || summary.pending || skipped ? (summary.confirmed || summary.prior ? 'partial' : 'error') : 'success';
  reportUpload(message, state, fromFollowing);
  return summary;
}

async function saveSelectedToDrive() {
  if (active || !rights.checked) return;
  if (!readyForDrive()) {
    if (driveSource(collection?.platform)) {
      await prepareZip(eligible().filter(item => selected.has(item.token)).map(item => ({ item })), { driveOnly: true });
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
void readZipJob().then(job => { if (!active) showSavedZip(job); }).catch(() => {});
for (const button of [cancel, pageCancel, packCancel]) button.addEventListener('click', () => active?.abort());
window.addEventListener('pagehide', () => {
  active?.abort();
  resetBatch();
});
updateControls();
loadModel().then(files => { storedModel = files ?? null; }).catch(() => {}).finally(showModel);
