import {
  illustrationBranch, illustrationCollection, illustrationRootName, normalizedFolderName,
} from '../illustration-sources.mjs';

const folderType = 'application/vnd.google-apps.folder';

export async function* illustrationPages(client, query, scan) {
  const seen = new Set();
  let page = '';
  do {
    scan.signal.throwIfAborted();
    if (seen.has(page) || ++scan.pages > 2_000) throw new Error('A listagem do Drive ficou incompleta.');
    seen.add(page);
    const result = await client.list({ ...query, page, bulk: '1' }, scan.signal);
    if (client.account && result.account !== client.account) throw new Error('A conta do Drive mudou durante a leitura do acervo.');
    yield result.files;
    page = result.next;
  } while (page);
}

// Shaft itself has two canonical branches and may still contain loose files from older imports.
export async function metadataReviewFiles(client, folder, { signal, children, onFolder }) {
  const scan = { signal, pages: 0 };
  const pending = [folder];
  const visited = new Set();
  const media = new Map();
  for (const current of pending) {
    signal.throwIfAborted();
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    onFolder(current.path);
    for await (const page of illustrationPages(client, { folder: current.id }, scan)) {
      for (const file of page) {
        if (file.parent !== current.id) continue;
        if (file.mimeType === folderType && (current !== folder || !children || children.has(file.id))) {
          pending.push({ ...file, path: current.path + '/' + file.name });
        } else if (/^(image|video)\//i.test(file.mimeType ?? '')) {
          media.set(file.id, { ...file, path: current.path });
        }
      }
    }
  }
  return [...media.values()];
}

export async function findIllustrationLibrary(client, signal, scan = { signal, pages: 0 }) {
  const candidates = new Map();
  for await (const files of illustrationPages(client, { search: illustrationRootName, kind: 'folder' }, scan)) {
    for (const file of files) {
      if (file.mimeType === folderType && normalizedFolderName(file.name) === normalizedFolderName(illustrationRootName)) {
        candidates.set(file.id, file);
      }
    }
  }
  async function childrenOf(parent, classify) {
    const children = new Map();
    for await (const files of illustrationPages(client, { folder: parent.id, kind: 'folder' }, scan)) {
      for (const file of files) {
        if (file.mimeType !== folderType || file.parent !== parent.id) continue;
        const key = classify(file.name);
        if (!key) continue;
        if (children.has(key) && children.get(key).id !== file.id) {
          throw new Error('Há mais de uma pasta ' + file.name + ' dentro de ' + parent.path + '.');
        }
        children.set(key, { ...file, source: key.split('/')[0], path: parent.path + '/' + file.name });
      }
    }
    return children;
  }
  const libraries = [];
  for (const root of candidates.values()) {
    const children = await childrenOf({ ...root, path: root.name }, illustrationCollection);
    if (children.size) libraries.push({ root, children });
  }
  const shaftIds = new Set(libraries.map(library => library.children.get('Shaft')?.id).filter(Boolean));
  const roots = libraries.filter(library => !shaftIds.has(library.root.parent));
  if (roots.length > 1) throw new Error('Mais de uma pasta Illusts contém coleções de ilustrações.');
  const library = roots[0];
  if (!library) return undefined;
  const { root, children } = library;
  const shaft = children.get('Shaft');
  const branches = new Map([...children].filter(([name]) => name !== 'Shaft'));
  if (shaft) {
    for (const entry of await childrenOf(shaft, name => illustrationBranch([root.name, shaft.name, name]))) {
      branches.set(...entry);
    }
  }
  return { ...library, branches };
}
