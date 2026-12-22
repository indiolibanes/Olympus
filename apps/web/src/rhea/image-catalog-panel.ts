import { apiPath } from './host.mjs';
import { json, openOnDrive, request } from './tools.mjs';
import { comparisonLimit, rankImages } from './image-catalog.mjs';
import { imageFingerprint } from './image-fingerprint.mjs';
import { describeFingerprint, qualityFlags, reviewDuplicates, reviewRating } from './image-review.mjs';
import { imageNameStem, namingViews, suggestedImageName } from './iris/naming.mjs';
import { hintKey, parseHints } from './iris/shaft-match.mjs';
import { sourceStem } from './iris/learning-core.mjs';
import { characterScore, imageSequences } from './image-catalog-analysis.mjs';
import { mountCharacterReferences, publicReferenceImage } from './character-reference-panel';
import type { Candidate } from './character-reference-panel';
import { readDocument, readListing, readRenamedFile } from './image-catalog-data';
import type { Breadcrumb, CatalogFile } from './image-catalog-data';
import type { ContentRating, TagResult } from './image-catalog-analysis.mjs';
import type { CopyGroup, ImageSample } from './image-review.mjs';
import type { ImageNameSuggestion } from './iris/naming.mjs';
import type { NameMatch } from './iris/engine.mjs';
import type { Tagger } from './image-catalog-tagger';

interface Analysis extends Omit<TagResult, 'rating'> {
  rating: ContentRating | null;
  suggestion: ImageNameSuggestion | null;
}

function byId(id: string) {
  const node = document.getElementById('image-catalog-' + id);
  if (!node) throw new Error('Missing catalog element: ' + id);
  return node;
}

function control<T extends HTMLElement>(id: string, kind: new () => T): T {
  const node = byId(id);
  if (!(node instanceof kind)) throw new Error('Unexpected catalog control: ' + id);
  return node;
}

