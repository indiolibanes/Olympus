import { createElement as h } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';

export const layouts = [
  { value: 'list', label: 'Lista' },
  { value: 'grid', label: 'Grade' },
] as const;
export const orders = [
  { value: 'name', label: 'Nome' },
  { value: 'modified', label: 'Modificação' },
  { value: 'created', label: 'Criação' },
  { value: 'size', label: 'Tamanho' },
] as const;

type Layout = typeof layouts[number]['value'];
type Order = typeof orders[number]['value'];
interface Display {
  layout: Layout;
  order: Order;
  direction: '' | 'asc' | 'desc';
}

export function preferences(collection: boolean, storage = () => localStorage) {
  const prefix = collection ? 'rhea-iris-acervo-' : 'rhea-gdrive-';
  function read(key: 'layout' | 'order') {
    try { return storage().getItem(prefix + key); } catch { return null; }
  }
  return {
    initial(): Display {
      const saved = read('order');
      return {
        layout: read('layout') === 'grid' ? 'grid' : 'list',
        order: orders.find(option => option.value === saved)?.value ?? 'name',
        direction: '',
      };
    },
    save<K extends 'layout' | 'order'>(key: K, value: Display[K]) {
      try { storage().setItem(prefix + key, value); } catch { /* Keep the in-memory choice. */ }
    },
  };
}

export function reverseDirection({ order, direction }: Display) {
  const current = direction || (order === 'name' ? 'asc' : 'desc');
  return current === 'desc' ? 'asc' : 'desc';
}

interface Controls {
  state: Display;
  settings: ReturnType<typeof preferences>;
  container: HTMLElement;
  order: HTMLSelectElement;
  direction: HTMLButtonElement;
  mount: typeof mountReact;
  glyphPath(icon: Layout): string;
  repaint(): void;
  reload(): void;
}

export function mountDisplay({
  state, settings, container, order, direction, mount, glyphPath, repaint, reload,
}: Controls) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const root = mount(container, null);
  function choose(value: Layout) {
    state.layout = value;
    settings.save('layout', value);
    render();
    repaint();
  }
  function render() {
    flushSync(() => root.render(layouts.map(({ value, label }) =>
      h('button', {
        key: value, type: 'button', id: 'gd-layout-' + value, 'data-layout': value,
        'aria-pressed': state.layout === value, 'aria-label': label, title: label,
        onClick: () => choose(value),
      }, h('svg', { viewBox: '0 0 24 24', 'aria-hidden': true, focusable: 'false', className: '' },
        h('path', { d: glyphPath(value) }))),
    )));
  }
  render();
  order.value = state.order;
  order.addEventListener('change', () => {
    state.order = orders.find(option => option.value === order.value)?.value ?? 'name';
    settings.save('order', state.order);
    reload();
  }, { signal });
  direction.addEventListener('click', () => {
    state.direction = reverseDirection(state);
    direction.setAttribute('aria-pressed', String(state.direction === 'desc'));
    reload();
  }, { signal });
  return () => {
    lifetime.abort();
    root.unmount();
  };
}
