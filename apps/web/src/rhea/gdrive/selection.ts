import { createElement as h } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';
import type { Entry } from './listing';

type Action = 'move' | 'trash' | 'restore' | 'star' | 'clear';

export function allowed(items: Entry[], action: Action, trash: boolean) {
  if (!items.length) return false;
  if (action === 'clear') return true;
  if (trash !== (action === 'restore')) return false;
  return action === 'star' || items.every(item => item.can?.[action] === true);
}

interface Options {
  selected(): Entry[];
  inTrash(): boolean;
  move(items: Entry[]): void;
  trash(items: Entry[], trashed: boolean): void;
  star(items: Entry[], starred: boolean): void;
  clear(): void;
}

export function mountSelection(bar: HTMLElement, mount: typeof mountReact, options: Options) {
  const root = mount(bar, null);
  let disposed = false;

  function run(action: Action) {
    if (disposed) return;
    const items = options.selected();
    if (!allowed(items, action, options.inTrash())) return;
    switch (action) {
      case 'clear': return options.clear();
      case 'move': return options.move(items);
      case 'star': return options.star(items, true);
      case 'trash': return options.trash(items, true);
      case 'restore': return options.trash(items, false);
    }
  }

  function render() {
    if (disposed) return;
    const items = options.selected();
    const count = items.length;
    const trash = options.inTrash();
    function button(action: Action, label: string, hidden = false) {
      return h('button', {
        type: 'button', key: action, id: 'gd-bulk-' + action, hidden,
        className: action === 'clear' ? 'gd-quiet' : 'gd-btn',
        disabled: !allowed(items, action, trash),
        onClick: () => run(action),
      }, label);
    }
    bar.hidden = !count;
    flushSync(() => root.render([
      h('strong', { key: 'count', id: 'gd-selection-count' },
        count === 1 ? '1 item selecionado' : count + ' itens selecionados'),
      button('move', 'Mover', trash),
      button('star', 'Favoritar', trash),
      button('trash', 'Enviar à lixeira', trash),
      button('restore', 'Restaurar', !trash),
      button('clear', 'Limpar seleção'),
    ]));
  }
  return {
    render, run,
    dispose() {
      disposed = true;
      root.unmount();
    },
  };
}
