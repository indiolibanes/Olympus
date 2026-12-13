import { apiPath, headerName } from '../../src/rhea/host.mjs';
import { indexedQueue, uploadQueue, withWorkspaceBootstrapLock } from '../../src/rhea/upload-queue.mjs';
import { makeBatch, type Selection } from './catalog';

export interface Session { owner: string; account: string }
type DriveFile = { id: string; name: string; mimeType: string };
export type Job = { id: string; batch: string; owner: string; name: string; path?: string; state: string; error?: string;
  offset: number; size: number; folder?: boolean; remote?: DriveFile; stored?: boolean; data?: File };
type Upload = { id: string; account: string; parent: string | null; name: string; size: number;
  data: File; reservation: string; ticket: string; keepBoth?: boolean };
interface Queue {
  setContext(owner: string | null, account: string | null): Promise<void>;
  add(files: File[], parent: string): Promise<string>;
  retry(item: Job): Promise<void>;
  cancel(item: Job): Promise<void>;
  resume(): void;
}
const archiveName = 'Acervo de assets';
const directory = 'application/vnd.google-apps.folder';

export async function driveStatus(fetcher: typeof fetch = fetch): Promise<Session | null> {
  const response = await http<{ queueOwner?: string; accountId?: string }>(fetcher, 'status');
  return response.queueOwner && response.accountId ? { owner: response.queueOwner, account: response.accountId } : null;
}

async function http<T>(fetcher: typeof fetch, action: string, init?: RequestInit): Promise<T> {
  const response = await fetcher(apiPath(action), { ...init, redirect: 'manual', cache: 'no-store' });
  if (response.type === 'opaqueredirect') throw Object.assign(new Error('Entre novamente na RHEA.'), { status: 401 });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error(data?.error ?? 'A RHEA não respondeu ao pedido.'), { status: response.status, code: data?.code });
  return data as T;
}

export function openCatalog(fetcher: typeof fetch, update: (jobs: Job[]) => void, preview = false) {
  let session: Session | null = null;
  let generation = 0;
  const isOnline = () => navigator.onLine;
  const accountHeader = (account: string) => ({ [headerName('Account')]: account });
  async function verifiedRequest<T>(action: string, account: string, init?: RequestInit) {
    const expected = session;
    const current = await driveStatus(fetcher);
    if (!expected || expected !== session || account !== expected.account ||
        current?.owner !== expected.owner || current?.account !== expected.account)
      throw Object.assign(new Error('A sessão mudou. Confira a conta antes de retomar.'), { status: 401 });
    return http<T>(fetcher, action, {
      ...init, headers: { ...accountHeader(account), ...(init?.headers as Record<string, string>) },
    });
  }
  function post<T>(action: string, account: string, body: object, proof?: Record<string, string>) {
    return verifiedRequest<T>(action, account, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...proof }, body: JSON.stringify(body),
    });
  }
  const api = {
    bootstrap: (account: string) => post<{ folderId: string }>('bootstrap', account, {}),
    folder: (item: Upload) => post('folder', item.account, { name: item.name, parent: item.parent, uploadId: item.id }),
    reserve: (item: Upload) => post('reserve', item.account, {
      name: item.name, size: item.size, mimeType: item.data.type, parent: item.parent,
    }),
    start: (item: Upload) => post('start', item.account, {}, { [headerName('Reservation')]: item.reservation }),
    chunk: (item: Upload, range: string, body?: Blob) => verifiedRequest('chunk', item.account, {
      method: 'PUT', headers: { [headerName('Upload')]: item.ticket, 'Content-Range': range }, body,
    }),
  };
  const key = (value: Session) => JSON.stringify(['asset-catalog', value.owner, value.account]);
  const store = preview ? {
    all: async () => [],
    get: async () => undefined,
    put: async () => {},
    remove: async () => {},
  } : indexedQueue(globalThis.indexedDB);
  // The existing JavaScript queue accepts an explicit parent and calls update
  // with its live jobs. Its inferred types only describe the default arguments.
  const makeQueue = uploadQueue as unknown as (config: {
    api: typeof api; store: typeof store; update(jobs: Job[]): void;
    locks: LockManager; online(): boolean;
  }) => Queue;
  const queue = makeQueue({
    api, store, update(jobs) {
      const owner = session && key(session);
      update(owner ? jobs.filter(job => job.owner === owner) : []);
    }, locks: navigator.locks, online: isOnline,
  });
  const resume = () => queue.resume();
  window.addEventListener('online', resume);
  window.addEventListener('offline', resume);

  async function setSession(next: Session | null) {
    if (session?.owner === next?.owner && session?.account === next?.account) return;
    generation++;
    session = next;
    update([]);
    await queue.setContext(next ? key(next) : null, next?.account ?? null);
  }

  async function child(parent: string, name: string, { account }: Session) {
    async function find() {
      let page = '';
      const exact: DriveFile[] = [];
      do {
        const query = new URLSearchParams({ id: parent, q: name, page });
        const result = await verifiedRequest<{ files: DriveFile[]; page: string }>('files?' + query, account);
        exact.push(...result.files.filter(file => file.name === name));
        page = result.page;
      } while (page);
      if (exact.length > 1 || (exact[0] && exact[0].mimeType !== directory))
        throw new Error('Há um destino ambíguo no Drive · ' + name);
      return exact[0]?.id;
    }
    const existing = await find();
    if (existing) return existing;
    const draft = { parent, name, uploadId: crypto.randomUUID() };
    const created = await post<{file: DriveFile}>('folder', account, draft).catch(async error => {
      if (error.code !== 'name_conflict') throw error;
      const id = await find();
      if (!id) throw error;
      return { file: { id } };
    });
    return created.file.id;
  }
  async function send(project: string, context: string, selection: Selection[]) {
    const batch = makeBatch(project, context, selection);
    const expected = session;
    const version = generation;
    if (!expected) throw new Error('Conecte o Drive na RHEA antes de confirmar.');
    const projectFolder = await withWorkspaceBootstrapLock(navigator.locks, expected.owner, expected.account, async () => {
      const { folderId } = await api.bootstrap(expected.account);
      const archive = await child(folderId, archiveName, expected);
      return child(archive, project, expected);
    });
    if (generation !== version) throw new Error('A conta mudou antes de iniciar o envio.');
    await queue.add(batch.files, projectFolder);
  }
  return { setSession, send, retry: queue.retry, cancel: queue.cancel, dispose() {
    window.removeEventListener('online', resume);
    window.removeEventListener('offline', resume);
    return setSession(null);
  } };
}
