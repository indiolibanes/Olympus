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
  originLinks?: string[];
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
  paintInsight(file: Entry): void;
  recognize(file: Entry): void;
  recognized(file: Entry): boolean;
  actionsFor: ReturnType<typeof createActions>;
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
  let active: AbortController | undefined;
  let url: string | undefined;
  let disposed = false;

  function reset() {
    active?.abort();
    active = undefined;
    figure.hidden = true;
    image?.removeAttribute('src');
    if (image) image.alt = '';
    if (caption) caption.textContent = '';
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    byId('gd-insight').replaceChildren();
    byId('gd-insight').hidden = true;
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

  function render(file: Entry, extra: Metadata = {}) {
    const buttons = options.actionsFor(file)
      .filter(item => !['Ver detalhes', 'Abrir pasta'].includes(item.label))
      .map(action => h('button', { key: action.label, type: 'button', className: 'gd-btn',
        disabled: action.disabled, onClick: () => action.run() }, action.label));
    const recognize = collectionMode && file.image && file.preview && !options.inTrash();
    const origins = extra.originLinks?.length ? h('ul', null,
      extra.originLinks.map((href, index) => h('li', { key: index }, link(href, href)))) : null;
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
    ]));
  }

  // A file ID can be opened twice. Only the current opening owns the DOM.
  async function open(file: Entry) {
    if (disposed || !image || !caption) return;
    reset();
    const { signal } = active = new AbortController();
    state.detail = file.id;
    panel.hidden = false;
    byId('gd-app').dataset.detail = 'open';
    name.textContent = file.name;
    render(file);
    if (collectionMode) options.paintInsight(file);
    name.focus({ preventScroll: true });
    if (file.image && file.preview) {
      figure.hidden = false;
      caption.textContent = 'Carregando prévia…';
      try {
        const blob = await client.image(file.id, false, signal);
        if (signal.aborted) return;
        url = URL.createObjectURL(blob);
        image.src = url;
        image.alt = 'Prévia de ' + file.name;
        caption.textContent = 'Prévia gerada pelo Drive.';
      } catch {
        if (signal.aborted) return;
        caption.textContent = 'Prévia indisponível.';
      }
    }
    if (options.isFolder(file) || signal.aborted) return;
    let more: Metadata;
    try { more = await client.info(file.id, signal); }
    catch { return; } // The basic facts remain available.
    if (!signal.aborted) render(file, more);
  }

  return {
    open, close,
    dispose() {
      if (disposed) return;
      close();
      disposed = true;
      root.unmount();
    },
  };
}
