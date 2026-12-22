export interface CatalogFile {
  id: string;
  name: string;
  mimeType: string;
  image?: boolean;
  document?: boolean;
  preview?: boolean;
  width?: number | null;
  height?: number | null;
  size?: number | null;
  md5?: string;
}

export interface Breadcrumb {
  id: string;
  name: string;
}

interface Collection {
  key: string;
  name: string;
  mode: 'read' | 'rw';
}

interface CatalogListing {
  files: CatalogFile[];
  breadcrumbs: Breadcrumb[];
  folder: string;
  page: string;
  collection?: string;
  collections?: Collection[];
  traitsSearch?: boolean;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function breadcrumb(value: unknown): value is Breadcrumb {
  return record(value) && typeof value.id === 'string' && value.id.length > 0 && typeof value.name === 'string';
}

function catalogFile(value: unknown): value is CatalogFile {
  return record(value) && breadcrumb(value) && typeof value.mimeType === 'string' &&
    [value.image, value.document, value.preview].every(flag => flag === undefined || typeof flag === 'boolean') &&
    [value.width, value.height, value.size].every(size => size == null || typeof size === 'number') &&
    (value.md5 === undefined || typeof value.md5 === 'string');
}

function collection(value: unknown): value is Collection {
  return record(value) && typeof value.key === 'string' && typeof value.name === 'string' &&
    (value.mode === 'read' || value.mode === 'rw');
}

function invalid(): never {
  throw new Error('O Olympus respondeu de forma inesperada.');
}

export function readListing(reply: unknown): CatalogListing {
  if (!record(reply) || !Array.isArray(reply.breadcrumbs) || !reply.breadcrumbs.every(breadcrumb) ||
      !Array.isArray(reply.files) || !reply.files.every(catalogFile) || typeof reply.page !== 'string' ||
      (reply.traitsSearch !== undefined && typeof reply.traitsSearch !== 'boolean')) invalid();
  const current = reply.breadcrumbs.at(-1);
  if (!current) invalid();

  const { collection: key, collections } = reply;
  if (collections !== undefined &&
      (!Array.isArray(collections) || !collections.every(collection) ||
        (collections.length && !collections.some(item => item.key === key)))) invalid();
  if (key !== undefined && typeof key !== 'string') invalid();
  return {
    files: reply.files, breadcrumbs: reply.breadcrumbs, folder: current.id, page: reply.page,
    collection: key, collections, traitsSearch: reply.traitsSearch,
  };
}

export function readDocument(reply: unknown) {
  if (!record(reply) || typeof reply.text !== 'string' || typeof reply.truncated !== 'boolean') invalid();
  return { text: reply.text, truncated: reply.truncated };
}

export function readRenamedFile(reply: unknown, id: string): CatalogFile {
  if (!record(reply) || !catalogFile(reply.file) || reply.file.id !== id) invalid();
  return reply.file;
}
