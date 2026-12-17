import type { File as MegaFile } from 'megajs';
import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';
import { formatSize } from '../library/sizes.mjs';
import { entryLink, MEGA_API_ORIGIN, parseFolderLink } from './folder-link';

type NamedEntry = MegaFile & { name: string };

function element<T extends HTMLElement>(id: string, elementType: new () => T): T {
  const node = document.getElementById(`mega-${id}`);
  if (!(node instanceof elementType)) throw new Error(`Missing MEGA element: ${id}`);
  return node;
}

const form = element('form', HTMLFormElement);
const input = element('link', HTMLInputElement);
const load = element('load', HTMLButtonElement);
const cancel = element('cancel', HTMLButtonElement);
const explorer = element('explorer', HTMLElement);
const folderName = element('folder-name', HTMLHeadingElement);
const open = element('open', HTMLAnchorElement);
const breadcrumbs = mountReact(element('breadcrumbs', HTMLElement), null);
const search = element('search', HTMLInputElement);
const list = element('files', HTMLUListElement);
const results = mountReact(list, null);
const more = element('more', HTMLButtonElement);
const status = element('status', HTMLElement);

const pageSize = 50;
const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
let activeRequest: AbortController | undefined;
let shareLink: string | undefined;
let path: NamedEntry[] = [];
let entries: NamedEntry[] = [];
let visible = pageSize;

const searchKey = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');

function renderItems() {
  const query = searchKey(search.value.trim());
  const matches = query ? entries.filter(entry => searchKey(entry.name).includes(query)) : entries;
  const link = shareLink;
  const rows = matches.slice(0, visible).map((entry, index) => {
    const href = !entry.directory && link ? entryLink(link, entry) : null;
    const info = entry.directory ? 'Pasta' : ['Arquivo', formatSize(entry.size)].filter(Boolean).join(' · ');
    return (
      <li className="mega-row" key={`${entry.nodeId ?? ''}:${index}`}>
        {entry.directory ? (
          <button className="editorial-action" type="button" onClick={() => showFolder(entry, path)}>{entry.name}</button>
        ) : href ? (
          <a className="editorial-action" href={href} target="_blank" rel="noopener noreferrer"
            aria-label={`Abrir ${entry.name} no MEGA`}>{entry.name}</a>
        ) : (
          <span className="editorial-action">{entry.name}</span>
        )}
        <small className="muted">{info}</small>
      </li>
    );
  });
  flushSync(() => results.render(rows));
  more.hidden = matches.length <= visible;
  if (matches.length === 0) {
    status.textContent = query ? 'Nenhum item encontrado.' : 'Nenhum item disponível nesta pasta.';
  } else {
    const total = matches.length === 1 ? '1 item' : `${matches.length} itens`;
    status.textContent = more.hidden ? total : `${rows.length} de ${total}`;
  }
}

function showFolder(folder: NamedEntry, parents: NamedEntry[] = []) {
  if (!shareLink) return;
  path = [...parents, folder];
  folderName.textContent = folder.name;
  open.href = entryLink(shareLink, folder) ?? shareLink;
  flushSync(() => breadcrumbs.render([
    ...parents.map((item, index) => (
      <button className="editorial-action" type="button" key={index}
        onClick={() => showFolder(item, parents.slice(0, index))}>{item.name}</button>
    )),
    <span className="editorial-action" aria-current="location" key="current">{folder.name}</span>,
  ]));
  entries = (folder.children ?? []).filter((entry): entry is NamedEntry => typeof entry.name === 'string' && entry.name !== '')
    .sort((a, b) => Number(b.directory) - Number(a.directory) || collator.compare(a.name, b.name));
  search.value = '';
  visible = pageSize;
  renderItems();
  folderName.focus();
}

function setLoading(loading: boolean) {
  load.disabled = loading;
  input.readOnly = loading;
  cancel.hidden = !loading;
}

function disconnect() {
  activeRequest?.abort();
  activeRequest = undefined;
  shareLink = undefined;
  path = [];
  entries = [];
  input.value = '';
  input.removeAttribute('aria-invalid');
  search.value = '';
  folderName.textContent = '';
  status.textContent = '';
  open.removeAttribute('href');
  flushSync(() => {
    breadcrumbs.render(null);
    results.render(null);
  });
  more.hidden = true;
  explorer.hidden = true;
  form.hidden = false;
  setLoading(false);
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (activeRequest) return;
  const link = parseFolderLink(input.value);
  if (!link) {
    input.setAttribute('aria-invalid', 'true');
    status.textContent = 'Use o link completo de uma pasta do MEGA, com a chave após #.';
    input.focus();
    return;
  }
  input.removeAttribute('aria-invalid');
  const controller = new AbortController();
  activeRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 20000);
  setLoading(true);
  status.textContent = 'Carregando a pasta compartilhada…';

  try {
    const { API, File } = await import('megajs');
    if (activeRequest !== controller) return;
    const api = new API(false, {
      gateway: `${MEGA_API_ORIGIN}/`,
      fetch: (url, options) => fetch(url, {
        ...options,
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      }),
    });
    const folder = await File.fromURL(link, { api }).loadAttributes();
    if (activeRequest !== controller) return;
    if (typeof folder.name !== 'string' || !folder.directory) throw new Error('Invalid MEGA folder');
    shareLink = link;
    input.value = '';
    form.hidden = true;
    explorer.hidden = false;
    showFolder(folder as NamedEntry);
  } catch {
    if (activeRequest !== controller) return;
    status.textContent = controller.signal.aborted
      ? 'O MEGA demorou a responder. Tente novamente.'
      : 'Não foi possível abrir a pasta. Confira se o link e a chave estão válidos e tente novamente.';
  } finally {
    clearTimeout(timeout);
    if (activeRequest === controller) {
      activeRequest = undefined;
      setLoading(false);
    }
  }
});

input.addEventListener('input', () => {
  input.removeAttribute('aria-invalid');
  status.textContent = '';
});
search.addEventListener('input', () => {
  visible = pageSize;
  renderItems();
});
more.addEventListener('click', () => {
  const firstNewItem = visible;
  visible += pageSize;
  renderItems();
  const firstAction = list.children[firstNewItem]?.firstElementChild;
  if (firstAction instanceof HTMLElement) firstAction.focus();
});
for (const button of [cancel, element('disconnect', HTMLButtonElement)]) {
  button.addEventListener('click', () => {
    disconnect();
    input.focus();
  });
}
window.addEventListener('pagehide', disconnect);
input.disabled = false;
load.disabled = false;
