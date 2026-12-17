import type { Entry } from './listing';
import type { allowed as policy } from './selection';

export function createDrag(move: (items: Entry[], destination: Entry) => void, allowed: typeof policy) {
  let active: Entry[] = [];
  const marked = new Set<HTMLElement>();

  function leave(node: HTMLElement) {
    node.removeAttribute('data-drop');
    marked.delete(node);
  }

  function reset() {
    active = [];
    marked.forEach(leave);
  }

  function start(event: DragEvent, items: Entry[], trash: boolean) {
    reset();
    if (!event.dataTransfer || !allowed(items, 'move', trash)) {
      event.preventDefault();
      return;
    }
    active = items;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', items.map(item => item.name).join('\n'));
  }

  function accepts(id: string) {
    return allowed(active, 'move', false) && !active.some(item => item.id === id);
  }

  function wireDrop(node: HTMLElement, id: string, signal?: AbortSignal) {
    node.addEventListener('dragover', event => {
      if (!event.dataTransfer || !accepts(id)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      node.dataset.drop = 'true';
      marked.add(node);
    }, { signal });
    node.addEventListener('dragleave', () => leave(node), { signal });
    node.addEventListener('drop', event => {
      event.preventDefault();
      const items = event.dataTransfer && accepts(id) ? active : null;
      reset();
      if (items) move(items, { id, name: node.textContent?.trim() || 'a pasta' });
    }, { signal });
  }

  return { start, reset, wireDrop };
}