function option(value: string) {
  const node = [...filter.options].find(item => item.value === value);
  if (!node) throw new Error('Missing catalog filter: ' + value);
  return node;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function errorStatus(error: unknown) {
  return error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : 0;
}

const status = byId('status');
const filter = control('filter', HTMLSelectElement);
const form = control('search', HTMLFormElement);
const input = control('references', HTMLInputElement);
const compare = control('compare', HTMLButtonElement);
const comparison = byId('comparison');
const visualOption = option('visual');
const contentOption = option('content');
const explicitOption = option('explicit');
const characterOption = option('character');
const sequenceOption = option('sequence');
const analysisForm = control('analysis', HTMLFormElement);
const analysisStatus = byId('analysis-status');
const modelInput = control('model', HTMLInputElement);
const tagsInput = control('tags', HTMLInputElement);
const analyze = control('analyze', HTMLButtonElement);
const cancelAnalysis = control('cancel-analysis', HTMLButtonElement);
const shield = control('shield', HTMLInputElement);
const characterInput = control('character', HTMLInputElement);
const more = control('more', HTMLButtonElement);
const retry = control('retry', HTMLButtonElement);
const collectionSelect = control('collection', HTMLSelectElement);
const dialog = control('document-dialog', HTMLDialogElement);
const folderType = 'application/vnd.google-apps.folder';
const catalogPath = (action: 'files' | 'image' | 'document' | 'rename', params: Record<string, string> = {}) => 'image-catalog-' + action + '?' + new URLSearchParams({
  ...(collection && { collection }), ...params,
});
const previewPath = (id: string, analysis = false) => catalogPath('image', { id, ...(analysis && { quality: 'analysis' }) });
const ratingLabels: Record<ContentRating, string> = { general: 'Geral', sensitive: 'Sensível', questionable: 'Limítrofe',
  explicit: 'Explícita provável', uncertain: 'Classificação incerta' };

let folder: string | undefined;
let nextPage = '';
let files = new Map<string, CatalogFile>();
let selected = new Set<string>();
let cards = new Map<string, ReturnType<typeof createCard>>();
let vectors = new Map<string, Float32Array>();
let attempted = new Set<string>();
let references: Float32Array[] | undefined;
let listing: AbortController | undefined;
let search: AbortController | undefined;
let retryListing: (() => Promise<void>) | undefined;
let tagger: Promise<Tagger> | undefined;
let reviewTask: AbortController | undefined;
let samples = new Map<string, ImageSample>();
let groups = new Map<string, CopyGroup>();
let revealed = new Set<string>();
let reviewFailures = new Set<string>();
let analyzed = new Map<string, Analysis>();
// Character names from the recognition engine the Íris uses (same artwork online, the Shaft folder, other names from
// Danbooru and MyAnimeList). Kept per file: a confident name, a tentative one (shown for confirmation), or null.
let shaftNames = new Map<string, NameMatch | null>();
// Lessons the owner taught from this page, by file, so each can be undone.
const lessonIds = new Map<string, string>();
let shaftReady = false;
const recognize = control('recognize', HTMLInputElement);
const expected = control('expected', HTMLInputElement);
const recognizing = () => recognize.checked;
let sequenceId: string | undefined;
let collection = '';
let collectionMode: 'read' | 'rw' = 'read';
let publicReference: Candidate | undefined;
let traitsSearch = false;
let documentRequest: AbortController | undefined;
let disposed = false;

const isImage = (file: CatalogFile) => file.image ?? file.mimeType.startsWith('image/');
const images = () => [...files.values()].filter(isImage);
const candidates = () => images().filter(file => file.preview && !attempted.has(file.id));
const modelSelected = () => Boolean(modelInput.files?.length && tagsInput.files?.length);
const toAnalyze = () => images().filter(file => file.preview &&
  (!samples.has(file.id) || (modelSelected() && !analyzed.has(file.id)) || (recognizing() && !shaftNames.has(file.id))));

// The Shaft index lives in this browser (filled by the Íris page). Only its presence is checked here; the engine and
// its visual model load with the first analysed batch. Without the index, the online search still runs.
import('./iris/shaft-index.mjs').then(module => module.shaftStatus()).then(state => {
  if (disposed) return;
  shaftReady = state.labelled > 0;
  controls();
}).catch(() => {});

// Opaque or Pixiv names keep their original stem after the character, so the source stays traceable:
// "12345678_p0.png" → "Marcille Donato 12345678_p0.png".
function namedFile(original: string, name: string) {
  const extension = /\.[a-z0-9]{2,5}$/i.exec(original)?.[0] ?? '';
  const stem = original.slice(0, original.length - extension.length);
  const clean = imageNameStem(name) || name.trim();
  if (hintKey(stem).includes(hintKey(clean))) return original;
  return (clean + ' ' + stem).slice(0, 180).trim() + extension;
}

const explicitRating = (rating: ContentRating | null | undefined) => rating === 'explicit' || rating === 'questionable';

function updateGroups() {
  groups = reviewDuplicates(images(), samples);
}

function button(label: string, action: () => void) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = 'editorial-action';
  node.textContent = label;
  node.addEventListener('click', action);
  return node;
}

function renderCollections(data: ReturnType<typeof readListing>) {
  if (!data.collections?.length || data.collection === undefined) return;
  collection = data.collection;
  collectionMode = data.collections.find(item => item.key === collection)?.mode ?? 'read';
  collectionSelect.replaceChildren(...data.collections.map(item => {
    const option = document.createElement('option');
    option.value = item.key;
    option.textContent = item.name;
    return option;
  }));
  collectionSelect.value = collection;
  byId('access').textContent = collectionMode === 'rw' ? 'Renomear habilitado' : 'Somente leitura';
  byId('collections').hidden = false;
}

function renderFolders(breadcrumbs: Breadcrumb[]) {
  byId('breadcrumbs').replaceChildren(...breadcrumbs.map(({ id, name }, index) => {
    const current = index === breadcrumbs.length - 1;
    if (!current) return button(name, () => void openFolder(id));
    const label = document.createElement('span');
    label.textContent = name;
    label.setAttribute('aria-current', 'location');
    return label;
  }));
  const subfolders = byId('folders');
  subfolders.replaceChildren(...[...files.values()].filter(item => item.mimeType === folderType)
    .map(item => button('Abrir ' + item.name, () => void openFolder(item.id))));
  subfolders.hidden = !subfolders.childElementCount;
}

