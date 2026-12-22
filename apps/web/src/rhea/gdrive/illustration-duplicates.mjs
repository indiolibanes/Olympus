import { duplicateGroups } from '../image-catalog.mjs';
import { fingerprintDistance, imageFingerprint } from '../image-fingerprint.mjs';
import { describeFingerprint, reviewDuplicates } from '../image-review.mjs';
import { shaftFingerprints } from '../iris/shaft-index.mjs';
import { illustrationCollections, normalizedFolderName } from '../illustration-sources.mjs';
import { fingerprintCache } from './fingerprint-cache.mjs';
import { findIllustrationLibrary, illustrationPages } from './illustration-library.mjs';

const sourceOrder = new Map(['Portfolio', 'Pixiv', 'Shaft', 'Danbooru'].map((name, index) => [name, index]));
const folderType = 'application/vnd.google-apps.folder';
const maxImages = 20_000;
const lanes = 6;
const retryDelays = [2_000, 5_000, 15_000];
// A portfolio original comes from the artist; then Pixiv (Shaft is its download folder); Danbooru is a repost.
const originRank = { Portfolio: 0, Pixiv: 1, Shaft: 1, Danbooru: 2 };
const visual = file => file.preview && file.mimeType !== 'image/gif';
const dimensions = file => file.width && file.height;
const pixels = file => dimensions(file) ? file.width * file.height : 0;
const isPng = file => file.mimeType === 'image/png';
const crossSource = files => new Set(files.map(file => file.source)).size > 1;

const browserNetwork = {
  offline: () => globalThis.navigator?.onLine === false,
  restored: signal => new Promise((resolve, reject) => {
    const done = () => { signal.removeEventListener('abort', stop); resolve(); };
    const stop = () => { globalThis.removeEventListener('online', done); reject(signal.reason); };
    globalThis.addEventListener('online', done, { once: true });
    signal.addEventListener('abort', stop, { once: true });
  }),
};

const pause = (ms, signal) => new Promise((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});

// A lost connection or a busy Drive delays the review instead of discarding it.
async function steady(task, { signal, onStep, delays, network }) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await task();
    } catch (error) {
      signal.throwIfAborted();
      if (error.status === 0 && network.offline()) {
        onStep('Sem conexão. A comparação continua quando a rede voltar.');
        await network.restored(signal);
        attempt = -1;
        continue;
      }
      if (![0, 429, 503].includes(error.status) || attempt >= delays.length) throw error;
      onStep('O Drive não respondeu. Nova tentativa em instantes…');
      await pause(delays[attempt], signal);
    }
  }
}

// Runs a few reads at a time, keeping the result order. The first failure stops the others.
async function inLanes(items, signal, task) {
  const stop = new AbortController();
  const combined = AbortSignal.any([signal, stop.signal]);
  const results = new Array(items.length);
  let next = 0;
  let failure;
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, async () => {
    while (next < items.length && !combined.aborted) {
      const index = next++;
      try {
        results[index] = await task(items[index], combined);
      } catch (error) {
        failure ??= { error };
        stop.abort();
      }
    }
  }));
  signal.throwIfAborted();
  if (failure) throw failure.error;
  return results;
}

async function listImages(client, roots, scan, onStep) {
  const folders = new Map();
  const images = new Map();
  // One depth at a time, so sibling folders are read together and the images keep a stable order.
  let level = [...roots];
  while (level.length) {
    const unseen = level.filter(folder => {
      if (folders.has(folder.id)) {
        if (folders.get(folder.id) === folder.source) return false;
        throw new Error('As coleções de Illusts precisam ter árvores separadas.');
      }
      folders.set(folder.id, folder.source);
      return true;
    });
    const listed = await inLanes(unseen, scan.signal, async (folder, signal) => {
      onStep('Lendo ' + folder.path + ' · ' + images.size + ' imagens encontradas…');
      const found = [];
      for await (const files of illustrationPages(client, { folder: folder.id }, { signal, get pages() { return scan.pages; }, set pages(value) { scan.pages = value; } })) {
        found.push(...files);
      }
      return found;
    });
    level = [];
    for (const [index, folder] of unseen.entries()) {
      for (const file of listed[index]) {
        if (file.parent !== folder.id) continue;
        if (file.mimeType === folderType) {
          const pixivArchive = folder.pixivArchive || normalizedFolderName(file.name) === 'pixiv';
          level.push({ ...file, source: folder.source, pixivArchive, path: folder.path + '/' + file.name });
        } else if (file.image && !images.has(file.id)) {
          if (images.size >= maxImages) throw new Error('A coleção passou de 20.000 imagens. Nenhum arquivo foi alterado.');
          const fromPixivZip = folder.pixivArchive && /^danbooru-[1-9]\d* .+[\s_]p\d+\.[a-z0-9]+$/i.test(file.name);
          images.set(file.id, { ...file, source: fromPixivZip ? 'Pixiv' : folder.source, path: folder.path });
        }
      }
    }
  }
  return [...images.values()];
}

