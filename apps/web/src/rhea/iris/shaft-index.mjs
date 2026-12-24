import { findIllustrationLibrary } from '../gdrive/illustration-library.mjs';
import { illustrationRootName } from '../illustration-sources.mjs';
// The illustration index, kept in this browser: one entry per image of the owner's Illusts folder (any depth), with its labels
// (name, embedded metadata, Pixiv tags) and visual features. Updates are incremental: only new or changed files are read.
import { irisTransactions, irisStorageLifetime, requireIrisStorage } from './local-owner.mjs';
import { artworkId } from '../pixiv.mjs';
import { driveClient } from '../gdrive/api.mjs';
import { fingerprintBitmap, fingerprintDistance } from '../image-fingerprint.mjs';
import { describeFingerprint } from '../image-review.mjs';
import { colorProfile, hintGroups, hintKey, matchHinted, matchShaft, nameIndex, parseHints, shaftLabels, suggestNames } from './shaft-match.mjs';
import { embeddedKeywords, embeddedTitle } from './metadata.mjs';
import { lessons } from './learning.mjs';
import { blockedNames, closest, exactLesson, lessonEntry, matchTaught, taughtCertain, taughtMargin, withoutLabels } from './learning-core.mjs';

const maxEntries = 100_000;
// Folders listed and images downloaded at the same time. Recognition itself stays one image at a time.
const listParallel = 10;
const downloadAhead = 10;
const retryDelays = [1000, 3000, 9000];
const profileEdge = 64;

const openTransaction = irisTransactions('iris-shaft', [['entries', { keyPath: 'id' }], 'meta']);

async function transact(store, mode, action) {
  const transaction = await openTransaction(store, mode);
  return new Promise((resolve, reject) => {
    const request = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error ?? irisStorageLifetime.reason);
  });
}

// Read once and kept while nothing is written: typing names searches thousands of entries on every pause.
let cachedEntries = null;
const allEntries = () => irisStorageLifetime.aborted ? Promise.reject(irisStorageLifetime.reason) : cachedEntries ??= transact('entries', 'readonly', store => store.getAll())
  .catch(error => { cachedEntries = null; throw error; });
// What the index already knows about each file: its labels and, when Pixiv was asked, its tags.
export const shaftLabelled = async () => new Map((await allEntries().catch(() => [])).map(entry => [entry.id, entry]));

export async function shaftFingerprints(files) {
  const known = new Map((await allEntries().catch(() => [])).map(entry => [entry.id, entry]));
  const samples = new Map();
  for (const file of files) {
    const entry = known.get(file.id);
    if (entry?.fingerprint && (file.md5 ? file.md5 === entry.md5 : file.version && file.version === entry.version)) {
      samples.set(file.id, describeFingerprint(entry.fingerprint));
    }
  }
  return samples;
}

const putEntry = entry => { cachedEntries = null; return transact('entries', 'readwrite', store => store.put(entry)); };
const removeEntries = ids => { cachedEntries = null;
  return transact('entries', 'readwrite', store => { for (const id of ids) store.delete(id); return null; }); };
const readMeta = () => transact('meta', 'readonly', store => store.get('state'));
const writeMeta = value => transact('meta', 'readwrite', store => store.put(value, 'state'));
export const clearShaft = () => (cachedEntries = null, Promise.all([transact('entries', 'readwrite', store => store.clear()),
  transact('meta', 'readwrite', store => store.clear())]));

// Visual features of one image: the MobileNet embedding, a colour profile of the central area and a fingerprint.
export async function imageFeatures(blob, embed) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = profileEdge;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    // The central 80% holds the figure; margins are usually background.
    const left = bitmap.width * 0.1, top = bitmap.height * 0.1;
    context.drawImage(bitmap, left, top, bitmap.width * 0.8, bitmap.height * 0.8, 0, 0, profileEdge, profileEdge);
    const color = colorProfile(context.getImageData(0, 0, profileEdge, profileEdge).data);
    const fingerprint = fingerprintBitmap(bitmap);
    const vector = embed ? await embed(blob) : null;
    return { color, fingerprint, vector };
  } finally {
    bitmap.close();
  }
}

let embedder;
export const loadEmbedder = () => embedder ??= import('../image-catalog-embedding.mjs').then(module => module.visualEmbedder())
  .catch(error => { embedder = undefined; throw error; });

const fullInterval = 7 * 24 * 3600_000;
const deltaMargin = 10 * 60_000;
const folderType = 'application/vnd.google-apps.folder';

