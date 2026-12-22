import type { Listing, mountListing } from './CloudListing';

interface Folder { id: string; name: string }
interface FileEntry extends Folder {
  mimeType?: string;
  modifiedAt?: string | null;
  size?: number | string | null;
  version?: string | null;
}
interface Page {
  account: string;
  name?: string;
  folder?: Folder | null;
  files: FileEntry[];
  next?: string;
}
interface LocationState { data: Page; trail: Folder[]; search: string; page: string }
interface Rename { account: string; folder: string; fileId: string; version: string; name: string }
interface Selection extends Rename { origin: string }
interface Movement extends Rename { destination: string }
interface Ports {
  apiPath(action: string): string;
  fileKind(file: FileEntry): string;
  formatSize(bytes: number | string): string;
  kindLabel(kind: string): string;
  shortDate(value?: string | null): string;
  recordActivity(scope: 'drive', account: string, action: { id: string; at: number; type: 'move' },
    receipt: { key: string; at: number; name: string; fromId: string; toId: string;
      from: string; to: string; result: 'failed' | 'confirmed'; note?: string }): Promise<void>;
}

const unavailable = 'Não foi possível consultar o Meu Drive.';
const message = (error: unknown) => error instanceof Error ? error.message : unavailable;
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}
function entry(value: unknown): value is FileEntry {
  return object(value) && typeof value.id === 'string' && typeof value.name === 'string'
    && (value.mimeType == null || typeof value.mimeType === 'string')
    && (value.modifiedAt == null || typeof value.modifiedAt === 'string')
    && (value.size == null || typeof value.size === 'string' || typeof value.size === 'number')
    && (value.version == null || typeof value.version === 'string');
}
function connected(value: Record<string, unknown>): value is Record<string, unknown> & Page {
  return value.connected === true && typeof value.account === 'string' && !!value.account && Array.isArray(value.files)
    && value.files.every(entry) && (value.folder == null || entry(value.folder))
    && (value.name == null || typeof value.name === 'string')
    && (value.next == null || typeof value.next === 'string');
}

function byId<T extends HTMLElement>(id: string, type: { new(): T }): T {
  const node = document.getElementById('cloud-' + id);
  if (!(node instanceof type)) throw new Error('Missing cloud-' + id);
  return node;
}

