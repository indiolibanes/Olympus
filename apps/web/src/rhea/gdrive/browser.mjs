import { createDrag } from './drag.ts';
import { mountNotifications } from './notifications.ts';
import { mountRows } from './row-view.ts';
import { mountDetails } from './details.ts';
import { recognitionInsight } from './insight.ts';
import { mountCharacterPicker } from './character-picker.ts';
import { mountModelControls } from './model-controls.ts';
import { createActions, projectRows } from './rows.ts';
import { allowed, mountSelection } from './selection.ts';
import { mountDisplay, preferences } from './display.ts';
import { mountReact } from '../foundation/mount.ts';
import { createLoader, isFolder } from './listing.ts';
import { createDialogs } from './dialogs.ts';
import { runRecognition } from './recognition.ts';
import { createTrail } from './trail.ts';
import { recordActivity } from '../activity/journal.mjs';
import { fileIcon, fileKind, glyph, glyphPath, kindLabel, shortDate } from '../file-icons.ts';
import { formatSize } from '../library/sizes.mjs';
import { needsImageName } from '../iris/naming.mjs';
import { artworkId } from '../pixiv.mjs';
import { filenameSource, illustrationCollection, illustrationMetadataBranch } from '../illustration-sources.mjs';
import { driveClient } from './api.mjs';
import { createRecognizer, pixivFacts, ratingLabels } from './recognize.mjs';
import { applyPlan, planArtists } from './organize.mjs';
import { createArtistOrganizer } from './artist-organizer.ts';
import { createDuplicateReview } from './duplicate-review.ts';
import { createIllustrationReview } from './illustration-review.ts';
import { createDriveWrites, isDriveAccountConflict } from './writes.ts';
import { createDriveConnection } from './connection.ts';
import { createDriveNavigation } from './navigation.ts';
import { findIllustrationLibrary, metadataReviewFiles } from './illustration-library.mjs';
import { scanIllustrationDuplicates, trashIllustrationDuplicates } from './illustration-duplicates.mjs';

const byId = id => document.getElementById(id);
const root = { id: 'root', name: 'Meu Drive' };
const collectionMode = document.documentElement.dataset.driveExplorer === 'illustrations';
const duplicateHash = '#gd-illustration-duplicates';
const returnMessages = {
  connected: 'Drive conectado.', oauth_consent: 'A autorização foi recusada no Google.', oauth_state: 'A conexão expirou. Tente de novo.',
  oauth_code: 'O Google não devolveu a autorização. Tente de novo.', oauth_drive: 'O Google não confirmou a conta do Drive.',
  oauth_offline: 'O Google não concedeu acesso contínuo. Autorize de novo e aceite todas as permissões.',
  oauth_link_changed: 'A conta mudou durante a conexão. Tente de novo.',
};
const client = driveClient();
const recognizer = createRecognizer(client);

const settings = preferences(collectionMode);
const state = {
  view: '', kind: '', ...settings.initial(), search: '', lens: '',
  collection: null, trail: [root], folder: root, items: [], next: '', selected: new Set(), detail: null, loading: 0, painted: new Set(),
};
let disposed = false;
let displayedAccount = '';
let task;
const { start: startDrag, reset: resetDrag, wireDrop } = createDrag((items, destination) => writes.moveMany(items, destination), allowed);
let similarity = new Map();

const inTrash = () => state.view === 'trash';
const atCollectionRoot = () => state.collection?.root.id === state.folder.id;
const collectionEntry = file => Boolean(state.collection) && file.parent === state.collection.root.id && isFolder(file);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, handler, className = 'gd-btn') {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}

// ── feedback ────────────────────────────────────────────────────────────────────────────────────────────────────
const { toast, dispose: disposeNotifications } = mountNotifications(byId('gd-toasts'), mountReact);

function failure(error) {
  if (error?.name === 'AbortError') return;
  if (error?.status === 401) {
    toast('Reconecte sua conta Google para continuar.', { tone: 'yellow' });
    connection.consent('A sessão do Drive expirou. Autorize de novo.');
    return;
  }
  if (isDriveAccountConflict(error)) {
    toast(error.message + ' Recarregando…', { tone: 'yellow' });
    setTimeout(() => location.reload(), 1200);
    return;
  }
  toast(error?.message || 'A operação não foi concluída.', { tone: 'yellow', time: 10_000 });
}