export async function shaftStatus() {
  const [entries, meta] = await Promise.all([allEntries().catch(() => []), readMeta().catch(() => null)]);
  return { total: entries.length, labelled: entries.filter(entry => entry.labels?.length).length,
    pending: entries.filter(entry => entry.pixiv === 'pending').length, updatedAt: meta?.updatedAt ?? null,
    folder: meta?.folder?.name ?? null, resume: meta?.checkpoint ? meta.checkpoint.todo.length : 0,
    checkedAt: meta?.checkedAt ?? null };
}

async function findFolder(client, signal) {
  const library = await findIllustrationLibrary(client, signal);
  if (!library) throw new Error('A pasta ' + illustrationRootName + ' não foi encontrada no Drive conectado.');
  return library.root;
}

const brief = (file, parentName) => ({ id: file.id, name: file.name, version: file.version ?? null, md5: file.md5 ?? null, parentName });

// Many reads at once can make the Drive refuse some of them; those are asked again after a pause.
export async function retrying(task, signal, delays = retryDelays) {
  for (let attempt = 0; ; attempt++) {
    try { return await task(); }
    catch (error) {
      if (attempt >= delays.length || signal?.aborted || error?.name === 'AbortError' ||
          (error?.status && error.status !== 429 && error.status < 500 && error.status !== 0)) throw error;
      await wait(delays[attempt], signal);
    }
  }
}

// Lists folders below `start`, a few at a time, and returns their images. `folders` collects every folder id met.
export async function walk(client, start, folders, signal, onFolder, pick = brief) {
  const images = [];
  const queue = [...start];
  const seen = new Set([...folders.keys(), ...start.map(folder => folder.id)]);
  const read = async current => {
    folders.set(current.id, current.name);
    onFolder?.(current.name, images.length);
    let page = '';
    do {
      signal?.throwIfAborted();
      const listing = await retrying(() => client.list({ folder: current.id, bulk: '1', ...(page && { page }) }, signal), signal);
      for (const file of listing.files ?? []) {
        if (file.mimeType === folderType) {
          if (!seen.has(file.id)) { seen.add(file.id); queue.push({ id: file.id, name: file.name, path: (current.path || current.name) + '/' + file.name }); }
        } else if (file.image && file.preview) images.push(pick(file, current.name, current.path || current.name));
      }
      page = listing.next ?? '';
    } while (page && images.length < maxEntries);
  };
  const running = new Set();
  while (queue.length || running.size) {
    while (queue.length && running.size < listParallel && images.length < maxEntries) {
      const task = read(queue.shift()).finally(() => running.delete(task));
      running.add(task);
    }
    if (!running.size) break;
    await Promise.race(running);
  }
  return images.slice(0, maxEntries);
}

