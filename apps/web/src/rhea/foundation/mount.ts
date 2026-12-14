import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

// One owner per container. A stale disposer must never unmount a replacement.
const mounted = new WeakSet<Element>();

export function mountReact(container: Element, initial: ReactNode) {
  if (mounted.has(container)) throw new Error('React root already mounted');
  const root = createRoot(container);
  mounted.add(container);
  let active = true;
  root.render(initial);
  return {
    render(node: ReactNode) {
      if (!active) throw new Error('React root already disposed');
      root.render(node);
    },
    unmount() {
      if (!active) return;
      active = false;
      try {
        root.unmount();
      } finally {
        mounted.delete(container);
      }
    },
  };
}
