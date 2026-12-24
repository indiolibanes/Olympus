import { duplicateGroups } from '../image-catalog.mjs';
import { fingerprintDistance, imageFingerprint } from '../image-fingerprint.mjs';
import { describeFingerprint, reviewDuplicates } from '../image-review.mjs';
import { shaftFingerprints } from '../iris/shaft-index.mjs';
import { illustrationCollections, normalizedFolderName } from '../illustration-sources.mjs';
import { findIllustrationLibrary, illustrationPages } from './illustration-library.mjs';

const sourceOrder = new Map(['Portfolio', 'Pixiv', 'Shaft', 'Danbooru'].map((name, index) => [name, index]));
const folderType = 'application/vnd.google-apps.folder';
const maxImages = 100_000;
const visual = file => file.preview && file.mimeType !== 'image/gif';
const dimensions = file => file.width && file.height;
const pixels = file => dimensions(file) ? file.width * file.height : 0;
const isPng = file => file.mimeType === 'image/png';
// Pixiv and Shaft originals always outrank a Danbooru repost, even a larger one.
const demoted = (file, files) => file.source === 'Danbooru' && files.some(other => other.source === 'Pixiv' || other.source === 'Shaft');
const crossSource = files => new Set(files.map(file => file.source)).size > 1;

async function listImages(client, roots, scan, onStep) {
  const queue = [...roots];
  const folders = new Map();
  const images = new Map();
  for (const folder of queue) {
    if (folders.has(folder.id)) {
      if (folders.get(folder.id) === folder.source) continue;
      throw new Error('As coleções de Illusts precisam ter árvores separadas.');
    }
    folders.set(folder.id, folder.source);
    onStep('Lendo ' + folder.path + ' · ' + images.size + ' imagens encontradas…');
    for await (const files of illustrationPages(client, { folder: folder.id }, scan)) {
      for (const file of files) {
        if (file.parent !== folder.id) continue;
        if (file.mimeType === folderType) {
          const pixivArchive = folder.pixivArchive || normalizedFolderName(file.name) === 'pixiv';
          queue.push({ ...file, source: folder.source, pixivArchive, path: folder.path + '/' + file.name });
        } else if (file.image && !images.has(file.id)) {
          if (images.size >= maxImages) throw new Error('A coleção passou de 100.000 imagens. Nenhum arquivo foi alterado.');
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
    if ((a.source === 'Portfolio') !== (b.source === 'Portfolio')) {
      return Number(b.source === 'Portfolio') - Number(a.source === 'Portfolio');
    }
    if (Boolean(a.starred) !== Boolean(b.starred)) return Number(Boolean(b.starred)) - Number(Boolean(a.starred));
    if (a.source !== b.source) return sourceOrder.get(a.source) - sourceOrder.get(b.source);
    return a.id.localeCompare(b.id);
  });
  if (demoted(ranked[0], files)) {
    const preferred = ranked.findIndex(file => !demoted(file, files));
    ranked.unshift(...ranked.splice(preferred, 1));
  }
  const [keeper, runnerUp] = ranked;
  const reason = exact ? 'Mesmo conteúdo (MD5 e tamanho)'
    : keeper.source !== 'Portfolio' && ranked.some(file => demoted(file, files) && pixels(file) > pixels(keeper))
      ? 'Prioridade Shaft/Pixiv sobre Danbooru · a cópia do Danbooru é maior'
    : pixels(keeper) > pixels(runnerUp) ? 'Maior resolução'
      : isPng(keeper) && !isPng(runnerUp) ? 'PNG na mesma resolução'
        : keeper.source === 'Portfolio' && runnerUp.source !== 'Portfolio' ? 'Qualidade equivalente · origem direta do artista'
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

export async function scanIllustrationDuplicates(client, { signal, onStep, fingerprint = imageFingerprint, cached = shaftFingerprints }) {
  const scan = { signal, pages: 0 };
  onStep('Localizando o acervo Illusts…');
  const library = await findIllustrationLibrary(client, signal, scan);
  if (!library) return { missingRoot: true, rows: [], total: 0, skipped: 0 };
  const images = await listImages(client, library.branches.values(), scan, onStep);
  const populated = new Set(images.map(file => file.source));
  const missing = illustrationCollections.filter(source => !populated.has(source));
  const summary = { rootId: library.root.id, total: images.length, missing };
  if (populated.size < 2) return { ...summary, rows: [], skipped: 0 };

  const groups = groupCopies(images);
  const representatives = groups.map(group => bestCopy(group, true).keeper);

  const queue = representatives.filter(visual);
  const samples = await cached(queue);
  let skipped = representatives.length - queue.length;
  for (const [index, file] of queue.entries()) {
    signal.throwIfAborted();
    onStep('Comparando imagens · ' + (index + 1) + ' de ' + queue.length + '…');
    if (samples.has(file.id)) continue;
    try {
      samples.set(file.id, describeFingerprint(await fingerprint(await client.image(file.id, false, signal))));
    } catch (error) {
      signal.throwIfAborted();
      if ([0, 401, 429, 503].includes(error.status)) throw error;
      skipped++;
    }
  }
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
