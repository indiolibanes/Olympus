import { createElement as h, useLayoutEffect, useRef, useState } from 'react';
import type { ChangeEvent, CSSProperties, MouseEvent, SyntheticEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';
import type { Entry } from './listing';
import type { createActions } from './rows';

interface Options {
  mount: typeof mountReact;
  folders: HTMLElement;
  files: HTMLElement;
  glyphPath(kind: string): string;
  fileKind(file: Entry): string;
  kindLabel(kind: string): string;
  shortDate(value?: string | null): string;
  formatSize(size: number): string;
  inTrash(): boolean;
  collectionEntry(file: Entry): boolean;
  selected: Set<string>;
  paintSelection(): void;
  actionsFor: ReturnType<typeof createActions>;
  enter(file: Entry): void;
  openDetail(file: Entry): void;
  facts(file: Entry): { text: string; tone: string }[];
  image(id: string, analysis: false, signal: AbortSignal): Promise<Blob>;
  bindRow(node: HTMLLIElement, file: Entry, signal: AbortSignal): void;
}

interface Listing {
  folders: Entry[];
  files: Entry[];
  settled: Set<string>;
  layout: 'list' | 'grid';
  empty?: string;
  hint: boolean;
}

export function mountRows(options: Options) {
  const { files, folders, mount, actionsFor, selected, inTrash, collectionEntry } = options;
  const root = mount(files, null);
  const pending = new Map<Element, () => void>();
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer?.unobserve(entry.target);
      pending.get(entry.target)?.();
      pending.delete(entry.target);
    }
  }, { rootMargin: '200px' });

  function glyph(kind: string, className = 'fx-glyph') {
    return h('svg', { viewBox: '0 0 24 24', 'aria-hidden': true, focusable: 'false', className },
      h('path', { d: options.glyphPath(kind) }));
  }

  function icon(kind: string) {
    return h('span', { className: 'fx-icon', 'data-kind': kind, 'aria-hidden': true }, glyph(kind));
  }

  function Thumbnail({ id, kind }: { id?: string; kind: string }) {
    const holder = useRef<HTMLSpanElement>(null);
    const [src, setSrc] = useState('');
    useLayoutEffect(() => {
      const node = holder.current;
      if (!node || !id) return;
      const controller = new AbortController();
      let url: string | undefined;
      const load = async () => {
        try {
          const blob = await options.image(id, false, controller.signal);
          if (controller.signal.aborted) return;
          url = URL.createObjectURL(blob);
          setSrc(url);
        } catch { /* Keep the icon when the thumbnail is unavailable. */ }
      };
      if (observer) {
        pending.set(node, load);
        observer.observe(node);
      } else void load();
      return () => {
        pending.delete(node);
        observer?.unobserve(node);
        controller.abort();
        if (url) URL.revokeObjectURL(url);
      };
    }, [id]);
    return h('span', { ref: holder, className: 'gd-thumb' },
      src ? h('img', { src, alt: '', decoding: 'async' }) : icon(kind));
  }

  function menu(file: Entry) {
    return h('details', {
      className: 'gd-menu',
      onToggle(event: SyntheticEvent<HTMLDetailsElement>) {
        const current = event.currentTarget;
        if (current.open) {
          for (const other of document.querySelectorAll<HTMLDetailsElement>('.gd-menu[open]')) {
            if (other !== current) other.open = false;
          }
        }
      },
    }, h('summary', { 'aria-label': 'Mais ações para ' + file.name }, glyph('more', '')),
    h('div', { className: 'gd-menu-list' }, actionsFor(file).map(action =>
      h('button', {
        key: action.label, type: 'button', disabled: action.disabled,
        onClick(event: MouseEvent<HTMLButtonElement>) {
          const details = event.currentTarget.closest('details');
          if (details) details.open = false;
          action.run();
        },
      }, action.label))));
  }

  function badges(file: Entry) {
    return h('span', { className: 'gd-badges' },
      file.starred && h('span', { className: 'gd-star', title: 'Favorito' }, '★'),
      file.shared && h('span', { className: 'gd-badge', 'data-tone': 'blue' }, 'Compartilhado'),
      options.facts(file).slice(0, 3).map((fact, index) =>
        h('span', { key: index, className: 'gd-badge', 'data-tone': fact.tone }, fact.text)));
  }

  function row(file: Entry, index: number, folder: boolean, listing: Listing) {
    const kind = options.fileKind(file);
    const check = h('input', {
      className: 'gd-check', type: 'checkbox', defaultChecked: selected.has(file.id),
      disabled: collectionEntry(file), 'aria-label': 'Selecionar ' + file.name,
      onChange(event: ChangeEvent<HTMLInputElement>) {
        if (event.currentTarget.checked) selected.add(file.id);
        else selected.delete(file.id);
        options.paintSelection();
      },
    });
    const props = {
      key: file.id, className: folder ? 'gd-folder' : 'gd-row-item',
      'data-file-id': file.id, 'data-kind': kind, 'data-selected': String(selected.has(file.id)),
      'data-trashed': String(file.trashed === true),
      'data-settled': listing.settled.has(file.id) ? 'true' : undefined,
      style: { '--i': Math.min(index, 14) } as CSSProperties,
      ref(node: HTMLLIElement | null) {
        if (!node) return;
        const lifetime = new AbortController();
        options.bindRow(node, file, lifetime.signal);
        return () => lifetime.abort();
      },
    };
    if (folder) return h('li', props, check, icon('folder'),
      h('button', { type: 'button', className: 'gd-open', 'aria-label': 'Abrir ' + file.name,
        onClick: () => options.enter(file) }, file.name), menu(file));
    const preview = listing.layout === 'grid' && file.image && file.preview;
    const meta = [options.kindLabel(kind), file.width && file.height ? file.width + '×' + file.height : '']
      .filter(Boolean).join(' · ');
    return h('li', props, check, icon(kind),
      h(Thumbnail, { key: preview ? 'preview-' + file.version : 'icon', id: preview ? file.id : undefined, kind }),
      h('span', { className: 'gd-name' },
        h('button', { type: 'button', onClick: () => options.openDetail(file) }, file.name),
        h('small', null, meta)),
      badges(file), h('span', { className: 'gd-size' }, file.size == null ? '' : options.formatSize(file.size)),
      h('span', { className: 'gd-date' }, options.shortDate(file.modifiedAt)), menu(file));
  }

  return {
    render(listing: Listing) {
      files.dataset.layout = listing.layout;
      const content = listing.empty ? h('li', { className: 'gd-empty', key: 'empty-state' },
        icon(inTrash() ? 'other' : 'folder'), h('strong', null, listing.empty),
        listing.hint && h('span', null, 'Crie uma pasta ou arraste arquivos do Drive para cá.'))
        : listing.files.map((item, index) => row(item, index, false, listing));
      flushSync(() => root.render([
        createPortal(listing.folders.map((item, index) => row(item, index, true, listing)), folders, 'folders'),
        content,
      ]));
    },
    loading() {
      flushSync(() => root.render(Array.from({ length: 6 }, (_, key) => h('li', { key, className: 'gd-skeleton' }))));
    },
    clear() { flushSync(() => root.render(null)); },
    dispose() { observer?.disconnect(); pending.clear(); root.unmount(); },
  };
}
