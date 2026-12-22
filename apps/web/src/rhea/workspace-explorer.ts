import { createElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact as mountRoot } from './foundation/mount';

interface Folder { id: string; name: string }
interface DriveFile extends Folder {
  mimeType: string;
  size?: number | null;
  modifiedAt?: string;
  md5?: string;
}
interface Listing {
  folderId: string | null;
  breadcrumbs: Folder[];
  files: DriveFile[];
  page: string;
}
type Action = 'folder' | 'rename' | 'move' | 'trash';
type Account = string | null | undefined;
interface Operation {
  action: Action;
  files: DriveFile[];
  account: Account;
  parent?: string;
  origin: string;
}
interface Dependencies {
  mountReact: typeof mountRoot;
  fileIcon(kind: string): HTMLSpanElement;
  fileKind(file: DriveFile): string;
  glyph(name: string): SVGSVGElement;
  kindLabel(kind: string): string;
  shortDate(value?: string): string;
  openPreview(file: DriveFile, opener: HTMLButtonElement): void;
  recordActivity(area: 'drive', account: string, log: { id: string; at: number; type: string },
    receipt: Record<string, unknown>): Promise<unknown>;
  bootstrapDriveWorkspace(account: Account): Promise<unknown>;
  driveAccount(): Account;
  enqueueFiles(files: File[], parent: string | null): Promise<string>;
  json(path: string): Promise<{ file: DriveFile }>;
  json(path: string, options: { headers: Record<string, string> }): Promise<Listing>;
  openOnDrive(file: DriveFile): HTMLAnchorElement;
  setUploadDestination(folder: Folder): boolean;
  submitDrive(action: Action, body: Record<string, unknown>, headers: Record<string, string>): Promise<unknown>;
  apiPath(action: string): string;
  headerName(name: string): string;
  formatSize(bytes: number, options?: { exact: boolean }): string;
}

function required<T extends HTMLElement>(id: string, kind: new () => T): T {
  const node = document.getElementById(id);
  if (!(node instanceof kind)) throw new Error('Missing Explorer control: ' + id);
  return node;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

const folderType = 'application/vnd.google-apps.folder';

const byId = (id: string) => required(id, HTMLElement);
const inputParams = () => new URLSearchParams(location.search);
const locale = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' });
function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string | null, className?: string) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(label: string | null, handler: () => void, className = 'editorial-action') {
  const node = element('button', label, className);
  node.type = 'button';
  node.addEventListener('click', handler);
  return node;
}
function link(label: string, href: string) {
  const node = element('a', label, 'editorial-action');
  node.href = href;
  return node;
}
const isFolder = (file: DriveFile) => file.mimeType === folderType;