function createCard(file: CatalogFile) {
  const node = document.createElement('li');
  node.className = 'image-catalog-card prism-surface';
  const figure = document.createElement('figure');
  const placeholder = document.createElement('span');
  placeholder.className = 'meta';
  placeholder.textContent = 'Prévia indisponível';
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  let previewFailed = false;
  img.addEventListener('error', () => {
    previewFailed = true;
    if (img.isConnected) figure.replaceChildren(placeholder);
  }, { once: true });
  const reveal = button('Mostrar prévia', () => {
    revealed.add(file.id);
    updatePreview();
    link.focus();
  });
  function updatePreview() {
    if (!file.preview || previewFailed) {
      if (!placeholder.isConnected) figure.replaceChildren(placeholder);
      return;
    }
    if (shield.checked && explicitRating(analyzed.get(file.id)?.rating) && !revealed.has(file.id)) {
      if (!reveal.isConnected) figure.replaceChildren(reveal);
    } else if (figure.firstChild !== img) {
      img.src = apiPath(previewPath(file.id));
      figure.replaceChildren(img);
    }
  }

  const link = openOnDrive(file);
  link.textContent = file.name;
  link.title = 'Abrir no Google Drive';
  const meta = document.createElement('p');
  meta.className = 'meta';
  const review = document.createElement('label');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = selected.has(file.id);
  checkbox.setAttribute('aria-label', 'Marcar para revisão: ' + file.name);
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) selected.add(file.id);
    else selected.delete(file.id);
    if (filter.value === 'review') {
      renderImages();
      filter.focus();
    }
  });
  review.append(checkbox, 'Revisar');
  const sequence = button('Ver sequência', () => {
    sequenceId = file.id;
    sequenceOption.disabled = false;
    filter.value = 'sequence';
    renderImages();
    filter.focus();
  });
  const lookup = button('Consultar sugestão online', () => {
    const names = analyzed.get(file.id)?.characters.slice(0, 3).map(tag => tag.name.replaceAll('_', ' '));
    if (names?.length) online.fill(names.join(' | '));
  });
  const byTraits = button('Buscar personagem pelos traços', () => {
    const traits = analyzed.get(file.id)?.traits;
    if (traits && traits.length >= 2) online.findByTraits(traits, previewPath(file.id, true));
  });
  const useName = button('Usar nome sugerido', () => {
    const match = shaftNames.get(file.id);
    if (match?.name) void renameFile(file, match.name);
  });
  // The owner's own name for the image: the catalog learns from it, as the Íris does.
  const nameLabel = document.createElement('label');
  nameLabel.className = 'image-catalog-name';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.maxLength = 100;
  nameInput.autocomplete = 'off';
  nameInput.placeholder = 'Nome da personagem';
  nameInput.setAttribute('aria-label', 'Nome da personagem em ' + file.name);
  const caption = document.createElement('span');
  caption.textContent = 'Nome da personagem (corrija se estiver errado)';
  nameLabel.append(caption, nameInput);
  const teach = button('Ensinar à Íris', () => void teachFile(file, nameInput.value));
  const undo = button('Desfazer', () => void unteachFile(file));
  const naming = { edited: false, input: nameInput, teach, undo };
  teach.hidden = undo.hidden = true;
  nameInput.addEventListener('input', () => {
    naming.edited = true;
    teach.hidden = imageNameStem(nameInput.value).length < 2;
    undo.hidden = true;
  });
  node.append(figure, link, meta, nameLabel, naming.teach, naming.undo, sequence, lookup, byTraits, review);
  if (collectionMode === 'rw') node.append(useName, button('Renomear', () => void renameFile(file)));
  return { node, meta, sequence, lookup, byTraits, useName, updatePreview, naming };
}

// A Shaft name answers the character filter like a model tag; "|" separates alternatives.
function shaftScore(match: NameMatch | null | undefined, query: string) {
  if (!match?.name) return 0;
  const name = hintKey(match.name);
  const wanted = query.split('|').map(hintKey).filter(Boolean);
  return wanted.some(term => name.includes(term)) ? (match.tentative ? 0.5 : 1) : 0;
}