const setStatus = text => { byId('gd-status').textContent = text; };
const movementAction = type => ({
  id: crypto.randomUUID(), at: Date.now(), type, ...(collectionMode && { area: 'iris-collection' }),
});


const { load, collectionFiles, cancel } = createLoader({
  state, root, client, byId, skeleton, paint, failure, setStatus,
});
const { ask, pickFolder } = createDialogs({
  root, state, client, byId, element, button, fileIcon, isFolder, collectionFiles,
});
const navigation = createDriveNavigation({ state, root, byId, load, closeDetail });
const { enter } = navigation;
const connection = createDriveConnection({
  client,
  findCollection: collectionMode ? signal => findIllustrationLibrary(client, signal) : undefined,
  cancelListing: cancel, setBusy: busy => { byId('gd-retry').disabled = busy; },
  showConsent, showSession, afterSession, failure,
  confirmDisconnect: async () => await ask({
    title: 'Desconectar o Drive?', note: 'O Olympus esquece o acesso completo. Seus arquivos não são alterados.',
    confirm: 'Desconectar', danger: true,
  }) === true,
});
const writes = createDriveWrites({
  state, collectionMode, client, ask, pickFolder, isFolder, trailName, toast, failure, paint, openDetail, reload: load,
  session: connection.scope,
  journal(account, type) {
    const action = movementAction(type);
    return receipt => recordActivity('drive', account, action, receipt);
  },
  markFresh(id) {
    byId('gd-folders').querySelector('[data-file-id="' + CSS.escape(id) + '"]')?.setAttribute('data-fresh', 'true');
  },
});
const { rename, createFolder, moveWithPicker, trashMany, star, copy, applySuggestedName } = writes;
const selectedItems = () => state.items.filter(file => state.selected.has(file.id) && !collectionEntry(file));
const selection = mountSelection(byId('gd-selection'), mountReact, {
  selected: selectedItems, inTrash, move: moveWithPicker, trash: trashMany, star,
  clear() { state.selected.clear(); paintSelection(); },
});
const trail = createTrail(byId('gd-trail'), mountReact);
const disposeDisplay = mountDisplay({
  state, settings, mount: mountReact, glyphPath, container: byId('gd-layout'),
  order: byId('gd-order'), direction: byId('gd-direction'),
  repaint() { state.painted.clear(); paint(); },
  reload: () => void load(),
});
window.addEventListener('pagehide', event => {
  if (event.persisted || disposed) return;
  disposed = true;
  connection.dispose();
  navigation.dispose();
  task?.abort();
  resetDrag();
  artistOrganizer?.dispose();
  duplicateReview?.dispose();
  illustrationReview?.dispose();
  characterPicker?.dispose();
  modelControls?.dispose();
  recognizer.disposeModel();
  rows.dispose();
  details.dispose();
  disposeNotifications();
  selection.dispose();
  disposeDisplay();
  trail.dispose();
});

// ── list and views ──────────────────────────────────────────────────────────────────────────────────────────────────

function skeleton() {
  if (disposed) return;
  selection.render();
  resetDrag();
  rows.loading();
  byId('gd-folders-section').hidden = true;
  setStatus('Carregando…');
}

function paintTrail() {
  trail.paint({
    parts: navigation.parts(), protectedRoot: state.collection?.root.id, wireDrop,
    navigate: navigation.navigate,
  });
}

const visible = file => {
  if (!state.lens) return true;
  const { facts } = recognizer.describe(file, parentName(file), similarity);
  return facts.some(fact => fact.lens === state.lens);
};

function parentName() { return state.view || (state.search && !state.collection) ? '' : state.folder.name; }