// Everything modified in the Drive since `since`, kept when it sits in an indexed folder. New subfolders are walked.
async function changesSince(client, since, folders, signal, onFolder) {
  const images = [];
  const newFolders = [];
  let page = '';
  do {
    signal?.throwIfAborted();
    const listing = await client.list({ since, bulk: '1', ...(page && { page }) }, signal);
    for (const file of listing.files ?? []) {
      if (!folders.has(file.parent)) continue;
      if (file.mimeType === folderType) { if (!folders.has(file.id)) newFolders.push({ id: file.id, name: file.name }); }
      else if (file.image && file.preview) images.push(brief(file, folders.get(file.parent)));
    }
    page = listing.next ?? '';
  } while (page);
  if (newFolders.length) images.push(...await walk(client, newFolders, folders, signal, onFolder));
  return images;
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

// One scan at a time across tabs: a second tab waits instead of reading the same files.
async function exclusive(task) {
  const name = await requireIrisStorage('iris-shaft');
  if (!navigator.locks?.request) return task();
  return navigator.locks.request(name, { ifAvailable: true }, lock => {
    if (!lock) throw Object.assign(new Error('A leitura do acervo já está em andamento em outra aba.'), { code: 'busy' });
    return task();
  });
}

// Reads only what is new: a checkpoint left by a closed page is resumed first; otherwise the Drive is asked for items
// changed since the last check; once a week the whole folder is listed again to catch moves and deletions.
// The list of files still to read is saved before reading, and each file is saved as soon as it is read.
export function updateShaft({ signal, onProgress = () => {}, full = false } = {}) {
  signal = signal ? AbortSignal.any([signal, irisStorageLifetime]) : irisStorageLifetime;
  return exclusive(async () => {
    const client = driveClient();
    const session = await client.session(signal);
    if (!session.configured) throw new Error('O acesso completo ao Drive não está configurado neste Olympus.');
    if (!session.connected) throw Object.assign(new Error('Autorize o Drive completo em Meu Drive para a Íris ler a pasta Illusts.'), { code: 'connect' });
    const meta = await readMeta().catch(() => null) ?? {};
    const known = new Map((await allEntries()).map(entry => [entry.id, entry]));
    const started = new Date(Date.now() - deltaMargin).toISOString().replace(/\.\d+Z$/, 'Z');
    let todo;
    let mode;
    const folder = await findFolder(client, signal);
    if (meta.folder?.id === folder.id && meta.checkpoint?.todo?.length) {
      ({ todo } = meta.checkpoint);
      mode = 'resume';
    } else {
      const sameFolder = meta.folder?.id === folder.id && Array.isArray(meta.folders);
      const folders = new Map(sameFolder ? meta.folders : []);
      const onFolder = (name, found) => onProgress({ phase: 'list', folder: name, done: found });
      if (full || !sameFolder || !meta.fullScanAt || Date.now() - meta.fullScanAt > fullInterval || !meta.since) {
        folders.clear();
        const files = await walk(client, [{ id: folder.id, name: folder.name }], folders, signal, onFolder);
        const present = new Set(files.map(file => file.id));
        // A listing cut at the limit does not prove that the other files are gone.
        if (files.length < maxEntries) await removeEntries([...known.keys()].filter(id => !present.has(id)));
        todo = files;
        mode = 'full';
        meta.fullScanAt = Date.now();
      } else {
        onProgress({ phase: 'list', folder: 'alterações desde a última leitura', done: 0 });
        todo = await changesSince(client, meta.since, folders, signal, onFolder);
        // Files still waiting for their Pixiv tags are asked again on every check, not only on the weekly full listing.
        const listed = new Set(todo.map(file => file.id));
        for (const entry of known.values()) {
          if (entry.pixiv === 'pending' && !listed.has(entry.id)) {
            todo.push({ id: entry.id, name: entry.name, version: entry.version, md5: entry.md5, parentName: entry.folder });
          }
        }
        mode = 'delta';
      }
      // Only new content is read; a rename or a move keeps the features and refreshes the labels.
      todo = todo.filter(file => {
        const entry = known.get(file.id);
        return !entry || entry.pixiv === 'pending' || entry.name !== file.name || entry.folder !== file.parentName ||
          (file.md5 ? entry.md5 !== file.md5 : entry.version !== file.version);
      });
      Object.assign(meta, { folder: { id: folder.id, name: folder.name }, folders: [...folders], since: started,
        checkpoint: { todo, startedAt: Date.now() } });
      await writeMeta(meta);
    }
    const total = todo.length;
    let embed = null;
    let pixivPaused = false;
    let lastPixiv = 0;
    let fresh = 0;
    const sameAs = (entry, file) => entry && (file.md5 ? entry.md5 === file.md5 : entry.version === file.version);
    // The next downloads start while the current image is analysed.
    const downloads = new Map();
    const download = index => {
      const file = todo[index];
      if (!file || downloads.has(index) || sameAs(known.get(file.id), file)) return;
      const request = retrying(() => client.image(file.id, true, signal), signal);
      request.catch(() => {});
      downloads.set(index, request);
    };
    for (const [index, file] of todo.entries()) {
      signal?.throwIfAborted();
      for (let ahead = index; ahead < index + downloadAhead; ahead++) download(ahead);
      onProgress({ phase: 'index', done: index, total, mode });
      const previous = known.get(file.id) ?? await transact('entries', 'readonly', store => store.get(file.id)).catch(() => null);
      const sameContent = previous && (file.md5 ? previous.md5 === file.md5 : previous.version === file.version);
      try {
        let entry;
        if (sameContent) entry = { ...previous, name: file.name, folder: file.parentName, version: file.version };
        else {
          embed ??= await loadEmbedder();
          const blob = await (downloads.get(index) ?? retrying(() => client.image(file.id, true, signal), signal));
          fresh++;
          const features = await imageFeatures(blob, embed);
          const [title, keywords] = await Promise.all([embeddedTitle(blob).catch(() => ''), embeddedKeywords(blob).catch(() => [])]);
          entry = { id: file.id, version: file.version, md5: file.md5, name: file.name, folder: file.parentName, title, keywords, tags: [],
            vector: features.vector, color: features.color, fingerprint: features.fingerprint };
        }
        const work = artworkId(file.name);
        const ownLabels = shaftLabels(file.name, entry);
        // Pixiv is asked only when the file does not name itself and has no tags yet, never faster than once a second.
        if (work && !ownLabels.length && !entry.tags?.length && !pixivPaused) {
          const delay = lastPixiv + 1100 - Date.now();
          if (delay > 0) await wait(delay, signal);
          lastPixiv = Date.now();
          try {
            const result = await client.pixiv(work, [], signal);
            entry.tags = Array.isArray(result.tags) ? result.tags : [];
            entry.pixiv = 'done';
          } catch (error) {
            if (error?.name === 'AbortError') throw error;
            if (error.status === 429) pixivPaused = true;
            entry.pixiv = 'pending';
          }
        } else entry.pixiv = work && !ownLabels.length && !entry.tags?.length ? 'pending' : 'done';
        entry.labels = shaftLabels(file.name, entry);
        await putEntry(entry);
      } catch (error) {
        if (error?.name === 'AbortError' || signal?.aborted) throw error;
        // One unreadable file does not stop the index.
      }
      downloads.delete(index);
    }
    delete meta.checkpoint;
    meta.updatedAt = meta.checkedAt = Date.now();
    await writeMeta(meta);
    onProgress({ phase: 'done', done: total, total, mode, pixivPaused });
    return { ...await shaftStatus(), pixivPaused, mode, read: fresh, updated: total };
  });
}

// Suggestions for the name being typed, from the labels already in the index. Built once per index state.
let cachedNames = null;
export async function shaftSuggestions(term, exclude = []) {
  const [shaft, taught] = await Promise.all([allEntries().catch(() => []), lessons()]);
  const entries = taught.length ? [...shaft, ...taught.map(lessonEntry)] : shaft;
  if (cachedNames?.source !== shaft || cachedNames?.taught !== taught) cachedNames = { source: shaft, taught, index: nameIndex(entries) };
  return suggestNames(cachedNames.index, term, { exclude });
}

// How many Shaft images each typed name points at (with its other names, when known), for the field's feedback.
export async function shaftHints(hints) {
  const [shaft, taught] = await Promise.all([allEntries().catch(() => []), lessons()]);
  const entries = [...shaft, ...taught.map(lessonEntry)];
  return { indexed: entries.length, groups: hintGroups(hints, entries).map(({ hint, name, kind, entries: found }) =>
    ({ hint, name, kind, count: found.length })) };
}

// The matcher for one operation: the index is read once and the model is loaded only if the index has entries.
// Typed names are tried first; the whole folder is the fallback. When neither is sure, the closest name comes back
// marked tentative: the panels show it for confirmation and never apply it on their own.
export async function shaftMatcher(hints = []) {
  const taught = await lessons();
  const references = taught.map(lessonEntry);
  const indexed = [...(await allEntries().catch(() => [])), ...references].filter(entry => entry.vector);
  const taughtKeys = new Set(taught.map(lesson => lesson.key));
  const entries = indexed.filter(entry => entry.labels?.length);
  const shaftEntries = entries.filter(entry => !entry.lesson);
  const groups = hintGroups(hints, indexed);
  if (!entries.length && !groups.some(group => group.entries.length)) return null;
  const embed = await loadEmbedder();
  return async blob => {
    const query = await imageFeatures(blob, embed);
    // What the owner taught about this very image beats every other source; then images like the ones they taught.
    const exactOwn = exactLesson(query, taught);
    if (exactOwn) return exactOwn;
    const own = matchTaught(query, taught);
    if (own && (own.score >= taughtCertain || own.score >= closest(query, shaftEntries) - taughtMargin)) return own;
    const exact = entry => fingerprintDistance(query.fingerprint, entry.fingerprint, 0.12) <= 0.03;
    const same = entries.filter(exact);
    if (same.length) return matchShaft(query, same, { exact: () => true });
    // Names the owner rejected for images like this one are out of the running.
    const blocked = blockedNames(query, taught);
    const pool = withoutLabels(entries, blocked);
    const allowed = blocked.size ? groups.filter(group => !blocked.has(hintKey(group.name))) : groups;
    const found = matchHinted(query, allowed, indexed, { exact }) ?? (pool.length ? matchShaft(query, pool, { exact }) : null);
    if (found) return taughtKeys.has(hintKey(found.name)) ? { ...found, kind: found.kind.replace(/^Shaft/, 'Aprendido') } : found;
    // Nothing is sure: the closest name from any of them, for the owner to confirm.
    const maybe = [matchTaught(query, taught, { loose: true }), matchHinted(query, allowed, indexed, { exact, loose: true }),
      pool.length ? matchShaft(query, pool, { exact, loose: true }) : null].filter(Boolean).sort((left, right) => right.score - left.score)[0] ?? null;
    return maybe && taughtKeys.has(hintKey(maybe.name)) ? { ...maybe, kind: maybe.kind.replace(/^Shaft/, 'Aprendido') } : maybe;
  };
}