function renderImages() {
  const all = images();
  const sequences = imageSequences(all);
  let visible = all;
  if (filter.value === 'duplicates') visible = all.filter(file => groups.has(file.id))
    .sort((a, b) => {
      const left = groups.get(a.id);
      const right = groups.get(b.id);
      return String(left?.anchor ?? left?.exactGroup).localeCompare(String(right?.anchor ?? right?.exactGroup));
    });
  if (filter.value === 'quality') visible = all.filter(file => qualityFlags(file, samples.get(file.id)).length);
  if (filter.value === 'pending') visible = all.filter(file => !analyzed.get(file.id)?.rating);
  if (filter.value === 'review') visible = all.filter(file => selected.has(file.id));
  if (filter.value === 'visual') visible = rankImages(all, vectors, references ?? []).map(result => result.image);
  if (filter.value === 'content' || filter.value === 'explicit') visible = all.filter(file => {
    const rating = analyzed.get(file.id)?.rating;
    if (filter.value === 'explicit') return explicitRating(rating);
    return rating && rating !== 'general';
  });
  if (filter.value === 'character') visible = all.map(file => ({
    file, score: Math.max(characterScore(analyzed.get(file.id)?.characters ?? [], characterInput.value),
      shaftScore(shaftNames.get(file.id), characterInput.value)),
  })).filter(result => result.score > 0).sort((left, right) => right.score - left.score).map(result => result.file);
  if (filter.value === 'sequence') {
    const frames = sequenceId ? sequences.get(sequenceId)?.sequence ?? [] : [];
    visible = frames.map(frame => files.get(frame.id)).filter(file => file !== undefined);
  }
  const visualGroups = new Map<string, number>();
  for (const { anchor } of groups.values()) {
    if (anchor && !visualGroups.has(anchor)) visualGroups.set(anchor, visualGroups.size + 1);
  }
  byId('grid').replaceChildren(...visible.map(file => {
    let card = cards.get(file.id);
    if (!card) {
      card = createCard(file);
      cards.set(file.id, card);
    }
    const { node, meta, sequence, lookup, byTraits, useName, updatePreview, naming } = card;
    updatePreview();
    const labels = [];
    if (file.width && file.height) labels.push(file.width + ' × ' + file.height + ' px');
    const group = groups.get(file.id);
    if (group?.exactGroup) labels.push('Duplicata exata · grupo ' + group.exactGroup);
    if (group?.anchor) labels.push('Cópia provável · grupo ' + visualGroups.get(group.anchor));
    labels.push(...qualityFlags(file, samples.get(file.id)));
    const frame = sequences.get(file.id);
    if (frame) labels.push('Quadro ' + frame.index + ' · ' + frame.sequence.length + ' na sequência');
    sequence.hidden = !frame || filter.value === 'sequence';
    const result = analyzed.get(file.id);
    lookup.hidden = !result?.characters.length;
    byTraits.hidden = !traitsSearch || (result?.traits.length ?? 0) < 2;
    labels.push(result?.rating ? ratingLabels[result.rating] : 'Conteúdo sem classificação');
    if (result?.traits.length) labels.push('Traços: ' + result.traits.join(', '));
    const shaftMatch = shaftNames.get(file.id);
    if (shaftMatch) labels.push((shaftMatch.tentative ? 'Provável, confira · ' : 'Personagem · ') + shaftMatch.name +
      ' (' + shaftMatch.kind.replace(/, confira$/, '') + ')' +
      (shaftMatch.score ? ' · ' + Math.round(shaftMatch.score * 100) + '%' : ''));
    if (!naming.edited) naming.input.value = shaftMatch?.name ?? '';
    naming.undo.hidden = !lessonIds.has(file.id) || naming.edited;
    useName.hidden = !shaftMatch?.name || hintKey(file.name).includes(hintKey(imageNameStem(shaftMatch.name) || shaftMatch.name));
    if (result?.suggestion) labels.push('Sugestão · ' + result.suggestion.name);
    else if (result?.characters.length) labels.push('Candidatos · ' +
      result.characters.slice(0, 3).map(tag => tag.name.replaceAll('_', ' ')).join(', '));
    meta.textContent = labels.join(' · ');
    meta.hidden = !labels.length;
    return node;
  }));
  byId('empty').hidden = Boolean(visible.length);
  byId('count').textContent = visible.length + ' de ' + all.length + ' ilustrações carregadas · ' +
    samples.size + ' comparadas para cópias · ' + analyzed.size + ' classificadas' +
    (shaftNames.size ? ' · ' + [...shaftNames.values()].filter(match => match && !match.tentative).length + ' com personagem reconhecido' : '');
}

