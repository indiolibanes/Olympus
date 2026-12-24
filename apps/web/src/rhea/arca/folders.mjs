// Folders inside the Arca. A folder is an encrypted item of kind "folder" with a stable `uid`; other
// items point at it through `folder`, so renaming a folder leaves its contents where they are. The
// server sees none of this: names and structure exist only after decryption in the browser.

export const isFolder = entry => entry.meta?.kind === 'folder' && typeof entry.meta.uid === 'string';

export const folderMap = entries => new Map(entries.filter(isFolder).map(entry => [entry.meta.uid, entry]));

// The chain of folders from the root down to `uid`; a missing parent or a loop ends it.
export function trail(uid, folders) {
  const chain = [];
  const seen = new Set();
  for (let at = uid; at && folders.has(at) && !seen.has(at); at = folders.get(at).meta.folder) {
    seen.add(at);
    chain.unshift(folders.get(at));
  }
  return chain;
}

// Items whose folder no longer exists are shown at the root rather than hidden.
export const folderOf = (entry, folders) => folders.has(entry.meta?.folder) ? entry.meta.folder : '';

export const folderPath = (uid, folders) => trail(uid, folders).map(entry => entry.meta.title).join(' / ');

const fileOf = entry => new Promise((done, failed) => entry.file(done, failed));

async function walk(entry, path, out) {
  if (entry.isFile) { out.push({ file: await fileOf(entry), path }); return; }
  const reader = entry.createReader();
  const next = () => new Promise((done, failed) => reader.readEntries(done, failed));
  // A directory is read in batches until an empty one.
  for (let batch = await next(); batch.length; batch = await next())
    for (const child of batch) await walk(child, [...path, entry.name.slice(0, 120)], out);
}

/** The files of a drop, each with the names of the dropped folders that lead to it. */
export async function droppedFiles(transfer) {
  // Entries must be taken before the first await: the browser empties the list afterwards.
  const entries = Array.from(transfer.items ?? [], item => item.kind === 'file' ? item.webkitGetAsEntry?.() : null);
  const plain = Array.from(transfer.files ?? []);
  if (!entries.some(entry => entry?.isDirectory)) return plain.map(file => ({ file, path: [] }));
  const out = [];
  for (const entry of entries) if (entry) await walk(entry, [], out);
  return out;
}