function paint() {
  if (disposed) return;
  paintTrail();
  const all = state.items;
  const { folders, files } = projectRows(all, state.selected, isFolder, collectionEntry, visible,
    state.lens === 'similar' ? similarity : undefined);
  resetDrag();
  const settled = state.painted;
  state.painted = new Set(all.map(file => file.id));
  const empty = !all.length
    ? (inTrash() ? 'A lixeira está vazia.' : state.search ? 'Nada encontrado.' : 'Esta pasta está vazia.')
    : !files.length && !folders.length ? 'Nenhum arquivo corresponde ao destaque escolhido.' : undefined;
  rows.render({ folders, files, settled, layout: state.layout, empty,
    hint: !all.length && !atCollectionRoot() && !state.view && !state.search });
  byId('gd-folders-section').hidden = !folders.length;
  byId('gd-folders-count').textContent = folders.length ? String(folders.length) : '';
  byId('gd-files-count').textContent = files.length ? String(files.length) + (state.next ? '+' : '') : '';
  byId('gd-more').hidden = !state.next;
  setStatus('');
  byId('gd-new').disabled = atCollectionRoot() || state.view !== '' || Boolean(state.search) || state.folder.can?.addChildren === false;
  navigation.syncRail();
  if (collectionMode) syncRecognitionButtons();
  paintSelection();
  if (state.detail) {
    const entry = files.find(file => file.id === state.detail);
    if (entry) details.sync(entry);
    else closeDetail();
  }
}

const actionsFor = createActions({
  isFolder, collectionEntry, inTrash, enter, openDetail, openInDrive, rename,
  moveWithPicker, copy, download, star, trashMany,
});

const rows = mountRows({
  mount: mountReact, folders: byId('gd-folders'), files: byId('gd-files'),
  glyphPath, fileKind, kindLabel, shortDate, formatSize, collectionEntry, inTrash,
  selected: state.selected, paintSelection, actionsFor, enter, openDetail,
  facts: file => recognizer.describe(file, parentName(file), similarity).facts,
  image: client.image,
  bindRow(row, file, signal) {
    if (isFolder(file) && !inTrash()) wireDrop(row, file.id, signal);
    if (collectionEntry(file) || inTrash() || state.view?.startsWith('drives')) {
      row.removeAttribute('draggable');
      return;
    }
    row.draggable = file.can?.move === true;
    row.addEventListener('dragstart', event => {
      const items = state.selected.has(file.id) ? selectedItems() : [file];
      startDrag(event, items, inTrash());
    }, { signal });
    row.addEventListener('dragend', resetDrag, { signal });
  },
});

// ── selection ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function paintSelection() {
  selection.render();
  for (const node of document.querySelectorAll('[data-file-id]')) {
    node.dataset.selected = String(state.selected.has(node.dataset.fileId));
    const box = node.querySelector('.gd-check');
    if (box) box.checked = state.selected.has(node.dataset.fileId);
  }
}


function trailName(id) {
  const index = state.trail.findIndex(folder => folder.id === id);
  return index < 0 ? id : state.trail.slice(0, index + 1).map(folder => folder.name).join('/');
}