function renderDocuments() {
  const other = [...files.values()].filter(file => file.mimeType !== folderType && !isImage(file));
  const list = byId('document-list');
  list.replaceChildren(...other.map(file => {
    const row = document.createElement('li');
    const link = openOnDrive(file);
    link.textContent = file.name;
    const mime = document.createElement('p');
    mime.className = 'meta';
    mime.textContent = file.mimeType;
    row.append(link, mime);
    if (file.document) row.append(button('Ler prévia', () => void openDocument(file)));
    if (collectionMode === 'rw') row.append(button('Renomear', () => void renameFile(file)));
    return row;
  }));
  byId('documents').hidden = !other.length;
}

function cancelDocument() {
  documentRequest?.abort();
  documentRequest = undefined;
}

async function openDocument(file: CatalogFile) {
  if (disposed) return;
  documentRequest?.abort();
  const task = new AbortController();
  documentRequest = task;
  byId('document-title').textContent = file.name;
  byId('document-text').textContent = '';
  byId('document-status').textContent = 'Carregando prévia…';
  if (!dialog.open) dialog.showModal();
  try {
    const result = await json(catalogPath('document', { id: file.id }), { signal: task.signal });
    if (documentRequest !== task) return;
    const { text, truncated } = readDocument(result);
    byId('document-text').textContent = text;
    byId('document-status').textContent = truncated ? 'Prévia limitada aos primeiros 64 KiB.' : '';
  } catch (error) {
    if (documentRequest === task) byId('document-status').textContent = errorMessage(error);
  } finally {
    if (documentRequest === task) documentRequest = undefined;
  }
}

// The owner names an image: it is saved with its features, and the next recognitions, here and in the Íris, use it.
// A name accepted from a suggestion (Usar nome sugerido) is a confirmation; a typed one is a correction.
async function teachFile(file: CatalogFile, text: string, confirmed = false) {
  const name = imageNameStem(text);
  if (name.length < 2 || disposed) return;
  const current = files;
  const previous = shaftNames.get(file.id)?.name;
  analysisStatus.textContent = 'Aprendendo ' + name + '…';
  try {
    const blob = await (await request(previewPath(file.id), { headers: { Accept: 'image/*' } })).blob();
    const engine = await import('./iris/engine.mjs');
    const source = sourceStem(file.name);
    const { lesson } = await engine.teach(blob, name, previous ? { previous, previousKind: 'guess', confirmed }
      : { previous: source, previousKind: source ? 'source' : '', confirmed });
    lessonIds.set(file.id, lesson.id);
    if (current !== files || disposed) return;
    shaftNames.set(file.id, { name: lesson.name, kind: 'Aprendido · você ' + (confirmed ? 'confirmou' : 'corrigiu') + ' esta imagem' });
    const card = cards.get(file.id);
    if (card) card.naming.edited = false;
    analysisStatus.textContent = 'Aprendido: ' + lesson.name + '. As próximas imagens parecidas, aqui e na Íris, usam este nome.';
  } catch (error) {
    if (current !== files || disposed) return;
    analysisStatus.textContent = 'Não foi possível aprender: ' + errorMessage(error);
  }
  renderCharacterNames();
  renderImages();
}

async function unteachFile(file: CatalogFile) {
  if (disposed) return;
  const current = files;
  const id = lessonIds.get(file.id);
  if (!id) return;
  await (await import('./iris/learning.mjs')).forgetLesson(id).catch(() => {});
  if (lessonIds.get(file.id) !== id) return;
  lessonIds.delete(file.id);
  if (current !== files || disposed) return;
  shaftNames.delete(file.id);
  const card = cards.get(file.id);
  if (card) card.naming.edited = false;
  analysisStatus.textContent = 'Correção desfeita: a Íris esqueceu o que você ensinou nesta imagem.';
  renderCharacterNames();
  renderImages();
}

