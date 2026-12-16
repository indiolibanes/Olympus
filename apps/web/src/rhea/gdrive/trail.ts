import { createElement as h, Fragment } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';

interface Trail {
  parts: readonly { id?: string; name: string }[];
  protectedRoot?: string;
  navigate(index: number): void;
  wireDrop(node: HTMLButtonElement, id: string): void;
}

function Breadcrumbs({ parts, protectedRoot, navigate, wireDrop }: Trail) {
  return parts.map(({ id, name }, index) => {
    const last = index === parts.length - 1;
    return h(Fragment, { key: index },
      index ? h('span', { className: 'gd-sep' }, '›') : null,
      h('button', {
        type: 'button',
        'aria-current': last ? 'location' : undefined,
        onClick() { if (id && !last) navigate(index); },
        ref(node: HTMLButtonElement | null) {
          if (node && id && !last && id !== protectedRoot) wireDrop(node, id);
        },
      }, name),
    );
  });
}

export function createTrail(container: HTMLElement, mount: typeof mountReact) {
  const root = mount(container, null);
  // Native drop listeners belong to one set of buttons per paint.
  let revision = 0;
  return {
    paint(props: Trail) {
      flushSync(() => root.render(h(Breadcrumbs, { ...props, key: ++revision })));
    },
    dispose: root.unmount,
  };
}