async function download(file) {
  const scope = connection.scope();
  if (!scope) return;
  toast('Preparando “' + file.name + '”…', { time: 3000 });
  try {
    const blob = await client.download(file);
    if (!connection.isCurrent(scope)) return;
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'), { href: url, download: file.name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (error) { if (connection.isCurrent(scope)) failure(error); }
}

function openInDrive(file) {
  window.open('https://drive.google.com/open?id=' + encodeURIComponent(file.id), '_blank', 'noopener,noreferrer');
}

// ── detail panel ────────────────────────────────────────────────────────────────────────────────────────────────────────
const details = mountDetails({
  mount: mountReact, byId, state, client, collectionMode, isFolder, inTrash, shortDate, actionsFor, failure,
  kind: file => kindLabel(fileKind(file)),
  size: bytes => formatSize(bytes, { exact: true }),
  insight: insightFor, recognize: file => recognizeOne(file), recognized: file => Boolean(recognizer.result(file.id)?.sample),
  sources(file) {
    const links = [];
    const pixiv = pixivFacts(file, parentName(file));
    if (pixiv?.workUrl) links.push(['Obra no Pixiv', '#' + pixiv.work + ' ↗', pixiv.workUrl]);
    if (pixiv?.artistUrl) links.push(['Artista no Pixiv', pixiv.folder + ' ↗', pixiv.artistUrl]);
    if (collectionMode && state.trail[1]) {
      const source = filenameSource(file.name, illustrationCollection(state.trail[1].name), parentName(file));
      if (source?.includes('danbooru.donmai.us')) links.push(['Publicação no Danbooru', 'Abrir publicação', source]);
    }
    return links;
  },
});

function openDetail(file) { return details.open(file); }
function closeDetail() { details.close(); }

function suggestedName(file, suggestion) {
  const extension = /\.[^.]{1,5}$/.exec(file.name)?.[0] ?? '';
  const stem = extension ? file.name.slice(0, -extension.length) : file.name;
  const fresh = needsImageName(file.name) && !artworkId(file.name);
  return (fresh ? suggestion.name + extension : suggestion.name + ' - ' + stem + extension).slice(0, 200);
}

function insightFor(file) {
  const { value, facts } = recognizer.describe(file, parentName(file), similarity);
  const analysis = value.analysis;
  const suggestion = analysis?.suggestion;
  const proposed = suggestion && suggestedName(file, suggestion);
  const score = similarity.get(file.id);
  return recognitionInsight({
    analysis, fingerprint: Boolean(value.sample), facts,
    ratingLabel: analysis?.rating ? ratingLabels[analysis.rating] : undefined,
    reference: score == null ? undefined : { score, label: recognizer.referenceLabel },
    suggestion: suggestion && {
      ...suggestion, name: proposed, apply: () => applySuggestedName(file, proposed),
    },
  });
}

// ── recognition ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const recogStatus = text => { byId('gd-recog-status').textContent = text; };
function refreshBadges() {
  recognizer.refresh(state.items);
  similarity = recognizer.hasReference ? recognizer.scores(state.items) : new Map();
  paint();
  details.refreshInsight();
  byId('gd-lens').hidden = false;
}

function hideRecognitionProgress() {
  byId('gd-progress').hidden = true;
  byId('gd-recognize-stop').hidden = true;
}

async function recognize(images) {
  const scope = connection.scope();
  if (task || !scope) return;
  const mine = task = new AbortController();
  const isCurrent = () => task === mine && connection.isCurrent(scope);
  try {
    await runRecognition({ images, state, signal: mine.signal, byId, isCurrent, refreshBadges, recogStatus, recognizer });
  } finally {
    if (task === mine) {
      task = null;
      if (!disposed && collectionMode) {
        hideRecognitionProgress();
        syncRecognitionButtons();
      }
    }
  }
}

const recognizeOne = file => recognize([file]);

const modelControls = collectionMode ? mountModelControls(byId('gd-model-controls'), {
  mount: mountReact, restore: recognizer.restoreModel, load: recognizer.useModel,
  forget: recognizer.forgetModel, changed: refreshBadges,
}) : null;

const characterPicker = collectionMode ? mountCharacterPicker({
  mount: mountReact, query: byId('gd-character'), search: byId('gd-character-find'),
  file: byId('gd-reference'), list: byId('gd-candidates'),
  characters: client.characters, reference: client.reference,
  setCharacter(text) { recognizer.character = text; },
  setReference: recognizer.setReference, status: recogStatus,
  compare: () => recognize(state.items.filter(file => file.image && file.preview)),
}) : null;

const artistOrganizer = collectionMode ? createArtistOrganizer({
  mount: mountReact, trigger: byId('gd-artists'), progress: byId('gd-progress'),
  stop: byId('gd-recognize-stop'), dialog: byId('gd-dialog'), ask,
  scope: artistScope,
  acquire() { return task ? null : (task = new AbortController()); },
  release(job) { if (task === job) task = null; },
  syncButtons: syncRecognitionButtons,
  plan: (origin, options) => planArtists(client, origin.id, options),
  apply: (origin, rows, options) => applyPlan(client, origin.id, rows, options),
  journal(origin) {
    const action = movementAction('organize');
    return (row, receipt) => recordActivity('drive', origin.account, action, {
      key: row.file.id, at: Date.now(), name: row.file.name, from: origin.name, fromId: origin.id,
      to: row.destinationPath, toId: receipt.destinationId,
      result: receipt.state === 'moved' ? 'confirmed' : receipt.state === 'already_moved' ? 'skipped' : 'failed',
      note: receipt.reason,
    });
  },
  status: recogStatus, toast, failure, reload: load,
}) : null;

function artistScope() {
  const scope = connection.scope();
  if (!scope || !state.collection || atCollectionRoot() || state.search) return null;
  return { ...scope, id: state.folder.id, name: trailName(state.folder.id) };
}

function syncRecognitionButtons() {
  byId('gd-recognize').disabled = Boolean(task) || !state.items.some(file => file.image && file.preview);
  byId('gd-artists').disabled = Boolean(task) || !artistScope();
  byId('gd-illustration-metadata').disabled = Boolean(task) || !metadataScope();
  byId('gd-illustration-duplicates').disabled = Boolean(task) || !duplicateScope();
}

const duplicateReview = collectionMode ? createDuplicateReview({
  mount: mountReact, trigger: byId('gd-illustration-duplicates'), dialog: byId('gd-dialog'),
  progress: byId('gd-progress'), stop: byId('gd-recognize-stop'), ask,
  scope: duplicateScope,
  acquire() { return task ? null : (task = new AbortController()); },
  release(job) { if (task === job) task = null; },
  syncButtons: syncRecognitionButtons,
  scan: options => scanIllustrationDuplicates(client, options),
  trash: (rootId, rows, options) => trashIllustrationDuplicates(client, rootId, rows, options),
  restore: file => client.trash(file, false),
  journal(scope) {
    const action = movementAction('iris-duplicates');
    return ({ file, error }, path) => recordActivity('drive', scope.account, action, {
      key: file.id, at: Date.now(), name: file.name, from: path, to: 'Lixeira',
      result: error ? 'failed' : 'confirmed', note: error?.message,
    });
  },
  status: recogStatus, toast, failure, reload: load,
}) : null;

function metadataScope() {
  const scope = connection.scope();
  if (!scope || !state.collection || state.search || state.view) return null;
  const branch = illustrationMetadataBranch(state.trail.map(folder => folder.name));
  return branch ? { ...scope, root: state.collection.root.id, folder: state.folder.id, branch,
    selection: JSON.stringify([...state.selected].sort()) } : null;
}

const illustrationReview = collectionMode ? createIllustrationReview({
  mount: mountReact, trigger: byId('gd-illustration-metadata'), dialog: byId('gd-dialog'), ask,
  progress: byId('gd-progress'), stop: byId('gd-recognize-stop'), scope: metadataScope,
  acquire() { return task ? null : (task = new AbortController()); },
  release(job) { if (task === job) task = null; },
  syncButtons: syncRecognitionButtons,
  async files(scope, signal, onFolder) {
    if (state.selected.size) return selectedItems().filter(file => file.parent === scope.folder);
    const allowed = scope.branch === 'Shaft' ? new Set([...state.collection.branches.values()]
      .filter(folder => folder.source === 'Shaft').map(folder => folder.id)) : undefined;
    return metadataReviewFiles(client, { id: scope.folder, path: trailName(scope.folder) }, {
      signal, children: allowed, onFolder,
    });
  },
  preview: (scope, file, signal) => client.illustrationReview({ ...scope, folder: file.parent }, file, null, signal),
  apply: (scope, row) => client.illustrationReview({ ...scope, folder: row.folder }, row, row.token),
  status: recogStatus, failure, accountChanged: isDriveAccountConflict, reload: load,
}) : null;

function duplicateScope() {
  const scope = connection.scope();
  return scope && state.collection ? { ...scope, rootId: state.collection.root.id } : null;
}

// ── connection ──────────────────────────────────────────────────────────────────────────────────────────
function clearWorkspace() {
  task?.abort();
  artistOrganizer?.cancel();
  duplicateReview?.cancel();
  illustrationReview?.reset();
  characterPicker?.reset();
  recognizer.clearReference();
  recognizer.forget();
  similarity.clear();
  state.lens = '';
  if (collectionMode) {
    const lens = byId('gd-lens');
    lens.hidden = true;
    for (const chip of lens.children) chip.setAttribute('aria-pressed', String(chip.dataset.lens === ''));
    hideRecognitionProgress();
  }
  state.items = [];
  state.next = '';
  state.painted.clear();
  closeDetail();
  rows.clear();
  state.selected.clear();
  resetDrag();
  selection.render();
}

function showConsent(message, retry) {
  displayedAccount = '';
  clearWorkspace();
  state.collection = null;
  document.dispatchEvent(new CustomEvent('rhea:activity-account', { detail: { account: '' } }));
  byId('gd-app').hidden = true;
  byId('gd-consent').hidden = false;
  byId('gd-setup').textContent = message;
  byId('gd-connect').hidden = retry;
  byId('gd-consent-text').hidden = retry;
  byId('gd-retry').hidden = !retry;
}

function showSession(session, collection) {
  const account = session.account ?? '';
  if (account !== displayedAccount) {
    const interrupted = displayedAccount && task && !task.signal.aborted;
    clearWorkspace();
    if (collectionMode && interrupted) recogStatus('A conta ou o acervo mudou. Execute a operação novamente.');
  }
  displayedAccount = account;
  state.collection = collection;
  const folder = session.listing?.folder;
  navigation.reset(collection?.root ?? (folder ? { id: folder.id, name: root.name, can: folder.can } : root));
  document.dispatchEvent(new CustomEvent('rhea:activity-account', { detail: { account } }));
  byId('gd-consent').hidden = true;
  byId('gd-app').hidden = false;
  byId('gd-account').textContent = session.name || 'Conta do Google';
  if (collection) return load();
  state.selected.clear();
  state.items = session.listing?.files ?? [];
  state.next = session.listing?.next || '';
  if (state.order !== 'name' || state.direction === 'desc' || state.kind) return load();
  paint();
}

function bind() {
  navigation.bind();
  byId('gd-retry').addEventListener('click', () => void connection.check());
  byId('gd-disconnect').addEventListener('click', () => void connection.disconnect());
  byId('gd-refresh').addEventListener('click', () => load());
  byId('gd-new').addEventListener('click', createFolder);
  byId('gd-more').addEventListener('click', () => load({ append: true }));
  byId('gd-detail-close').addEventListener('click', closeDetail);
  if (collectionMode) bindRecognition();
  document.addEventListener('keydown', event => {
    if (byId('gd-dialog').open || /^(input|textarea|select)$/i.test(event.target.tagName)) return;
    if (event.key === 'Escape') {
      const open = document.querySelector('.gd-menu[open]');
      if (open) { open.open = false; open.querySelector('summary').focus(); } else if (state.selected.size) { state.selected.clear(); paintSelection(); } else if (state.detail) closeDetail();
    } else if (event.key === 'Delete' && state.selected.size && !inTrash()) selection.run('trash');
    else if (event.key === '/') { event.preventDefault(); byId('gd-q').focus(); }
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.gd-menu')) for (const open of document.querySelectorAll('.gd-menu[open]')) open.open = false;
  });
}

function bindRecognition() {
  byId('gd-recognize').addEventListener('click', () => recognize(state.items.filter(file => file.image && file.preview)));
  byId('gd-recognize-stop').addEventListener('click', () => { if (!artistOrganizer?.cancel() && !duplicateReview?.cancel() && !illustrationReview?.cancel()) task?.abort(); });
  byId('gd-illustration-metadata').addEventListener('click', () => void illustrationReview?.run());
  byId('gd-artists').addEventListener('click', () => void artistOrganizer?.run());
  byId('gd-illustration-duplicates').addEventListener('click', () => void duplicateReview?.run());
  byId('gd-lens').addEventListener('click', event => {
    const target = event.target.closest('[data-lens]');
    if (!target) return;
    state.lens = target.dataset.lens;
    for (const chip of byId('gd-lens').children) chip.setAttribute('aria-pressed', String(chip === target));
    paint();
  });
}

function decorate() {
  for (const [id, icon] of [['gd-direction', 'sort'], ['gd-refresh', 'refresh'], ['gd-detail-close', 'close']]) {
    byId(id).replaceChildren(glyph(icon, ''));
  }
}

async function start() {
  decorate();
  bind();
  const params = new URLSearchParams(location.search);
  if (!collectionMode && location.hash === duplicateHash) {
    location.replace('/olympus/iris/acervo' + location.search + duplicateHash);
    return;
  }
  if (collectionMode && location.hash === duplicateHash) byId('gd-recog').open = true;
  const returned = params.get('cloud-drive');
  if (returned) {
    const url = new URL(location.href);
    url.searchParams.delete('cloud-drive');
    history.replaceState(null, '', url);
    setTimeout(() => toast(returnMessages[returned] ?? 'A conexão ao Drive não foi concluída.', { tone: returned === 'connected' ? 'green' : 'yellow' }), 200);
  }
  await connection.check();
}

function afterSession() {
  if (!collectionMode) return;
  const url = new URL(location.href);
  if (url.searchParams.get('acao') === 'duplicatas' && url.hash === duplicateHash) {
    url.searchParams.delete('acao');
    history.replaceState(null, '', url);
    byId('gd-recog').open = true;
    void duplicateReview?.run();
    byId('gd-recog-status').focus();
  }
  void modelControls?.restore();
}

start();