async function renameFile(file: CatalogFile, suggested = '') {
  if (collectionMode !== 'rw' || disposed) return;
  const name = window.prompt(suggested ? 'Nome sugerido pela Shaft. Confira e confirme:' : 'Novo nome no Google Drive',
    suggested ? namedFile(file.name, suggested) : file.name);
  if (!name || name === file.name) return;
  const current = files;
  try {
    const updated = await json(catalogPath('rename'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: file.id, name, previousName: file.name }),
    });
    if (current !== files || disposed) return;
    const renamed = readRenamedFile(updated, file.id);
    files.set(file.id, renamed);
    cards.delete(file.id);
    renderImages();
    renderDocuments();
    shaftNames.delete(file.id);
    status.textContent = 'Nome atualizado no Drive.';
    // Keeping the suggested name in the file name is a confirmation of it.
    if (suggested && hintKey(renamed.name).includes(hintKey(imageNameStem(suggested) || suggested))) void teachFile(file, suggested, true);
  } catch (error) {
    if (current === files && !disposed) status.textContent = errorMessage(error);
  }
}

function renderCharacterNames() {
  const names = new Set<string>();
  for (const result of analyzed.values()) {
    for (const { name } of result?.characters ?? []) names.add(name.replaceAll('_', ' '));
  }
  for (const match of shaftNames.values()) if (match?.name) names.add(match.name);
  byId('character-names').replaceChildren(...[...names].sort().slice(0, 500).map(name => {
    const option = document.createElement('option');
    option.value = name;
    return option;
  }));
}

function controls() {
  more.hidden = !nextPage;
  more.disabled = Boolean(listing || search);
  input.disabled = Boolean(listing || search);
  filter.disabled = Boolean(search);
  visualOption.disabled = !vectors.size;
  compare.disabled = Boolean(listing || search) || (!input.files?.length && !publicReference) || !candidates().length;
  const available = analyzed.size > 0;
  const named = [...shaftNames.values()].some(Boolean);
  explicitOption.disabled = !available;
  contentOption.disabled = !available;
  characterOption.disabled = !(available || named) || !characterInput.value.trim();
  sequenceOption.disabled = !sequenceId;
  characterInput.disabled = Boolean(search) || !(available || named);
  modelInput.disabled = tagsInput.disabled = Boolean(search || tagger);
  const incompleteModel = Boolean(modelInput.files?.length) !== Boolean(tagsInput.files?.length);
  analyze.disabled = Boolean(listing || search) || incompleteModel || !toAnalyze().length;
  cancelAnalysis.hidden = !reviewTask;
}

async function load(id: string | undefined, page: string, focusFolder = false) {
  if (disposed) return;
  const task = new AbortController();
  listing = task;
  retry.hidden = true;
  retryListing = () => load(id, page, focusFolder);
  controls();
  status.textContent = page ? 'Carregando mais itens…' : 'Abrindo a pasta do catálogo…';
  const params = { ...(id && { folder: id }), ...(page && { page }) };
  try {
    const reply = await json(catalogPath('files', params), { signal: task.signal });
    if (listing !== task) return;
    const data = readListing(reply);
    renderCollections(data);
    traitsSearch = data.traitsSearch === true;
    folder = data.folder;
    nextPage = data.page;
    for (const file of data.files) files.set(file.id, file);
    updateGroups();
    renderFolders(data.breadcrumbs);
    renderImages();
    renderDocuments();
    byId('catalog').hidden = false;
    status.textContent = '';
    if (focusFolder) filter.focus();
  } catch (error) {
    if (listing !== task) return;
    status.textContent = errorMessage(error);
    retry.hidden = false;
  } finally {
    if (listing === task) {
      listing = undefined;
      controls();
    }
  }
}

function resetComparison() {
  references = undefined;
  vectors = new Map();
  attempted = new Set();
  if (filter.value === 'visual') filter.value = 'all';
  comparison.textContent = '';
}

function openFolder(id?: string) {
  if (disposed) return;
  cancelDocument();
  if (dialog.open) dialog.close();
  online.reset();
  listing?.abort();
  search?.abort();
  search = undefined;
  reviewTask = undefined;
  resetComparison();
  files = new Map();
  cards = new Map();
  selected = new Set();
  analyzed = new Map();
  shaftNames = new Map();
  samples = new Map();
  groups = new Map();
  revealed = new Set();
  reviewFailures = new Set();
  renderCharacterNames();
  sequenceId = undefined;
  analysisStatus.textContent = '';
  nextPage = '';
  filter.value = 'all';
  byId('catalog').hidden = true;
  byId('grid').replaceChildren();
  byId('document-list').replaceChildren();
  return load(id, '', Boolean(id));
}

