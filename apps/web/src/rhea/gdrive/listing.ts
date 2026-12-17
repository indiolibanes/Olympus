export interface Entry {
  id: string;
  name: string;
  parent?: string | null;
  can?: Readonly<Record<string, boolean>>;
  mimeType?: string;
  image?: boolean;
  preview?: boolean;
  starred?: boolean;
  shared?: boolean;
  trashed?: boolean;
  version?: string | null;
  size?: number | null;
  width?: number | null;
  height?: number | null;
  modifiedAt?: string | null;
  createdAt?: string | null;
  source?: string;
}

export interface Collection {
  root: Entry;
  children: ReadonlyMap<string, Entry>;
  branches: ReadonlyMap<string, Entry>;
}

export interface ListingState {
  collection: Collection | null;
  folder: Entry;
  trail: Entry[];
  items: Entry[];
  selected: Set<string>;
  loading: number;
  next: string;
  order: string;
  direction: string;
  kind: string;
  view: string;
  search: string;
}

export interface Client {
  list(params: Record<string, string>, signal?: AbortSignal): Promise<{
    folder?: Entry; files: Entry[]; next?: string;
  }>;
}

interface Dependencies {
  state: ListingState;
  root: Entry;
  client: Client;
  byId(id: string): HTMLElement;
  skeleton(): void;
  paint(): void;
  failure(error: unknown): void;
  setStatus(text: string): void;
}

export const isFolder = (file: Entry) => file.mimeType === 'application/vnd.google-apps.folder';

export function filterFiles(collection: Collection | null, files: Entry[], parent: string) {
  if (!collection) return files;
  const { root, children, branches } = collection;
  if (parent === root.id) {
    const entries = new Set([...children.values()].map(folder => folder.id));
    return files.filter(file => file.parent === parent && entries.has(file.id));
  }
  if (parent === children.get('Shaft')?.id) {
    const sections = new Set([...branches.values()].filter(folder => folder.source === 'Shaft').map(folder => folder.id));
    return files.filter(file => file.parent === parent && sections.has(file.id));
  }
  return files.filter(file => file.parent === parent && (isFolder(file) || file.image || file.mimeType?.startsWith('video/')));
}

export function query(state: ListingState, extra: { page?: string } = {}) {
  const base = { order: state.order, direction: state.direction, kind: state.kind, ...extra };
  if (state.search) return { ...base, search: state.search, ...(state.collection && { within: state.folder.id }) };
  if (state.view) return { ...base, view: state.view };
  return { ...base, folder: state.folder.id };
}

export function createLoader({ state, root, client, byId, skeleton, paint, failure, setStatus }: Dependencies) {
  let controller: AbortController | undefined;
  const collectionFiles = (files: Entry[], parent: string) => filterFiles(state.collection, files, parent);

  async function load({ append = false } = {}) {
    controller?.abort();
    const mine = controller = new AbortController();
    const busy = ++state.loading;
    byId('gd-files').setAttribute('aria-busy', 'true');
    if (!append) {
      state.selected.clear();
      skeleton();
    }
    try {
      const listing = await client.list(query(state, append ? { page: state.next } : {}), mine.signal);
      if (controller !== mine) return;
      if (!append && !state.view && !state.search && listing.folder) {
        state.folder = { id: listing.folder.id, name: listing.folder.name, can: listing.folder.can, parent: listing.folder.parent };
        const last = state.trail.at(-1);
        if (last && last.id === state.folder.id) state.trail[state.trail.length - 1] = { ...last, name: state.trail.length === 1 ? (state.collection?.root ?? root).name : state.folder.name };
      }
      const files = collectionFiles(listing.files, state.folder.id);
      state.items = append ? [...state.items, ...files] : files;
      state.next = listing.next || '';
      paint();
    } catch (error) {
      if (controller === mine) {
        state.items = append ? state.items : [];
        paint();
        setStatus(error instanceof Error ? error.message : 'Falha ao listar arquivos.');
        failure(error);
      }
    } finally {
      if (busy === state.loading) byId('gd-files').removeAttribute('aria-busy');
    }
  }

  return {
    load, collectionFiles,
    cancel() {
      if (!controller) return;
      controller.abort();
      controller = undefined;
      state.loading++;
      byId('gd-files').removeAttribute('aria-busy');
    },
  };
}