function bestCopy(files, exact) {
  const ranked = [...files].sort((a, b) => {
    if (!exact) {
      if (pixels(a) !== pixels(b)) return pixels(b) - pixels(a);
      if (isPng(a) !== isPng(b)) return Number(isPng(b)) - Number(isPng(a));
    }
    if (originRank[a.source] !== originRank[b.source]) return originRank[a.source] - originRank[b.source];
    if (Boolean(a.starred) !== Boolean(b.starred)) return Number(Boolean(b.starred)) - Number(Boolean(a.starred));
    if (a.source !== b.source) return sourceOrder.get(a.source) - sourceOrder.get(b.source);
    return a.id.localeCompare(b.id);
  });
  const [keeper, runnerUp] = ranked;
  const reason = exact ? 'Mesmo conteúdo (MD5 e tamanho)'
    : pixels(keeper) > pixels(runnerUp) ? 'Maior resolução'
      : isPng(keeper) && !isPng(runnerUp) ? 'PNG na mesma resolução'
        : keeper.source === 'Portfolio' && runnerUp.source !== 'Portfolio' ? 'Qualidade equivalente · origem direta do artista'
          : originRank[keeper.source] === 1 && runnerUp.source === 'Danbooru' ? 'Qualidade equivalente · preferência ao Pixiv'
            : 'Qualidade equivalente pelos dados do Drive';
  return { keeper, copies: ranked.slice(1), exact, reason };
}

function groupCopies(images) {
  const groups = duplicateGroups(images);
  const copies = new Map();
  for (const image of images) {
    const key = groups.get(image.id) ?? image.id;
    if (!copies.has(key)) copies.set(key, []);
    copies.get(key).push(image);
  }
  return [...copies.values()];
}

function planGroups(groups, samples) {
  const representatives = groups.map(group => bestCopy(group, true).keeper);
  const matches = reviewDuplicates(representatives, samples);
  const related = new Map();
  groups.forEach((group, index) => {
    const { id } = representatives[index];
    const key = matches.get(id)?.anchor ?? id;
    if (!related.has(key)) related.set(key, []);
    related.get(key).push(group);
  });

  const rows = [];
  for (const relatedGroups of related.values()) {
    const files = relatedGroups.flat();
    if (!crossSource(files)) continue;
    if (relatedGroups.length > 1 && files.every(dimensions)) {
      const row = bestCopy(files, false);
      const keeper = samples.get(row.keeper.id);
      if (keeper && relatedGroups.every(group => {
        if (group.includes(row.keeper)) return true;
        const sample = samples.get(bestCopy(group, true).keeper.id);
        return sample && fingerprintDistance(keeper, sample, 0.075) <= 0.023;
      })) {
        rows.push(row);
        continue;
      }
    }
    for (const exact of relatedGroups.filter(crossSource)) rows.push(bestCopy(exact, true));
  }
  return rows.sort((a, b) => Number(b.exact) - Number(a.exact) || a.keeper.name.localeCompare(b.keeper.name));
}

export async function scanIllustrationDuplicates(client, {
  signal, onStep, fingerprint = imageFingerprint, cached = shaftFingerprints, cache = fingerprintCache,
  network = browserNetwork, delays = retryDelays,
}) {
  const scan = { signal, pages: 0 };
  const retry = { signal, onStep, delays, network };
  const reader = {
    get account() { return client.account; },
    list: (query, listSignal) => steady(() => client.list(query, listSignal), { ...retry, signal: listSignal }),
  };
  onStep('Localizando o acervo Illusts…');
  const library = await findIllustrationLibrary(reader, signal, scan);
  if (!library) return { missingRoot: true, rows: [], total: 0, skipped: 0 };
  const images = await listImages(reader, library.branches.values(), scan, onStep);
  const populated = new Set(images.map(file => file.source));
  const missing = illustrationCollections.filter(source => !populated.has(source));
  const summary = { rootId: library.root.id, total: images.length, missing };
  if (populated.size < 2) return { ...summary, rows: [], skipped: 0 };

  const groups = groupCopies(images);
  const representatives = groups.map(group => bestCopy(group, true).keeper);

  const queue = representatives.filter(visual);
  const account = client.account;
  const samples = await cached(queue);
  for (const [id, stored] of await cache.read(account, queue.filter(file => !samples.has(file.id)))) {
    samples.set(id, describeFingerprint(stored));
  }
  let skipped = representatives.length - queue.length;
  let done = samples.size;
  await inLanes(queue.filter(file => !samples.has(file.id)), signal, async (file, laneSignal) => {
    try {
      const blob = await steady(() => client.image(file.id, false, laneSignal), { ...retry, signal: laneSignal });
      const found = await fingerprint(blob);
      samples.set(file.id, describeFingerprint(found));
      await cache.write(account, file, found);
    } catch (error) {
      laneSignal.throwIfAborted();
      if ([0, 401, 429, 503].includes(error.status)) throw error;
      skipped++;
    }
    onStep('Comparando imagens · ' + (++done) + ' de ' + queue.length + '…');
  });
  return { ...summary, rows: planGroups(groups, samples), skipped };
}

export async function trashIllustrationDuplicates(client, rootId, rows, { signal, onStep, onResult, verifyScope = () => {} }) {
  const total = rows.reduce((sum, row) => sum + row.copies.length, 0);
  let done = 0;
  for (const { keeper, copies } of rows) {
    let retained = keeper;
    for (const copy of copies) {
      signal.throwIfAborted();
      verifyScope();
      onStep('Preservando origens e verificando cópias · ' + (++done) + ' de ' + total + '…');
      let outcome;
      try {
        outcome = await client.trashDuplicate(copy, retained, rootId);
      } catch (error) {
        await onResult({ file: copy, error });
        if ([0, 401, 429, 502, 503].includes(error.status)) return;
        continue;
      }
      if (outcome.file?.id !== copy.id || !outcome.file.trashed || outcome.keeper?.id !== retained.id || !outcome.keeper.version) {
        await onResult({ file: copy, error: new Error('O Drive não confirmou a preservação da cópia e de suas origens.') });
        return;
      }
      retained = outcome.keeper;
      await onResult({ file: outcome.file });
    }
  }
}