async function analyzeImages() {
  if (analyze.disabled || disposed) return;
  const task = new AbortController();
  search = reviewTask = task;
  const model = modelInput.files?.[0];
  const tags = tagsInput.files?.[0];
  const withModel = Boolean(model && tags);
  const pending = toAnalyze();
  const batch = [...pending.filter(file => !reviewFailures.has(file.id)),
    ...pending.filter(file => reviewFailures.has(file.id))].slice(0, withModel ? 12 : 36);
  analysisStatus.textContent = withModel ? 'Carregando o modelo local…' : 'Preparando a triagem…';
  controls();
  let failed = 0;
  try {
    if (model && tags && !tagger) {
      const pendingTagger = import('./image-catalog-tagger.mjs').then(module => module.createTagger(model, tags));
      tagger = pendingTagger;
      pendingTagger.catch(() => {
        if (tagger !== pendingTagger) return;
        tagger = undefined;
        if (!disposed) controls();
      });
    }
    const classifier = withModel ? await tagger : null;
    if (search !== task) return;
    const engineModule = recognizing() && batch.some(file => !shaftNames.has(file.id))
      ? await import('./iris/engine.mjs') : null;
    if (search !== task) return;
    const engine = engineModule?.recognition({ signal: task.signal, hints: parseHints(expected.value) });
    for (const [index, file] of batch.entries()) {
      if (search !== task || task.signal.aborted) break;
      analysisStatus.textContent = 'Analisando ' + (index + 1) + ' de ' + batch.length + '…';
      try {
        const classify = classifier && !analyzed.has(file.id);
        const response = await request(previewPath(file.id, Boolean(classify)), {
          signal: task.signal, headers: { Accept: 'image/*' },
        });
        const blob = await response.blob();
        if (search !== task || task.signal.aborted) break;
        if (!samples.has(file.id)) {
          const sample = describeFingerprint(await imageFingerprint(blob));
          if (search !== task || task.signal.aborted) break;
          samples.set(file.id, sample);
        }
        if (engine && !shaftNames.has(file.id)) {
          analysisStatus.textContent = 'Reconhecendo ' + (index + 1) + ' de ' + batch.length + ' (Shaft e fontes online)…';
          const match = await engine.name({ key: file.id, name: file.name }, blob);
          if (search !== task || task.signal.aborted) break;
          shaftNames.set(file.id, match?.name ? match : null);
        }
        if (classify) {
          const views = await classifier.analyzeViews(blob, namingViews, task.signal);
          if (search !== task || task.signal.aborted) break;
          const [full] = views;
          if (full) analyzed.set(file.id, {
            ...full, rating: reviewRating(views), suggestion: suggestedImageName(views),
          });
        }
        reviewFailures.delete(file.id);
      } catch (error) {
        if (task.signal.aborted || search !== task) break;
        reviewFailures.add(file.id);
        failed++;
        if ([401, 403, 429].includes(errorStatus(error))) throw error;
      }
    }
    if (search !== task) return;
    const named = [...shaftNames.values()].filter(match => match && !match.tentative).length;
    const likely = [...shaftNames.values()].filter(match => match?.tentative).length;
    analysisStatus.textContent = (task.signal.aborted ? 'Análise cancelada. ' : 'Lote concluído. ') +
      (shaftNames.size ? 'Personagens: ' + named + (named === 1 ? ' imagem reconhecida' : ' imagens reconhecidas') +
        (likely ? ', ' + likely + (likely === 1 ? ' provável' : ' prováveis') + ' para conferir' : '') +
        ' de ' + shaftNames.size + ' analisadas. ' : '') +
      (recognizing() && !shaftReady ? 'A pasta Illusts ainda não foi lida neste aparelho (abra a Íris para ler): só a busca online foi usada. ' : '') +
      (failed ? failed + ' imagens com falha. ' : '') +
      (toAnalyze().length ? 'Há imagens para analisar ou tentar novamente.' : '');
  } catch (error) {
    if (search === task) analysisStatus.textContent = task.signal.aborted ? 'Análise cancelada.' : errorMessage(error);
  } finally {
    if (search === task) {
      search = reviewTask = undefined;
      updateGroups();
      renderCharacterNames();
      renderImages();
      controls();
    }
  }
}

