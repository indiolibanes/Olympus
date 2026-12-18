import { flushSync } from 'react-dom';
import { mountReact } from '../foundation/mount';

export interface TargetProgress {
  title: string;
  count: number;
  total: number;
}

export function mountTargetProgress(label: HTMLElement) {
  const root = mountReact(label, null);
  return {
    render([progress]: readonly TargetProgress[]) {
      flushSync(() => root.render(progress ? (
        <>{progress.title} · <b>{progress.count}</b> de <b>{progress.total}</b> verificadas</>
      ) : null));
    },
    unmount: root.unmount,
  };
}
