import { createElement as h } from 'react';
import { flushSync } from 'react-dom';
import type { mountReact } from '../foundation/mount';

interface Options {
  tone?: 'blue' | 'yellow' | 'green';
  time?: number;
  undo?: () => Promise<void>;
}

interface Notice {
  text: string;
  tone: NonNullable<Options['tone']>;
  timer: number;
  undo?: Options['undo'];
}

export function mountNotifications(container: HTMLElement, mount: typeof mountReact) {
  const root = mount(container, null);
  const notices = new Map<number, Notice>();
  let next = 0;
  let disposed = false;

  function paint() {
    flushSync(() => root.render(Array.from(notices, ([key, notice]) =>
      h('div', { key, className: 'gd-toast', 'data-tone': notice.tone },
        h('span', null, notice.text),
        notice.undo && h('button', { type: 'button', onClick: () => reverse(key) }, 'Desfazer')))));
  }

  function dismiss(key: number) {
    const notice = notices.get(key);
    if (!notice) return;
    clearTimeout(notice.timer);
    notices.delete(key);
    paint();
    return notice;
  }

  async function reverse(key: number) {
    const notice = dismiss(key);
    if (!notice?.undo) return;
    try { await notice.undo(); }
    catch (error) {
      toast(error instanceof Error ? error.message : String(error), { tone: 'yellow' });
    }
  }

  function toast(text: string, { undo, tone = 'blue', time = 8000 }: Options = {}) {
    if (disposed) return;
    const key = next++;
    const timer = window.setTimeout(() => dismiss(key), time);
    notices.set(key, { text, tone, timer, undo });
    paint();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const notice of notices.values()) clearTimeout(notice.timer);
    notices.clear();
    root.unmount();
  }

  return { toast, dispose };
}