async function compareImages() {
  if (compare.disabled || disposed) return;
  const source = Array.from(input.files ?? []);
  if (source.length > 3 || source.some(file => file.size > 12 * 1024 ** 2)) {
    comparison.textContent = 'Escolha até três referências de no máximo 12 MiB cada.';
    return;
  }
  const batch = candidates().slice(0, comparisonLimit);
  const task = new AbortController();
  search = task;
  controls();
  comparison.textContent = 'Preparando o modelo visual…';
  try {
    const { visualEmbedder } = await import('./image-catalog-embedding.mjs');
    if (search !== task) return;
    const embed = await visualEmbedder();
    if (search !== task) return;
    let referenceImages: Blob[] = source;
    if (!references && publicReference) {
      referenceImages = [await publicReferenceImage(publicReference, task.signal)];
      if (search !== task) return;
    }
    const referenceVectors = references ?? await Promise.all(referenceImages.map(embed));
    if (search !== task) return;
    references = referenceVectors;
    let done = 0;
    const scan = async (queue: CatalogFile[]) => {
      for (const image of queue) {
        if (search !== task) return;
        try {
          const response = await request(previewPath(image.id), { signal: task.signal, headers: { Accept: 'image/*' } });
          const blob = await response.blob();
          if (search !== task) return;
          const vector = await embed(blob);
          if (search !== task) return;
          vectors.set(image.id, vector);
        } catch {
          if (search !== task) return;
        }
        attempted.add(image.id);
        comparison.textContent = 'Comparando ilustrações… ' + ++done + '/' + batch.length;
      }
    };
    await Promise.all([scan(batch.filter((_, index) => index % 2 === 0)), scan(batch.filter((_, index) => index % 2 === 1))]);
    if (search !== task) return;
    comparison.textContent = vectors.size + ' ilustrações ordenadas por semelhança visual.' +
      (attempted.size > vectors.size ? ' ' + (attempted.size - vectors.size) + ' prévias indisponíveis.' : '') +
      (candidates().length ? ' Há mais imagens carregadas para comparar.' : '');
    if (vectors.size) filter.value = 'visual';
    renderImages();
  } catch {
    if (search === task) comparison.textContent = 'A comparação não pôde ser feita. Confira as referências ou tente novamente.';
  } finally {
    if (search === task) {
      search = undefined;
      controls();
    }
  }
}

input.addEventListener('change', () => {
  publicReference = undefined;
  byId('online-reference').hidden = true;
  resetComparison();
  controls();
  renderImages();
});
const online = mountCharacterReferences(byId, candidate => {
  if (search) return;
  publicReference = candidate;
  input.value = '';
  const text = byId('online-reference');
  text.textContent = 'Referência online selecionada · ' + candidate.title;
  text.hidden = false;
  resetComparison();
  controls();
  renderImages();
  void compareImages();
});
collectionSelect.addEventListener('change', () => {
  collection = collectionSelect.value;
  collectionMode = 'read';
  byId('access').textContent = '';
  void openFolder();
});
dialog.addEventListener('close', () => {
  if (!dialog.open) cancelDocument();
});
filter.addEventListener('change', renderImages);
shield.addEventListener('change', () => {
  if (shield.checked) revealed.clear();
  renderImages();
});
cancelAnalysis.addEventListener('click', () => reviewTask?.abort());
characterInput.addEventListener('input', () => {
  controls();
  if (characterOption.disabled && filter.value === 'character') filter.value = 'all';
  if (!characterOption.disabled) filter.value = 'character';
  renderImages();
});
for (const field of [modelInput, tagsInput, recognize]) field.addEventListener('change', controls);
analysisForm.addEventListener('submit', event => {
  event.preventDefault();
  void analyzeImages();
});
form.addEventListener('submit', event => {
  event.preventDefault();
  void compareImages();
});
more.addEventListener('click', () => void load(folder, nextPage));
retry.addEventListener('click', () => void retryListing?.());
window.addEventListener('pagehide', event => {
  if (!event.persisted) {
    disposed = true;
    listing?.abort();
    search?.abort();
    listing = search = reviewTask = undefined;
    cancelDocument();
    online.dispose();
  }
});
void openFolder();
