import { apiPath, headerName } from '../../src/rhea/host.mjs';
import { indexedQueue, withWorkspaceBootstrapLock } from '../../src/rhea/upload-queue.mjs';
import { automaticArchive, type ArchiveTransport, type Journal, type Receipt } from './automatic';

interface Session { owner: string; account: string }
type DriveFile = { id: string; name: string; mimeType: string };
const directory = 'application/vnd.google-apps.folder';

async function http<T>(fetcher: typeof fetch, action: string, init?: RequestInit): Promise<T> {
  const response = await fetcher(apiPath(action), { ...init, redirect: 'manual', cache: 'no-store' });
  if (response.type === 'opaqueredirect') throw Object.assign(new Error('Entre novamente na RHEA.'), { status: 401 });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Object.assign(new Error(data?.error ?? 'A RHEA não respondeu ao pedido.'), { status: response.status, code: data?.code });
  return data as T;
}

export async function openAssetSink(fetcher: typeof fetch, preview: boolean, update: (row: Receipt) => void) {
  const status = () => http<{ queueOwner?: string; accountId?: string }>(fetcher, 'status');
  const { queueOwner, accountId } = await status();
  if (!queueOwner || !accountId) throw new Error('Conecte o Drive na RHEA para receber arquivos.');
  const session: Session = { owner: queueOwner, account: accountId };
  async function verifiedRequest<T>(action: string, init?: RequestInit) {
    const current = await status();
    if (current.queueOwner !== session.owner || current.accountId !== session.account)
      throw Object.assign(new Error('A sessão mudou. Confira a conta antes de retomar.'), { status: 401 });
    const headers = new Headers(init?.headers);
    headers.set(headerName('Account'), session.account);
    return http<T>(fetcher, action, { ...init, headers });
  }
  function post<T>(action: string, body: object, proof?: Record<string, string>) {
    return verifiedRequest<T>(action, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...proof }, body: JSON.stringify(body),
    });
  }
  async function childFolder(parent: string, name: string) {
    const exact: DriveFile[] = [];
    let page = '';
    do {
      const query = new URLSearchParams({ id: parent, q: name, page });
      const listing = await verifiedRequest<{ files: DriveFile[]; page: string }>('files?' + query);
      exact.push(...listing.files.filter(file => file.name === name));
      page = listing.page;
    } while (page);
    if (exact.length > 1 || (exact[0] && exact[0].mimeType !== directory))
      throw new Error('Há um destino ambíguo no Drive · ' + name);
    if (exact[0]) return exact[0].id;
    const { file } = await post<{ file: DriveFile }>('folder', { parent, name, uploadId: crypto.randomUUID() });
    return file.id;
  }

  const transport: ArchiveTransport = {
    async reserve(file, project) {
      const parent = await withWorkspaceBootstrapLock(navigator.locks, session.owner, session.account, async () => {
        const { folderId } = await post<{ folderId: string }>('bootstrap', {});
        return childFolder(await childFolder(folderId, 'Assets'), project);
      });
      return (await post<{ reservation: string }>('reserve', { parent, name: file.name, size: file.size, mimeType: file.type })).reservation;
    },
    start: reservation => post('start', { keepBoth: true }, { [headerName('Reservation')]: reservation }),
    chunk: (ticket, range, body) => verifiedRequest('chunk', {
      method: 'PUT', headers: { [headerName('Upload')]: ticket, 'Content-Range': range }, body,
    }),
  };
  const owner = JSON.stringify(['automatic-assets', session.owner, session.account]);
  const local = new Map<string, Receipt>();
  const journal: Journal = preview ? {
    async get(_owner, id) { return local.get(id); },
    async put(receipt) { local.set(receipt.id, receipt); },
  } : indexedQueue(globalThis.indexedDB);
  return automaticArchive(owner, journal, async (key, run) => await navigator.locks.request('rhea-asset-' + key, run), transport, update);
}
