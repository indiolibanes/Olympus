import { createElement as h, Fragment } from 'react';
import type { ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';
import type { Entry } from './listing';
import type { createActions } from './rows';

interface Metadata {
  owner?: string;
  modifiedBy?: string;
  description?: string;
  originLinks?: unknown;
}

interface Options {
  mount: typeof mountReact;
  byId(id: string): HTMLElement;
  state: { detail: string | null };
  client: {
    image(id: string, analysis: false, signal: AbortSignal): Promise<Blob>;
    info(id: string, signal: AbortSignal): Promise<Metadata>;
  };
  collectionMode: boolean;
  isFolder(file: Entry): boolean;
  inTrash(): boolean;
  kind(file: Entry): string;
  size(bytes: number): string;
  shortDate(value?: string | null): string;
  sources(file: Entry): [string, string, string][];
  insight(file: Entry): ReactNode;
  recognize(file: Entry): void;
  recognized(file: Entry): boolean;
  failure(error: unknown): void;
  actionsFor: ReturnType<typeof createActions>;
}

function safeHref(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // Chromium can serialize a space in a malformed host as %20.
    return !url.hostname || url.hostname.includes('%') || url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

function expired(error: unknown) {
  return error instanceof Error && 'status' in error && error.status === 401;
}

function link(text: string, href: string) {
  return h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
}

function fact(label: string, value?: ReactNode) {
  if (value == null || value === '') return null;
  return h(Fragment, { key: label }, h('dt', null, label), h('dd', null, value));
}

export function mountDetails(options: Options) {
  const { byId, state, client, collectionMode } = options;
  const panel = byId('gd-detail');
  const name = byId('gd-detail-name');
  const figure = byId('gd-preview');
  const image = figure.querySelector('img');
  const caption = figure.querySelector('figcaption');
  if (!image || !caption) throw new Error('Incomplete Drive preview');
  const root = options.mount(byId('gd-facts'), null);
  const actions = byId('gd-actions');
  const insight = byId('gd-insight');
  let active: AbortController | undefined;
  let current: Entry | undefined;
  let metadata: Metadata = {};
  let url: string | undefined;
  let disposed = false;

  function reset() {
    active?.abort();
    active = undefined;
    current = undefined;
    metadata = {};
    figure.hidden = true;
    image?.removeAttribute('src');
    if (image) image.alt = '';
    if (caption) caption.textContent = '';
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    insight.hidden = true;
  }

  function close() {
    if (disposed) return;
    reset();
    state.detail = null;
    panel.hidden = true;
    name.textContent = '';
    byId('gd-app').removeAttribute('data-detail');
    flushSync(() => root.render(null));
  }

  function render(file: Entry) {
    const extra = metadata;
    const results = collectionMode ? options.insight(file) : null;
    insight.hidden = results == null;
    const buttons = options.actionsFor(file)
      .filter(item => !['Ver detalhes', 'Abrir pasta'].includes(item.label))
      .map(action => h('button', { key: action.label, type: 'button', className: 'gd-btn',
        disabled: action.disabled, onClick: () => action.run() }, action.label));
    const recognize = collectionMode && file.image && file.preview && !options.inTrash();
    const links = Array.isArray(extra.originLinks)
      ? extra.originLinks.map(safeHref).filter((href): href is string => href !== null)
      : [];
    const origins = links.length ? h('ul', null,
      links.map((href, index) => h('li', { key: index }, link(href, href)))) : null;
    flushSync(() => root.render([
      fact('Tipo', options.kind(file)),
      fact('Tamanho', file.size == null ? '' : options.size(file.size)),
      fact('Dimensões', file.width && file.height ? file.width + ' × ' + file.height + ' px' : ''),
      fact('Modificado', options.shortDate(file.modifiedAt)),
      fact('Criado', options.shortDate(file.createdAt)),
      ...options.sources(file).map(([label, text, href]) => fact(label, link(text, href))),
      fact('Proprietário', extra.owner),
      fact('Última edição por', extra.modifiedBy),
      fact('Descrição', extra.description),
      fact('Links de origem', origins),
      createPortal([
        recognize ? h('button', { key: 'recognize', type: 'button', className: 'gd-btn gd-yellow',
          onClick: () => options.recognize(file) },
        options.recognized(file) ? 'Reconhecer de novo' : 'Reconhecer esta imagem') : null,
        ...buttons,
      ], actions, 'actions'),
      createPortal(results, insight, 'insight'),
    ]));
  }

  // A listing can replace the open entry without changing its ID. Rebind
  // actions even when the revision is unchanged. Never focus or fetch here.
  function sync(file: Entry) {
    if (disposed || !current || current.id !== file.id || current === file) return;
    if (file.version !== current.version || (current.image && current.preview && !(file.image && file.preview))) {
      reset();
    } else {
      // Keep completed facts for this revision, but a replaced entry no
      // longer owns pending reads, even if the provider reused its version.
      active?.abort();
      active = undefined;
      if (!url) figure.hidden = true;
    }
    current = file;
    name.textContent = file.name;
    if (url && image) image.alt = 'Prévia de ' + file.name;
    render(file);
  }

  // A file ID can be opened twice. Only the current opening owns the DOM.
  async function open(file: Entry) {
    if (disposed || !image || !caption) return;
    reset();
    const { signal } = active = new AbortController();
    current = file;
    state.detail = file.id;
    panel.hidden = false;
    byId('gd-app').dataset.detail = 'open';
    name.textContent = file.name;
    render(file);
    name.focus({ preventScroll: true });
    if (file.image && file.preview) {
      figure.hidden = false;
      caption.textContent = 'Carregando prévia…';
      try {
        const blob = await client.image(file.id, false, signal);
        if (signal.aborted || !current) return;
        url = URL.createObjectURL(blob);
        image.src = url;
        image.alt = 'Prévia de ' + current.name;
        caption.textContent = 'Prévia gerada pelo Drive.';
      } catch (error) {
        if (signal.aborted) return;
        if (expired(error)) return options.failure(error);
        caption.textContent = 'Prévia indisponível.';
      }
    }
    if (options.isFolder(file) || signal.aborted) return;
    let more: Metadata;
    try { more = await client.info(file.id, signal); }
    catch (error) {
      if (!signal.aborted && expired(error)) options.failure(error);
      return; // Non-auth errors leave basic facts available.
    }
    if (signal.aborted || !current) return;
    metadata = more;
    render(current);
  }

  return {
    open, close, sync,
    refreshInsight() { if (!disposed && current && collectionMode) render(current); },
    dispose() {
      if (disposed) return;
      close();
      disposed = true;
      root.unmount();
    },
  };
}