export function startExplorer({
  mountReact, fileIcon, fileKind, glyph, kindLabel, shortDate,
  openPreview, recordActivity, bootstrapDriveWorkspace, driveAccount, enqueueFiles, json,
  openOnDrive, setUploadDestination, submitDrive, apiPath, headerName, formatSize,
}: Dependencies) {
  const panel = byId('explorador');
  const list = byId('explorer-files');
  const nav = mountReact(byId('explorer-breadcrumbs'), null);
  const controls = byId('explorer-tools');
  const notice = byId('explorer-status');
  const more = required('explorer-more', HTMLButtonElement);
  const create = required('explorer-create', HTMLButtonElement);
  const bootstrap = required('explorer-bootstrap', HTMLButtonElement);
  const move = required('explorer-move', HTMLButtonElement);
  const trash = required('explorer-trash', HTMLButtonElement);
  const pick = required('explorer-pick', HTMLInputElement);
  const folderPick = required('explorer-pick-folder', HTMLInputElement);
  const folderButton = required('explorer-upload-folder', HTMLButtonElement);
  const filter = required('explorer-filter', HTMLSelectElement);
  const search = required('explorer-search', HTMLInputElement);
  const order = required('explorer-order', HTMLSelectElement);
  const dialog = required('explorer-action', HTMLDialogElement);
  const form = required('explorer-form', HTMLFormElement);
  const dialogTitle = byId('explorer-action-title');
  const dialogNote = byId('explorer-action-note');
  const nameField = byId('explorer-action-name');
  const field = nameField.querySelector('input');
  if (!field) throw new Error('Missing Explorer name input');
  const nameInput = field;
  const dest = byId('explorer-destination');
  const destinations = mountReact(dest, null);
  const choices: ReactNode[] = [];
  const uploadButton = required('explorer-upload', HTMLButtonElement);
  const defaultDestination = required('explorer-default-destination', HTMLButtonElement);
  const closeButton = required('explorer-close', HTMLButtonElement);
  const submit = required('explorer-apply', HTMLButtonElement);
  const selected = new Map<string, DriveFile>();
  const workspacePath = () => location.pathname.replace(/\/$/, '');
  const path = workspacePath();
  let id = path.endsWith('/arquivos') ? inputParams().get('folder') : null;
  let cursor = '';
  let root: string | null = null;
  let folderChain: Folder[] = [];
  let known = new Set<string>();
  let generation = 0;
  let timer: number | undefined;
  let operation: Operation | null;
  let trigger: HTMLElement | undefined;
  let dialogGeneration = 0;
  let pickerId: string | null | undefined;
  let pickerTrail: string | undefined;
  let pickerPage: string;
  let selectedAccount: Account;
  let loadedFolder: string | null = null;
  let loaded = false;
  let preparing = false;

  function setStatus(text: string) { notice.textContent = text; }
  function showSkeleton() {
    const rows = [];
    for (let index = 0; index < 5; index += 1) {
      const row = element('li', null, 'fx-skeleton');
      row.setAttribute('aria-hidden', 'true');
      row.append(element('span'), element('span'));
      rows.push(row);
    }
    list.replaceChildren(...rows);
  }
  function clearSkeleton() { for (const row of list.querySelectorAll('.fx-skeleton')) row.remove(); }
  function showEmpty(text: string) {
    const row = element('li', null, 'fx-empty');
    row.append(fileIcon('folder'), element('p', text));
    list.append(row);
  }
  function setSelection() {
    const count = selected.size;
    byId('explorer-selection').textContent = count + ' selecionado(s)';
    byId('explorer-selection').dataset.active = String(count > 0);
    move.disabled = trash.disabled = !count;
  }
  function clearSelection() {
    selected.clear();
    for (const checkbox of list.querySelectorAll<HTMLInputElement>('input:checked')) checkbox.checked = false;
    setSelection();
  }

  function navigate(target: string | null) {
    id = target;
    const path = '/olympus/arquivos';
    history.pushState({ rheaFolder: id }, '', path + (id ? '?' + new URLSearchParams({ folder: id }) : '') + '#explorador');
    search.value = '';
    void load();
  }

  function breadcrumb(chain: Folder[]) {
    const buttons = chain.map((folder, index) => createElement('button', {
      key: folder.id, className: 'editorial-action', type: 'button',
      'aria-current': index === chain.length - 1 ? 'location' : undefined,
      onClick: () => navigate(index === 0 ? null : folder.id),
    }, folder.name));
    flushSync(() => nav.render(buttons));
  }

  function clearDestinations() {
    choices.length = 0;
    flushSync(() => destinations.render(null));
  }

  function details(file: DriveFile, detail: HTMLElement) {
    const menu = element('details', null, 'explorer-menu');
    const summary = element('summary');
    summary.setAttribute('aria-label', 'Ações de ' + file.name);
    summary.title = 'Ações de ' + file.name;
    summary.append(glyph('more'));
    const actions = element('div', null, 'rhea-controls fx-menu');
    const close = (handler: () => void) => () => { menu.open = false; return handler(); };
    if (!isFolder(file)) {
      const download = link('Baixar', apiPath('download') + '?' + new URLSearchParams({ id: file.id }));
      download.addEventListener('click', () => { menu.open = false; });
      actions.append(download);
    }
    const open = openOnDrive(file);
    open.addEventListener('click', () => { menu.open = false; });
    actions.append(
      button('Propriedades', close(async () => {
        try {
          const payload = await json('metadata?' + new URLSearchParams({ id: file.id }));
          const item = payload.file;
          detail.textContent = [
            item.mimeType, item.size == null ? '' : formatSize(item.size, { exact: true }),
            item.modifiedAt ? 'Alterado ' + locale.format(new Date(item.modifiedAt)) : '',
            item.md5 ? 'MD5 ' + item.md5 : '',
          ].filter(Boolean).join(' · ');
          detail.hidden = false;
        } catch (error) { setStatus(message(error)); }
      })),
      button('Renomear', close(() => showAction('rename', [file], summary))),
      button('Mover', close(() => showAction('move', [file], summary))),
      button('Mover para a lixeira', close(() => showAction('trash', [file], summary))),
      open,
    );
    menu.append(summary, actions);
    return menu;
  }

  function renderFile(file: DriveFile) {
    const row = element('li', null, 'file-row explorer-row fx-row');
    const kind = fileKind(file);
    row.dataset.kind = kind;
    const checked = element('input');
    checked.type = 'checkbox';
    checked.checked = selected.has(file.id);
    checked.setAttribute('aria-label', 'Selecionar ' + file.name);
    checked.addEventListener('change', () => {
      if (checked.checked) selected.set(file.id, file);
      else selected.delete(file.id);
      setSelection();
    });
    const title = button(null, () => isFolder(file) ? navigate(file.id) : openPreview(file, title), 'edit-title editorial-action fx-name');
    title.append(element('bdi', file.name));
    if (!isFolder(file)) title.setAttribute('aria-haspopup', 'dialog');
    const description = element('p', [kindLabel(kind), !isFolder(file) && file.size != null ? formatSize(file.size) : '',
      shortDate(file.modifiedAt)].filter(Boolean).join(' · '), 'meta muted fx-meta');
    const info = element('p', null, 'explorer-info meta');
    info.hidden = true;
    const label = element('div');
    label.append(title, description, info);
    row.append(checked, fileIcon(kind), label, details(file, info));
    list.append(row);
  }

  async function load(append = false, preserveSelection = false) {
    if (disposed) return;
    const revision = ++generation;
    const account = driveAccount();
    if (selectedAccount !== account) { clearSelection(); selectedAccount = account; }
    more.disabled = true;
    loaded = false;
    uploadButton.disabled = folderButton.disabled = true;
    defaultDestination.disabled = true;
    if (!append) {
      known = new Set<string>();
      list.replaceChildren();
      if (!preserveSelection) clearSelection();
      breadcrumb([]);
      controls.hidden = true;
      bootstrap.hidden = true;
      uploadButton.hidden = !account;
      folderButton.hidden = !account || !('webkitdirectory' in folderPick);
    }
    if (!account) {
      setStatus('Conecte sua conta Google na seção Drive.');
      more.hidden = true;
      return;
    }
    const [sort = 'modifiedTime', direction = 'desc'] = order.value.split(':');
    const params = new URLSearchParams({ sort: sort === 'size' ? 'name' : sort, direction, sizeSort: String(sort === 'size'),
      q: search.value, kind: filter.value });
    if (id) params.set('id', id);
    if (append && cursor) params.set('page', cursor);
    setStatus('Consultando o Google Drive…');
    if (!append) showSkeleton();
    try {
      const data = await json('files?' + params, { headers: { [headerName('Account')]: account } });
      if (generation !== revision || account !== driveAccount()) return;
      clearSkeleton();
      root = data.folderId;
      folderChain = data.breadcrumbs;
      loadedFolder = folderChain.at(-1)?.id ?? null;
      loaded = true;
      uploadButton.disabled = folderButton.disabled = false;
      defaultDestination.disabled = !loadedFolder;
      breadcrumb(folderChain);
      controls.hidden = !root;
      bootstrap.hidden = Boolean(root);
      bootstrap.disabled = preparing;
      create.disabled = !root;
      cursor = data.page;
      for (const file of data.files) {
        if (known.has(file.id)) continue;
        known.add(file.id);
        renderFile(file);
      }
      more.hidden = !cursor;
      if (root && !known.size) showEmpty(search.value ? 'Nenhum resultado para “' + search.value + '”.' : 'Esta pasta está vazia.');
      setStatus(root ? known.size ? known.size + ' item(ns) carregado(s) · Sincronizado com o Drive' :
        'Nenhum item encontrado nesta pasta.' : 'A pasta de trabalho da RHEA ainda não está disponível nesta conta Google. Prepare a pasta para começar a organizar os arquivos.');
    } catch (error) {
      if (generation === revision) { clearSkeleton(); setStatus(message(error)); more.hidden = true; }
    } finally { if (generation === revision) more.disabled = false; }
  }

  async function selectDestination(next: string | null | undefined, append = false) {
    if (disposed) return;
    const current = ++dialogGeneration;
    if (!append) {
      pickerId = next;
      pickerPage = '';
      clearDestinations();
    }
    dialogNote.textContent = 'Carregando destinos…';
    submit.disabled = true;
    const params = new URLSearchParams({ kind: 'folder', sort: 'name', direction: 'asc' });
    if (pickerId) params.set('id', pickerId);
    if (append && pickerPage) params.set('page', pickerPage);
    try {
      const result = await json('files?' + params, { headers: { [headerName('Account')]: driveAccount() ?? '' } });
      if (current !== dialogGeneration || !operation) return;
      pickerId = result.breadcrumbs.at(-1)?.id;
      pickerPage = result.page;
      pickerTrail = result.breadcrumbs.map(part => part.name).join('/');
      dialogNote.textContent = 'Destino · ' + pickerTrail;
      submit.disabled = !pickerId || operation.files.some(file => file.id === pickerId);
      const parent = result.breadcrumbs.at(-2);
      if (!append && parent) {
        choices.push(createElement('button', {
          key: 'parent', className: 'editorial-action', type: 'button',
          onClick: () => void selectDestination(parent.id),
        }, 'Subir uma pasta'));
      }
      for (const folder of result.files.filter(isFolder)) {
        if (operation.files.some(file => file.id === folder.id)) continue;
        choices.push(createElement('button', {
          key: 'folder-' + choices.length, className: 'editorial-action', type: 'button',
          onClick: () => void selectDestination(folder.id),
        }, folder.name));
      }
      const nextPage = pickerPage && createElement('button', {
        key: 'more', className: 'editorial-action', type: 'button', 'data-picker-more': 'true',
        onClick: () => void selectDestination(pickerId, true),
      }, 'Mais pastas');
      flushSync(() => destinations.render([...choices, nextPage]));
    } catch (error) { if (current === dialogGeneration) dialogNote.textContent = message(error); }
  }

  function showAction(action: Action, files: DriveFile[], opener: HTMLElement) {
    if (disposed) return;
    operation = { action, files, account: driveAccount(), parent: folderChain.at(-1)?.id,
      origin: folderChain.map(folder => folder.name).join('/') };
    trigger = opener;
    const needsName = action === 'rename' || action === 'folder';
    dialogTitle.textContent = { folder: 'Criar pasta', rename: 'Renomear', move: 'Mover itens', trash: 'Mover para a lixeira' }[action];
    dialogNote.textContent = action === 'trash' ? files.length + ' item(ns) serão movidos para a lixeira do Google Drive.' : '';
    nameField.hidden = !needsName;
    nameInput.required = needsName;
    nameInput.value = action === 'rename' ? files[0]?.name ?? '' : '';
    if (action !== 'move') clearDestinations();
    dest.hidden = action !== 'move';
    submit.disabled = false;
    submit.textContent = action === 'trash' ? 'Confirmar lixeira' : 'Confirmar';
    dialog.showModal();
    if (needsName) nameInput.focus();
    if (action === 'move') void selectDestination(root);
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !operation) return;
    const current = operation;
    if (!current.account || current.account !== driveAccount()) {
      dialogNote.textContent = 'A conta Google mudou. Feche e abra a operação novamente.';
      return;
    }
    submit.disabled = true;
    closeButton.disabled = true;
    dialogNote.textContent = 'Aguardando a confirmação do Drive…';
    const failures = [];
    let successes = 0;
    let logError = false;
    const log = { id: crypto.randomUUID(), at: Date.now(), type: 'workspace-move' };
    const account = current.account;
    const logMove = (file: DriveFile, error: unknown) => current.action === 'move' && recordActivity('drive', account, log, {
      key: file.id, at: Date.now(), name: file.name, folder: isFolder(file), from: current.origin, fromId: current.parent,
      to: pickerTrail, toId: pickerId, result: error ? 'failed' : 'confirmed', note: error ? message(error) : undefined,
    }).catch(() => { logError = true; });
    const apply = (action: Action, body: Record<string, unknown>) => submitDrive(action, body, { [headerName('Account')]: account });
    if (current.action === 'folder') {
      try { await apply('folder', { parent: current.parent, name: nameInput.value }); successes++; }
      catch (error) { failures.push(message(error)); }
    } else {
      for (const file of current.files) {
        let error;
        try {
          await apply(current.action, { id: file.id, name: nameInput.value, parent: pickerId, confirmed: current.action === 'trash' });
          successes++;
        } catch (failure) { error = failure; failures.push(file.name + ' · ' + message(failure)); }
        await logMove(file, error);
      }
    }
    closeButton.disabled = false;
    if (failures.length && !successes) {
      dialogNote.textContent = failures.slice(0, 3).join(' / ');
      submit.disabled = false;
      return;
    }
    dialog.close();
    await load();
    setStatus(successes + ' alteração(ões) confirmada(s) pelo Drive.' +
      (failures.length ? ' ' + failures.length + ' falha(s) · ' + failures.slice(0, 3).join(' / ') : '') +
      (logError ? ' Parte do histórico ficou indisponível.' : ''));
  });
  dialog.addEventListener('cancel', event => { if (closeButton.disabled) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    dialogGeneration++;
    operation = null;
    if (trigger?.isConnected) trigger.focus();
  });

  byId('explorer-queue-link').addEventListener('click', () => {
    const upload = required('enviar', HTMLDetailsElement);
    upload.open = true;
    upload.scrollIntoView();
  });
  bootstrap.addEventListener('click', async () => {
    const account = driveAccount();
    const revision = generation;
    preparing = bootstrap.disabled = true;
    setStatus('Preparando a pasta de trabalho no Google Drive…');
    try {
      await bootstrapDriveWorkspace(account);
      if (account === driveAccount() && !panel.hidden) await load();
    } catch (error) {
      if (generation === revision && account === driveAccount()) setStatus(message(error));
    } finally {
      preparing = bootstrap.disabled = false;
    }
  });
  create.addEventListener('click', () => showAction('folder', [], create));
  move.addEventListener('click', () => showAction('move', [...selected.values()], move));
  trash.addEventListener('click', () => showAction('trash', [...selected.values()], trash));
  closeButton.addEventListener('click', () => dialog.close());
  byId('explorer-refresh').addEventListener('click', () => void load());
  byId('explorer-clear').addEventListener('click', clearSelection);
  byId('explorer-select').addEventListener('click', () => {
    for (const checkbox of list.querySelectorAll<HTMLInputElement>('input:not(:checked)')) {
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change'));
    }
  });
  more.addEventListener('click', () => void load(true));
  for (const control of [filter, order]) control.addEventListener('change', () => void load());
  search.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(() => void load(), 250); });
  const view = required('explorer-view', HTMLSelectElement);
  view.addEventListener('change', () => { list.dataset.view = view.value; });
  uploadButton.addEventListener('click', () => pick.click());
  folderButton.addEventListener('click', () => folderPick.click());
  folderPick.addEventListener('change', () => {
    const files = Array.from(folderPick.files ?? []);
    folderPick.value = '';
    if (!loaded || selectedAccount !== driveAccount()) return;
    if (!files.length || !files.every(file => file.webkitRelativePath)) {
      setStatus('O navegador não forneceu arquivos com o caminho da pasta.');
      return;
    }
    void enqueueFiles(files, loadedFolder);
    setStatus('Pasta adicionada à fila de envio. Acompanhe o progresso na seção Enviar.');
  });
  defaultDestination.addEventListener('click', () => {
    const current = folderChain.at(-1);
    if (loaded && current && driveAccount() === selectedAccount) {
      setStatus(setUploadDestination(current) ? 'Pasta definida como destino dos próximos envios.' :
        'O navegador não salvou o destino.');
    }
  });
  pick.addEventListener('change', () => {
    const files = Array.from(pick.files ?? []);
    pick.value = '';
    if (files.length && loaded && selectedAccount === driveAccount()) {
      void enqueueFiles(files, loadedFolder);
      setStatus(files.length + ' arquivo(s) adicionado(s) à fila de envio.');
    }
  });
  function closeMenus(except?: HTMLDetailsElement) {
    for (const menu of list.querySelectorAll<HTMLDetailsElement>('.explorer-menu[open]')) if (menu !== except) menu.open = false;
  }
  list.addEventListener('toggle', event => { if (event.target instanceof HTMLDetailsElement && event.target.open) closeMenus(event.target); }, true);
  document.addEventListener('click', event => { if (!(event.target instanceof Element && event.target.closest('.explorer-menu'))) closeMenus(); });
  list.addEventListener('keydown', event => {
    const menu = event.target instanceof Element ? event.target.closest<HTMLDetailsElement>('.explorer-menu[open]') : null;
    if (event.key === 'Escape' && menu) { menu.open = false; menu.querySelector('summary')?.focus(); }
  });
  let disposed = false;
  window.addEventListener('pagehide', event => {
    if (event.persisted || disposed) return;
    disposed = true;
    generation++;
    dialogGeneration++;
    clearTimeout(timer);
    nav.unmount();
    destinations.unmount();
  });
  function refreshVisible() { if (!disposed && !panel.hidden) void load(false, true); }
  window.addEventListener('rhea-explorer-activated', refreshVisible);
  window.addEventListener('rhea-explorer-reload', refreshVisible);
  window.addEventListener('rhea-drive-changed', refreshVisible);
  window.addEventListener('popstate', () => {
    const next = workspacePath().endsWith('/arquivos') ? inputParams().get('folder') : null;
    // A selection belongs to the folder it was made in; history must not carry it into another one.
    if (next !== id) clearSelection();
    id = next;
    refreshVisible();
  });
  if (path.endsWith('/arquivos') && !location.hash) requestAnimationFrame(() => panel.scrollIntoView());
  void load();
}