export function startDisclosure({ apiPath, fileKind, kindLabel, shortDate, formatSize, recordActivity }: Ports) {
  const panel = document.getElementById('cloud-browser');
  if (!(panel instanceof HTMLDetailsElement)) throw new Error('Missing cloud-browser');
  const status = byId('status', HTMLElement);
  const explorer = byId('explorer', HTMLElement);
  const listing = byId('items', HTMLUListElement);
  const breadcrumbs = byId('trail', HTMLElement);
  const next = byId('next', HTMLButtonElement);
  const connect = byId('connect', HTMLAnchorElement);
  const disconnect = byId('disconnect', HTMLButtonElement);
  const retry = byId('retry', HTMLButtonElement);
  const move = byId('move', HTMLButtonElement);
  const cancel = byId('cancel', HTMLButtonElement);
  const selection = byId('selection', HTMLElement);
  const bar = byId('bar', HTMLElement);
  const dialog = byId('dialog', HTMLDialogElement);
  const form = byId('search', HTMLFormElement);
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const root = { id: 'root', name: 'Meu Drive' };
  let current: LocationState | undefined;
  let selected: Selection | undefined;
  let view: ReturnType<typeof mountListing> | undefined;
  let generation = 0;
  let writing = false;

  async function request(action: '' | '-disconnect' | '-rename' | '-move',
    { query, body }: { query?: Record<string, string>; body?: object } = {}) {
    const url = apiPath('mobile-drive' + action) + (query ? '?' + new URLSearchParams(query) : '');
    const response = await fetch(url, body === undefined ? { signal } : {
      signal,
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => null);
    const data = object(json) ? json : null;
    if (!action && (data?.configured === false || (response.status === 404 && !json) || response.status === 405)) {
      return { configured: false, connected: false };
    }
    if (response.redirected || response.status === 401) {
      throw new Error('Sua sessão expirou. Entre novamente no Olympus e verifique a conexão.');
    }
    if (response.status === 403) throw new Error('Esta sessão não tem acesso ao Meu Drive.');
    if (!response.ok || !data) throw new Error(typeof data?.error === 'string' && data.error || unavailable);
    return data;
  }

  // One dialog for both questions (new name, move confirmation). Resolves to the typed name, true, or null.
  function ask({ title, note, name, confirm }: { title: string; note: string; name?: string; confirm: string }) {
    const field = byId('dialog-field', HTMLElement);
    const input = byId('dialog-name', HTMLInputElement);
    byId('dialog-title', HTMLElement).textContent = title;
    byId('dialog-note', HTMLElement).textContent = note;
    byId('dialog-confirm', HTMLElement).textContent = confirm;
    field.hidden = name === undefined;
    input.required = name !== undefined;
    input.value = name ?? '';
    return new Promise<string | true | null>(resolve => {
      dialog.addEventListener('close', () => {
        resolve(dialog.returnValue === 'ok' ? (name === undefined ? true : input.value.trim()) : null);
      }, { once: true, signal });
      dialog.returnValue = '';
      dialog.showModal();
      if (name !== undefined) { input.focus(); input.select(); }
    });
  }

  function renderSelection() {
    bar.hidden = selection.hidden = cancel.hidden = !selected;
    selection.textContent = selected ? 'Para mover: ' + selected.name : '';
    move.hidden = !selected || !current?.data.folder || current.data.folder.id === selected.folder;
    move.disabled = cancel.disabled = writing;
    view?.select(selected?.fileId);
  }

  async function write(command: { action: '-rename'; body: Rename } |
    { action: '-move'; body: Movement; from: string; to: string }) {
    if (writing || signal.aborted) return;
    const { action, body } = command;
    const generationAtStart = generation;
    writing = true;
    renderSelection();
    let failure: string | undefined;
    try {
      await request(action, { body });
      if (action === '-move') selected = undefined;
      if (generationAtStart === generation && current) await load(current.trail, current.search, current.page);
    } catch (error) {
      failure = message(error);
      if (generationAtStart === generation) status.textContent = failure;
    } finally {
      // An abort ends the page lifetime with the server outcome unknown: record no receipt.
      if (command.action === '-move' && !(failure !== undefined && signal.aborted)) {
        const at = Date.now();
        await recordActivity('drive', body.account, { id: crypto.randomUUID(), at, type: 'move' }, {
          key: body.fileId, at, name: body.name, fromId: body.folder, toId: command.body.destination,
          from: command.from, to: command.to, result: failure !== undefined ? 'failed' : 'confirmed', note: failure,
        }).catch(() => { if (!signal.aborted) status.textContent += ' O navegador não conseguiu guardar o histórico.'; });
      }
      writing = false;
      if (!signal.aborted) renderSelection();
    }
  }

  function skeleton() {
    const rows = [];
    for (let index = 0; index < 5; index += 1) {
      const row = document.createElement('li');
      row.className = 'fx-skeleton';
      row.setAttribute('aria-hidden', 'true');
      row.append(document.createElement('span'), document.createElement('span'));
      rows.push(row);
    }
    listing.replaceChildren(...rows);
  }

  function row(item: FileEntry, data: Page, trail: Folder[]): Listing['rows'][number] {
    const directory = item.mimeType === 'application/vnd.google-apps.folder';
    const kind = fileKind(item);
    const meta = [kindLabel(kind), item.size != null && !directory ? formatSize(item.size) : '',
      shortDate(item.modifiedAt)].filter(Boolean).join(' · ');
    const result = { id: item.id, name: item.name, kind, meta,
      open: directory ? () => load([...trail, item]) : undefined };
    const { folder } = data;
    if (!folder || !item.version) return result;
    const target = { account: data.account, folder: folder.id, fileId: item.id, version: item.version };
    async function rename() {
      if (writing) return;
      const name = await ask({ title: 'Renomear no Google Drive', note: kindLabel(kind) + ' · ' + item.name,
        name: item.name, confirm: 'Renomear' });
      if (typeof name === 'string' && name && name !== item.name) {
        void write({ action: '-rename', body: { ...target, name } });
      }
    }
    const pick = directory || item.mimeType === 'application/vnd.google-apps.shortcut' ? undefined : () => {
      if (writing) return;
      selected = selected?.fileId === item.id ? undefined : {
        ...target, name: item.name, origin: folder.name ?? folder.id,
      };
      renderSelection();
    };
    return { ...result, rename, pick };
  }

  async function load(trail: Folder[] = [root], search = '', page = '') {
    const pending = ++generation;
    const parent = trail.at(-1) ?? root;
    view?.unmount();
    view = undefined;
    current = undefined;
    next.hidden = retry.hidden = true;
    skeleton();
    breadcrumbs.replaceChildren();
    renderSelection();
    status.textContent = 'Consultando o Meu Drive…';
    try {
      const data = await request('', { query: { list: '1', folder: parent.id, search, page } });
      if (pending !== generation) return;
      if (selected && selected.account !== data.account) {
        selected = undefined;
        renderSelection();
      }
      connect.hidden = !!data.connected || data.configured === false;
      explorer.hidden = disconnect.hidden = !data.connected;
      document.dispatchEvent(new CustomEvent('rhea:activity-account', { detail: { account: data.connected ? data.account : '' } }));
      if (!data.connected) {
        listing.replaceChildren();
        selected = undefined;
        renderSelection();
        retry.hidden = data.configured !== false;
        status.textContent = data.configured === false
          ? 'O Drive completo precisa ser configurado neste workspace. Use a pasta Horologiarius RHEA abaixo enquanto isso.'
          : 'Autorize o acesso ao Meu Drive para abrir pastas que já existem na conta.';
        return;
      }
      if (!connected(data)) throw new Error(unavailable);
      // Some browsers cache a failed module import until the next page load.
      const { mountListing } = await import('./CloudListing').catch(() => {
        throw new Error('Não foi possível exibir os arquivos do Meu Drive. Tente novamente. Se o problema persistir, recarregue a página.');
      });
      if (pending !== generation) return;
      current = { data, trail, search, page };
      const activeTrail = search ? [root] : trail;
      status.textContent = (search ? 'Busca por “' + search + '”' : parent.name) +
        (data.name ? ' · ' + data.name : '') + (data.files.length ? '' : ' · Nenhum item nesta página');
      view = mountListing(listing, breadcrumbs, {
        search,
        trail: activeTrail.map((item, i) => ({ name: item.name, open: () => load(activeTrail.slice(0, i + 1)) })),
        rows: data.files.map(item => row(item, data, activeTrail)),
      }, selected?.fileId);
      next.hidden = !data.next;
      renderSelection();
    } catch (error) {
      if (pending !== generation) return;
      listing.replaceChildren();
      explorer.hidden = connect.hidden = disconnect.hidden = true;
      retry.hidden = false;
      status.textContent = message(error);
    }
  }

  retry.addEventListener('click', () => void load(), { signal });
  next.addEventListener('click', () => {
    if (current) void load(current.trail, current.search, current.data.next);
  }, { signal });
  panel.addEventListener('toggle', () => {
    if (!panel.open || current) return;
    if (!outcome || outcome === 'connected') void load();
    outcome = null;
  }, { signal });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const search = String(new FormData(form).get('name') ?? '').trim();
    if (search) void load([root], search);
  }, { signal });
  disconnect.addEventListener('click', async () => {
    if (writing) return;
    writing = true;
    disconnect.disabled = true;
    try {
      await request('-disconnect', { body: {} });
      selected = undefined;
      if (!signal.aborted) await load();
    } catch (error) {
      if (!signal.aborted) status.textContent = message(error);
    } finally {
      if (!signal.aborted) {
        disconnect.disabled = writing = false;
        renderSelection();
      }
    }
  }, { signal });
  cancel.addEventListener('click', () => { selected = undefined; renderSelection(); }, { signal });
  move.addEventListener('click', async () => {
    if (!selected || !current?.data.folder || writing) return;
    const destination = current.data.folder;
    const source = selected;
    const confirmed = await ask({ title: 'Mover no Google Drive',
      note: 'Mover “' + source.name + '” para “' + destination.name + '”?', confirm: 'Mover para cá' });
    if (confirmed && selected === source && current?.data.folder?.id === destination.id) {
      const { origin, ...input } = source;
      void write({ action: '-move', body: { ...input, destination: destination.id }, from: origin, to: destination.name });
    }
  }, { signal });
  byId('dialog-cancel', HTMLButtonElement).addEventListener('click', () => dialog.close('cancel'), { signal });
  // A click on the backdrop dismisses the dialog (the dialog box itself fills its own bounds).
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close('cancel'); }, { signal });
  const url = new URL(location.href);
  let outcome = url.searchParams.get('cloud-drive');
  if (outcome) {
    url.searchParams.delete('cloud-drive');
    history.replaceState(history.state, '', url);
    panel.open = true;
    if (outcome !== 'connected') {
      connect.hidden = false;
      status.textContent = 'A autorização do Meu Drive não foi concluída. Tente novamente.';
    }
  }

  return () => {
    ++generation;
    lifetime.abort();
    if (dialog.open) dialog.close('cancel');
    view?.unmount();
  };
}
