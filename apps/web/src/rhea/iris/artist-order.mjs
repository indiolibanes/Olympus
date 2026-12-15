import { descriptionSources } from '../illustration-sources.mjs';
import { DriveError, validId } from '../drive-files.mjs';

export const irisArchiveProperties = id => ({ irisArchive: id });

function publication(file, branch) {
  const isDanbooru = branch === 'Danbooru';
  const ids = new Set();
  for (const source of descriptionSources(file.description)) {
    const { origin, pathname } = new URL(source);
    const id = isDanbooru
      ? (['https://danbooru.donmai.us', 'https://safebooru.donmai.us'].includes(origin) &&
        /^\/posts\/([1-9]\d{0,19})\/?$/.exec(pathname)?.[1])
      : (origin === 'https://www.pixiv.net' &&
        /^\/(?:[a-z]{2}\/)?artworks\/([1-9]\d{0,19})\/?$/.exec(pathname)?.[1]);
    if (id) ids.add(id);
  }
  return ids.size === 1 ? [...ids][0] : null;
}

function legacyBase(name, post) {
  if (name.includes(' [' + post + '].') || new RegExp('^\\d{3,}-Danbooru ' + post + '\\.').test(name)) {
    return name.replace(/^\d{3,}-/, '');
  }
  return name;
}

export function irisOrderBase(file, branch, post = publication(file, branch)) {
  const rank = file.properties?.irisRank;
  if (/^\d{3,}$/.test(rank ?? '') && file.name.startsWith(rank + '-')) return file.name.slice(rank.length + 1);
  return branch === 'Danbooru' && post ? legacyBase(file.name, post) : file.name;
}

export async function irisNameKey(name, description, branch) {
  const post = publication({ description }, branch);
  const base = branch === 'Danbooru' && post ? legacyBase(name, post) : name;
  return digestName(base);
}

async function digestName(base) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(base));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function irisReceiptName(file, expected) {
  if (file.name === expected) return true;
  if (file.properties?.irisArchive !== file.id || !/^\d{3,}$/.test(file.properties?.irisRank ?? '')) return false;
  return ['Danbooru', 'Shaft'].some(branch => {
    const post = publication(file, branch);
    if (!post) return false;
    const original = branch === 'Danbooru' ? legacyBase(expected, post) : expected;
    return file.name === file.properties.irisRank + '-' + original;
  });
}

function plan(files, parent, branch) {
  const entries = [];
  for (const file of files) {
    if (!validId(file.id) || file.trashed || file.parents?.length !== 1 || file.parents[0] !== parent ||
        !/^image\//.test(file.mimeType) || typeof file.name !== 'string' || !file.name ||
        (file.properties?.irisArchive !== file.id && file.appProperties?.rheaUpload !== file.id &&
          file.appProperties?.relayUpload !== file.id &&
          !(file.sha256Checksum && file.appProperties?.irisHash === file.sha256Checksum))) continue;
    const post = publication(file, branch);
    if (post) entries.push({ file, post: BigInt(post), base: irisOrderBase(file, branch, post) });
  }
  const page = base => Number(/_p(\d+)\./i.exec(base)?.[1] ?? 0);
  entries.sort((a, b) => a.post !== b.post ? (a.post > b.post ? -1 : 1) :
    page(a.base) - page(b.base) || (a.file.id < b.file.id ? -1 : 1));
  return entries.flatMap(({ file, base }, index) => {
    const rank = String(index + 1).padStart(3, '0');
    const name = rank + '-' + base;
    return file.name === name && file.properties?.irisRank === rank && file.properties?.irisArchive === file.id
      ? [] : [{ file, base, name, properties: { ...irisArchiveProperties(file.id), irisRank: rank } }];
  });
}

// Always compute from a fresh inventory. Drive applies individual metadata patches,
// so a later pass can finish a partially applied order or detect a concurrent upload.
export async function reconcileIrisOrder({ parent, branch, list, read, write, authorize }, limit = 6) {
  await authorize();
  const files = [];
  const ids = new Set();
  for await (const file of list()) {
    if (ids.has(file.id)) throw new DriveError(503, 'A pasta mudou durante a leitura da ordem da Íris.');
    ids.add(file.id);
    files.push(file);
  }
  const changes = plan(files, parent, branch);
  for (const { file, base, name, properties } of changes.slice(0, limit)) {
    const current = await read(file.id);
    if (current?.id !== file.id || current.trashed || current.parents?.length !== 1 || current.parents[0] !== parent ||
        current.version !== file.version || current.name !== file.name) {
      throw new DriveError(503, 'A pasta mudou durante a organização da Íris. Tente novamente.');
    }
    if (current.capabilities?.canRename === false) throw new DriveError(403, 'O Drive recusou a renumeração da Íris.');
    await authorize();
    properties.irisNameKey = await digestName(base);
    const updated = await write(file.id, { name, properties });
    if (updated?.id !== file.id || updated.trashed || updated.parents?.length !== 1 || updated.parents[0] !== parent ||
        updated.name !== name || updated.properties?.irisRank !== properties.irisRank || updated.properties?.irisArchive !== file.id) {
      throw new DriveError(503, 'O Drive ainda não confirmou a ordem da Íris.');
    }
  }
  // Require a clean pass, including when the last page of edits fits in this call.
  return { complete: changes.length === 0 };
}
